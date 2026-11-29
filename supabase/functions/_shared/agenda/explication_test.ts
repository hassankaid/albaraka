// deno test supabase/functions/_shared/agenda/explication_test.ts
import { assertEquals } from "https://deno.land/std@0.168.0/testing/asserts.ts";
import { creneauxDeLHote, type HoteCalcul, type ReglesCalcul } from "./calcul.ts";
import { pourquoiPasLibre } from "./explication.ts";

const PARIS = "Europe/Paris";
const t = (iso: string) => new Date(iso).getTime();
const conf: ReglesCalcul = { dureeMin: 20, intervalleMin: 20, pauseAvantMin: 0, pauseApresMin: 0, preavisMin: 0, horizonMin: 1440 };
const maintenant = t("2026-11-29T14:03:00Z"); // 15:03 à Paris
// Hedi le 29/11 : conférence le dimanche 14:00-17:00, RDV avancé à 15:35 dans son Google Agenda, RDV à 16:00.
const hedi = (x: Partial<HoteCalcul> = {}): HoteCalcul => ({
  id: "hedi",
  modele: { fuseau: PARIS, plages: [{ jour: 7, debut: "14:00", fin: "17:00" }], exceptions: [] },
  maxParJour: null,
  occupe: [],
  rendezVous: [
    { debut: t("2026-11-29T14:35:00Z"), fin: t("2026-11-29T14:55:00Z") },
    { debut: t("2026-11-29T15:00:00Z"), fin: t("2026-11-29T15:20:00Z") },
  ],
  ...x,
});

Deno.test("le cas de Sabrina : Hedi pris à 15:40 par son RDV de 15:35, libre à 16:20", () => {
  const e = pourquoiPasLibre(hedi(), conf, t("2026-11-29T14:40:00Z"), maintenant);
  assertEquals(e.type, "rendez_vous");
  assertEquals(e.texte, "RDV 15:35–15:55");
  const libres = creneauxDeLHote(hedi(), conf, maintenant);
  assertEquals(new Date(libres.find((x) => x > t("2026-11-29T14:40:00Z"))!).toISOString(), "2026-11-29T15:20:00.000Z");
});

Deno.test("hors horaires, hors grille, maximum, agenda perso, passé", () => {
  assertEquals(pourquoiPasLibre(hedi(), conf, t("2026-11-29T16:40:00Z"), maintenant).texte, "hors de ses horaires (dimanche : 14:00–17:00)");
  assertEquals(pourquoiPasLibre(hedi(), conf, t("2026-11-30T16:40:00Z"), maintenant).texte, "hors de ses horaires (lundi : aucun horaire)");
  assertEquals(pourquoiPasLibre(hedi(), conf, t("2026-11-29T14:45:00Z"), maintenant).type, "hors_grille");
  assertEquals(pourquoiPasLibre(hedi({ maxParJour: 2 }), conf, t("2026-11-29T15:40:00Z"), maintenant).type, "maximum");
  const perso = pourquoiPasLibre(hedi({ rendezVous: [], occupe: [{ debut: t("2026-11-29T15:30:00Z"), fin: t("2026-11-29T16:00:00Z") }] }), conf, t("2026-11-29T15:40:00Z"), maintenant);
  assertEquals(perso.texte, "occupé dans son agenda perso (16:30–17:00)");
  assertEquals(pourquoiPasLibre(hedi(), conf, t("2026-11-29T13:40:00Z"), maintenant).type, "passe");
});
