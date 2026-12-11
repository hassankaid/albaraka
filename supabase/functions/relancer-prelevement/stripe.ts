// Logique Stripe de « Relancer le prélèvement » (11/12/2026), isolée de la base
// pour être testable en mode test Stripe (voir relancer-prelevement.test.ts).
//
// Principe : une échéance « En retard » porte la facture Stripe qui a échoué
// (stripe_invoice_id, gravé par le webhook invoice.payment_failed). On retente
// CETTE facture (POST /invoices/{id}/pay), sur la carte enregistrée. Rien n'est
// décalé, aucun abonnement n'est recréé. Si le paiement passe, le webhook
// invoice.paid passe l'échéance en « Payé » et génère la facture client, comme
// pour une relance automatique de Stripe.

export type StripeResult = { ok: boolean; status: number; data: any };

export async function stripeGet(key: string, path: string): Promise<StripeResult> {
  const res = await fetch(`https://api.stripe.com/v1${path}`, {
    headers: { Authorization: `Bearer ${key}` },
  });
  const text = await res.text();
  let data: any;
  try { data = text ? JSON.parse(text) : {}; } catch { data = { _raw: text }; }
  return { ok: res.ok, status: res.status, data };
}

export async function stripePost(
  key: string,
  path: string,
  fields: Record<string, string | number | boolean | undefined | null>,
  idempotencyKey?: string,
): Promise<StripeResult> {
  const body = new URLSearchParams();
  for (const [k, v] of Object.entries(fields)) {
    if (v === undefined || v === null) continue;
    body.append(k, String(v));
  }
  const headers: Record<string, string> = {
    Authorization: `Bearer ${key}`,
    "Content-Type": "application/x-www-form-urlencoded",
  };
  if (idempotencyKey) headers["Idempotency-Key"] = idempotencyKey;
  const res = await fetch(`https://api.stripe.com/v1${path}`, { method: "POST", headers, body });
  const text = await res.text();
  let data: any;
  try { data = text ? JSON.parse(text) : {}; } catch { data = { _raw: text }; }
  return { ok: res.ok, status: res.status, data };
}

const idDe = (v: any): string | null =>
  !v ? null : typeof v === "string" ? v : v.id ? String(v.id) : null;

export type FactureTrouvee = { key: string; mode: "live" | "test"; invoice: any };

/**
 * Retrouve la facture à retenter : celle gravée sur l'échéance, sinon la plus
 * ancienne facture ouverte de l'abonnement. Essaie le mode live puis test.
 */
export async function trouverFacture(
  cles: { live: string; test: string },
  invoiceId: string | null,
  subscriptionId: string | null,
): Promise<FactureTrouvee | null> {
  for (const [mode, key] of [["live", cles.live], ["test", cles.test]] as const) {
    if (!key) continue;
    if (invoiceId) {
      const r = await stripeGet(key, `/invoices/${invoiceId}`);
      if (r.ok && r.data?.id) return { key, mode, invoice: r.data };
      continue;
    }
    if (subscriptionId) {
      const r = await stripeGet(key, `/invoices?subscription=${subscriptionId}&status=open&limit=20`);
      if (!r.ok) continue;
      const ouvertes = [...(r.data?.data ?? [])].sort((a: any, b: any) => (a.created || 0) - (b.created || 0));
      if (ouvertes.length) return { key, mode, invoice: ouvertes[0] };
    }
  }
  return null;
}

/** Abonnement de la facture (champ classique, ou nouveau format « parent »). */
export function abonnementDe(invoice: any): string | null {
  return idDe(invoice?.subscription)
    ?? idDe(invoice?.parent?.subscription_details?.subscription)
    ?? null;
}

export type Carte = { id: string; brand: string | null; last4: string | null; exp: string | null; source: string };

/**
 * La carte que Stripe utilisera, dans l'ordre de Stripe : facture → abonnement →
 * client. Si aucune n'est désignée mais qu'une carte est enregistrée chez le
 * client, on la retient (et on la passera explicitement au paiement).
 */
