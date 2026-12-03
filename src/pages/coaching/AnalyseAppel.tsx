// La fiche d'un appel côté coach.
// Appel envoyé par un élève (cahier de Sidali du 07/11/2026, section 3) : la transcription est
// prête à l'arrivée, le coach lit l'auto-analyse, lance l'analyse IA en un clic (jamais
// automatique), la corrige, génère le message, le relit puis l'envoie à l'élève.
// Appel déposé par un coach (outil d'origine) : l'analyse part dès le dépôt, le reste est pareil.
import { useState } from "react";
import { Link, Navigate, useParams } from "react-router-dom";
import { useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { ArrowLeft, ArrowLeftRight, Copy, FileDown, Loader2, PenLine, RefreshCw, RotateCcw, Send, Sparkles, Undo2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { useAuth } from "@/hooks/useAuth";
import { changerTypeAppel, demarrerAppel, refuserAppel, rouvrirAppel, useAppel, useAudioAppel, useReglagesAppels, useTypesAnalysables } from "@/hooks/useAppels";
import { avecVoix, duree, nomType, prenom, recalculer, texteEleve, TYPES_APPEL } from "@/lib/appels/retour";
import { attendUnRetour, echeance, nomNature, REGLAGES_PAR_DEFAUT } from "@/lib/appels/eleve";
import { SuiviAnalyse } from "@/components/appels/SuiviAnalyse";
import { PanneauEcoute, useLecteur } from "@/components/appels/PanneauEcoute";
import { ValidationAppel } from "@/components/appels/ValidationAppel";
import { InfosAppelEleve } from "@/components/appels/InfosAppelEleve";
import { MessageEleve, type BrouillonMessage } from "@/components/appels/MessageEleve";
import { SuiviAxes } from "@/components/appels/SuiviAxes";
import { BibliothequeCoach } from "@/components/appels/BibliothequeCoach";
import { cn } from "@/lib/utils";

const quand = (iso: string) => new Date(iso).toLocaleString("fr-FR", { day: "numeric", month: "long", hour: "2-digit", minute: "2-digit" });

export default function AnalyseAppel() {
  const { id } = useParams();
  const { profile } = useAuth();
  const qc = useQueryClient();
  const { data: a, isLoading, error } = useAppel(id);
  const { data: reglages = REGLAGES_PAR_DEFAUT } = useReglagesAppels();
  const { data: analysables = [] } = useTypesAnalysables();
  const { data: audio } = useAudioAppel(a && !a.audio_supprime_le ? (a.audio_path ?? a.fichier_path) : null);
  const lecteur = useLecteur();
  const [inversion, setInversion] = useState(false);
  const [reanalyse, setReanalyse] = useState(false);
  const [refus, setRefus] = useState(false);
  const [motif, setMotif] = useState("");
  const [action, setAction] = useState(false);
  const [message, setMessage] = useState<BrouillonMessage | null>(null);

  if (profile && !(profile.is_coach || profile.role === "ceo")) return <Navigate to="/dashboard" replace />;
  if (isLoading) return <Loader2 className="mx-auto my-24 h-6 w-6 animate-spin text-muted-foreground" />;
  if (error || !a) return <p className="py-16 text-center text-sm text-muted-foreground">Cet appel est introuvable.</p>;

  const recharger = () => {
    qc.invalidateQueries({ queryKey: ["appel", id] });
    qc.invalidateQueries({ queryKey: ["appels"] });
  };
  const prenomEleve = prenom(a.eleve?.full_name);
  const tours = avecVoix(a.transcription?.tours ?? [], a.voix_inversees);
  const analyse = a.analyse_coach ?? a.analyse_ia;
  const deLEleve = a.origine === "eleve";
  const transcrit = tours.length > 0;
  const analysable = analysables.includes(a.type_appel);
  const delai = attendUnRetour(a) ? echeance(a.soumis_le, reglages) : null;

  async function agir(f: () => Promise<unknown>, succes?: string) {
    setAction(true);
    try {
      await f();
      if (succes) toast.success(succes);
      recharger();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "L'action a échoué.");
    } finally {
      setAction(false);
    }
  }

  const entete = (
    <div className="flex flex-wrap items-center gap-3">
      <Button asChild variant="ghost" size="sm" className="gap-1.5 text-muted-foreground">
        <Link to="/coaching/analyse-appels">
          <ArrowLeft className="h-4 w-4" /> Appels des élèves
        </Link>
      </Button>
      <div className="order-3 w-full min-w-0 sm:order-none sm:w-auto sm:flex-1">
        <h1 className="truncate text-xl font-bold">
          <Link to={`/coaching/analyse-appels/eleve/${a.eleve_id}`} className="hover:underline" title="Voir la fiche de l'élève">
            {a.eleve?.full_name ?? "Élève"}
          </Link>
        </h1>
        <p className="text-sm text-muted-foreground">
          {a.nature ? `${nomNature(a.nature)} · ` : ""}
          {nomType(a.type_appel)} · {duree(a.duree_s)} ·{" "}
          {deLEleve ? `envoyé le ${quand(a.soumis_le ?? a.cree_le)}` : `déposé le ${new Date(a.cree_le).toLocaleDateString("fr-FR")}${a.coach?.full_name ? ` par ${a.coach.full_name}` : ""}`}
          {delai && (
            <span className={cn("ml-2 font-semibold", delai.restantMs < 0 ? "text-red-700 dark:text-red-300" : delai.niveau === "bientot" ? "text-amber-700 dark:text-amber-300" : "")} data-testid="delai-fiche">
              · {delai.texte}
            </span>
          )}
        </p>
      </div>
      {a.statut === "a_valider" && !message && (
        <div className="ml-auto flex flex-wrap gap-2 sm:ml-0">
          <Button variant="outline" size="sm" className="gap-2" onClick={() => setReanalyse(true)} disabled={action} data-testid="refaire-analyse">
            <RefreshCw className="h-4 w-4" /> Refaire l'analyse
          </Button>
          <Button variant="outline" size="sm" className="gap-2" onClick={() => setInversion(true)} disabled={action} data-testid="inverser-voix">
            <ArrowLeftRight className="h-4 w-4" /> Inverser les voix
          </Button>
        </div>
      )}
    </div>
  );

  const ecoute = (
    <aside className="order-1 lg:order-2 lg:sticky lg:top-20 lg:h-[calc(100vh-6.5rem)] lg:self-start">
      <div className="h-[38vh] lg:h-full">
        <PanneauEcoute lecteur={lecteur} src={audio} tours={tours} duree={a.duree_s ?? 0} prenomEleve={prenomEleve} audioEfface={!!a.audio_supprime_le} />
      </div>
    </aside>
  );

  const boutonRefus = deLEleve && !a.envoye_le && (
    <Button variant="ghost" className="gap-2 text-muted-foreground" onClick={() => setRefus(true)} disabled={action} data-testid="renvoyer-eleve">
      <Undo2 className="h-4 w-4" /> Renvoyer à l'élève
    </Button>
  );

  const dialogues = (
    <>
      <AlertDialog open={reanalyse} onOpenChange={setReanalyse}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Refaire l'analyse ?</AlertDialogTitle>
            <AlertDialogDescription>
              L'IA refait le retour avec la grille et le format actuels, sans retranscrire l'appel (environ 1 minute). Tes corrections actuelles sont effacées.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Annuler</AlertDialogCancel>
            <AlertDialogAction onClick={() => agir(() => demarrerAppel(a.id, "reanalyser"), "Analyse relancée")}>Refaire l'analyse</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      <AlertDialog open={inversion} onOpenChange={setInversion}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Inverser les voix ?</AlertDialogTitle>
            <AlertDialogDescription>
              À utiliser si l'IA a pris {prenomEleve || "l'élève"} pour le prospect. L'analyse est refaite avec les voix inversées (environ 1 minute) et tes
              corrections actuelles sont effacées.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Annuler</AlertDialogCancel>
            <AlertDialogAction onClick={() => agir(() => demarrerAppel(a.id, "inverser_voix"), "Analyse relancée avec les voix inversées")}>
              Inverser et refaire l'analyse
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      <AlertDialog open={refus} onOpenChange={setRefus}>
        <AlertDialogContent data-testid="dialogue-refus">
          <AlertDialogHeader>
            <AlertDialogTitle>Renvoyer cet appel à {prenomEleve || "l'élève"} ?</AlertDialogTitle>
            <AlertDialogDescription>
              À utiliser quand l'appel ne peut pas être traité : inaudible, mauvais fichier, appel coupé… L'élève est prévenu avec ton explication, et cet appel ne
              compte plus dans ses envois de la semaine.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <Textarea value={motif} onChange={(e) => setMotif(e.target.value)} rows={3} placeholder="Explique-lui quoi refaire…" data-testid="motif-refus" />
          <AlertDialogFooter>
            <AlertDialogCancel>Annuler</AlertDialogCancel>
            <AlertDialogAction disabled={motif.trim().length < 5} onClick={() => agir(() => refuserAppel(a.id, motif), "Appel renvoyé à l'élève")}>
              Renvoyer à l'élève
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );

  // ── le message à relire puis à envoyer
  if (message) {
    return (
      <div className="mx-auto max-w-7xl space-y-5">
        {entete}
        <div className="grid gap-6 lg:grid-cols-[1fr_380px]">
          <div className="order-2 min-w-0 lg:order-1">
            <MessageEleve
              appelId={a.id}
              prenomEleve={prenomEleve}
              brouillon={message}
              surPlateforme={deLEleve}
              onRetour={() => setMessage(null)}
              onEnvoye={() => {
                setMessage(null);
                recharger();
              }}
            />
          </div>
          {ecoute}
        </div>
      </div>
    );
  }

  // ── renvoyé à l'élève
  if (a.statut === "refuse") {
    return (
      <div className="mx-auto max-w-3xl space-y-5" data-testid="appel-renvoye">
        {entete}
        <div className="rounded-xl border border-border bg-card p-5">
          <p className="text-sm font-semibold">Appel renvoyé à l'élève</p>
          <p className="mt-2 whitespace-pre-wrap text-sm text-muted-foreground">{a.motif_refus}</p>
        </div>
      </div>
    );
  }

  // ── en attente de la machine, ou en erreur
  if (a.statut === "depose" || a.statut === "en_cours" || a.statut === "erreur") {
    const relance = () => demarrerAppel(a.id, transcrit ? "reanalyser" : deLEleve ? "transcrire" : "lancer");
    const enTranscription = deLEleve && !transcrit;
    return (
      <div className="mx-auto max-w-3xl space-y-6">
        {entete}
        <div className="rounded-xl border border-border bg-card p-5">
          {a.statut === "erreur" ? (
            <div className="space-y-4">
              <p className="rounded-lg border border-red-500/40 bg-red-500/10 p-3 text-sm">{a.erreur ?? "Le traitement a échoué."}</p>
              <div className="flex flex-wrap gap-2">
                <Button onClick={() => agir(relance, "Relancé")} disabled={action || (!transcrit && !!a.audio_supprime_le)} className="gap-2">
                  {action && <Loader2 className="h-4 w-4 animate-spin" />} {transcrit ? "Relancer l'analyse" : enTranscription ? "Relancer la transcription" : "Relancer l'analyse"}
                </Button>
                {boutonRefus}
              </div>
            </div>
          ) : a.statut === "depose" ? (
            <div className="space-y-4">
              <p className="text-sm text-muted-foreground">
                {deLEleve ? "L'élève a envoyé son appel, mais la transcription n'a pas démarré." : "Le fichier a été déposé mais l'analyse n'a pas démarré."}
              </p>
              <div className="flex flex-wrap gap-2">
                <Button onClick={() => agir(relance, deLEleve ? "Transcription lancée" : "Analyse lancée")} disabled={action} className="gap-2">
                  {action && <Loader2 className="h-4 w-4 animate-spin" />} {deLEleve ? "Lancer la transcription" : "Lancer l'analyse"}
                </Button>
                {boutonRefus}
              </div>
            </div>
          ) : (
            <div className="space-y-3">
              <p className="text-sm text-muted-foreground">
                {enTranscription
                  ? "La transcription se prépare (2 à 3 minutes). Tu pourras ensuite lancer l'analyse."
                  : "Environ 3 minutes. Tu peux quitter cette page : l'appel t'attendra dans « À traiter »."}
              </p>
              <SuiviAnalyse etape={a.etape} transcriptionSeule={enTranscription} />
            </div>
          )}
        </div>
        <InfosAppelEleve a={a} />
        {dialogues}
      </div>
    );
  }

  // ── transcrit : le coach décide (analyser, écrire lui-même, ou renvoyer à l'élève)
  if (a.statut === "transcrit") {
    return (
      <div className="mx-auto max-w-7xl space-y-5" data-testid="appel-transcrit">
        {entete}
        <div className="grid gap-6 lg:grid-cols-[1fr_380px]">
          <div className="order-2 min-w-0 space-y-5 lg:order-1">
            <section className="space-y-4 rounded-xl border border-primary/40 bg-primary/5 p-5">
              <div>
                <h2 className="text-lg font-bold">La transcription est prête</h2>
                <p className="text-sm text-muted-foreground">
                  Écoute l'appel à droite, puis lance l'analyse : l'IA prépare un brouillon de retour que tu corriges avant de l'envoyer. Rien n'est envoyé à
                  l'élève sans toi.
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2 text-sm">
                <span className="text-muted-foreground">Type d'appel :</span>
                <Select value={a.type_appel} onValueChange={(v) => agir(() => changerTypeAppel(a.id, v), "Type d'appel corrigé")} disabled={action}>
                  <SelectTrigger className="h-9 w-[210px]" aria-label="Type d'appel" data-testid="changer-type">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {TYPES_APPEL.map((t) => (
                      <SelectItem key={t.cle} value={t.cle}>
                        {t.nom}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                <span className="text-xs text-muted-foreground">choisi par l'élève ; corrige-le s'il s'est trompé.</span>
              </div>
              <div className="flex flex-wrap gap-2">
                <Button
                  size="lg"
                  className="gap-2"
                  disabled={action || !analysable}
                  onClick={() => agir(() => demarrerAppel(a.id, "reanalyser"), "Analyse lancée : environ 1 minute")}
                  data-testid="analyser-cet-appel"
                >
                  {action ? <Loader2 className="h-4 w-4 animate-spin" /> : <Sparkles className="h-4 w-4" />} Analyser cet appel
                </Button>
                <Button size="lg" variant="outline" className="gap-2" disabled={action} onClick={() => setMessage({ genere: "" })} data-testid="ecrire-sans-analyse">
                  <PenLine className="h-4 w-4" /> Écrire mon retour sans analyse
                </Button>
                {boutonRefus}
              </div>
              {!analysable && (
                <p className="text-xs text-muted-foreground" data-testid="pas-de-grille">
                  L'analyse par l'IA n'est pas encore disponible pour ce type d'appel ({nomType(a.type_appel)}) : écris ton retour toi-même.
                </p>
              )}
            </section>
            <InfosAppelEleve a={a} />
          </div>
          {ecoute}
        </div>
        {dialogues}
      </div>
    );
  }

  // ── retour validé ou envoyé
  if (a.statut === "valide") {
    const final = analyse ? recalculer(analyse) : null;
    const texte = a.message ?? (final ? texteEleve(final, prenomEleve || "toi") : "");
    return (
      <div className="mx-auto max-w-3xl space-y-5" data-testid="retour-valide">
        {entete}
        <p className="flex flex-wrap items-center gap-2 text-sm">
          <span className="rounded-full bg-emerald-500/15 px-2.5 py-0.5 text-xs font-semibold text-emerald-700 dark:text-emerald-300">
            {a.envoye_le ? `Retour envoyé le ${quand(a.envoye_le)}` : "Validé"}
            {a.valideur?.full_name ? ` par ${prenom(a.valideur.full_name)}` : ""}
            {a.nb_corrections ? ` · ${a.nb_corrections} correction${a.nb_corrections > 1 ? "s" : ""}` : ""}
          </span>
          {a.envoye_le && (
            <span className="text-xs text-muted-foreground" data-testid="lu-par-eleve">
              {a.lu_le ? `Lu par ${prenomEleve || "l'élève"} le ${quand(a.lu_le)}` : `Pas encore lu par ${prenomEleve || "l'élève"}`}
            </span>
          )}
          {a.exemple_reference && <span className="text-xs text-muted-foreground">Exemple de référence</span>}
        </p>
        <h2 className="text-2xl font-bold">Le retour pour {prenomEleve || "l'élève"}</h2>
        <pre className="whitespace-pre-wrap rounded-xl border border-border bg-card p-5 font-sans text-sm leading-relaxed">{texte}</pre>
        <div className="flex flex-wrap gap-2">
          {!a.envoye_le && (
            <Button size="lg" className="gap-2" onClick={() => setMessage({ genere: texte })} data-testid="envoyer-sur-plateforme">
              <Send className="h-4 w-4" /> Envoyer à l'élève sur la plateforme
            </Button>
          )}
          <Button size="lg" variant={a.envoye_le ? "default" : "outline"} className="gap-2" onClick={() => navigator.clipboard.writeText(texte).then(() => toast.success("Texte copié"))}>
            <Copy className="h-4 w-4" /> Copier le texte
          </Button>
          {final && (
            <Button
              size="lg"
              variant="outline"
              className="gap-2"
              onClick={() =>
                import("@/components/appels/RetourAppelPdf")
                  .then(({ telechargerRetour }) =>
                    telechargerRetour({
                      a: final,
                      eleve: a.eleve?.full_name ?? "Élève",
                      typeAppel: nomType(a.type_appel),
                      dureeS: a.duree_s,
                      date: new Date(a.cree_le).toLocaleDateString("fr-FR"),
                    }),
                  )
                  .catch(() => toast.error("Le PDF n'a pas pu être créé."))
              }
            >
              <FileDown className="h-4 w-4" /> Télécharger le PDF
            </Button>
          )}
          {a.analyse_ia && (
            <Button variant="ghost" className="gap-2 text-muted-foreground" disabled={action} onClick={() => agir(() => rouvrirAppel(a.id))}>
              <RotateCcw className="h-4 w-4" /> Rouvrir pour corriger
            </Button>
          )}
        </div>
        <BibliothequeCoach a={a} prenomEleve={prenomEleve} vraisAppelsAcceptes={reglages.biblio_vrais_appels} onChange={recharger} />
        <SuiviAxes axes={analyse?.suivi_axes} />
        <InfosAppelEleve a={a} />
      </div>
    );
  }

  if (!analyse) return null;

  // ── analysé : le coach corrige, puis génère le message
  return (
    <div className="mx-auto max-w-7xl space-y-5">
      {entete}
      <div className="grid gap-6 lg:grid-cols-[1fr_380px]">
        <div className="order-2 min-w-0 space-y-5 lg:order-1">
          <InfosAppelEleve a={a} />
          <SuiviAxes axes={a.analyse_ia?.suivi_axes} onEcouter={lecteur.ecouter} />
          <ValidationAppel
            key={`${a.id}-${a.voix_inversees}-${a.analyse_ia ? "ia" : ""}`}
            appelId={a.id}
            ia={a.analyse_ia!}
            initial={a.analyse_coach}
            exempleInitial={a.exemple_reference}
            prenomEleve={prenomEleve}
            onEcouter={lecteur.ecouter}
            onValide={recharger}
            onGenerer={(corrigee, corrections, exemple) => {
              // les corrections viennent d'être enregistrées : on les relit pour les retrouver si le coach revient à l'analyse
              recharger();
              setMessage({ genere: texteEleve(recalculer(corrigee), prenomEleve || "toi"), analyse: corrigee, corrections, exemple });
            }}
          />
          {boutonRefus && <div className="flex justify-end">{boutonRefus}</div>}
        </div>
        {ecoute}
      </div>
      {dialogues}
    </div>
  );
}
