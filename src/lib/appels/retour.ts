// Analyse d'appels, V1 coach (maquette validée par Hassan le 25/10/2026).
// L'IA rend un brouillon (analyse_ia) ; le coach le corrige (analyse_coach) puis le valide.
// Ici : la note recalculée à chaque correction (poids de la grille, jamais par l'IA), le
// nombre de corrections, et le texte transmis à l'élève, construit à partir des champs
// corrigés pour que chaque correction du coach s'y retrouve.

export interface Citation {
  tour?: number;
  texte?: string;
  citation?: string;
  /** secondes dans l'appel, ajouté par la machine après vérification */
  horodatage?: number;
}

/** Un point d'une liste à cocher (les 8 explications de fin d'appel, référentiel v0.5). */
export interface PointListe extends Citation {
  n: number;
  libelle: string;
  fait: "oui" | "partiel" | "non";
}

export interface Etape {
  code: string;
  nom: string;
  poids: number;
  note: number;
  justification: string;
  citations?: Citation[];
  /** étape notée par une liste (fin d'appel) : la note vient des points cochés */
  liste?: PointListe[];
  /** l'étape n'a pas eu lieu (roleplay arrêté avant) : elle ne compte pas dans la note */
  non_jouee?: boolean;
}

export interface Regle extends Citation {
  code: string;
  statut: string;
  mesure?: string;
  commentaire?: string;
}

export interface Objection extends Citation {
  nom: string;
  care_applique?: string;
  commentaire?: string;
}

export interface PointFort extends Citation {
  titre: string;
  pourquoi: string;
  etape?: string;
  regle?: string;
  retire?: boolean;
}

export interface Axe extends Citation {
  titre: string;
  probleme: string;
  pourquoi?: string;
  formulation_ideale: string;
  etape?: string;
  retire?: boolean;
}

export interface ErreurCritique extends Citation {
  titre: string;
  explication: string;
}

export interface FicheCloser {
  prenom?: string;
  ville_ou_pays?: string;
  situation?: string;
  budget?: string;
  score_couleur?: string;
  motivations?: string;
  conjoint?: string;
  notes_closer?: string;
}

/** Un point à travailler au format de la coach (référentiel v0.6, 24/11/2026). */
export interface PointRetour extends Citation {
  titre: string;
  constat: string;
  /** la phrase exacte à dire la prochaine fois (affichée avec 👉) */
  formulation?: string;
  suite?: string;
  moins_grave?: boolean;
  retire?: boolean;
}

export interface Reussite {
  texte: string;
  retire?: boolean;
}

/** L'erreur la plus fréquente des derniers retours, toujours là dans cet appel (Sabrina, 24/12/2026). */
export interface ErreurRecurrente extends Citation {
  titre: string;
  constat?: string;
  formulation?: string;
  /** dans combien des `sur` derniers retours elle était déjà relevée (compté par le code, pas par l'IA) */
  fois: number;
  sur: number;
  retire?: boolean;
}

/** Le retour au format de Sabrina : verdict, réussites, points à travailler, 3 priorités. */
export interface RetourCoach {
  verdict: string;
  point_principal?: { titre: string; texte: string; retire?: boolean } | null;
  reussites: Reussite[];
  points: PointRetour[];
  priorites: string[];
  erreur_recurrente?: ErreurRecurrente | null;
}

/** Une priorité du dernier retour de l'élève, et ce que l'IA en observe dans cet appel (pour le coach). */
export interface SuiviAxe extends Citation {
  axe: string;
  statut: "corrige" | "en_progres" | "non_corrige" | "non_observable";
  constat?: string;
}

export const LIBELLE_SUIVI: Record<SuiviAxe["statut"], string> = {
  corrige: "Corrigé",
  en_progres: "En progrès",
  non_corrige: "Revient encore",
  non_observable: "Pas observable",
};

