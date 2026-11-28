// ─────────────────────────────────────────────────────────────────────────
// Moteur de rendez-vous : accès à l'agenda Google d'un hôte (28/11/2026).
//
// Pas de Google Workspace chez Al Baraka : chaque closer connecte SON compte
// (Gmail perso ou autre) par OAuth. On garde le jeton de rafraîchissement dans
// Supabase Vault (agenda_connexion_enregistrer_jeton) et on redemande un jeton
// d'accès à chaque usage.
//
// Portées demandées (projet Google Cloud « al-baraka-agenda ») :
//   openid + email                      → savoir quel compte est connecté
//   calendar.freebusy                   → lire les créneaux occupés (non sensible)
//   calendar.calendarlist.readonly      → lister les agendas du compte (non sensible)
//   calendar.events                     → écrire le rendez-vous (sensible)
// ─────────────────────────────────────────────────────────────────────────

export const PORTEES_GOOGLE = [
  "openid",
  "email",
  "https://www.googleapis.com/auth/calendar.freebusy",
  "https://www.googleapis.com/auth/calendar.calendarlist.readonly",
  "https://www.googleapis.com/auth/calendar.events",
];
/** Sans ces portées, la connexion ne sert à rien : on la refuse. */
export const PORTEES_GOOGLE_OBLIGATOIRES = PORTEES_GOOGLE.slice(2);

export const RETOUR_GOOGLE = "https://plateforme.albarakaecosysteme.com/agenda/google/retour";
const API = "https://www.googleapis.com/calendar/v3";

export class ErreurGoogle extends Error {
  constructor(public statut: number, public code: string, message: string) {
    super(message);
  }
  /** Le compte a retiré l'accès, ou le jeton a expiré : il faut reconnecter. */
  get aReconnecter() {
    return this.code === "invalid_grant" || this.statut === 401;
  }
}

function identifiants() {
  const id = Deno.env.get("GOOGLE_AGENDA_CLIENT_ID");
  const secret = Deno.env.get("GOOGLE_AGENDA_CLIENT_SECRET");
  if (!id || !secret) throw new Error("GOOGLE_AGENDA_CLIENT_ID / _SECRET absents des secrets Supabase");
  return { id, secret };
}

// ── PKCE ────────────────────────────────────────────────────────────────
function base64url(octets: Uint8Array): string {
  return btoa(String.fromCharCode(...octets)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}
export function aleatoire(n = 32): string {
  return base64url(crypto.getRandomValues(new Uint8Array(n)));
}
export async function defiPkce(verificateur: string): Promise<string> {
  const h = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(verificateur));
  return base64url(new Uint8Array(h));
}

// ── Autorisation ────────────────────────────────────────────────────────
export function urlAutorisation(etat: string, defi: string, indice?: string | null): string {
  const u = new URL("https://accounts.google.com/o/oauth2/v2/auth");
  u.searchParams.set("client_id", identifiants().id);
  u.searchParams.set("redirect_uri", RETOUR_GOOGLE);
  u.searchParams.set("response_type", "code");
  u.searchParams.set("scope", PORTEES_GOOGLE.join(" "));
  u.searchParams.set("access_type", "offline");
  u.searchParams.set("prompt", "consent"); // toujours un jeton de rafraîchissement
  u.searchParams.set("include_granted_scopes", "true");
  u.searchParams.set("state", etat);
  u.searchParams.set("code_challenge", defi);
  u.searchParams.set("code_challenge_method", "S256");
  if (indice) u.searchParams.set("login_hint", indice);
  return u.toString();
}

async function jeton(corps: Record<string, string>) {
  const { id, secret } = identifiants();
  const r = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ client_id: id, client_secret: secret, ...corps }),
  });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new ErreurGoogle(r.status, j.error ?? "erreur", j.error_description ?? `jeton refusé (${r.status})`);
  return j as { access_token: string; expires_in: number; refresh_token?: string; scope?: string; id_token?: string };
}

export function echangerCode(code: string, verificateur: string) {
  return jeton({ grant_type: "authorization_code", code, code_verifier: verificateur, redirect_uri: RETOUR_GOOGLE });
}

export async function jetonAcces(jetonRafraichissement: string): Promise<string> {
  return (await jeton({ grant_type: "refresh_token", refresh_token: jetonRafraichissement })).access_token;
}

export async function revoquer(jetonRafraichissement: string): Promise<void> {
  await fetch("https://oauth2.googleapis.com/revoke", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ token: jetonRafraichissement }),
  }).catch(() => undefined);
}

/** E-mail du compte, lu dans l'id_token reçu directement de Google (pas besoin de vérifier la signature). */
export function emailDuJeton(idToken?: string): string | null {
  if (!idToken) return null;
  try {
    const p = idToken.split(".")[1].replace(/-/g, "+").replace(/_/g, "/");
    const j = JSON.parse(atob(p + "=".repeat((4 - (p.length % 4)) % 4)));
    return typeof j.email === "string" ? j.email.toLowerCase() : null;
  } catch {
    return null;
  }
}

