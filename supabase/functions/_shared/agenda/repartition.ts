/**
 * Répartition des rendez-vous entre hôtes, alignée sur le round robin de
 * Calendly (repris de Qamar, 28/11/2026). Module pur : tout lui est donné,
 * y compris le tirage au sort.
 *
 * Mode « disponibilite » (Calendly : Maximize for availability, le réglage
 * actuel de tous les agendas Al Baraka)
 *   Parmi les hôtes libres sur le créneau choisi :
 *   1. la priorité la plus haute gagne (0 à 4) ;
 *   2. à priorité égale, celui qui a reçu un rendez-vous de cet agenda il y a
 *      le plus longtemps (jamais servi = servi en premier) ;
 *   3. s'il reste une égalité, tirage au sort.
 *
 * Mode « egalite » (Calendly : Optimize for equal distribution)
 *   Un hôte qui a `ecartMax` rendez-vous de plus que le moins servi est
 *   masqué. Parmi les hôtes libres et visibles : le moins servi, puis le plus
 *   anciennement servi, puis tirage au sort. La priorité n'y joue pas.
 */

export type Mode = "disponibilite" | "egalite";

export type Candidat = {
  id: string;
  /** 0 (très basse) à 4 (très haute). */
  priorite: number;
  /** Instant (ms) du dernier rendez-vous reçu sur cet agenda (hors annulés), null si jamais. */
  dernierRdv: number | null;
  /** Rendez-vous reçus sur la période de comptage (hors annulés). */
  compte: number;
};

export type Choix = { id: string; raison: string; exAequo: string[] };

/** Hôtes masqués en mode égalité. `tous` = tous les hôtes actifs de l'agenda. */
export function hotesMasques(tous: Candidat[], mode: Mode, ecartMax = 2): Set<string> {
  if (mode !== "egalite" || tous.length === 0) return new Set();
  const min = Math.min(...tous.map((c) => c.compte));
  return new Set(tous.filter((c) => c.compte - min >= ecartMax).map((c) => c.id));
}

const PRIORITES = ["très basse", "basse", "normale", "haute", "très haute"];

/** L'hôte qui reçoit le rendez-vous, parmi ceux qui sont libres sur le créneau. */
export function choisirHote(libres: Candidat[], mode: Mode, tirage: () => number = Math.random): Choix | null {
  if (libres.length === 0) return null;
  let groupe = libres;
  let raison: string;

  if (mode === "disponibilite") {
    const top = Math.max(...groupe.map((c) => c.priorite));
    const avant = groupe.length;
    groupe = groupe.filter((c) => c.priorite === top);
    raison = groupe.length < avant ? `priorité ${PRIORITES[top] ?? top}` : "";
  } else {
    const min = Math.min(...groupe.map((c) => c.compte));
    const avant = groupe.length;
    groupe = groupe.filter((c) => c.compte === min);
    raison = groupe.length < avant ? "le moins servi" : "";
  }

  if (groupe.length > 1) {
    const plusAncien = Math.min(...groupe.map((c) => c.dernierRdv ?? -Infinity));
    const avant = groupe.length;
    groupe = groupe.filter((c) => (c.dernierRdv ?? -Infinity) === plusAncien);
    if (groupe.length < avant) raison = raison ? `${raison}, puis son tour` : "son tour";
  }

  if (groupe.length > 1) {
    const exAequo = groupe.map((c) => c.id);
    const i = Math.min(groupe.length - 1, Math.floor(tirage() * groupe.length));
    return { id: groupe[i].id, raison: raison ? `${raison}, puis tirage au sort` : "tirage au sort", exAequo };
  }
  return { id: groupe[0].id, raison: raison || "seul libre", exAequo: [] };
}
