// ─────────────────────────────────────────────────────────────────────────
// agenda-public — réservation de rendez-vous côté prospect (28/11/2026).
// Remplace Calendly : page de réservation, lien « gérer mon rendez-vous ».
//
//   POST { action: "evenement", cle, jeton? }            → l'agenda (nom, durée, question…)
//   POST { action: "creneaux", cle, jeton? }             → créneaux libres (ISO, UTC)
//   POST { action: "reserver", cle, debut, prenom, nom?, email, telephone, fuseau?, suivi?, jeton? }
//        → le rendez-vous + l'adresse de redirection, avec les MÊMES paramètres
//          que Calendly (event_start_time, invitee_email, invitee_full_name,
//          answer_1, assigned_to, event_type_name) : les pages de confirmation,
//          le pixel et les tests A/B existants marchent sans changement.
//   POST { action: "gestion", jeton_gestion }             → le rendez-vous, pour le gérer
//   POST { action: "creneaux_decalage", jeton_gestion }   → créneaux pour le décaler
//   POST { action: "decaler", jeton_gestion, debut }
//   POST { action: "annuler", jeton_gestion, motif? }
//
// Verify JWT: false (pages publiques). Le jeton de gestion (48 caractères
// aléatoires) n'est connu que du prospect (e-mail) et de l'équipe ; le jeton
// de réservation du coaching est celui du lien de paiement payé.
// ─────────────────────────────────────────────────────────────────────────
import { serve } from "https://deno.land/std@0.168.0/http/server.ts";
import { createClient, type SupabaseClient } from "https://esm.sh/@supabase/supabase-js@2";
import { disponibilites, evenementParCle, type Evenement } from "../_shared/agenda/disponibilites.ts";
import { annuler, COLONNES_RDV, decaler, Refus, reserver, type Rdv } from "../_shared/agenda/reservation.ts";

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const json = (d: unknown, status = 200) =>
  new Response(JSON.stringify(d), { status, headers: { ...cors, "Content-Type": "application/json" } });

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
const E164 = /^\+[1-9]\d{7,14}$/;
const texte = (v: unknown, max: number) => (typeof v === "string" && v.trim() ? v.trim().slice(0, max) : null);

/** Jeton de réservation du coaching payant : lien de paiement payé, pas encore utilisé. */
async function jetonValide(db: SupabaseClient, ev: Evenement, jeton: unknown): Promise<string | null> {
  if (ev.acces !== "jeton") return null;
  const t = typeof jeton === "string" ? jeton.trim().toUpperCase() : "";
  if (!/^ALB-PL-[A-Z0-9]{8}$/.test(t)) throw new Refus("creneau_invalide", "jeton_requis");
  const { data: lien } = await db.from("payment_links").select("id, sale_id, offre_coaching").eq("token", t).maybeSingle();
  if (!lien?.offre_coaching || !lien.sale_id) throw new Refus("creneau_invalide", "jeton_requis");
  const { data: deja } = await db.from("agenda_rdv").select("id").eq("jeton_reservation", t).neq("statut", "annule").limit(1);
  if (deja?.length) throw new Refus("creneau_pris", "deja_reserve");
  return t;
}

/** Coordonnées de l'élève qui a payé le coaching (pour pré-remplir le calendrier). */
async function prefillPaiement(db: SupabaseClient, jeton: string) {
  const { data: lien } = await db.from("payment_links").select("sale_id").eq("token", jeton).maybeSingle();
  if (!lien?.sale_id) return null;
  const { data: vente } = await db.from("sales").select("contacts!sales_contact_id_fkey(full_name, email, phone_normalized)").eq("id", lien.sale_id).maybeSingle();
  const c = (vente as { contacts?: { full_name?: string; email?: string; phone_normalized?: string } } | null)?.contacts;
  if (!c) return null;
  const [prenom, ...reste] = (c.full_name ?? "").trim().split(/\s+/);
  return { prenom: prenom || null, nom: reste.join(" ") || null, email: c.email ?? null, telephone: c.phone_normalized ?? null };
}

