import { describe, expect, it } from "vitest";
import { rechargePayee } from "../../../supabase/functions/_shared/abonnement_studio";
import { construireRappel, LIEN_RECHARGE } from "../../../supabase/functions/studio-rappel-recharge/email";
import { finProche } from "@/components/studio/QuotaStudio";

const session = (x: Record<string, unknown> = {}) => ({
  id: "cs_live_1", mode: "payment", payment_status: "paid", amount_total: 1000, livemode: true, payment_intent: "pi_1",
  metadata: { usage: "studio_recharge", user_id: "u1" }, customer_details: { email: "a@b.fr", name: "Yasmine B" }, ...x,
});

describe("recharge Studio", () => {
  it("lit une recharge payée", () => {
    expect(rechargePayee(session())).toMatchObject({ p_user_id: "u1", p_mode: "live", p_session: "cs_live_1", p_payment_intent: "pi_1", p_montant: 10 });
    expect(rechargePayee(session({ livemode: false }))?.p_mode).toBe("test");
  });

  it.each([
    ["pas payée", { payment_status: "unpaid" }],
    ["abonnement", { mode: "subscription" }],
    ["autre achat", { metadata: { source: "bon_commande", user_id: "u1" } }],
    ["sans élève", { metadata: { usage: "studio_recharge" } }],
    ["gratuite", { amount_total: 0 }],
  ])("refuse une session %s", (_n, x) => expect(rechargePayee(session(x))).toBeNull());

  it("rappel : date de fin à Paris, lien et aucun prélèvement", () => {
    const m = construireRappel({ nom: "YASMINE BELLA", fin: "2027-02-04T23:30:00Z" });
    expect(m.sujet).toBe("Ton Studio AL BARAKA se termine le vendredi 5 février");
    expect(m.texte).toContain("Salamou ‘alaykoum Yasmine,");
    expect(m.texte).toContain("Rien ne sera prélevé automatiquement");
    expect(m.html).toContain(LIEN_RECHARGE);
  });

  it("bandeau : n'alerte que dans les 3 derniers jours", () => {
    const q = (fin_acces: string | null) => ({ ouvert: true, abonne: true, limite: 5, utilisees: 0, restantes: 5, fin_acces });
    const le = new Date("2027-02-01T10:00:00Z");
    expect(finProche(q("2027-02-04T10:00:00Z"), le)).toBe("4 février");
    expect(finProche(q("2027-02-05T10:00:00Z"), le)).toBeNull();
    expect(finProche(q(null), le)).toBeNull();
  });
});
