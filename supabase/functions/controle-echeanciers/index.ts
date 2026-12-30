// ═══════════════════════════════════════════════════════════════════════════
// controle-echeanciers — tous les matins (tâche pg_cron `controle_echeanciers`)
//
// Vérifie, directement chez Stripe, que chaque échéancier en cours a bien un
// abonnement VIVANT derrière (essai, actif ou en relance). Sinon, alerte dans
// la cloche du CEO.
//
// Pourquoi (12/11/2026) : après une replanification, trois échéanciers
// attendaient un lien de re-paiement jamais utilisé. Ils restaient « en
// attente » dans la plateforme alors que plus rien n'était programmé chez
// Stripe, et l'échéance d'Imène Bachir du 10/11 n'est jamais partie. La même
// vérification, faite à la main sur les 63 échéanciers ce jour-là, est
// désormais automatique.
//
// 12/12/2026 : vérifie aussi que le PROCHAIN prélèvement Stripe tombe à la
// date de la prochaine échéance de la plateforme (à 2 jours près). Une date
// changée au crayon ne bouge pas Stripe : trois échéanciers décalés ainsi
// allaient être prélevés à l'ancienne date. Alerte de type
// echeancier_date_differente_stripe (voir ecart.ts).
//
// Lecture seule chez Stripe. Une alerte par vente au plus tous les 3 jours.
// Appel avec {"essai": true} : calcule et renvoie les alertes sans rien écrire.
// Délai de grâce de 48 h après une replanification (le client peut être en
// train d'utiliser son lien).
// ═══════════════════════════════════════════════════════════════════════════

import { serve } from "https://deno.land/std@0.168.0/http/server.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import { type AbonnementStripe, ecartDeDate, jourParis, prochainPrelevementStripe } from "./ecart.ts";
import { lireAbonnement as lireAbonnementAvec } from "./stripe.ts";
import { appelInterne, refusInterne } from "../_shared/jeton_interne.ts";

const SUPABASE_URL = Deno.env.get("SUPABASE_URL")!;
const SERVICE_ROLE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
const CLES = [Deno.env.get("STRIPE_SECRET_KEY") || "", Deno.env.get("STRIPE_SECRET_KEY_TEST") || ""].filter(Boolean);

const STATUTS_VIVANTS = ["trialing", "active", "past_due"];
const GRACE_MS = 48 * 3600 * 1000;
const TYPE = "echeancier_sans_prelevement";

const TYPE_DATE = "echeancier_date_differente_stripe";
const lireAbonnement = (subId: string) => lireAbonnementAvec(CLES, subId);

const euros = (n: number) => `${n.toFixed(2).replace(".", ",")} €`;
const dateFr = (d: string) => d.split("-").reverse().join("/");

// deno-lint-ignore no-explicit-any
function alerteSansPrelevement(client: string, prochaine: any, raison: string) {
  return {
    type: TYPE,
    title: `Aucun prélèvement programmé : ${client}`,
    body: `Prochaine échéance le ${dateFr(prochaine.due_date)} (${euros(Number(prochaine.amount))}) : ${raison}. Ouvre la vente pour la reprogrammer.`,
  };
}

