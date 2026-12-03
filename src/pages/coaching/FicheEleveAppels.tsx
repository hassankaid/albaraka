// La fiche d'un élève côté coach (cahier de Sidali du 07/11/2026, section 4) : ses
// statistiques (appels par nature, par rôle et par type, durée totale, délai moyen de retour),
// les défauts qui reviennent d'un appel à l'autre, et tous ses appels.
import { Link, Navigate, useParams } from "react-router-dom";
import { ArrowLeft, Loader2, Repeat } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Progress } from "@/components/ui/progress";
import { cn } from "@/lib/utils";
import { useAuth } from "@/hooks/useAuth";
import { useFicheEleve } from "@/hooks/useAppels";
import { duree, LIBELLE_SUIVI, nomType } from "@/lib/appels/retour";
import { dureeHumaine, nomNature, statutFile } from "@/lib/appels/eleve";

const jour = (iso: string) => new Date(iso).toLocaleDateString("fr-FR", { day: "numeric", month: "short", year: "numeric" });

function Chiffre({ valeur, nom, aide }: { valeur: string | number; nom: string; aide?: string }) {
  return (
    <div className="rounded-xl border border-border bg-card p-4">
      <p className="text-2xl font-extrabold tabular-nums">{valeur}</p>
      <p className="text-sm font-semibold">{nom}</p>
      {aide && <p className="text-xs text-muted-foreground">{aide}</p>}
    </div>
  );
}

