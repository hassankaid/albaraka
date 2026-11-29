// ─────────────────────────────────────────────────────────────────────────
// agenda-equipe — actions de l'équipe sur les rendez-vous du moteur interne (28/11/2026).
//
//   POST { action: "creneaux", cle } | { action: "creneaux", rdv_id, hote_id? }
//        → créneaux libres (sans préavis : c'est l'équipe qui agit)
//   POST { action: "reserver", cle, debut, prenom, nom?, email, telephone }
//        → réserver pour un prospect (mêmes e-mails, même CRM)
//   POST { action: "decaler", rdv_id, debut }
//   POST { action: "reattribuer", rdv_id, hote_id, debut? }  (même heure, autre hôte libre ;
//        avec debut : déplacer à ce créneau ET confier à cet hôte, un seul e-mail au prospect)
//   POST { action: "annuler", rdv_id, motif? }
//   POST { action: "hotes", rdv_id }                   → hôtes possibles pour réattribuer
//        (libre, sinon la raison et son prochain créneau libre)
//   POST { action: "vue", du, au, hote_id? }          → planning : rendez-vous, calls Calendly,
//        horaires et occupations perso de chaque hôte visible (CEO : tous ; sinon soi)
//   POST { action: "deplacer_libre", rdv_id, debut }  → glisser-déposer dans le planning :
//        même hôte, l'heure choisie par l'équipe (refusé seulement s'il chevauche)
//
// Session obligatoire. Le CEO agit sur tout ; un membre de l'équipe sur ses
// propres rendez-vous (et peut réserver pour un prospect sur un agenda où il
// reçoit des rendez-vous). Verify JWT: false, la session est vérifiée ici.
// ─────────────────────────────────────────────────────────────────────────
import { serve } from "https://deno.land/std@0.168.0/http/server.ts";
import { createClient, type SupabaseClient } from "https://esm.sh/@supabase/supabase-js@2";
import { disponibilites, evenementParCle, hotesDe, modele, occupe, regles, type Evenement } from "../_shared/agenda/disponibilites.ts";
import { pourquoiPasLibre } from "../_shared/agenda/explication.ts";
import { annuler, COLONNES_RDV, decaler, Refus, reserver, suivreDeplacementExterne, type Rdv } from "../_shared/agenda/reservation.ts";
import { plagesDuJour } from "../_shared/agenda/calcul.ts";
import { heureLocale, instantLocal, lendemain } from "../_shared/agenda/fuseau.ts";

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const json = (d: unknown, status = 200) => new Response(JSON.stringify(d), { status, headers: { ...cors, "Content-Type": "application/json" } });
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
const E164 = /^\+[1-9]\d{7,14}$/;
const texte = (v: unknown, max: number) => (typeof v === "string" && v.trim() ? v.trim().slice(0, max) : null);

async function personne(req: Request, db: SupabaseClient) {
  const jwt = (req.headers.get("Authorization") ?? "").replace(/^Bearer\s+/i, "");
  if (!jwt) return null;
  const { data } = await db.auth.getUser(jwt);
  if (!data?.user) return null;
  const { data: p } = await db.from("profiles").select("role").eq("id", data.user.id).maybeSingle();
  if (!p || !["ceo", "collaborateur"].includes(p.role as string)) return null;
  return { id: data.user.id, ceo: p.role === "ceo" };
}

async function rdvAutorise(db: SupabaseClient, p: { id: string; ceo: boolean }, id: unknown): Promise<{ rdv: Rdv; ev: Evenement } | null> {
  if (typeof id !== "string") return null;
  const { data: rdv } = await db.from("agenda_rdv").select(COLONNES_RDV).eq("id", id).maybeSingle();
  if (!rdv || (!p.ceo && (rdv as Rdv).hote_id !== p.id)) return null;
  const { data: ev } = await db.from("agenda_evenements").select("*").eq("id", (rdv as Rdv).evenement_id).maybeSingle();
  return ev ? { rdv: rdv as Rdv, ev: ev as Evenement } : null;
}

