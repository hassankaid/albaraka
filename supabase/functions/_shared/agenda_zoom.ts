// ─────────────────────────────────────────────────────────────────────────
// Moteur de rendez-vous : réunions Zoom des agendas en visio (28/11/2026).
//
// Comme Calendly (lieu « Zoom » du coaching) : une réunion Zoom UNIQUE par
// rendez-vous, créée sur le compte Zoom d'Al Baraka par l'application
// « Al Baraka Agenda » (serveur à serveur, portées meeting:write / update /
// delete:meeting:admin). Le lien part dans les e-mails, l'invitation .ics et
// l'agenda de l'hôte ; déplacé → la réunion suit ; annulé → supprimée.
// Secrets : ZOOM_ACCOUNT_ID, ZOOM_CLIENT_ID, ZOOM_CLIENT_SECRET.
// ─────────────────────────────────────────────────────────────────────────

const API = "https://api.zoom.us/v2";

export function zoomConfigure(): boolean {
  return !!Deno.env.get("ZOOM_ACCOUNT_ID") && !!Deno.env.get("ZOOM_CLIENT_ID") && !!Deno.env.get("ZOOM_CLIENT_SECRET");
}

let cache: { jeton: string; expire: number } | null = null;

async function jeton(): Promise<string> {
  if (cache && cache.expire > Date.now() + 60_000) return cache.jeton;
  const compte = Deno.env.get("ZOOM_ACCOUNT_ID"), id = Deno.env.get("ZOOM_CLIENT_ID"), secret = Deno.env.get("ZOOM_CLIENT_SECRET");
  if (!compte || !id || !secret) throw new Error("Identifiants Zoom absents des secrets Supabase");
  const r = await fetch(`https://zoom.us/oauth/token?grant_type=account_credentials&account_id=${encodeURIComponent(compte)}`, {
    method: "POST",
    headers: { Authorization: `Basic ${btoa(`${id}:${secret}`)}` },
  });
  const j = await r.json().catch(() => ({}));
  if (!r.ok || !j.access_token) throw new Error(`Zoom a refusé le jeton (${r.status}) : ${j.reason ?? j.error ?? ""}`);
  cache = { jeton: j.access_token, expire: Date.now() + (j.expires_in ?? 3600) * 1000 };
  return cache.jeton;
}

async function appel(chemin: string, init: RequestInit = {}) {
  const r = await fetch(API + chemin, {
    ...init,
    headers: { Authorization: `Bearer ${await jeton()}`, "Content-Type": "application/json", ...(init.headers ?? {}) },
    signal: AbortSignal.timeout(10_000),
  });
  if (r.status === 204) return null;
  const j = await r.json().catch(() => ({}));
  if (!r.ok) {
    const e = new Error(`Zoom ${r.status} : ${j.message ?? ""}`) as Error & { statut?: number };
    e.statut = r.status;
    throw e;
  }
  return j;
}

export type Reunion = { sujet: string; debut: Date; dureeMin: number };

function corps(r: Reunion) {
  return {
    topic: r.sujet.slice(0, 200),
    type: 2, // réunion programmée
    start_time: r.debut.toISOString().replace(/\.\d{3}Z$/, "Z"),
    timezone: "Europe/Paris",
    duration: r.dureeMin,
    settings: {
      join_before_host: true, // l'élève peut entrer même si le coach a une minute de retard
      waiting_room: false,
      approval_type: 2, // pas d'inscription
      host_video: true,
      participant_video: true,
      mute_upon_entry: false,
    },
  };
}

/** Crée la réunion sur le compte Zoom d'Al Baraka ; renvoie son identifiant et le lien à donner au participant. */
export async function creerReunion(r: Reunion): Promise<{ id: string; lien: string }> {
  const j = await appel("/users/me/meetings", { method: "POST", body: JSON.stringify(corps(r)) });
  return { id: String(j.id), lien: String(j.join_url) };
}

export async function modifierReunion(id: string, r: Reunion): Promise<void> {
  await appel(`/meetings/${encodeURIComponent(id)}`, { method: "PATCH", body: JSON.stringify(corps(r)) });
}

export async function supprimerReunion(id: string): Promise<void> {
  try {
    await appel(`/meetings/${encodeURIComponent(id)}?schedule_for_reminder=false`, { method: "DELETE" });
  } catch (e) {
    if ((e as { statut?: number }).statut === 404) return; // déjà supprimée
    throw e;
  }
}
