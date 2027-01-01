// Commissions d'une période au Dashboard Financier (remontée de Sidali, 01/01/2027).
//
// Règle unique : une commission compte dans le mois où le CLIENT a payé l'échéance,
// comme le CA collecté et comme les factures des collaborateurs. Avant, on additionnait
// les commissions versées dans le mois ET celles des ventes signées dans le mois : deux
// mois différents dans un même total, et la même commission comptée deux fois.

export interface CommissionPeriode {
  amount: number | null;
  status: string | null;
  payment_id: string | null;
}

/** Commissions des échéances encaissées dans la période ; `null` = tout l'historique. */
export function commissionsDeLaPeriode<C extends CommissionPeriode>(
  commissions: C[],
  encaissesDansLaPeriode: { id: string }[] | null,
): C[] {
  if (!encaissesDansLaPeriode) return commissions;
  const ids = new Set(encaissesDansLaPeriode.map((p) => p.id));
  return commissions.filter((c) => !!c.payment_id && ids.has(c.payment_id));
}

/** Total engagé (versé + restant à verser) ; les commissions annulées ne comptent pas. */
export function totauxCommissions(commissions: CommissionPeriode[]) {
  const somme = (statuts: string[]) =>
    commissions.filter((c) => statuts.includes(c.status ?? "")).reduce((t, c) => t + Number(c.amount || 0), 0);
  const versees = somme(["paid"]);
  const aVerser = somme(["due", "invoiced"]);
  return { total: versees + aVerser, versees, aVerser };
}
