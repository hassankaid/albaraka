// Factures d'une échéance et d'une vente (09/10/2026).
//
// Partagé entre l'échéancier de la page Paiements (« Voir toutes les
// mensualités du client ») et la fiche d'une vente (« Mes ventes ») :
//   - échéance payée : sa facture FAC ;
//   - échéance transmise au cabinet : sa facture REC (et sa FAC si payée depuis) ;
//   - échéance impayée et échue, sans facture : « Recouvrement », qui envoie le
//     dossier au recouvrement (11/12/2026) : tout le restant dû regroupé en une
//     échéance, UNE facture REC du total, puis l'Excel du cabinet.
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Archive, FileText, Loader2, Scale } from "lucide-react";
import { toast } from "@/hooks/use-toast";
import { formatDateOnly } from "@/lib/formatDate";
import { peutPartirEnRecouvrement } from "@/lib/recouvrement";
import EnvoyerRecouvrementDialog from "@/components/payments/EnvoyerRecouvrementDialog";
import {
  telechargerFactureFAC,
  telechargerFactureREC,
  telechargerZipVente,
  useFacturesDeVente,
  type FactureFAC,
  type FactureREC,
} from "@/hooks/useRecouvrement";

export interface EcheanceFacturable {
  id: string;
  payment_number: number;
  total_payments: number;
  amount: number;
  due_date: string;
  status: string;
}

const message = (e: unknown) => (e instanceof Error ? e.message : String(e));

/** Ce qui s'affiche dans la colonne « Facture » d'une échéance. */
export function CelluleFacture({
  p,
  rec,
  fac,
  onAskRecouvrement,
  dossierChezCabinet = false,
}: {
  p: Pick<EcheanceFacturable, "status" | "due_date">;
  rec?: FactureREC;
  fac?: FactureFAC;
  onAskRecouvrement: () => void;
  /** La vente a déjà une REC sur une échéance perdue : le restant dû est déjà chez le cabinet. */
  dossierChezCabinet?: boolean;
}) {
  const [enCours, setEnCours] = useState(false);
  const telecharger = async (f: () => Promise<void>) => {
    setEnCours(true);
    try {
      await f();
    } catch (e) {
      toast({ title: "Téléchargement impossible", description: message(e), variant: "destructive" });
    } finally {
      setEnCours(false);
    }
  };
  const recouvrable = !rec && !fac && !dossierChezCabinet && peutPartirEnRecouvrement(p);

  return (
    <div className="flex flex-col items-start gap-0.5" data-testid="cellule-facture">
      {rec && (
        <Button
          variant="ghost"
          size="sm"
          className="h-6 px-1.5 gap-1 font-mono text-[11px] text-amber-300 hover:text-amber-200"
          title="Facture de recouvrement : télécharger le PDF"
          disabled={enCours}
          onClick={() => telecharger(() => telechargerFactureREC(rec))}
        >
          <Scale className="h-3 w-3" />
          {rec.numero}
        </Button>
      )}
      {fac && (
        <Button
          variant="ghost"
          size="sm"
          className="h-6 px-1.5 gap-1 font-mono text-[11px] text-muted-foreground hover:text-foreground"
          title="Facture de l'échéance payée : télécharger le PDF"
          disabled={enCours || !fac.html_path}
          onClick={() => telecharger(() => telechargerFactureFAC(fac))}
        >
          <FileText className="h-3 w-3" />
          {fac.invoice_number}
        </Button>
      )}
      {recouvrable && (
        <Button
          variant="ghost"
          size="sm"
          className="h-6 px-2 gap-1 text-[11px] border border-amber-500/30 text-amber-300 hover:bg-amber-500/10"
          onClick={onAskRecouvrement}
          title="Envoyer au recouvrement : tout le restant dû en une facture REC, puis l'Excel du cabinet"
        >
          <Scale className="h-3 w-3" />
          Recouvrement
        </Button>
      )}
      {!rec && !fac && !recouvrable && <span className="text-xs text-muted-foreground">—</span>}
    </div>
  );
}

