// L'enregistrement d'un appel dans le navigateur, partagé par les deux façons d'enregistrer :
// au micro (vrai appel en haut-parleur, roleplay dans la même pièce) et en visio (roleplay entre
// deux membres : la voix de l'élève à gauche, celle du partenaire à droite).
// Le son part par morceaux de 10 secondes pendant l'appel (cahier de Sidali du 07/11/2026,
// section 6) : un onglet fermé ou une connexion coupée ne fait perdre que les dernières secondes.
import { useCallback, useEffect, useRef, useState } from "react";
import { DUREE_MORCEAU_MS, formatEnregistrement, messageMicro, type FormatEnregistrement } from "@/lib/appels/enregistreur";

export type EtatEnregistreur = "pret" | "demande" | "en_cours" | "arret" | "erreur";
/** Au bout de 8 secondes sans rien capter, on prévient l'élève. */
const SILENCE_MS = 8000;

export interface SourceEnregistrement {
  /** le son à enregistrer */
  flux: MediaStream;
  /** à appeler quand l'enregistrement est fini (rendre le micro, fermer le mélangeur…) */
  liberer?: () => void;
}

export function useEnregistreur(p: {
  /** Demande le son à enregistrer (c'est ici que le navigateur demande l'accès au micro). */
  obtenirSource: () => Promise<SourceEnregistrement>;
  /** Débit du son : 64 kb/s pour une voix, davantage pour deux voix sur deux canaux. */
  debit?: number;
  /** Crée le brouillon de l'appel au format donné, avant le premier son. */
  onDemarrer: (format: FormatEnregistrement) => Promise<void>;
  /** Sauvegarde un morceau (rejette si l'envoi échoue : l'enregistrement continue). */
  onMorceau: (morceau: Blob, n: number) => Promise<void>;
  /** L'enregistrement complet, à réécouter. */
  onTermine: (fichier: File) => void;
}) {
  const [etat, setEtat] = useState<EtatEnregistreur>("pret");
  const [erreur, setErreur] = useState<string | null>(null);
  const [ecoule, setEcoule] = useState(0);
  const [niveau, setNiveau] = useState(0);
  const [sauveLe, setSauveLe] = useState<number | null>(null);
  const [maintenant, setMaintenant] = useState(Date.now());
  const [enRetard, setEnRetard] = useState(0);
  const [muet, setMuet] = useState(false);

  const format = useRef<FormatEnregistrement | null>(formatEnregistrement());
  const source = useRef<SourceEnregistrement | null>(null);
  const enregistreur = useRef<MediaRecorder | null>(null);
  const morceaux = useRef<Blob[]>([]);
  const file = useRef<Promise<void>>(Promise.resolve());
  const debut = useRef(0);
  const dernierSon = useRef(0);
  const contexte = useRef<AudioContext | null>(null);
  const verrou = useRef<{ release: () => Promise<void> } | null>(null);
  const animation = useRef(0);
  const params = useRef(p);
  params.current = p;

  const liberer = useCallback(() => {
    cancelAnimationFrame(animation.current);
    source.current?.liberer?.();
    source.current = null;
    contexte.current?.close().catch(() => undefined);
    contexte.current = null;
    verrou.current?.release().catch(() => undefined);
    verrou.current = null;
  }, []);
  useEffect(() => liberer, [liberer]);

  // le chrono, « sauvegardé il y a … » et le micro muet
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

  const demarrer = useCallback(async () => {
    setErreur(null);
    if (!format.current || !navigator.mediaDevices?.getUserMedia) {
      setErreur("Ce navigateur ne sait pas enregistrer. Utilise Chrome, Safari ou Firefox à jour, ou dépose un fichier déjà enregistré.");
      setEtat("erreur");
      return;
    }
    setEtat("demande");
    try {
      source.current = await params.current.obtenirSource();
    } catch (e) {
      setErreur(messageMicro(e));
      setEtat("erreur");
      return;
    }
    try {
      await params.current.onDemarrer(format.current);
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

    // le niveau sonore, pour que l'élève voie que le son est bien capté
    try {
      const ctx = new AudioContext();
      contexte.current = ctx;
      const analyseur = ctx.createAnalyser();
      analyseur.fftSize = 512;
      ctx.createMediaStreamSource(source.current.flux).connect(analyseur);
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

    const f = format.current;
    const r = new MediaRecorder(source.current.flux, { mimeType: f.mime, audioBitsPerSecond: params.current.debit ?? 64_000 });
    enregistreur.current = r;
    morceaux.current = [];
    let n = 0;
    r.ondataavailable = (e) => {
      if (!e.data.size) return;
      const numero = n++;
      morceaux.current.push(e.data);
      // un morceau après l'autre, dans l'ordre ; un envoi raté n'arrête pas l'enregistrement
      file.current = file.current.then(() =>
        params.current
          .onMorceau(e.data, numero)
          .then(() => {
            setSauveLe(Date.now());
            setEnRetard(0);
          })
          .catch(() => setEnRetard((x) => x + 1)),
      );
    };
    r.onstop = () => {
      const blob = new Blob(morceaux.current, { type: f.mime.split(";")[0] });
      liberer();
      const date = new Date().toISOString().slice(0, 16).replace("T", "-").replace(":", "h");
      params.current.onTermine(new File([blob], `enregistrement-${date}.${f.ext}`, { type: blob.type }));
    };
    debut.current = Date.now();
    dernierSon.current = Date.now();
    setMuet(false);
    setEcoule(0);
    setSauveLe(null);
    r.start(DUREE_MORCEAU_MS);
    setEtat("en_cours");
  }, [liberer]);

  const arreter = useCallback(() => {
    if (enregistreur.current?.state === "recording") {
      setEtat("arret");
      enregistreur.current.stop();
    }
  }, []);

  return {
    etat,
    erreur,
    ecoule,
    niveau,
    muet,
    enRetard,
    /** secondes depuis la dernière sauvegarde (null : pas encore de sauvegarde) */
    sauveIlYA: sauveLe ? Math.max(0, Math.round((maintenant - sauveLe) / 1000)) : null,
    demarrer,
    arreter,
  };
}
