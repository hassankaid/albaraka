// ─────────────────────────────────────────────────────────────────────────
// Moteur de rendez-vous : disponibilités réelles d'un agenda (28/11/2026).
//
// Rassemble tout ce que le calcul pur (calcul.ts) attend :
//   - les hôtes actifs de l'agenda et leur modèle d'horaires (celui choisi pour
//     l'agenda, sinon leur modèle par défaut), exceptions comprises ;
//   - leurs rendez-vous déjà pris dans le moteur (tous agendas confondus) ;
//   - leurs calls encore réservés par Calendly pendant la transition (table
//     calls, hors annulés et hors calls créés par le moteur) ;
//   - les créneaux occupés de leur agenda perso connecté (Google).
// Un agenda perso illisible retire l'hôte (on ne propose jamais un créneau à
// l'aveugle) et marque la connexion « à reconnecter ».
// ─────────────────────────────────────────────────────────────────────────
import type { SupabaseClient } from "https://esm.sh/@supabase/supabase-js@2";
import { creneauxDeLHote, type HoteCalcul, type ReglesCalcul } from "./calcul.ts";
import { heureLocale, lendemain } from "./fuseau.ts";
import { aReconnecter, marquerErreur, occupationsCx, type Connexion } from "./fournisseurs.ts";
import type { Candidat } from "./repartition.ts";

export type Evenement = {
  id: string; cle: string; nom: string; event_type: string; description: string | null;
  duree_min: number; pas_min: number; preavis_min: number; horizon_min: number;
  pause_avant_min: number; pause_apres_min: number; repartition: "disponibilite" | "egalite";
  lieu_type: string; lieu_detail: string | null; question_telephone: string; questions: unknown[];
  redirection_url: string | null; acces: "public" | "jeton"; annulation_autorisee: boolean;
  titre_agenda: string | null; actif: boolean;
};

export type Hote = {
  hote_id: string; nom_affiche: string; email_reponse: string; fuseau: string;
  max_par_jour: number | null; priorite: number; horaire_id: string | null;
};

export type Dispos = {
  hotes: Hote[];
  /** Débuts de créneaux libres (ms) par hôte. */
  parHote: Map<string, number[]>;
  /** Union, triée. */
  creneaux: number[];
  /** Hôtes retirés faute d'agenda lisible. */
  retires: string[];
  /** Données de calcul par hôte (pour expliquer un refus à l'équipe). */
  calculs: Map<string, HoteCalcul>;
};

export const COLONNES_EVENEMENT =
  "id, cle, nom, event_type, description, duree_min, pas_min, preavis_min, horizon_min, pause_avant_min, pause_apres_min, repartition, lieu_type, lieu_detail, question_telephone, questions, redirection_url, acces, annulation_autorisee, titre_agenda, actif";

export function regles(ev: Evenement): ReglesCalcul {
  return {
    dureeMin: ev.duree_min, intervalleMin: ev.pas_min, preavisMin: ev.preavis_min, horizonMin: ev.horizon_min,
    pauseAvantMin: ev.pause_avant_min, pauseApresMin: ev.pause_apres_min,
  };
}

export async function evenementParCle(db: SupabaseClient, cle: unknown): Promise<Evenement | null> {
  if (typeof cle !== "string" || !/^[a-z0-9-]{2,60}$/.test(cle)) return null;
  const { data } = await db.from("agenda_evenements").select(COLONNES_EVENEMENT).eq("cle", cle).maybeSingle();
  return (data as Evenement) ?? null;
}

export async function hotesDe(db: SupabaseClient, evenementId: string): Promise<Hote[]> {
  const { data } = await db.from("agenda_evenement_hotes")
    .select("hote_id, priorite, horaire_id, actif, agenda_hotes!inner(nom_affiche, email_reponse, fuseau, max_par_jour, actif)")
    .eq("evenement_id", evenementId).eq("actif", true);
  return ((data ?? []) as unknown as {
    hote_id: string; priorite: number; horaire_id: string | null;
    agenda_hotes: { nom_affiche: string; email_reponse: string; fuseau: string; max_par_jour: number | null; actif: boolean };
  }[])
    .filter((x) => x.agenda_hotes?.actif)
    .map((x) => ({
      hote_id: x.hote_id, priorite: x.priorite, horaire_id: x.horaire_id,
      nom_affiche: x.agenda_hotes.nom_affiche, email_reponse: x.agenda_hotes.email_reponse,
      fuseau: x.agenda_hotes.fuseau, max_par_jour: x.agenda_hotes.max_par_jour,
    }));
}

