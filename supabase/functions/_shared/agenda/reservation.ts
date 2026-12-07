// ─────────────────────────────────────────────────────────────────────────
// Moteur de rendez-vous : réserver, décaler, annuler (28/11/2026).
//
// Le créneau est TOUJOURS recalculé au moment de valider (jamais de confiance
// dans ce que la page a affiché). La base refuse deux rendez-vous qui se
// chevauchent chez un même hôte (contrainte agenda_rdv_sans_chevauchement) :
// si deux prospects valident le même créneau à la même seconde, le second
// passe à l'hôte libre suivant, ou reçoit « créneau pris ».
//
// Après chaque changement, `suites` répercute : agenda perso de l'hôte,
// CRM (calls), e-mails. Chaque suite est indépendante : une panne de Google
// n'annule jamais un rendez-vous déjà enregistré (elle est journalisée).
// ─────────────────────────────────────────────────────────────────────────
import type { SupabaseClient } from "https://esm.sh/@supabase/supabase-js@2";
import { candidats, disponibilites, type Evenement, type Hote, type OptionsDispo } from "./disponibilites.ts";
import { choisirHote } from "./repartition.ts";
import type { EvenementAgenda } from "../agenda_google.ts";
import { creerCx, modifierCx, supprimerCx, type Connexion } from "./fournisseurs.ts";
import { suiteEmails } from "./emails.ts";
import { creerReunion, modifierReunion, supprimerReunion, zoomConfigure } from "../agenda_zoom.ts";
import { suiteCrm, type ParQui } from "./crm.ts";

export type Demande = {
  debut: number;
  prenom: string;
  nom: string | null;
  email: string;
  telephone: string | null;
  fuseau: string | null;
  reponses: unknown[];
  suivi: Record<string, unknown>;
  origine: "prospect" | "equipe";
  creePar?: string | null;
  jetonReservation?: string | null;
};

export type Rdv = {
  id: string; evenement_id: string; hote_id: string; debut: string; fin: string; statut: string;
  prenom: string; nom: string | null; email: string; telephone: string | null; fuseau_prospect: string | null;
  reponses: unknown[]; suivi: Record<string, unknown>; jeton_gestion: string; decale_vers: string | null;
  connexion_id: string | null; externe_event_id: string | null; call_id: string | null; contact_id: string | null; lead_id: string | null;
  origine: string; created_at: string; uid_ics: string; sequence_ics: number; jeton_reservation: string | null;
  visio_id: string | null; visio_url: string | null;
};

export const COLONNES_RDV =
  "id, evenement_id, hote_id, debut, fin, statut, prenom, nom, email, telephone, fuseau_prospect, reponses, suivi, jeton_gestion, decale_vers, connexion_id, externe_event_id, call_id, contact_id, lead_id, origine, created_at, uid_ics, sequence_ics, jeton_reservation, visio_id, visio_url";

export class Refus extends Error {
  constructor(public code: "creneau_pris" | "creneau_invalide" | "aucun_hote" | "deja_annule" | "trop_tard" | "interne", message?: string) {
    super(message ?? code);
  }
}

async function journal(db: SupabaseClient, rdvId: string | null, type: string, details: Record<string, unknown> = {}) {
  await db.from("agenda_journal").insert({ rdv_id: rdvId, type, details }).then(() => undefined, () => undefined);
}

