// Appels envoyés par les élèves (cahier de Sidali du 07/11/2026) : ce que l'élève voit de ses
// appels, et la file d'attente du coach (délai de retour, ordre de traitement).
// Aucune règle n'est en dur ici : les délais, le quota et les durées viennent d'appels_reglages.
import { TYPES_APPEL, type StatutAppel } from "@/lib/appels/retour";

export type NatureAppel = "roleplay" | "vrai";
export type RoleAppel = "setter" | "closer";
export type EtatEleve = "brouillon" | "chez_le_coach" | "retour_recu" | "a_refaire";
export type ResultatAppel = "rdv_pris" | "vente" | "pas_qualifie" | "a_rappeler";

export interface ReglagesAppels {
  quota_semaine: number | null;
  duree_min_setting_s: number;
  duree_min_closing_s: number;
  objectif_roleplays: number;
  delai_relance_h: number;
  delai_alerte_h: number;
  conservation_jours: number;
  types_ouverts: string[];
  formations_acces: string[];
  /** les vrais appels peuvent-ils entrer dans la bibliothèque (ils contiennent la voix d'un prospect) */
  biblio_vrais_appels: boolean;
  /** tous les coachs voient les appels des élèves ; sinon, seul le coach responsable (et l'administrateur) */
  file_partagee: boolean;
  /** le coach qui reçoit les appels des élèves quand la file n'est pas partagée */
  coach_responsable: string | null;
}

export const REGLAGES_PAR_DEFAUT: ReglagesAppels = {
  quota_semaine: 2,
  duree_min_setting_s: 480,
  duree_min_closing_s: 1800,
  objectif_roleplays: 10,
  delai_relance_h: 24,
  delai_alerte_h: 48,
  conservation_jours: 180,
  types_ouverts: ["setting_ads"],
  formations_acces: ["parcours-setter-closer"],
  biblio_vrais_appels: true,
  file_partagee: false,
  coach_responsable: null,
};

/** Un appel tel que l'élève le voit (mes_appels / mon_appel) : jamais l'analyse de l'IA. */
export interface AppelEleve {
  id: string;
  cree_le: string;
  soumis_le: string | null;
  nature: NatureAppel | null;
  type_appel: string;
  capture: "fichier" | "micro" | "visio";
  origine: "coach" | "eleve";
  duree_s: number | null;
  etat: EtatEleve;
  envoye_le: string | null;
  lu_le: string | null;
  motif_refus: string | null;
  resultat: ResultatAppel | null;
  hors_crm: boolean;
  essai: boolean;
  duree_min_s: number;
  compte: boolean;
  trop_court: boolean;
  lead: string | null;
  coach: string | null;
  /** bibliothèque des meilleurs appels : proposé par le coach, accepté ou refusé par l'élève */
  biblio: "propose" | "accepte" | "refuse" | null;
  /** la note écrite dans le message du coach (absente des retours d'avant le 24/12/2026) */
  note?: number | null;
}

export interface AppelEleveDetail extends AppelEleve {
  fichier_path: string | null;
  fichier_nom: string | null;
  audio_path: string | null;
  audio_supprime_le: string | null;
  audio_expire_le: string | null;
  auto_bien: string | null;
  auto_bloque: string | null;
  voix_inversees: boolean;
  transcription: { tours: import("@/lib/appels/retour").Tour[] } | null;
  message: string | null;
  /** le fichier complet est arrivé sur la plateforme */
  fichier_present: boolean;
  /** morceaux sauvegardés pendant un enregistrement (reprise après une coupure) */
  morceaux: number;
}

export interface MesAppels {
  acces: boolean;
  /** appels envoyés depuis lundi 0 h, heure de Paris (les refusés ne comptent pas) */
  envois_semaine: number;
  /** lundi prochain, 0 h : la limite repart de zéro */
  remise_a_zero?: string | null;
  reglages: ReglagesAppels;
  appels: AppelEleve[];
}

export const NATURES: { cle: NatureAppel; nom: string; aide: string; emoji: string }[] = [
  { cle: "roleplay", nom: "Un roleplay", aide: "avec un autre membre", emoji: "🎭" },
  { cle: "vrai", nom: "Un vrai appel", aide: "avec un prospect", emoji: "📞" },
];

