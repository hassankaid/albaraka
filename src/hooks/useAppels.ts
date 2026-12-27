// Analyse d'appels : lecture des appels, dépôt du fichier, lancement de la machine
// (/api/appels/demarrer) et actions du coach (enregistrer, valider, rouvrir, envoyer le retour).
// Les appels envoyés par les élèves eux-mêmes sont dans useMesAppels.ts.
import { useQuery } from "@tanstack/react-query";
import * as tus from "tus-js-client";
import { supabase } from "@/integrations/supabase/client";
import type { Analyse, StatutAppel, Tour } from "@/lib/appels/retour";
import {
  FORMATS_ACCEPTES,
  modeEssai,
  REGLAGES_PAR_DEFAUT,
  TYPES_MIME_APPEL,
  type EtapeGrille,
  type FicheEleve,
  type Referentiel,
  type ReglagesAppels,
  type VersionGrille,
} from "@/lib/appels/eleve";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const db = supabase as any;
export const BUCKET_APPELS = "appels";

export interface AppelResume {
  id: string;
  cree_le: string;
  statut: StatutAppel;
  etape: string | null;
  type_appel: string;
  duree_s: number | null;
  note_ia: number | null;
  note_finale: number | null;
  erreur: string | null;
  alerte_duree: string | null;
  eleve: { full_name: string | null; email: string | null } | null;
  coach: { full_name: string | null } | null;
  /** « eleve » : l'élève a envoyé l'appel lui-même ; « coach » : déposé par un coach (outil d'origine) */
  origine: "coach" | "eleve";
  nature: "roleplay" | "vrai" | null;
  capture: "fichier" | "micro" | "visio";
  soumis_le: string | null;
  envoye_le: string | null;
  lu_le: string | null;
  resultat: string | null;
  lead_id: string | null;
  hors_crm: boolean;
  essai_de: string | null;
  eleve_id: string;
  biblio_statut: "propose" | "accepte" | "refuse" | null;
}

export interface AppelDetail extends AppelResume {
  fichier_nom: string | null;
  fichier_path: string | null;
  audio_path: string | null;
  audio_supprime_le: string | null;
  prospect_informe: boolean;
  voix_inversees: boolean;
  transcription: { tours: Tour[] } | null;
  mesures: { part_setter_pct?: number; part_prospect_pct?: number } | null;
  analyse_ia: Analyse | null;
  analyse_coach: Analyse | null;
  nb_corrections: number;
  exemple_reference: boolean;
  referentiel_version: string | null;
  valide_le: string | null;
  valideur: { full_name: string | null } | null;
  auto_bien: string | null;
  auto_bloque: string | null;
  /** l'élève a confirmé avoir réécouté son appel en entier (absent avant le 27/12/2026) */
  auto_reecoute: boolean | null;
  /** l'auto-critique collée par le coach quand c'est lui qui dépose l'appel */
  auto_critique: string | null;
  message: string | null;
  message_genere: string | null;
  motif_refus: string | null;
}

export interface FicheLead {
  id: string;
  nom: string;
  statut: string | null;
  source: string | null;
  cree_le: string | null;
  notes: string | null;
}

const enCours = (s: StatutAppel) => s === "depose" || s === "en_cours";

const CHAMPS_RESUME =
  "id, cree_le, statut, etape, type_appel, duree_s, note_ia, note_finale, erreur, alerte_duree:analyse_ia->>alerte_duree, " +
  "origine, nature, capture, soumis_le, envoye_le, lu_le, resultat, lead_id, hors_crm, essai_de, eleve_id, biblio_statut, " +
  "eleve:profiles!appels_analyses_eleve_id_fkey(full_name, email), coach:profiles!appels_analyses_coach_id_fkey(full_name)";

export function useAppels() {
  return useQuery({
    queryKey: ["appels"],
    queryFn: async (): Promise<AppelResume[]> => {
      // les brouillons des élèves ne regardent pas le coach
      const { data, error } = await db
        .from("appels_analyses")
        .select(CHAMPS_RESUME)
        .neq("statut", "brouillon")
        .order("cree_le", { ascending: false })
        .limit(500);
      if (error) throw error;
      return data ?? [];
    },
    // un appel en cours : toutes les 4 s ; sinon une fois par minute, pour voir arriver les appels des élèves
    refetchInterval: (q) => ((q.state.data as AppelResume[] | undefined)?.some((a) => enCours(a.statut)) ? 4000 : 60000),
  });
}

