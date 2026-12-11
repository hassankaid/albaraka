// ═══════════════════════════════════════════════════════════════════════════
// relancer-prelevement (11/12/2026, demande de Sidali)
//
// Bouton « Relancer le prélèvement » sur une échéance « En retard » : retente
// la facture Stripe qui a échoué, sur la carte enregistrée, sans passer par le
// tableau de bord Stripe. Contrairement à « Déclencher maintenant », rien n'est
// décalé et l'abonnement n'est pas recréé.
//
// Body : { payment_id: string, apercu?: boolean }
//   apercu = true → ne prélève rien, renvoie ce qui serait prélevé (montant,
//   carte, nombre d'essais, prochaine relance automatique de Stripe).
//
// Si le paiement passe, le webhook invoice.paid passe l'échéance en « Payé »
// et génère la facture client (même chemin qu'une relance automatique).
// Chaque relance (réussie ou refusée) est notée sur l'échéance.
//
// Réponses : toujours 200 pour les cas métier, { ok: false, error_code, message }.
// ═══════════════════════════════════════════════════════════════════════════

import { serve } from "https://deno.land/std@0.168.0/http/server.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import { abonnementDe, carteDuPaiement, relancerFacture, trouverFacture } from "./stripe.ts";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers":
    "authorization, x-client-info, apikey, content-type, x-supabase-client-platform, x-supabase-client-platform-version, x-supabase-client-runtime, x-supabase-client-runtime-version",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

const SUPABASE_URL = Deno.env.get("SUPABASE_URL")!;
const SERVICE_ROLE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
const ANON_KEY = Deno.env.get("SUPABASE_ANON_KEY")!;
const CLES = {
  live: Deno.env.get("STRIPE_SECRET_KEY") || "",
  test: Deno.env.get("STRIPE_SECRET_KEY_TEST") || "",
};

function json(data: unknown, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { ...corsHeaders, "Content-Type": "application/json" },
  });
}

const refus = (error_code: string, message: string, extra: Record<string, unknown> = {}) =>
  json({ ok: false, error_code, message, ...extra });

function dateParis(epoch: number | null | undefined): string | null {
  if (!epoch) return null;
  return new Date(epoch * 1000).toLocaleString("fr-FR", {
    timeZone: "Europe/Paris", day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit",
  });
}

serve(async (req) => {
  if (req.method === "OPTIONS") return new Response(null, { headers: corsHeaders });
  if (req.method !== "POST") return json({ ok: false, error_code: "method_not_allowed" }, 405);

  try {
    // ── Auth : CEO uniquement ──
    const supabaseUser = createClient(SUPABASE_URL, ANON_KEY, {
      global: { headers: { Authorization: req.headers.get("Authorization") || "" } },
    });
    const { data: { user } } = await supabaseUser.auth.getUser();
    if (!user) return json({ ok: false, error_code: "unauthorized" }, 401);
    const sb = createClient(SUPABASE_URL, SERVICE_ROLE_KEY);
    const { data: profile } = await sb.from("profiles").select("role, email").eq("id", user.id).single();
    if (profile?.role !== "ceo") return json({ ok: false, error_code: "forbidden_ceo_only" }, 403);
    const auteur = profile?.email || user.email || "CEO";

    const body = await req.json().catch(() => ({}));
    const paymentId = body?.payment_id as string | undefined;
    const apercu = body?.apercu === true;
    if (!paymentId) return refus("payment_id_required", "Échéance non précisée.");

    // ── 1. L'échéance doit être « En retard » ──
    const { data: p, error: pErr } = await sb
      .from("payments")
      .select("id, sale_id, amount, status, payment_number, total_payments, stripe_subscription_id, stripe_invoice_id, notes")
      .eq("id", paymentId)
      .maybeSingle();
    if (pErr) throw pErr;
    if (!p) return refus("payment_not_found", "Échéance introuvable.");
    if (p.status !== "late") {
      return refus("payment_not_late", "Seule une échéance « En retard » peut être relancée.");
    }

    // ── 2. La facture Stripe qui a échoué ──
    const trouvee = await trouverFacture(CLES, p.stripe_invoice_id ?? null, p.stripe_subscription_id ?? null);
    if (!trouvee) {
      return refus(
        "no_open_invoice",
        "Aucune facture Stripe impayée n'est rattachée à cette échéance. Envoie au client le lien de mise à jour de carte, ou passe par Stripe.",
      );
    }
    const { key, mode, invoice } = trouvee;
    if (invoice.status === "paid") {
      return refus(
        "already_paid",
        "Stripe indique que cette facture est déjà payée. L'échéance va repasser « Payé » toute seule ; sinon, signale-le.",
      );
    }
    if (invoice.status !== "open" && invoice.status !== "uncollectible") {
      return refus("invoice_not_payable", `La facture Stripe est « ${invoice.status} » : elle ne peut plus être prélevée.`);
    }
    // Garde-fou : la facture doit appartenir au même abonnement que l'échéance.
    const subFacture = abonnementDe(invoice);
    if (p.stripe_subscription_id && subFacture && subFacture !== p.stripe_subscription_id) {
      return refus("subscription_mismatch", "La facture Stripe ne correspond pas à l'abonnement de cette échéance. Rien n'a été prélevé.");
    }

    // ── 3. La carte qui sera utilisée ──
    const carte = await carteDuPaiement(key, invoice);
    const montant = (invoice.amount_remaining ?? invoice.amount_due ?? 0) / 100;
    const infos = {
      montant,
      montant_echeance: Number(p.amount),
      carte: carte ? { brand: carte.brand, last4: carte.last4, exp: carte.exp } : null,
      essais: invoice.attempt_count ?? 0,
      prochaine_relance_auto: dateParis(invoice.next_payment_attempt),
      stripe_mode: mode,
    };
    if (!carte) {
      return refus(
        "no_payment_method",
        "Le client n'a aucune carte enregistrée chez Stripe. Envoie-lui le lien de mise à jour de carte : la facture sera relancée dès qu'il l'aura enregistrée.",
        infos,
      );
    }
    if (apercu) return json({ ok: true, apercu: true, ...infos });

    // ── 4. Relance ──
    const r = await relancerFacture(key, invoice, carte);
    const jour = new Date().toISOString().slice(0, 10);
    const ligne = r.ok
      ? `[${jour}] Prélèvement relancé à la main (${auteur}) : ${montant.toFixed(2)} € payés.`
      : `[${jour}] Prélèvement relancé à la main (${auteur}) : refusé, ${r.motif}.`;
    await sb
      .from("payments")
      .update({ notes: [p.notes, ligne].filter(Boolean).join("\n") })
      .eq("id", p.id);

    if (!r.ok) {
      return refus("payment_failed", `Prélèvement refusé : ${r.motif}.`, {
        ...infos,
        stripe_error_code: r.code,
        stripe_decline_code: r.decline_code ?? null,
      });
    }
    return json({ ok: true, ...infos, montant_preleve: r.montant, invoice_id: r.invoice_id, payment_intent_id: r.payment_intent_id });
  } catch (e) {
    console.error("[relancer-prelevement]", e);
    return json({ ok: false, error_code: "internal", message: String((e as Error)?.message || e) }, 500);
  }
});
