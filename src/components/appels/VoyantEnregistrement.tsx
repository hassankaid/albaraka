// Ce qu'on voit pendant un enregistrement : le chrono, le niveau sonore, la sauvegarde
// automatique, l'alerte « on n'entend presque rien » et le bouton « Arrêter l'enregistrement ».
import { CheckCircle2, Loader2, Square, TriangleAlert } from "lucide-react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { chrono } from "@/lib/appels/enregistreur";

export function VoyantEnregistrement({
  ecoule,
  niveau,
  sauveIlYA,
  enRetard,
  muet,
  conseilMuet,
  enArret,
  onArreter,
}: {
  ecoule: number;
  niveau: number;
  sauveIlYA: number | null;
  enRetard: number;
  muet: boolean;
  conseilMuet: string;
  enArret: boolean;
  onArreter: () => void;
}) {
  return (
    <div className="space-y-4 rounded-xl border border-red-500/40 bg-red-500/5 p-5" data-testid="voyant-enregistrement">
      <div className="flex items-center justify-between gap-3">
        <p className="flex items-center gap-2 font-semibold">
          <span className="relative flex h-3 w-3">
            <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-red-500 opacity-60" />
            <span className="relative inline-flex h-3 w-3 rounded-full bg-red-500" />
          </span>
          Enregistrement en cours
        </p>
        <p className="font-mono text-2xl font-bold tabular-nums" data-testid="chrono">
          {chrono(ecoule)}
        </p>
      </div>
      <div className="h-2 overflow-hidden rounded-full bg-muted" aria-hidden>
        <div className={cn("h-full transition-[width] duration-100", niveau > 0.04 ? "bg-emerald-500" : "bg-muted-foreground/40")} style={{ width: `${Math.round(niveau * 100)}%` }} />
      </div>
      <p className="text-xs text-muted-foreground" aria-live="polite" data-testid="sauvegarde">
        {enRetard >= 2 ? (
          <span className="inline-flex items-center gap-1.5 text-amber-700 dark:text-amber-300">
            <TriangleAlert className="h-3.5 w-3.5" /> La connexion est instable : l'enregistrement continue sur cet appareil, garde cette page ouverte.
          </span>
        ) : sauveIlYA != null ? (
          <span className="inline-flex items-center gap-1.5">
            <CheckCircle2 className="h-3.5 w-3.5 text-emerald-500" /> Sauvegardé automatiquement il y a {sauveIlYA} s
          </span>
        ) : (
          "Première sauvegarde dans quelques secondes…"
        )}
      </p>
      {muet && (
        <p className="flex items-start gap-2 rounded-lg border border-amber-500/50 bg-amber-500/10 p-3 text-sm" role="alert" data-testid="micro-muet">
          <TriangleAlert className="mt-0.5 h-4 w-4 shrink-0 text-amber-600" />
          <span>{conseilMuet}</span>
        </p>
      )}
      <Button size="lg" variant="destructive" className="w-full gap-2" onClick={onArreter} disabled={enArret} data-testid="arreter-enregistrement">
        {enArret ? <Loader2 className="h-4 w-4 animate-spin" /> : <Square className="h-4 w-4 fill-current" />} Arrêter l'enregistrement
      </Button>
    </div>
  );
}