export async function modele(db: SupabaseClient, h: Pick<Hote, "hote_id" | "horaire_id">, depuis: string) {
  let q = db.from("agenda_horaires").select("id, fuseau").eq("hote_id", h.hote_id);
  q = h.horaire_id ? q.eq("id", h.horaire_id) : q.eq("par_defaut", true);
  const { data: hor } = await q.maybeSingle();
  if (!hor) return null;
  const [{ data: plages }, { data: ex }] = await Promise.all([
    db.from("agenda_plages").select("jour, debut, fin").eq("horaire_id", hor.id),
    db.from("agenda_exceptions").select("date, type, debut, fin").eq("horaire_id", hor.id).gte("date", depuis),
  ]);
  return {
    fuseau: hor.fuseau as string,
    plages: (plages ?? []).map((p) => ({ jour: p.jour as number, debut: String(p.debut).slice(0, 5), fin: String(p.fin).slice(0, 5) })),
    exceptions: (ex ?? []).map((e) => ({
      date: e.date as string, type: e.type as "indisponible" | "horaires",
      debut: e.debut ? String(e.debut).slice(0, 5) : null, fin: e.fin ? String(e.fin).slice(0, 5) : null,
    })),
  };
}

/** Rendez-vous déjà pris par ces hôtes dans [debut, fin) : moteur + calls Calendly encore actifs. */
async function pris(db: SupabaseClient, ids: string[], debut: Date, fin: Date, sauf?: string) {
  const res = new Map<string, { debut: number; fin: number }[]>(ids.map((i) => [i, []]));
  let q = db.from("agenda_rdv").select("id, hote_id, debut, fin").in("hote_id", ids).eq("statut", "confirme")
    .lt("debut", fin.toISOString()).gt("fin", debut.toISOString());
  if (sauf) q = q.neq("id", sauf);
  const [{ data: rdv }, { data: calls }] = await Promise.all([
    q,
    db.from("calls").select("assigned_to, scheduled_at, duration_minutes, calendly_event_id, status").in("assigned_to", ids)
      .neq("status", "annule").gte("scheduled_at", new Date(debut.getTime() - 4 * 3600_000).toISOString()).lt("scheduled_at", fin.toISOString()),
  ]);
  for (const r of rdv ?? []) res.get(r.hote_id as string)?.push({ debut: Date.parse(r.debut as string), fin: Date.parse(r.fin as string) });
  for (const c of calls ?? []) {
    if (String(c.calendly_event_id ?? "").startsWith("agenda:")) continue; // déjà compté via agenda_rdv
    const d = Date.parse(c.scheduled_at as string);
    res.get(c.assigned_to as string)?.push({ debut: d, fin: d + ((c.duration_minutes as number) || 30) * 60000 });
  }
  return res;
}

/** Créneaux occupés de l'agenda perso (Google ou Microsoft) ; lève si un agenda connecté est illisible. */
export async function occupe(db: SupabaseClient, hoteId: string, debut: Date, fin: Date) {
  const { data: cx } = await db.from("agenda_connexions").select("id, fournisseur, statut, agenda_ecriture").eq("hote_id", hoteId);
  const res: { debut: number; fin: number }[] = [];
  for (const c of (cx ?? []) as (Connexion & { statut: string })[]) {
    if (c.statut !== "ok") throw new Error(`connexion ${c.id} à reconnecter`);
    const { data: cals } = await db.from("agenda_connexion_calendriers").select("calendrier_id").eq("connexion_id", c.id).eq("bloque", true);
    if (!cals?.length) continue;
    try {
      const occ = await occupationsCx(db, c, cals.map((x) => x.calendrier_id as string), debut, fin);
      for (const o of occ) res.push({ debut: Date.parse(o.debut), fin: Date.parse(o.fin) });
    } catch (e) {
      const msg = aReconnecter(e) ? "Accès retiré ou expiré : reconnecter l'agenda" : `Lecture impossible : ${(e as Error).message}`;
      await marquerErreur(db, c.id, msg);
      await db.from("agenda_journal").insert({ connexion_id: c.id, type: "lecture_agenda_erreur", details: { message: msg } }).then(() => undefined, () => undefined);
      throw e;
    }
  }
  return res;
}

