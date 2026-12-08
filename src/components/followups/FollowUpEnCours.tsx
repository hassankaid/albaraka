/* eslint-disable @typescript-eslint/no-explicit-any -- table follow_ups du 08/12/2026, absente des types générés */
// Le follow-up en cours d'une personne et ses follow-up passés (refonte du 08/12/2026) :
// fenêtres du call et du lead, espace apporteur.
import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { CalendarClock, ClipboardCheck } from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import { Button } from "@/components/ui/button";
import { useToast } from "@/hooks/use-toast";
import { cn } from "@/lib/utils";
import ChampsDateHeure from "./ChampsDateHeure";
import CompteRenduFollowUp from "./CompteRenduFollowUp";
import {
  COLONNES_FOLLOW_UP, dateHeureParis, echeance, estAVenir, heureDeBase, ISSUE_LIBELLES, libelleQuand, type FollowUp,
} from "@/lib/followUps";

const COULEUR_ECHEANCE = {
  retard: "border-red-500/50 bg-red-500/10",
  aujourdhui: "border-amber-400/60 bg-amber-400/10",
  a_venir: "border-pink-500/40 bg-pink-500/5",
  a_dater: "border-dashed border-muted-foreground/40 bg-muted/20",
} as const;

/** Clé « personne » d'un follow-up (même règle que la base). */
export function clePersonne(contactId: string | null | undefined, leadId: string | null | undefined): string | null {
  return contactId || (leadId ? `lead:${leadId}` : null);
}

export function useFollowUpsPersonne(personne: string | null) {
  return useQuery({
    queryKey: ["follow-ups-personne", personne],
    enabled: !!personne,
    queryFn: async (): Promise<FollowUp[]> => {
      const { data, error } = await (supabase as any).from("follow_ups").select(COLONNES_FOLLOW_UP)
        .eq("personne", personne).order("cree_le", { ascending: true });
      if (error) throw error;
      return (data || []) as FollowUp[];
    },
  });
}

export default function FollowUpEnCours({
  personne, nom, peutAgir, onChange, historique = true,
}: {
  personne: string | null;
  nom?: string;
  /** La personne connectée peut-elle faire le compte rendu (responsable ou CEO) ? Calculé ici si non fourni. */
  peutAgir?: (fu: FollowUp) => boolean;
  onChange?: () => void;
  historique?: boolean;
}) {
  const { toast } = useToast();
  const qc = useQueryClient();
  const { data: fus = [] } = useFollowUpsPersonne(personne);
  const [cr, setCr] = useState(false);
  const [dateF, setDateF] = useState("");
  const [heureF, setHeureF] = useState("");
  const [datation, setDatation] = useState(false);

  const ouvert = fus.find((f) => f.statut === "a_faire") || null;
  const passes = fus.filter((f) => f.statut === "fait").reverse();
  if (!ouvert && (!historique || passes.length === 0)) return null;

  const rafraichir = () => {
    qc.invalidateQueries({ queryKey: ["follow-ups-personne", personne] });
    qc.invalidateQueries({ queryKey: ["mes-follow-ups"] });
    onChange?.();
  };
  const agir = ouvert ? (peutAgir ? peutAgir(ouvert) : true) : false;
  const aDater = !!ouvert && (!ouvert.prevu_le || !ouvert.heure_precisee);

  const dateParDefaut = ouvert?.prevu_le ? dateHeureParis(ouvert.prevu_le).date : "";
  const dater = async () => {
    const d = dateF || dateParDefaut;
    if (!ouvert || !d || !heureF) return;
    if (!estAVenir(d, heureF)) {
      toast({ title: "Date passée", description: "Choisis une date et une heure à venir.", variant: "destructive" });
      return;
    }
    setDatation(true);
    const { error } = await (supabase as any).rpc("dater_follow_up", { p_id: ouvert.id, p_le: d, p_heure: heureF });
    setDatation(false);
    if (error) toast({ title: "Date non enregistrée", description: error.message, variant: "destructive" });
    else { toast({ title: "Follow-up daté" }); setDateF(""); setHeureF(""); rafraichir(); }
  };

  return (
    <div className="space-y-2" data-testid="follow-up-en-cours">
      {ouvert && (
        <div className={cn("rounded-md border p-3 space-y-2", COULEUR_ECHEANCE[echeance(ouvert)])}>
          <div className="flex items-start justify-between gap-2">
            <div>
              <p className="text-sm font-semibold flex items-center gap-1.5">
                <CalendarClock className="h-4 w-4" />
                {ouvert.rang > 1 ? `${ouvert.rang}ᵉ follow-up` : "Follow-up"} : {libelleQuand(ouvert)}
              </p>
              {ouvert.motif && <p className="text-xs text-muted-foreground">{ouvert.motif}</p>}
              {ouvert.note && <p className="text-xs text-muted-foreground italic">« {ouvert.note} »</p>}
              {echeance(ouvert) === "retard" && <p className="text-xs font-medium text-red-300">En retard : fais le compte rendu.</p>}
            </div>
            {agir && !aDater && (
              <Button size="sm" className="h-8 gap-1.5 shrink-0" onClick={() => setCr(true)} data-testid="bouton-compte-rendu">
                <ClipboardCheck className="h-4 w-4" /> Compte rendu
              </Button>
            )}
          </div>
          {agir && aDater && (
            <div className="space-y-2 border-t border-border/50 pt-2">
              <p className="text-xs text-muted-foreground">
                {ouvert.prevu_le ? "L'heure de ce follow-up n'est pas connue (repris de l'ancien système) : précise-la." : "Ce follow-up n'a pas de date : fixe-la."}
              </p>
              <ChampsDateHeure date={dateF || dateParDefaut} heure={heureF}
                onDate={setDateF} onHeure={setHeureF} base={heureDeBase(null, false)} idPrefixe="dater" />
              <div className="flex gap-2">
                <Button size="sm" className="h-7 text-xs" disabled={datation || !heureF || !(dateF || dateParDefaut)} onClick={dater}>
                  Enregistrer la date
                </Button>
                <Button size="sm" variant="outline" className="h-7 text-xs" onClick={() => setCr(true)}>Faire le compte rendu</Button>
              </div>
            </div>
          )}
        </div>
      )}

      {historique && passes.length > 0 && (
        <div className="space-y-1" data-testid="follow-ups-passes">
          <p className="text-xs font-medium text-muted-foreground">Follow-up précédents</p>
          <ul className="space-y-1">
            {passes.slice(0, 6).map((f) => (
              <li key={f.id} className="text-xs text-muted-foreground">
                <span className="font-medium text-foreground">{f.issue ? ISSUE_LIBELLES[f.issue] : "Fait"}</span>
                {" · "}{f.fait_le ? new Date(f.fait_le).toLocaleDateString("fr-FR", { timeZone: "Europe/Paris", day: "2-digit", month: "2-digit" }) : ""}
                {f.compte_rendu && !f.compte_rendu.startsWith("Fait (issue non renseignée") ? ` — ${f.compte_rendu}` : ""}
              </li>
            ))}
          </ul>
        </div>
      )}

      <CompteRenduFollowUp fu={ouvert} open={cr} onOpenChange={setCr} onFait={rafraichir} nom={nom} />
    </div>
  );
}
