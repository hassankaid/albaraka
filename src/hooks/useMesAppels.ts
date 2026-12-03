// Les appels que l'élève envoie lui-même à son coach (cahier de Sidali du 07/11/2026).
// L'élève ne lit jamais la table des appels : mes_appels() et mon_appel() ne renvoient que ce
// qui lui est destiné (jamais l'analyse de l'IA ni la note).
import { useQuery } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import { BUCKET_APPELS, demarrerAppel, televerser, verifierFichier } from "@/hooks/useAppels";
import {
  modeEssai,
  REGLAGES_PAR_DEFAUT,
  TYPES_MIME_APPEL,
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

/**
 * Crée le brouillon et dépose l'enregistrement. Rien ne part au coach à ce stade : l'élève doit
 * encore remplir son auto-analyse et confirmer (soumettreAppel).
 */
export async function deposerEnregistrement(p: NouvelAppel & { fichier: File }, onProgres: (pourcent: number) => void): Promise<{ id: string; chemin: string }> {
  const ext = verifierFichier(p.fichier);
  const { data, error } = await db.rpc("appel_eleve_creer", {
    p_nature: p.nature,
    p_type: p.typeAppel,
    p_ext: ext,
    p_fichier_nom: p.fichier.name,
    p_lead_id: p.nature === "vrai" ? p.leadId : null,
    p_hors_crm: p.nature === "vrai" && p.horsCrm,
    p_capture: p.capture,
    p_essai: modeEssai(),
  });
  if (error) throw error;
  await televerser(data.chemin, p.fichier, TYPES_MIME_APPEL[ext], onProgres);
  return data;
}

/** L'élève confirme l'envoi au coach, puis la transcription démarre toute seule. */
export async function soumettreAppel(p: { id: string; bien: string; bloque: string; resultat: ResultatAppel | null; prospectInforme: boolean }) {
  const { error } = await db.rpc("appel_eleve_soumettre", {
    p_id: p.id,
    p_bien: p.bien,
    p_bloque: p.bloque,
    p_resultat: p.resultat,
    p_prospect_informe: p.prospectInforme,
  });
  if (error) throw error;
  // Si le lancement échoue (réseau), l'appel est quand même chez le coach, qui peut relancer la
  // transcription depuis sa file : on ne fait pas échouer l'envoi de l'élève pour ça.
  await demarrerAppel(p.id, "transcrire").catch(() => undefined);
}

/** Supprime un brouillon (ou un appel à refaire) : ses fichiers, puis sa ligne. */
export async function supprimerMonAppel(id: string) {
  const { data: fichiers } = await supabase.storage.from(BUCKET_APPELS).list(id);
  if (fichiers?.length) await supabase.storage.from(BUCKET_APPELS).remove(fichiers.map((f) => `${id}/${f.name}`));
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