/** « RDV 15:35–15:55 avec Rahhou R. » : nomme les rendez-vous qui bloquent (moteur, sinon call Calendly). */
async function nommerRdv(db: SupabaseClient, hoteId: string, plages: { debut: number; fin: number }[], tz: string) {
  const heure = (t: number) => new Intl.DateTimeFormat("fr-FR", { timeZone: tz, hour: "2-digit", minute: "2-digit" }).format(new Date(t));
  const instants = plages.map((x) => new Date(x.debut).toISOString());
  const [{ data: rdv }, { data: calls }] = await Promise.all([
    db.from("agenda_rdv").select("debut, prenom, nom").eq("hote_id", hoteId).eq("statut", "confirme").in("debut", instants),
    db.from("calls").select("scheduled_at, contacts(full_name)").eq("assigned_to", hoteId).neq("status", "annule").in("scheduled_at", instants),
  ]);
  const court = (prenom: string, nom?: string | null) => [prenom, nom ? `${nom.trim()[0]}.` : ""].filter(Boolean).join(" ");
  const qui = (t: number) => {
    const a = (rdv ?? []).find((x) => Date.parse(x.debut as string) === t);
    if (a?.prenom) return court(String(a.prenom), a.nom as string | null);
    const c = (calls ?? []).find((x) => Date.parse(x.scheduled_at as string) === t) as { contacts?: { full_name?: string } } | undefined;
    const n = c?.contacts?.full_name?.trim().split(/\s+/) ?? [];
    return n.length ? court(n[0], n[1]) : null;
  };
  return plages.map((x) => `RDV ${heure(x.debut)}–${heure(x.fin)}${qui(x.debut) ? ` avec ${qui(x.debut)}` : ""}`).join(", ");
}

