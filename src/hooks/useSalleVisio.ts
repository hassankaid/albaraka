// La visio d'un roleplay entre deux membres (cahier de Sidali du 07/11/2026, section 2 :
// « Pour un roleplay, l'appel se fait en visio avec un autre membre, sur la plateforme »).
// Liaison directe de navigateur à navigateur (WebRTC) : l'image et le son ne passent par aucun
// serveur payant. Les deux navigateurs se trouvent grâce à un canal temps réel Supabase, dont le
// nom porte le code de la salle (c'est le lien que l'élève envoie à son partenaire).
// L'enregistrement est fait par celui qui s'entraîne (l'hôte) : useEnregistreur.
import { useCallback, useEffect, useRef, useState } from "react";
import type { RealtimeChannel } from "@supabase/supabase-js";
import { supabase } from "@/integrations/supabase/client";
import { messageMicro } from "@/lib/appels/enregistreur";

export type RoleSalle = "hote" | "invite";
export type EtatSalle = "dehors" | "demande" | "attente" | "connexion" | "connecte" | "erreur";

// Serveurs publics qui aident deux navigateurs à se trouver. Sur certains réseaux (4G, réseau
// d'entreprise) la liaison directe est impossible : il faudra alors un relais (voir la doc du lot).
const SERVEURS: RTCIceServer[] = [{ urls: ["stun:stun.cloudflare.com:3478", "stun:stun.l.google.com:19302"] }];

type Signal =
  | { type: "bonjour"; nom: string; reponse?: boolean }
  | { type: "offre"; sdp: RTCSessionDescriptionInit }
  | { type: "reponse"; sdp: RTCSessionDescriptionInit }
  | { type: "ice"; candidat: RTCIceCandidateInit }
  | { type: "etat"; enregistrement: boolean }
  | { type: "aurevoir" };

/** Un code de salle court, facile à dicter (sans 0/O ni 1/l). */
export function nouveauCodeSalle(): string {
  const lettres = "abcdefghjkmnpqrstuvwxyz23456789";
  const hasard = crypto.getRandomValues(new Uint8Array(10));
  return Array.from(hasard, (v) => lettres[v % lettres.length]).join("");
}

export const lienSalle = (code: string) => `${window.location.origin}/training/role-play/salle/${code}`;

