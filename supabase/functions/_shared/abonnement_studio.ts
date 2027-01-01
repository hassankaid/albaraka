// Abonnement Studio : règles communes à studio-abonnement (écran de l'élève) et à
// stripe-webhook (paiement passé ou refusé). Aucun accès réseau ici : testé par vitest.

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type AboStripe = Record<string, any>;

export interface LigneAbonnement {
  user_id: string;
  mode: "test" | "live";
  stripe_customer_id: string | null;
  stripe_subscription_id: string;
  statut: string;
  fin_periode: string | null;
  resiliation_prevue: boolean;
  updated_at: string;
}

/** Statuts Stripe qui donnent la version payante. */
export const estActif = (statut?: string | null) => statut === "active" || statut === "trialing";

/** Paiement refusé, mais abonnement toujours en vie : on règle la facture, on n'en reprend pas un deuxième. */
export const aRegler = (statut?: string | null) => statut === "past_due" || statut === "unpaid";

export function ligneAbonnement(
  sub: AboStripe,
  userId: string,
  mode: "test" | "live",
  maintenant = new Date(),
): LigneAbonnement {
  const fin = sub.current_period_end ?? sub.items?.data?.[0]?.current_period_end;
  return {
    user_id: userId,
    mode,
    stripe_customer_id: typeof sub.customer === "string" ? sub.customer : sub.customer?.id ?? null,
    stripe_subscription_id: sub.id,
    statut: sub.status,
    fin_periode: fin ? new Date(fin * 1000).toISOString() : null,
    resiliation_prevue: !!sub.cancel_at_period_end,
    updated_at: maintenant.toISOString(),
  };
}

/**
 * Le webhook peut-il écrire cet abonnement sur la ligne de l'élève ? Oui si c'est le
 * même, ou s'il n'y en a pas. Un autre abonnement ne prend la place que s'il est actif
 * et que l'ancien ne l'est plus : le refus d'un vieil abonnement ne coupe pas le nouveau.
 */
export function peutEcrire(
  actuelle: { stripe_subscription_id: string | null; statut: string | null; mode: string } | null,
  nouvelle: LigneAbonnement,
): boolean {
  if (!actuelle?.stripe_subscription_id) return true;
  if (actuelle.stripe_subscription_id === nouvelle.stripe_subscription_id) return true;
  if (actuelle.mode !== nouvelle.mode) return nouvelle.mode === "live" && estActif(nouvelle.statut);
  return estActif(nouvelle.statut) && !estActif(actuelle.statut);
}

// ── Recharge au mois (Sidali, 30/12/2026) : un paiement unique, sans prélèvement automatique. ──

/** Prix d'un mois de Studio, en centimes. */
export const RECHARGE_CENTIMES = 1000;
export const USAGE_RECHARGE = "studio_recharge";

export interface RechargePayee {
  p_user_id: string;
  p_mode: "test" | "live";
  p_session: string;
  p_payment_intent: string | null;
  p_montant: number;
  p_email: string | null;
  p_nom: string | null;
}

/**
 * Paramètres de `enregistrer_recharge_studio` tirés d'une session Stripe Checkout, ou null
 * si ce n'est pas une recharge Studio payée. Même lecture au retour de l'élève et dans le webhook.
 */
export function rechargePayee(session: AboStripe): RechargePayee | null {
  const userId = session?.metadata?.user_id;
  if (session?.metadata?.usage !== USAGE_RECHARGE || session.mode !== "payment" || !userId) return null;
  if (session.payment_status !== "paid" || !(session.amount_total > 0)) return null;
  const pi = session.payment_intent;
  return {
    p_user_id: userId,
    p_mode: session.livemode ? "live" : "test",
    p_session: session.id,
    p_payment_intent: typeof pi === "string" ? pi : pi?.id ?? null,
    p_montant: session.amount_total / 100,
    p_email: session.customer_details?.email ?? session.customer_email ?? null,
    p_nom: session.customer_details?.name ?? null,
  };
}
