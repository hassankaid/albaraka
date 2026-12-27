// Les appels que l'élève envoie lui-même à son coach (cahier de Sidali du 07/11/2026).
// L'élève ne lit jamais la table des appels : mes_appels() et mon_appel() ne renvoient que ce
// qui lui est destiné (jamais l'analyse de l'IA ; sa note vient du message envoyé par le coach).
import { useQuery } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import { BUCKET_APPELS, demarrerAppel } from "@/hooks/useAppels";
import { cheminMorceau, ordonnerMorceaux } from "@/lib/appels/enregistreur";
import {
  modeEssai,
  REGLAGES_PAR_DEFAUT,
  TYPES_MIME_APPEL,
  type AppelBibliotheque,
  type AppelBibliothequeDetail,
  type AppelEleveDetail,
  type MesAppels,
  type NatureAppel,
  type ResultatAppel,
} from "@/lib/appels/eleve";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const db = supabase as any;

export function useMesAppels() {
  return useQuery({
    queryKey: ["mes-appels"],
    queryFn: async (): Promise<MesAppels> => {
      const { data, error } = await db.rpc("mes_appels");
      if (error) throw error;
      return { ...data, reglages: { ...REGLAGES_PAR_DEFAUT, ...(data?.reglages ?? {}) }, appels: data?.appels ?? [] };
    },
    // un appel chez le coach : on regarde de temps en temps si le retour est arrivé
    refetchInterval: (q) => ((q.state.data as MesAppels | undefined)?.appels.some((a) => a.etat === "chez_le_coach") ? 60000 : false),
  });
}

export function useMonAppel(id: string | undefined) {
  return useQuery({
    queryKey: ["mon-appel", id],
    enabled: !!id,
    queryFn: async (): Promise<AppelEleveDetail> => {
      const { data, error } = await db.rpc("mon_appel", { p_id: id });
      if (error) throw error;
      return data;
    },
    refetchInterval: (q) => ((q.state.data as AppelEleveDetail | undefined)?.etat === "chez_le_coach" ? 60000 : false),
  });
}

export interface LeadEleve {
  id: string;
  nom: string;
  statut: string | null;
}

export async function chercherMesLeads(q: string): Promise<LeadEleve[]> {
  const { data, error } = await db.rpc("appel_eleve_leads", { p_q: q.trim() });
  if (error) throw error;
  return data ?? [];
}

export interface NouvelAppel {
  nature: NatureAppel;
  typeAppel: string;
  leadId: string | null;
  horsCrm: boolean;
  capture: "fichier" | "micro" | "visio";
}

/** Crée le brouillon de l'appel (rien ne part au coach) et renvoie où déposer l'enregistrement. */
export async function creerBrouillon(p: NouvelAppel, ext: string, nomFichier: string | null): Promise<{ id: string; chemin: string }> {
  const { data, error } = await db.rpc("appel_eleve_creer", {
    p_nature: p.nature,
    p_type: p.typeAppel,
    p_ext: ext,
    p_fichier_nom: nomFichier,
    p_lead_id: p.nature === "vrai" ? p.leadId : null,
    p_hors_crm: p.nature === "vrai" && p.horsCrm,
    p_capture: p.capture,
    p_essai: modeEssai(),
  });
  if (error) throw error;
  return data;
}

/** Pendant un enregistrement : sauvegarde un morceau (10 s de son) sur la plateforme. */
export async function sauverMorceau(appelId: string, n: number, morceau: Blob) {
  const { error } = await supabase.storage.from(BUCKET_APPELS).upload(cheminMorceau(appelId, n), morceau, { contentType: "application/octet-stream", upsert: true });
  if (error) throw error;
}

/** L'enregistrement complet est arrivé : les morceaux de secours ne servent plus. */
export async function effacerMorceaux(appelId: string) {
  const { data } = await supabase.storage.from(BUCKET_APPELS).list(`${appelId}/morceaux`, { limit: 1000 });
  if (data?.length) await supabase.storage.from(BUCKET_APPELS).remove(data.map((f) => `${appelId}/morceaux/${f.name}`));
}

/**
 * Après une coupure (onglet fermé, connexion perdue) : reconstitue l'enregistrement à partir des
 * morceaux sauvegardés, jusqu'à l'instant de la coupure. Renvoie null s'il n'y en a aucun.
 */