export function useAppel(id: string | undefined) {
  return useQuery({
    queryKey: ["appel", id],
    enabled: !!id,
    queryFn: async (): Promise<AppelDetail> => {
      const { data, error } = await db
        .from("appels_analyses")
        .select(
          CHAMPS_RESUME +
            ", fichier_nom, fichier_path, audio_path, audio_supprime_le, prospect_informe, voix_inversees, transcription, mesures, " +
            "analyse_ia, analyse_coach, nb_corrections, exemple_reference, referentiel_version, valide_le, " +
            "auto_bien, auto_bloque, auto_reecoute, auto_critique, message, message_genere, motif_refus, " +
            "valideur:profiles!appels_analyses_valide_par_fkey(full_name)",
        )
        .eq("id", id)
        .single();
      if (error) throw error;
      return data;
    },
    refetchInterval: (q) => (q.state.data && enCours((q.state.data as AppelDetail).statut) ? 3000 : false),
  });
}

export function useAudioAppel(chemin: string | null | undefined) {
  return useQuery({
    queryKey: ["appel-audio", chemin],
    enabled: !!chemin,
    staleTime: 50 * 60 * 1000,
    queryFn: async () => {
      const { data, error } = await supabase.storage.from(BUCKET_APPELS).createSignedUrl(chemin!, 3600);
      if (error) throw error;
      return data.signedUrl;
    },
  });
}

export async function chercherEleves(q: string): Promise<{ id: string; full_name: string | null; email: string | null }[]> {
  const { data, error } = await db.rpc("appels_eleves", { p_q: q.trim() });
  if (error) throw error;
  return data ?? [];
}

export const EXTENSIONS_APPEL = Object.keys(TYPES_MIME_APPEL);
export const TAILLE_MAX_APPEL = 500 * 1024 * 1024;

export function extension(nom: string): string {
  return (nom.toLowerCase().match(/\.([a-z0-9]+)$/)?.[1] ?? "").replace("mpeg", "mp3");
}

/** Refuse tout de suite un fichier qu'on ne saura pas lire ou trop lourd (message affiché tel quel). */
export function verifierFichier(fichier: File): string {
  const ext = extension(fichier.name);
  if (!TYPES_MIME_APPEL[ext]) throw new Error(`Ce format n'est pas pris en charge. Formats acceptés : ${FORMATS_ACCEPTES}.`);
  if (fichier.size > TAILLE_MAX_APPEL) throw new Error("Le fichier dépasse 500 Mo.");
  return ext;
}

/**
 * Envoie un fichier dans le stockage privé des appels, par morceaux (reprise automatique si la
 * connexion coupe, utile depuis un téléphone).
 */
export async function televerser(chemin: string, fichier: Blob, type: string, onProgres: (pourcent: number) => void): Promise<void> {
  const { data: session } = await supabase.auth.getSession();
  const jeton = session.session?.access_token;
  if (!jeton) throw new Error("Session expirée, reconnecte-toi.");
  const projet = new URL(import.meta.env.VITE_SUPABASE_URL as string).hostname.split(".")[0];
  await new Promise<void>((ok, ko) => {
    const envoi = new tus.Upload(fichier, {
      endpoint: `https://${projet}.storage.supabase.co/storage/v1/upload/resumable`,
      retryDelays: [0, 3000, 5000, 10000, 20000],
      headers: { authorization: `Bearer ${jeton}`, "x-upsert": "true" },
      uploadDataDuringCreation: true,
      removeFingerprintOnSuccess: true,
      metadata: { bucketName: BUCKET_APPELS, objectName: chemin, contentType: type, cacheControl: "3600" },
      chunkSize: 6 * 1024 * 1024, // taille imposée par Supabase
      onError: ko,
      onProgress: (envoye, total) => onProgres(Math.round((envoye / total) * 100)),
      onSuccess: () => ok(),
    });
    envoi.findPreviousUploads().then((precedents) => {
      if (precedents.length) envoi.resumeFromPreviousUpload(precedents[0]);
      envoi.start();
    });
  });
}

/**
 * Dépôt par un coach : crée l'appel et envoie le fichier. Renvoie l'identifiant de l'appel ;
 * l'analyse se lance ensuite avec demarrerAppel (séparé : si le lancement échoue, l'appel
 * reste relançable).
 */