serve(async (req) => {
  if (req.method === "OPTIONS") return new Response(null, { headers: cors });
  if (req.method !== "POST") return json({ error: "methode" }, 405);
  const db = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, { auth: { persistSession: false } });
  const p = await personne(req, db);
  if (!p) return json({ error: "session" }, 401);
  const b = await req.json().catch(() => ({}));

  try {
    switch (b?.action) {
      case "creneaux": {
        if (b.rdv_id) {
          const t = await rdvAutorise(db, p, b.rdv_id);
          if (!t) return json({ error: "rdv_introuvable" }, 404);
          const d = await disponibilites(db, t.ev, Date.now(), { sauf: t.rdv.id, equipe: true, seulement: typeof b.hote_id === "string" ? [b.hote_id] : undefined });
          return json({ creneaux: d.creneaux.map((x) => new Date(x).toISOString()) });
        }
        const ev = await evenementParCle(db, b.cle);
        if (!ev) return json({ error: "agenda_introuvable" }, 404);
        const chez = typeof b.hote_id === "string" ? [b.hote_id] : undefined;
        const d = await disponibilites(db, ev, Date.now(), { equipe: true, seulement: chez });
        return json({ creneaux: d.creneaux.map((x) => new Date(x).toISOString()) });
      }

      case "reserver": {
        const ev = await evenementParCle(db, b.cle);
        if (!ev) return json({ error: "agenda_introuvable" }, 404);
        const hotesEv = await hotesDe(db, ev.id);
        if (!p.ceo && !hotesEv.some((h) => h.hote_id === p.id)) return json({ error: "interdit" }, 403);
        const chezHote = typeof b.hote_id === "string" ? b.hote_id : undefined;
        if (chezHote && !p.ceo && chezHote !== p.id) return json({ error: "interdit" }, 403);
        const debut = Date.parse(b.debut);
        const prenom = texte(b.prenom, 60), email = texte(b.email, 200)?.toLowerCase() ?? null;
        const telephone = texte(b.telephone, 20)?.replace(/[\s.\-()]/g, "") ?? null;
        if (!Number.isFinite(debut)) return json({ error: "creneau_invalide" }, 400);
        if (!prenom || !email || !EMAIL.test(email)) return json({ error: "coordonnees" }, 400);
        if (!telephone || !E164.test(telephone)) return json({ error: "telephone" }, 400);
        const r = await reserver(db, ev, {
          debut, prenom, nom: texte(b.nom, 80), email, telephone, fuseau: "Europe/Paris", reponses: [], suivi: { src: "equipe" },
          origine: "equipe", creePar: p.id,
        }, Date.now(), { chezHote });
        return json({ ok: true, rdv: { id: r.rdv.id, debut: r.rdv.debut, hote: r.hote.nom_affiche } });
      }

      case "hotes": {
        const t = await rdvAutorise(db, p, b.rdv_id);
        if (!t) return json({ error: "rdv_introuvable" }, 404);
        const debut = Date.parse(t.rdv.debut);
        const maintenant = Date.now();
        const d = await disponibilites(db, t.ev, maintenant, { sauf: t.rdv.id, equipe: true });
        const r = { ...regles(t.ev), preavisMin: 0 };
        const autres = d.hotes.filter((h) => h.hote_id !== t.rdv.hote_id);
        return json({
          hotes: await Promise.all(autres.map(async (h) => {
            const libres = d.parHote.get(h.hote_id) ?? [];
            const libre = libres.includes(debut);
            // Prochain créneau libre de cet hôte après l'heure du rendez-vous (pour « déplacer et lui confier »).
            const prochain = libres.find((x) => x > debut && x >= maintenant) ?? null;
            let raison: string | null = null;
            if (!libre) {
              const calc = d.calculs.get(h.hote_id);
              if (d.retires.includes(h.hote_id)) raison = "agenda Google illisible : à reconnecter";
              else if (!calc) raison = "pas d'horaires pour cet agenda";
              else {
                const e = pourquoiPasLibre(calc, r, debut, maintenant);
                raison = e.texte;
                if (e.type === "rendez_vous") raison = await nommerRdv(db, h.hote_id, e.plages, calc.modele.fuseau) ?? raison;
              }
            }
            return {
              hote_id: h.hote_id, nom: h.nom_affiche, libre, raison,
              prochain: prochain === null ? null : new Date(prochain).toISOString(),
            };
          })),
        });
      }

      case "decaler":
      case "reattribuer": {
        const t = await rdvAutorise(db, p, b.rdv_id);
        if (!t) return json({ error: "rdv_introuvable" }, 404);
        const versHote = b.action === "reattribuer" ? (typeof b.hote_id === "string" ? b.hote_id : null) : undefined;
        if (b.action === "reattribuer" && !versHote) return json({ error: "hote" }, 400);
        // Réattribuer garde l'heure, sauf si l'équipe choisit le prochain créneau libre de l'hôte (« déplacer et lui confier »).
        const debut = b.action === "reattribuer" && typeof b.debut !== "string" ? Date.parse(t.rdv.debut) : Date.parse(b.debut);
        if (!Number.isFinite(debut)) return json({ error: "creneau_invalide" }, 400);
        const r = await decaler(db, t.ev, t.rdv, debut, "equipe", Date.now(), { versHote: versHote ?? undefined });
        await db.from("agenda_journal").insert({ rdv_id: r.rdv.id, type: b.action, details: { par: p.id } });
        return json({ ok: true, rdv: { id: r.rdv.id, debut: r.rdv.debut, hote: r.hote.nom_affiche } });
      }

      case "deplacer_libre": {
        const t = await rdvAutorise(db, p, b.rdv_id);
        if (!t) return json({ error: "rdv_introuvable" }, 404);
        if (t.rdv.statut !== "confirme") return json({ error: "deja_annule" }, 409);
        const debut = Date.parse(b.debut);
        if (!Number.isFinite(debut) || debut < Date.now() - 5 * 60_000) return json({ error: "creneau_invalide" }, 400);
        const duree = Date.parse(t.rdv.fin) - Date.parse(t.rdv.debut);
        const r = await suivreDeplacementExterne(db, t.ev, t.rdv, new Date(debut).toISOString(), new Date(debut + duree).toISOString(), { ecrireAgenda: true, type: "deplace_planning" });
        return json({ ok: true, rdv: { id: r.id, debut: r.debut } });
      }

      case "vue": {
        const du = Date.parse(b.du), au = Date.parse(b.au);
        if (!Number.isFinite(du) || !Number.isFinite(au) || au <= du || au - du > 15 * 86_400_000) return json({ error: "periode" }, 400);
        let q = db.from("agenda_hotes").select("hote_id, nom_affiche, fuseau").eq("actif", true).order("nom_affiche");
        if (!p.ceo) q = q.eq("hote_id", p.id);
        if (p.ceo && typeof b.hote_id === "string") q = q.eq("hote_id", b.hote_id);
        const { data: hotes } = await q;
        const ids = (hotes ?? []).map((h) => h.hote_id as string);
        if (!ids.length) return json({ hotes: [], rdvs: [], calls: [], dispos: [], occupe: [] });
        const debut = new Date(du).toISOString(), fin = new Date(au).toISOString();
        const [{ data: rdvs }, { data: calls }, { data: evs }] = await Promise.all([
          db.from("agenda_rdv").select("id, evenement_id, hote_id, debut, fin, prenom, nom, email, telephone, call_id, visio_url, origine")
            .in("hote_id", ids).eq("statut", "confirme").lt("debut", fin).gt("fin", debut),
          db.from("calls").select("id, assigned_to, scheduled_at, duration_minutes, raw_full_name, raw_phone, event_type, calendly_event_id, status")
            .in("assigned_to", ids).neq("status", "annule").gte("scheduled_at", debut).lt("scheduled_at", fin),
          db.from("agenda_evenements").select("id, cle, nom"),
        ]);
        const nomEv = new Map((evs ?? []).map((e) => [e.id as string, { cle: e.cle as string, nom: e.nom as string }]));
        // Horaires : union du modèle par défaut et des modèles choisis sur les agendas actifs de l'hôte.
        const dispos: { hote_id: string; debut: string; fin: string }[] = [];
        const occ: { hote_id: string; debut: string; fin: string }[] = [];
        const lisible: Record<string, boolean> = {};
        await Promise.all(ids.map(async (id) => {
          const { data: evh } = await db.from("agenda_evenement_hotes").select("horaire_id").eq("hote_id", id).eq("actif", true);
          const modeles = new Set<string | null>([null, ...(evh ?? []).map((x) => x.horaire_id as string | null)]);
          for (const hor of modeles) {
            const m = await modele(db, { hote_id: id, horaire_id: hor }, lendemain(heureLocale(du, "Europe/Paris").date, -1));
            if (!m) continue;
            for (let d = heureLocale(du, m.fuseau).date; d <= heureLocale(au, m.fuseau).date; d = lendemain(d)) {
              for (const pl of plagesDuJour(m, d)) dispos.push({ hote_id: id, debut: new Date(instantLocal(d, pl.debut, m.fuseau)).toISOString(), fin: new Date(instantLocal(d, pl.fin, m.fuseau)).toISOString() });
            }
          }
          try {
            for (const o of await occupe(db, id, new Date(du), new Date(au))) occ.push({ hote_id: id, debut: new Date(o.debut).toISOString(), fin: new Date(o.fin).toISOString() });
            lisible[id] = true;
          } catch {
            lisible[id] = false;
          }
        }));
        // Les rendez-vous eux-mêmes (et les calls Calendly) sont aussi dans l'agenda
        // perso : sans ce retrait, chacun s'afficherait deux fois, une fois en
        // « Occupé » derrière le bloc du rendez-vous (constaté au test du 28/11).
        const callsCalendly = (calls ?? []).filter((c) => !String(c.calendly_event_id ?? "").startsWith("agenda:"));
        const pris = (id: string) => [
          ...(rdvs ?? []).filter((r) => r.hote_id === id).map((r) => [Date.parse(r.debut as string), Date.parse(r.fin as string)] as const),
          ...callsCalendly.filter((c) => c.assigned_to === id).map((c) => {
            const d = Date.parse(c.scheduled_at as string);
            return [d, d + ((c.duration_minutes as number) || 30) * 60_000] as const;
          }),
        ];
        const occupeAffiche = occ.flatMap((o) => {
          let morceaux: [number, number][] = [[Date.parse(o.debut), Date.parse(o.fin)]];
          for (const [a, z] of pris(o.hote_id)) {
            morceaux = morceaux.flatMap(([d, f]) => (z <= d || a >= f ? [[d, f]] : [...(a > d ? [[d, a]] : []), ...(z < f ? [[z, f]] : [])]) as [number, number][]);
          }
          return morceaux.filter(([d, f]) => f - d >= 5 * 60_000)
            .map(([d, f]) => ({ hote_id: o.hote_id, debut: new Date(d).toISOString(), fin: new Date(f).toISOString() }));
        });
        return json({
          hotes: (hotes ?? []).map((h) => ({ ...h, agenda_lisible: lisible[h.hote_id as string] ?? true })),
          rdvs: (rdvs ?? []).map((r) => ({ ...r, agenda: nomEv.get(r.evenement_id as string) ?? null })),
          calls: callsCalendly,
          dispos, occupe: occupeAffiche,
        });
      }

      case "annuler": {
        const t = await rdvAutorise(db, p, b.rdv_id);
        if (!t) return json({ error: "rdv_introuvable" }, 404);
        await annuler(db, t.ev, t.rdv, t.rdv.hote_id === p.id ? "hote" : "equipe", texte(b.motif, 500));
        return json({ ok: true });
      }

      default:
        return json({ error: "action" }, 400);
    }
  } catch (e) {
    if (e instanceof Refus) return json({ error: e.code }, e.code === "interne" ? 500 : 409);
    console.error("[agenda-equipe]", b?.action, e);
    return json({ error: "interne" }, 500);
  }
});
