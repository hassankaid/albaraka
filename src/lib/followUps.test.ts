import { describe, expect, it } from "vitest";
import {
  ajouterJours, avecSuite, dateHeureParis, echeance, estAVenir, heureDeBase, issuesPossibles, libelleQuand,
  pasDeReponseDaffilee, raccourcis,
} from "./followUps";

// 08/12/2026 à 14 h 00 à Paris (UTC+1 en hiver)
const MAINTENANT = new Date("2026-12-08T13:00:00Z");

describe("follow-up : date et heure (08/12/2026)", () => {
  it("date et heure à Paris", () => {
    expect(dateHeureParis("2026-12-08T13:00:00Z")).toEqual({ date: "2026-12-08", heure: "14:00" });
    expect(dateHeureParis("2026-12-08T23:30:00Z")).toEqual({ date: "2026-12-09", heure: "00:30" });
    expect(dateHeureParis("2026-07-01T08:00:00Z").heure).toBe("10:00"); // heure d'été
  });

  it("ajouter des jours, y compris en changeant de mois", () => {
    expect(ajouterJours("2026-12-30", 3)).toBe("2027-01-02");
    expect(ajouterJours("2026-12-08", -1)).toBe("2026-12-07");
  });

  it("échéance : l'heure compte le jour même", () => {
    expect(echeance({ prevu_le: null, heure_precisee: true }, MAINTENANT)).toBe("a_dater");
    expect(echeance({ prevu_le: "2026-12-07T09:00:00Z", heure_precisee: true }, MAINTENANT)).toBe("retard");
    expect(echeance({ prevu_le: "2026-12-08T15:00:00Z", heure_precisee: true }, MAINTENANT)).toBe("aujourdhui");
    expect(echeance({ prevu_le: "2026-12-08T09:00:00Z", heure_precisee: true }, MAINTENANT)).toBe("retard");
    expect(echeance({ prevu_le: "2026-12-08T09:00:00Z", heure_precisee: false }, MAINTENANT)).toBe("aujourdhui");
    expect(echeance({ prevu_le: "2026-12-10T09:00:00Z", heure_precisee: true }, MAINTENANT)).toBe("a_venir");
  });

  it("libellé : aujourd'hui, demain, jour de la semaine, heure à préciser", () => {
    expect(libelleQuand({ prevu_le: "2026-12-08T13:30:00Z", heure_precisee: true }, MAINTENANT)).toBe("Aujourd'hui à 14h30");
    expect(libelleQuand({ prevu_le: "2026-12-09T08:00:00Z", heure_precisee: true }, MAINTENANT)).toBe("Demain à 09h00");
    expect(libelleQuand({ prevu_le: "2026-12-15T17:00:00Z", heure_precisee: true }, MAINTENANT)).toBe("Mar. 15/12 à 18h00");
    expect(libelleQuand({ prevu_le: "2026-12-15T09:00:00Z", heure_precisee: false }, MAINTENANT)).toBe("Mar. 15/12 (heure à préciser)");
    expect(libelleQuand({ prevu_le: null, heure_precisee: true }, MAINTENANT)).toBe("Date à fixer");
  });

  it("raccourcis : demain même heure, 2 jours, 1 semaine", () => {
    const base = heureDeBase("2026-12-08T13:30:00Z", true, MAINTENANT);
    expect(base).toEqual({ date: "2026-12-08", heure: "14:30" });
    expect(raccourcis(base).map((r) => `${r.date} ${r.heure}`)).toEqual(["2026-12-09 14:30", "2026-12-10 14:30", "2026-12-15 14:30"]);
    // sans heure connue : l'heure actuelle arrondie au quart d'heure suivant
    expect(heureDeBase(null, false, new Date("2026-12-08T13:07:00Z")).heure).toBe("14:15");
  });

  it("une date doit être à venir", () => {
    expect(estAVenir("2026-12-08", "14:30", MAINTENANT)).toBe(true);
    expect(estAVenir("2026-12-08", "13:00", MAINTENANT)).toBe(false);
    expect(estAVenir("2026-12-09", "08:00", MAINTENANT)).toBe(true);
    expect(estAVenir("", "08:00", MAINTENANT)).toBe(false);
  });

  it("issues proposées selon l'origine, et celles qui demandent un suivant", () => {
    expect(issuesPossibles("call")).toContain("close");
    expect(issuesPossibles("call")).not.toContain("rdv_pris");
    expect(issuesPossibles("lead")).toContain("rdv_pris");
    expect(issuesPossibles("lead")).not.toContain("close");
    expect(avecSuite("pas_de_reponse")).toBe(true);
    expect(avecSuite("nouveau_follow_up")).toBe(true);
    expect(avecSuite("close")).toBe(false);
  });

  it("« Pas de réponse » d'affilée : on s'arrête au premier autre résultat", () => {
    expect(pasDeReponseDaffilee([
      { issue: "pas_de_reponse", fait_le: "2026-12-07T10:00:00Z" },
      { issue: "pas_de_reponse", fait_le: "2026-12-05T10:00:00Z" },
      { issue: "nouveau_follow_up", fait_le: "2026-12-03T10:00:00Z" },
      { issue: "pas_de_reponse", fait_le: "2026-12-01T10:00:00Z" },
    ])).toBe(2);
    expect(pasDeReponseDaffilee([])).toBe(0);
  });
});

import { calculerStatsFollowUps, tauxClosingFollowUp } from "@/components/dashboard/sales/StatsFollowUps";

describe("stats follow-up (08/12/2026)", () => {
  it("taux de closing en follow-up à part, sans compter les « pas de réponse »", () => {
    const { total, lignes } = calculerStatsFollowUps(
      [
        { responsable_id: "s", issue: "close" }, { responsable_id: "s", issue: "non_close" },
        { responsable_id: "s", issue: "pas_de_reponse" }, { responsable_id: "s", issue: "remplace" },
        { responsable_id: "h", issue: "pas_interesse" },
      ],
      [{ responsable_id: "h", prevu_le: "2026-12-01T10:00:00Z", heure_precisee: true }],
      new Map([["s", "Closer A"], ["h", "Closer B"]]),
      MAINTENANT,
    );
    expect(total).toMatchObject({ faits: 4, closes: 1, decides: 3, sansReponse: 1, ouverts: 1, enRetard: 1 });
    expect(lignes[0]).toMatchObject({ nom: "Closer A", faits: 3, closes: 1, decides: 2 });
    expect(tauxClosingFollowUp(1, 2)).toBe(50);
    expect(tauxClosingFollowUp(0, 0)).toBeNull();
  });
});


describe("issue « Injoignable » (16/12/2026)", () => {
  it("proposée sur tous les follow-up, sans date suivante", () => {
    for (const o of ["call", "lead", "suivi", "postconf"] as const) expect(issuesPossibles(o)).toContain("injoignable");
    expect(avecSuite("injoignable")).toBe(false);
  });
  it("comptée à part, hors du taux de closing", () => {
    const { total } = calculerStatsFollowUps(
      [{ responsable_id: "h", issue: "close" }, { responsable_id: "h", issue: "injoignable" }, { responsable_id: "h", issue: "injoignable" }],
      [], new Map([["h", "Closer B"]]), MAINTENANT,
    );
    expect(total).toMatchObject({ faits: 3, closes: 1, decides: 1, injoignables: 2 });
    expect(tauxClosingFollowUp(total.closes, total.decides)).toBe(100);
  });
});
