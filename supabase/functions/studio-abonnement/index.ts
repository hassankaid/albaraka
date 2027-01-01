// Studio : 10 € TTC pour un mois de version complète (5 vidéos par jour au lieu d'une).
// Depuis janvier 2027, l'élève recharge lui-même : plus de prélèvement automatique
// (décision de Sidali du 30/12/2026). Les abonnements encore en cours restent lisibles
// et résiliables ici jusqu'à leur extinction.
//
// POST { action, ... }   Authorization: Bearer <jeton Supabase de l'élève>
//   etat                 quota du jour, date de fin, et abonnement encore en cours s'il y en a un
//   recharger            crée une page de paiement Stripe (10 € une fois). Un ancien abonnement
//                        dont le paiement est refusé est arrêté d'abord, pour que Stripe ne
//                        retente plus rien. « souscrire » (onglet ouvert avant) fait pareil.
//   confirmer {session}  au retour de Stripe : ouvre le mois (le webhook fait la même chose)
//   resilier             arrête un abonnement en cours à la fin de la période payée
//
// Mode test ou live selon studio_config.stripe_mode.

import { serve } from "https://deno.land/std@0.168.0/http/server.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import { aRegler, estActif, ligneAbonnement, RECHARGE_CENTIMES, rechargePayee, USAGE_RECHARGE } from "../_shared/abonnement_studio.ts";

const ORIGINES = [
  "https://plateforme.albarakaecosysteme.com",
  "https://view.albarakaecosysteme.com",
  "https://albarakaecosysteme.com",
  "https://www.albarakaecosysteme.com",
  "http://localhost:8080",
];

const cors = (origine: string | null) => ({
  "Access-Control-Allow-Origin": origine && ORIGINES.includes(origine) ? origine : ORIGINES[0],
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  Vary: "Origin",
});

type Abonnement = {
  user_id: string;
  mode: string;
  stripe_customer_id: string | null;
  stripe_subscription_id: string | null;
  statut: string | null;
};

