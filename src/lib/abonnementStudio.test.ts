import { describe, expect, it } from "vitest";
import { aRegler, estActif, ligneAbonnement, peutEcrire } from "../../supabase/functions/_shared/abonnement_studio";

const sub = (extra = {}) => ({ id: "sub_a", status: "active", customer: "cus_1", current_period_end: 1800000000, cancel_at_period_end: false, ...extra });

describe("abonnement Studio", () => {
  it("un paiement refusé retire la version payante et se règle", () => {
    expect(estActif("past_due")).toBe(false);
    expect(aRegler("past_due")).toBe(true);
    expect(aRegler("unpaid")).toBe(true);
    expect(aRegler("canceled")).toBe(false);
    expect(aRegler("active")).toBe(false);
  });
  it("lit la fin de période aux deux endroits possibles", () => {
    const attendu = new Date(1800000000 * 1000).toISOString();
    expect(ligneAbonnement(sub(), "u", "live").fin_periode).toBe(attendu);
    expect(
      ligneAbonnement(sub({ current_period_end: undefined, items: { data: [{ current_period_end: 1800000000 }] } }), "u", "live").fin_periode,
    ).toBe(attendu);
  });
  it("le refus d'un ancien abonnement ne coupe pas le nouveau", () => {
    const ligne = { stripe_subscription_id: "sub_b", statut: "active", mode: "live" };
    expect(peutEcrire(ligne, ligneAbonnement(sub({ status: "past_due" }), "u", "live"))).toBe(false);
    expect(peutEcrire(ligne, ligneAbonnement(sub(), "u", "live"))).toBe(false);
    expect(peutEcrire({ ...ligne, statut: "canceled" }, ligneAbonnement(sub(), "u", "live"))).toBe(true);
  });
  it("écrit la première fois et sur le même abonnement", () => {
    expect(peutEcrire(null, ligneAbonnement(sub(), "u", "live"))).toBe(true);
    expect(peutEcrire({ stripe_subscription_id: "sub_a", statut: "active", mode: "live" }, ligneAbonnement(sub({ status: "past_due" }), "u", "live"))).toBe(true);
  });
});
