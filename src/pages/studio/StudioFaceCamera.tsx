// Studio vidéo, outils Face caméra et Format hybride : import, floutage du visage, réglages, lancement.
// Tous les choix se font AVANT le traitement. Pendant que l'élève règle, la
// machine prépare déjà la vidéo (son, transcription, coupes, sous-titres).
import { useEffect, useRef, useState } from "react";
import { Link, Navigate, useLocation, useNavigate, useSearchParams } from "react-router-dom";
import { ArrowLeft, Loader2, Upload, Wand2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Progress } from "@/components/ui/progress";
import { toast } from "@/hooks/use-toast";
import { useAuth } from "@/hooks/useAuth";
import { useQueryClient } from "@tanstack/react-query";
import { useStudioAcces } from "@/hooks/useStudioAcces";
import { BandeauQuota, QuotaAtteint, quotaEpuise } from "@/components/studio/QuotaStudio";
import { messageDureeGratuite, minutes } from "@/lib/studio/reglages";
import { ChoixScriptBibliotheque } from "@/components/studio/ChoixScriptBibliotheque";
import { demarrer, importerVideo, lienStudio, useMontage } from "@/hooks/useStudio";
import {
  completerReglages,
  DUREE_MAX_S,
  messageErreur,
  REGLAGES_PAR_DEFAUT,
  verifierFichier,
  type Outil,
  type Reglages,
} from "@/lib/studio/reglages";
import { ApercuStudio } from "@/components/studio/ApercuStudio";
import { imageDuFichier } from "@/lib/studio/image";
import { Bloc, BlocCoupes, BlocDesign, BlocSon, BlocSousTitres, BlocVisage } from "@/components/studio/Reglages";
import { VerifierCoupes } from "@/components/studio/VerifierCoupes";
import { CorrigerSousTitres } from "@/components/studio/CorrigerSousTitres";

type Ecran = "import" | "visage" | "reglages";

const message = (e: unknown) => (e instanceof Error ? e.message : String(e));

/** Durée lue par le navigateur, ou null s'il ne sait pas lire la vidéo (ex. HEVC) :
 *  le moteur vérifie de toute façon. Jamais plus de 5 s d'attente avant l'envoi. */
function dureeVideo(f: File): Promise<number | null> {
  return new Promise((ok) => {
    const url = URL.createObjectURL(f);
    const v = document.createElement("video");
    const fin = (d: number | null) => {
      URL.revokeObjectURL(url);
      ok(d);
    };
    v.preload = "metadata";
    v.onloadedmetadata = () => fin(Number.isFinite(v.duration) ? v.duration : null);
    v.onerror = () => fin(null);
    setTimeout(() => fin(null), 5000);
    v.src = url;
  });
}