/** Pose le rendez-vous chez l'hôte choisi ; en cas de course perdue, essaie le suivant. */
async function poser(
  db: SupabaseClient, ev: Evenement, d: Demande, libres: Hote[], prefere?: string | null,
): Promise<{ rdv: Rdv; hote: Hote; raison: string }> {
  let restants = [...libres];
  if (prefere && restants.some((h) => h.hote_id === prefere)) restants = [restants.find((h) => h.hote_id === prefere)!];
  const tous = await candidats(db, ev, restants);
  while (restants.length) {
    const choix = choisirHote(tous.filter((c) => restants.some((h) => h.hote_id === c.id)), ev.repartition);
    if (!choix) break;
    const hote = restants.find((h) => h.hote_id === choix.id)!;
    const { data, error } = await db.from("agenda_rdv").insert({
      evenement_id: ev.id, hote_id: hote.hote_id,
      debut: new Date(d.debut).toISOString(), fin: new Date(d.debut + ev.duree_min * 60000).toISOString(),
      prenom: d.prenom, nom: d.nom, email: d.email, telephone: d.telephone, fuseau_prospect: d.fuseau,
      reponses: d.reponses, suivi: d.suivi, origine: d.origine, cree_par: d.creePar ?? null,
      jeton_reservation: d.jetonReservation ?? null,
    }).select(COLONNES_RDV).single();
    if (!error && data) return { rdv: data as Rdv, hote, raison: choix.raison };
    if (error?.code === "23P01") { // chevauchement : quelqu'un vient de prendre ce créneau chez cet hôte
      restants = restants.filter((h) => h.hote_id !== hote.hote_id);
      continue;
    }
    if (error?.code === "23505") throw new Refus("creneau_pris", "jeton de réservation déjà utilisé");
    throw new Refus("interne", error?.message);
  }
  throw new Refus("creneau_pris");
}

export async function reserver(db: SupabaseClient, ev: Evenement, d: Demande, maintenant = Date.now(), opts: { chezHote?: string } = {}) {
  const dispo = await disponibilites(db, ev, maintenant, { equipe: d.origine === "equipe", seulement: opts.chezHote ? [opts.chezHote] : undefined });
  const libres = dispo.hotes.filter((h) => dispo.parHote.get(h.hote_id)?.includes(d.debut));
  if (!libres.length) throw new Refus(dispo.creneaux.length ? "creneau_pris" : "aucun_hote");
  const r = await poser(db, ev, d, libres);
  await journal(db, r.rdv.id, "reserve", { hote: r.hote.hote_id, raison: r.raison, origine: d.origine });
  await suites(db, "cree", r.rdv, ev, r.hote);
  return r;
}

/**
 * Décaler : un NOUVEAU rendez-vous (historique gardé), l'ancien passe « decale »
 * et pointe vers le nouveau. Même hôte s'il est libre sur le nouveau créneau,
 * sinon la répartition normale.
 */
export async function decaler(
  db: SupabaseClient, ev: Evenement, ancien: Rdv, debut: number, par: "prospect" | "equipe", maintenant = Date.now(),
  opts: { versHote?: string } = {},
) {
  if (ancien.statut !== "confirme") throw new Refus("deja_annule");
  const o: OptionsDispo = { sauf: ancien.id, equipe: par === "equipe", seulement: opts.versHote ? [opts.versHote] : undefined };
  const dispo = await disponibilites(db, ev, maintenant, o);
  const libres = dispo.hotes.filter((h) => dispo.parHote.get(h.hote_id)?.includes(debut));
  if (!libres.length) throw new Refus("creneau_pris");
  // L'ancien libère sa place avant que le nouveau la prenne (même hôte, créneaux qui se recouvrent).
  const { error: e1 } = await db.from("agenda_rdv").update({ statut: "decale" }).eq("id", ancien.id).eq("statut", "confirme");
  if (e1) throw new Refus("interne", e1.message);
  try {
    const r = await poser(db, ev, {
      debut, prenom: ancien.prenom, nom: ancien.nom, email: ancien.email, telephone: ancien.telephone, fuseau: ancien.fuseau_prospect,
      reponses: ancien.reponses, suivi: ancien.suivi, origine: ancien.origine as "prospect" | "equipe",
    }, libres, opts.versHote ?? ancien.hote_id);
    // Le nouveau reprend les liens CRM et l'identifiant de l'invitation agenda ; l'ancien pointe vers lui.
    await db.from("agenda_rdv").update({
      contact_id: ancien.contact_id, lead_id: ancien.lead_id, uid_ics: ancien.uid_ics, sequence_ics: ancien.sequence_ics,
      jeton_reservation: ancien.jeton_reservation,
    }).eq("id", r.rdv.id);
    await db.from("agenda_rdv").update({ decale_vers: r.rdv.id }).eq("id", ancien.id);
    await journal(db, r.rdv.id, "decale", { depuis: ancien.id, par, hote: r.hote.hote_id, raison: r.raison });
    await suites(db, "decale", {
      ...r.rdv, contact_id: ancien.contact_id, lead_id: ancien.lead_id, uid_ics: ancien.uid_ics, sequence_ics: ancien.sequence_ics,
      jeton_reservation: ancien.jeton_reservation,
    }, ev, r.hote, ancien, { par });
    return r;
  } catch (e) {
    await db.from("agenda_rdv").update({ statut: "confirme" }).eq("id", ancien.id).eq("statut", "decale").is("decale_vers", null);
    throw e;
  }
}