export const ROLES: { cle: RoleAppel; nom: string }[] = [
  { cle: "setter", nom: "Setter" },
  { cle: "closer", nom: "Closer" },
];

export const RESULTATS: { cle: ResultatAppel; nom: string }[] = [
  { cle: "rdv_pris", nom: "RDV pris" },
  { cle: "vente", nom: "Vente" },
  { cle: "pas_qualifie", nom: "Pas qualifié" },
  { cle: "a_rappeler", nom: "À rappeler" },
];

export const nomNature = (n: NatureAppel | null | undefined) => (n === "vrai" ? "Vrai appel" : n === "roleplay" ? "Roleplay" : "Appel");
export const nomResultat = (r: string | null | undefined) => RESULTATS.find((x) => x.cle === r)?.nom ?? "";
export const roleDuType = (type: string): RoleAppel => (type.startsWith("closing") ? "closer" : "setter");
export const typesDuRole = (role: RoleAppel) => TYPES_APPEL.filter((t) => t.role === role);

export const LIBELLE_ETAT: Record<EtatEleve, string> = {
  brouillon: "Pas encore envoyé",
  chez_le_coach: "Chez ton coach",
  retour_recu: "Retour reçu",
  a_refaire: "À refaire",
};

// Formats acceptés (section 6 du cahier). Le fichier est converti à la réception.
export const TYPES_MIME_APPEL: Record<string, string> = {
  mp3: "audio/mpeg",
  m4a: "audio/mp4",
  wav: "audio/wav",
  ogg: "audio/ogg",
  opus: "audio/ogg",
  aac: "audio/aac",
  flac: "audio/flac",
  webm: "audio/webm",
  mp4: "video/mp4",
  mov: "video/quicktime",
  avi: "video/x-msvideo",
  mkv: "video/x-matroska",
};
export const FORMATS_ACCEPTES = "MP3, M4A, WAV, OGG, OPUS (note vocale WhatsApp), AAC, FLAC, WEBM, MP4, MOV, AVI ou MKV";

/** « 2 h 10 », « 35 min », « 3 j » */
export function dureeHumaine(ms: number): string {
  const min = Math.max(0, Math.round(ms / 60000));
  if (min < 60) return `${min} min`;
  const h = Math.floor(min / 60);
  if (h < 48) return min % 60 && h < 10 ? `${h} h ${String(min % 60).padStart(2, "0")}` : `${h} h`;
  return `${Math.floor(h / 24)} j`;
}

export interface Echeance {
  /** millisecondes avant la fin du délai (négatif : en retard) */
  restantMs: number;
  niveau: "ok" | "bientot" | "retard" | "alerte";
  texte: string;
}

/** Où en est le délai de retour d'un appel soumis (24 h par défaut, alerte à 48 h). */
export function echeance(soumisLe: string | null, r: Pick<ReglagesAppels, "delai_relance_h" | "delai_alerte_h">, maintenant = Date.now()): Echeance | null {
  if (!soumisLe) return null;
  const ecoule = maintenant - new Date(soumisLe).getTime();
  const restantMs = r.delai_relance_h * 3600000 - ecoule;
  if (restantMs >= 0) {
    return { restantMs, niveau: restantMs < 4 * 3600000 ? "bientot" : "ok", texte: `reste ${dureeHumaine(restantMs)}` };
  }
  const alerte = ecoule >= r.delai_alerte_h * 3600000;
  return { restantMs, niveau: alerte ? "alerte" : "retard", texte: `en retard de ${dureeHumaine(-restantMs)}` };
}

export interface LigneFile {
  statut: StatutAppel;
  origine: "coach" | "eleve";
  nature: NatureAppel | null;
  soumis_le: string | null;
  cree_le: string;
  envoye_le: string | null;
}

export interface StatutFile {
  texte: string;
  ton: "neutre" | "bleu" | "ambre" | "vert" | "rouge";
}

