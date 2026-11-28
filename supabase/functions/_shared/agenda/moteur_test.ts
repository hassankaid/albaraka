// deno test supabase/functions/_shared/agenda/moteur_test.ts
import { assert, assertEquals } from "https://deno.land/std@0.168.0/testing/asserts.ts";
import { creneauxDeLHote, plagesDuJour, type HoteCalcul, type ReglesCalcul } from "./calcul.ts";
import { heureLocale, instantLocal, jourDeSemaine } from "./fuseau.ts";
import { choisirHote, hotesMasques } from "./repartition.ts";

const PARIS = "Europe/Paris";
const t = (iso: string) => new Date(iso).getTime();
const hhmm = (ms: number) => {
  const m = heureLocale(ms, PARIS).minutes;
  return `${String(Math.floor(m / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`;
};

Deno.test("fuseau : heure de Paris, été comme hiver, et jour de semaine", () => {
  assertEquals(instantLocal("2026-11-29", 14 * 60, PARIS), t("2026-11-29T13:00:00Z")); // hiver UTC+1
  assertEquals(instantLocal("2026-07-05", 14 * 60, PARIS), t("2026-07-05T12:00:00Z")); // été UTC+2
  assertEquals(instantLocal("2026-10-25", 3 * 60, PARIS), t("2026-10-25T02:00:00Z")); // jour du passage à l'heure d'hiver
  assertEquals(jourDeSemaine("2026-11-29"), 7); // dimanche
  assertEquals(heureLocale(t("2026-11-29T13:00:00Z"), PARIS).date, "2026-11-29");
});

// Conférence : Sabrina le dimanche 14:00-20:30, 20 min, pas de 20, sans préavis, horizon 1 jour calendaire.
const conf: ReglesCalcul = { dureeMin: 20, intervalleMin: 20, pauseAvantMin: 0, pauseApresMin: 0, preavisMin: 0, horizonMin: 1440 };
const sabrina = (occupe: HoteCalcul["occupe"] = [], rendezVous: HoteCalcul["rendezVous"] = [], max: number | null = null): HoteCalcul => ({
  id: "sabrina",
  modele: { fuseau: PARIS, plages: [{ jour: 7, debut: "14:00", fin: "20:30" }], exceptions: [] },
  maxParJour: max,
  occupe,
  rendezVous,
});

Deno.test("conférence : le samedi à 22 h, tous les créneaux du dimanche (horizon 24 h glissantes)", () => {
  const samedi22h = t("2026-11-28T21:00:00Z");
  const c = creneauxDeLHote(sabrina(), conf, samedi22h);
  assertEquals(c.length, 19); // 14:00 → 20:00 (le dernier finit à 20:20, 20:20 déborderait)
  assertEquals(hhmm(c[0]), "14:00");
  assertEquals(hhmm(c[c.length - 1]), "20:00");
  // Le vendredi, dimanche est à plus de 24 h : rien.
  assertEquals(creneauxDeLHote(sabrina(), conf, t("2026-11-27T10:00:00Z")).length, 0);
});

Deno.test("conférence : le dimanche à 15:05, plus rien avant 15:20 (sans préavis)", () => {
  const c = creneauxDeLHote(sabrina(), conf, t("2026-11-29T14:05:00Z"));
  assertEquals(hhmm(c[0]), "15:20");
});

Deno.test("occupations : agenda perso et rendez-vous déjà pris bloquent, pauses comprises", () => {
  const occupe = [{ debut: t("2026-11-29T14:10:00Z"), fin: t("2026-11-29T14:30:00Z") }]; // 15:10-15:30 Paris
  const rdv = [{ debut: t("2026-11-29T16:00:00Z"), fin: t("2026-11-29T16:20:00Z") }]; // 17:00-17:20 Paris
  const c = creneauxDeLHote(sabrina(occupe, rdv), conf, t("2026-11-28T21:00:00Z")).map(hhmm);
  for (const h of ["15:00", "15:20", "17:00"]) assert(!c.includes(h), h);
  for (const h of ["14:40", "15:40", "16:40", "17:20"]) assert(c.includes(h), h);
  const avecPause = creneauxDeLHote(sabrina(occupe, rdv), { ...conf, pauseAvantMin: 10, pauseApresMin: 10 }, t("2026-11-28T21:00:00Z")).map(hhmm);
  assert(!avecPause.includes("16:40") && !avecPause.includes("17:20"), "pause autour du rendez-vous de 17:00");
});

Deno.test("plafond journalier et exception « indisponible »", () => {
  const rdv = [{ debut: t("2026-11-29T13:00:00Z"), fin: t("2026-11-29T13:20:00Z") }];
  assertEquals(creneauxDeLHote(sabrina([], rdv, 1), conf, t("2026-11-28T21:00:00Z")).length, 0);
  const conge: HoteCalcul = { ...sabrina(), modele: { ...sabrina().modele, exceptions: [{ date: "2026-11-29", type: "indisponible", debut: null, fin: null }] } };
  assertEquals(creneauxDeLHote(conge, conf, t("2026-11-28T21:00:00Z")).length, 0);
  assertEquals(plagesDuJour({ fuseau: PARIS, plages: [], exceptions: [{ date: "2026-11-30", type: "horaires", debut: "09:00", fin: "10:00" }] }, "2026-11-30"), [{ debut: 540, fin: 600 }]);
});

