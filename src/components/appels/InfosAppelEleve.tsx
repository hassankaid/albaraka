// Ce que l'élève a renseigné en envoyant son appel, affiché au coach à côté de l'appel :
// son auto-analyse (2 questions obligatoires), le résultat d'un vrai appel et la fiche du lead.
// Cahier de Sidali du 07/11/2026, section 3 (« Lecteur synchronisé »).
import { cn } from "@/lib/utils";
import { useFicheLead, type AppelDetail } from "@/hooks/useAppels";
import { nomNature, nomResultat } from "@/lib/appels/eleve";

export function InfosAppelEleve({ a, className }: { a: AppelDetail; className?: string }) {
  const { data: lead } = useFicheLead(a.id, a.lead_id);
  if (a.origine !== "eleve") return null;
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
        <h2 className="text-sm font-semibold">L'auto-analyse de l'élève</h2>
        <div className="mt-2 grid gap-3 sm:grid-cols-2">
          <div className="rounded-lg bg-emerald-500/5 p-3">
            <p className="text-[11px] font-semibold uppercase tracking-wide text-emerald-700 dark:text-emerald-300">Ce qu'il pense avoir bien fait</p>
            <p className="mt-1 whitespace-pre-wrap text-sm">{a.auto_bien || "—"}</p>
          </div>
          <div className="rounded-lg bg-amber-500/5 p-3">
            <p className="text-[11px] font-semibold uppercase tracking-wide text-amber-700 dark:text-amber-300">Où il dit avoir bloqué</p>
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
