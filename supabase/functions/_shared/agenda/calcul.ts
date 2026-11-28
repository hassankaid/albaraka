/**
 * Moteur de créneaux (repris de Qamar, adapté le 28/11/2026) : module pur.
 * Il ne lit ni l'heure, ni la base, ni Google ; tout lui est donné. Le même
 * calcul sert à la page de réservation, à la réservation elle-même (recalcul
 * au moment de valider) et, plus tard, à l'aperçu des admins.
 *
 * Pour chaque hôte et chaque jour, un créneau est proposé si :
 * - il commence au début d'une plage du modèle d'horaires de l'hôte, puis tous
 *   les « pas » (comme Calendly : plage 09:30, pas de 20 → 09:30, 09:50…,
 *   vérifié le 28/11/2026 sur la rediffusion) ; l'exception du jour remplace la semaine ;
 * - il tient en entier dans la plage ;
 * - il commence après « maintenant + préavis » et au plus tard à
 *   « maintenant + horizon » (fenêtre glissante) : règle relevée chez Calendly
 *   le 28/11/2026 à 16:08, heure de Paris (conférence, rediffusion, pôle vente et
 *   coaching s'arrêtaient tous au créneau de 16:00 du lendemain ou surlendemain) ;
 * - il ne touche aucun moment occupé (agenda perso, rendez-vous déjà pris),
 *   pauses comprises avant et après ;
 * - l'hôte n'a pas atteint son maximum de rendez-vous ce jour-là.
 */

import { heureLocale, instantLocal, jourDeSemaine, lendemain } from "./fuseau.ts";

export type ModeleHoraires = {
  fuseau: string;
  plages: { jour: number; debut: string; fin: string }[];
  exceptions: { date: string; type: "indisponible" | "horaires"; debut: string | null; fin: string | null }[];
};

export type HoteCalcul = {
  id: string;
  modele: ModeleHoraires;
  maxParJour: number | null;
  /** Agenda perso (Google…) : instants en ms. */
  occupe: { debut: number; fin: number }[];
  /** Rendez-vous déjà pris (moteur interne et calls Calendly encore actifs). */
  rendezVous: { debut: number; fin: number }[];
};

export type ReglesCalcul = {
  dureeMin: number;
  intervalleMin: number;
  pauseAvantMin: number;
  pauseApresMin: number;
  preavisMin: number;
  horizonMin: number;
};

const enMinutes = (h: string) => Number(h.slice(0, 2)) * 60 + Number(h.slice(3, 5));

/** Les plages d'un jour donné pour un modèle, en minutes locales. */
export function plagesDuJour(modele: ModeleHoraires, date: string): { debut: number; fin: number }[] {
  const ex = modele.exceptions.filter((x) => x.date === date);
  if (ex.some((x) => x.type === "indisponible")) return [];
  const source = ex.length
    ? ex.map((x) => ({ debut: x.debut!, fin: x.fin! }))
    : modele.plages.filter((p) => p.jour === jourDeSemaine(date));
  return source
    .map((p) => ({ debut: enMinutes(p.debut), fin: enMinutes(p.fin) }))
    .filter((p) => p.fin > p.debut)
    .sort((a, b) => a.debut - b.debut);
}

/** Débuts de créneaux (instants UTC, ms) d'un hôte, de maintenant à l'horizon. */
export function creneauxDeLHote(h: HoteCalcul, regles: ReglesCalcul, maintenant: number): number[] {
  const tz = h.modele.fuseau;
  const pasAvant = maintenant + regles.preavisMin * 60000;
  const duree = regles.dureeMin * 60000;
  // Le nouveau rendez-vous doit laisser la pause AVANT lui (après l'occupation précédente)
  // et la pause APRÈS lui (avant l'occupation suivante).
  const bloques = [...h.occupe, ...h.rendezVous].map((o) => ({
    debut: o.debut - regles.pauseApresMin * 60000,
    fin: o.fin + regles.pauseAvantMin * 60000,
  }));
  const limite = maintenant + regles.horizonMin * 60000;
  const du = heureLocale(pasAvant, tz).date;
  const au = heureLocale(limite, tz).date;
  const sortie: number[] = [];

  for (let date = du; date <= au; date = lendemain(date)) {
    if (h.maxParJour !== null) {
      const pris = h.rendezVous.filter((r) => heureLocale(r.debut, tz).date === date).length;
      if (pris >= h.maxParJour) continue;
    }
    const vus = new Set<number>();
    for (const p of plagesDuJour(h.modele, date)) {
      for (let m = p.debut; m + regles.dureeMin <= p.fin; m += regles.intervalleMin) {
        const debut = instantLocal(date, m, tz);
        const fin = debut + duree;
        if (vus.has(debut) || debut < pasAvant || debut > limite) continue;
        if (bloques.some((b) => debut < b.fin && fin > b.debut)) continue;
        vus.add(debut);
        sortie.push(debut);
      }
    }
  }
  return sortie.sort((a, b) => a - b);
}
