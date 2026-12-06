import { describe, expect, it } from "vitest";
import { dernierCompteRendu, STATUTS_RAPPEL } from "./RappelsPostConf";

const e = (statut: string, cree_le: string) => ({ statut, note: null, follow_up_le: null, cree_le, auteur: "Closer" });

describe("rappels post-conférence", () => {
  it("le dernier compte rendu ignore les essais sans réponse", () => {
    expect(dernierCompteRendu([e("pas_de_reponse", "1"), e("follow_up", "2"), e("pas_de_reponse", "3")])?.statut).toBe("follow_up");
  });
  it("aucun compte rendu tant qu'il n'y a que des essais", () => {
    expect(dernierCompteRendu([e("pas_de_reponse", "1")])).toBeNull();
    expect(dernierCompteRendu(undefined)).toBeNull();
  });
  it("propose les statuts des calls, plus « RDV pris »", () => {
    const valeurs = STATUTS_RAPPEL.map((s) => s.value);
    expect(valeurs).toContain("rdv_pris");
    expect(valeurs).toContain("follow_up");
    expect(valeurs).not.toContain("pas_de_reponse");
  });
});
