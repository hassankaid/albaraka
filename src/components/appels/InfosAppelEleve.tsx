// Ce que l'élève a renseigné en envoyant son appel, affiché au coach à côté de l'appel :
// son auto-critique (réécoute, 2 points bien faits, 2 points à améliorer), le résultat d'un vrai appel et la fiche du lead.
// Cahier de Sidali du 07/11/2026, section 3 (« Lecteur synchronisé »).
import { Headphones } from "lucide-react";
import { cn } from "@/lib/utils";
import { useFicheLead, type AppelDetail } from "@/hooks/useAppels";
import { nomNature, nomResultat } from "@/lib/appels/eleve";

export function InfosAppelEleve({ a, className }: { a: AppelDetail; className?: string }) {
  const { data: lead } = useFicheLead(a.id, a.lead_id);
  if (a.origine !== "eleve") {
    // appel déposé par le coach : seulement l'auto-critique qu'il a collée, s'il y en a une
    if (!a.auto_critique) return null;
    return (
      <section className={cn("rounded-xl border border-border bg-card p-5", className)} data-testid="infos-appel-eleve">
        <h2 className="text-sm font-semibold">L'auto-critique de l'élève</h2>
        <p className="mt-2 whitespace-pre-wrap text-sm">{a.auto_critique}</p>
      </section>
    );
  }
  return (
    <section className={cn("space-y-4 rounded-xl border border-border bg-card p-5", className)} data-testid="infos-appel-eleve">
      <div className="flex flex-wrap items-center gap-2 text-xs font-semibold">
        <span className={cn("rounded-full px-2.5 py-0.5", a.nature === "vrai" ? "bg-violet-500/15 text-violet-700 dark:text-violet-300" : "bg-muted text-muted-foreground")}>
          {nomNature(a.nature)}
        </span>
        {a.resultat && <span className="rounded-full bg-primary/10 px-2.5 py-0.5 text-primary">Résultat indiqué : {nomResultat(a.resultat)}</span>}
        {a.nature === "vrai" && (
          <span className="rounded-full bg-muted px-2.5 py-0.5 text-muted-foreground">
            {a.prospect_informe ? "Prospect prévenu de l'enregistrement" : "Prospect non prévenu de l'enregistrement"}
          </span>
        )}
      </div>

      <div>
        <div className="flex flex-wrap items-center gap-2">
          <h2 className="text-sm font-semibold">L'auto-critique de l'élève</h2>
          {a.auto_reecoute && (
            <span className="inline-flex items-center gap-1 rounded-full bg-emerald-500/10 px-2.5 py-0.5 text-xs font-semibold text-emerald-700 dark:text-emerald-300">
              <Headphones className="h-3 w-3" /> Appel réécouté en entier
            </span>
          )}
        </div>
        <div className="mt-2 grid gap-3 sm:grid-cols-2">
          <div className="rounded-lg bg-emerald-500/5 p-3">
            <p className="text-[11px] font-semibold uppercase tracking-wide text-emerald-700 dark:text-emerald-300">Ce qu'il pense avoir bien fait</p>
            <p className="mt-1 whitespace-pre-wrap text-sm">{a.auto_bien || "—"}</p>
          </div>
          <div className="rounded-lg bg-amber-500/5 p-3">
            <p className="text-[11px] font-semibold uppercase tracking-wide text-amber-700 dark:text-amber-300">{a.auto_reecoute ? "Ce qu'il pense devoir améliorer" : "Où il dit avoir bloqué"}</p>
            <p className="mt-1 whitespace-pre-wrap text-sm">{a.auto_bloque || "—"}</p>
          </div>
        </div>
      </div>

      {a.nature === "vrai" && (
        <div data-testid="fiche-lead">
          <h2 className="text-sm font-semibold">Le prospect</h2>
          {lead ? (
            <div className="mt-2 rounded-lg border border-border p-3 text-sm">
              <p className="font-semibold">{lead.nom}</p>
              <p className="text-xs text-muted-foreground">
                {[lead.statut, lead.source, lead.cree_le ? `créé le ${new Date(lead.cree_le).toLocaleDateString("fr-FR")}` : null].filter(Boolean).join(" · ")}
              </p>
              {lead.notes && <p className="mt-2 whitespace-pre-wrap text-xs text-muted-foreground">{lead.notes}</p>}
            </div>
          ) : (
            <p className="mt-1 text-sm text-muted-foreground">{a.hors_crm ? "Prospect hors CRM (l'élève n'a pas rattaché de lead)." : "Aucune fiche de lead."}</p>
          )}
        </div>
      )}
    </section>
  );
}
