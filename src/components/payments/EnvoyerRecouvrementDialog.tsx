/* eslint-disable @typescript-eslint/no-explicit-any -- tables du recouvrement absentes des types générés */
// « Envoyer au recouvrement » (demande de Sidali, 10/12/2026 ; ses réponses du 11/12).
//
// Tout le restant dû de la vente est regroupé en UNE échéance perdue, datée de la
// première impayée (date de départ des intérêts pour le cabinet), puis UNE facture
// REC du total est créée et l'Excel du cabinet est téléchargé (une ligne). Sidali
// envoie ensuite le fichier au cabinet lui-même, par mail. Si un abonnement Stripe
// prélève encore, il est arrêté définitivement d'abord.
import { useQuery } from "@tanstack/react-query";
import { AlertTriangle, Loader2, Scale } from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { toast } from "@/hooks/use-toast";
import { formatDateOnly } from "@/lib/formatDate";
import { abonnementStripeEnCours } from "@/lib/abonnementStripe";
import { useEnvoyerAuRecouvrement } from "@/hooks/useRecouvrement";

const euros = (n: number) => `${Number(n).toLocaleString("fr-FR", { minimumFractionDigits: 2, maximumFractionDigits: 2 })} €`;

interface EcheanceDue {
  id: string;
  payment_number: number;
  total_payments: number;
  amount: number;
  due_date: string;
  status: string;
  stripe_subscription_id: string | null;
}

export default function EnvoyerRecouvrementDialog({
  saleId,
  contactName,
  open,
  onClose,
  onDone,
}: {
  saleId: string | null;
  contactName: string | null;
  open: boolean;
  onClose: () => void;
  onDone?: () => void;
}) {
  const envoyer = useEnvoyerAuRecouvrement();
  const { data, isLoading } = useQuery({
    queryKey: ["envoi-recouvrement", saleId],
    enabled: open && !!saleId,
    queryFn: async () => {
      const { data: pays, error } = await (supabase as any)
        .from("payments")
        .select("id, payment_number, total_payments, amount, due_date, status, stripe_subscription_id")
        .eq("sale_id", saleId)
        .order("payment_number");
      if (error) throw error;
      const toutes = ((pays ?? []) as any[]).map((p) => ({ ...p, amount: Number(p.amount) })) as EcheanceDue[];
      const dues = toutes.filter((p) => p.status !== "paid");
      return {
        dues,
        total: Math.round(dues.reduce((s, p) => s + p.amount, 0) * 100) / 100,
        premiere: dues.map((p) => p.due_date).sort()[0] ?? null,
        stripe: !!abonnementStripeEnCours(toutes),
      };
    },
  });

  async function confirmer() {
    if (!saleId || !data) return;
    try {
      const r = await envoyer.mutateAsync([{ sale_id: saleId, abonnement_stripe: data.stripe, client_nom: contactName ?? "Client" }]);
      if (r.echecs.length) throw new Error(r.echecs[0].erreur);
      const f = r.factures[0];
      toast({
        title: `Dossier envoyé au recouvrement : ${f?.numero ?? "facture REC"}`,
        description: `${euros(Number(f?.montant ?? data.total))}. Le fichier Excel du cabinet est téléchargé : il ne reste qu'à l'envoyer par mail.`,
      });
      onDone?.();
      onClose();
    } catch (e) {
      toast({ title: "Envoi au recouvrement impossible", description: (e as Error).message, variant: "destructive" });
    }
  }

  const premiers = data?.dues ?? [];
  return (
    <Dialog open={open} onOpenChange={(v) => !v && !envoyer.isPending && onClose()}>
      <DialogContent className="sm:max-w-md" data-testid="envoyer-recouvrement">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <Scale className="h-4 w-4" />
            Envoyer au recouvrement
          </DialogTitle>
          <DialogDescription asChild>
            <div className="space-y-2 text-sm">
              {isLoading || !data ? (
                <Loader2 className="h-4 w-4 animate-spin" />
              ) : premiers.length === 0 ? (
                <p>Toutes les échéances de cette vente sont réglées : rien à recouvrer.</p>
              ) : (
                <>
                  <p>
                    <b>{contactName ?? "Ce client"}</b> doit encore <b>{euros(data.total)}</b>
                    {premiers.length > 1 ? <> sur <b>{premiers.length} échéances</b></> : null}
                    {data.premiere ? <>, depuis le <b>{formatDateOnly(data.premiere)}</b></> : null}.
                  </p>
                  <ul className="list-disc pl-5 space-y-1 text-muted-foreground">
                    {premiers.length > 1 && <li>Ces échéances sont regroupées en une seule, datée de la première impayée.</li>}
                    <li>Une facture <b>REC</b> du total est créée (numéro suivant), jamais envoyée au client.</li>
                    <li>Le fichier Excel du cabinet est téléchargé : tu l'envoies ensuite par mail.</li>
                    <li>La vente reste perdue et l'accès à la formation reste coupé.</li>
                  </ul>
                  {data.stripe && (
                    <p className="flex items-start gap-2 rounded-md border border-amber-500/40 bg-amber-500/10 p-2 text-amber-200">
                      <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
                      Un abonnement Stripe prélève encore cette vente : il sera arrêté définitivement.
                    </p>
                  )}
                  <p className="text-muted-foreground">Ce regroupement et la facture REC ne peuvent pas être annulés.</p>
                </>
              )}
            </div>
          </DialogDescription>
        </DialogHeader>
        <DialogFooter>
          <Button variant="outline" onClick={onClose} disabled={envoyer.isPending}>Annuler</Button>
          <Button onClick={confirmer} disabled={envoyer.isPending || isLoading || !premiers.length} className="gap-1.5" data-testid="confirmer-envoi">
            {envoyer.isPending ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Scale className="h-3.5 w-3.5" />}
            Envoyer au recouvrement
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
