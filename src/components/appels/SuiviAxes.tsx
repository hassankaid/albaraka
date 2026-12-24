// Suivi des axes d'un appel à l'autre (cahier de Sidali du 07/11/2026, section 4) : les
// priorités données à l'élève dans son dernier retour, et ce que l'IA en observe dans cet
// appel. Pour le coach seulement : l'élève ne lit que le message qu'on lui envoie.
import { cn } from "@/lib/utils";
import { CitationEcoute } from "@/components/appels/PanneauEcoute";
import { LIBELLE_SUIVI, type SuiviAxe } from "@/lib/appels/retour";

const TON: Record<SuiviAxe["statut"], string> = {
  corrige: "bg-emerald-500/15 text-emerald-700 dark:text-emerald-300",
  en_progres: "bg-sky-500/15 text-sky-700 dark:text-sky-300",
  non_corrige: "bg-red-500/15 text-red-700 dark:text-red-300",
  non_observable: "bg-muted text-muted-foreground",
};

export function SuiviAxes({ axes, onEcouter, className }: { axes: SuiviAxe[] | undefined; onEcouter?: (t: number) => void; className?: string }) {
  if (!axes?.length) return null;
  const reviennent = axes.filter((a) => a.statut === "non_corrige").length;
  return (
    <section className={cn("space-y-3 rounded-xl border border-border bg-card p-5", className)} data-testid="suivi-axes">
      <div>
        <h2 className="text-sm font-semibold">Les priorités de son dernier retour</h2>
        <p className="text-xs text-muted-foreground">
          {reviennent
            ? `${reviennent} défaut${reviennent > 1 ? "s reviennent" : " revient"} dans cet appel. L'élève ne voit pas cette liste, seulement « L'erreur qui revient » de son retour.`
            : "Pour toi seulement : l'élève ne voit pas ce suivi."}
        </p>
      </div>
      <ul className="space-y-2.5">
        {axes.map((a, i) => (
          <li key={i} className="rounded-lg border border-border p-3">
            <div className="flex flex-wrap items-start justify-between gap-2">
              <p className="min-w-0 flex-1 text-sm font-semibold">{a.axe}</p>
              <span className={cn("shrink-0 rounded-full px-2.5 py-0.5 text-xs font-semibold", TON[a.statut])}>{LIBELLE_SUIVI[a.statut]}</span>
            </div>
            {a.constat && <p className="mt-1 text-sm text-foreground/85">{a.constat}</p>}
            {onEcouter && <CitationEcoute texte={a.citation} horodatage={a.horodatage} onEcouter={onEcouter} />}
          </li>
        ))}
      </ul>
    </section>
  );
}