function suiviPropre(v: unknown): Record<string, unknown> {
  const s = (v && typeof v === "object" ? v : {}) as Record<string, unknown>;
  const res: Record<string, unknown> = {};
  for (const k of ["utm_source", "utm_medium", "utm_campaign", "utm_content", "utm_term", "src", "page", "referrer", "fbclid", "gclid", "ScCid", "ttclid", "visitor_id", "tunnel_variant", "ab_test_code"]) {
    const x = texte(s[k], 300);
    if (x) res[k] = x;
  }
  return res;
}

function redirection(ev: Evenement, rdv: Rdv, hote: string): string | null {
  if (!ev.redirection_url) return null;
  const u = new URL(ev.redirection_url);
  u.searchParams.set("event_type_name", ev.nom);
  u.searchParams.set("event_start_time", rdv.debut);
  u.searchParams.set("event_end_time", rdv.fin);
  u.searchParams.set("invitee_email", rdv.email);
  u.searchParams.set("invitee_full_name", [rdv.prenom, rdv.nom].filter(Boolean).join(" "));
  u.searchParams.set("invitee_first_name", rdv.prenom);
  if (rdv.nom) u.searchParams.set("invitee_last_name", rdv.nom);
  if (rdv.telephone) u.searchParams.set("answer_1", rdv.telephone);
  u.searchParams.set("assigned_to", hote);
  u.searchParams.set("rdv", rdv.jeton_gestion);
  return u.toString();
}

function publicEvenement(ev: Evenement) {
  return {
    cle: ev.cle, nom: ev.nom, description: ev.description, duree_min: ev.duree_min,
    lieu_type: ev.lieu_type, lieu_detail: ev.lieu_type === "telephone" ? null : ev.lieu_detail,
    question_telephone: ev.question_telephone, acces: ev.acces, fuseau_reference: "Europe/Paris",
  };
}

async function rdvParJeton(db: SupabaseClient, jeton: unknown): Promise<{ rdv: Rdv; ev: Evenement } | null> {
  if (typeof jeton !== "string" || !/^[0-9a-f]{48}$/.test(jeton)) return null;
  let { data: rdv } = await db.from("agenda_rdv").select(COLONNES_RDV).eq("jeton_gestion", jeton).maybeSingle();
  // Un lien d'un rendez-vous décalé suit la chaîne jusqu'au rendez-vous actuel.
  for (let i = 0; rdv && (rdv as Rdv).decale_vers && i < 10; i++) {
    ({ data: rdv } = await db.from("agenda_rdv").select(COLONNES_RDV).eq("id", (rdv as Rdv).decale_vers!).maybeSingle());
  }
  if (!rdv) return null;
  const { data: ev } = await db.from("agenda_evenements").select("*").eq("id", (rdv as Rdv).evenement_id).maybeSingle();
  return ev ? { rdv: rdv as Rdv, ev: ev as Evenement } : null;
}

