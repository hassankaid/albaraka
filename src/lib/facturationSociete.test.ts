import { describe, expect, it } from "vitest";
import { lireFacturation, societeAImprimer } from "../../supabase/functions/generate-client-invoice/facturation";

describe("facturer une société", () => {
  it("nettoie la saisie", () => {
    expect(lireFacturation({ societe: "  MA   SOCIETE ", siret: "123 456 789 00012", tva: "fr 12 123456789" }))
      .toEqual({ societe: "MA SOCIETE", siret: "12345678900012", tva: "FR12123456789" });
    expect(lireFacturation({ societe: "Ma Société" })).toEqual({ societe: "Ma Société", siret: null, tva: null });
  });
  it("refuse une saisie fausse", () => {
    expect(() => lireFacturation({ societe: " " })).toThrow(/obligatoire/);
    expect(() => lireFacturation({ societe: "X", siret: "123" })).toThrow(/14 chiffres/);
    expect(() => lireFacturation({ societe: "X", tva: "12345" })).toThrow(/code du pays/);
  });
  it("facture la société sur les nouvelles factures, sans réécrire celles déjà émises", () => {
    const vente = { facturation_societe: "MA SOCIETE", facturation_siret: "12345678900012", facturation_tva: null };
    expect(societeAImprimer(vente, null)?.societe).toBe("MA SOCIETE");
    expect(societeAImprimer(vente, { client_name: "MA SOCIETE" })?.siret).toBe("12345678900012");
    expect(societeAImprimer(vente, { client_name: "JEANNE EXEMPLE" })).toBeNull();
    expect(societeAImprimer({ facturation_societe: null }, null)).toBeNull();
  });
});
