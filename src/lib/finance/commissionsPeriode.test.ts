import { describe, expect, it } from "vitest";
import { commissionsDeLaPeriode, totauxCommissions } from "./commissionsPeriode";

// Novembre : payé par le client en novembre, versé au collaborateur en décembre.
const nov = { id: "n", payment_id: "p-nov", amount: 14920.24, status: "paid" };
// Décembre : vente ancienne et vente neuve, encaissées en décembre, versées en janvier.
const decAncienne = { id: "a", payment_id: "p-dec1", amount: 6255.81, status: "paid" };
const decNeuve = { id: "b", payment_id: "p-dec2", amount: 9763.01, status: "paid" };
const decAVerser = { id: "c", payment_id: "p-dec3", amount: 16.67, status: "invoiced" };
const annulee = { id: "d", payment_id: "p-dec3", amount: 500, status: "cancelled" };
const sansEcheance = { id: "e", payment_id: null, amount: 99, status: "paid" };
const toutes = [nov, decAncienne, decNeuve, decAVerser, annulee, sansEcheance];
const decembre = [{ id: "p-dec1" }, { id: "p-dec2" }, { id: "p-dec3" }];

describe("commissions de la période", () => {
  it("retient les échéances encaissées dans le mois, pas celles versées dans le mois", () => {
    expect(commissionsDeLaPeriode(toutes, decembre).map((c) => c.id)).toEqual(["a", "b", "c", "d"]);
    expect(commissionsDeLaPeriode(toutes, [{ id: "p-nov" }]).map((c) => c.id)).toEqual(["n"]);
  });

  it("redonne le total des factures du mois, annulées exclues", () => {
    const t = totauxCommissions(commissionsDeLaPeriode(toutes, decembre));
    expect(t.total).toBeCloseTo(16035.49, 2);
    expect(t.versees).toBeCloseTo(16018.82, 2);
    expect(t.aVerser).toBeCloseTo(16.67, 2);
  });

  it("garde tout l'historique sans période", () => {
    expect(commissionsDeLaPeriode(toutes, null)).toHaveLength(toutes.length);
  });

  it("aucun encaissement : aucune commission", () => {
    expect(totauxCommissions(commissionsDeLaPeriode(toutes, [])).total).toBe(0);
  });
});