export interface Analyse {
  type_coherent?: boolean;
  remarque_type?: string;
  prospect_informe?: boolean;
  erreurs_critiques: ErreurCritique[];
  etapes: Etape[];
  regles: Regle[];
  mots_faiblesse?: Citation[];
  objections: Objection[];
  analyse_globale: string;
  points_forts: PointFort[];
  axes: Axe[];
  conseil_prioritaire: { etape?: string; texte: string };
  encouragement: string;
  fiche_closer?: FicheCloser;
  note_etapes: number;
  penalite: number;
  note_globale: number;
  alerte_duree?: string | null;
  /** format « coach » (v0.6) : le retour lu par l'élève */
  retour?: RetourCoach;
  /** part de parole mesurée, en % (absente des analyses d'avant le 24/12/2026) */
  temps_parole?: { setter: number; prospect: number };
  prospect_absent?: boolean;
  clos_sans_budget?: boolean;
  /** les priorités du dernier retour de l'élève sont-elles corrigées ? (vide s'il n'en avait pas) */
  suivi_axes?: SuiviAxe[];
}

export interface Tour {
  n: number;
  loc: "SETTER" | "PROSPECT";
  texte: string;
  t0: number;
  t1: number;
  doute?: boolean;
}

// « brouillon », « transcrit » et « refuse » n'existent que pour les appels envoyés par les élèves
// (cahier du 07/11/2026) : soumis → transcrit → analysé (a_valider) → retour envoyé (valide).
export type StatutAppel = "brouillon" | "depose" | "en_cours" | "transcrit" | "a_valider" | "valide" | "refuse" | "erreur";

export const LIBELLE_STATUT: Record<StatutAppel, string> = {
  brouillon: "Brouillon",
  depose: "Dépôt en cours",
  en_cours: "Analyse en cours",
  transcrit: "Transcrit",
  a_valider: "Prêt à valider",
  valide: "Validé",
  refuse: "À refaire",
  erreur: "Erreur",
};

/** Les étapes de la machine, dans l'ordre (appel_job_maj). */
export const ETAPES_MACHINE = [
  { cle: "demarrage", nom: "Démarrage" },
  { cle: "reception", nom: "Fichier reçu" },
  { cle: "transcription", nom: "Transcription" },
  { cle: "voix", nom: "Voix séparées" },
  { cle: "analyse", nom: "Analyse avec la grille" },
] as const;

export function rangEtape(etape: string | null | undefined): number {
  const i = ETAPES_MACHINE.findIndex((e) => e.cle === etape);
  return i < 0 ? 0 : i;
}

// « ouvert » : le coach peut déposer lui-même ce type (une grille d'analyse existe).
// Les types que les élèves peuvent envoyer se règlent en base (appels_reglages.types_ouverts).
export const TYPES_APPEL = [
  { cle: "setting_ads", nom: "Setting ADS", description: "Appel découverte après formulaire pub", role: "setter", ouvert: true },
  { cle: "setting_organique", nom: "Setting Organique", description: "Bientôt", role: "setter", ouvert: false },
  { cle: "closing_carte", nom: "Closing À la carte", description: "Bientôt", role: "closer", ouvert: false },
  { cle: "closing_pass", nom: "Closing Pass", description: "Bientôt", role: "closer", ouvert: false },
  { cle: "closing_liberty", nom: "Closing Liberty", description: "Bientôt", role: "closer", ouvert: false },
] as const;

export const nomType = (cle: string) => TYPES_APPEL.find((t) => t.cle === cle)?.nom ?? cle;

/** « 6:24 » */
export function mmss(s: number): string {
  const t = Math.max(0, Math.round(s || 0));
  return `${Math.floor(t / 60)}:${String(t % 60).padStart(2, "0")}`;
}

/** « 6 min 24 » */
export function duree(s: number | null | undefined): string {
  if (!s) return "—";
  const t = Math.round(s);
  return `${Math.floor(t / 60)} min ${String(t % 60).padStart(2, "0")}`;
}

const arrondi = (x: number) => Math.round(x * 10) / 10;

/** « 1 point » ou « 3 points » : la pénalité d'enregistrement est réglée dans le référentiel. */
export const pointsEnMoins = (n: number) => `${n} point${n > 1 ? "s" : ""}`;

/**
 * Note sur 100 : chaque note sur 10 × son poids, moins la pénalité (enregistrement non annoncé).
 * Une étape non jouée (roleplay arrêté avant) est laissée de côté : les poids des étapes jouées sont ramenés à 100.
 */
