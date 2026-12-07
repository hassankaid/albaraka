import { describe, expect, it } from "vitest";
import { callPrincipal, regrouperParPersonne, resumeHistorique } from "./callsParPersonne";

const c = (id: string, contact: string | null, status: string, le: string, lead: string | null = null) => ({
  id, contact_id: contact, lead_id: lead, status, scheduled_at: le, created_at: le,
});

describe("calls regroupés par personne", () => {
  it("un déplacement en chaîne ne laisse qu'une ligne : le call non annulé", () => {
    const calls = [
      c("1", "p", "annule", "2026-11-29T13:20:00Z"),
      c("2", "p", "annule", "2026-11-29T14:35:00Z"),
      c("3", "p", "annule", "2026-11-29T17:30:00Z"),
      c("4", "p", "non_close", "2026-11-30T13:00:00Z"),
    ];
    const g = regrouperParPersonne(calls);
    expect(g).toHaveLength(1);
    expect(g[0].principal.id).toBe("4");
    expect(g[0].tous.map((x) => x.id)).toEqual(["4", "3", "2", "1"]);
  });

  it("un call à venir passe devant un no-show", () => {
    expect(callPrincipal([c("a", "p", "no_show", "2026-12-06T16:00:00Z"), c("b", "p", "planifie", "2026-12-09T16:00:00Z")]).id).toBe("b");
  });

  it("tout annulé : le plus récent", () => {
    expect(callPrincipal([c("a", "p", "annule", "2026-12-01T10:00:00Z"), c("b", "p", "annule", "2026-12-02T10:00:00Z")]).id).toBe("b");
  });

  it("une ligne par personne, même avec deux leads différents", () => {
    const g = regrouperParPersonne([c("a", "p", "no_show", "2026-12-01T10:00:00Z", "L1"), c("b", "p", "close", "2026-12-03T10:00:00Z", "L2")]);
    expect(g).toHaveLength(1);
    expect(g[0].principal.id).toBe("b");
  });

  it("sans fiche contact : regroupé par lead, sinon seul", () => {
    const g = regrouperParPersonne([
      c("a", null, "no_show", "2026-12-01T10:00:00Z", "L1"),
      c("b", null, "planifie", "2026-12-03T10:00:00Z", "L1"),
      c("x", null, "planifie", "2026-12-02T10:00:00Z"),
    ]);
    expect(g.map((x) => x.principal.id)).toEqual(["b", "x"]);
  });

  it("lignes triées du plus récent au plus ancien", () => {
    const g = regrouperParPersonne([c("a", "p", "close", "2026-12-01T10:00:00Z"), c("b", "q", "planifie", "2026-12-05T10:00:00Z")]);
    expect(g.map((x) => x.principal.id)).toEqual(["b", "a"]);
  });

  it("résumé de l'historique", () => {
    expect(resumeHistorique(1, 0, 0)).toBeNull();
    expect(resumeHistorique(1, 2, 0)).toBe("déplacé 2×");
    expect(resumeHistorique(5, 0, 4)).toBe("déplacé 4×");
    expect(resumeHistorique(3, 0, 1)).toBe("2 RDV · déplacé 1×");
    expect(resumeHistorique(2, 0, 0)).toBe("2 RDV");
  });
});
