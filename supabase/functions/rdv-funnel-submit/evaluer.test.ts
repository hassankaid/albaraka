import { assertEquals } from "jsr:@std/assert@1";
import { evaluerReponse } from "./evaluer.ts";

Deno.test("Q1 non → message, pas de disqualification", () => {
  assertEquals(evaluerReponse(1, "non"), { valeur: "non", etape: "q1_message" });
});
Deno.test("Q3 hésite → continue ; non → fin sans relance", () => {
  assertEquals((evaluerReponse(3, "hesite") as any).etape, "q4");
  assertEquals((evaluerReponse(3, "non") as any).statut, "disqualified");
});
Deno.test("Q6 : refus seulement si les deux budgets sont sous le seuil", () => {
  assertEquals((evaluerReponse(6, { depart: 100, mensuel: 249 }) as any).suite, "refus");
  assertEquals((evaluerReponse(6, { depart: 250, mensuel: 0 }) as any).suite, "continuer");
  assertEquals((evaluerReponse(6, { depart: 0, mensuel: 300 }) as any).suite, "continuer");
  assertEquals("erreur" in evaluerReponse(6, { depart: -1, mensuel: 300 }), true);
});
Deno.test("Q2 : « Autre » exige un texte", () => {
  assertEquals("erreur" in evaluerReponse(2, { choix: ["autre"], autre: "" }), true);
  assertEquals((evaluerReponse(2, { choix: ["hijra", "autre"], autre: "Mes enfants" }) as any).etape, "q3");
});
Deno.test("Q7 : la case cochée qualifie", () => {
  assertEquals((evaluerReponse(7, true) as any).statut, "qualified");
  assertEquals("erreur" in evaluerReponse(7, false), true);
});
