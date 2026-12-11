/* eslint-disable @typescript-eslint/no-explicit-any -- tables du recouvrement absentes des types générés */
// « Récupération du cabinet » (demande de Sidali, 10/12/2026 ; ses réponses du 11/12).
//
// Le cabinet d'avocats a récupéré une somme auprès du client, en tout ou en partie
// du restant dû. On saisit le montant BRUT récupéré et la date ; le cabinet garde
// sa part (10 % en France, 15 % ailleurs, modifiable). Ensuite :
//   - la facture client est faite sur le brut (jamais envoyée au client) ;
//   - les commissions de l'équipe sont calculées sur le net ;
//   - partiel : le reste demeure perdu et le dossier reste chez le cabinet ;
//   - soldé : la vente repasse payée et l'accès à la formation est rouvert.
// Fonction enregistrer_recuperation_cabinet (CEO seul).
import { useEffect, useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { CheckCircle2, Loader2, Scale } from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { toast } from "@/hooks/use-toast";
import { formatDateOnly } from "@/lib/formatDate";
import { ROLE_LABELS } from "@/lib/roleConfig";
import { partCabinet, tauxCabinet } from "@/lib/recouvrement";
import { useEnregistrerRecuperation, useRecuperationsDeVente } from "@/hooks/useRecouvrement";

const euros = (n: number) => `${Number(n).toLocaleString("fr-FR", { minimumFractionDigits: 2, maximumFractionDigits: 2 })} €`;
const lireMontant = (s: string) => {
  const n = Number(String(s).replace(/\s/g, "").replace(",", "."));
  return Number.isFinite(n) ? Math.round(n * 100) / 100 : NaN;
};
const aujourdhui = () => new Intl.DateTimeFormat("fr-CA", { timeZone: "Europe/Paris" }).format(new Date());

interface Dossier {
  rec: { id: string; numero: string; montant: number; client_pays: string | null; payment_id: string } | null;
  restant: number;
  commissions: { role: string; percentage: number; nom: string }[];
}

export default function RecuperationCabinetDialog({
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
  const enregistrer = useEnregistrerRecuperation();
  const historique = useRecuperationsDeVente(open ? saleId : null);
  const [montantTexte, setMontantTexte] = useState("");
  const [le, setLe] = useState(aujourdhui());
  const [taux, setTaux] = useState<number>(10);

  const { data: dossier, isLoading } = useQuery({
    queryKey: ["dossier-recouvrement", saleId],
    enabled: open && !!saleId,
    queryFn: async (): Promise<Dossier> => {
      const db = supabase as any;
      const [{ data: recs, error: e1 }, { data: pays, error: e2 }] = await Promise.all([
        db.from("factures_recouvrement").select("id, numero, montant, client_pays, payment_id").eq("sale_id", saleId),
        db.from("payments").select("id, amount, status").eq("sale_id", saleId),
      ]);
      if (e1) throw e1;
      if (e2) throw e2;
      const perdues = new Set((pays ?? []).filter((p: any) => p.status === "lost").map((p: any) => p.id));
      const rec = (recs ?? []).find((r: any) => perdues.has(r.payment_id)) ?? null;
      const restant = (pays ?? []).filter((p: any) => p.status !== "paid").reduce((s: number, p: any) => s + Number(p.amount), 0);
      let commissions: Dossier["commissions"] = [];
      if (rec) {
        const { data } = await db
          .from("commissions")
          .select("role, percentage, beneficiary_external, profiles!commissions_beneficiary_user_id_fkey(full_name)")
          .eq("payment_id", rec.payment_id);
        commissions = (data ?? [])
          .filter((c: any) => c.percentage != null)
          .map((c: any) => ({ role: c.role, percentage: Number(c.percentage), nom: c.profiles?.full_name ?? c.beneficiary_external ?? "—" }));
      }
      return {
        rec: rec ? { ...rec, montant: Number(rec.montant) } : null,
        restant: Math.round(restant * 100) / 100,
        commissions,
      };
    },
  });

  useEffect(() => {
    if (open) {
      setMontantTexte("");
      setLe(aujourdhui());
    }
  }, [open, saleId]);
  useEffect(() => {
    if (dossier?.rec) setTaux(tauxCabinet(dossier.rec.client_pays));
  }, [dossier?.rec]);

  const restant = dossier?.restant ?? 0;
  const brut = lireMontant(montantTexte);
  const { frais, net } = partCabinet(Number.isFinite(brut) ? brut : 0, taux);
  const solde = Number.isFinite(brut) && Math.abs(brut - restant) < 0.005;
  const erreur = !dossier?.rec
    ? "Ce dossier n'est pas chez le cabinet : envoie-le d'abord au recouvrement."
    : !Number.isFinite(brut) || brut <= 0
      ? "Indique le montant récupéré par le cabinet."
      : brut > restant + 0.001
        ? `Le montant récupéré ne peut pas dépasser le restant dû (${euros(restant)}).`
        : !le || le > aujourdhui()
          ? "Choisis une date d'encaissement passée ou aujourd'hui."
          : null;

  const lignes = useMemo(
    () => (dossier?.commissions ?? []).map((c) => ({ ...c, montant: Math.round(net * c.percentage) / 100 })),
    [dossier?.commissions, net],
  );

  async function valider() {
    if (!saleId || erreur) return;
    try {
      const r = await enregistrer.mutateAsync({ saleId, montant: brut, le, taux });
      // Facture client du montant brut, créée sans être envoyée (régénérable depuis la ligne).
      (supabase.functions as any)
        .invoke("generate-client-invoice", { body: { payment_id: r.payment_id, send_email: false } })
        .catch(() => { /* régénérable depuis la ligne de l'échéance */ });
      toast({
        title: r.solde ? "Dossier soldé" : "Récupération enregistrée",
        description: r.solde
          ? `Vente repassée payée${r.acces_rouvert ? ", accès à la formation rouvert" : ""}.`
          : `Reste dû : ${euros(r.restant_apres)}. L'accès à la formation reste fermé jusqu'au solde.`,
      });
      onDone?.();
      onClose();
    } catch (e) {
      toast({ title: "Enregistrement impossible", description: (e as Error).message, variant: "destructive" });
    }
  }

  return (
    <Dialog open={open} onOpenChange={(o) => !o && !enregistrer.isPending && onClose()}>
      <DialogContent className="max-w-lg max-h-[92vh] overflow-y-auto" data-testid="recuperation-cabinet">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <CheckCircle2 className="h-5 w-5 text-emerald-400" />
            Récupération du cabinet
          </DialogTitle>
          <DialogDescription>
            Le cabinet a récupéré une somme auprès du client : indique le montant récupéré (avant sa part) et la date.
          </DialogDescription>
        </DialogHeader>

        {isLoading ? (
          <div className="flex justify-center py-6"><Loader2 className="h-5 w-5 animate-spin text-muted-foreground" /></div>
        ) : (
          <div className="space-y-4">
            <div className="rounded-lg border border-border bg-secondary/40 p-3 text-sm space-y-1" data-testid="rappel-dossier">
              <div className="font-semibold">{contactName ?? "Client"}</div>
              {dossier?.rec && (
                <div className="flex items-center gap-1.5 text-amber-300 text-xs">
                  <Scale className="h-3 w-3" /> {dossier.rec.numero} · {dossier.rec.client_pays ?? "pays inconnu"}
                </div>
              )}
              <div className="text-muted-foreground">Restant dû : <strong className="text-foreground">{euros(restant)}</strong></div>
              {(historique.data ?? []).length > 0 && (
                <div className="pt-1 text-xs text-muted-foreground space-y-0.5" data-testid="deja-recupere">
                  {(historique.data ?? []).map((h) => (
                    <div key={h.id}>Déjà récupéré le {formatDateOnly(h.encaisse_le)} : {euros(h.montant_brut)} (net {euros(h.montant_net)})</div>
                  ))}
                </div>
              )}
            </div>

            <div className="grid grid-cols-2 gap-3">
              <label className="space-y-1">
                <span className="text-sm font-medium">Montant récupéré</span>
                <Input inputMode="decimal" placeholder="0,00" value={montantTexte} onChange={(e) => setMontantTexte(e.target.value)} data-testid="montant-brut" />
                <button type="button" className="text-[11px] text-primary hover:underline" onClick={() => setMontantTexte(String(restant).replace(".", ","))}>
                  Tout le restant dû
                </button>
              </label>
              <label className="space-y-1">
                <span className="text-sm font-medium">Encaissé le</span>
                <Input type="date" value={le} max={aujourdhui()} onChange={(e) => setLe(e.target.value)} data-testid="date-encaissement" />
              </label>
            </div>

            <div className="space-y-1.5">
              <span className="text-sm font-medium">Part du cabinet</span>
              <div className="flex gap-2" data-testid="taux">
                {[10, 15].map((t) => (
                  <Button key={t} type="button" size="sm" variant={taux === t ? "default" : "outline"} className="h-7 text-xs" onClick={() => setTaux(t)}>
                    {t} %{t === 10 ? " (France)" : " (hors France)"}
                  </Button>
                ))}
              </div>
            </div>

            {erreur ? (
              <div className="text-xs text-destructive" data-testid="erreur">{erreur}</div>
            ) : (
              <div className="rounded-lg border border-emerald-500/30 bg-emerald-500/5 px-3 py-2 text-xs space-y-0.5" data-testid="calcul">
                <div className="flex justify-between"><span>Récupéré auprès du client (facture client)</span><span>{euros(brut)}</span></div>
                <div className="flex justify-between text-muted-foreground"><span>Part du cabinet ({taux} %)</span><span>− {euros(frais)}</span></div>
                <div className="flex justify-between font-semibold text-emerald-300 pt-0.5"><span>Net pour la société = base des commissions</span><span>{euros(net)}</span></div>
                <div className="flex justify-between text-muted-foreground pt-1">
                  <span>Reste dû après</span><span>{euros(Math.round((restant - brut) * 100) / 100)}</span>
                </div>
              </div>
            )}

            {lignes.length > 0 && !erreur && (
              <div className="rounded-lg border border-border divide-y divide-border" data-testid="commissions">
                {lignes.map((c, i) => (
                  <div key={i} className="flex items-center justify-between px-3 py-1.5 text-sm">
                    <div className="min-w-0">
                      <div className="font-medium truncate">{c.nom}</div>
                      <div className="text-xs text-muted-foreground">{ROLE_LABELS[c.role] ?? c.role} · {c.percentage} %</div>
                    </div>
                    <div className="font-semibold">{euros(c.montant)}</div>
                  </div>
                ))}
              </div>
            )}

            <div className="rounded-lg border border-border px-3 py-2 text-xs text-muted-foreground space-y-0.5" data-testid="ensuite">
              <div>La facture client du montant récupéré est créée, sans être envoyée au client.</div>
              <div>
                {solde
                  ? "Dossier soldé : la vente repasse payée et l'accès à la formation est rouvert."
                  : "Le reste demeure perdu et le dossier reste chez le cabinet. L'accès à la formation reste fermé jusqu'au solde."}
              </div>
            </div>
          </div>
        )}

        <DialogFooter>
          <Button variant="ghost" onClick={onClose} disabled={enregistrer.isPending}>Annuler</Button>
          <Button onClick={valider} disabled={!!erreur || enregistrer.isPending || isLoading} className="gap-2" data-testid="valider-recuperation">
            {enregistrer.isPending && <Loader2 className="h-4 w-4 animate-spin" />}
            Enregistrer la récupération
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
