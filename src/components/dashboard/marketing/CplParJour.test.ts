import { describe, expect, it } from "vitest";
import { libelleJour, tableauCpl } from "./CplParJour";
import type { CplJour } from "@/hooks/useMarketingPerf";

const l = (jour: string, plateforme: CplJour["plateforme"], depense: number, leads: number, connu = true): CplJour =>
  ({ jour, plateforme, depense, leads, connu });

describe("coût par lead jour par jour", () => {
  const lignes = [
    l("2026-12-06", "snap", 161.39, 12), l("2026-12-06", "meta", 103.65, 15), l("2026-12-06", "autres", 0, 2),
    l("2026-12-07", "snap", 337.6, 30), l("2026-12-07", "meta", 129.08, 10), l("2026-12-07", "google", 39.92, 18),
    l("2026-12-08", "snap", 0, 28, false), l("2026-12-08", "meta", 0, 13, false),
  ];
  const t = tableauCpl(lignes);

  it("totalise les seuls jours connus", () => {
    const tot = t.totalPlateforme(null);
    expect(tot.leads).toBe(87);
    expect(tot.depense).toBeCloseTo(771.64, 2);
    expect(t.totalPlateforme("snap").leads).toBe(42);
    expect(t.enAttente).toBe(41);
  });

  it("un jour dont une plateforme manque n'est pas connu", () => {
    expect(t.totalJour("2026-12-07").connu).toBe(true);
    expect(t.totalJour("2026-12-08").connu).toBe(false);
    expect(t.totalJour("2026-12-07").depense).toBeCloseTo(506.6, 2);
  });

  it("nomme les deux dimanches", () => {
    expect(libelleJour("2026-12-06", "2026-12-13")).toBe("Dim. 06/12 (après la conf.)");
    expect(libelleJour("2026-12-13", "2026-12-13")).toBe("Dim. 13/12 (avant la conf.)");
    expect(libelleJour("2026-12-08", "2026-12-13")).toBe("Mar. 08/12");
  });
});