export function useSalleVisio(p: { code: string; role: RoleSalle; nom: string }) {
  const [etat, setEtat] = useState<EtatSalle>("dehors");
  const [erreur, setErreur] = useState<string | null>(null);
  const [fluxLocal, setFluxLocal] = useState<MediaStream | null>(null);
  const [fluxDistant, setFluxDistant] = useState<MediaStream | null>(null);
  const [partenaire, setPartenaire] = useState<string | null>(null);
  const [enregistrementDistant, setEnregistrementDistant] = useState(false);
  const [microCoupe, setMicroCoupe] = useState(false);
  const [cameraCoupee, setCameraCoupee] = useState(false);

  const canal = useRef<RealtimeChannel | null>(null);
  const pc = useRef<RTCPeerConnection | null>(null);
  const local = useRef<MediaStream | null>(null);
  const distant = useRef<MediaStream | null>(null);
  const enAttente = useRef<RTCIceCandidateInit[]>([]);
  const params = useRef(p);
  params.current = p;

  const envoyer = useCallback((s: Signal) => {
    canal.current?.send({ type: "broadcast", event: "signal", payload: s });
  }, []);

  const fermerLiaison = useCallback(() => {
    pc.current?.close();
    pc.current = null;
    enAttente.current = [];
    distant.current = null;
    setFluxDistant(null);
    setEnregistrementDistant(false);
  }, []);

  const ouvrirLiaison = useCallback(() => {
    fermerLiaison();
    const liaison = new RTCPeerConnection({ iceServers: SERVEURS });
    pc.current = liaison;
    local.current?.getTracks().forEach((t) => liaison.addTrack(t, local.current!));
    liaison.ontrack = (e) => {
      distant.current = e.streams[0] ?? new MediaStream([e.track]);
      setFluxDistant(distant.current);
    };
    liaison.onicecandidate = (e) => e.candidate && envoyer({ type: "ice", candidat: e.candidate.toJSON() });
    liaison.onconnectionstatechange = () => {
      if (pc.current !== liaison) return;
      const s = liaison.connectionState;
      if (s === "connected") setEtat("connecte");
      else if (s === "connecting") setEtat("connexion");
      else if (s === "failed") {
        setErreur("La liaison directe avec ton partenaire n'a pas pu s'établir sur ce réseau. Essayez tous les deux depuis un autre réseau (le Wi-Fi de la maison plutôt que la 4G).");
        setEtat("erreur");
      } else if (s === "disconnected" || s === "closed") setEtat("attente");
    };
    return liaison;
  }, [envoyer, fermerLiaison]);

  const recevoir = useCallback(
    async (s: Signal) => {
      try {
        if (s.type === "bonjour") {
          setPartenaire(s.nom || "Ton partenaire");
          if (!s.reponse) envoyer({ type: "bonjour", nom: params.current.nom, reponse: true });
          // c'est toujours l'hôte qui propose la liaison
          if (params.current.role === "hote") {
            const liaison = ouvrirLiaison();
            setEtat("connexion");
            const offre = await liaison.createOffer();
            await liaison.setLocalDescription(offre);
            envoyer({ type: "offre", sdp: offre });
          }
        } else if (s.type === "offre" && params.current.role === "invite") {
          const liaison = ouvrirLiaison();
          setEtat("connexion");
          await liaison.setRemoteDescription(s.sdp);
          for (const c of enAttente.current.splice(0)) await liaison.addIceCandidate(c).catch(() => undefined);
          const reponse = await liaison.createAnswer();
          await liaison.setLocalDescription(reponse);
          envoyer({ type: "reponse", sdp: reponse });
        } else if (s.type === "reponse" && pc.current) {
          await pc.current.setRemoteDescription(s.sdp);
          for (const c of enAttente.current.splice(0)) await pc.current.addIceCandidate(c).catch(() => undefined);
        } else if (s.type === "ice") {
          if (pc.current?.remoteDescription) await pc.current.addIceCandidate(s.candidat).catch(() => undefined);
          else enAttente.current.push(s.candidat);
        } else if (s.type === "etat") {
          setEnregistrementDistant(s.enregistrement);
        } else if (s.type === "aurevoir") {
          fermerLiaison();
          setPartenaire(null);
          setEtat("attente");
        }
      } catch {
        setErreur("La liaison avec ton partenaire a échoué. Quittez la salle tous les deux et recommencez.");
        setEtat("erreur");
      }
    },
    [envoyer, fermerLiaison, ouvrirLiaison],
  );

  /** Entre dans la salle : le navigateur demande le micro (et la caméra si elle est souhaitée). */
  const rejoindre = useCallback(
    async (avecCamera: boolean, micro?: string) => {
      setErreur(null);
      setEtat("demande");
      const son = { ...(micro ? { deviceId: { exact: micro } } : {}), echoCancellation: true, noiseSuppression: true, autoGainControl: true };
      try {
        try {
          local.current = await navigator.mediaDevices.getUserMedia({ audio: son, video: avecCamera ? { width: 640, height: 360 } : false });
        } catch (e) {
          // pas de caméra, ou caméra refusée : on continue avec le micro seul
          if (!avecCamera) throw e;
          local.current = await navigator.mediaDevices.getUserMedia({ audio: son, video: false });
        }
      } catch (e) {
        setErreur(messageMicro(e));
        setEtat("erreur");
        return;
      }
      setFluxLocal(local.current);
      setCameraCoupee(local.current.getVideoTracks().length === 0);
      const c = supabase.channel(`salle-appel-${params.current.code}`, { config: { broadcast: { self: false } } });
      canal.current = c;
      c.on("broadcast", { event: "signal" }, ({ payload }) => void recevoir(payload as Signal));
      c.subscribe((statut) => {
        if (statut === "SUBSCRIBED") {
          setEtat((e) => (e === "demande" ? "attente" : e));
          envoyer({ type: "bonjour", nom: params.current.nom });
        } else if (statut === "CHANNEL_ERROR" || statut === "TIMED_OUT") {
          setErreur("La salle n'a pas pu s'ouvrir. Vérifie ta connexion et réessaie.");
          setEtat("erreur");
        }
      });
    },
    [envoyer, recevoir],
  );

  const quitter = useCallback(() => {
    envoyer({ type: "aurevoir" });
    fermerLiaison();
    if (canal.current) supabase.removeChannel(canal.current);
    canal.current = null;
    local.current?.getTracks().forEach((t) => t.stop());
    local.current = null;
    setFluxLocal(null);
    setPartenaire(null);
    setEtat("dehors");
  }, [envoyer, fermerLiaison]);

  useEffect(() => quitter, [quitter]);

  const basculerMicro = useCallback(() => {
    const pistes = local.current?.getAudioTracks() ?? [];
    const coupe = !pistes.some((t) => !t.enabled);
    pistes.forEach((t) => (t.enabled = !coupe));
    setMicroCoupe(coupe);
  }, []);

  const basculerCamera = useCallback(() => {
    const pistes = local.current?.getVideoTracks() ?? [];
    if (!pistes.length) return;
    const coupe = !pistes.some((t) => !t.enabled);
    pistes.forEach((t) => (t.enabled = !coupe));
    setCameraCoupee(coupe);
  }, []);

  /**
   * Le son à enregistrer : la voix de l'élève sur le canal gauche, celle de son partenaire sur le
   * canal droit. Les deux voix restent séparées, la transcription sait donc toujours qui parle.
   */
  const sourceEnregistrement = useCallback(async () => {
    if (!local.current || !distant.current) throw new Error("Ton partenaire n'est pas encore connecté.");
    const ctx = new AudioContext();
    // un mélangeur créé hors d'un clic peut démarrer « en pause » : on le réveille
    await ctx.resume().catch(() => undefined);
    const fusion = ctx.createChannelMerger(2);
    ctx.createMediaStreamSource(new MediaStream(local.current.getAudioTracks())).connect(fusion, 0, 0);
    ctx.createMediaStreamSource(new MediaStream(distant.current.getAudioTracks())).connect(fusion, 0, 1);
    const sortie = ctx.createMediaStreamDestination();
    sortie.channelCount = 2;
    fusion.connect(sortie);
    return { flux: sortie.stream, liberer: () => void ctx.close().catch(() => undefined) };
  }, []);

  return {
    etat,
    erreur,
    fluxLocal,
    fluxDistant,
    partenaire,
    enregistrementDistant,
    microCoupe,
    cameraCoupee,
    aUneCamera: (fluxLocal?.getVideoTracks().length ?? 0) > 0,
    rejoindre,
    quitter,
    basculerMicro,
    basculerCamera,
    sourceEnregistrement,
    /** L'hôte prévient son partenaire que l'enregistrement commence ou s'arrête. */
    annoncerEnregistrement: (enregistrement: boolean) => envoyer({ type: "etat", enregistrement }),
  };
}