export async function envoyerAppel(
  p: { fichier: File; eleveId: string; typeAppel: string; prospectInforme: boolean; autoCritique?: string },
  onProgres: (pourcent: number) => void,
): Promise<string> {
  const { data: session } = await supabase.auth.getSession();
  const uid = session.session?.user.id;
  if (!uid) throw new Error("Session expirée, reconnecte-toi.");
  const ext = verifierFichier(p.fichier);
  const id = crypto.randomUUID();
  const chemin = `${id}/source.${ext}`;
  const { error } = await db.from("appels_analyses").insert({
    id,
    coach_id: uid,
    eleve_id: p.eleveId,
    type_appel: p.typeAppel,
    fichier_path: chemin,
    fichier_nom: p.fichier.name.slice(0, 200),
    prospect_informe: p.prospectInforme,
    auto_critique: p.autoCritique?.trim().slice(0, 4000) || null,
    ...(modeEssai() ? { essai_de: uid } : {}),
  });
  if (error) throw error;
  await televerser(chemin, p.fichier, TYPES_MIME_APPEL[ext], onProgres);
  return id;
}

/**
 * « transcrire » : la transcription seule (appel envoyé par un élève) ; « lancer » : tout (dépôt
 * par un coach) ; « reanalyser » : l'analyse seule, à partir de la transcription déjà faite ;
 * « inverser_voix » : l'analyse refaite avec les voix inversées.
 */
