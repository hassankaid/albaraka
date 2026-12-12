// ═══════════════════════════════════════════════════════════════════════════
// Prochain prélèvement chez Stripe ≠ prochaine échéance de la plateforme ?
//
// Pourquoi (12/12/2026) : une date changée au crayon sur une mensualité ne
// change que la ligne de la plateforme. Stripe garde son calendrier et prélève
// à l'ancienne date. Ce jour-là, trois échéanciers étaient dans ce cas : une
// relance Stripe prévue le lendemain, une autre deux jours plus tard, et un
// prélèvement le 25/12 alors que la plateforme l'annonçait pour mars.
//
// Fonctions pures (aucun appel réseau) : testées par ecart.test.ts.
// ═══════════════════════════════════════════════════════════════════════════

/** Ce qu'il faut savoir d'un abonnement Stripe pour dater son prochain prélèvement. */
export type AbonnementStripe = {
  id: string;
  status: string;
  trial_end: number | null;
  cancel_at: number | null;
  pause_collection: unknown;
  current_period_end: number | null;
  montant: number; // euros, par prélèvement
  /** Relance programmée d'une facture ouverte (abonnement en retard). */
  relance: { date: number; montant: number } | null;
};

export type ProchainPrelevement = { date: string; montant: number; relance: boolean };

const JOUR_MS = 24 * 3600 * 1000;
const TOLERANCE_JOURS = 2;

/** Date AAAA-MM-JJ d'un horodatage Stripe (secondes), en heure de Paris. */
export function jourParis(secondes: number): string {
  return new Date(secondes * 1000).toLocaleDateString("sv-SE", { timeZone: "Europe/Paris" });
}

/** Le prochain prélèvement que Stripe fera sur cet abonnement, ou null s'il n'en fera plus. */
export function prochainPrelevementStripe(a: AbonnementStripe): ProchainPrelevement | null {
  if (a.pause_collection) return null; // en pause : rien ne part, rien à comparer
  if (a.relance) return { date: jourParis(a.relance.date), montant: a.relance.montant, relance: true };
  const prochaine = a.status === "trialing" ? a.trial_end : a.current_period_end;
  if (!prochaine) return null;
  if (a.cancel_at && a.cancel_at <= prochaine) return null; // l'abonnement s'arrête avant
  return { date: jourParis(prochaine), montant: a.montant, relance: false };
}

function ecartJours(a: string, b: string): number {
  return Math.round((Date.parse(a) - Date.parse(b)) / JOUR_MS);
}

/**
 * Compare la prochaine échéance due de la plateforme au prochain prélèvement
 * Stripe. Renvoie « stripe_avant » (Stripe prélèvera plus tôt que prévu),
 * « stripe_apres » (plus tard), ou null si les deux concordent.
 *
 * Une mensualité « en retard » déjà échue que Stripe relance plus tard est
 * normale : c'est la relance d'un refus, pas un écart.
 */
export function ecartDeDate(
  plateforme: { due_date: string; status: string },
  stripe: ProchainPrelevement | null,
  aujourdHui: string,
): "stripe_avant" | "stripe_apres" | null {
  if (!stripe) return null; // l'absence de prélèvement est le rôle du premier contrôle
  const ecart = ecartJours(stripe.date, plateforme.due_date);
  if (Math.abs(ecart) <= TOLERANCE_JOURS) return null;
  const relanceDUnRefus = plateforme.status === "late" && plateforme.due_date <= aujourdHui && ecart > 0;
  if (relanceDUnRefus) return null;
  return ecart < 0 ? "stripe_avant" : "stripe_apres";
}
