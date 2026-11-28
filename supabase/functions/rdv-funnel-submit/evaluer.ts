// Formulaire post-conférence v2 (cahier de Sidali, 28/11/2026) : validation
// d'une réponse et étape suivante. À part d'index.ts pour pouvoir être testé.

// Formulaire v2 : seuil de budget interne (cahier §3). Refus seulement si le
// budget de départ ET le budget mensuel sont tous deux en dessous.
const SEUIL_BUDGET_EUR = 250;
const MOTIVATIONS = new Set(["complement_revenu", "quitter_salariat", "hijra", "valeurs", "famille", "autre"]);

type ResultatReponse = { valeur: unknown; etape: string; statut?: "disqualified" | "qualified"; suite?: string } | { erreur: string };

/** Valide une réponse du formulaire v2 et calcule l'étape suivante. */
export function evaluerReponse(question: number, valeur: any): ResultatReponse {
  const choix = (ok: string[]) => (typeof valeur === "string" && ok.includes(valeur) ? valeur : null);
  switch (question) {
    case 1: { const v = choix(["oui", "non"]); if (!v) break; return { valeur: v, etape: v === "oui" ? "q2" : "q1_message" }; }
    case 2: {
      const l = Array.isArray(valeur?.choix) ? valeur.choix.filter((c: unknown) => typeof c === "string" && MOTIVATIONS.has(c)) : [];
      if (l.length === 0) break;
      const autre = l.includes("autre") ? String(valeur?.autre ?? "").trim().slice(0, 200) : null;
      if (l.includes("autre") && (!autre || autre.length < 2)) break;
      return { valeur: { choix: [...new Set(l)], autre }, etape: "q3" };
    }
    case 3: { const v = choix(["oui", "hesite", "non"]); if (!v) break; return v === "non" ? { valeur: v, etape: "fin_q3", statut: "disqualified" } : { valeur: v, etape: "q4" }; }
    case 4: { const v = choix(["oui", "non"]); if (!v) break; return v === "non" ? { valeur: v, etape: "fin_q4", statut: "disqualified" } : { valeur: v, etape: "q5" }; }
    case 5: { const v = choix(["oui", "non"]); if (!v) break; return { valeur: v, etape: v === "oui" ? "q6" : "q5_message" }; }
    case 6: {
      const d = Number(valeur?.depart), m = Number(valeur?.mensuel);
      if (!Number.isInteger(d) || !Number.isInteger(m) || d < 0 || m < 0 || d > 9_999_999 || m > 9_999_999) break;
      const refus = d < SEUIL_BUDGET_EUR && m < SEUIL_BUDGET_EUR;
      return refus
        ? { valeur: { depart: d, mensuel: m }, etape: "fin_budget", statut: "disqualified", suite: "refus" }
        : { valeur: { depart: d, mensuel: m }, etape: "q7", suite: "continuer" };
    }
    case 7: if (valeur === true) return { valeur: true, etape: "agenda", statut: "qualified" }; break;
  }
  return { erreur: "invalid_answer" };
}
