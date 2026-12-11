// « Relancer le prélèvement » (11/12/2026, demande de Sidali) : retente sur la
// carte enregistrée la facture Stripe d'une échéance « En retard », sans passer
// par le tableau de bord Stripe. Rien n'est décalé. La fenêtre montre d'abord
// ce que Stripe va prélever (montant, carte), puis prélève sur confirmation.

import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { AlertTriangle, CreditCard, Loader2, RotateCcw } from "lucide-react";
import { toast } from "@/hooks/use-toast";
import { useApercuRelance, useRelancerPrelevement } from "@/hooks/usePaymentAdmin";

export type EcheanceARelancer = {
  id: string;
  payment_number: number;
  total_payments: number;
  amount: number;
  contact_name?: string | null;
};

const euros = (n: number) => n.toLocaleString("fr-FR", { minimumFractionDigits: 2, maximumFractionDigits: 2 }) + " €";

export default function RelancerPrelevementDialog({
  echeance,
  onClose,
  onDone,
}: {
  echeance: EcheanceARelancer | null;
  onClose: () => void;
  onDone?: () => void;
}) {
  const apercu = useApercuRelance(echeance?.id ?? null);
  const relance = useRelancerPrelevement();
  const a = apercu.data;
  const pret = !!a?.ok && !apercu.isFetching;
  const ecart = a?.ok && a.montant != null && a.montant_echeance != null && Math.abs(a.montant - a.montant_echeance) >= 0.01;

  async function confirmer() {
    if (!echeance) return;
    try {
      const res = await relance.mutateAsync({ payment_id: echeance.id });
      if (res.ok) {
        toast({
          title: "Prélèvement réussi",
          description: `${euros(res.montant_preleve ?? res.montant ?? 0)} payés. L'échéance passe en « Payé » dans quelques secondes, avec sa facture.`,
        });
        onDone?.();
        onClose();
        return;
      }
      toast({ title: "Prélèvement refusé", description: res.message || "Paiement refusé.", variant: "destructive" });
      apercu.refetch();
      onDone?.();
    } catch (e: any) {
      toast({ title: "Erreur", description: e?.message || String(e), variant: "destructive" });
    }
  }

  return (
    <Dialog open={!!echeance} onOpenChange={(v) => !v && !relance.isPending && onClose()}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <RotateCcw className="h-4 w-4 text-primary" />
            Relancer le prélèvement {echeance?.payment_number}/{echeance?.total_payments} ?
          </DialogTitle>
          <DialogDescription className="text-xs leading-relaxed">
            {echeance?.contact_name ? <strong className="text-foreground">{echeance.contact_name}</strong> : "Le client"}{" "}
            sera prélevé tout de suite pour l'échéance impayée, sur sa carte enregistrée chez Stripe.
            Les autres échéances ne bougent pas.
          </DialogDescription>
        </DialogHeader>

        {apercu.isLoading || apercu.isFetching ? (
          <div className="flex items-center gap-2 text-xs text-muted-foreground py-4">
            <Loader2 className="h-3.5 w-3.5 animate-spin" /> Lecture de la facture chez Stripe…
          </div>
        ) : apercu.error ? (
          <div className="text-xs text-red-300 py-2">Impossible de lire la facture : {(apercu.error as Error).message}</div>
        ) : a && !a.ok ? (
          <div className="flex items-start gap-2 p-3 rounded-md bg-amber-500/5 border border-amber-500/20 text-xs leading-relaxed">
            <AlertTriangle className="h-4 w-4 text-amber-400 mt-0.5 shrink-0" />
            <div className="text-foreground/80">{a.message}</div>
          </div>
        ) : a ? (
          <div className="rounded-md border border-border/50 bg-secondary/40 p-3 space-y-1.5 text-xs">
            <div className="flex justify-between">
              <span className="text-muted-foreground">Montant prélevé</span>
              <strong className="text-foreground">{euros(a.montant ?? 0)}</strong>
            </div>
            <div className="flex justify-between">
              <span className="text-muted-foreground">Carte</span>
              <span className="flex items-center gap-1.5">
                <CreditCard className="h-3.5 w-3.5 text-muted-foreground" />
                <span className="capitalize">{a.carte?.brand ?? "carte"}</span> •••• {a.carte?.last4}
                {a.carte?.exp && <span className="text-muted-foreground">(exp. {a.carte.exp})</span>}
              </span>
            </div>
            <div className="flex justify-between">
              <span className="text-muted-foreground">Tentatives déjà faites</span>
              <span>{a.essais ?? 0}</span>
            </div>
            {a.prochaine_relance_auto && (
              <div className="flex justify-between">
                <span className="text-muted-foreground">Prochaine relance automatique de Stripe</span>
                <span>{a.prochaine_relance_auto}</span>
              </div>
            )}
            {a.stripe_mode === "test" && (
              <div className="text-amber-300">Facture en mode test Stripe.</div>
            )}
            {ecart && (
              <div className="text-amber-300 pt-1">
                Attention : la facture Stripe ({euros(a.montant ?? 0)}) ne correspond pas au montant de l'échéance ({euros(a.montant_echeance ?? 0)}).
              </div>
            )}
          </div>
        ) : null}

        <DialogFooter>
          <Button variant="ghost" onClick={onClose} disabled={relance.isPending}>Annuler</Button>
          <Button onClick={confirmer} disabled={!pret || relance.isPending} className="gap-2">
            {relance.isPending ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <RotateCcw className="h-3.5 w-3.5" />}
            {relance.isPending ? "Prélèvement en cours…" : `Prélever ${a?.ok ? euros(a.montant ?? 0) : ""}`}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
