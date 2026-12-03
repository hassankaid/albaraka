// « Enregistrer maintenant » : l'élève enregistre son appel avec le micro de son appareil.
// Boutons du cahier de Sidali (07/11/2026) : « Démarrer l'enregistrement », « Arrêter
// l'enregistrement ». Le son est sauvegardé sur la plateforme toutes les 10 secondes : un
// onglet fermé ou une connexion coupée ne fait perdre que les dernières secondes.
// Pour un vrai appel passé au téléphone : le téléphone est en haut-parleur, et c'est un autre
// appareil (ordinateur, tablette) qui enregistre les deux voix.
import { useEffect, useRef, useState } from "react";
import { CheckCircle2, Loader2, Mic, Square, TriangleAlert } from "lucide-react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { chrono, DUREE_MORCEAU_MS, formatEnregistrement, messageMicro, type FormatEnregistrement } from "@/lib/appels/enregistreur";

type Etat = "pret" | "demande" | "en_cours" | "arret" | "erreur";
/** Au bout de 8 secondes sans rien capter, on prévient l'élève. */
const SILENCE_MS = 8000;

export function EnregistreurAppel({
  vraiAppel,
  onDemarrer,
  onMorceau,
  onTermine,
}: {
  vraiAppel: boolean;
  /** Crée le brouillon de l'appel au format donné, avant le premier son. */
  onDemarrer: (format: FormatEnregistrement) => Promise<void>;
  /** Sauvegarde un morceau (rejette si l'envoi échoue : il sera retenté avec le suivant). */
  onMorceau: (morceau: Blob, n: number) => Promise<void>;
  /** L'enregistrement complet, à réécouter. */
  onTermine: (fichier: File) => void;
}) {
  const [etat, setEtat] = useState<Etat>("pret");
  const [erreur, setErreur] = useState<string | null>(null);
  const [ecoule, setEcoule] = useState(0);
  const [niveau, setNiveau] = useState(0);
  const [sauveLe, setSauveLe] = useState<number | null>(null);
  const [maintenant, setMaintenant] = useState(Date.now());
  const [enRetard, setEnRetard] = useState(0);
  // le dernier instant où le micro a capté quelque chose (pour prévenir si on n'entend rien)
  const dernierSon = useRef(0);
  const [muet, setMuet] = useState(false);

  const format = useRef<FormatEnregistrement | null>(formatEnregistrement());
  const flux = useRef<MediaStream | null>(null);
  const enregistreur = useRef<MediaRecorder | null>(null);
  const morceaux = useRef<Blob[]>([]);
  const file = useRef<Promise<void>>(Promise.resolve());
  const debut = useRef(0);
  const contexte = useRef<AudioContext | null>(null);
  const verrou = useRef<{ release: () => Promise<void> } | null>(null);
  const animation = useRef(0);

  function liberer() {
    cancelAnimationFrame(animation.current);
    flux.current?.getTracks().forEach((t) => t.stop());
    flux.current = null;
    contexte.current?.close().catch(() => undefined);
    contexte.current = null;
    verrou.current?.release().catch(() => undefined);
    verrou.current = null;
  }
  useEffect(() => liberer, []);

  // le chrono et « sauvegardé il y a … »
  useEffect(() => {
    if (etat !== "en_cours") return;
    const t = setInterval(() => {
      setEcoule(Date.now() - debut.current);
      setMaintenant(Date.now());
      setMuet(Date.now() - dernierSon.current > SILENCE_MS);
    }, 500);
    return () => clearInterval(t);
  }, [etat]);

  // quitter la page pendant l'enregistrement : le navigateur demande confirmation
  useEffect(() => {
    if (etat !== "en_cours") return;
    const avertir = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener("beforeunload", avertir);
    return () => window.removeEventListener("beforeunload", avertir);
  }, [etat]);

  async function demarrer() {
    setErreur(null);
    if (!format.current || !navigator.mediaDevices?.getUserMedia) {
      setErreur("Ce navigateur ne sait pas enregistrer. Utilise Chrome, Safari ou Firefox à jour, ou dépose un fichier déjà enregistré.");
      setEtat("erreur");
      return;
    }
    setEtat("demande");
    try {
      // Pas de filtre de bruit ni d'annulation d'écho : la voix du prospect sort d'un haut-parleur,
      // ces filtres la prendraient pour du bruit et l'effaceraient.
      flux.current = await navigator.mediaDevices.getUserMedia({
        audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: true, channelCount: 1 },
      });
    } catch (e) {
      setErreur(messageMicro(e));
      setEtat("erreur");
      return;
    }
    try {
      await onDemarrer(format.current);
    } catch (e) {
      liberer();
      setErreur(e instanceof Error ? e.message : "L'enregistrement n'a pas pu démarrer.");
      setEtat("erreur");
      return;
    }

    // l'écran ne se met pas en veille pendant l'appel (quand le navigateur le permet)
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    (navigator as any).wakeLock
      ?.request("screen")
      .then((v: { release: () => Promise<void> }) => (verrou.current = v))
      .catch(() => undefined);

    // le niveau sonore, pour que l'élève voie que le micro capte bien les deux voix
    try {
      const ctx = new AudioContext();
      contexte.current = ctx;
      const analyseur = ctx.createAnalyser();
      analyseur.fftSize = 512;
      ctx.createMediaStreamSource(flux.current).connect(analyseur);
      const donnees = new Uint8Array(analyseur.fftSize);
      const mesurer = () => {
        analyseur.getByteTimeDomainData(donnees);
        let max = 0;
        for (const v of donnees) max = Math.max(max, Math.abs(v - 128));
        setNiveau(Math.min(1, max / 64));
        if (max / 64 > 0.08) dernierSon.current = Date.now();
        animation.current = requestAnimationFrame(mesurer);
      };
      mesurer();
    } catch {
      /* pas de niveau sonore : l'enregistrement continue */
    }

    const r = new MediaRecorder(flux.current, { mimeType: format.current.mime, audioBitsPerSecond: 64_000 });
    enregistreur.current = r;
    morceaux.current = [];
    let n = 0;
    r.ondataavailable = (e) => {
      if (!e.data.size) return;
      const numero = n++;
      morceaux.current.push(e.data);
      // un morceau après l'autre, dans l'ordre ; un envoi raté n'arrête pas l'enregistrement
      file.current = file.current.then(() =>
        onMorceau(e.data, numero)
          .then(() => {
            setSauveLe(Date.now());
            setEnRetard(0);
          })
          .catch(() => setEnRetard((x) => x + 1)),
      );
    };
    r.onstop = () => {
      const blob = new Blob(morceaux.current, { type: format.current!.mime.split(";")[0] });
      liberer();
      const date = new Date().toISOString().slice(0, 16).replace("T", "-").replace(":", "h");
      onTermine(new File([blob], `enregistrement-${date}.${format.current!.ext}`, { type: blob.type }));
    };
    debut.current = Date.now();
    dernierSon.current = Date.now();
    setMuet(false);
    setEcoule(0);
    r.start(DUREE_MORCEAU_MS);
    setEtat("en_cours");
  }

  function arreter() {
    if (enregistreur.current?.state === "recording") {
      setEtat("arret");
      enregistreur.current.stop();
    }
  }

  const sauveIlYA = sauveLe ? Math.max(0, Math.round((maintenant - sauveLe) / 1000)) : null;

  return (
    <div className="space-y-4" data-testid="enregistreur">
      {vraiAppel && etat !== "en_cours" && (
        <div className="rounded-xl border border-amber-500/40 bg-amber-500/10 p-4 text-sm" data-testid="consigne-vrai-appel">
          <p className="font-semibold">Avant de démarrer ton vrai appel</p>
          <ul className="mt-1.5 space-y-0.5 text-foreground/85">
            <li>📱 Ton téléphone est en haut-parleur, posé près de cet appareil.</li>
            <li>🔊 Le volume est assez fort pour qu'on entende bien ton prospect.</li>
            <li>🤫 Tu es dans une pièce calme.</li>
            <li>🗣️ Préviens ton prospect que l'appel est enregistré.</li>
          </ul>
        </div>
      )}

      {etat === "en_cours" || etat === "arret" ? (
        <div className="space-y-4 rounded-xl border border-red-500/40 bg-red-500/5 p-5">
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
              <span>
                On n'entend presque rien depuis quelques secondes. Rapproche-toi du micro{vraiAppel ? ", monte le volume du haut-parleur de ton téléphone" : ""} et vérifie
                que le bon micro est choisi dans ton navigateur.
              </span>
            </p>
          )}
          <Button size="lg" variant="destructive" className="w-full gap-2" onClick={arreter} disabled={etat === "arret"} data-testid="arreter-enregistrement">
            {etat === "arret" ? <Loader2 className="h-4 w-4 animate-spin" /> : <Square className="h-4 w-4 fill-current" />} Arrêter l'enregistrement
          </Button>
        </div>
      ) : (
        <div className="space-y-3">
          <Button size="lg" className="w-full gap-2" onClick={demarrer} disabled={etat === "demande"} data-testid="demarrer-enregistrement">
            {etat === "demande" ? <Loader2 className="h-4 w-4 animate-spin" /> : <Mic className="h-4 w-4" />} Démarrer l'enregistrement
          </Button>
          <p className="text-center text-xs text-muted-foreground">
            Ton navigateur va te demander l'accès au micro. Garde cette page ouverte et l'écran allumé pendant tout l'appel.
          </p>
          {erreur && (
            <p className="rounded-lg border border-red-500/40 bg-red-500/10 p-3 text-sm" role="alert" data-testid="erreur-micro">
              {erreur}
            </p>
          )}
        </div>
      )}
    </div>
  );
}
