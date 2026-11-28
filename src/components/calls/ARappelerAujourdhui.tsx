/* eslint-disable @typescript-eslint/no-explicit-any -- fonctions SQL du 28/11/2026, absentes des types générés */
// « À rappeler aujourd'hui » (formulaire post-conférence v2, cahier de Sidali du
// 28/11/2026) : dans Mes Calls, les prospects qui ont rempli le formulaire sans
// réserver de créneau, ou qui sont partis en cours de route après leurs
// coordonnées. Attribués automatiquement aux closers par la base
// (rdv_postconf_a_rappeler) ; la fiche lead et son setter ne changent pas.
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Check, Loader2, MessageCircle, Phone, PhoneOff } from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import { Button } from "@/components/ui/button";
import { useToast } from "@/hooks/use-toast";
import { EncadreReponses, type FichePostConf } from "@/components/leads/ReponsesPostConf";

export type ARappeler = FichePostConf & {
  id: string;
  prenom: string;
  nom: string;
  telephone: string;
  email: string;
  closer_nom: string | null;
  a_rappeler_at: string;
};

export const CLE_A_RAPPELER = ["rdv_postconf_a_rappeler_liste"];

export function useARappeler(actif = true) {
  return useQuery({
    queryKey: CLE_A_RAPPELER,
    enabled: actif,
    refetchInterval: 60_000,
    queryFn: async () => {
      const { data, error } = await (supabase.rpc as any)("rdv_postconf_a_rappeler_liste");
      if (error) throw error;
      return (data ?? []) as ARappeler[];
    },
  });
}

const heure = (iso: string) => new Date(iso).toLocaleTimeString("fr-FR", { hour: "2-digit", minute: "2-digit", timeZone: "Europe/Paris" });

export default function ARappelerAujourdhui({ voirCloser = false }: { voirCloser?: boolean }) {
  const { data, isLoading } = useARappeler();
  const qc = useQueryClient();
  const { toast } = useToast();

  const traiter = async (id: string, resultat: "fait" | "pas_de_reponse") => {
    const { error } = await (supabase.rpc as any)("rdv_postconf_a_rappeler_traiter", { p_id: id, p_resultat: resultat });
    if (error) { toast({ title: "Erreur", description: error.message, variant: "destructive" }); return; }
    toast({ title: resultat === "fait" ? "Rappel fait" : "Noté : pas de réponse, il reste dans la liste" });
    qc.invalidateQueries({ queryKey: CLE_A_RAPPELER });
  };

  if (isLoading) return <div className="flex justify-center py-16"><Loader2 className="h-6 w-6 animate-spin text-primary" /></div>;
  const liste = data ?? [];
  if (liste.length === 0) {
    return (
      <div className="flex flex-col items-center justify-center py-16 text-center" data-testid="a-rappeler-vide">
        <Check className="h-10 w-10 text-emerald-400 mb-3" />
        <p className="font-semibold">Personne à rappeler pour l'instant</p>
        <p className="text-sm text-muted-foreground mt-1">Les prospects du formulaire post-conférence qui n'ont pas réservé arrivent ici automatiquement.</p>
      </div>
    );
  }

  return (
    <div className="space-y-3" data-testid="a-rappeler">
      <p className="text-xs text-muted-foreground">
        Formulaire post-conférence rempli sans réserver de créneau, ou abandonné après les coordonnées. À appeler aujourd'hui, entre deux calls.
      </p>
      <div className="grid gap-3 lg:grid-cols-2">
        {liste.map((p) => {
          const tel = p.telephone.replace(/[^\d+]/g, "");
          return (
            <div key={p.id} className="rounded-xl border border-red-400/40 bg-card p-4 space-y-3" data-testid="a-rappeler-carte">
              <div className="flex items-start gap-3">
                <div className="min-w-0">
                  <p className="font-semibold text-foreground truncate">{p.prenom} {p.nom}</p>
                  <p className="text-xs text-muted-foreground">
                    {p.telephone} · arrivé(e) à {heure(p.a_rappeler_at)}
                    {voirCloser && p.closer_nom ? ` · ${p.closer_nom}` : ""}
                  </p>
                </div>
                <div className="ml-auto flex gap-1.5 shrink-0">
                  <Button asChild size="sm" className="h-8 gap-1.5"><a href={`tel:${tel}`}><Phone className="h-3.5 w-3.5" />Appeler</a></Button>
                  <Button asChild size="sm" variant="outline" className="h-8 gap-1.5">
                    <a href={`https://wa.me/${tel.replace("+", "")}`} target="_blank" rel="noreferrer"><MessageCircle className="h-3.5 w-3.5" />WhatsApp</a>
                  </Button>
                </div>
              </div>
              <EncadreReponses fiche={p} />
              <div className="flex flex-wrap gap-2">
                <Button size="sm" variant="secondary" className="h-8 gap-1.5" onClick={() => traiter(p.id, "fait")}><Check className="h-3.5 w-3.5" />Rappel fait</Button>
                <Button size="sm" variant="ghost" className="h-8 gap-1.5 text-muted-foreground" onClick={() => traiter(p.id, "pas_de_reponse")}><PhoneOff className="h-3.5 w-3.5" />Pas de réponse</Button>
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}
