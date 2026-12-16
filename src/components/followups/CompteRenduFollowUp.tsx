/* eslint-disable @typescript-eslint/no-explicit-any -- table follow_ups du 08/12/2026, absente des types générés */
// Compte rendu d'un follow-up (refonte du 08/12/2026) : issue obligatoire ; « Pas de
// réponse » et « Nouveau follow-up » demandent la date et l'heure du suivant ;
// « Injoignable » (16/12/2026) arrête le suivi sans nouvelle date.
import { useEffect, useState } from "react";
import { AlertTriangle, Loader2 } from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Input } from "@/components/ui/input";
import { useToast } from "@/hooks/use-toast";
import { cn } from "@/lib/utils";
import { MOTIFS_FOLLOW_UP } from "@/lib/leadConfig";
import ChampsDateHeure from "./ChampsDateHeure";
import {
  avecSuite, estAVenir, heureDeBase, ISSUE_AIDE, ISSUE_LIBELLES, issuesPossibles, libelleQuand,
  pasDeReponseDaffilee, type FollowUp, type IssueFollowUp,
} from "@/lib/followUps";

const COULEUR_ISSUE: Partial<Record<IssueFollowUp, string>> = {
  close: "data-[actif=true]:border-emerald-500 data-[actif=true]:bg-emerald-500/15",
  non_close: "data-[actif=true]:border-red-400 data-[actif=true]:bg-red-400/15",
  pas_interesse: "data-[actif=true]:border-orange-400 data-[actif=true]:bg-orange-400/15",
  pas_de_reponse: "data-[actif=true]:border-slate-400 data-[actif=true]:bg-slate-400/15",
  nouveau_follow_up: "data-[actif=true]:border-pink-500 data-[actif=true]:bg-pink-500/15",
  rdv_pris: "data-[actif=true]:border-blue-500 data-[actif=true]:bg-blue-500/15",
  inscrit_conference: "data-[actif=true]:border-amber-400 data-[actif=true]:bg-amber-400/15",
  injoignable: "data-[actif=true]:border-zinc-500 data-[actif=true]:bg-zinc-500/20",
};

