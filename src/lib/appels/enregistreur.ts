// Enregistrement d'un appel dans le navigateur (cahier de Sidali du 07/11/2026, section 6).
// Le son part par morceaux de 10 secondes pendant l'appel : si l'onglet se ferme ou que la
// connexion coupe, l'appel est retrouvé jusqu'à l'instant de la coupure.

/** Un morceau toutes les 10 secondes. */
export const DUREE_MORCEAU_MS = 10_000;

export interface FormatEnregistrement {
  mime: string;
  ext: "webm" | "mp4" | "ogg";
}

// Du plus répandu au moins répandu : Chrome, Edge et Firefox (WebM/Opus), Safari et iPhone (MP4/AAC).
const FORMATS: FormatEnregistrement[] = [
  { mime: "audio/webm;codecs=opus", ext: "webm" },
  { mime: "audio/webm", ext: "webm" },
  { mime: "audio/mp4", ext: "mp4" },
  { mime: "audio/ogg;codecs=opus", ext: "ogg" },
];

/** Le format que ce navigateur sait enregistrer (null : enregistrement impossible ici). */
export function formatEnregistrement(supporte?: (mime: string) => boolean): FormatEnregistrement | null {
  const test =
    supporte ??
    ((m: string) => typeof MediaRecorder !== "undefined" && typeof MediaRecorder.isTypeSupported === "function" && MediaRecorder.isTypeSupported(m));
  return FORMATS.find((f) => test(f.mime)) ?? null;
}

/** Où va le n-ième morceau d'un appel : l'ordre alphabétique est l'ordre de l'enregistrement. */
export const cheminMorceau = (appelId: string, n: number) => `${appelId}/morceaux/${String(n).padStart(5, "0")}.part`;

/** Les morceaux dans l'ordre de l'enregistrement (les noms sont numérotés sur 5 chiffres). */
export const ordonnerMorceaux = (noms: string[]) => noms.filter((n) => /^\d{5}\.part$/.test(n)).sort();

/** « 07:42 » ou « 1:02:05 » */
export function chrono(ms: number): string {
  const s = Math.max(0, Math.floor(ms / 1000));
  const h = Math.floor(s / 3600);
  const mm = String(Math.floor((s % 3600) / 60)).padStart(2, "0");
  const ss = String(s % 60).padStart(2, "0");
  return h ? `${h}:${mm}:${ss}` : `${mm}:${ss}`;
}

/** Le message à montrer quand le micro est refusé ou absent. */
export function messageMicro(e: unknown): string {
  const nom = e instanceof DOMException ? e.name : "";
  if (nom === "NotAllowedError" || nom === "SecurityError") return "Le micro est bloqué. Autorise-le pour ce site dans ton navigateur, puis réessaie.";
  if (nom === "NotFoundError" || nom === "OverconstrainedError") return "Aucun micro n'a été trouvé sur cet appareil.";
  if (nom === "NotReadableError") return "Le micro est déjà utilisé par une autre application (un appel en cours ?). Ferme-la, puis réessaie.";
  return "L'enregistrement n'a pas pu démarrer sur cet appareil.";
}

export interface Micro {
  id: string;
  nom: string;
}

/** Le micro à proposer d'abord : celui que le système a choisi par défaut, sinon le premier. */
export function microParDefaut(micros: Micro[]): string | undefined {
  return (micros.find((m) => m.id === "default") ?? micros[0])?.id;
}