serve(async (req) => {
  const supabase = createClient(SUPABASE_URL, SERVICE_ROLE_KEY);
  if (!(await appelInterne(supabase, req, "paiements"))) return refusInterne();
  const maintenant = Date.now();
  const essai = await req.json().then((b) => b?.essai === true).catch(() => false);
  const aujourdHui = jourParis(maintenant / 1000);

  // Toutes les échéances ouvertes (par tranches : le serveur plafonne à 1000 lignes).
  // deno-lint-ignore no-explicit-any
  const echeances: any[] = [];
  for (let debut = 0; ; debut += 1000) {
    const { data, error } = await supabase
      .from("payments")
      .select("id, sale_id, amount, due_date, status, created_at, stripe_subscription_id, sales!payments_sale_id_fkey!inner(id, contacts!sales_contact_id_fkey(full_name))")
      .in("status", ["pending", "late"])
      .order("due_date", { ascending: true })
      .order("id", { ascending: true })
      .range(debut, debut + 999);
    if (error) {
      console.error("[controle-echeanciers]", error);
      return new Response(JSON.stringify({ ok: false, error: error.message }), { status: 500 });
    }
    echeances.push(...(data || []));
    if (!data || data.length < 1000) break;
  }

  // Regroupe par vente.
  const ventes = new Map<string, { client: string; prochaine: any; subs: Set<string>; recente: number }>();
  for (const e of echeances || []) {
    const v = ventes.get(e.sale_id) ?? {
      client: (e as any).sales?.contacts?.full_name ?? "Client",
      prochaine: e,
      subs: new Set<string>(),
      recente: 0,
    };
    if (e.stripe_subscription_id) v.subs.add(e.stripe_subscription_id);
    v.recente = Math.max(v.recente, Date.parse(e.created_at));
    ventes.set(e.sale_id, v);
  }

  const alertes: { sale_id: string; client: string; raison: string; prochaine: string; montant: number; type: string; title: string; body: string }[] = [];
  for (const [saleId, v] of ventes) {
    if (maintenant - v.recente < GRACE_MS) continue; // replanifiée il y a moins de 48 h
    const prochaine = v.prochaine;
    const base = { sale_id: saleId, client: v.client, prochaine: prochaine.due_date, montant: Number(prochaine.amount) };
    if (v.subs.size === 0) {
      const raison = "aucun abonnement Stripe rattaché (lien de re-paiement non utilisé ?)";
      alertes.push({ ...base, raison, ...alerteSansPrelevement(v.client, prochaine, raison) });
      continue;
    }
    const abonnements = await Promise.all([...v.subs].map((s) => lireAbonnement(s)));
    const vivants = abonnements.filter((a): a is AbonnementStripe => !!a && STATUTS_VIVANTS.includes(a.status));
    if (vivants.length === 0) {
      const raison = `abonnement Stripe ${abonnements.map((a) => a?.status ?? "introuvable").join(", ")}`;
      alertes.push({ ...base, raison, ...alerteSansPrelevement(v.client, prochaine, raison) });
      continue;
    }
    // Le plus proche des prélèvements à venir parmi les abonnements vivants.
    const stripe = vivants
      .map(prochainPrelevementStripe)
      .filter((p): p is NonNullable<typeof p> => !!p)
      .sort((a, b) => a.date.localeCompare(b.date))[0] ?? null;
    const ecart = ecartDeDate(prochaine, stripe, aujourdHui);
    if (ecart && stripe) {
      const quoi = stripe.relance ? "relancera" : "prélèvera";
      const raison = `Stripe ${quoi} ${euros(stripe.montant)} le ${dateFr(stripe.date)}, la plateforme indique le ${dateFr(prochaine.due_date)}`;
      alertes.push({
        ...base,
        raison,
        type: TYPE_DATE,
        title: `Dates différentes de Stripe : ${v.client}`,
        body: `${raison}. Une date changée au crayon ne change pas Stripe : ouvre la vente et passe par « Modifier le plan ».`,
      });
    }
  }

  // Une notification par CEO et par vente, au plus tous les 3 jours.
  const { data: ceos } = await supabase.from("profiles").select("id").eq("role", "ceo");
  const depuis = new Date(maintenant - 3 * 24 * 3600 * 1000).toISOString();
  let envoyees = 0;
  for (const a of essai ? [] : alertes) {
    for (const ceo of ceos || []) {
      const { count } = await supabase
        .from("notifications")
        .select("id", { count: "exact", head: true })
        .eq("user_id", ceo.id)
        .eq("type", a.type)
        .eq("metadata->>sale_id", a.sale_id)
        .gte("created_at", depuis);
      if ((count ?? 0) > 0) continue;
      await supabase.from("notifications").insert({
        user_id: ceo.id,
        type: a.type,
        title: a.title,
        body: a.body,
        link: "/payments",
        metadata: { sale_id: a.sale_id, raison: a.raison },
      });
      envoyees++;
    }
  }

  const resume = { ok: true, essai, ventes_verifiees: ventes.size, alertes: alertes.length, notifications: envoyees, detail: alertes };
  console.log("[controle-echeanciers]", JSON.stringify(resume));
  return new Response(JSON.stringify(resume), { headers: { "Content-Type": "application/json" } });
});
