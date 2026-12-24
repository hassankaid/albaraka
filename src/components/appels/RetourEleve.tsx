// Le retour tel que l'élève le lit (demande de Sabrina, 24/12/2026) : sa note, son temps de
// parole et l'erreur qui revient en encadrés, puis le message du coach. Tout vient du message
// envoyé : ce que le coach a corrigé ou effacé avant l'envoi l'est aussi ici.
import { Repeat } from "lucide-react";
import { cn } from "@/lib/utils";
import { decouperMessage, PAROLE_MAX_SETTER } from "@/lib/appels/retour";

export function RetourEleve({ message }: { message: string }) {
  const m = decouperMessage(message);
  const trop = m.parole != null && m.parole > PAROLE_MAX_SETTER;
  return (
    <div className="mt-3 space-y-4">
      {(m.note != null || m.parole != null) && (
        <div className="grid gap-3 sm:grid-cols-2">
          {m.note != null && (
            <div className="rounded-lg border border-border bg-card p-4" data-testid="note-eleve">
              <p className="text-xs font-semibold text-muted-foreground">Ta note</p>
              <p className="mt-1">
                <span className="text-4xl font-extrabold tabular-nums">{m.note}</span>
                <span className="text-muted-foreground"> /100</span>
              </p>
              {m.detailNote && <p className="mt-1 text-xs text-muted-foreground">{m.detailNote}</p>}
            </div>
          )}
          {m.parole != null && (
            <div className="rounded-lg border border-border bg-card p-4" data-testid="parole-eleve">
              <p className="text-xs font-semibold text-muted-foreground">Ton temps de parole</p>
              <p className="mt-1">
                <span className={cn("text-4xl font-extrabold tabular-nums", trop ? "text-amber-600 dark:text-amber-400" : "text-emerald-600 dark:text-emerald-400")}>{m.parole}</span>
                <span className="text-muted-foreground"> %</span>
              </p>
              <div className="relative mt-2 h-2 rounded-full bg-muted" aria-hidden>
                <div className={cn("h-full rounded-full", trop ? "bg-amber-500" : "bg-emerald-500")} style={{ width: `${m.parole}%` }} />
                <span className="absolute -top-1 h-4 w-0.5 bg-foreground" style={{ left: `${PAROLE_MAX_SETTER}%` }} />
              </div>
              <p className="mt-2 text-xs text-muted-foreground">
                {trop ? `Objectif : ${PAROLE_MAX_SETTER} % maximum. Laisse le prospect parler davantage.` : `Objectif tenu : ${PAROLE_MAX_SETTER} % maximum.`}
              </p>
            </div>
          )}
        </div>
      )}
      {m.recurrente && (
        <div className="rounded-lg border border-red-500/40 bg-red-500/5 p-4" data-testid="erreur-qui-revient">
          <p className="flex items-center gap-2 text-xs font-semibold text-red-700 dark:text-red-300">
            <Repeat className="h-4 w-4" /> L'erreur qui revient
          </p>
          <p className="mt-1 font-semibold">{m.recurrente.titre}</p>
          {m.recurrente.texte && <p className="mt-1 whitespace-pre-wrap text-sm">{m.recurrente.texte}</p>}
        </div>
      )}
      <pre className="whitespace-pre-wrap font-sans text-sm leading-relaxed">{m.reste}</pre>
    </div>
  );
}