export default function CompteRenduFollowUp({
  fu, open, onOpenChange, onFait, nom,
}: {
  fu: FollowUp | null;
  open: boolean;
  onOpenChange: (v: boolean) => void;
  onFait: () => void;
  nom?: string;
}) {
  const { toast } = useToast();
  const [issue, setIssue] = useState<IssueFollowUp | null>(null);
  const [note, setNote] = useState("");
  const [date, setDate] = useState("");
  const [heure, setHeure] = useState("");
  const [motif, setMotif] = useState("");
  const [precision, setPrecision] = useState("");
  const [daffilee, setDaffilee] = useState(0);
  const [envoi, setEnvoi] = useState(false);

  useEffect(() => {
    if (!open || !fu) return;
    setIssue(null); setNote(""); setDate(""); setHeure("");
    const m = fu.motif || "";
    const connu = (MOTIFS_FOLLOW_UP as readonly string[]).includes(m);
    setMotif(m ? (connu ? m : "Autre") : "");
    setPrecision(m && !connu ? m : "");
    (supabase as any).from("follow_ups").select("issue, fait_le").eq("personne", fu.personne).eq("statut", "fait")
      .then(({ data }: { data: { issue: IssueFollowUp | null; fait_le: string | null }[] | null }) => setDaffilee(pasDeReponseDaffilee(data || [])));
  }, [open, fu]);

  if (!fu) return null;
  const base = heureDeBase(fu.prevu_le, fu.heure_precisee);
  const suite = avecSuite(issue);

  const valider = async () => {
    if (!issue) return;
    if (suite && (!date || !heure)) {
      toast({ title: "Date et heure obligatoires", description: "Choisis quand faire le prochain follow-up.", variant: "destructive" });
      return;
    }
    if (suite && !estAVenir(date, heure)) {
      toast({ title: "Date passée", description: "Choisis une date et une heure à venir.", variant: "destructive" });
      return;
    }
    setEnvoi(true);
    const motifFinal = motif === "Autre" ? (precision.trim() || "Autre") : motif || null;
    const { error } = await (supabase as any).rpc("compte_rendu_follow_up", {
      p_id: fu.id, p_issue: issue, p_note: note.trim() || null,
      p_le: suite ? date : null, p_heure: suite ? heure : null, p_motif: suite ? motifFinal : null,
    });
    setEnvoi(false);
    if (error) {
      toast({ title: "Compte rendu non enregistré", description: error.message, variant: "destructive" });
      return;
    }
    toast({ title: suite ? "Compte rendu enregistré, prochain follow-up planifié" : `Compte rendu enregistré : ${ISSUE_LIBELLES[issue]}` });
    onOpenChange(false);
    onFait();
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md max-h-[90dvh] overflow-y-auto bg-card border-border" data-testid="compte-rendu-follow-up">
        <DialogHeader>
          <DialogTitle>Compte rendu du follow-up{nom ? ` · ${nom}` : ""}</DialogTitle>
          <DialogDescription>
            {fu.rang > 1 ? `${fu.rang}ᵉ follow-up` : "1ᵉʳ follow-up"} · prévu {libelleQuand(fu).toLowerCase().replace(/^aujourd'hui/, "aujourd'hui")}
            {fu.motif ? ` · ${fu.motif}` : ""}
          </DialogDescription>
        </DialogHeader>

        {daffilee >= 2 && (
          <div className="flex gap-2 rounded-md border border-amber-400/40 bg-amber-400/10 p-2 text-xs text-amber-200" data-testid="alerte-sans-reponse">
            <AlertTriangle className="h-4 w-4 shrink-0" />
            <span>
              Déjà {daffilee} « Pas de réponse » d'affilée. S'il ne répond toujours pas, choisis
              « {ISSUE_LIBELLES.injoignable} » pour arrêter le suivi plutôt que de le relancer encore{daffilee === 2 ? " ; au 3ᵉ, le CEO est prévenu" : ""}.
            </span>
          </div>
        )}

        <div className="space-y-1.5">
          <p className="text-sm font-medium">Comment ça s'est passé ?</p>
          <div className="grid grid-cols-2 gap-2">
            {issuesPossibles(fu.origine).map((i) => (
              <button key={i} type="button" data-actif={issue === i} onClick={() => setIssue(i)}
                className={cn("rounded-md border border-border px-2 py-2 text-left text-sm transition-colors hover:bg-muted/50", COULEUR_ISSUE[i])}>
                <span className="font-medium">{ISSUE_LIBELLES[i]}</span>
                {ISSUE_AIDE[i] && <span className="block text-[11px] leading-tight text-muted-foreground">{ISSUE_AIDE[i]}</span>}
              </button>
            ))}
          </div>
        </div>

        {suite && (
          <div className="rounded-md border border-pink-500/30 bg-pink-500/5 p-3 space-y-2" data-testid="prochain-follow-up">
            <p className="text-sm font-medium">Prochain follow-up</p>
            <ChampsDateHeure date={date} heure={heure} onDate={setDate} onHeure={setHeure} base={base} idPrefixe="cr" />
            <div className="space-y-1">
              <label className="text-xs font-medium">Motif</label>
              <Select value={motif} onValueChange={setMotif}>
                <SelectTrigger className="bg-background"><SelectValue placeholder="Facultatif" /></SelectTrigger>
                <SelectContent>
                  {MOTIFS_FOLLOW_UP.map((m) => <SelectItem key={m} value={m}>{m}</SelectItem>)}
                </SelectContent>
              </Select>
              {motif === "Autre" && <Input placeholder="Précise le motif" value={precision} onChange={(e) => setPrecision(e.target.value)} />}
            </div>
          </div>
        )}

        <div className="space-y-1">
          <label className="text-sm font-medium" htmlFor="cr-note">Note</label>
          <Textarea id="cr-note" placeholder="Ce qu'il a dit, ce qu'il attend…" value={note} onChange={(e) => setNote(e.target.value)} className="bg-background min-h-[70px]" />
        </div>

        <Button className="w-full" onClick={valider} disabled={!issue || envoi}>
          {envoi && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
          Enregistrer le compte rendu
        </Button>
      </DialogContent>
    </Dialog>
  );
}
