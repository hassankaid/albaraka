// ─────────────────────────────────────────────────────────────────────────
// Moteur de rendez-vous : accès à l'agenda Outlook / Hotmail d'un hôte (28/11/2026).
//
// Même rôle que agenda_google.ts, par Microsoft Graph, pour les comptes
// personnels (outlook.com, hotmail.fr, live.fr…) et professionnels. Application
// « multi-locataire + comptes personnels », autorité /common, permissions
// déléguées : openid, email, offline_access, Calendars.ReadWrite.
//
// ⚠️ Microsoft renouvelle le jeton de rafraîchissement à chaque usage : le
// nouveau doit être réenregistré (sinon la connexion finit par expirer).
// ─────────────────────────────────────────────────────────────────────────

export const PORTEES_MICROSOFT = ["openid", "email", "offline_access", "https://graph.microsoft.com/Calendars.ReadWrite"];
export const RETOUR_MICROSOFT = "https://plateforme.albarakaecosysteme.com/agenda/microsoft/retour";
const AUTORITE = "https://login.microsoftonline.com/common/oauth2/v2.0";
const GRAPH = "https://graph.microsoft.com/v1.0";

export class ErreurMicrosoft extends Error {
  constructor(public statut: number, public code: string, message: string) {
    super(message);
  }
  get aReconnecter() {
    return this.code === "invalid_grant" || this.code === "interaction_required" || this.statut === 401;
  }
}

function identifiants() {
  const id = Deno.env.get("MICROSOFT_AGENDA_CLIENT_ID");
  const secret = Deno.env.get("MICROSOFT_AGENDA_CLIENT_SECRET");
  if (!id || !secret) throw new Error("MICROSOFT_AGENDA_CLIENT_ID / _SECRET absents des secrets Supabase");
  return { id, secret };
}

export function microsoftConfigure(): boolean {
  return !!Deno.env.get("MICROSOFT_AGENDA_CLIENT_ID") && !!Deno.env.get("MICROSOFT_AGENDA_CLIENT_SECRET");
}

export function urlAutorisationMicrosoft(etat: string, defi: string, indice?: string | null): string {
  const u = new URL(`${AUTORITE}/authorize`);
  u.searchParams.set("client_id", identifiants().id);
  u.searchParams.set("response_type", "code");
  u.searchParams.set("redirect_uri", RETOUR_MICROSOFT);
  u.searchParams.set("response_mode", "query");
  u.searchParams.set("scope", PORTEES_MICROSOFT.join(" "));
  u.searchParams.set("state", etat);
  u.searchParams.set("code_challenge", defi);
  u.searchParams.set("code_challenge_method", "S256");
  u.searchParams.set("prompt", "select_account");
  if (indice) u.searchParams.set("login_hint", indice);
  return u.toString();
}

type Jetons = { access_token: string; refresh_token?: string; id_token?: string; scope?: string; expires_in: number };

async function jeton(corps: Record<string, string>): Promise<Jetons> {
  const { id, secret } = identifiants();
  const r = await fetch(`${AUTORITE}/token`, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ client_id: id, client_secret: secret, scope: PORTEES_MICROSOFT.join(" "), ...corps }),
  });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new ErreurMicrosoft(r.status, j.error ?? "erreur", j.error_description ?? `jeton refusé (${r.status})`);
  return j as Jetons;
}

export function echangerCodeMicrosoft(code: string, verificateur: string) {
  return jeton({ grant_type: "authorization_code", code, code_verifier: verificateur, redirect_uri: RETOUR_MICROSOFT });
}

/** Jeton d'accès + éventuel NOUVEAU jeton de rafraîchissement (à réenregistrer). */
export async function rafraichirMicrosoft(jetonRafraichissement: string): Promise<{ acces: string; nouveau?: string }> {
  const j = await jeton({ grant_type: "refresh_token", refresh_token: jetonRafraichissement });
  return { acces: j.access_token, nouveau: j.refresh_token && j.refresh_token !== jetonRafraichissement ? j.refresh_token : undefined };
}

/** E-mail du compte : claim « email », sinon « preferred_username » (comptes personnels). */
export function emailMicrosoft(idToken?: string): string | null {
  if (!idToken) return null;
  try {
    const p = idToken.split(".")[1].replace(/-/g, "+").replace(/_/g, "/");
    const j = JSON.parse(atob(p + "=".repeat((4 - (p.length % 4)) % 4)));
    const e = j.email ?? j.preferred_username;
    return typeof e === "string" && e.includes("@") ? e.toLowerCase() : null;
  } catch {
    return null;
  }
}

