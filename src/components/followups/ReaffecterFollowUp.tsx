/* eslint-disable @typescript-eslint/no-explicit-any -- fonctions follow_ups du 08/12/2026, absentes des types générés */
// « Réaffecter » un follow-up (demande de Sidali, 11/12/2026) : la personne qui le suit,
// ou le CEO, le confie à un autre membre de l'équipe. Date, heure et historique restent ;
// la nouvelle personne est notifiée avec le message facultatif.
// 27/12/2026 : la même fenêtre sert à confier un rappel de « À rappeler aujourd'hui ».
import { useEffect, useState } from "react";
import { Loader2 } from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { useToast } from "@/hooks/use-toast";

export interface MembrePossible {
  id: string;
  full_name: string;
  habituel: boolean;
}

const TEXTES = {
  follow_up: {
    rpc: "reaffecter_follow_up", quoi: "follow-up", onglet: "Mes follow-up",
    aide: "la date, l'heure et l'historique ne changent pas.",
  },
  rappel: {
    rpc: "rdv_postconf_reaffecter", quoi: "rappel", onglet: "À rappeler aujourd'hui",
    aide: "les réponses au formulaire et l'historique suivent.",
  },
} as const;

export default function ReaffecterFollowUp({
  genre = "follow_up",
  fuId,
  nom,
  responsableId,
  membres,
  open,
  onOpenChange,
  onFait,
}: {
  genre?: keyof typeof TEXTES;
  fuId: string | null;
  nom?: string;
  responsableId?: string | null;
  membres: MembrePossible[];
  open: boolean;
  onOpenChange: (v: boolean) => void;
  onFait: () => void;
}) {
  const { toast } = useToast();
  const T = TEXTES[genre];
  const [nouveau, setNouveau] = useState("");
  const [message, setMessage] = useState("");
  const [envoi, setEnvoi] = useState(false);

  useEffect(() => {
    if (open) { setNouveau(""); setMessage(""); }
  }, [open, fuId]);

  const choix = membres.filter((m) => m.id !== responsableId);

  const confier = async () => {
    if (!fuId || !nouveau) return;
    setEnvoi(true);
    const { error } = await (supabase as any).rpc(T.rpc, {
      p_id: fuId, p_nouveau: nouveau, p_message: message.trim() || null,
    });
    setEnvoi(false);
    if (error) {
      toast({ title: "Réaffectation impossible", description: error.message, variant: "destructive" });
      return;
    }
    const qui = membres.find((m) => m.id === nouveau)?.full_name ?? "le nouveau responsable";
    toast({ title: `${T.quoi[0].toUpperCase()}${T.quoi.slice(1)} réaffecté`, description: `${qui} le retrouve dans « ${T.onglet} » et a été prévenu(e).` });
    onOpenChange(false);
    onFait();
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Réaffecter le {T.quoi}</DialogTitle>
          <DialogDescription>
            {nom ? <><strong>{nom}</strong> : </> : null}
            {T.aide} La personne choisie le retrouve dans
            « {T.onglet} » et reçoit une notification.
          </DialogDescription>
        </DialogHeader>
        <div className="space-y-3">
          <div className="space-y-1.5">
            <Label htmlFor="reaffecter-membre">Confier à</Label>
            <Select value={nouveau} onValueChange={setNouveau}>
              <SelectTrigger id="reaffecter-membre" data-testid="reaffecter-membre">
                <SelectValue placeholder="Choisir un membre de l'équipe" />
              </SelectTrigger>
              <SelectContent>
                {choix.map((m) => (
                  <SelectItem key={m.id} value={m.id}>{m.full_name}</SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="reaffecter-message">Message (facultatif)</Label>
            <Textarea id="reaffecter-message" rows={3} value={message} onChange={(e) => setMessage(e.target.value)}
              placeholder="Ex. : il préfère être rappelé le soir." />
          </div>
        </div>
        <DialogFooter>
          <Button variant="ghost" onClick={() => onOpenChange(false)}>Annuler</Button>
          <Button onClick={confier} disabled={!nouveau || envoi} data-testid="reaffecter-confirmer">
            {envoi && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}Réaffecter
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
