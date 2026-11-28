// ─────────────────────────────────────────────────────────────────────────
// agenda-connexion — « Connecter mon agenda » (moteur de rendez-vous, 28/11/2026)
//
// Les closers n'ont pas de Google Workspace : chacun connecte SON agenda
// (Gmail perso…) par OAuth, comme sur Calendly. Le jeton de rafraîchissement
// part dans Supabase Vault ; la table agenda_connexions ne garde que l'e-mail
// du compte, l'état et la liste des agendas (et lesquels bloquent les créneaux).
//
//   POST { action: "demarrer", fournisseur: "google" }      (session de l'hôte)
//        → { url } : la page redirige vers Google.
//   POST { action: "demarrer", fournisseur: "microsoft" }   (Outlook / Hotmail, dès que l'appli Microsoft est configurée)
//   GET  /google/retour?code&state                          (Google → Vercel → ici)
//   GET  /microsoft/retour?code&state                       (Microsoft → Vercel → ici)
//        → enregistre la connexion puis renvoie vers /agenda de la plateforme.
//   POST { action: "tester", connexion_id }                 (session)
//        → lit les créneaux occupés des 7 prochains jours (preuve que ça marche).
//   POST { action: "rafraichir_calendriers", connexion_id }  (session)
//   POST { action: "deconnecter", connexion_id }             (session)
//
// Verify JWT: false (le retour de Google arrive sans session) ; les actions POST
// vérifient elles-mêmes la session, l'état OAuth protège le retour (usage
// unique, 10 min, PKCE). L'adresse de retour reste sur notre domaine (réécriture
// Vercel /agenda/google/retour), comme l'exigera la vérification Google.
// ─────────────────────────────────────────────────────────────────────────
import { serve } from "https://deno.land/std@0.168.0/http/server.ts";
import { createClient, type SupabaseClient } from "https://esm.sh/@supabase/supabase-js@2";
import {
  aleatoire, defiPkce, echangerCode, emailDuJeton, ErreurGoogle, PORTEES_GOOGLE_OBLIGATOIRES, revoquer, urlAutorisation,
} from "../_shared/agenda_google.ts";
import { echangerCodeMicrosoft, emailMicrosoft, ErreurMicrosoft, microsoftConfigure, urlAutorisationMicrosoft } from "../_shared/agenda_microsoft.ts";
import { acces, aReconnecter, listerCalendriersCx, occupationsCx, type Connexion } from "../_shared/agenda/fournisseurs.ts";

const PAGE = "https://plateforme.albarakaecosysteme.com/agenda";
const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
};
const json = (d: unknown, status = 200) =>
  new Response(JSON.stringify(d), { status, headers: { ...cors, "Content-Type": "application/json" } });
const versPage = (params: Record<string, string>) =>
  new Response(null, { status: 302, headers: { Location: `${PAGE}?${new URLSearchParams(params)}` } });

const admin = (): SupabaseClient =>
  createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, { auth: { persistSession: false } });

async function journal(db: SupabaseClient, connexion_id: string | null, type: string, details: Record<string, unknown> = {}) {
  await db.from("agenda_journal").insert({ connexion_id, type, details }).then(() => undefined, () => undefined);
}

/** La personne connectée (session de la plateforme), si elle fait partie de l'équipe. */
async function personne(req: Request, db: SupabaseClient) {
  const jwt = (req.headers.get("Authorization") ?? "").replace(/^Bearer\s+/i, "");
  if (!jwt) return null;
  const { data } = await db.auth.getUser(jwt);
  const u = data?.user;
  if (!u) return null;
  const { data: p } = await db.from("profiles").select("id, role, full_name").eq("id", u.id).maybeSingle();
  if (!p) return null;
  return { id: u.id as string, email: (u.email ?? "").toLowerCase(), role: p.role as string, nom: (p.full_name as string) ?? "" };
}

/** Crée la fiche « hôte » au premier branchement (membre de l'équipe seulement). */
async function assurerHote(db: SupabaseClient, p: { id: string; email: string; role: string; nom: string }) {
  const { data } = await db.from("agenda_hotes").select("hote_id").eq("hote_id", p.id).maybeSingle();
  if (data) return true;
  if (!["ceo", "collaborateur"].includes(p.role) || !p.email) return false;
  const nom = p.nom.toLowerCase().replace(/(^|[\s-])\S/g, (c) => c.toUpperCase());
  const { error } = await db.from("agenda_hotes").insert({ hote_id: p.id, nom_affiche: nom || p.email, email_reponse: p.email });
  return !error;
}