// ── API Agenda ──────────────────────────────────────────────────────────
async function appel(acces: string, chemin: string, init: RequestInit = {}) {
  const r = await fetch(API + chemin, {
    ...init,
    headers: { Authorization: `Bearer ${acces}`, "Content-Type": "application/json", ...(init.headers ?? {}) },
    signal: AbortSignal.timeout(10_000),
  });
  if (r.status === 204) return null;
  const j = await r.json().catch(() => ({}));
  if (!r.ok) {
    const e = j?.error ?? {};
    throw new ErreurGoogle(r.status, e.status ?? e.errors?.[0]?.reason ?? "erreur", e.message ?? `Google Agenda ${r.status}`);
  }
  return j;
}

export type CalendrierGoogle = { id: string; nom: string; principal: boolean; acces: string };

export async function listerCalendriers(acces: string): Promise<CalendrierGoogle[]> {
  const j = await appel(acces, "/users/me/calendarList?minAccessRole=freeBusyReader&maxResults=250");
  return (j?.items ?? []).map((c: Record<string, unknown>) => ({
    id: String(c.id),
    nom: String(c.summaryOverride ?? c.summary ?? c.id),
    principal: c.primary === true,
    acces: String(c.accessRole ?? ""),
  }));
}

export type Occupation = { debut: string; fin: string };

/** Créneaux occupés sur les agendas donnés. Un agenda illisible lève une erreur (on ne propose pas de créneau à l'aveugle). */
export async function occupations(acces: string, calendriers: string[], debut: Date, fin: Date): Promise<Occupation[]> {
  if (!calendriers.length) return [];
  const j = await appel(acces, "/freeBusy", {
    method: "POST",
    body: JSON.stringify({ timeMin: debut.toISOString(), timeMax: fin.toISOString(), items: calendriers.map((id) => ({ id })) }),
  });
  const res: Occupation[] = [];
  for (const [id, c] of Object.entries((j?.calendars ?? {}) as Record<string, { busy?: { start: string; end: string }[]; errors?: { reason: string }[] }>)) {
    if (c.errors?.length) throw new ErreurGoogle(502, c.errors[0].reason, `Agenda illisible (${id}) : ${c.errors[0].reason}`);
    for (const b of c.busy ?? []) res.push({ debut: b.start, fin: b.end });
  }
  return res;
}

export type EvenementAgenda = {
  titre: string;
  description: string;
  debut: Date;
  fin: Date;
  lieu?: string | null;
  rdvId: string;
};

function corpsEvenement(e: EvenementAgenda) {
  return {
    summary: e.titre,
    description: e.description,
    location: e.lieu ?? undefined,
    start: { dateTime: e.debut.toISOString() },
    end: { dateTime: e.fin.toISOString() },
    reminders: { useDefault: false, overrides: [{ method: "popup", minutes: 15 }] },
    extendedProperties: { private: { albaraka_rdv: e.rdvId } },
  };
}

/** Écrit le rendez-vous dans l'agenda de l'hôte, sans invité : le prospect reçoit NOTRE e-mail, pas une invitation du Gmail perso. */
export async function creerEvenement(acces: string, calendrier: string, e: EvenementAgenda): Promise<string> {
  const j = await appel(acces, `/calendars/${encodeURIComponent(calendrier)}/events?sendUpdates=none`, {
    method: "POST",
    body: JSON.stringify(corpsEvenement(e)),
  });
  return String(j.id);
}

export async function modifierEvenement(acces: string, calendrier: string, eventId: string, e: EvenementAgenda): Promise<void> {
  await appel(acces, `/calendars/${encodeURIComponent(calendrier)}/events/${encodeURIComponent(eventId)}?sendUpdates=none`, {
    method: "PATCH",
    body: JSON.stringify(corpsEvenement(e)),
  });
}

export async function supprimerEvenement(acces: string, calendrier: string, eventId: string): Promise<void> {
  try {
    await appel(acces, `/calendars/${encodeURIComponent(calendrier)}/events/${encodeURIComponent(eventId)}?sendUpdates=none`, { method: "DELETE" });
  } catch (e) {
    if (e instanceof ErreurGoogle && (e.statut === 404 || e.statut === 410)) return; // déjà supprimé à la main
    throw e;
  }
}

export type EtatEvenement = { etat: "absent" } | { etat: "present"; debut: string; fin: string };

/** État actuel d'un événement écrit par le moteur (synchro des changements faits dans l'agenda). */
export async function lireEvenement(acces: string, calendrier: string, eventId: string): Promise<EtatEvenement> {
  try {
    const j = await appel(acces, `/calendars/${encodeURIComponent(calendrier)}/events/${encodeURIComponent(eventId)}`);
    if (!j || j.status === "cancelled") return { etat: "absent" };
    const debut = j.start?.dateTime, fin = j.end?.dateTime;
    if (!debut || !fin) return { etat: "absent" }; // transformé en événement « journée entière » : on ne sait plus l'heure
    return { etat: "present", debut: new Date(debut).toISOString(), fin: new Date(fin).toISOString() };
  } catch (e) {
    if (e instanceof ErreurGoogle && (e.statut === 404 || e.statut === 410)) return { etat: "absent" };
    throw e;
  }
}
