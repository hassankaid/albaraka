/* eslint-disable @typescript-eslint/no-explicit-any -- fonctions SQL absentes des types générés */
// Données de l'onglet « Par créa » du tableau de bord Marketing (03/11/2026).
// Les fonctions SQL vérifient elles-mêmes le rôle (CEO ou agence).
//
// Deux lectures (15/12/2026) : une période (cohorte des leads arrivés pendant la
// période) ou une conférence (ses leads et ses ventes, comme la vue « Par
// conférence »).
import { useQuery } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import type { Plateforme, PubBrute, SelectionCrea } from "@/lib/marketing/creas";

const cleSelection = (s: SelectionCrea) => (s.mode === "conference" ? ["conf", s.date] : [s.from, s.to]);

export function useMarketingCreas(selection: SelectionCrea) {
  return useQuery({
    queryKey: ["marketing-creas", ...cleSelection(selection)],
    staleTime: 60_000,
    queryFn: async (): Promise<PubBrute[]> => {
      const { data, error } = selection.mode === "conference"
        ? await (supabase as any).rpc("marketing_par_crea_conference", { p_conference: selection.date })
        : await (supabase as any).rpc("marketing_par_crea", { p_from: selection.from, p_to: selection.to });
      if (error) throw error;
      return (data ?? []).map((r: any) => ({
        plateforme: r.plateforme,
        pub_id: r.pub_id,
        pub_nom: r.pub_nom,
        groupe_nom: r.groupe_nom,
        campagne_nom: r.campagne_nom,
        depense: Number(r.depense ?? 0),
        impressions: Number(r.impressions ?? 0),
        clics: Number(r.clics ?? 0),
        leads: Number(r.leads ?? 0),
        inscrits: Number(r.inscrits ?? 0),
        rdv: Number(r.rdv ?? 0),
        ventes: Number(r.ventes ?? 0),
        ca: Number(r.ca ?? 0),
      }));
    },
  });
}

export interface LeadDeCrea {
  lead_id: string;
  nom: string | null;
  cree_le: string;
  statut: string;
  inscrit: boolean;
  rdv: boolean;
  ventes: number;
  ca: number;
  vendu_le: string | null;
  pub_id: string | null;
  /** Conférence seulement : false = lead d'une autre conférence, qui a acheté à celle-ci. */
  de_la_conference?: boolean;
}

/** Les leads de toutes les pubs d'une créa. */
export function useDetailCrea(plateforme: Plateforme | null, pubIds: (string | null)[], selection: SelectionCrea) {
  return useQuery({
    queryKey: ["marketing-crea-detail", plateforme, pubIds.join(","), ...cleSelection(selection)],
    enabled: !!plateforme && pubIds.length > 0,
    queryFn: async (): Promise<LeadDeCrea[]> => {
      const parties = await Promise.all(
        pubIds.map(async (id) => {
          const { data, error } = selection.mode === "conference"
            ? await (supabase as any).rpc("marketing_crea_detail_conference", {
                p_plateforme: plateforme, p_pub_id: id ?? "", p_conference: selection.date,
              })
            : await (supabase as any).rpc("marketing_crea_detail", {
                p_plateforme: plateforme, p_pub_id: id ?? "", p_from: selection.from, p_to: selection.to,
              });
          if (error) throw error;
          return (data ?? []).map((r: any) => ({ ...r, ventes: Number(r.ventes ?? 0), ca: Number(r.ca ?? 0), pub_id: id }));
        }),
      );
      return parties.flat().sort((a, b) => b.cree_le.localeCompare(a.cree_le));
    },
  });
}