export default function FicheEleveAppels() {
  const { eleveId } = useParams();
  const { profile } = useAuth();
  const { data: f, isLoading, error } = useFicheEleve(eleveId);

  if (profile && !(profile.is_coach || profile.role === "ceo")) return <Navigate to="/dashboard" replace />;
  if (isLoading) return <Loader2 className="mx-auto my-24 h-6 w-6 animate-spin text-muted-foreground" />;
  if (error || !f) return <p className="py-16 text-center text-sm text-muted-foreground">Cette fiche est introuvable.</p>;
  const s = f.stats;

  return (
    <div className="mx-auto max-w-5xl space-y-6" data-testid="fiche-eleve-appels">
      <Button asChild variant="ghost" size="sm" className="gap-1.5 text-muted-foreground">
        <Link to="/coaching/analyse-appels">
          <ArrowLeft className="h-4 w-4" /> Appels des élèves
        </Link>
      </Button>
      <div>
        <h1 className="text-2xl font-bold">{f.eleve?.nom ?? "Élève"}</h1>
        <p className="text-sm text-muted-foreground">{f.eleve?.email}</p>
      </div>

      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4" data-testid="stats-eleve">
        <Chiffre valeur={s.total} nom={`appel${s.total > 1 ? "s" : ""}`} aide={`${s.roleplays} roleplay${s.roleplays > 1 ? "s" : ""} · ${s.vrais} vrai${s.vrais > 1 ? "s" : ""} appel${s.vrais > 1 ? "s" : ""}`} />
        <Chiffre valeur={`${s.setting} / ${s.closing}`} nom="setting / closing" aide={Object.entries(s.par_type).map(([t, n]) => `${nomType(t)} : ${n}`).join(" · ")} />
        <Chiffre valeur={s.duree_totale_s ? dureeHumaine(s.duree_totale_s * 1000) : "—"} nom="de durée totale" />
        <Chiffre valeur={s.delai_moyen_h != null ? dureeHumaine(s.delai_moyen_h * 3600000) : "—"} nom="délai moyen de retour" aide={s.en_attente ? `${s.en_attente} en attente` : "aucun en attente"} />
      </div>

      <div className="grid gap-3 sm:grid-cols-2">
        <div className="rounded-xl border border-border bg-card p-4">
          <div className="flex items-baseline justify-between">
            <p className="text-sm font-semibold">Roleplays effectués</p>
            <p className="text-sm tabular-nums">
              <span className="text-xl font-extrabold">{Math.min(s.roleplays_comptes, f.objectif_roleplays)}</span>
              <span className="text-muted-foreground"> / {f.objectif_roleplays}</span>
            </p>
          </div>
          <Progress value={Math.min(100, (s.roleplays_comptes / f.objectif_roleplays) * 100)} className="mt-2 h-2" />
          <p className="mt-2 text-xs text-muted-foreground">Seuls les roleplays qui atteignent la durée minimum comptent.</p>
        </div>
        <div className="rounded-xl border border-border bg-card p-4">
          <p className="text-sm font-semibold">Premier appel avec un vrai prospect</p>
          <p className={cn("mt-1 text-sm", s.premier_vrai_le ? "text-emerald-600 dark:text-emerald-400" : "text-muted-foreground")}>
            {s.premier_vrai_le ? `Fait le ${jour(s.premier_vrai_le)}` : "Pas encore"}
          </p>
        </div>
      </div>

      {f.recurrents.length > 0 && (
        <section className="rounded-xl border border-red-500/40 bg-red-500/5 p-5" data-testid="defauts-recurrents">
          <h2 className="flex items-center gap-2 text-sm font-semibold">
            <Repeat className="h-4 w-4 text-red-600" /> Défauts qui reviennent d'un appel à l'autre
          </h2>
          <ul className="mt-3 space-y-2">
            {f.recurrents.map((r, i) => (
              <li key={i} className="flex flex-wrap items-start justify-between gap-2 text-sm">
                <span className="min-w-0 flex-1">{r.axe}</span>
                <span className="shrink-0 text-xs text-muted-foreground">
                  {r.fois > 1 ? `revenu ${r.fois} fois` : "revenu 1 fois"} · dernier le {jour(r.dernier)}
                </span>
              </li>
            ))}
          </ul>
        </section>
      )}

      <section className="space-y-2">
        <h2 className="text-sm font-semibold uppercase tracking-wide text-muted-foreground">Ses appels</h2>
        {f.appels.length === 0 ? (
          <p className="rounded-xl border border-dashed border-border px-6 py-10 text-center text-sm text-muted-foreground">Aucun appel pour l'instant.</p>
        ) : (
          <ul className="divide-y divide-border overflow-hidden rounded-xl border border-border bg-card">
            {f.appels.map((a) => {
              const st = statutFile({ statut: a.statut, origine: a.origine, envoye_le: a.envoye_le });
              return (
                <li key={a.id} className="space-y-2 px-4 py-3">
                  <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
                    <div className="min-w-0 flex-1">
                      <p className="font-semibold">
                        {a.nature ? `${nomNature(a.nature)} · ` : ""}
                        {nomType(a.type_appel)}
                      </p>
                      <p className="text-xs text-muted-foreground">
                        {jour(a.date)} · {duree(a.duree_s)} · {st.texte}
                        {a.note != null ? ` · ${Math.round(a.note)}/100` : ""}
                        {a.biblio === "accepte" ? " · dans la bibliothèque" : ""}
                      </p>
                    </div>
                    <Button asChild size="sm" variant="outline">
                      <Link to={`/coaching/analyse-appels/${a.id}`}>Ouvrir</Link>
                    </Button>
                  </div>
                  {a.priorites?.length ? (
                    <ol className="list-decimal space-y-0.5 pl-5 text-xs text-muted-foreground">
                      {a.priorites.map((p, i) => (
                        <li key={i}>{p}</li>
                      ))}
                    </ol>
                  ) : null}
                  {a.suivi_axes?.length ? (
                    <p className="flex flex-wrap gap-1.5 text-[11px]">
                      {a.suivi_axes.map((x, i) => (
                        <span
                          key={i}
                          title={x.axe}
                          className={cn(
                            "rounded-full px-2 py-0.5 font-semibold",
                            x.statut === "corrige" && "bg-emerald-500/15 text-emerald-700 dark:text-emerald-300",
                            x.statut === "en_progres" && "bg-sky-500/15 text-sky-700 dark:text-sky-300",
                            x.statut === "non_corrige" && "bg-red-500/15 text-red-700 dark:text-red-300",
                            x.statut === "non_observable" && "bg-muted text-muted-foreground",
                          )}
                        >
                          Priorité {i + 1} du retour précédent : {LIBELLE_SUIVI[x.statut].toLowerCase()}
                        </span>
                      ))}
                    </p>
                  ) : null}
                </li>
              );
            })}
          </ul>
        )}
      </section>
    </div>
  );
}