/** Le statut d'un appel dans la file du coach, avec les mots du cahier : soumis → transcrit → analysé → retour envoyé. */
export function statutFile(a: Pick<LigneFile, "statut" | "origine" | "envoye_le"> & { etape?: string | null; transcrit?: boolean }): StatutFile {
  switch (a.statut) {
    case "brouillon":
      return { texte: "Brouillon", ton: "neutre" };
    case "depose":
      return { texte: a.origine === "eleve" ? "Soumis" : "Dépôt en cours", ton: "neutre" };
    case "en_cours":
      return a.etape === "analyse" ? { texte: "Analyse en cours", ton: "bleu" } : { texte: a.origine === "eleve" ? "Transcription en cours" : "Analyse en cours", ton: "bleu" };
    case "transcrit":
      return { texte: "Transcrit", ton: "bleu" };
    case "a_valider":
      return { texte: "Analysé", ton: "ambre" };
    case "valide":
      return a.envoye_le ? { texte: "Retour envoyé", ton: "vert" } : { texte: "Validé", ton: "vert" };
    case "refuse":
      return { texte: "Renvoyé à l'élève", ton: "neutre" };
    default:
      return { texte: "Erreur", ton: "rouge" };
  }
}

/** Un appel d'élève qui attend encore son retour. */
export const attendUnRetour = (a: LigneFile) =>
  a.origine === "eleve" && !a.envoye_le && ["depose", "en_cours", "transcrit", "a_valider", "erreur"].includes(a.statut);

/**
 * L'ordre de la file du coach : les vrais appels passent devant les roleplays, puis le plus
 * urgent d'abord (le moins de temps restant avant la fin du délai).
 */
export function trierFile<T extends LigneFile>(appels: T[]): T[] {
  const rang = (a: T) => (a.nature === "vrai" ? 0 : 1);
  const depuis = (a: T) => new Date(a.soumis_le ?? a.cree_le).getTime();
  return [...appels].sort((x, y) => rang(x) - rang(y) || depuis(x) - depuis(y));
}

/** Combien d'appels l'élève peut encore envoyer cette semaine (null : pas de limite). */
export function envoisRestants(m: Pick<MesAppels, "envois_semaine" | "reglages">): number | null {
  const q = m.reglages.quota_semaine;
  return q == null ? null : Math.max(0, q - m.envois_semaine);
}

/** « lundi 28 décembre » : le jour où l'élève pourra de nouveau envoyer un appel (heure de Paris). */
export function jourRemiseAZero(iso: string | null | undefined): string {
  if (!iso) return "lundi prochain";
  return new Date(iso).toLocaleDateString("fr-FR", { weekday: "long", day: "numeric", month: "long", timeZone: "Europe/Paris" });
}

/** Le compteur de roleplays de l'élève (ceux qui atteignent la durée minimum). */
export function compteurRoleplays(appels: AppelEleve[]): { faits: number; vrais: number } {
  return {
    faits: appels.filter((a) => a.compte).length,
    vrais: appels.filter((a) => a.nature === "vrai" && a.etat !== "brouillon" && a.etat !== "a_refaire").length,
  };
}

const MODE_ESSAI = "appels-essai";

/** Une adresse d'essai (poste du développeur, déploiement de test) : jamais la plateforme en ligne. */
export const estAdresseDEssai = (hote: string) => /^(localhost|127\.0\.0\.1|\[::1\])$/.test(hote) || hote.endsWith(".vercel.app");

/**
 * Mode essai (administrateur seulement) : les appels créés ne sont vus que par lui et ne préviennent
 * personne. Sur une adresse d'essai il est actif d'office, pour qu'un essai n'arrive jamais dans la
 * file des coachs par oubli ; sur la plateforme en ligne, il faut l'activer.
 */
export function modeEssai(hote: string = typeof window === "undefined" ? "" : window.location.hostname): boolean {
  try {
    const choix = localStorage.getItem(MODE_ESSAI);
    return choix === "1" || (choix !== "0" && estAdresseDEssai(hote));
  } catch {
    return estAdresseDEssai(hote);
  }
}
export function reglerModeEssai(actif: boolean) {
  try {
    localStorage.setItem(MODE_ESSAI, actif ? "1" : "0");
  } catch {
    /* stockage indisponible */
  }
}