Deno.test("grille de départ comme Calendly : depuis le début de la plage (rediffusion de Sabrina, 09:30, pas de 20)", () => {
  const h: HoteCalcul = { id: "s", maxParJour: null, occupe: [], rendezVous: [], modele: { fuseau: PARIS, plages: [{ jour: 7, debut: "09:30", fin: "12:30" }], exceptions: [] } };
  const c = creneauxDeLHote(h, { ...conf, preavisMin: 180, horizonMin: 2880 }, t("2026-11-28T14:08:00Z")).map(hhmm);
  assertEquals(c.slice(0, 3), ["09:30", "09:50", "10:10"]);
  assertEquals(c[c.length - 1], "12:10"); // relevé chez Calendly le 28/11 : 9 créneaux de 09:30 à 12:10
  assertEquals(c.length, 9);
});

Deno.test("préavis de 3 h et pas de 15 min (agendas des tunnels)", () => {
  const hedi: HoteCalcul = {
    id: "hedi", maxParJour: null, occupe: [], rendezVous: [],
    modele: { fuseau: PARIS, plages: [1, 2, 3, 4, 5, 6].map((j) => ({ jour: j, debut: "09:00", fin: "17:00" })), exceptions: [] },
  };
  const regles: ReglesCalcul = { dureeMin: 45, intervalleMin: 15, pauseAvantMin: 0, pauseApresMin: 0, preavisMin: 180, horizonMin: 2880 };
  const lundi10h = t("2026-11-30T09:00:00Z");
  const c = creneauxDeLHote(hedi, regles, lundi10h);
  assertEquals(hhmm(c[0]), "13:00");
  // Horizon 48 h glissantes depuis lundi 10:00 → jusqu'à mercredi 10:00.
  assertEquals(new Set(c.map((x) => heureLocale(x, PARIS).date)).size, 3); // lundi, mardi, mercredi
  assertEquals(hhmm(c[c.length - 1]), "10:00");
});

Deno.test("répartition : priorité, puis le moins récemment servi, puis tirage", () => {
  const a = { id: "a", priorite: 2, dernierRdv: 1000, compte: 3 };
  const b = { id: "b", priorite: 2, dernierRdv: 500, compte: 5 };
  const c = { id: "c", priorite: 3, dernierRdv: 2000, compte: 9 };
  assertEquals(choisirHote([a, b, c], "disponibilite")!.id, "c");
  assertEquals(choisirHote([a, b], "disponibilite")!.id, "b");
  assertEquals(choisirHote([{ ...a, dernierRdv: null }, b], "disponibilite")!.id, "a"); // jamais servi = en premier
  const x = choisirHote([{ ...a, dernierRdv: 7 }, { ...b, dernierRdv: 7 }], "disponibilite", () => 0.99)!;
  assertEquals(x.id, "b");
  assertEquals(x.exAequo, ["a", "b"]);
  assertEquals(choisirHote([], "disponibilite"), null);
});

Deno.test("répartition égalité : le moins servi, l'hôte trop en avance est masqué", () => {
  const a = { id: "a", priorite: 4, dernierRdv: 1, compte: 6 };
  const b = { id: "b", priorite: 0, dernierRdv: 2, compte: 4 };
  assertEquals(choisirHote([a, b], "egalite")!.id, "b");
  assertEquals([...hotesMasques([a, b], "egalite", 2)], ["a"]);
  assertEquals(hotesMasques([a, b], "disponibilite").size, 0);
});

Deno.test("horizon comme Calendly (relevé le samedi 28/11 à 16:08, heure de Paris) : maintenant + horizon", () => {
  const maintenant = t("2026-11-28T15:08:00Z"); // 16:08 à Paris
  // Conférence (24 h) : le dimanche, Calendly s'arrêtait à 16:00.
  const c = creneauxDeLHote(sabrina(), conf, maintenant).map(hhmm);
  assertEquals(c[c.length - 1], "16:00");
  assertEquals(c.length, 7); // 14:00 → 16:00, exactement les 7 créneaux de Calendly
  // Pôle vente (48 h, 45 min, pas de 15) : le lundi, dernier créneau 16:00, pas 16:15.
  const hedi: HoteCalcul = { id: "h", maxParJour: null, occupe: [], rendezVous: [], modele: { fuseau: PARIS, plages: [{ jour: 1, debut: "09:00", fin: "17:00" }], exceptions: [] } };
  const pv = creneauxDeLHote(hedi, { dureeMin: 45, intervalleMin: 15, pauseAvantMin: 0, pauseApresMin: 0, preavisMin: 180, horizonMin: 2880 }, maintenant).map(hhmm);
  assertEquals(pv[pv.length - 1], "16:00");
  // Coaching (24 h) : samedi 20:30 proposé, dimanche 20:30 non.
  const coach: HoteCalcul = { id: "s", maxParJour: null, occupe: [], rendezVous: [], modele: { fuseau: PARIS, plages: [{ jour: 6, debut: "20:30", fin: "21:30" }, { jour: 7, debut: "20:30", fin: "21:30" }], exceptions: [] } };
  const co = creneauxDeLHote(coach, { dureeMin: 60, intervalleMin: 15, pauseAvantMin: 0, pauseApresMin: 0, preavisMin: 180, horizonMin: 1440 }, maintenant);
  assertEquals(co.map((x) => heureLocale(x, PARIS).date), ["2026-11-28"]);
});
