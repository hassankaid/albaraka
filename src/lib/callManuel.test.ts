import { describe, expect, it } from "vitest";
import { estAjouteALaMain, grouperClosers, verifierSaisie, versChampDate, versChampDateHeure, type SaisieCallManuel } from "./callManuel";

const closers = [
  { id: "a", full_name: "Alice", habituel: true },
  { id: "b", full_name: "Bob", habituel: false },
  { id: "c", full_name: "Chloé", habituel: true },
  { id: "d", full_name: "David", habituel: false },
];
const agenda = { cle: "pole-vente", nom: "Pôle vente", event_type: "PÔLE VENTE", duree_min: 45, closers: ["d", "c"] };

const base: SaisieCallManuel = {
  contactId: "x", nouveau: null, agenda: "pole-vente", quand: "2026-12-07T10:00", closer: "a", statut: "close", followUpLe: "",
};
const maintenant = new Date(2026, 11, 7, 12, 0);

describe("calls ajoutés à la main", () => {
  it("reconnaît le préfixe", () => {
    expect(estAjouteALaMain("manuel:123")).toBe(true);
    expect(estAjouteALaMain("agenda:123")).toBe(false);
    expect(estAjouteALaMain(null)).toBe(false);
  });

  it("met les closers de l'agenda en premier, dans l'ordre de l'agenda", () => {
    const g = grouperClosers(closers, agenda);
    expect(g.map((x) => x.closers.map((c) => c.id))).toEqual([["d", "c"], ["a"], ["b"]]);
    expect(g[0].titre).toContain("Pôle vente");
  });

  it("sans agenda : habituels puis autres", () => {
    expect(grouperClosers(closers, null).map((x) => x.closers.map((c) => c.id))).toEqual([["a", "c"], ["b", "d"]]);
  });

  it("formate les champs date", () => {
    expect(versChampDateHeure(new Date(2026, 0, 5, 9, 7))).toBe("2026-01-05T09:05");
    expect(versChampDate(new Date(2026, 0, 5, 9, 7))).toBe("2026-01-05");
  });

  it("accepte une saisie complète", () => {
    expect(verifierSaisie(base, maintenant)).toBeNull();
  });

  it("exige le nom et un moyen de contact pour un nouveau prospect", () => {
    expect(verifierSaisie({ ...base, contactId: null }, maintenant)).toMatch(/prospect/);
    expect(verifierSaisie({ ...base, contactId: null, nouveau: { nom: "", email: "", telephone: "06" } }, maintenant)).toMatch(/nom/);
    expect(verifierSaisie({ ...base, contactId: null, nouveau: { nom: "Zoé", email: "", telephone: "" } }, maintenant)).toMatch(/téléphone/);
    expect(verifierSaisie({ ...base, contactId: null, nouveau: { nom: "Zoé", email: "", telephone: "0600000000" } }, maintenant)).toBeNull();
  });

  it("refuse un résultat pour un call à venir", () => {
    expect(verifierSaisie({ ...base, quand: "2026-12-08T10:00" }, maintenant)).toMatch(/Planifié/);
    expect(verifierSaisie({ ...base, quand: "2026-12-08T10:00", statut: "planifie" }, maintenant)).toBeNull();
  });

  it("exige une date de relance pour un follow-up", () => {
    expect(verifierSaisie({ ...base, statut: "follow_up" }, maintenant)).toMatch(/relance/);
    expect(verifierSaisie({ ...base, statut: "follow_up", followUpLe: "2026-12-06" }, maintenant)).toMatch(/relance/);
    expect(verifierSaisie({ ...base, statut: "follow_up", followUpLe: "2026-12-07" }, maintenant)).toMatch(/heure/);
    expect(verifierSaisie({ ...base, statut: "follow_up", followUpLe: "2026-12-07", followUpHeure: "18:00" }, maintenant)).toBeNull();
  });
});