export async function carteDuPaiement(key: string, invoice: any): Promise<Carte | null> {
  let pmId = idDe(invoice?.default_payment_method);
  let source = "facture";
  const subId = abonnementDe(invoice);
  if (!pmId && subId) {
    const s = await stripeGet(key, `/subscriptions/${subId}`);
    pmId = idDe(s.data?.default_payment_method);
    source = "abonnement";
  }
  const customerId = idDe(invoice?.customer);
  if (!pmId && customerId) {
    const c = await stripeGet(key, `/customers/${customerId}`);
    pmId = idDe(c.data?.invoice_settings?.default_payment_method);
    source = "client";
  }
  if (!pmId && customerId) {
    const l = await stripeGet(key, `/customers/${customerId}/payment_methods?type=card&limit=1`);
    pmId = idDe(l.data?.data?.[0]);
    source = "carte_enregistree";
  }
  if (!pmId) return null;
  const pm = await stripeGet(key, `/payment_methods/${pmId}`);
  const card = pm.data?.card;
  return {
    id: pmId,
    brand: card?.brand ?? null,
    last4: card?.last4 ?? null,
    exp: card ? `${String(card.exp_month).padStart(2, "0")}/${card.exp_year}` : null,
    source,
  };
}

/** Motif de refus en français, pour le toast et la note de l'échéance. */
export function motifRefus(err: any): string {
  const code = err?.decline_code || err?.code || "";
  const map: Record<string, string> = {
    insufficient_funds: "fonds insuffisants",
    expired_card: "carte expirée",
    card_declined: "carte refusée par la banque",
    generic_decline: "carte refusée par la banque",
    do_not_honor: "carte refusée par la banque",
    lost_card: "carte déclarée perdue",
    stolen_card: "carte déclarée volée",
    incorrect_cvc: "code de sécurité incorrect",
    processing_error: "erreur de traitement chez la banque, réessayer plus tard",
    authentication_required: "la banque demande une validation du client (3D Secure) : envoie-lui le lien de mise à jour de carte",
    card_velocity_exceeded: "plafond de la carte atteint",
    withdrawal_count_limit_exceeded: "plafond de la carte atteint",
  };
  return map[code] || (err?.message ? String(err.message) : "paiement refusé");
}

export type ResultatRelance =
  | { ok: true; montant: number; invoice_id: string; payment_intent_id: string | null }
  | { ok: false; code: string; motif: string; decline_code?: string | null };

/**
 * Retente la facture. Anti double-clic : la même facture sur la même carte n'est
 * envoyée qu'une fois par minute (Stripe rejoue alors la première réponse).
 * La clé ne repose PAS sur attempt_count : Stripe ne l'incrémente pas toujours
 * après un refus manuel, et une nouvelle carte se verrait servir l'ancien refus.
 */
export async function relancerFacture(key: string, invoice: any, carte: Carte): Promise<ResultatRelance> {
  const fields: Record<string, string | boolean> = { off_session: true };
  if (carte.source === "carte_enregistree") fields.payment_method = carte.id;
  const r = await stripePost(
    key,
    `/invoices/${invoice.id}/pay`,
    fields,
    `relancer-prelevement-${invoice.id}-${carte.id}-${Math.floor(Date.now() / 60000)}`,
  );
  if (r.ok && r.data?.status === "paid") {
    return {
      ok: true,
      montant: (r.data.amount_paid ?? 0) / 100,
      invoice_id: r.data.id,
      payment_intent_id: idDe(r.data.payment_intent) ?? idDe(r.data.payments?.data?.[0]?.payment?.payment_intent),
    };
  }
  const err = r.data?.error ?? {};
  return {
    ok: false,
    code: err.code || (r.ok ? `statut_${r.data?.status}` : `http_${r.status}`),
    motif: motifRefus(err),
    decline_code: err.decline_code ?? null,
  };
}
