import { describe, expect, it } from "vitest";
import { callsDeplaces } from "./callsDeplaces";

const call = (id: string, o: Partial<{ status: string; canceled_at: string; created_at: string; rescheduled_from: string }>) =>
  ({ id, status: "planifie", canceled_at: null, created_at: "2026-11-01T10:00:00Z", rescheduled_from: null, ...o });

describe("callsDeplaces", () => {
  it("déplacement (nouveau call créé dans la minute de l'annulation) → Déplacé", () => {
    const m = callsDeplaces([
      call("a", { status: "annule", canceled_at: "2026-11-28T17:30:44Z" }),
      call("b", { created_at: "2026-11-28T17:30:45Z", rescheduled_from: "a" }),
    ]);
    expect(m.get("a")?.id).toBe("b");
  });
  it("annulé puis repris deux jours plus tard → reste Annulé", () => {
    const m = callsDeplaces([
      call("a", { status: "annule", canceled_at: "2026-09-18T17:40:24Z" }),
      call("b", { created_at: "2026-09-20T08:49:14Z", rescheduled_from: "a" }),
    ]);
    expect(m.size).toBe(0);
  });
  it("le nouveau call annulé à son tour : le premier reste Déplacé, le second Annulé", () => {
    const m = callsDeplaces([
      call("a", { status: "annule", canceled_at: "2026-11-28T17:30:44Z" }),
      call("b", { status: "annule", canceled_at: "2026-11-28T17:45:00Z", created_at: "2026-11-28T17:30:45Z", rescheduled_from: "a" }),
    ]);
    expect([...m.keys()]).toEqual(["a"]);
  });
});
