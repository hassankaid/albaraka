// Échéance récupérée par le recouvrement (demande de Sidali, 01/12/2026).
// Une échéance « perdue » partie au cabinet d'avocats (facture REC) a été
// récupérée, en tout ou en partie. On enregistre ce que la société a reçu du
// cabinet (frais déjà déduits) et un éventuel remboursement au client : la
// différence est la base des commissions et devient le montant de l'échéance.
// L'échéance repasse payée, ses commissions annulées redeviennent « à payer »,
// la REC reste, la vente est recalculée et l'accès à la formation est rouvert
// (fonction marquer_echeance_recuperee, CEO seul). La facture client est
// ensuite créée, sans être envoyée au client (décision de Sidali).
import { useEffect, useMemo, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { format } from "date-fns";
import { fr } from "date-fns/locale";
import { ArrowRight, CalendarIcon, CheckCircle2, Loader2, Scale } from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Calendar } from "@/components/ui/calendar";
import { Input } from "@/components/ui/input";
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
/** Même arrondi que la base (rebalance_commission_group). */
const commission = (base: number, pct: number) => Math.round(base * pct) / 100;
const lireMontant = (s: string) => {
  const n = Number(String(s).replace(/\s/g, "").replace(",", "."));
  return Number.isFinite(n) ? Math.round(n * 100) / 100 : NaN;
};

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
  const [recuTexte, setRecuTexte] = useState("");
  const [remboursTexte, setRemboursTexte] = useState("");
  const [enCours, setEnCours] = useState(false);

  useEffect(() => {
    if (echeance) setRecuTexte(String(echeance.amount).replace(".", ","));
  }, [echeance]);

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

  const initial = echeance?.amount ?? 0;
  const recu = lireMontant(recuTexte);
  const rembourse = remboursTexte.trim() ? lireMontant(remboursTexte) : 0;
  const base = Math.round((recu - rembourse) * 100) / 100;
  const frais = Math.round((initial - (Number.isFinite(recu) ? recu : 0)) * 100) / 100;
  const erreur = !Number.isFinite(recu) || recu <= 0
    ? "Indique le montant reçu du cabinet."
    : recu > initial
      ? `Le montant reçu ne peut pas dépasser ${euros(initial)}.`
      : !Number.isFinite(rembourse) || rembourse < 0 || rembourse >= recu
        ? "Le remboursement doit être inférieur au montant reçu."
        : null;

  const aReactiver = useMemo(() => commissions.filter((c) => c.status === "cancelled"), [commissions]);
  const totalReactive = aReactiver.reduce((s, c) => s + (erreur ? 0 : commission(base, Number(c.percentage))), 0);

  const fermer = () => {
    setDate(undefined);
    setRemboursTexte("");
    onClose();
  };

  async function enregistrer() {
    if (!echeance || !date || erreur) return;
    setEnCours(true);
    try {
      const { data, error } = await (supabase as any).rpc("marquer_echeance_recuperee", {
        p_payment_id: echeance.id,
        p_paye_le: format(date, "yyyy-MM-dd"),
        p_montant_recu: recu,
        p_rembourse: rembourse,
      });
      if (error) throw error;
      // Facture client de l'échéance (la REC reste) : créée, jamais envoyée au client.
      (supabase.functions as any)
        .invoke("generate-client-invoice", { body: { payment_id: echeance.id, send_email: false } })
        .catch(() => { /* régénérable depuis la ligne */ });
      const n = Number(data?.commissions_reactivees ?? 0);
      toast({
        title: "Échéance enregistrée comme récupérée",
        description: [
          n ? `${n} commission${n > 1 ? "s" : ""} remise${n > 1 ? "s" : ""} à payer` : "Aucune commission à réactiver",
          data?.acces_rouvert ? "accès à la formation rouvert" : null,
        ].filter(Boolean).join(" · ") + ".",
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
      <DialogContent className="max-w-lg max-h-[92vh] overflow-y-auto" data-testid="echeance-recuperee">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <CheckCircle2 className="h-5 w-5 text-emerald-400" />
            Récupérée par le recouvrement
          </DialogTitle>
          <DialogDescription>
            Le cabinet a récupéré tout ou partie de cette échéance : enregistre ce que tu as reçu. Elle repasse en payée
            et ses commissions redeviennent à payer, calculées sur ce que la société garde.
          </DialogDescription>
        </DialogHeader>

        {echeance && (
          <div className="space-y-4">
            <div className="rounded-lg border border-border bg-secondary/40 p-3 text-sm space-y-1" data-testid="rappel">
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

            <div className="space-y-2" data-testid="montants">
              <div className="grid grid-cols-2 gap-3">
                <label className="space-y-1">
                  <span className="text-sm font-medium">Reçu du cabinet</span>
                  <Input inputMode="decimal" value={recuTexte} onChange={(e) => setRecuTexte(e.target.value)} data-testid="montant-recu" />
                  <span className="block text-[11px] text-muted-foreground">Frais du cabinet déjà déduits</span>
                </label>
                <label className="space-y-1">
                  <span className="text-sm font-medium">Remboursé au client</span>
                  <Input inputMode="decimal" placeholder="0,00" value={remboursTexte} onChange={(e) => setRemboursTexte(e.target.value)} data-testid="montant-rembourse" />
                  <span className="block text-[11px] text-muted-foreground">Facultatif</span>
                </label>
              </div>
              {erreur ? (
                <div className="text-xs text-destructive">{erreur}</div>
              ) : (
                <div className="rounded-lg border border-emerald-500/30 bg-emerald-500/5 px-3 py-2 text-xs space-y-0.5" data-testid="base">
                  <div className="flex justify-between"><span>Échéance d'origine</span><span>{euros(initial)}</span></div>
                  {frais > 0 && <div className="flex justify-between text-muted-foreground"><span>Frais de recouvrement (non perçus)</span><span>− {euros(frais)}</span></div>}
                  {rembourse > 0 && <div className="flex justify-between text-muted-foreground"><span>Remboursé au client</span><span>− {euros(rembourse)}</span></div>}
                  <div className="flex justify-between font-semibold text-emerald-300 pt-0.5"><span>Gardé par la société = base des commissions</span><span>{euros(base)}</span></div>
                </div>
              )}
            </div>

            <div className="space-y-1.5">
              <div className="text-sm font-medium">Commissions remises à payer</div>
              {isLoading ? (
                <Loader2 className="h-4 w-4 animate-spin text-muted-foreground" />
              ) : aReactiver.length === 0 ? (
                <div className="text-xs text-muted-foreground">Aucune commission annulée sur cette échéance.</div>
              ) : (
                <div className="rounded-lg border border-border divide-y divide-border" data-testid="commissions">
                  {aReactiver.map((c) => {
                    const nouveau = erreur ? null : commission(base, Number(c.percentage));
                    return (
                      <div key={c.id} className="flex items-center gap-3 px-3 py-2 text-sm">
                        <div className="min-w-0 flex-1">
                          <div className="font-medium truncate">{c.profiles?.full_name ?? c.beneficiary_external ?? "—"}</div>
                          <div className="text-xs text-muted-foreground">
                            {ROLE_LABELS[c.role] ?? c.role} · {Number(c.percentage)} %
                          </div>
                        </div>
                        <div className="text-right">
                          {nouveau !== null && nouveau !== Number(c.amount) && (
                            <div className="text-[11px] text-muted-foreground line-through">{euros(c.amount)}</div>
                          )}
                          <div className="font-semibold">{nouveau === null ? "—" : euros(nouveau)}</div>
                        </div>
                        <div className="flex items-center gap-1 text-[10px]">
                          <Badge variant="outline" className="bg-zinc-700/50 text-zinc-400 border-zinc-600/30">Annulée</Badge>
                          <ArrowRight className="h-3 w-3 text-muted-foreground" />
                          <Badge variant="outline" className="bg-emerald-500/15 text-emerald-300 border-emerald-500/30">À payer</Badge>
                        </div>
                      </div>
                    );
                  })}
                  <div className="flex justify-between px-3 py-2 text-xs text-muted-foreground">
                    <span>Total remis à payer</span>
                    <span className="font-semibold text-foreground">{euros(totalReactive)}</span>
                  </div>
                </div>
              )}
            </div>

            <div className="rounded-lg border border-border px-3 py-2 text-xs text-muted-foreground space-y-0.5" data-testid="ensuite">
              <div>La facture client est créée, sans être envoyée au client.</div>
              <div>L'accès à la formation est rouvert s'il avait été coupé.</div>
            </div>
          </div>
        )}

        <DialogFooter>
          <Button variant="ghost" onClick={fermer} disabled={enCours}>Annuler</Button>
          <Button onClick={enregistrer} disabled={!date || !!erreur || enCours} className="gap-2">
            {enCours && <Loader2 className="h-4 w-4 animate-spin" />}
            Enregistrer l'encaissement
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
