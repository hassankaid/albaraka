// Lecture d'un abonnement chez Stripe pour controle-echeanciers (lecture seule).
import type { AbonnementStripe } from "./ecart.ts";

async function stripeGet(cle: string, chemin: string) {
  const res = await fetch(`https://api.stripe.com/v1/${chemin}`, { headers: { Authorization: `Bearer ${cle}` } });
  return res.ok ? await res.json() : null;
}

/** L'abonnement chez Stripe (avec la relance d'une éventuelle facture ouverte), ou null s'il est introuvable. */
export async function lireAbonnement(CLES: string[], subId: string): Promise<AbonnementStripe | null> {
  for (const cle of CLES) {
    const s = await stripeGet(cle, `subscriptions/${subId}`);
    if (!s) continue;
    // deno-lint-ignore no-explicit-any
    const items: any[] = s.items?.data ?? [];
    let relance: AbonnementStripe["relance"] = null;
    if (s.status === "past_due") {
      const ouvertes = await stripeGet(cle, `invoices?subscription=${subId}&status=open&limit=10`);
      // deno-lint-ignore no-explicit-any
      const prochaines = (ouvertes?.data ?? []).filter((f: any) => f.next_payment_attempt)
        // deno-lint-ignore no-explicit-any
        .sort((a: any, b: any) => a.next_payment_attempt - b.next_payment_attempt);
      if (prochaines[0]) relance = { date: prochaines[0].next_payment_attempt, montant: prochaines[0].amount_due / 100 };
    }
    return {
      id: s.id,
      status: s.status,
      trial_end: s.trial_end ?? null,
      cancel_at: s.cancel_at ?? null,
      pause_collection: s.pause_collection ?? null,
      current_period_end: items[0]?.current_period_end ?? s.current_period_end ?? null,
      montant: items.reduce((t, i) => t + (i.price?.unit_amount ?? 0) * (i.quantity ?? 1), 0) / 100,
      relance,
    };
  }
  return null; // introuvable avec les deux clés
}
