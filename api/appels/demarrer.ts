// Analyse d'appels : lance une machine d'analyse (Vercel Sandbox, Paris) pour un appel déposé
// par un coach. Même machine modèle que le Studio (FFmpeg, Python) : studio/appel.py.
//
// POST /api/appels/demarrer   Authorization: Bearer <jeton Supabase du coach, ou de l'élève pour « transcrire »>
//   { appel_id, action: "transcrire" }      appel envoyé par un élève : transcription seule, l'analyse
//                                           attend que le coach la lance (cahier du 07/11/2026)
//   { appel_id, action: "lancer" }          après le dépôt du fichier (ou pour relancer)
//   { appel_id, action: "inverser_voix" }   l'IA a confondu l'élève et le prospect : on refait l'analyse
//   { appel_id, action: "reanalyser" }      refaire l'analyse seule (nouveau référentiel), sans retranscrire
//
// La fonction agit avec les droits du coach (son jeton Supabase), jamais avec la clé de
// service : elle signe les liens du fichier de l'appel et passe par appel_lancer /
// appel_inverser_voix. La machine reçoit ces liens et un jeton à usage unique, rien d'autre.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { Sandbox } from "@vercel/sandbox";
import { getVercelOidcToken } from "@vercel/oidc";
import { createClient } from "@supabase/supabase-js";

const BUCKET = "appels";
const REGION = "cdg1"; // Paris : les appels restent en Europe
const DUREE_MACHINE_MS = 25 * 60 * 1000;

const repondre = (status: number, corps: unknown) =>
  new Response(JSON.stringify(corps), { status, headers: { "Content-Type": "application/json" } });

function identifiants() {
  return process.env.VERCEL_TOKEN
    ? { token: process.env.VERCEL_TOKEN, teamId: process.env.VERCEL_TEAM_ID, projectId: process.env.VERCEL_PROJECT_ID }
    : {};
}

async function jetonArret(): Promise<{ token: string; teamId: string }> {
  const token = process.env.VERCEL_TOKEN ?? (await getVercelOidcToken());
  const teamId =
    process.env.VERCEL_TEAM_ID ??
    JSON.parse(Buffer.from(token.split(".")[1], "base64url").toString()).owner_id;
  return { token, teamId };
}

export async function POST(request: Request): Promise<Response> {
  const url = process.env.SUPABASE_URL!;
  const anon = process.env.SUPABASE_ANON_KEY!;
  const jwt = (request.headers.get("authorization") ?? "").replace(/^Bearer\s+/i, "");
  if (!jwt) return repondre(401, { error: "Non connecté" });

  let corps: { appel_id?: string; action?: string };
  try {
    corps = await request.json();
  } catch {
    return repondre(400, { error: "Requête illisible" });
  }
  const { appel_id: id, action } = corps;
  if (!id || !["transcrire", "lancer", "inverser_voix", "reanalyser"].includes(action ?? "")) return repondre(400, { error: "Paramètres manquants" });

  const sb = createClient(url, anon, {
    global: { headers: { Authorization: `Bearer ${jwt}` } },
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const { data: user, error: eUser } = await sb.auth.getUser(jwt);
  if (eUser || !user.user) return repondre(401, { error: "Session expirée" });
  let mode: "transcription" | "complet" | "analyse";
  let jeton: string;
  let fichierPath: string | null;
  // « visio » : une voix par canal, la machine n'a pas besoin de séparer les voix à l'écoute
  let capture: string | null = null;
  if (action === "transcrire") {
    // L'élève (pour son propre appel) ou un coach : la base vérifie qui demande.
    const { data, error } = await sb.rpc("appel_transcrire", { p_id: id });
    if (error || !data?.jeton) return repondre(409, { error: error?.message ?? "Impossible de lancer la transcription" });
    mode = "transcription";
    jeton = data.jeton;
    fichierPath = data.fichier_path;
    capture = data.capture ?? null;
  } else {
    const { data: acces } = await sb.rpc("appels_acces", { p_uid: user.user.id });
    if (!acces) return repondre(403, { error: "L'analyse d'appels est réservée aux coachs." });

    const { data: a, error: eA } = await sb.from("appels_analyses").select("id, fichier_path").eq("id", id).maybeSingle();
    if (eA || !a) return repondre(404, { error: "Appel introuvable" });
    fichierPath = a.fichier_path;

    mode = action === "lancer" ? "complet" : "analyse";
    const { data, error: eJ } =
      action === "inverser_voix"
        ? await sb.rpc("appel_inverser_voix", { p_id: id })
        : await sb.rpc("appel_lancer", { p_id: id, p_mode: mode });
    if (eJ || !data) return repondre(409, { error: eJ?.message ?? "Impossible de lancer l'analyse" });
    jeton = data as string;
  }

  const echouer = async (message: string) => {
    await sb.rpc("appel_job_erreur", { p_id: id, p_jeton: jeton, p_message: message });
    return repondre(500, { error: message });
  };

  try {
    const stockage = sb.storage.from(BUCKET);
    const liens: Record<string, string> = {};
    if (mode !== "analyse") {
      const { data: lecture, error: eL } = await stockage.createSignedUrl(fichierPath!, 3 * 3600);
      if (eL) throw new Error(`Lien de lecture impossible : ${eL.message}`);
      const audioPath = `${id}/audio.mp3`;
      const { data: depot, error: eD } = await stockage.createSignedUploadUrl(audioPath, { upsert: true });
      if (eD) throw new Error(`Lien de dépôt impossible : ${eD.message}`);
      Object.assign(liens, { source: lecture.signedUrl, audio: depot.signedUrl, audio_path: audioPath, ...(capture ? { capture } : {}) });
    }

    const sbx = await Sandbox.create({
      ...identifiants(),
      source: { type: "snapshot", snapshotId: process.env.STUDIO_SNAPSHOT_ID! },
      resources: { vcpus: 2 },
      timeout: DUREE_MACHINE_MS,
      region: REGION,
      // Pas de copie automatique à l'arrêt (le SDK 3.x en garde une 30 jours par défaut, jamais réutilisée).
      persistent: false,
    });
    await sbx.writeFiles([{ path: "studio/appel.py", content: readFileSync(join(process.cwd(), "studio", "appel.py")) }]);
    const arret = await jetonArret();
    await sbx.runCommand({
      cmd: "python",
      args: ["studio/appel.py"],
      detached: true,
      env: {
        APPEL_ID: id,
        JETON: jeton,
        MODE: mode,
        LIENS: JSON.stringify(liens),
        SUPABASE_URL: url,
        SUPABASE_ANON: anon,
        OPENROUTER_API_KEY: process.env.OPENROUTER_API_KEY!,
        STOP_URL: `https://vercel.com/api/v2/sandboxes/sessions/${sbx.currentSession().sessionId}/stop?teamId=${arret.teamId}`,
        STOP_TOKEN: arret.token,
      },
    });
    return repondre(202, { action: "demarre", mode });
  } catch (e) {
    return echouer(`La machine d'analyse n'a pas pu démarrer (${e instanceof Error ? e.message : String(e)}).`);
  }
}
