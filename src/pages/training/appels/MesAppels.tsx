// « Mes appels » : l'élève retrouve tous les appels qu'il a envoyés à son coach (roleplays et
// vrais appels), leur état, et le retour reçu. Cahier de Sidali du 07/11/2026, sections 2 et 4.
import { useState } from "react";
import { Link } from "react-router-dom";
import { useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { ArrowLeft, Clock, Loader2, MessageSquareText, Mic, Plus, Star, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Progress } from "@/components/ui/progress";
import { Switch } from "@/components/ui/switch";
import { EncadreEntrainement } from "@/components/appels/EncadreEntrainement";
import { cn } from "@/lib/utils";
import { useAuth } from "@/hooks/useAuth";
import { supprimerMonAppel, useMesAppels } from "@/hooks/useMesAppels";
import { duree, nomType } from "@/lib/appels/retour";
import { compteurRoleplays, envoisRestants, jourRemiseAZero, LIBELLE_ETAT, modeEssai, nomNature, reglerModeEssai, type AppelEleve } from "@/lib/appels/eleve";

const jour = (iso: string) => new Date(iso).toLocaleDateString("fr-FR", { day: "numeric", month: "long" });

function Etat({ a }: { a: AppelEleve }) {
  const nouveau = a.etat === "retour_recu" && !a.lu_le;
  const couleur = {
    brouillon: "bg-muted text-muted-foreground",
    chez_le_coach: "bg-amber-500/15 text-amber-700 dark:text-amber-300",
    retour_recu: "bg-emerald-500/15 text-emerald-700 dark:text-emerald-300",
    a_refaire: "bg-red-500/15 text-red-700 dark:text-red-300",
  }[a.etat];
  return (
    <span className={cn("inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 text-xs font-semibold", couleur)}>
      {nouveau && <span className="h-1.5 w-1.5 rounded-full bg-emerald-500" />}
      {nouveau ? "Nouveau retour" : LIBELLE_ETAT[a.etat]}
    </span>
  );
}

export default function MesAppels() {
  const { profile } = useAuth();
  const qc = useQueryClient();
  const { data, isLoading, error } = useMesAppels();
  const [suppression, setSuppression] = useState<string | null>(null);
  const [essai, setEssai] = useState(modeEssai());

  if (isLoading) return <Loader2 className="mx-auto my-24 h-6 w-6 animate-spin text-muted-foreground" />;
  if (error || !data) return <p className="py-16 text-center text-sm text-muted-foreground">Tes appels n'ont pas pu être chargés. Recharge la page.</p>;

  const { appels, reglages } = data;
  const compteur = compteurRoleplays(appels);
  const restants = envoisRestants(data);
  // quota atteint : on le dit toujours ; seul le mode essai laisse quand même envoyer
  const plein = restants === 0;
  const bloque = plein && !essai;
  const minSetting = Math.round(reglages.duree_min_setting_s / 60);
  const minClosing = Math.round(reglages.duree_min_closing_s / 60);

  async function supprimer(id: string) {
    setSuppression(id);
    try {
      await supprimerMonAppel(id);
      qc.invalidateQueries({ queryKey: ["mes-appels"] });
      toast.success("Appel supprimé");
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "La suppression a échoué.");
    } finally {
      setSuppression(null);
    }
  }

  return (
    <div className="mx-auto max-w-4xl space-y-6" data-testid="mes-appels">
      <Button asChild variant="ghost" size="sm" className="gap-1.5 text-muted-foreground">
        <Link to="/training/role-play">
          <ArrowLeft className="h-4 w-4" /> Rôle-Play
        </Link>
      </Button>

      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold">Mes appels</h1>
          <p className="text-sm text-muted-foreground">
            Envoie tes roleplays et tes vrais appels à ton coach : il te répond en moins de {reglages.delai_relance_h} heures.
          </p>
        </div>
        <div className="text-right">
          <Button asChild={!bloque} size="lg" className="gap-2" disabled={bloque || !data.acces} data-testid="envoyer-un-appel">
            {bloque || !data.acces ? (
              <span>
                <Plus className="h-4 w-4" /> Envoyer un appel
              </span>
            ) : (
              <Link to="/training/role-play/nouvel-appel">
                <Plus className="h-4 w-4" /> Envoyer un appel
              </Link>
            )}
          </Button>
          {restants != null && (
            <p className="mt-1.5 text-xs text-muted-foreground" data-testid="quota">
              {plein
                ? `Tu as envoyé tes ${reglages.quota_semaine} appels de la semaine. Prochain envoi possible : ${jourRemiseAZero(data.remise_a_zero)}.`
                : `Encore ${restants} appel${restants > 1 ? "s" : ""} cette semaine (${reglages.quota_semaine} par semaine).`}
            </p>
          )}
        </div>
      </div>

      <EncadreEntrainement quota={reglages.quota_semaine} />

      {!data.acces && (
        <p className="rounded-xl border border-border bg-card p-4 text-sm text-muted-foreground">
          L'envoi d'appels est réservé aux élèves du Parcours Setter/Closer.
        </p>
      )}

      <div className="grid gap-3 sm:grid-cols-2" data-testid="compteur">
        <div className="rounded-xl border border-border bg-card p-4">
          <div className="flex items-baseline justify-between gap-2">
            <p className="text-sm font-semibold">Roleplays effectués</p>
            <p className="text-sm tabular-nums">
              <span className="text-xl font-extrabold">{Math.min(compteur.faits, reglages.objectif_roleplays)}</span>
              <span className="text-muted-foreground"> / {reglages.objectif_roleplays}</span>
            </p>
          </div>
          <Progress value={Math.min(100, (compteur.faits / reglages.objectif_roleplays) * 100)} className="mt-2 h-2" />
          <p className="mt-2 text-xs text-muted-foreground">
            Un roleplay compte à partir de {minSetting} minutes en setting et de {minClosing} minutes en closing.
          </p>
        </div>
        <div className="rounded-xl border border-border bg-card p-4">
          <div className="flex items-baseline justify-between gap-2">
            <p className="text-sm font-semibold">Premier appel avec un vrai prospect</p>
            <p className={cn("text-sm font-semibold", compteur.vrais ? "text-emerald-600 dark:text-emerald-400" : "text-muted-foreground")}>
              {compteur.vrais ? "Fait" : "À faire"}
            </p>
          </div>
          <p className="mt-2 text-xs text-muted-foreground">
            {compteur.vrais
              ? `${compteur.vrais} vrai${compteur.vrais > 1 ? "s" : ""} appel${compteur.vrais > 1 ? "s" : ""} envoyé${compteur.vrais > 1 ? "s" : ""} à ton coach.`
              : "Envoie ton premier vrai appel dès que tu te sens prêt."}
          </p>
        </div>
      </div>

      {appels.length === 0 ? (
        <div className="rounded-xl border border-dashed border-border px-6 py-14 text-center">
          <Mic className="mx-auto h-8 w-8 text-muted-foreground" />
          <p className="mt-3 font-semibold">Aucun appel pour l'instant</p>
          <p className="mx-auto mt-1 max-w-md text-sm text-muted-foreground">
            Fais un roleplay avec un autre membre ou un vrai appel, puis envoie-le : ton coach l'écoute et t'explique quoi travailler.
          </p>
        </div>
      ) : (
        <ul className="divide-y divide-border overflow-hidden rounded-xl border border-border bg-card" data-testid="liste-mes-appels">
          {appels.map((a) => (
            <li key={a.id} className="flex flex-wrap items-center gap-x-4 gap-y-2 px-4 py-3">
              <div className="min-w-0 flex-1">
                <p className="font-semibold">
                  {nomNature(a.nature)} · {nomType(a.type_appel)}
                  {a.essai && <span className="ml-2 rounded bg-muted px-1.5 py-0.5 text-[10px] font-semibold uppercase text-muted-foreground">Essai</span>}
                  {a.biblio === "propose" && <span className="ml-2 rounded bg-amber-500/15 px-1.5 py-0.5 text-[10px] font-semibold uppercase text-amber-700 dark:text-amber-300">Ton accord est demandé</span>}
                  {a.biblio === "accepte" && <Star className="ml-2 inline h-3.5 w-3.5 text-amber-500" aria-label="Dans la bibliothèque" />}
                </p>
                <p className="text-xs text-muted-foreground">
                  {jour(a.soumis_le ?? a.cree_le)}
                  {a.duree_s ? ` · ${duree(a.duree_s)}` : ""}
                  {a.lead ? ` · ${a.lead}` : a.hors_crm ? " · prospect hors CRM" : ""}
                  {a.trop_court && (
                    <span className="ml-1 inline-flex items-center gap-1 text-amber-700 dark:text-amber-300">
                      <Clock className="h-3 w-3" /> trop court : conservé, mais ne compte pas
                    </span>
                  )}
                </p>
              </div>
              {a.note != null && (
                <span className="text-sm font-bold tabular-nums" data-testid="note-appel">
                  {a.note}
                  <span className="text-xs font-normal text-muted-foreground"> /100</span>
                </span>
              )}
              <Etat a={a} />
              {a.etat === "brouillon" ? (
                <div className="flex gap-2">
                  <Button asChild size="sm">
                    <Link to={`/training/role-play/nouvel-appel?brouillon=${a.id}`}>Terminer l'envoi</Link>
                  </Button>
                  <Button size="sm" variant="ghost" className="text-muted-foreground" disabled={suppression === a.id} onClick={() => supprimer(a.id)} aria-label="Supprimer le brouillon">
                    {suppression === a.id ? <Loader2 className="h-4 w-4 animate-spin" /> : <Trash2 className="h-4 w-4" />}
                  </Button>
                </div>
              ) : (
                <Button asChild size="sm" variant={a.etat === "retour_recu" && !a.lu_le ? "default" : "outline"} className="gap-1.5">
                  <Link to={`/training/role-play/appels/${a.id}`}>
                    {a.etat === "retour_recu" && <MessageSquareText className="h-4 w-4" />}
                    {a.etat === "retour_recu" ? "Voir le retour" : "Ouvrir"}
                  </Link>
                </Button>
              )}
            </li>
          ))}
        </ul>
      )}

      <Link
        to="/training/role-play/bibliotheque"
        className="flex items-center justify-between gap-3 rounded-xl border border-border bg-card px-4 py-3 text-sm transition-colors hover:border-primary/50"
        data-testid="lien-bibliotheque"
      >
        <span className="flex items-center gap-2">
          <Star className="h-4 w-4 text-amber-500" />
          <span>
            <span className="font-semibold">Les meilleurs appels</span>
            <span className="text-muted-foreground"> · écoute des appels exemplaires d'autres élèves, avec le retour de leur coach.</span>
          </span>
        </span>
        <span className="text-muted-foreground">→</span>
      </Link>

      {profile?.role === "ceo" && (
        <label className="flex items-center gap-3 rounded-xl border border-dashed border-border px-4 py-3 text-sm" data-testid="mode-essai">
          <Switch
            checked={essai}
            onCheckedChange={(v) => {
              reglerModeEssai(v);
              setEssai(v);
            }}
          />
          <span>
            <span className="font-semibold">Mode essai</span>
            <span className="text-muted-foreground"> · les appels que tu envoies ne sont visibles que par toi et ne préviennent aucun coach.</span>
          </span>
        </label>
      )}
    </div>
  );
}
