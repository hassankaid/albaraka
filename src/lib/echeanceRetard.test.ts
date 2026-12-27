import { describe, expect, it } from "vitest";
import { estEnRetard } from "./echeanceRetard";

const stripe = { status: "pending", due_date: "2026-12-26", stripe_subscription_id: "sub_1" };
const sansStripe = { ...stripe, stripe_subscription_id: null };
const a = (iso: string) => new Date(iso);

describe("estEnRetard", () => {
  it("reste en attente le soir même, quand il est déjà minuit passé à Dubaï", () => {
    expect(estEnRetard(stripe, a("2026-12-26T21:30:00+01:00"))).toBe(false);
    expect(estEnRetard(sansStripe, a("2026-12-26T21:30:00+01:00"))).toBe(false);
  });
  it("laisse à Stripe jusqu'au lendemain soir, heure de Paris", () => {
    expect(estEnRetard(stripe, a("2026-12-27T00:30:00+01:00"))).toBe(false);
    expect(estEnRetard(stripe, a("2026-12-27T23:59:00+01:00"))).toBe(false);
    expect(estEnRetard(stripe, a("2026-12-28T00:01:00+01:00"))).toBe(true);
  });
  it("sans prélèvement Stripe, le retard commence dès le lendemain", () => {
    expect(estEnRetard(sansStripe, a("2026-12-27T00:01:00+01:00"))).toBe(true);
  });
  it("un refus de Stripe (late) est en retard tout de suite, une échéance réglée ou perdue jamais", () => {
    expect(estEnRetard({ ...stripe, status: "late" }, a("2026-12-26T10:00:00+01:00"))).toBe(true);
    for (const status of ["paid", "lost", "cancelled"]) expect(estEnRetard({ ...stripe, status }, a("2027-02-01T10:00:00+01:00"))).toBe(false);
  });
  it("passe la fin d'année et le changement d'heure", () => {
    expect(estEnRetard({ ...stripe, due_date: "2026-12-31" }, a("2027-01-01T23:00:00+01:00"))).toBe(false);
    expect(estEnRetard({ ...stripe, due_date: "2026-12-31" }, a("2027-01-02T00:01:00+01:00"))).toBe(true);
    expect(estEnRetard({ ...stripe, due_date: "2027-03-27" }, a("2027-03-28T23:30:00+02:00"))).toBe(false);
  });
});
