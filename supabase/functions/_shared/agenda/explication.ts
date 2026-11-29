/**
 * Pourquoi un hôte n'est pas libre à un instant donné (29/11/2026, retour de
 * Sabrina : « Hedi (occupé) » sans explication). Module pur, même ordre de
 * vérification que creneauxDeLHote : passé, horaires, grille, maximum du jour,
 * rendez-vous déjà pris, agenda perso.
 */
import { plagesDuJour, type HoteCalcul, type ReglesCalcul } from "./calcul.ts";
import { heureLocale } from "./fuseau.ts";

const hhmm = (m: number) => `${String(Math.floor(m / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`;
const JOURS = ["", "lundi", "mardi", "mercredi", "jeudi", "vendredi", "samedi", "dimanche"];

export type Explication =
  | { type: "passe" | "hors_horaires" | "hors_grille" | "maximum"; texte: string }
  | { type: "rendez_vous" | "agenda_perso"; texte: string; plages: { debut: number; fin: number }[] }
  | { type: "inconnu"; texte: string };

export function pourquoiPasLibre(h: HoteCalcul, r: ReglesCalcul, debut: number, maintenant: number): Explication {
  const tz = h.modele.fuseau;
  const fin = debut + r.dureeMin * 60000;
  const heure = (t: number) => hhmm(heureLocale(t, tz).minutes);
  if (debut < maintenant + r.preavisMin * 60000) return { type: "passe", texte: "créneau déjà passé" };

  const l = heureLocale(debut, tz);
  const plages = plagesDuJour(h.modele, l.date);
  const plage = plages.find((p) => l.minutes >= p.debut && l.minutes + r.dureeMin <= p.fin);
  if (!plage) {
    const horaires = plages.length ? plages.map((p) => `${hhmm(p.debut)}–${hhmm(p.fin)}`).join(", ") : "aucun horaire";
    return { type: "hors_horaires", texte: `hors de ses horaires (${JOURS[l.jour]} : ${horaires})` };
  }
  if ((l.minutes - plage.debut) % r.intervalleMin !== 0) {
    return { type: "hors_grille", texte: `hors de sa grille (créneaux toutes les ${r.intervalleMin} min depuis ${hhmm(plage.debut)})` };
  }
  if (h.maxParJour !== null && h.rendezVous.filter((x) => heureLocale(x.debut, tz).date === l.date).length >= h.maxParJour) {
    return { type: "maximum", texte: `maximum de ${h.maxParJour} rendez-vous atteint ce jour-là` };
  }
  const touche = (o: { debut: number; fin: number }) =>
    debut < o.fin + r.pauseAvantMin * 60000 && fin > o.debut - r.pauseApresMin * 60000;
  const rdv = h.rendezVous.filter(touche).sort((a, b) => a.debut - b.debut);
  if (rdv.length) {
    return { type: "rendez_vous", texte: rdv.map((x) => `RDV ${heure(x.debut)}–${heure(x.fin)}`).join(", "), plages: rdv };
  }
  const perso = h.occupe.filter(touche).sort((a, b) => a.debut - b.debut);
  if (perso.length) {
    return {
      type: "agenda_perso",
      texte: `occupé dans son agenda perso (${perso.map((x) => `${heure(x.debut)}–${heure(x.fin)}`).join(", ")})`,
      plages: perso,
    };
  }
  return { type: "inconnu", texte: "pas libre à cette heure" };
}