export async function annuler(
  db: SupabaseClient, ev: Evenement, rdv: Rdv, par: "prospect" | "hote" | "equipe", motif: string | null, opts: { sansAgenda?: boolean } = {},
) {
  if (rdv.statut !== "confirme") throw new Refus("deja_annule");
  const { data, error } = await db.from("agenda_rdv")
    .update({ statut: "annule", annule_at: new Date().toISOString(), annule_par: par, motif_annulation: motif })
    .eq("id", rdv.id).eq("statut", "confirme").select(COLONNES_RDV).maybeSingle();
  if (error) throw new Refus("interne", error.message);
  if (!data) throw new Refus("deja_annule");
  await journal(db, rdv.id, "annule", { par, motif });
  const { data: h } = await db.from("agenda_hotes").select("hote_id, nom_affiche, email_reponse, fuseau, max_par_jour").eq("hote_id", rdv.hote_id).maybeSingle();
  await suites(db, "annule", data as Rdv, ev, { ...(h as Hote), priorite: 2, horaire_id: null }, undefined, opts);
}

/**
 * Le closer a déplacé l'événement dans SON agenda (Google, Outlook) : la
 * plateforme suit, sans vérifier ses horaires (c'est lui qui décide), mais
 * jamais par-dessus un autre de ses rendez-vous (la base le refuse : on
 * journalise le conflit et on ne touche à rien). Même chaîne qu'un décalage :
 * nouveau rendez-vous, nouveau call, e-mails ; l'événement de l'agenda est
 * déjà à la bonne place, il garde son identifiant.
 */
export async function suivreDeplacementExterne(
  db: SupabaseClient, ev: Evenement, ancien: Rdv, debut: string, fin: string, opts: { ecrireAgenda?: boolean; type?: string } = {},
) {
  const { error: e1 } = await db.from("agenda_rdv").update({ statut: "decale" }).eq("id", ancien.id).eq("statut", "confirme");
  if (e1) throw new Refus("interne", e1.message);
  const { data, error } = await db.from("agenda_rdv").insert({
    evenement_id: ev.id, hote_id: ancien.hote_id, debut, fin,
    prenom: ancien.prenom, nom: ancien.nom, email: ancien.email, telephone: ancien.telephone, fuseau_prospect: ancien.fuseau_prospect,
    reponses: ancien.reponses, suivi: ancien.suivi, origine: ancien.origine,
    contact_id: ancien.contact_id, lead_id: ancien.lead_id, uid_ics: ancien.uid_ics, sequence_ics: ancien.sequence_ics,
    jeton_reservation: ancien.jeton_reservation, connexion_id: ancien.connexion_id, externe_event_id: ancien.externe_event_id,
  }).select(COLONNES_RDV).single();
  if (error || !data) {
    await db.from("agenda_rdv").update({ statut: "confirme" }).eq("id", ancien.id).eq("statut", "decale").is("decale_vers", null);
    throw new Refus(error?.code === "23P01" ? "creneau_pris" : "interne", error?.message);
  }
  await db.from("agenda_rdv").update({ decale_vers: (data as Rdv).id }).eq("id", ancien.id);
  await journal(db, (data as Rdv).id, opts.type ?? "decale_depuis_agenda", { depuis: ancien.id });
  const { data: h } = await db.from("agenda_hotes").select("hote_id, nom_affiche, email_reponse, fuseau, max_par_jour").eq("hote_id", ancien.hote_id).maybeSingle();
  await suites(db, "decale", data as Rdv, ev, { ...(h as Hote), priorite: 2, horaire_id: null }, ancien, { sansAgenda: !opts.ecrireAgenda, par: "agenda" });
  return data as Rdv;
}

