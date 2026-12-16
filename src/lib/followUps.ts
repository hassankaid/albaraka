// Follow-up (refonte du 08/12/2026) : un follow-up = une ligne de public.follow_ups,
// avec une date ET une heure. À l'heure prévue, on fait son compte rendu (issue
// obligatoire) ; « Pas de réponse » et « Nouveau follow-up » planifient le suivant.

export type OrigineFollowUp = "lead" | "call" | "suivi" | "postconf";
export type IssueFollowUp =
  | "close" | "non_close" | "pas_interesse" | "pas_de_reponse" | "nouveau_follow_up"
  | "rdv_pris" | "inscrit_conference" | "injoignable" | "remplace" | "autre";

export interface FollowUp {
  id: string;
  contact_id: string | null;
  lead_id: string | null;
  call_id: string | null;
  origine: OrigineFollowUp;
  responsable_id: string;
  prevu_le: string | null;
  heure_precisee: boolean;
  motif: string | null;
  note: string | null;
  statut: "a_faire" | "fait" | "annule";
  issue: IssueFollowUp | null;
  compte_rendu: string | null;
  fait_le: string | null;
  fait_par: string | null;
  precedent_id: string | null;
  rang: number;
  nom: string | null;
  telephone: string | null;
  cree_le: string;
  cree_par: string | null;
  personne: string;
  /** Réaffectation (11/12/2026) : qui l'a confié, quand, et à qui il était avant. */
  confie_de?: string | null;
  confie_par?: string | null;
  confie_le?: string | null;
}

export const COLONNES_FOLLOW_UP =
  "id, contact_id, lead_id, call_id, origine, responsable_id, prevu_le, heure_precisee, motif, note, statut, issue, compte_rendu, fait_le, fait_par, precedent_id, rang, nom, telephone, cree_le, cree_par, personne, confie_de, confie_par, confie_le";

export const ISSUE_LIBELLES: Record<IssueFollowUp, string> = {
  close: "Closé",
  non_close: "Pas closé",
  pas_interesse: "Pas intéressé",
  pas_de_reponse: "Pas de réponse",
  nouveau_follow_up: "Nouveau follow-up",
  rdv_pris: "RDV pris",
  inscrit_conference: "Inscrit à la conférence",
  injoignable: "Injoignable",
  remplace: "Remplacé",
  autre: "Autre",
};

export const ISSUE_AIDE: Partial<Record<IssueFollowUp, string>> = {
  close: "Il a signé.",
  non_close: "Il a eu sa réponse et ne prend pas.",
  pas_interesse: "Il n'est plus intéressé.",
  pas_de_reponse: "Pas décroché : on réessaie à une autre date.",
  nouveau_follow_up: "On a parlé, il faut le rappeler plus tard.",
  rdv_pris: "Il a réservé un RDV avec un closer.",
  inscrit_conference: "Il s'est inscrit à la conférence.",
  injoignable: "Plus aucune réponse : on arrête le suivi.",
};

export const ORIGINE_LIBELLES: Record<OrigineFollowUp, string> = {
  call: "Après un call",
  lead: "Lead",
  suivi: "Suivi sans RDV",
  postconf: "Rappel post-conférence",
};

/** Issues proposées au compte rendu, selon d'où vient le follow-up (même règle que la base). */
export function issuesPossibles(origine: OrigineFollowUp): IssueFollowUp[] {
  // « Injoignable » (16/12/2026) : ferme le suivi sans nouvelle date, partout.
  if (origine === "call") return ["close", "non_close", "pas_interesse", "pas_de_reponse", "nouveau_follow_up", "injoignable"];
  if (origine === "lead") return ["rdv_pris", "inscrit_conference", "pas_interesse", "pas_de_reponse", "nouveau_follow_up", "injoignable"];
  return ["close", "non_close", "pas_interesse", "rdv_pris", "pas_de_reponse", "nouveau_follow_up", "injoignable"];
}

/** Issues qui demandent la date et l'heure du follow-up suivant. */
export const ISSUES_AVEC_SUITE: IssueFollowUp[] = ["pas_de_reponse", "nouveau_follow_up"];
export const avecSuite = (i: IssueFollowUp | null | undefined) => !!i && ISSUES_AVEC_SUITE.includes(i);

const PARIS = "Europe/Paris";

/** Date (AAAA-MM-JJ) et heure (HH:MM) à Paris d'un instant. */
export function dateHeureParis(iso: string | Date): { date: string; heure: string } {
  const d = typeof iso === "string" ? new Date(iso) : iso;
  const date = new Intl.DateTimeFormat("fr-CA", { timeZone: PARIS, year: "numeric", month: "2-digit", day: "2-digit" }).format(d);
  const heure = new Intl.DateTimeFormat("fr-FR", { timeZone: PARIS, hour: "2-digit", minute: "2-digit", hour12: false }).format(d);
  return { date, heure: heure.replace(/\s/g, "") };
}