export async function recupererEnregistrement(appelId: string, chemin: string): Promise<File | null> {
  const stockage = supabase.storage.from(BUCKET_APPELS);
  const { data, error } = await stockage.list(`${appelId}/morceaux`, { limit: 1000, sortBy: { column: "name", order: "asc" } });
  if (error) throw error;
  const noms = ordonnerMorceaux((data ?? []).map((f) => f.name));
  if (!noms.length) return null;
  const blobs: Blob[] = [];
  for (const nom of noms) {
    const { data: blob, error: e } = await stockage.download(`${appelId}/morceaux/${nom}`);
    if (e || !blob) throw e ?? new Error("Un morceau de l'enregistrement est illisible.");
    blobs.push(blob);
  }
  const ext = chemin.split(".").pop() ?? "webm";
  const type = TYPES_MIME_APPEL[ext] ?? "audio/webm";
  return new File([new Blob(blobs, { type })], `enregistrement-recupere.${ext}`, { type });
}

/** L'élève confirme l'envoi au coach, puis la transcription démarre toute seule. */
export async function soumettreAppel(p: { id: string; bien: string; bloque: string; reecoute: boolean; resultat: ResultatAppel | null; prospectInforme: boolean }) {
  const { error } = await db.rpc("appel_eleve_soumettre", {
    p_id: p.id,
    p_bien: p.bien,
    p_bloque: p.bloque,
    p_resultat: p.resultat,
    p_prospect_informe: p.prospectInforme,
    p_reecoute: p.reecoute,
  });
  if (error) throw error;
  // Si le lancement échoue (réseau), l'appel est quand même chez le coach, qui peut relancer la
  // transcription depuis sa file : on ne fait pas échouer l'envoi de l'élève pour ça.
  await demarrerAppel(p.id, "transcrire").catch(() => undefined);
}

/** Supprime un brouillon (ou un appel à refaire) : ses fichiers, puis sa ligne. */
export async function supprimerMonAppel(id: string) {
  await effacerMorceaux(id).catch(() => undefined);
  const { data: fichiers } = await supabase.storage.from(BUCKET_APPELS).list(id);
  // un dossier (« morceaux ») n'a pas d'identifiant : on ne supprime que les fichiers
  const noms = (fichiers ?? []).filter((f) => f.id).map((f) => `${id}/${f.name}`);
  if (noms.length) await supabase.storage.from(BUCKET_APPELS).remove(noms);
  const { error } = await db.rpc("appel_eleve_supprimer", { p_id: id });
  if (error) throw error;
}

export async function marquerRetourLu(id: string) {
  await db.rpc("appel_eleve_lu", { p_id: id });
}

/** L'enregistrement à réécouter : l'audio converti s'il existe, sinon le fichier d'origine. */
export function useEcouteMonAppel(a: Pick<AppelEleveDetail, "audio_path" | "fichier_path" | "audio_supprime_le"> | undefined) {
  const chemin = a && !a.audio_supprime_le ? (a.audio_path ?? a.fichier_path) : null;
  return useQuery({
    queryKey: ["mon-appel-audio", chemin],
    enabled: !!chemin,
    staleTime: 50 * 60 * 1000,
    queryFn: async () => {
      const { data, error } = await supabase.storage.from(BUCKET_APPELS).createSignedUrl(chemin!, 3600);
      if (error) throw error;
      return data.signedUrl;
    },
  });
}

// ── bibliothèque des meilleurs appels
/** L'élève accepte (ou refuse, ou retire son accord) que son appel soit partagé aux autres élèves. */
export async function repondreBibliotheque(id: string, accord: boolean) {
  const { error } = await db.rpc("appel_biblio_repondre", { p_id: id, p_accord: accord });
  if (error) throw error;
}

export function useBibliotheque() {
  return useQuery({
    queryKey: ["appels-bibliotheque"],
    queryFn: async (): Promise<AppelBibliotheque[]> => {
      const { data, error } = await db.rpc("bibliotheque_appels");
      if (error) throw error;
      return data ?? [];
    },
  });
}

export function useAppelBibliotheque(id: string | undefined) {
  return useQuery({
    queryKey: ["appel-bibliotheque", id],
    enabled: !!id,
    queryFn: async (): Promise<AppelBibliothequeDetail> => {
      const { data, error } = await db.rpc("bibliotheque_appel", { p_id: id });
      if (error) throw error;
      return data;
    },
  });
}