export function recalculer(a: Analyse): Analyse {
  const jouees = a.etapes.filter((e) => !e.non_jouee);
  const poids = jouees.reduce((s, e) => s + e.poids, 0);
  const noteEtapes = poids ? (jouees.reduce((s, e) => s + Math.max(0, Math.min(10, e.note)) * e.poids, 0) * 10) / poids : 0;
  return { ...a, note_etapes: arrondi(noteEtapes), note_globale: arrondi(Math.max(0, noteEtapes - (a.penalite || 0))) };
}

const meme = (x?: string, y?: string) => (x ?? "").trim() === (y ?? "").trim();

/** Combien de corrections dans le retour au format coach (verdict, réussites, points, priorités). */
function correctionsRetour(ia: RetourCoach | undefined, coach: RetourCoach | undefined): number {
  if (!ia || !coach) return 0;
  let n = 0;
  if (!meme(coach.verdict, ia.verdict)) n++;
  const pc = coach.point_principal;
  const pi = ia.point_principal;
  if (!!pc?.retire !== !!pi?.retire || !meme(pc?.titre, pi?.titre) || !meme(pc?.texte, pi?.texte)) n++;
  const comparer = <T extends { retire?: boolean }>(c: T[], i: T[]) => {
    c.forEach((x, k) => {
      const y = i[k];
      if (!y) n++; // ajouté par le coach
      else if (!!x.retire !== !!y.retire) n++;
      else if (JSON.stringify({ ...x, retire: undefined }) !== JSON.stringify({ ...y, retire: undefined })) n++;
    });
  };
  const rc = coach.erreur_recurrente;
  const ri = ia.erreur_recurrente;
  if (!!rc?.retire !== !!ri?.retire || !meme(rc?.titre, ri?.titre) || !meme(rc?.constat, ri?.constat) || !meme(rc?.formulation, ri?.formulation)) n++;
  comparer(coach.reussites, ia.reussites);
  comparer(coach.points, ia.points);
  coach.priorites.forEach((p, k) => {
    if (!meme(p, ia.priorites[k])) n++;
  });
  return n;
}

/** Combien de corrections le coach a faites par rapport au brouillon de l'IA. */
export function compterCorrections(ia: Analyse, coach: Analyse): number {
  let n = 0;
  coach.etapes.forEach((e, i) => {
    const d = ia.etapes[i];
    if (!d) return;
    if (e.note !== d.note) n++;
    if (!meme(e.justification, d.justification)) n++;
  });
  const listes = (a: PointFort[] | Axe[], b: PointFort[] | Axe[]) =>
    a.forEach((x, i) => {
      const y = b[i];
      if (!y) return;
      if (x.retire !== y.retire) n++;
      else if (JSON.stringify({ ...x, retire: undefined }) !== JSON.stringify({ ...y, retire: undefined })) n++;
    });
  listes(coach.points_forts, ia.points_forts);
  listes(coach.axes, ia.axes);
  if (!meme(coach.analyse_globale, ia.analyse_globale)) n++;
  if (!meme(coach.conseil_prioritaire?.texte, ia.conseil_prioritaire?.texte)) n++;
  if (!meme(coach.encouragement, ia.encouragement)) n++;
  if ((coach.penalite || 0) !== (ia.penalite || 0)) n++;
  n += correctionsRetour(ia.retour, coach.retour);
  return n;
}

/** La phrase exacte entre « » (l'IA l'écrit parfois sans). */
export const entreGuillemets = (f: string) => {
  const t = f.trim().replace(/^(👉\s*)+/u, "");
  return t.startsWith("«") ? t : `« ${t.replace(/^«\s*|\s*»$/g, "")} »`;
};

/** En setting, le setter parle au plus 60 % du temps (décision de Sidali, règle R1 du référentiel). */
export const PAROLE_MAX_SETTER = 60;

const CLE_NOTE = "📊 Ta note :";
const CLE_PAROLE = "🗣️ Ton temps de parole :";
const CLE_RECURRENTE = "🔁 L'erreur qui revient :";

/** Les deux lignes de chiffres en tête du message (Sabrina, 24/12/2026). Le coach peut les modifier
 * ou les effacer avant l'envoi : l'élève ne voit que ce qui reste dans le message. */