// ── Suites ───────────────────────────────────────────────────────────────
export type Changement = "cree" | "decale" | "annule";

function evenementAgenda(ev: Evenement, rdv: Rdv): EvenementAgenda {
  const qui = [rdv.prenom, rdv.nom].filter(Boolean).join(" ");
  const lignes = [
    `Rendez-vous « ${ev.nom} » pris via Al Baraka.`,
    rdv.telephone ? `Téléphone : ${rdv.telephone}` : null,
    `E-mail : ${rdv.email}`,
    ev.lieu_type === "telephone" ? "Lieu : tu appelles le prospect à l'heure du rendez-vous."
      : rdv.visio_url ? `Visio Zoom : ${rdv.visio_url}` : ev.lieu_detail ? `Lieu : ${ev.lieu_detail}` : null,
  ].filter(Boolean);
  return {
    titre: (ev.titre_agenda ?? "{agenda} · {prospect}").replace("{agenda}", ev.nom).replace("{prospect}", qui),
    description: lignes.join("\n"),
    debut: new Date(rdv.debut), fin: new Date(rdv.fin),
    lieu: ev.lieu_type === "telephone" ? rdv.telephone : rdv.visio_url ?? ev.lieu_detail,
    rdvId: rdv.id,
  };
}

const COLS_CX = "id, fournisseur, agenda_ecriture, statut";

/** Répercute le changement dans l'agenda perso de l'hôte (Google ou Microsoft). */
async function suiteAgenda(db: SupabaseClient, quoi: Changement, rdv: Rdv, ev: Evenement, ancien?: Rdv) {
  // Supprimer l'événement de l'ancien rendez-vous (annulation, ou décalage vers un autre hôte).
  const aRetirer = quoi === "annule" ? rdv : ancien && ancien.hote_id !== rdv.hote_id ? ancien : null;
  if (aRetirer?.connexion_id && aRetirer.externe_event_id) {
    const { data: cx } = await db.from("agenda_connexions").select(COLS_CX).eq("id", aRetirer.connexion_id).maybeSingle();
    if (cx) {
      await supprimerCx(db, cx as Connexion, aRetirer.externe_event_id);
      await journal(db, aRetirer.id, "agenda_supprime", {});
    }
  }
  if (quoi === "annule") return;

  // Même hôte et événement existant : on le déplace (il garde son identifiant).
  if (ancien && ancien.hote_id === rdv.hote_id && ancien.connexion_id && ancien.externe_event_id) {
    const { data: cx } = await db.from("agenda_connexions").select(COLS_CX).eq("id", ancien.connexion_id).maybeSingle();
    if (cx && cx.statut === "ok") {
      await modifierCx(db, cx as Connexion, ancien.externe_event_id, evenementAgenda(ev, rdv));
      await db.from("agenda_rdv").update({ connexion_id: cx.id, externe_event_id: ancien.externe_event_id }).eq("id", rdv.id);
      rdv.connexion_id = cx.id; rdv.externe_event_id = ancien.externe_event_id; // lu par les e-mails (pas d'.ics à l'hôte)
      await journal(db, rdv.id, "agenda_deplace", {});
      return;
    }
  }

  const { data: cx } = await db.from("agenda_connexions").select(COLS_CX)
    .eq("hote_id", rdv.hote_id).eq("statut", "ok").order("created_at").limit(1).maybeSingle();
  if (!cx) return; // pas d'agenda connecté : l'hôte a l'e-mail (avec .ics) et sa liste dans la plateforme
  const id = await creerCx(db, cx as Connexion, evenementAgenda(ev, rdv));
  await db.from("agenda_rdv").update({ connexion_id: cx.id, externe_event_id: id }).eq("id", rdv.id);
  rdv.connexion_id = cx.id; rdv.externe_event_id = id; // lu par les e-mails (pas d'.ics à l'hôte)
  await journal(db, rdv.id, "agenda_ecrit", { fournisseur: cx.fournisseur });
}

