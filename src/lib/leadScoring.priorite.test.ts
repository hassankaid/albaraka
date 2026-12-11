import { describe, expect, it } from "vitest";
import { comparerFileArrivee, comparerOrdreAppel, infosScoring, meilleurProfil, peutVoirScoring, questionnaireComplet, repartition, reponsesCles } from "./leadScoring";

describe("score /100 : affichage", () => {
  it("résume la situation pro et le budget", () => {
    expect(reponsesCles({ q1: "salarie", q4: "500_1000", q2: "25_35" })).toBe("Salarié · 500 à 1 000 €");
    expect(reponsesCles(null)).toBeNull();
  });

  it("supprime l'alerte d'âge et rend le budget faible neutre", () => {
    const r = infosScoring(["age_hors_cible", "investissement_faible", "desalignement_humain"]);
    expect(r.alertes).toEqual(["⚠️ Refuse contact humain"]);
    expect(r.infos).toEqual(["Budget déclaré : moins de 500 €"]);
  });
});

const NOW = Date.parse("2026-10-28T12:00:00Z");

describe("ordre de la file d'appel", () => {
  it("un lead à qualifier oublié depuis plus de 14 jours passe après ceux de la semaine", () => {
    const oublie = { status: "a_qualifier", quiz_priorite: "A", created_at: "2026-05-12T10:00:00Z" };
    const recent = { status: "a_qualifier", quiz_priorite: "D", created_at: "2026-10-27T10:00:00Z" };
    expect([oublie, recent].sort((a, b) => comparerOrdreAppel(a, b, false, NOW))).toEqual([recent, oublie]);
  });

  const l = (status: string, quiz_priorite: string | null, created_at: string) => ({ status, quiz_priorite, created_at });

  it("les « Rappel demandé » passent devant tout le monde, le plus ancien en premier", () => {
    const leads = [
      l("a_qualifier", "A", "2026-10-28T09:00:00Z"),
      l("rappel_demande", "D", "2026-10-27T10:00:00Z"),
      l("a_relancer", "A", "2026-10-25T10:00:00Z"),
      l("rappel_demande", null, "2026-09-01T10:00:00Z"),
    ];
    const tries = [...leads].sort((a, b) => comparerOrdreAppel(a, b, false, NOW)).map((x) => `${x.status}/${x.created_at.slice(5, 10)}`);
    expect(tries).toEqual(["rappel_demande/09-01", "rappel_demande/10-27", "a_qualifier/10-28", "a_relancer/10-25"]);
  });

  it("à qualifier d'abord, de A à D puis non scoré, le plus ancien en premier", () => {
    const leads = [
      l("a_qualifier", "B", "2026-10-27T10:00:00Z"),
      l("perdu", "A", "2026-10-28T10:00:00Z"),
      l("a_qualifier", null, "2026-10-20T10:00:00Z"),
      l("a_qualifier", "A", "2026-10-28T09:00:00Z"),
      l("a_qualifier", "A", "2026-10-26T09:00:00Z"),
      l("a_relancer", "A", "2026-10-25T10:00:00Z"),
    ];
    const tries = [...leads].sort((a, b) => comparerOrdreAppel(a, b, false, Date.parse("2026-10-28T12:00:00Z"))).map((x) => `${x.status}/${x.quiz_priorite}/${x.created_at.slice(5, 10)}`);
    expect(tries).toEqual([
      "a_qualifier/A/10-26",
      "a_qualifier/A/10-28",
      "a_qualifier/B/10-27",
      "a_qualifier/null/10-20",
      "perdu/A/10-28",
      "a_relancer/A/10-25",
    ]);
  });

  it("à priorité égale, le réinscrit passe devant ; Jeu-Ven seulement si le réglage le demande", () => {
    const vieux = { status: "a_qualifier", quiz_priorite: "B", created_at: "2026-10-20T10:00:00Z" };
    const reinscrit = { status: "a_qualifier", quiz_priorite: "B", created_at: "2026-10-27T10:00:00Z", reinscrit_de: "x" };
    const jeuVen = { status: "a_qualifier", quiz_priorite: "B", created_at: "2026-10-23T10:00:00Z", signal_jeu_ven: true };
    expect([vieux, jeuVen, reinscrit].sort((a, b) => comparerOrdreAppel(a, b, false, NOW))).toEqual([reinscrit, vieux, jeuVen]);
    expect([vieux, jeuVen, reinscrit].sort((a, b) => comparerOrdreAppel(a, b, true, NOW))).toEqual([reinscrit, jeuVen, vieux]);
  });
});

describe("simulation de grille", () => {
  const points = { q1: { salarie: 60, etudiant: 10 }, q4: { "500_1000": 40, moins_500: 0 } };
  it("calcule le meilleur profil", () => {
    expect(meilleurProfil(points)).toBe(100);
  });
  it("répartit les réponses complètes selon les seuils, ignore les incomplètes", () => {
    const r = repartition(
      [{ q1: "salarie", q4: "500_1000" }, { q1: "salarie", q4: "moins_500" }, { q1: "etudiant", q4: "moins_500" }, { q1: "salarie" }],
      points,
      [90, 50, 20],
    );
    expect(r).toEqual({ A: 1, B: 1, C: 0, D: 1 });
  });
});

describe("file d'arrivée : du plus ancien au plus récent (11/12/2026)", () => {
  it("rappels d'abord, puis tout le reste du plus ancien au plus récent, sans regarder statut ni priorité", () => {
    const leads = [
      { id: "traite-vieux", status: "contacte", created_at: "2026-11-01T10:00:00Z" },
      { id: "recent-A", status: "a_qualifier", quiz_priorite: "A", created_at: "2026-12-11T09:00:00Z" },
      { id: "ancien-D", status: "a_qualifier", quiz_priorite: "D", created_at: "2026-12-09T09:00:00Z" },
      { id: "rappel", status: "rappel_demande", created_at: "2026-12-10T09:00:00Z" },
      { id: "oublie", status: "a_qualifier", created_at: "2026-11-20T09:00:00Z" },
      { id: "traite-recent", status: "contacte", created_at: "2026-12-10T10:00:00Z" },
    ];
    const ordre = [...leads].sort(comparerFileArrivee).map((l) => l.id);
    expect(ordre).toEqual(["rappel", "traite-vieux", "oublie", "ancien-D", "traite-recent", "recent-A"]);
  });
});

describe("qui voit le scoring", () => {
  it("CEO, agence et accès ouvert par le CEO ; pas les autres coachs, setters ni apporteurs", () => {
    expect(peutVoirScoring({ role: "ceo" })).toBe(true);
    expect(peutVoirScoring({ role: "agence" })).toBe(true);
    expect(peutVoirScoring({ role: "collaborateur", voit_scoring: true })).toBe(true);
    expect(peutVoirScoring({ role: "collaborateur", is_coach: true } as never)).toBe(false);
    expect(peutVoirScoring({ role: "collaborateur", voit_scoring: false })).toBe(false);
    expect(peutVoirScoring({ role: "apporteur" })).toBe(false);
    expect(peutVoirScoring(null)).toBe(false);
  });
  it("questionnaire complet = les 7 réponses", () => {
    expect(questionnaireComplet({ q1: "a" })).toBe(false);
    expect(questionnaireComplet(null)).toBe(false);
  });
});