serve(async (req) => {
  if (req.method === "OPTIONS") return new Response(null, { headers: cors });
  if (req.method !== "POST") return json({ error: "methode" }, 405);
  const db = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, { auth: { persistSession: false } });
  const b = await req.json().catch(() => ({}));

  try {
    switch (b?.action) {
      case "evenement":
      case "creneaux": {
        const ev = await evenementParCle(db, b.cle);
        if (!ev || !ev.actif) return json({ error: "agenda_introuvable" }, 404);
        const jeton = ev.acces === "jeton" ? await jetonValide(db, ev, b.jeton) : null;
        if (b.action === "evenement") return json({ evenement: { ...publicEvenement(ev), prefill: jeton ? await prefillPaiement(db, jeton) : null } });
        const d = await disponibilites(db, ev);
        return json({ creneaux: d.creneaux.map((x) => new Date(x).toISOString()) });
      }

      case "reserver": {
        const ev = await evenementParCle(db, b.cle);
        if (!ev || !ev.actif) return json({ error: "agenda_introuvable" }, 404);
        const jeton = await jetonValide(db, ev, b.jeton);
        const debut = Date.parse(b.debut);
        const prenom = texte(b.prenom, 60), nom = texte(b.nom, 80);
        const email = texte(b.email, 200)?.toLowerCase() ?? null;
        const telephone = texte(b.telephone, 20)?.replace(/[\s.\-()]/g, "") ?? null;
        if (!Number.isFinite(debut)) return json({ error: "creneau_invalide" }, 400);
        if (!prenom || prenom.length < 2) return json({ error: "prenom" }, 400);
        if (!email || !EMAIL.test(email)) return json({ error: "email" }, 400);
        if (!telephone || !E164.test(telephone)) return json({ error: "telephone" }, 400);
        if (b.site_web) return json({ error: "creneau_invalide" }, 400); // champ piège anti-robot
        const r = await reserver(db, ev, {
          debut, prenom, nom, email, telephone, fuseau: texte(b.fuseau, 60), reponses: [], suivi: suiviPropre(b.suivi),
          origine: "prospect", jetonReservation: jeton,
        });
        return json({
          ok: true,
          rdv: { debut: r.rdv.debut, fin: r.rdv.fin, hote: r.hote.nom_affiche, jeton_gestion: r.rdv.jeton_gestion },
          redirection: redirection(ev, r.rdv, r.hote.nom_affiche),
        });
      }

      case "gestion":
      case "creneaux_decalage": {
        const t = await rdvParJeton(db, b.jeton_gestion);
        if (!t) return json({ error: "rdv_introuvable" }, 404);
        const { data: h } = await db.from("agenda_hotes").select("nom_affiche").eq("hote_id", t.rdv.hote_id).maybeSingle();
        if (b.action === "gestion") {
          return json({
            evenement: publicEvenement(t.ev),
            rdv: {
              debut: t.rdv.debut, fin: t.rdv.fin, statut: t.rdv.statut, prenom: t.rdv.prenom, hote: h?.nom_affiche ?? null, jeton_gestion: t.rdv.jeton_gestion,
              visio_url: t.rdv.statut === "confirme" ? t.rdv.visio_url : null,
            },
            modifiable: t.rdv.statut === "confirme" && t.ev.annulation_autorisee && Date.parse(t.rdv.debut) > Date.now(),
          });
        }
        if (t.rdv.statut !== "confirme") return json({ error: "deja_annule" }, 409);
        const d = await disponibilites(db, t.ev, Date.now(), { sauf: t.rdv.id });
        return json({ creneaux: d.creneaux.map((x) => new Date(x).toISOString()) });
      }

      case "decaler":
      case "annuler": {
        const t = await rdvParJeton(db, b.jeton_gestion);
        if (!t) return json({ error: "rdv_introuvable" }, 404);
        if (!t.ev.annulation_autorisee || Date.parse(t.rdv.debut) <= Date.now()) return json({ error: "trop_tard" }, 409);
        if (b.action === "annuler") {
          await annuler(db, t.ev, t.rdv, "prospect", texte(b.motif, 500));
          return json({ ok: true });
        }
        const debut = Date.parse(b.debut);
        if (!Number.isFinite(debut)) return json({ error: "creneau_invalide" }, 400);
        const r = await decaler(db, t.ev, t.rdv, debut, "prospect");
        return json({ ok: true, rdv: { debut: r.rdv.debut, fin: r.rdv.fin, hote: r.hote.nom_affiche, jeton_gestion: r.rdv.jeton_gestion } });
      }

      default:
        return json({ error: "action" }, 400);
    }
  } catch (e) {
    if (e instanceof Refus) {
      const code = e.message === "jeton_requis" || e.message === "deja_reserve" ? e.message : e.code;
      return json({ error: code }, e.code === "interne" ? 500 : 409);
    }
    console.error("[agenda-public]", b?.action, e);
    return json({ error: "interne" }, 500);
  }
});