/**
 * `equipe` : action de l'équipe (réserver pour un prospect, déplacer, réattribuer) :
 * pas de préavis, comme le prévoit le cahier de l'Espace Agenda.
 */
export type OptionsDispo = { sauf?: string; seulement?: string[]; equipe?: boolean };

/**
 * Disponibilités d'un agenda maintenant. `sauf` : rendez-vous à ignorer (celui
 * qu'on est en train de décaler). `seulement` : limiter à certains hôtes.
 */
export async function disponibilites(
  db: SupabaseClient, ev: Evenement, maintenant = Date.now(), opts: OptionsDispo = {},
): Promise<Dispos> {
  let hotes = await hotesDe(db, ev.id);
  if (opts.seulement) hotes = hotes.filter((h) => opts.seulement!.includes(h.hote_id));
  const parHote = new Map<string, number[]>();
  const retires: string[] = [];
  const calculs = new Map<string, HoteCalcul>();
  if (!hotes.length) return { hotes, parHote, creneaux: [], retires, calculs };

  const jours = Math.ceil(ev.horizon_min / 1440) + 2;
  const debut = new Date(maintenant), fin = new Date(maintenant + jours * 86_400_000);
  const aujourdhui = heureLocale(maintenant, "Europe/Paris").date;
  const occupes = await pris(db, hotes.map((h) => h.hote_id), debut, fin, opts.sauf);

  await Promise.all(hotes.map(async (h) => {
    const m = await modele(db, h, lendemain(aujourdhui, -1));
    if (!m) { retires.push(h.hote_id); return; }
    let perso: { debut: number; fin: number }[];
    try {
      perso = await occupe(db, h.hote_id, debut, fin);
    } catch {
      retires.push(h.hote_id);
      return;
    }
    const calc: HoteCalcul = { id: h.hote_id, modele: m, maxParJour: h.max_par_jour, occupe: perso, rendezVous: occupes.get(h.hote_id) ?? [] };
    calculs.set(h.hote_id, calc);
    parHote.set(h.hote_id, creneauxDeLHote(calc, opts.equipe ? { ...regles(ev), preavisMin: 0 } : regles(ev), maintenant));
  }));

  const union = new Set<number>();
  for (const c of parHote.values()) for (const x of c) union.add(x);
  return { hotes, parHote, creneaux: [...union].sort((a, b) => a - b), retires, calculs };
}

/** Données de répartition : dernier rendez-vous reçu sur cet agenda (moteur + Calendly) et compte sur 30 jours. */
export async function candidats(db: SupabaseClient, ev: Evenement, hotes: Hote[]): Promise<Candidat[]> {
  const ids = hotes.map((h) => h.hote_id);
  const depuis = new Date(Date.now() - 30 * 86_400_000).toISOString();
  const [{ data: rdv }, { data: calls }] = await Promise.all([
    db.from("agenda_rdv").select("hote_id, created_at").eq("evenement_id", ev.id).in("hote_id", ids).neq("statut", "annule").gte("created_at", depuis),
    db.from("calls").select("assigned_to, created_at, calendly_event_id").eq("event_type", ev.event_type).in("assigned_to", ids).neq("status", "annule").gte("created_at", depuis),
  ]);
  const derniers = new Map<string, number>(), comptes = new Map<string, number>();
  const noter = (id: string, quand: string) => {
    const t = Date.parse(quand);
    derniers.set(id, Math.max(derniers.get(id) ?? -Infinity, t));
    comptes.set(id, (comptes.get(id) ?? 0) + 1);
  };
  for (const r of rdv ?? []) noter(r.hote_id as string, r.created_at as string);
  // « agenda: » : déjà compté via agenda_rdv. « manuel: » (07/12/2026) : call ajouté à la main par
  // l'équipe, hors prise de RDV : il ne doit pas réduire la part du closer dans la répartition.
  for (const c of calls ?? []) {
    const ref = String(c.calendly_event_id ?? "");
    if (!ref.startsWith("agenda:") && !ref.startsWith("manuel:")) noter(c.assigned_to as string, c.created_at as string);
  }
  return hotes.map((h) => ({ id: h.hote_id, priorite: h.priorite, dernierRdv: derniers.get(h.hote_id) ?? null, compte: comptes.get(h.hote_id) ?? 0 }));
}
