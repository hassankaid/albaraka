// Échéance récupérée par le recouvrement (demande de Sidali, 01/12/2026).
// Une échéance « perdue » partie au cabinet d'avocats (facture REC) a été
// récupérée : on enregistre l'encaissement réel. L'échéance repasse payée, ses
// commissions annulées redeviennent « à payer », la REC reste, la vente est
// recalculée (fonction marquer_echeance_recuperee, CEO seul). La facture client
// est ensuite créée, envoyée au client seulement si on le demande.
import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { format } from "date-fns";
import { fr } from "date-fns/locale";
import { ArrowRight, CalendarIcon, CheckCircle2, Loader2, Scale } from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Calendar } from "@/components/ui/calendar";
import { Checkbox } from "@/components/ui/checkbox";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { toast } from "@/hooks/use-toast";
import { formatDateOnly } from "@/lib/formatDate";
import { ROLE_LABELS } from "@/lib/roleConfig";
import type { FactureREC } from "@/hooks/useRecouvrement";

export interface EcheanceRecuperable {
  id: string;
  payment_number: number;
  total_payments: number;
  amount: number;
  due_date: string;
}

interface CommissionLigne {
  id: string;
  role: string;
  percentage: number;
  amount: number;
  status: string;
  beneficiary_external: string | null;
  profiles: { full_name: string | null } | null;
}

const euros = (n: number) => `${Number(n).toLocaleString("fr-FR", { minimumFractionDigits: 2, maximumFractionDigits: 2 })} €`;

