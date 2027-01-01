// Onglet « Dossiers » de la fenêtre Recouvrement (11/12/2026).
//
// Une ligne par vente perdue ou transmise au cabinet :
//   - À envoyer : vente perdue sans facture REC → « Envoyer au recouvrement »
//     (à l'unité ou en sélection : une REC du restant dû par client, un seul Excel) ;
//   - Chez le cabinet : restant dû réel (décision B : les anciens dossiers gardent
//     leur REC, on suit seulement ce qui reste) → « Récupération » ;
//   - Soldés : tout a été récupéré.
import { useMemo, useState } from "react";
import { Loader2, Scale, CheckCircle2, Send } from "lucide-react";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription,
  AlertDialogFooter, AlertDialogHeader, AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { toast } from "@/hooks/use-toast";
import { formatDateOnly } from "@/lib/formatDate";
import { cn } from "@/lib/utils";
import EnvoyerRecouvrementDialog from "@/components/payments/EnvoyerRecouvrementDialog";
import RecuperationCabinetDialog from "@/components/payments/RecuperationCabinetDialog";
import {
  useDossiersRecouvrement,
  useEnvoyerAuRecouvrement,
  type DossierRecouvrement,
  type StatutDossier,
} from "@/hooks/useRecouvrement";

const eur = (n: number) => n.toLocaleString("fr-FR", { minimumFractionDigits: 2, maximumFractionDigits: 2 }) + " €";

const VUES: { valeur: StatutDossier; label: string }[] = [
  { valeur: "a_envoyer", label: "À envoyer" },
  { valeur: "chez_cabinet", label: "Chez le cabinet" },
  { valeur: "solde", label: "Soldés" },
];