serve(async (req) => {
  const origine = req.headers.get("origin");
  const json = (corps: unknown, status = 200) =>
    new Response(JSON.stringify(corps), { status, headers: { ...cors(origine), "Content-Type": "application/json" } });
  if (req.method === "OPTIONS") return new Response(null, { headers: cors(origine) });
  if (req.method !== "POST") return json({ error: "Méthode non autorisée" }, 405);

  try {
    const url = Deno.env.get("SUPABASE_URL")!;
    const admin = createClient(url, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);
    const jwt = (req.headers.get("authorization") ?? "").replace(/^Bearer\s+/i, "");
    const { data: u } = await admin.auth.getUser(jwt);
    if (!u?.user) return json({ error: "Session expirée : reconnecte-toi." }, 401);
    const user = u.user;

    const { data: config } = await admin.from("studio_config").select("cle, valeur");
    const conf = Object.fromEntries((config ?? []).map((c: { cle: string; valeur: unknown }) => [c.cle, c.valeur]));
    const mode = conf.stripe_mode === "live" ? "live" : "test";
    const cle = Deno.env.get(mode === "live" ? "STRIPE_SECRET_KEY" : "STRIPE_TEST_SECRET_KEY");
    if (!cle) return json({ error: `Paiement du Studio pas encore configuré (${mode}).` }, 500);

    const stripe = async (chemin: string, params?: Record<string, string>, methode = params ? "POST" : "GET") => {
      const r = await fetch(`https://api.stripe.com/v1/${chemin}`, {
        method: methode,
        headers: { Authorization: `Bearer ${cle}`, "Content-Type": "application/x-www-form-urlencoded" },
        body: params ? new URLSearchParams(params) : undefined,
      });
      const d = await r.json();
      if (!r.ok) throw new Error(d?.error?.message ?? `Stripe ${r.status}`);
      return d;
    };

    const quota = async () => {
      const { data } = await admin.rpc("studio_quota", { p_user_id: user.id });
      const { data: abo } = await admin.from("studio_abonnements").select("*").eq("user_id", user.id).maybeSingle();
      return {
        quota: data,
        abonnement: abo && abo.mode === mode
          ? { statut: abo.statut, fin_periode: abo.fin_periode, resiliation_prevue: abo.resiliation_prevue }
          : null,
        mode,
      };
    };

    const enregistrer = async (sub: Record<string, any>) => {
      const { error } = await admin.from("studio_abonnements").upsert(ligneAbonnement(sub, user.id, mode));
      if (error) throw new Error(error.message);
    };

    const { data: abo } = await admin.from("studio_abonnements").select("*").eq("user_id", user.id).maybeSingle();
    const actuel = (abo && abo.mode === mode ? abo : null) as Abonnement | null;
    const corps = await req.json().catch(() => ({}));
    const action = corps?.action;

    if (action === "etat") {
      if (actuel?.stripe_subscription_id) {
        await enregistrer(await stripe(`subscriptions/${actuel.stripe_subscription_id}`));
      }
      return json(await quota());
    }

    // Les actions qui suivent supposent l'accès au Studio.
    const { data: ouvert } = await admin.rpc("studio_ouvert", { p_user_id: user.id });
    if (!ouvert) return json({ error: "Le Studio n'est pas ouvert pour ton compte." }, 403);

    if (action === "recharger" || action === "souscrire") {
      if (actuel?.stripe_subscription_id) {
        // Statut relu chez Stripe : on ne fait jamais payer un mois déjà prélevé tout seul.
        const sub = await stripe(`subscriptions/${actuel.stripe_subscription_id}`);
        await enregistrer(sub);
        if (estActif(sub.status) && !sub.cancel_at_period_end) {
          return json({ error: "Ton abonnement se renouvelle encore tout seul : résilie-le d'abord si tu préfères recharger toi-même." }, 409);
        }
        if (aRegler(sub.status)) {
          await enregistrer(await stripe(`subscriptions/${sub.id}`, {}, "DELETE"));
          const { data: ouvertes } = await stripe(`invoices?subscription=${sub.id}&status=open&limit=20`);
          for (const f of ouvertes) await stripe(`invoices/${f.id}/void`, {});
        }
      }
      const base = origine && ORIGINES.includes(origine) ? origine : ORIGINES[0];
      const params: Record<string, string> = {
        mode: "payment",
        "payment_method_types[0]": "card",
        "line_items[0][price_data][currency]": "eur",
        "line_items[0][price_data][unit_amount]": String(RECHARGE_CENTIMES),
        "line_items[0][price_data][product_data][name]": "Studio AL BARAKA : 1 mois",
        "line_items[0][price_data][product_data][description]": "5 nouvelles vidéos par jour pendant un mois. Paiement unique, sans prélèvement automatique.",
        "line_items[0][quantity]": "1",
        client_reference_id: user.id,
        "metadata[user_id]": user.id,
        "metadata[usage]": USAGE_RECHARGE,
        "payment_intent_data[metadata][user_id]": user.id,
        "payment_intent_data[metadata][usage]": USAGE_RECHARGE,
        "payment_intent_data[description]": "Studio AL BARAKA : 1 mois",
        success_url: `${base}/studio/abonnement?session_id={CHECKOUT_SESSION_ID}`,
        cancel_url: `${base}/studio/abonnement`,
        locale: "fr",
        // 10 € TTC pour tout le monde : pas de conversion automatique en devise locale
        // (Stripe affichait 114,14 MAD avec 4 % de frais depuis le Maroc).
        "adaptive_pricing[enabled]": "false",
      };
      if (actuel?.stripe_customer_id) params.customer = actuel.stripe_customer_id;
      else if (user.email) params.customer_email = user.email;
      const session = await stripe("checkout/sessions", params);
      return json({ url: session.url });
    }

    if (action === "confirmer") {
      const id = String(corps?.session_id ?? "");
      if (!/^cs_(test|live)_[A-Za-z0-9]+$/.test(id)) return json({ error: "Session de paiement invalide." }, 400);
      const session = await stripe(`checkout/sessions/${id}`);
      if (session.client_reference_id !== user.id) return json({ error: "Ce paiement ne correspond pas à ton compte." }, 403);
      const recharge = rechargePayee(session);
      if (!recharge || recharge.p_user_id !== user.id) return json({ error: "Le paiement n'est pas terminé." }, 409);
      const { data: res, error } = await admin.rpc("enregistrer_recharge_studio", recharge);
      if (error) throw new Error(error.message);
      // Le premier de l'élève ou du webhook à passer ici envoie la facture ; l'autre voit cree = false.
      if (res?.cree && res.payment_id) {
        const f = await fetch(`${url}/functions/v1/generate-client-invoice`, {
          method: "POST",
          headers: { Authorization: `Bearer ${Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")}`, "Content-Type": "application/json" },
          body: JSON.stringify({ payment_id: res.payment_id, send_email: true }),
        }).catch((e) => e as Error);
        if (f instanceof Error || !f.ok) console.error("[studio] facture non générée pour", res.payment_id, f instanceof Error ? f.message : f.status);
      }
      return json(await quota());
    }

    if (action === "resilier") {
      if (!actuel?.stripe_subscription_id) return json({ error: "Aucun abonnement Studio." }, 404);
      await enregistrer(await stripe(`subscriptions/${actuel.stripe_subscription_id}`, { cancel_at_period_end: "true" }));
      return json(await quota());
    }

    // Onglet ouvert avant janvier 2027.
    if (action === "regler" || action === "reprendre") {
      return json({ error: "Le Studio se recharge maintenant au mois : actualise la page pour voir le nouveau bouton." }, 409);
    }

    return json({ error: "Action inconnue" }, 400);
  } catch (e) {
    return json({ error: e instanceof Error ? e.message : String(e) }, 500);
  }
});