/** Ajoute n jours à une date AAAA-MM-JJ. */
export function ajouterJours(date: string, n: number): string {
  const [a, m, j] = date.split("-").map(Number);
  const d = new Date(Date.UTC(a, m - 1, j + n));
  return d.toISOString().slice(0, 10);
}

export type Echeance = "retard" | "aujourdhui" | "a_venir" | "a_dater";

/** Échéance d'un follow-up : en retard dès l'heure passée (ou la veille si l'heure n'est pas précisée). */
export function echeance(f: Pick<FollowUp, "prevu_le" | "heure_precisee">, maintenant: Date = new Date()): Echeance {
  if (!f.prevu_le) return "a_dater";
  const jour = dateHeureParis(maintenant).date;
  const prevu = dateHeureParis(f.prevu_le).date;
  if (prevu < jour) return "retard";
  if (prevu > jour) return "a_venir";
  if (f.heure_precisee && new Date(f.prevu_le).getTime() < maintenant.getTime() - 15 * 60_000) return "retard";
  return "aujourdhui";
}

/** « Aujourd'hui à 14h30 », « Demain à 9h00 », « Mar. 16/12 à 18h00 », « 16/12 (heure à préciser) ». */
export function libelleQuand(f: Pick<FollowUp, "prevu_le" | "heure_precisee">, maintenant: Date = new Date()): string {
  if (!f.prevu_le) return "Date à fixer";
  const { date, heure } = dateHeureParis(f.prevu_le);
  const jour = dateHeureParis(maintenant).date;
  const [a, m, j] = date.split("-");
  let quand: string;
  if (date === jour) quand = "Aujourd'hui";
  else if (date === ajouterJours(jour, 1)) quand = "Demain";
  else if (date === ajouterJours(jour, -1)) quand = "Hier";
  else {
    const js = new Intl.DateTimeFormat("fr-FR", { timeZone: PARIS, weekday: "short" }).format(new Date(f.prevu_le));
    quand = `${js.charAt(0).toUpperCase()}${js.slice(1)} ${j}/${m}${a !== jour.slice(0, 4) ? `/${a.slice(2)}` : ""}`;
  }
  return f.heure_precisee ? `${quand} à ${heure.replace(":", "h")}` : `${quand} (heure à préciser)`;
}

/** Raccourcis de date : même heure que le follow-up en cours (ou l'heure actuelle arrondie). */
export function raccourcis(base: { date: string; heure: string }): { label: string; date: string; heure: string }[] {
  return [
    { label: "Demain même heure", date: ajouterJours(base.date, 1), heure: base.heure },
    { label: "Dans 2 jours", date: ajouterJours(base.date, 2), heure: base.heure },
    { label: "Dans 1 semaine", date: ajouterJours(base.date, 7), heure: base.heure },
  ];
}

/** Heure de départ des raccourcis : celle du follow-up, sinon l'heure actuelle arrondie au quart d'heure suivant. */
export function heureDeBase(prevu: string | null | undefined, heurePrecisee: boolean, maintenant: Date = new Date()): { date: string; heure: string } {
  const jour = dateHeureParis(maintenant).date;
  if (prevu && heurePrecisee) return { date: jour, heure: dateHeureParis(prevu).heure };
  const arrondi = new Date(Math.ceil(maintenant.getTime() / (15 * 60_000)) * 15 * 60_000);
  return { date: jour, heure: dateHeureParis(arrondi).heure };
}

/** Nombre de « Pas de réponse » d'affilée, en partant du plus récent (follow-up faits seulement). */
export function pasDeReponseDaffilee(faits: Pick<FollowUp, "issue" | "fait_le">[]): number {
  const tries = [...faits].filter((f) => f.fait_le).sort((a, b) => (b.fait_le! > a.fait_le! ? 1 : -1));
  let n = 0;
  for (const f of tries) {
    if (f.issue !== "pas_de_reponse") break;
    n++;
  }
  return n;
}

/** Une date et une heure sont-elles dans le futur (tolérance 5 min, comme la base) ? */
export function estAVenir(date: string, heure: string, maintenant: Date = new Date()): boolean {
  if (!date || !heure) return false;
  // Décalage de Paris à cette date : on compare via la représentation Paris de « maintenant »
  const m = dateHeureParis(new Date(maintenant.getTime() - 5 * 60_000));
  return `${date} ${heure}` >= `${m.date} ${m.heure}`;
}