async function connexionAutorisee(db: SupabaseClient, p: { id: string; role: string }, id: unknown) {
  if (typeof id !== "string") return null;
  const { data } = await db.from("agenda_connexions").select("id, hote_id, fournisseur, compte_email, agenda_ecriture").eq("id", id).maybeSingle();
  if (!data || (data.hote_id !== p.id && p.role !== "ceo")) return null;
  return data;
}

async function enregistrerCalendriers(db: SupabaseClient, connexionId: string, fournisseur: Connexion["fournisseur"], jeton: string) {
  const cals = await listerCalendriersCx(fournisseur, jeton);
  const { data: existants } = await db.from("agenda_connexion_calendriers").select("calendrier_id, bloque").eq("connexion_id", connexionId);
  const avant = new Map((existants ?? []).map((c) => [c.calendrier_id as string, c.bloque as boolean]));
  // Par défaut seul l'agenda principal bloque, comme sur Calendly ; un choix déjà fait est gardé.
  const lignes = cals.map((c) => ({ connexion_id: connexionId, calendrier_id: c.id, nom: c.nom, bloque: avant.get(c.id) ?? c.principal }));
  if (lignes.length) await db.from("agenda_connexion_calendriers").upsert(lignes, { onConflict: "connexion_id,calendrier_id" });
  const ids = new Set(cals.map((c) => c.id));
  const disparus = [...avant.keys()].filter((k) => !ids.has(k));
  if (disparus.length) await db.from("agenda_connexion_calendriers").delete().eq("connexion_id", connexionId).in("calendrier_id", disparus);
  return cals.length;
}

// ── Retour de Google ou de Microsoft ───────────────────────────────────
async function retour(url: URL, fournisseur: "google" | "microsoft") {
  const db = admin();
  const etat = url.searchParams.get("state") ?? "";
  const code = url.searchParams.get("code");
  if (!etat) return versPage({ connexion: "erreur", detail: "etat_absent" });
  const { data: e } = await db.from("agenda_oauth_etats").select("*").eq("etat", etat).maybeSingle();
  if (e) await db.from("agenda_oauth_etats").delete().eq("etat", etat); // usage unique
  if (!e || new Date(e.expire_le) < new Date() || e.fournisseur !== fournisseur) return versPage({ connexion: "erreur", detail: "lien_expire" });
  if (url.searchParams.get("error")) return versPage({ connexion: "refus" });
  if (!code) return versPage({ connexion: "erreur", detail: "code_absent" });

  try {
    let email: string | null, rt: string | undefined, jeton: string, portees: string[];
    if (fournisseur === "google") {
      const t = await echangerCode(code, e.verificateur);
      portees = (t.scope ?? "").split(" ");
      const manquantes = PORTEES_GOOGLE_OBLIGATOIRES.filter((p) => !portees.includes(p));
      if (manquantes.length) {
        await journal(db, null, "connexion_portees_manquantes", { hote_id: e.hote_id, manquantes });
        return versPage({ connexion: "portees", detail: String(manquantes.length) });
      }
      email = emailDuJeton(t.id_token); rt = t.refresh_token; jeton = t.access_token;
    } else {
      const t = await echangerCodeMicrosoft(code, e.verificateur);
      portees = (t.scope ?? "").split(" ");
      if (!portees.some((p) => /Calendars\.ReadWrite$/i.test(p))) return versPage({ connexion: "portees", detail: "1" });
      email = emailMicrosoft(t.id_token); rt = t.refresh_token; jeton = t.access_token;
    }
    if (!rt) return versPage({ connexion: "erreur", detail: "sans_jeton" });
    if (!email) return versPage({ connexion: "erreur", detail: "sans_email" });

    const { data: cx, error } = await db.from("agenda_connexions")
      .upsert({ hote_id: e.hote_id, fournisseur, compte_email: email, portees, statut: "ok", derniere_erreur: null, erreur_depuis: null },
        { onConflict: "hote_id,fournisseur,compte_email" })
      .select("id").single();
    if (error || !cx) throw new Error(error?.message ?? "connexion non enregistrée");
    const { error: ev } = await db.rpc("agenda_connexion_enregistrer_jeton", { p_connexion_id: cx.id, p_jeton: rt });
    if (ev) throw new Error(ev.message);
    const n = await enregistrerCalendriers(db, cx.id, fournisseur, jeton);
    await journal(db, cx.id, "connexion_ok", { fournisseur, calendriers: n });
    return versPage({ connexion: "ok", compte: email });
  } catch (err) {
    console.error(`[agenda-connexion] retour ${fournisseur} :`, err);
    await journal(db, null, "connexion_erreur", { hote_id: e.hote_id, fournisseur, message: String((err as Error)?.message ?? err) });
    return versPage({ connexion: "erreur", detail: fournisseur });
  }
}