/** Agenda en visio Zoom sans lien fixe : une réunion propre à chaque rendez-vous (comme Calendly). */
const visioAuto = (ev: Evenement) => ev.lieu_type === "zoom" && !ev.lieu_detail;

async function suiteVisio(db: SupabaseClient, quoi: Changement, rdv: Rdv, ev: Evenement, ancien?: Rdv) {
  if (quoi === "annule") {
    if (rdv.visio_id) {
      await supprimerReunion(rdv.visio_id);
      await journal(db, rdv.id, "visio_supprimee", {});
    }
    return;
  }
  if (!visioAuto(ev) || !zoomConfigure()) return;
  const reunion = { sujet: `${ev.nom} · ${[rdv.prenom, rdv.nom].filter(Boolean).join(" ")}`, debut: new Date(rdv.debut), dureeMin: Math.round((Date.parse(rdv.fin) - Date.parse(rdv.debut)) / 60000) };
  if (quoi === "decale" && ancien?.visio_id) {
    await modifierReunion(ancien.visio_id, reunion); // même lien, nouvelle heure
    rdv.visio_id = ancien.visio_id; rdv.visio_url = ancien.visio_url;
  } else {
    const z = await creerReunion(reunion);
    rdv.visio_id = z.id; rdv.visio_url = z.lien;
  }
  await db.from("agenda_rdv").update({ visio_id: rdv.visio_id, visio_url: rdv.visio_url }).eq("id", rdv.id);
  await journal(db, rdv.id, quoi === "decale" && ancien?.visio_id ? "visio_deplacee" : "visio_creee", {});
}

async function hoteDe(db: SupabaseClient, id: string): Promise<Hote | null> {
  const { data } = await db.from("agenda_hotes").select("hote_id, nom_affiche, email_reponse, fuseau, max_par_jour").eq("hote_id", id).maybeSingle();
  return data ? { ...(data as Omit<Hote, "priorite" | "horaire_id">), priorite: 2, horaire_id: null } : null;
}

export async function suites(
  db: SupabaseClient, quoi: Changement, rdv: Rdv, ev: Evenement, hote: Hote, ancien?: Rdv,
  opts: { sansAgenda?: boolean; par?: ParQui } = {},
) {
  // Décalé vers un autre hôte : l'ancien hôte reçoit une annulation, le nouveau un « nouveau rendez-vous ».
  const ancienHote = quoi === "decale" && ancien && ancien.hote_id !== rdv.hote_id ? await hoteDe(db, ancien.hote_id) : null;
  const toutes: [string, () => Promise<void>][] = [
    ["visio", () => suiteVisio(db, quoi, rdv, ev, ancien)], // d'abord : le lien part dans l'agenda et les e-mails
    ["agenda", () => (opts.sansAgenda ? Promise.resolve() : suiteAgenda(db, quoi, rdv, ev, ancien))],
    ["crm", () => suiteCrm(db, quoi, rdv, ev, hote, ancien, opts.par)],
    ["emails", async () => {
      if (ancienHote) {
        await suiteEmails(db, "annule", { ...ancien!, uid_ics: rdv.uid_ics }, ev, ancienHote, undefined, { seulementHote: true });
        await suiteEmails(db, "cree", rdv, ev, hote, undefined, { seulementHote: true });
        await suiteEmails(db, "decale", rdv, ev, hote, ancien, { seulementProspect: true });
      } else {
        await suiteEmails(db, quoi, rdv, ev, hote, ancien);
      }
    }],
  ];
  for (const [nom, f] of toutes) {
    try {
      await f();
    } catch (e) {
      console.error(`[agenda] suite ${nom} (${quoi}) en échec :`, e);
      await journal(db, rdv.id, `suite_erreur_${nom}`, { quoi, message: String((e as Error)?.message ?? e) });
    }
  }
}
