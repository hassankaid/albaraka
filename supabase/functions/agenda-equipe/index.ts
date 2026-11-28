// ─────────────────────────────────────────────────────────────────────────
// agenda-equipe — actions de l'équipe sur les rendez-vous du moteur interne (28/11/2026).
//
//   POST { action: "creneaux", cle } | { action: "creneaux", rdv_id, hote_id? }
//        → créneaux libres (sans préavis : c'est l'équipe qui agit)
//   POST { action: "reserver", cle, debut, prenom, nom?, email, telephone }
//        → réserver pour un prospect (mêmes e-mails, même CRM)
//   POST { action: "decaler", rdv_id, debut }
//   POST { action: "reattribuer", rdv_id, hote_id }   (même heure, autre hôte libre)
//   POST { action: "annuler", rdv_id, motif? }
//   POST { action: "hotes", rdv_id }                   → hôtes possibles pour réattribuer
//
// Session obligatoire. Le CEO agit sur tout ; un membre de l'équipe sur ses
// propres rendez-vous (et peut réserver pour un prospect sur un agenda où il
// reçoit des rendez-vous). Verify JWT: false, la session est vérifiée ici.
// ─────────────────────────────────────────────────────────────────────────
import { serve } from "https://deno.land/std@0.168.0/http/server.ts";
import { createClient, type SupabaseClient } from "https://esm.sh/@supabase/supabase-js@2";
import { disponibilites, evenementParCle, hotesDe, type Evenement } from "../_shared/agenda/disponibilites.ts";
import { annuler, COLONNES_RDV, decaler, Refus, reserver, type Rdv } from "../_shared/agenda/reservation.ts";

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
        const d = await disponibilites(db, ev, Date.now(), { equipe: true });
        return json({ creneaux: d.creneaux.map((x) => new Date(x).toISOString()) });
      }

      case "reserver": {
        const ev = await evenementParCle(db, b.cle);
        if (!ev) return json({ error: "agenda_introuvable" }, 404);
        if (!p.ceo && !(await hotesDe(db, ev.id)).some((h) => h.hote_id === p.id)) return json({ error: "interdit" }, 403);
        const debut = Date.parse(b.debut);
        const prenom = texte(b.prenom, 60), email = texte(b.email, 200)?.toLowerCase() ?? null;
        const telephone = texte(b.telephone, 20)?.replace(/[\s.\-()]/g, "") ?? null;
        if (!Number.isFinite(debut)) return json({ error: "creneau_invalide" }, 400);
        if (!prenom || !email || !EMAIL.test(email)) return json({ error: "coordonnees" }, 400);
        if (!telephone || !E164.test(telephone)) return json({ error: "telephone" }, 400);
        const r = await reserver(db, ev, {
          debut, prenom, nom: texte(b.nom, 80), email, telephone, fuseau: "Europe/Paris", reponses: [], suivi: { src: "equipe" },
          origine: "equipe", creePar: p.id,
        });
        return json({ ok: true, rdv: { id: r.rdv.id, debut: r.rdv.debut, hote: r.hote.nom_affiche } });
      }

      case "hotes": {
        const t = await rdvAutorise(db, p, b.rdv_id);
        if (!t) return json({ error: "rdv_introuvable" }, 404);
        const debut = Date.parse(t.rdv.debut);
        const d = await disponibilites(db, t.ev, Date.now(), { sauf: t.rdv.id, equipe: true });
        return json({
          hotes: d.hotes.filter((h) => h.hote_id !== t.rdv.hote_id).map((h) => ({
            hote_id: h.hote_id, nom: h.nom_affiche, libre: !!d.parHote.get(h.hote_id)?.includes(debut),
          })),
        });
      }

      case "decaler":
      case "reattribuer": {
        const t = await rdvAutorise(db, p, b.rdv_id);
        if (!t) return json({ error: "rdv_introuvable" }, 404);
        const versHote = b.action === "reattribuer" ? (typeof b.hote_id === "string" ? b.hote_id : null) : undefined;
        if (b.action === "reattribuer" && !versHote) return json({ error: "hote" }, 400);
        const debut = b.action === "reattribuer" ? Date.parse(t.rdv.debut) : Date.parse(b.debut);
        if (!Number.isFinite(debut)) return json({ error: "creneau_invalide" }, 400);
        const r = await decaler(db, t.ev, t.rdv, debut, "equipe", Date.now(), { versHote: versHote ?? undefined });
        await db.from("agenda_journal").insert({ rdv_id: r.rdv.id, type: b.action, details: { par: p.id } });
        return json({ ok: true, rdv: { id: r.rdv.id, debut: r.rdv.debut, hote: r.hote.nom_affiche } });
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