export default function EcheanceRecupereeDialog({
  echeance,
  rec,
  contactName,
  onClose,
  onDone,
}: {
  echeance: EcheanceRecuperable | null;
  rec?: FactureREC;
  contactName: string | null;
  onClose: () => void;
  onDone?: () => void;
}) {
  const qc = useQueryClient();
  const [date, setDate] = useState<Date | undefined>();
  const [calOuvert, setCalOuvert] = useState(false);
  const [envoyer, setEnvoyer] = useState(false);
  const [enCours, setEnCours] = useState(false);

  const { data: commissions = [], isLoading } = useQuery({
    queryKey: ["commissions-echeance", echeance?.id],
    enabled: !!echeance,
    queryFn: async (): Promise<CommissionLigne[]> => {
      const { data, error } = await (supabase as any)
        .from("commissions")
        .select("id, role, percentage, amount, status, beneficiary_external, profiles!commissions_beneficiary_user_id_fkey(full_name)")
        .eq("payment_id", echeance!.id)
        .order("role");
      if (error) throw error;
      return data ?? [];
    },
  });
  const aReactiver = commissions.filter((c) => c.status === "cancelled");
  const totalReactive = aReactiver.reduce((s, c) => s + Number(c.amount), 0);

  const fermer = () => {
    setDate(undefined);
    setEnvoyer(false);
    onClose();
  };

  async function enregistrer() {
    if (!echeance || !date) return;
    setEnCours(true);
    try {
      const { data, error } = await (supabase as any).rpc("marquer_echeance_recuperee", {
        p_payment_id: echeance.id,
        p_paye_le: format(date, "yyyy-MM-dd"),
      });
      if (error) throw error;
      // Facture client de l'échéance (la REC reste) : envoi seulement si demandé.
      (supabase.functions as any)
        .invoke("generate-client-invoice", { body: { payment_id: echeance.id, send_email: envoyer } })
        .catch(() => { /* régénérable depuis la ligne */ });
      const n = Number(data?.commissions_reactivees ?? 0);
      toast({
        title: "Échéance enregistrée comme récupérée",
        description: n ? `${n} commission${n > 1 ? "s" : ""} remise${n > 1 ? "s" : ""} à payer.` : "Aucune commission à réactiver.",
      });
      qc.invalidateQueries({ queryKey: ["schedule"] });
      qc.invalidateQueries({ queryKey: ["factures-vente"] });
      qc.invalidateQueries({ queryKey: ["factures-recouvrement"] });
      onDone?.();
      fermer();
    } catch (e) {
      toast({ title: "Enregistrement impossible", description: (e as Error)?.message, variant: "destructive" });
    } finally {
      setEnCours(false);
    }
  }

  return (
    <Dialog open={!!echeance} onOpenChange={(o) => !o && fermer()}>
      <DialogContent className="max-w-lg" data-testid="echeance-recuperee">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <CheckCircle2 className="h-5 w-5 text-emerald-400" />
            Récupérée par le recouvrement
          </DialogTitle>
          <DialogDescription>
            Le cabinet a récupéré cette échéance : enregistre l'encaissement. Elle repasse en payée et ses
            commissions redeviennent à payer.
          </DialogDescription>
        </DialogHeader>

        {echeance && (
          <div className="space-y-4">
            <div className="rounded-lg border border-border bg-secondary/40 p-3 text-sm space-y-1">
              <div className="font-semibold">{contactName ?? "Client"}</div>
              <div className="text-muted-foreground">
                Échéance {echeance.payment_number}/{echeance.total_payments} · {euros(echeance.amount)} · prévue le{" "}
                {formatDateOnly(echeance.due_date)}
              </div>
              {rec && (
                <div className="flex items-center gap-1.5 text-amber-300 text-xs">
                  <Scale className="h-3 w-3" /> {rec.numero} : la facture de recouvrement reste en place
                </div>
              )}
            </div>

            <div className="space-y-1.5">
              <div className="text-sm font-medium">Date d'encaissement réelle</div>
              <Popover open={calOuvert} onOpenChange={setCalOuvert}>
                <PopoverTrigger asChild>
                  <Button variant="outline" className="w-full justify-start gap-2 font-normal" data-testid="date-encaissement">
                    <CalendarIcon className="h-4 w-4 opacity-60" />
                    {date ? format(date, "EEEE d MMMM yyyy", { locale: fr }) : "Choisir la date"}
                  </Button>
                </PopoverTrigger>
                <PopoverContent className="w-auto p-0" align="start">
                  <Calendar
                    mode="single"
                    selected={date}
                    onSelect={(d) => { setDate(d ?? undefined); setCalOuvert(false); }}
                    disabled={(d) => d > new Date()}
                    locale={fr}
                    initialFocus
                  />
                </PopoverContent>
              </Popover>
            </div>

            <div className="space-y-1.5">
              <div className="text-sm font-medium">Commissions remises à payer</div>
              {isLoading ? (
                <Loader2 className="h-4 w-4 animate-spin text-muted-foreground" />
              ) : aReactiver.length === 0 ? (
                <div className="text-xs text-muted-foreground">Aucune commission annulée sur cette échéance.</div>
              ) : (
                <div className="rounded-lg border border-border divide-y divide-border">
                  {aReactiver.map((c) => (
                    <div key={c.id} className="flex items-center gap-3 px-3 py-2 text-sm">
                      <div className="min-w-0 flex-1">
                        <div className="font-medium truncate">{c.profiles?.full_name ?? c.beneficiary_external ?? "—"}</div>
                        <div className="text-xs text-muted-foreground">
                          {ROLE_LABELS[c.role] ?? c.role} · {Number(c.percentage)} %
                        </div>
                      </div>
                      <div className="font-semibold">{euros(c.amount)}</div>
                      <div className="flex items-center gap-1 text-[10px]">
                        <Badge variant="outline" className="bg-zinc-700/50 text-zinc-400 border-zinc-600/30">Annulée</Badge>
                        <ArrowRight className="h-3 w-3 text-muted-foreground" />
                        <Badge variant="outline" className="bg-emerald-500/15 text-emerald-300 border-emerald-500/30">À payer</Badge>
                      </div>
                    </div>
                  ))}
                  <div className="flex justify-between px-3 py-2 text-xs text-muted-foreground">
                    <span>Total remis à payer</span>
                    <span className="font-semibold text-foreground">{euros(totalReactive)}</span>
                  </div>
                </div>
              )}
            </div>

            <label className="flex items-start gap-2.5 rounded-lg border border-border p-3 cursor-pointer">
              <Checkbox checked={envoyer} onCheckedChange={(v) => setEnvoyer(v === true)} className="mt-0.5" data-testid="envoyer-facture" />
              <span className="text-sm">
                Envoyer la facture au client par e-mail
                <span className="block text-xs text-muted-foreground">
                  Décoché : la facture est créée dans la plateforme, sans être envoyée.
                </span>
              </span>
            </label>
          </div>
        )}

        <DialogFooter>
          <Button variant="ghost" onClick={fermer} disabled={enCours}>Annuler</Button>
          <Button onClick={enregistrer} disabled={!date || enCours} className="gap-2">
            {enCours && <Loader2 className="h-4 w-4 animate-spin" />}
            Enregistrer l'encaissement
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