function lignesChiffres(a: Analyse): string[] {
  const l = [`${CLE_NOTE} ${Math.round(a.note_globale)}/100${a.penalite ? ` (dont ${pointsEnMoins(a.penalite)} en moins : le prospect n'a pas été prévenu de l'enregistrement)` : ""}`];
  if (a.temps_parole) l.push(`${CLE_PAROLE} ${Math.round(a.temps_parole.setter)} % (objectif : ${PAROLE_MAX_SETTER} % maximum)`);
  return l;
}

/** « relevée dans 2 de tes 4 derniers retours » */
export const frequenceErreur = (e: Pick<ErreurRecurrente, "fois" | "sur">) =>
  e.sur <= 1 ? "Déjà relevée dans ton dernier retour" : `Déjà relevée dans ${e.fois} de tes ${e.sur} derniers retours`;

/** Le retour au format de la coach (v0.6), avec la note et le temps de parole en tête. */
export function texteRetourCoach(r: RetourCoach, prenom: string, chiffres: string[] = []): string {
  const l: string[] = ["📞 Analyse de ton appel", "", `Salamou ‘alaykoum ${prenom},`, ""];
  if (chiffres.length) l.push(...chiffres, "");
  if (r.verdict?.trim()) l.push(r.verdict.trim(), "");
  const pp = r.point_principal;
  if (pp && !pp.retire && pp.titre?.trim()) l.push(`⚠️ Le point principal : ${pp.titre.trim()}`, (pp.texte ?? "").trim(), "");
  const reussites = (r.reussites ?? []).filter((x) => !x.retire && (x.texte ?? "").trim());
  if (reussites.length) l.push("✅ Ce qui a bien marché", ...reussites.map((x) => `• ${(x.texte ?? "").trim()}`), "");
  const points = (r.points ?? []).filter((p) => !p.retire);
  if (points.length) l.push("⚠️ Points à travailler", "");
  points.forEach((p, i) => {
    const titre = (p.titre ?? "").trim();
    l.push(`${i + 1}. ${titre}${p.moins_grave && !/moins grave/i.test(titre) ? " (moins grave)" : ""}`);
    if (p.constat?.trim()) l.push(p.constat.trim());
    if (p.formulation?.trim()) l.push(`👉 ${entreGuillemets(p.formulation)}`);
    if (p.suite?.trim()) l.push(p.suite.trim());
    l.push("");
  });
  const er = r.erreur_recurrente;
  if (er && !er.retire && er.titre?.trim()) {
    l.push(`${CLE_RECURRENTE} ${er.titre.trim()}`, `${frequenceErreur(er)}, et encore dans cet appel.${er.constat?.trim() ? ` ${er.constat.trim()}` : ""}`);
    if (er.formulation?.trim()) l.push(`👉 ${entreGuillemets(er.formulation)}`);
    l.push("");
  }
  const priorites = (r.priorites ?? []).filter((x) => (x ?? "").trim());
  if (priorites.length) l.push("🎯 Pour ton prochain appel, en priorité", ...priorites.map((x, i) => `${i + 1}. ${x.trim()}`));
  return l.join("\n").trim();
}

/** Ce que l'élève voit en encadrés au-dessus du message, relu dans le message lui-même. */
export interface MessageDecoupe {
  note: number | null;
  detailNote: string | null;
  parole: number | null;
  recurrente: { titre: string; texte: string } | null;
  /** le reste du message, sans ces passages */
  reste: string;
}

/**
 * Sépare la note, le temps de parole et l'erreur qui revient du reste du message. On lit le message
 * envoyé (et pas l'analyse) : si le coach a corrigé ou effacé une ligne, l'élève voit sa version.
 */