export async function demarrerAppel(id: string, action: "transcrire" | "lancer" | "inverser_voix" | "reanalyser") {
  const { data: session } = await supabase.auth.getSession();
  const rep = await fetch("/api/appels/demarrer", {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${session.session?.access_token ?? ""}` },
    body: JSON.stringify({ appel_id: id, action }),
  });
  const corps = await rep.json().catch(() => ({}));
  if (!rep.ok) throw new Error(corps.error ?? `Erreur ${rep.status}`);
}

export async function enregistrerCorrections(id: string, analyse: Analyse, nbCorrections: number) {
  const { error } = await db.rpc("appel_enregistrer", {
    p_id: id,
    p_analyse: analyse,
    p_note: analyse.note_globale,
    p_nb_corrections: nbCorrections,
  });
  if (error) throw error;
}

export async function validerAppel(id: string, analyse: Analyse, nbCorrections: number, exemple: boolean) {
  const { error } = await db.rpc("appel_valider", {
    p_id: id,
    p_analyse: analyse,
    p_note: analyse.note_globale,
    p_nb_corrections: nbCorrections,
    p_exemple: exemple,
  });
  if (error) throw error;
}

export async function rouvrirAppel(id: string) {
  const { error } = await db.rpc("appel_rouvrir", { p_id: id });
  if (error) throw error;
}

/** Le coach envoie son retour à l'élève : le message relu, avec la version corrigée de l'analyse s'il y en a une. */
export async function envoyerRetour(p: {
  id: string;
  message: string;
  messageGenere?: string | null;
  analyse?: Analyse | null;
  nbCorrections?: number;
  exemple?: boolean;
}) {
  const { error } = await db.rpc("appel_envoyer", {
    p_id: p.id,
    p_message: p.message,
    p_message_genere: p.messageGenere ?? null,
    p_analyse: p.analyse ?? null,
    p_note: p.analyse?.note_globale ?? null,
    p_nb_corrections: p.nbCorrections ?? null,
    p_exemple: p.exemple ?? null,
  });
  if (error) throw error;
}

/** Le coach renvoie l'appel à l'élève sans le traiter (inaudible, mauvais fichier…). */
export async function refuserAppel(id: string, motif: string) {
  const { error } = await db.rpc("appel_refuser", { p_id: id, p_motif: motif });
  if (error) throw error;
}

/** L'élève s'est trompé de type d'appel : le coach le corrige avant d'analyser. */
export async function changerTypeAppel(id: string, type: string) {
  const { error } = await db.rpc("appel_changer_type", { p_id: id, p_type: type });
  if (error) throw error;
}

/** La fiche du lead d'un vrai appel (null : prospect hors CRM). */
export function useFicheLead(appelId: string | undefined, leadId: string | null | undefined) {
  return useQuery({
    queryKey: ["appel-lead", appelId],
    enabled: !!appelId && !!leadId,
    queryFn: async (): Promise<FicheLead | null> => {
      const { data, error } = await db.rpc("appel_fiche_lead", { p_id: appelId });
      if (error) throw error;
      return data ?? null;
    },
  });
}

/** Les types d'appel pour lesquels une grille d'analyse existe (l'IA ne peut analyser que ceux-là). */
export function useTypesAnalysables() {
  return useQuery({
    queryKey: ["appels-types-analysables"],
    staleTime: 5 * 60 * 1000,
    queryFn: async (): Promise<string[]> => {
      const { data, error } = await db.from("appels_referentiels").select("type_appel").eq("actif", true);
      if (error) throw error;
      return [...new Set((data ?? []).map((r: { type_appel: string }) => r.type_appel))] as string[];
    },
  });
}

export function useReglagesAppels() {
  return useQuery({
    queryKey: ["appels-reglages"],
    staleTime: 5 * 60 * 1000,
    queryFn: async (): Promise<ReglagesAppels> => {
      const { data, error } = await db.from("appels_reglages").select("*").maybeSingle();
      if (error) throw error;
      return { ...REGLAGES_PAR_DEFAUT, ...(data ?? {}) };
    },
  });
}

// ── bibliothèque des meilleurs appels (le coach propose, l'élève décide)
export async function proposerBibliotheque(id: string) {
  const { error } = await db.rpc("appel_biblio_proposer", { p_id: id });
  if (error) throw error;
}

export async function retirerBibliotheque(id: string) {
  const { error } = await db.rpc("appel_biblio_retirer", { p_id: id });
  if (error) throw error;
}

// ── fiche d'un élève : statistiques, défauts qui reviennent, tous ses appels
export function useFicheEleve(eleveId: string | undefined) {
  return useQuery({
    queryKey: ["appels-fiche-eleve", eleveId],
    enabled: !!eleveId,
    queryFn: async (): Promise<FicheEleve> => {
      const { data, error } = await db.rpc("appels_fiche_eleve", { p_eleve: eleveId });
      if (error) throw error;
      return data;
    },
  });
}

// ── administrateur : réglages et grilles d'analyse
export async function enregistrerReglages(r: Partial<ReglagesAppels>) {
  const { error } = await db.rpc("appels_reglages_enregistrer", { p: { ...r, quota_semaine: r.quota_semaine ?? "" } });
  if (error) throw error;
}

export function useVersionsGrilles(actif: boolean) {
  return useQuery({
    queryKey: ["appels-grilles"],
    enabled: actif,
    queryFn: async (): Promise<VersionGrille[]> => {
      const { data, error } = await db.rpc("appels_referentiels_liste");
      if (error) throw error;
      return data ?? [];
    },
  });
}

export async function lireReferentiel(id: string): Promise<Referentiel> {
  const { data, error } = await db.rpc("appels_referentiel_lire", { p_id: id });
  if (error) throw error;
  return data;
}

/** Enregistre une nouvelle version (inactive). `brouillon` : la version inactive qu'on continue de modifier. */
export async function enregistrerReferentiel(r: {
  type_appel: string;
  contenu: string;
  grille: EtapeGrille[];
  penalite_enregistrement: number;
  duree_min_s: number | null;
  duree_max_s: number | null;
  format: string;
  brouillon?: string | null;
}): Promise<string> {
  const { data, error } = await db.rpc("appels_referentiel_enregistrer", {
    p_type: r.type_appel,
    p_contenu: r.contenu,
    p_grille: r.grille.map((e) => ({ ...e, code: e.code.trim(), nom: e.nom.trim(), poids: Number(e.poids) })),
    p_penalite: r.penalite_enregistrement,
    p_duree_min_s: r.duree_min_s,
    p_duree_max_s: r.duree_max_s,
    p_format: r.format,
    p_brouillon: r.brouillon ?? null,
  });
  if (error) throw error;
  return data;
}

export async function activerReferentiel(id: string, actif = true) {
  const { error } = await db.rpc("appels_referentiel_activer", { p_id: id, p_actif: actif });
  if (error) throw error;
}

export async function supprimerReferentiel(id: string) {
  const { error } = await db.rpc("appels_referentiel_supprimer", { p_id: id });
  if (error) throw error;
}

/**
 * Export pour l'amélioration de l'outil (cahier du 07/11/2026, section 5) : pour chaque appel,
 * l'analyse d'origine de l'IA et la version finale du coach, le message généré et le message envoyé.
 */
export async function exporterAppels(depuis: string | null): Promise<Blob> {
  let q = db
    .from("appels_analyses")
    .select(
      "id, cree_le, soumis_le, origine, nature, type_appel, duree_s, statut, referentiel_version, note_ia, note_finale, nb_corrections, " +
        "exemple_reference, biblio_statut, auto_bien, auto_bloque, analyse_ia, analyse_coach, message_genere, message, envoye_le, valide_le, " +
        "eleve:profiles!appels_analyses_eleve_id_fkey(full_name), coach:profiles!appels_analyses_coach_id_fkey(full_name)",
    )
    .in("statut", ["a_valider", "valide"])
    .is("essai_de", null)
    .order("cree_le", { ascending: true })
    .limit(1000);
  if (depuis) q = q.gte("cree_le", depuis);
  const { data, error } = await q;
  if (error) throw error;
  return new Blob([JSON.stringify({ exporte_le: new Date().toISOString(), appels: data ?? [] }, null, 2)], { type: "application/json" });
}
