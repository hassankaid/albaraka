// La fiche d'un appel côté élève : le retour de son coach, l'enregistrement, la transcription
// et son auto-analyse. L'élève ne voit que le message que son coach lui a envoyé : la note et le
// temps de parole y sont depuis le 24/12/2026. Cahier de Sidali du 07/11/2026, section 2.
import { useEffect, useState } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import { useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { ArrowLeft, Clock, Loader2, Star, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { marquerRetourLu, repondreBibliotheque, supprimerMonAppel, useEcouteMonAppel, useMesAppels, useMonAppel } from "@/hooks/useMesAppels";
import { PanneauEcoute, useLecteur } from "@/components/appels/PanneauEcoute";
import { RetourEleve } from "@/components/appels/RetourEleve";
import { avecVoix, duree, nomType, prenom } from "@/lib/appels/retour";
import { nomNature, nomResultat } from "@/lib/appels/eleve";
import { useAuth } from "@/hooks/useAuth";

const jour = (iso: string) => new Date(iso).toLocaleDateString("fr-FR", { day: "numeric", month: "long", year: "numeric" });

export default function MonAppel() {
  const { id } = useParams();
  const navigate = useNavigate();
  const qc = useQueryClient();
  const { profile } = useAuth();
  const { data: a, isLoading, error } = useMonAppel(id);
  const { data: mes } = useMesAppels();
  const { data: audio } = useEcouteMonAppel(a);
  const lecteur = useLecteur();
  const [suppression, setSuppression] = useState(false);
  const [reponse, setReponse] = useState(false);

  async function repondre(accord: boolean) {
    setReponse(true);
    try {
      await repondreBibliotheque(id!, accord);
      await qc.invalidateQueries({ queryKey: ["mon-appel", id] });
      qc.invalidateQueries({ queryKey: ["appels-bibliotheque"] });
      toast.success(accord ? "Merci : ton appel est maintenant dans la bibliothèque." : "C'est noté : ton appel ne sera pas partagé.");
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Ta réponse n'a pas pu être enregistrée.");
    } finally {
      setReponse(false);
    }
  }

  // le retour est lu dès que l'élève ouvre la fiche
  useEffect(() => {
    if (a?.etat === "retour_recu" && !a.lu_le) {
      marquerRetourLu(a.id).then(() => qc.invalidateQueries({ queryKey: ["mes-appels"] }));
    }
  }, [a?.id, a?.etat, a?.lu_le, qc]);

  if (isLoading) return <Loader2 className="mx-auto my-24 h-6 w-6 animate-spin text-muted-foreground" />;
  if (error || !a) return <p className="py-16 text-center text-sm text-muted-foreground">Cet appel est introuvable.</p>;

  const tours = avecVoix(a.transcription?.tours ?? [], a.voix_inversees);
  const delai = mes?.reglages.delai_relance_h ?? 24;

  async function supprimer() {
    setSuppression(true);
    try {
      await supprimerMonAppel(a!.id);
      qc.invalidateQueries({ queryKey: ["mes-appels"] });
      toast.success("Appel supprimé");
      navigate("/training/role-play/appels");
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "La suppression a échoué.");
      setSuppression(false);
    }
  }

  return (
    <div className="mx-auto max-w-6xl space-y-5" data-testid="mon-appel">
      <Button asChild variant="ghost" size="sm" className="gap-1.5 text-muted-foreground">
        <Link to="/training/role-play/appels">
          <ArrowLeft className="h-4 w-4" /> Mes appels
        </Link>
      </Button>

      <div>
        <h1 className="text-2xl font-bold">
          {nomNature(a.nature)} · {nomType(a.type_appel)}
        </h1>
        <p className="text-sm text-muted-foreground">
          {jour(a.soumis_le ?? a.cree_le)}
          {a.duree_s ? ` · ${duree(a.duree_s)}` : ""}
          {a.lead ? ` · ${a.lead}` : a.hors_crm ? " · prospect hors CRM" : ""}
          {a.resultat ? ` · ${nomResultat(a.resultat)}` : ""}
        </p>
      </div>

      <div className="grid gap-6 lg:grid-cols-[1fr_380px]">
        <div className="min-w-0 space-y-5">
          {/* bibliothèque des meilleurs appels : rien n'est partagé sans l'accord de l'élève */}
          {a.biblio === "propose" && (
            <section className="space-y-3 rounded-xl border border-amber-500/50 bg-amber-500/10 p-5" data-testid="demande-bibliotheque">
              <p className="flex items-center gap-2 font-semibold">
                <Star className="h-5 w-5 text-amber-500" /> {a.coach || "Ton coach"} propose ton appel comme exemple
              </p>
              <p className="text-sm text-foreground/85">
                Ton coach aimerait le partager dans la bibliothèque des meilleurs appels : les autres élèves pourraient l'écouter, lire sa transcription et le retour que tu as
                reçu. Sans ton accord, rien n'est partagé. Tu pourras changer d'avis plus tard.
              </p>
              <div className="flex flex-wrap gap-2">
                <Button onClick={() => repondre(true)} disabled={reponse} data-testid="accepter-bibliotheque">
                  {reponse && <Loader2 className="mr-2 h-4 w-4 animate-spin" />} J'accepte de le partager
                </Button>
                <Button variant="outline" onClick={() => repondre(false)} disabled={reponse} data-testid="refuser-bibliotheque">
                  Je préfère ne pas le partager
                </Button>
              </div>
            </section>
          )}
          {a.biblio === "accepte" && (
            <section className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-border bg-card p-4 text-sm" data-testid="dans-la-bibliotheque">
              <p className="flex items-center gap-2">
                <Star className="h-4 w-4 text-amber-500" /> Cet appel est dans la bibliothèque des meilleurs appels.
              </p>
              <Button variant="ghost" size="sm" className="text-muted-foreground" onClick={() => repondre(false)} disabled={reponse}>
                Le retirer de la bibliothèque
              </Button>
            </section>
          )}

          {/* le retour du coach, ou l'attente */}
          {a.etat === "retour_recu" && a.message ? (
            <section className="rounded-xl border border-emerald-500/40 bg-emerald-500/5 p-5" data-testid="retour-du-coach">
              <p className="text-xs font-semibold uppercase tracking-wide text-emerald-700 dark:text-emerald-300">
                Le retour de {a.coach || "ton coach"}
                {a.envoye_le ? ` · ${jour(a.envoye_le)}` : ""}
              </p>
              <RetourEleve message={a.message} />
            </section>
          ) : a.etat === "a_refaire" ? (
            <section className="space-y-3 rounded-xl border border-red-500/40 bg-red-500/5 p-5" data-testid="appel-a-refaire">
              <p className="text-xs font-semibold uppercase tracking-wide text-red-700 dark:text-red-300">Ton coach te demande de refaire cet appel</p>
              <p className="whitespace-pre-wrap text-sm">{a.motif_refus}</p>
              <div className="flex flex-wrap gap-2">
                <Button asChild>
                  <Link to="/training/role-play/nouvel-appel">Envoyer un nouvel appel</Link>
                </Button>
                <Button variant="outline" className="gap-2" onClick={supprimer} disabled={suppression}>
                  {suppression ? <Loader2 className="h-4 w-4 animate-spin" /> : <Trash2 className="h-4 w-4" />} Supprimer celui-ci
                </Button>
              </div>
            </section>
          ) : (
            <section className="flex items-start gap-3 rounded-xl border border-amber-500/40 bg-amber-500/5 p-5" data-testid="chez-le-coach">
              <Clock className="mt-0.5 h-5 w-5 shrink-0 text-amber-600" />
              <div>
                <p className="font-semibold">Ton appel est chez ton coach</p>
                <p className="text-sm text-muted-foreground">
                  Il te répond en moins de {delai} heures. Tu recevras une notification dès que son retour sera prêt.
                </p>
              </div>
            </section>
          )}

          {a.trop_court && (
            <p className="rounded-lg border border-border px-3 py-2 text-sm text-muted-foreground">
              Ce roleplay dure moins de {Math.round(a.duree_min_s / 60)} minutes : il est conservé, mais il ne compte pas dans tes roleplays effectués.
            </p>
          )}

          {(a.auto_bien || a.auto_bloque) && (
            <section className="space-y-3 rounded-xl border border-border bg-card p-5" data-testid="mon-auto-analyse">
              <h2 className="text-sm font-semibold">Ton auto-critique</h2>
              <div>
                <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">Ce que tu as bien fait</p>
                <p className="mt-1 whitespace-pre-wrap text-sm">{a.auto_bien}</p>
              </div>
              <div>
                <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">{/^1\. /.test(a.auto_bloque ?? "") ? "Ce que tu veux améliorer" : "Où tu as bloqué"}</p>
                <p className="mt-1 whitespace-pre-wrap text-sm">{a.auto_bloque}</p>
              </div>
            </section>
          )}
        </div>

        <aside className="lg:sticky lg:top-20 lg:h-[calc(100vh-6.5rem)] lg:self-start">
          <div className="h-[50vh] lg:h-full">
            {tours.length > 0 || audio ? (
              <PanneauEcoute
                lecteur={lecteur}
                src={audio}
                tours={tours}
                duree={a.duree_s ?? 0}
                prenomEleve={prenom(profile?.full_name) || "Toi"}
                audioEfface={!!a.audio_supprime_le}
              />
            ) : (
              <p className="rounded-xl border border-dashed border-border p-5 text-sm text-muted-foreground">
                La transcription de ton appel est en cours de préparation. Elle apparaîtra ici dans quelques minutes.
              </p>
            )}
          </div>
        </aside>
      </div>
    </div>
  );
}