export default function DossiersRecouvrement({ open }: { open: boolean }) {
  const { data: dossiers = [], isLoading } = useDossiersRecouvrement(open);
  const envoyer = useEnvoyerAuRecouvrement();
  const [vue, setVue] = useState<StatutDossier>("a_envoyer");
  const [choix, setChoix] = useState<Set<string>>(new Set());
  const [envoiUn, setEnvoiUn] = useState<DossierRecouvrement | null>(null);
  const [recup, setRecup] = useState<DossierRecouvrement | null>(null);
  const [confirmLot, setConfirmLot] = useState(false);

  const lignes = useMemo(() => dossiers.filter((d) => d.statut === vue), [dossiers, vue]);
  const selection = useMemo(() => lignes.filter((d) => choix.has(d.sale_id)), [lignes, choix]);
  const compte = (s: StatutDossier) => dossiers.filter((d) => d.statut === s).length;
  const restantVue = lignes.reduce((s, d) => s + d.restant_du, 0);

  const basculer = (id: string) =>
    setChoix((c) => {
      const n = new Set(c);
      if (n.has(id)) n.delete(id);
      else n.add(id);
      return n;
    });

  async function envoyerLot() {
    try {
      const r = await envoyer.mutateAsync(selection);
      setChoix(new Set());
      toast({
        title: `${r.factures.length} dossier(s) envoyé(s) au recouvrement`,
        description: r.factures.length
          ? `Factures ${r.factures.map((f) => f.numero).join(", ")}. Le fichier Excel du cabinet est téléchargé.`
          : undefined,
      });
      if (r.echecs.length) {
        toast({
          title: `${r.echecs.length} dossier(s) non envoyé(s)`,
          description: r.echecs.map((e) => `${e.client} : ${e.erreur}`).join(" · "),
          variant: "destructive",
        });
      }
    } catch (e) {
      toast({ title: "Envoi impossible", description: (e as Error).message, variant: "destructive" });
    } finally {
      setConfirmLot(false);
    }
  }

  if (isLoading) {
    return <div className="flex justify-center py-12"><Loader2 className="h-6 w-6 animate-spin text-muted-foreground" /></div>;
  }

  return (
    <div className="flex min-h-0 flex-1 flex-col gap-3" data-testid="dossiers-recouvrement">
      <div className="flex flex-wrap items-center gap-2">
        {VUES.map((v) => (
          <Button key={v.valeur} size="sm" variant={vue === v.valeur ? "default" : "outline"} className="h-7 text-xs"
            onClick={() => { setVue(v.valeur); setChoix(new Set()); }}>
            {v.label} ({compte(v.valeur)})
          </Button>
        ))}
        <span className="ml-auto text-xs text-muted-foreground">
          Restant dû : <strong className="text-foreground">{eur(restantVue)}</strong>
        </span>
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto">
        {lignes.length === 0 ? (
          <p className="py-12 text-center text-sm text-muted-foreground">Aucun dossier ici.</p>
        ) : (
          <Table>
            <TableHeader>
              <TableRow>
                {vue === "a_envoyer" && <TableHead className="w-8" />}
                <TableHead>Client</TableHead>
                <TableHead>Produit</TableHead>
                <TableHead>{vue === "a_envoyer" ? "Impayé depuis" : "Facture REC"}</TableHead>
                <TableHead className="text-right">Restant dû</TableHead>
                {vue !== "a_envoyer" && <TableHead className="text-right">Récupéré</TableHead>}
                <TableHead className="w-36" />
              </TableRow>
            </TableHeader>
            <TableBody>
              {lignes.map((d) => (
                <TableRow key={d.sale_id} data-testid="ligne-dossier">
                  {vue === "a_envoyer" && (
                    <TableCell>
                      <Checkbox checked={choix.has(d.sale_id)} onCheckedChange={() => basculer(d.sale_id)} aria-label={`Sélectionner ${d.client_nom}`} />
                    </TableCell>
                  )}
                  <TableCell className="text-xs font-medium">{d.client_nom}</TableCell>
                  <TableCell className="text-xs text-muted-foreground">{d.produit ?? "—"}</TableCell>
                  <TableCell className="text-xs">
                    {vue === "a_envoyer" ? (
                      <>
                        {d.premiere_impayee ? formatDateOnly(d.premiere_impayee) : "—"}
                        <span className="text-muted-foreground"> · {d.nb_echeances_dues} échéance(s)</span>
                      </>
                    ) : (
                      <span className="inline-flex flex-col">
                        <span className="font-mono text-amber-300">{d.rec_numero}</span>
                        <span className="text-muted-foreground">
                          {d.transmise_le ? `transmise le ${formatDateOnly(d.transmise_le)}` : "pas encore transmise"}
                          {d.pays ? ` · ${d.pays}` : ""}
                        </span>
                      </span>
                    )}
                  </TableCell>
                  <TableCell className={cn("text-right text-xs font-semibold", d.restant_du > 0 ? "text-red-300" : "text-emerald-300")}>
                    {eur(d.restant_du)}
                  </TableCell>
                  {vue !== "a_envoyer" && (
                    <TableCell className="text-right text-xs">
                      {d.recupere_brut > 0 ? (
                        <span className="inline-flex flex-col">
                          <span>{eur(d.recupere_brut)}</span>
                          <span className="text-muted-foreground">encaissé {eur(d.recupere_net)}</span>
                        </span>
                      ) : "—"}
                    </TableCell>
                  )}
                  <TableCell className="text-right">
                    {d.statut === "a_envoyer" && (
                      <Button size="sm" variant="outline" className="h-7 gap-1 text-xs border-amber-500/40 text-amber-300"
                        onClick={() => setEnvoiUn(d)} data-testid="envoyer-dossier">
                        <Scale className="h-3.5 w-3.5" /> Envoyer
                      </Button>
                    )}
                    {d.statut === "chez_cabinet" && (
                      <Button size="sm" variant="outline" className="h-7 gap-1 text-xs border-emerald-500/40 text-emerald-300"
                        onClick={() => setRecup(d)} data-testid="recuperation-dossier">
                        <CheckCircle2 className="h-3.5 w-3.5" /> Récupération
                      </Button>
                    )}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        )}
      </div>

      {vue === "a_envoyer" && lignes.length > 0 && (
        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border pt-3">
          <span className="text-xs text-muted-foreground">
            Chaque dossier : tout le restant dû regroupé, une facture REC du total, puis un seul Excel du cabinet.
          </span>
          <Button size="sm" className="gap-1.5" disabled={!selection.length || envoyer.isPending} onClick={() => setConfirmLot(true)}>
            {envoyer.isPending ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Send className="h-3.5 w-3.5" />}
            Envoyer la sélection ({selection.length})
          </Button>
        </div>
      )}

      <AlertDialog open={confirmLot} onOpenChange={(v) => !v && !envoyer.isPending && setConfirmLot(false)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Envoyer {selection.length} dossier(s) au recouvrement ?</AlertDialogTitle>
            <AlertDialogDescription asChild>
              <div className="space-y-2 text-sm">
                <p>
                  Total : <b>{eur(selection.reduce((s, d) => s + d.restant_du, 0))}</b>. Pour chaque client, le restant dû est
                  regroupé en une échéance et une facture REC du total est créée (jamais envoyée au client).
                </p>
                {selection.some((d) => d.abonnement_stripe) && (
                  <p className="text-amber-300">
                    {selection.filter((d) => d.abonnement_stripe).length} abonnement(s) Stripe encore actif(s) : ils seront arrêtés définitivement.
                  </p>
                )}
                <p className="text-muted-foreground">Un seul fichier Excel du cabinet est téléchargé. Ce n'est pas annulable.</p>
              </div>
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={envoyer.isPending}>Annuler</AlertDialogCancel>
            <AlertDialogAction onClick={(e) => { e.preventDefault(); envoyerLot(); }} disabled={envoyer.isPending}>
              {envoyer.isPending && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}Envoyer
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      <EnvoyerRecouvrementDialog saleId={envoiUn?.sale_id ?? null} contactName={envoiUn?.client_nom ?? null}
        open={!!envoiUn} onClose={() => setEnvoiUn(null)} />
      <RecuperationCabinetDialog saleId={recup?.sale_id ?? null} contactName={recup?.client_nom ?? null}
        open={!!recup} onClose={() => setRecup(null)} />
    </div>
  );
}
