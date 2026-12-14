import { describe, expect, it } from "vitest";
import { dimancheAVenir, formatDateLabel } from "./conference";

// Date de secours des funnels (14/12/2026) : elle remplace la date du 30 août
// écrite en dur, qu'un prospect voyait si la base ne répondait pas.
describe("dimancheAVenir", () => {
  it("le dimanche avant 11h00 (Paris) : la conférence du jour", () => {
    expect(dimancheAVenir(new Date("2026-12-13T09:59:00Z"))).toBe("2026-12-13");
  });

  it("le dimanche à partir de 11h00 (Paris) : le dimanche suivant", () => {
    expect(dimancheAVenir(new Date("2026-12-13T10:00:00Z"))).toBe("2026-12-20");
  });

  it("en semaine : le dimanche qui vient", () => {
    expect(dimancheAVenir(new Date("2026-12-14T09:00:00Z"))).toBe("2026-12-20");
  });

  it("le samedi soir tard, déjà dimanche à Paris", () => {
    expect(dimancheAVenir(new Date("2026-12-19T23:30:00Z"))).toBe("2026-12-20");
  });

  it("à l'heure d'été (UTC+2)", () => {
    expect(dimancheAVenir(new Date("2026-08-30T08:30:00Z"))).toBe("2026-08-30");
    expect(dimancheAVenir(new Date("2026-08-30T09:00:00Z"))).toBe("2026-09-06");
  });

  it("par-dessus le changement d'année", () => {
    expect(dimancheAVenir(new Date("2026-12-28T09:00:00Z"))).toBe("2027-01-03");
  });

  it("donne une date lisible à 11h00", () => {
    expect(formatDateLabel(dimancheAVenir(new Date("2026-12-14T09:00:00Z")), "11:00:00"))
      .toBe("Dimanche 20 décembre 2026 à 11h00");
  });
});