export function decouperMessage(message: string): MessageDecoupe {
  const d: MessageDecoupe = { note: null, detailNote: null, parole: null, recurrente: null, reste: "" };
  const garde: string[] = [];
  const lignes = message.split("\n");
  for (let i = 0; i < lignes.length; i++) {
    const x = lignes[i].trim();
    const note = x.startsWith(CLE_NOTE) ? x.match(/:\s*(\d{1,3})\s*\/\s*100\s*(?:\((.+)\))?/) : null;
    const parole = x.startsWith(CLE_PAROLE) ? x.match(/:\s*(\d{1,3})\s*%/) : null;
    if (note && d.note == null && Number(note[1]) <= 100) {
      d.note = Number(note[1]);
      d.detailNote = note[2] ?? null;
    } else if (parole && d.parole == null && Number(parole[1]) <= 100) {
      d.parole = Number(parole[1]);
    } else if (x.startsWith(CLE_RECURRENTE) && !d.recurrente) {
      const bloc: string[] = [];
      while (i + 1 < lignes.length && lignes[i + 1].trim()) bloc.push(lignes[++i].trim());
      d.recurrente = { titre: x.slice(CLE_RECURRENTE.length).trim(), texte: bloc.join("\n") };
    } else garde.push(lignes[i]);
  }
  d.reste = garde.join("\n").replace(/\n{3,}/g, "\n\n").trim();
  return d;
}

/** Le texte que le coach transmet à l'élève (copier ou PDF). */
export function texteEleve(a: Analyse, prenom: string): string {
  if (a.retour) return texteRetourCoach(a.retour, prenom, lignesChiffres(a));
  const note = Math.round(a.note_globale);
  const lignes: string[] = [];
  let entete = `Note : ${note}/100`;
  if (a.penalite) entete += ` (${Math.round(a.note_etapes)} sur les étapes, −${a.penalite} car le prospect n'a pas été prévenu de l'enregistrement)`;
  lignes.push(entete + "." + (a.alerte_duree ? ` ${a.alerte_duree}.` : ""));
  lignes.push("", `Salamou ‘alaykoum ${prenom}, voici le retour sur ton appel.`, "", (a.analyse_globale ?? "").trim());
  const forts = (a.points_forts ?? []).filter((p) => !p.retire);
  if (forts.length) {
    lignes.push("", "Ce que tu as bien fait :");
    for (const p of forts) lignes.push(`• ${p.titre ?? ""} : ${(p.pourquoi ?? "").trim()}${p.citation ? ` (« ${p.citation} »)` : ""}`);
  }
  const axes = (a.axes ?? []).filter((x) => !x.retire);
  if (axes.length) {
    lignes.push("", "À améliorer :");
    axes.forEach((x, i) => {
      lignes.push(`${i + 1}. ${x.titre ?? ""}${(x.probleme ?? "").trim() ? ` : ${(x.probleme ?? "").trim()}` : ""}`);
      if ((x.formulation_ideale ?? "").trim()) lignes.push(`   À dire la prochaine fois : « ${(x.formulation_ideale ?? "").trim().replace(/^«\s*|\s*»$/g, "")} »`);
    });
  }
  if (a.conseil_prioritaire?.texte?.trim()) lignes.push("", `Ton conseil prioritaire : ${a.conseil_prioritaire.texte.trim()}`);
  lignes.push("", "Le détail par étape :");
  for (const e of a.etapes) {
    // étape à liste (fin d'appel) : l'élève voit ce qui manquait, pas seulement la note
    const detail = e.liste?.length && e.justification?.trim() ? ` (${e.justification.trim().replace(/\.$/, "")})` : "";
    lignes.push(`• ${e.code} ${e.nom} : ${e.note.toLocaleString("fr-FR")}/10${detail}`);
  }
  if (a.encouragement?.trim()) lignes.push("", a.encouragement.trim());
  return lignes.join("\n");
}

/** Prénom affichable à partir du nom complet (« YANIS BENALI » → « Yanis »). */
export function prenom(nomComplet: string | null | undefined): string {
  const p = (nomComplet ?? "").trim().split(/\s+/)[0] ?? "";
  return p ? p.charAt(0).toLocaleUpperCase("fr-FR") + p.slice(1).toLocaleLowerCase("fr-FR") : "";
}

/** Les tours tels que le coach les voit (voix inversées si besoin). */
export function avecVoix(tours: Tour[], inversees: boolean): Tour[] {
  if (!inversees) return tours;
  return tours.map((t) => ({ ...t, loc: t.loc === "SETTER" ? "PROSPECT" : "SETTER" }));
}

/** Le tour qu'on entend à l'instant `t` (le dernier commencé). */
export function tourA(tours: Tour[], t: number): number {
  let n = -1;
  for (const x of tours) {
    if (x.t0 <= t + 0.05) n = x.n;
    else break;
  }
  return n;
}
