import { describe, it, expect } from "vitest";
import { inscriptionsRetenues } from "./useStudentTracking";

const e = (formation_id: string, revoked_at: string | null, id = formation_id + (revoked_at ?? "")) => ({ id, formation_id, revoked_at });

describe("inscriptionsRetenues", () => {
  it("garde les seules inscriptions ouvertes quand il en reste une", () => {
    const r = inscriptionsRetenues([e("a", null), e("b", "2026-12-09T13:47:25Z")]);
    expect(r.retenues.map((x) => x.formation_id)).toEqual(["a"]);
    expect(r.acces_retire_le).toBeNull();
  });

  it("accès entièrement retiré : dernière inscription de chaque formation et date du retrait", () => {
    const r = inscriptionsRetenues([
      e("a", "2026-10-13T08:00:00Z"),
      e("a", "2026-12-09T13:47:25Z"),
      e("b", "2026-12-09T13:47:25Z"),
    ]);
    expect(r.retenues).toHaveLength(2);
    expect(r.retenues.find((x) => x.formation_id === "a")?.revoked_at).toBe("2026-12-09T13:47:25Z");
    expect(r.acces_retire_le).toBe("2026-12-09T13:47:25Z");
  });

  it("aucune inscription : rien, et pas d'accès retiré", () => {
    expect(inscriptionsRetenues([])).toEqual({ retenues: [], acces_retire_le: null });
  });
});
