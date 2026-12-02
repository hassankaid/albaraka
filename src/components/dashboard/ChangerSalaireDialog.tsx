import { useEffect, useState } from "react";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { supabase } from "@/integrations/supabase/client";
import { toast } from "@/hooks/use-toast";

const MOIS = ["janvier", "février", "mars", "avril", "mai", "juin", "juillet", "août", "septembre", "octobre", "novembre", "décembre"];

export const libelleMois = (iso: string) => {
  const [a, m] = iso.slice(0, 7).split("-").map(Number);
  return `${MOIS[m - 1]} ${a}`;
};

const premierDuMois = (annee: number, mois: number) => `${annee}-${String(mois).padStart(2, "0")}-01`;

/** Mois précédant `iso` (AAAA-MM-01). */
const moisAvant = (iso: string) => {
  const [a, m] = iso.slice(0, 7).split("-").map(Number);
  return m === 1 ? premierDuMois(a - 1, 12) : premierDuMois(a, m - 1);
};

export interface PeriodeSalaire {
  id: string;
  full_name: string;
  amount: number;
  start_date: string;
  end_date: string | null;
}

/**
 * Changer un salaire fixe à partir d'un mois : les mois d'avant gardent leur
 * montant (RPC changer_salaire_fixe). Remplace la modification sur place qui
 * réécrivait tout l'historique.
 */
export default function ChangerSalaireDialog({ periode, onClose, onDone }: {
  periode: PeriodeSalaire | null;
  onClose: () => void;
  onDone: () => void;
}) {
  const maintenant = new Date();
  const [montant, setMontant] = useState("");
  const [annee, setAnnee] = useState(maintenant.getFullYear());
  const [mois, setMois] = useState(maintenant.getMonth() + 1);
  const [enCours, setEnCours] = useState(false);

  useEffect(() => {
    if (!periode) return;
    setMontant(String(periode.amount));
    const d = new Date();
    setAnnee(d.getFullYear());
    setMois(d.getMonth() + 1);
  }, [periode]);

  if (!periode) return null;

  const aPartirDe = premierDuMois(annee, mois);
  const debutPeriode = periode.start_date.slice(0, 7) + "-01";
  const toutePeriode = aPartirDe <= debutPeriode;
  const valeur = parseFloat(montant.replace(",", "."));
  const apresFin = !!periode.end_date && aPartirDe > periode.end_date;
  const valide = valeur > 0 && !apresFin && valeur !== Number(periode.amount);
  const fmt = (n: number) => new Intl.NumberFormat("fr-FR", { style: "currency", currency: "EUR" }).format(n);
  const annees = [maintenant.getFullYear() - 1, maintenant.getFullYear(), maintenant.getFullYear() + 1];

  const enregistrer = async () => {
    setEnCours(true);
    const { data, error } = await (supabase as any).rpc("changer_salaire_fixe", {
      p_period_id: periode.id,
      p_montant: valeur,
      p_a_partir_de: aPartirDe,
    });
    setEnCours(false);
    if (error) {
      toast({ title: "Changement refusé", description: error.message, variant: "destructive" });
      return;
    }
    const deja: string[] = data?.deja_factures || [];
    toast({
      title: `Fixe de ${periode.full_name} : ${fmt(valeur)}/mois à partir de ${libelleMois(aPartirDe)}`,
      description: deja.length
        ? `Déjà facturé : ${deja.map(libelleMois).join(", ")}. Cette facture ne change pas toute seule.`
        : undefined,
    });
    onDone();
    onClose();
  };

  return (
    <Dialog open={!!periode} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-w-md" data-testid="changer-salaire">
        <DialogHeader>
          <DialogTitle>Changer le fixe de {periode.full_name}</DialogTitle>
          <DialogDescription>
            Aujourd'hui : {fmt(Number(periode.amount))}/mois depuis {libelleMois(periode.start_date)}.
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-4">
          <div className="space-y-1">
            <Label className="text-xs">Nouveau montant (€/mois)</Label>
            <Input
              data-testid="nouveau-montant"
              type="number"
              value={montant}
              onChange={(e) => setMontant(e.target.value)}
              className="text-right"
            />
          </div>
          <div className="space-y-1">
            <Label className="text-xs">À partir de</Label>
            <div className="flex gap-2">
              <Select value={String(mois)} onValueChange={(v) => setMois(Number(v))}>
                <SelectTrigger className="flex-1" data-testid="mois"><SelectValue /></SelectTrigger>
                <SelectContent>
                  {MOIS.map((m, i) => (
                    <SelectItem key={m} value={String(i + 1)}>{m.charAt(0).toUpperCase() + m.slice(1)}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
              <Select value={String(annee)} onValueChange={(v) => setAnnee(Number(v))}>
                <SelectTrigger className="w-24"><SelectValue /></SelectTrigger>
                <SelectContent>
                  {annees.map((a) => <SelectItem key={a} value={String(a)}>{a}</SelectItem>)}
                </SelectContent>
              </Select>
            </div>
          </div>

          <p className="rounded-md bg-muted/50 p-3 text-xs text-muted-foreground" data-testid="explication">
            {apresFin
              ? "Ce salaire s'arrête avant ce mois : ajoute plutôt un nouveau salaire."
              : toutePeriode
                ? `Correction de tout le salaire depuis ${libelleMois(periode.start_date)}.`
                : `Jusqu'à ${libelleMois(moisAvant(aPartirDe))} : ${fmt(Number(periode.amount))}/mois (inchangé). À partir de ${libelleMois(aPartirDe)} : ${valeur > 0 ? fmt(valeur) : "…"}/mois.`}
          </p>
        </div>

        <DialogFooter>
          <Button variant="outline" onClick={onClose}>Annuler</Button>
          <Button onClick={enregistrer} disabled={!valide || enCours}>Enregistrer</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