export default function StudioFaceCamera({ outil = "face_camera" }: { outil?: Outil }) {
  const navigate = useNavigate();
  const { user } = useAuth();
  const queryClient = useQueryClient();
  const { data: acces } = useStudioAcces();
  const [params, setParams] = useSearchParams();
  // Script de la bibliothèque (facultatif) : présélectionné si l'élève vient de la bibliothèque.
  const depuisBibliotheque = useLocation().state as { scriptId?: string } | null;
  const [scriptId, setScriptId] = useState<string | null>(depuisBibliotheque?.scriptId ?? null);
  const id = params.get("id") ?? undefined;
  const { data: montage } = useMontage(id);
  const [ecran, setEcran] = useState<Ecran>(id ? "visage" : "import");
  const [reglages, setReglages] = useState<Reglages>(REGLAGES_PAR_DEFAUT);
  const [progres, setProgres] = useState<number | null>(null);
  const [imageLocale, setImageLocale] = useState<HTMLCanvasElement | null>(null);
  const [imageServeur, setImageServeur] = useState<string | null>(null);
  const [lancement, setLancement] = useState(false);
  const [verifier, setVerifier] = useState(false);
  const [corriger, setCorriger] = useState(false);
  const charge = useRef(false);

  // reprise d'un montage commencé : ses réglages enregistrés
  useEffect(() => {
    if (montage && !charge.current) {
      charge.current = true;
      if (Object.keys(montage.reglages ?? {}).length) setReglages(completerReglages(montage.reglages));
    }
  }, [montage]);

  // l'image préparée par la machine (cadre exact + visages repérés)
  useEffect(() => {
    if (montage?.apercu?.fichier && user && !imageServeur) {
      lienStudio(`${montage.user_id}/${montage.id}/${montage.apercu.fichier}`)
        .then(setImageServeur)
        .catch(() => undefined);
    }
  }, [montage, user, imageServeur]);

  async function choisir(f: File | undefined) {
    if (!f) return;
    const refus = verifierFichier(f);
    if (refus) return toast({ title: "Vidéo refusée", description: refus, variant: "destructive" });
    const duree = await dureeVideo(f);
    if (duree && duree > DUREE_MAX_S + 5) {
      return toast({ title: "Vidéo trop longue", description: "5 minutes maximum : coupe-la en plusieurs parties.", variant: "destructive" });
    }
    // Version gratuite : 1 minute (Sidali, 29/10/2026). Refusée avant l'import, elle ne compte pas.
    if (duree && acces?.duree_max_s && duree > acces.duree_max_s + 5) {
      return toast({ title: "Vidéo trop longue pour la version gratuite", description: messageDureeGratuite(acces.duree_max_s), variant: "destructive" });
    }
    imageDuFichier(f).then(setImageLocale);
    setProgres(0);
    try {
      const nouvelId = await importerVideo(f, setProgres, scriptId, outil);
      setParams({ id: nouvelId }, { replace: true });
      setEcran("visage");
      await demarrer(nouvelId, "preparer");
      queryClient.invalidateQueries({ queryKey: ["studio", "acces"] });
      queryClient.invalidateQueries({ queryKey: ["studio", "scripts", "tournes"] });
    } catch (e) {
      setProgres(null);
      toast({ title: "Import impossible", description: message(e), variant: "destructive" });
    }
  }

  async function lancer() {
    if (!id) return;
    setLancement(true);
    try {
      await demarrer(id, "lancer", reglages);
      navigate(`/studio/montage/${id}`);
    } catch (e) {
      setLancement(false);
      toast({ title: "Lancement impossible", description: message(e), variant: "destructive" });
    }
  }

  const image = imageServeur ?? imageLocale;
  const visages = montage?.apercu?.visages ?? null;
  const preparationEchouee = montage?.statut === "erreur";

  // réservé à la version complète (la base le vérifie aussi, studio_preparer et studio_lancer)
  if (outil === "hybride" && acces?.formule === "gratuit") return <Navigate to="/studio/abonnement" replace />;

  return (
    <div className="mx-auto max-w-5xl space-y-6 p-4 md:p-6">
      <div className="flex items-center gap-3">
        <Button asChild variant="ghost" size="sm" className="gap-1">
          <Link to="/studio">
            <ArrowLeft className="h-4 w-4" /> Studio
          </Link>
        </Button>
        <h1 className="font-heading text-2xl text-foreground">{outil === "hybride" ? "Format hybride" : "Face caméra"}</h1>
      </div>

      <ol className="flex gap-2 text-xs">
        {(["import", "visage", "reglages"] as Ecran[]).map((e, i) => (
          <li
            key={e}
            className={`flex-1 rounded-full px-3 py-1.5 text-center ${ecran === e ? "bg-primary text-primary-foreground" : "bg-muted text-muted-foreground"}`}
          >
            {i + 1}. {e === "import" ? "Ta vidéo" : e === "visage" ? "Ton visage" : "Son et sous-titres"}
          </li>
        ))}
      </ol>

      {ecran === "import" && !id && <BandeauQuota />}
      {ecran === "import" && !id && quotaEpuise(acces) && progres === null ? (
        <QuotaAtteint />
      ) : ecran === "import" && (
        <div className="space-y-4">
          {progres === null && <ChoixScriptBibliotheque value={scriptId} onChange={setScriptId} />}
          {progres === null ? (
            <label
              className="flex cursor-pointer flex-col items-center justify-center gap-3 rounded-2xl border-2 border-dashed border-border px-6 py-16 text-center transition-colors hover:border-primary/60"
              onDragOver={(e) => e.preventDefault()}
              onDrop={(e) => {
                e.preventDefault();
                choisir(e.dataTransfer.files?.[0]);
              }}
            >
              <Upload className="h-10 w-10 text-primary" />
              <span className="text-base font-semibold text-foreground">Dépose ta vidéo ici ou clique pour la choisir</span>
              <span className="text-sm text-muted-foreground">
                MP4 ou MOV, iPhone ou Android · {acces?.duree_max_s ? minutes(acces.duree_max_s) : "5 minutes"} et 1 Go maximum
              </span>
              <input
                type="file"
                accept="video/mp4,video/quicktime,.mp4,.mov"
                className="hidden"
                onChange={(e) => choisir(e.target.files?.[0])}
                data-testid="studio-fichier"
              />
            </label>
          ) : (
            <div className="space-y-3 rounded-2xl border border-border p-6">
              <p className="text-sm font-medium text-foreground">Envoi de ta vidéo… {progres} %</p>
              <Progress value={progres} />
              <p className="text-xs text-muted-foreground">Garde cette page ouverte jusqu'à la fin de l'envoi.</p>
            </div>
          )}
        </div>
      )}

      {ecran !== "import" && (
        <div className="grid gap-6 md:grid-cols-[1fr_300px]">
          <div className="space-y-4">
            {preparationEchouee && (
              <div className="rounded-xl border border-red-500/40 bg-red-500/10 p-4 text-sm text-red-200">
                {montage?.erreur ? messageErreur(montage.erreur).texte : "La préparation a échoué."} Tu peux quand même lancer le montage : il reprendra depuis le
                début.
              </div>
            )}
            {ecran === "visage" ? (
              <>
                <Bloc titre="Visage">
                  <BlocVisage reglages={reglages} onChange={setReglages} />
                </Bloc>
                <div className="flex justify-end">
                  <Button onClick={() => setEcran("reglages")}>Continuer</Button>
                </div>
              </>
            ) : (
              <>
                <Bloc titre="Son">
                  <BlocSon reglages={reglages} onChange={setReglages} />
                </Bloc>
                <Bloc titre="Sous-titres">
                  <BlocSousTitres
                    reglages={reglages}
                    onChange={setReglages}
                    onCorriger={montage?.travail_pret ? () => setCorriger(true) : undefined}
                  />
                </Bloc>
                <Bloc titre="Design">
                  <BlocDesign reglages={reglages} onChange={setReglages} />
                </Bloc>
                <Bloc titre="Coupes">
                  <BlocCoupes
                    reglages={reglages}
                    onChange={setReglages}
                    onVerifier={montage?.travail_pret ? () => setVerifier(true) : undefined}
                  />
                </Bloc>
                <div className="flex flex-wrap justify-between gap-2">
                  <Button variant="outline" onClick={() => setEcran("visage")}>
                    Retour
                  </Button>
                  <Button onClick={lancer} disabled={lancement || !id} className="gap-2" size="lg">
                    {lancement ? <Loader2 className="h-4 w-4 animate-spin" /> : <Wand2 className="h-4 w-4" />}
                    Lancer le montage
                  </Button>
                </div>
              </>
            )}
          </div>
          <div className="md:sticky md:top-4 md:self-start">
            <ApercuStudio
              image={image}
              visages={visages}
              reglages={reglages}
              flou
              sousTitre={ecran === "reglages"}
            />
          </div>
        </div>
      )}
      {montage?.travail_pret && (
        <VerifierCoupes
          open={verifier}
          onOpenChange={setVerifier}
          montage={montage}
          reglages={reglages}
          libelleValider="Valider ces coupes"
          onValider={(plages) => setReglages({ ...reglages, coupes: { ...reglages.coupes, plages } })}
        />
      )}
      {montage?.travail_pret && (
        <CorrigerSousTitres
          open={corriger}
          onOpenChange={setCorriger}
          montage={montage}
          reglages={reglages}
          libelleValider="Valider ces sous-titres"
          onValider={(corrections) => setReglages({ ...reglages, sous_titres: { ...reglages.sous_titres, corrections } })}
        />
      )}
    </div>
  );
}