serve(async (req) => {
  if (req.method === "OPTIONS") return new Response(null, { headers: cors });
  const url = new URL(req.url);
  if (req.method === "GET" && url.pathname.endsWith("/google/retour")) return retour(url, "google");
  if (req.method === "GET" && url.pathname.endsWith("/microsoft/retour")) return retour(url, "microsoft");
  if (req.method !== "POST") return json({ error: "methode" }, 405);

  const db = admin();
  const p = await personne(req, db);
  if (!p) return json({ error: "session" }, 401);
  const body = await req.json().catch(() => ({}));

  try {
    switch (body?.action) {
      case "demarrer": {
        const f = body.fournisseur;
        if (f !== "google" && f !== "microsoft") return json({ error: "fournisseur_indisponible" }, 400);
        if (f === "microsoft" && !microsoftConfigure()) return json({ error: "fournisseur_indisponible" }, 400);
        if (!(await assurerHote(db, p))) return json({ error: "pas_hote" }, 403);
        const etat = aleatoire(32), verificateur = aleatoire(48);
        await db.from("agenda_oauth_etats").delete().lt("expire_le", new Date().toISOString());
        const { error } = await db.from("agenda_oauth_etats").insert({ etat, hote_id: p.id, fournisseur: f, verificateur });
        if (error) throw new Error(error.message);
        const defi = await defiPkce(verificateur);
        return json({ url: f === "google" ? urlAutorisation(etat, defi, p.email || null) : urlAutorisationMicrosoft(etat, defi, p.email || null) });
      }
      case "tester": {
        const c = await connexionAutorisee(db, p, body.connexion_id);
        if (!c) return json({ error: "introuvable" }, 404);
        const { data: cals } = await db.from("agenda_connexion_calendriers").select("calendrier_id").eq("connexion_id", c.id).eq("bloque", true);
        const debut = new Date(), fin = new Date(Date.now() + 7 * 86_400_000);
        const occ = await occupationsCx(db, c as Connexion, (cals ?? []).map((x) => x.calendrier_id as string), debut, fin);
        await db.from("agenda_connexions").update({ derniere_lecture: new Date().toISOString(), statut: "ok", derniere_erreur: null, erreur_depuis: null }).eq("id", c.id);
        return json({ ok: true, agendas_lus: (cals ?? []).length, creneaux_occupes_7j: occ.length });
      }
      case "rafraichir_calendriers": {
        const c = await connexionAutorisee(db, p, body.connexion_id);
        if (!c) return json({ error: "introuvable" }, 404);
        const n = await enregistrerCalendriers(db, c.id, c.fournisseur as Connexion["fournisseur"], await acces(db, c as Connexion));
        return json({ ok: true, calendriers: n });
      }
      case "deconnecter": {
        const c = await connexionAutorisee(db, p, body.connexion_id);
        if (!c) return json({ error: "introuvable" }, 404);
        const { data: rt } = await db.rpc("agenda_connexion_jeton", { p_connexion_id: c.id });
        if (rt && c.fournisseur === "google") await revoquer(rt as string);
        await db.from("agenda_connexions").delete().eq("id", c.id); // le secret Vault part avec (trigger)
        await journal(db, null, "deconnexion", { hote_id: c.hote_id, compte: c.compte_email, par: p.id });
        return json({ ok: true });
      }
      default:
        return json({ error: "action" }, 400);
    }
  } catch (err) {
    console.error("[agenda-connexion]", body?.action, err);
    if (err instanceof ErreurGoogle || err instanceof ErreurMicrosoft) return json({ error: aReconnecter(err) ? "a_reconnecter" : "fournisseur", message: err.message }, 502);
    return json({ error: "interne" }, 500);
  }
});