/** Un appel de la bibliothèque des meilleurs appels, tel que les élèves le voient. */
export interface AppelBibliotheque {
  id: string;
  type_appel: string;
  nature: NatureAppel | null;
  duree_s: number | null;
  date: string;
  eleve: string | null;
  coach: string | null;
}

export interface AppelBibliothequeDetail extends AppelBibliotheque {
  audio_path: string | null;
  audio_supprime_le: string | null;
  voix_inversees: boolean;
  transcription: { tours: import("@/lib/appels/retour").Tour[] } | null;
  message: string | null;
}

/** La fiche d'un élève côté coach : statistiques, défauts qui reviennent, appels. */
export interface FicheEleve {
  eleve: { id: string; nom: string | null; email: string | null } | null;
  objectif_roleplays: number;
  stats: {
    total: number;
    roleplays: number;
    vrais: number;
    non_precise: number;
    setting: number;
    closing: number;
    par_type: Record<string, number>;
    duree_totale_s: number;
    roleplays_comptes: number;
    premier_vrai_le: string | null;
    delai_moyen_h: number | null;
    en_attente: number;
  };
  recurrents: { axe: string; fois: number; dernier: string }[];
  appels: {
    id: string;
    date: string;
    nature: NatureAppel | null;
    type_appel: string;
    duree_s: number | null;
    statut: StatutAppel;
    origine: "coach" | "eleve";
    envoye_le: string | null;
    note: number | null;
    priorites: string[] | null;
    suivi_axes: import("@/lib/appels/retour").SuiviAxe[] | null;
    biblio: string | null;
  }[];
}

/** Une étape d'une grille d'analyse : son poids compte dans la note sur 100. */
export interface EtapeGrille {
  code: string;
  nom: string;
  poids: number;
  [cle: string]: unknown;
}

export interface VersionGrille {
  id: string;
  type_appel: string;
  version: string;
  actif: boolean;
  format: string;
  cree_le: string;
  caracteres: number;
  etapes: number;
  appels: number;
}

export interface Referentiel {
  id: string;
  type_appel: string;
  version: string;
  actif: boolean;
  format: string;
  contenu: string;
  grille: EtapeGrille[];
  penalite_enregistrement: number;
  duree_min_s: number | null;
  duree_max_s: number | null;
}

/** Ce qui empêche d'enregistrer une grille (null : elle est valable). Même règle que la base. */
export function erreurGrille(grille: EtapeGrille[]): string | null {
  if (!grille.length) return "La grille doit contenir au moins une étape.";
  if (grille.some((e) => !e.code?.trim() || !e.nom?.trim() || !(Number(e.poids) > 0))) return "Chaque étape doit avoir un code, un nom et un poids supérieur à zéro.";
  if (new Set(grille.map((e) => e.code.trim())).size !== grille.length) return "Deux étapes portent le même code.";
  const total = grille.reduce((s, e) => s + Number(e.poids), 0);
  return total === 100 ? null : `Les poids des étapes doivent faire 100 (ils font ${total}).`;
}

// ── auto-critique (demande de Sabrina du 25/12/2026) : après avoir réécouté son appel en entier,
// l'élève donne 2 points bien faits et 2 points à améliorer.
export const NB_POINTS_AUTO_CRITIQUE = 2;
const MIN_POINT = 10;

export const pointsComplets = (points: string[]) => points.length >= NB_POINTS_AUTO_CRITIQUE && points.every((p) => p.trim().length >= MIN_POINT);

/** « 1. … » puis « 2. … », une ligne par point : c'est ce texte que le coach lit à côté de l'appel. */
export const composerPoints = (points: string[]) => points.map((p, i) => `${i + 1}. ${p.trim().replace(/\s*\n+\s*/g, " ")}`).join("\n");

/** Ce qui manque encore pour pouvoir envoyer l'appel, ou null quand tout est rempli. */
export function manqueAutoCritique(a: { reecoute: boolean; bien: string[]; ameliorer: string[] }): string | null {
  if (!a.reecoute) return "Réécoute ton appel en entier, puis coche la case.";
  if (!pointsComplets(a.bien)) return "Donne 2 points bien faits, avec une phrase pour chacun.";
  if (!pointsComplets(a.ameliorer)) return "Donne 2 points à améliorer, avec une phrase pour chacun.";
  return null;
}
