// Quand une échéance est-elle « En retard » ? Règle unique pour la page Paiements et la fiche de vente.
//
// Stripe prélève à l'heure de l'achat, plus une heure environ : une échéance du 26 peut passer le 26 à 22 h, ou le 27
// peu après minuit. L'écran comparait avec minuit sur l'ordinateur de l'utilisateur : à Dubaï, l'échéance devenait
// « En retard » dès 21 h heure de Paris, avant même que Stripe ne prélève (cas du 26/12/2026).

export interface EcheanceDatee {
  status: string;
  /** AAAA-MM-JJ */
  due_date: string;
  /** Abonnement Stripe qui prélèvera l'échéance ; null = rien de programmé. */
  stripe_subscription_id?: string | null;
}

/** Le jour (AAAA-MM-JJ) à Paris, quel que soit le fuseau de l'ordinateur. */
const jourParis = (d: Date) => d.toLocaleDateString("en-CA", { timeZone: "Europe/Paris" });

/**
 * Un refus de Stripe pose lui-même le statut « late » : le retard s'affiche alors tout de suite.
 * Sinon, une échéance en attente est en retard dès le lendemain, avec un jour de plus si Stripe doit la prélever.
 */
export function estEnRetard(p: EcheanceDatee, maintenant: Date = new Date()): boolean {
  if (p.status === "late") return true;
  if (p.status !== "pending") return false;
  const limite = new Date(`${p.due_date.slice(0, 10)}T12:00:00Z`);
  if (p.stripe_subscription_id) limite.setUTCDate(limite.getUTCDate() + 1);
  return jourParis(maintenant) > limite.toISOString().slice(0, 10);
}