async function appel(acces: string, chemin: string, init: RequestInit = {}) {
  const r = await fetch(GRAPH + chemin, {
    ...init,
    headers: { Authorization: `Bearer ${acces}`, "Content-Type": "application/json", Prefer: 'outlook.timezone="UTC"', ...(init.headers ?? {}) },
    signal: AbortSignal.timeout(10_000),
  });
  if (r.status === 204) return null;
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new ErreurMicrosoft(r.status, j?.error?.code ?? "erreur", j?.error?.message ?? `Microsoft Graph ${r.status}`);
  return j;
}

export async function listerCalendriersMicrosoft(acces: string) {
  const j = await appel(acces, "/me/calendars?$select=id,name,isDefaultCalendar,canEdit&$top=100");
  return ((j?.value ?? []) as { id: string; name: string; isDefaultCalendar?: boolean; canEdit?: boolean }[])
    .map((c) => ({ id: c.id, nom: c.name, principal: c.isDefaultCalendar === true, acces: c.canEdit ? "writer" : "reader" }));
}

/** Créneaux occupés (tout ce qui n'est pas « libre » ni annulé) sur les agendas donnés. */
export async function occupationsMicrosoft(acces: string, calendriers: string[], debut: Date, fin: Date) {
  const res: { debut: string; fin: string }[] = [];
  for (const id of calendriers) {
    let url: string | null = `/me/calendars/${encodeURIComponent(id)}/calendarView?startDateTime=${debut.toISOString()}&endDateTime=${fin.toISOString()}&$select=start,end,showAs,isCancelled&$top=250`;
    for (let page = 0; url && page < 10; page++) {
      const j = await appel(acces, url);
      for (const e of (j?.value ?? []) as { start: { dateTime: string }; end: { dateTime: string }; showAs?: string; isCancelled?: boolean }[]) {
        if (e.isCancelled || e.showAs === "free") continue;
        res.push({ debut: `${e.start.dateTime.replace(/\.\d+$/, "")}Z`, fin: `${e.end.dateTime.replace(/\.\d+$/, "")}Z` });
      }
      const suite = j?.["@odata.nextLink"] as string | undefined;
      url = suite ? suite.replace(GRAPH, "") : null;
    }
  }
  return res;
}

type EvenementAgenda = { titre: string; description: string; debut: Date; fin: Date; lieu?: string | null; rdvId: string };

function corps(e: EvenementAgenda) {
  return {
    subject: e.titre,
    body: { contentType: "text", content: e.description },
    start: { dateTime: e.debut.toISOString().replace("Z", ""), timeZone: "UTC" },
    end: { dateTime: e.fin.toISOString().replace("Z", ""), timeZone: "UTC" },
    location: e.lieu ? { displayName: e.lieu } : undefined,
    isReminderOn: true,
    reminderMinutesBeforeStart: 15,
    showAs: "busy",
  };
}

/** Écrit le rendez-vous dans l'agenda de l'hôte, sans invité (aucune invitation envoyée). */
export async function creerEvenementMicrosoft(acces: string, calendrier: string, e: EvenementAgenda): Promise<string> {
  const chemin = calendrier === "primary" ? "/me/events" : `/me/calendars/${encodeURIComponent(calendrier)}/events`;
  const j = await appel(acces, chemin, { method: "POST", body: JSON.stringify(corps(e)) });
  return String(j.id);
}

export async function modifierEvenementMicrosoft(acces: string, eventId: string, e: EvenementAgenda): Promise<void> {
  await appel(acces, `/me/events/${encodeURIComponent(eventId)}`, { method: "PATCH", body: JSON.stringify(corps(e)) });
}

export async function supprimerEvenementMicrosoft(acces: string, eventId: string): Promise<void> {
  try {
    await appel(acces, `/me/events/${encodeURIComponent(eventId)}`, { method: "DELETE" });
  } catch (e) {
    if (e instanceof ErreurMicrosoft && e.statut === 404) return;
    throw e;
  }
}

/** État actuel d'un événement écrit par le moteur (synchro des changements faits dans Outlook). */
export async function lireEvenementMicrosoft(acces: string, eventId: string): Promise<{ etat: "absent" } | { etat: "present"; debut: string; fin: string }> {
  try {
    const j = await appel(acces, `/me/events/${encodeURIComponent(eventId)}?$select=start,end,isCancelled,isAllDay`);
    if (!j || j.isCancelled || j.isAllDay) return { etat: "absent" };
    return { etat: "present", debut: new Date(`${j.start.dateTime.replace(/\.\d+$/, "")}Z`).toISOString(), fin: new Date(`${j.end.dateTime.replace(/\.\d+$/, "")}Z`).toISOString() };
  } catch (e) {
    if (e instanceof ErreurMicrosoft && e.statut === 404) return { etat: "absent" };
    throw e;
  }
}