const STATUT: Record<string, { label: string; className: string }> = {
  paid: { label: "Payée", className: "bg-emerald-500/15 text-emerald-300 border-emerald-500/30" },
  late: { label: "En retard", className: "bg-red-500/15 text-red-300 border-red-500/30" },
  lost: { label: "Perdue", className: "bg-zinc-700/50 text-zinc-400 border-zinc-600/30" },
  cancelled: { label: "Annulée", className: "bg-zinc-700/50 text-zinc-400 border-zinc-600/30" },
  pending: { label: "À venir", className: "bg-amber-500/15 text-amber-300 border-amber-500/30" },
};

/** Section « Factures » d'une vente : chaque échéance avec ses factures, et un ZIP de tout. */
export function FacturesVenteSection({
  saleId,
  contactName,
  echeances,
}: {
  saleId: string;
  contactName: string;
  echeances: EcheanceFacturable[];
}) {
  const { data, isLoading } = useFacturesDeVente(saleId);
  const [envoi, setEnvoi] = useState(false);
  const [zip, setZip] = useState(false);
  const recs = [...(data?.recParEcheance.values() ?? [])];
  const facs = [...(data?.facParEcheance.values() ?? [])];
  const nbFactures = recs.length + facs.length;
  const chezCabinet = echeances.some((p) => p.status === "lost" && data?.recParEcheance.has(p.id));
  const triees = [...echeances].sort((a, b) => a.payment_number - b.payment_number || a.due_date.localeCompare(b.due_date));

  async function toutTelecharger() {
    setZip(true);
    try {
      const echecs = await telechargerZipVente(contactName, recs, facs);
      if (echecs.length) toast({ title: "Certaines factures manquent", description: echecs.join(", "), variant: "destructive" });
    } catch (e) {
      toast({ title: "ZIP impossible", description: message(e), variant: "destructive" });
    } finally {
      setZip(false);
    }
  }

  return (
    <div className="space-y-3" data-testid="section-factures">
      <div className="flex items-center justify-between flex-wrap gap-2">
        <h4 className="text-sm font-semibold text-foreground">Factures</h4>
        <Button variant="outline" size="sm" className="gap-1.5" onClick={toutTelecharger} disabled={zip || nbFactures === 0}>
          {zip ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Archive className="h-3.5 w-3.5" />}
          Toutes les factures (ZIP)
        </Button>
      </div>
      {isLoading ? (
        <div className="flex justify-center py-4">
          <Loader2 className="h-5 w-5 animate-spin text-muted-foreground" />
        </div>
      ) : (
        <div className="divide-y divide-border/60 rounded-md border border-border">
          {triees.map((p) => {
            const st = STATUT[p.status] ?? { label: p.status, className: "bg-muted text-muted-foreground" };
            return (
              <div key={p.id} className="flex items-center gap-3 px-3 py-2" data-testid="facture-echeance">
                <span className="w-12 shrink-0 text-xs font-medium">
                  {p.payment_number}/{p.total_payments}
                </span>
                <div className="min-w-0 flex-1">
                  <div className="text-xs">
                    {p.amount.toLocaleString("fr-FR")} € · {formatDateOnly(p.due_date)}
                  </div>
                  <Badge variant="outline" className={`mt-0.5 text-[10px] ${st.className}`}>
                    {st.label}
                  </Badge>
                </div>
                <CelluleFacture
                  p={p}
                  rec={data?.recParEcheance.get(p.id)}
                  fac={data?.facParEcheance.get(p.id)}
                  onAskRecouvrement={() => setEnvoi(true)}
                  dossierChezCabinet={chezCabinet}
                />
              </div>
            );
          })}
        </div>
      )}
      <p className="text-[11px] text-muted-foreground">
        FAC : facture d'une échéance payée. REC : facture transmise au cabinet de recouvrement, jamais envoyée au client.
      </p>
      <EnvoyerRecouvrementDialog saleId={saleId} contactName={contactName} open={envoi} onClose={() => setEnvoi(false)} />
    </div>
  );
}
