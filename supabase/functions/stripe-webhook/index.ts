import { createClient, type SupabaseClient } from "https://esm.sh/@supabase/supabase-js@2";
import {
  contratDepuisCommande,
  estCompactV3,
  numeroContratV3,
  offreDeFormule,
  VERSION_CGV_V3,
  VERSION_CONTRAT_V3,
  type OffreV3,
} from "../_shared/contrat_v3.ts";
import { ligneAbonnement, peutEcrire, rechargePayee, USAGE_RECHARGE } from "../_shared/abonnement_studio.ts";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers":
    "authorization, x-client-info, apikey, content-type, stripe-signature",
};

const STRIPE_WEBHOOK_SECRET_LIVE = Deno.env.get("STRIPE_WEBHOOK_SECRET");
const STRIPE_WEBHOOK_SECRET_TEST = Deno.env.get("STRIPE_WEBHOOK_SECRET_TEST");
const STRIPE_SECRET_KEY_LIVE = Deno.env.get("STRIPE_SECRET_KEY") || "";
const STRIPE_SECRET_KEY_TEST = Deno.env.get("STRIPE_SECRET_KEY_TEST") || "";
const SUPABASE_URL = Deno.env.get("SUPABASE_URL")!;
const SUPABASE_SERVICE_ROLE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;

/**
 * Normalise un nom de pays vers le nom canonique français Title Case.
 * Gère codes ISO 2 lettres (FR → France) et noms en majuscules (FRANCE → France).
 * Source unique : doit rester aligné avec src/lib/countryUtils.ts.
 */
function normalizeCountryToFrName(input: string | null | undefined): string | null {
  if (!input) return null;
  const trimmed = input.trim();
  if (!trimmed) return null;

  try {
    const display = new Intl.DisplayNames(["fr"], { type: "region" });

    // Code ISO 2 lettres → résolution directe via Intl
    if (trimmed.length === 2) {
      const upper = trimmed.toUpperCase();
      const name = display.of(upper);
      if (name && name !== upper) return name;
    }

    // Recherche du nom canonique en comparant insensible casse + diacritiques
    const stripDiacritics = (s: string) =>
      s.normalize("NFD").replace(/\p{Diacritic}/gu, "").toLowerCase();
    const target = stripDiacritics(trimmed);
    // On itère sur quelques codes ISO probables (subset suffisant en pratique).
    // Pour une couverture complète, on laisse Intl résoudre tous les codes
    // depuis A à Z en majuscule (ISO 3166-1 alpha-2 = 2 lettres).
    for (let a = 65; a <= 90; a++) {
      for (let b = 65; b <= 90; b++) {
        const code = String.fromCharCode(a, b);
        const name = display.of(code);
        if (!name || name === code) continue;
        if (stripDiacritics(name) === target) return name;
      }
    }
  } catch {
    // Fallback si Intl indispo : retourner tel quel
  }

  return trimmed;
}

async function verifyStripeSignature(
  payload: string,
  signature: string,
  secret: string,
): Promise<boolean> {
  const encoder = new TextEncoder();
  const parts = signature.split(",");
  let timestamp = "";
  let v1Signature = "";
  for (const part of parts) {
    const [key, value] = part.split("=");
    if (key === "t") timestamp = value;
    if (key === "v1") v1Signature = value;
  }
  if (!timestamp || !v1Signature) return false;
  const signedPayload = `${timestamp}.${payload}`;
  const key = await crypto.subtle.importKey(
    "raw",
    encoder.encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const signatureBytes = await crypto.subtle.sign("HMAC", key, encoder.encode(signedPayload));
  const expectedSignature = Array.from(new Uint8Array(signatureBytes))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
  return expectedSignature === v1Signature;
}

function todayISO(): string {
  return new Date().toISOString().slice(0, 10);
}

function addMonthsISO(base: Date, months: number): string {
  const d = new Date(base);
  d.setMonth(d.getMonth() + months);
  return d.toISOString().slice(0, 10);
}

/**
 * Découpe un montant total en N mensualités EXACTES où la DERNIÈRE absorbe
 * les centimes de l'arrondi. Garantit que la somme est rigoureusement égale
 * au total en centimes.
 *
 * Exemple : splitIntoInstallmentsCents(200000, 7)
 *   = [28571, 28571, 28571, 28571, 28571, 28571, 28574]  (= 200000)
 *   = 6 × 285.71€ + 1 × 285.74€
 *
 * La dernière mensualité est toujours ≥ aux N-1 premières (de 0 à N-1
 * centimes max). Cohérent avec la convention "dernière absorbe extras"
 * actée par Hassan + Sidali le 17/05/2026.
 */
function splitIntoInstallmentsCents(totalCents: number, installments: number): number[] {
  if (installments < 1) return [];
  if (installments === 1) return [totalCents];
  const baseCents = Math.floor(totalCents / installments);
  const lastCents = totalCents - baseCents * (installments - 1);
  return [...Array(installments - 1).fill(baseCents), lastCents];
}

function extractId(field: unknown): string | null {
  if (!field) return null;
  if (typeof field === "string") return field;
  if (typeof field === "object" && field !== null && "id" in field) {
    return String((field as { id: unknown }).id);
  }
  return null;
}

// ═══════════════════════════════════════════════════════════════════════════
// Phase 5 — Génération auto contrats client (Sidali 19/05/2026)
//
// À chaque vente bon_commande / pass_liberty, on crée une row `client_contracts`
// (snapshot complet) après l'INSERT de la sale + grant pass. La page
// /contract/:id rend ensuite le PDF côté navigateur et la signature client est
// gérée par l'edge function `upload-signed-contract`.
//
// Idempotence : sale_id est UNIQUE sur client_contracts → un webhook rejoué
// ne créera jamais 2 contrats. `ensureClientContract` retourne l'existant
// silencieusement quand il est déjà présent.
// ═══════════════════════════════════════════════════════════════════════════

/**
 * Wording exact des cases d'engagement (Sidali 19/05/2026 — CONSIGNES_IMPLEMENTATION,
 * puis cahier des charges du 25/09/2026 pour les deux premières).
 * Reconstruit le snapshot complet depuis le format compact `id:ISO|id:ISO|...`
 * stocké dans Stripe metadata par `create-payment-intent` v18.
 * Le wording est identique à `src/lib/checkout-agreements.ts` côté frontend.
 *
 * Jusqu'au 02/11/2026, la case des CGV manquait ici (elle disparaissait donc du
 * contrat) et la case d'accès immédiat gardait son texte d'avant le 25/09. La
 * preuve complète, elle, a toujours été enregistrée dans `preuves_consentement`.
 */
const AGREEMENT_WORDING: Record<string, (formula: string) => string> = {
  accepte_cgv: () => "J'ai lu et j'accepte les Conditions générales de vente.",
  wants_immediate_access: () => "Je demande l'accès immédiat à la plateforme et je reconnais renoncer expressément à mon droit de rétractation, conformément à l'article L. 221-28 du Code de la consommation.",
  knew_formula: (f) => `J'ai bien pris connaissance de ma formule ${f} et de tout ce qui est inclus.`,
  understood_warranty: () => "J'ai bien compris les conditions de la garantie de continuité d'accompagnement et les obligations qui m'incombent pour en bénéficier.",
  commits_to_payment: () => "Je m'engage à honorer l'intégralité de mon paiement selon la modalité convenue.",
  respects_confidentiality: () => "Je m'engage à respecter la confidentialité des contenus de l'écosystème.",
};

interface AgreementSnapshot {
  id: string;
  text: string;
  checked: boolean;
  checked_at: string | null;
}

function expandAgreementsCompact(compact: string, formula: string): AgreementSnapshot[] {
  if (!compact || typeof compact !== "string") return [];
  return compact
    .split("|")
    .map((part) => {
      // couper au PREMIER « : » seulement : l'heure ISO en contient deux (jusqu'au
      // 02/11/2026, les contrats n'en gardaient que « 2026-11-01T18 »)
      const sep = part.indexOf(":");
      const id = sep < 0 ? part : part.slice(0, sep);
      const ts = sep < 0 ? "" : part.slice(sep + 1);
      const wordingFn = AGREEMENT_WORDING[id];
      if (!wordingFn) return null;
      return {
        id,
        text: wordingFn(formula || "PASS AL BARAKA"),
        checked: true,
        checked_at: ts || null,
      } as AgreementSnapshot;
    })
    .filter((a): a is AgreementSnapshot => a !== null);
}

// ═══════════════════════════════════════════════════════════════════════════
// CONTRATS V3 (13/11/2026) — le paiement vaut signature.
//
// Une commande v3 se reconnaît à sa case 1 « contrat_cgv » (snapshot compact).
// Le contrat est créé directement « signé » : le client l'a vu pré-rempli sur la
// page de paiement, a coché « J'ai lu et j'accepte le contrat et les CGV » puis
// cliqué « Commander avec obligation de paiement ». L'accès, la dette et la
// renonciation démarrent à ce premier paiement. Le PDF unique (contrat +
// attestation de renonciation + CGV) est produit et envoyé par la fonction
// `contrat-v3-envoyer`. Textes : supabase/functions/_shared/contrat_v3.ts.
// ═══════════════════════════════════════════════════════════════════════════
interface ArgsContratV3 {
  saleId: string;
  contactId: string | null;
  buyerProfileId: string | null;
  offre: OffreV3;
  module?: string | null;
  couponCode: string | null;
  amountTotal: number;
  amountOriginal: number;
  discountAmount: number;
  /** Montants des échéances, en euros, dans l'ordre. */
  echeances: number[];
  paymentModality: string;
  firstPaymentDate: string;
  customer: {
    first_name: string;
    last_name: string;
    email: string;
    phone: string;
    address: string;
    postal_code: string;
    city: string;
    country: string;
  };
  agreementsCompact: string;
  intentId?: string | null;
}

async function creerContratV3(
  supabase: SupabaseClient,
  args: ArgsContratV3,
): Promise<{ id: string; contract_number: string } | null> {
  const { data: existing } = await supabase
    .from("client_contracts")
    .select("id, contract_number")
    .eq("sale_id", args.saleId)
    .maybeSingle();
  if (existing) return existing as { id: string; contract_number: string };

  const now = new Date();
  const { data: numberData, error: numberErr } = await supabase.rpc("next_contract_number", {
    p_year: now.getUTCFullYear(),
    p_month: now.getUTCMonth() + 1,
  });
  if (numberErr || !numberData) {
    console.error("[contrat-v3] next_contract_number failed", numberErr);
    return null;
  }
  const numero = numeroContratV3(args.offre, numberData as string);

  // Preuve enregistrée par create-payment-intent (IP, navigateur) : par l'intent
  // quand on l'a, sinon la plus récente de cet email (abonnement, lien différé).
  type Preuve = { adresse_ip: string | null; navigateur: string | null };
  let preuve: Preuve | null = null as Preuve | null;
  if (args.intentId) {
    const { data } = await supabase
      .from("preuves_consentement")
      .select("adresse_ip, navigateur")
      .eq("stripe_intent_id", args.intentId)
      .maybeSingle();
    preuve = (data as Preuve | null) ?? null;
  }
  if (!preuve) {
    const { data } = await supabase
      .from("preuves_consentement")
      .select("adresse_ip, navigateur")
      .eq("email", args.customer.email)
      .gte("cree_le", new Date(Date.now() - 12 * 3600 * 1000).toISOString())
      .order("cree_le", { ascending: false })
      .limit(1)
      .maybeSingle();
    preuve = (data as Preuve | null) ?? null;
  }

  const { cases, accepteLe, donnees } = contratDepuisCommande({
    offre: args.offre,
    module: args.module ?? null,
    numero,
    couponCode: args.couponCode,
    amountTotal: args.amountTotal,
    discountAmount: args.discountAmount,
    echeances: args.echeances,
    firstPaymentDate: args.firstPaymentDate,
    customer: args.customer,
    agreementsCompact: args.agreementsCompact,
    ip: preuve?.adresse_ip ?? null,
    maintenant: now.toISOString(),
  });
  const n = Math.max(1, args.echeances.length);

  const { data: inserted, error } = await supabase
    .from("client_contracts")
    .insert({
      contract_number: numero,
      sale_id: args.saleId,
      contact_id: args.contactId,
      buyer_profile_id: args.buyerProfileId,
      template_key: `${args.offre}_v3`,
      client_first_name: args.customer.first_name,
      client_last_name: args.customer.last_name,
      client_email: args.customer.email,
      client_phone: args.customer.phone,
      client_address: args.customer.address,
      client_postal_code: args.customer.postal_code,
      client_city: args.customer.city,
      client_country: args.customer.country,
      amount_total: args.amountTotal,
      amount_original: args.amountOriginal,
      discount_amount: args.discountAmount,
      coupon_code: args.couponCode,
      payment_modality: args.paymentModality,
      installments_count: n,
      first_payment_date: args.firstPaymentDate,
      agreements_snapshot: cases,
      status: "signed",
      signed_at: accepteLe,
      signature_ip: preuve?.adresse_ip ?? null,
      signature_user_agent: preuve?.navigateur ?? null,
      contrat_version: VERSION_CONTRAT_V3,
      acces_active_le: now.toISOString(),
      donnees_contrat: { ...donnees, version_cgv: VERSION_CGV_V3, navigateur: preuve?.navigateur ?? null },
    })
    .select("id, contract_number")
    .single();
  if (error) {
    console.error("[contrat-v3] insert failed", error);
    return null;
  }
  const row = inserted as { id: string; contract_number: string };
  console.log(`[contrat-v3] ${row.contract_number} créé (accepté au paiement) pour la vente ${args.saleId}`);

  // PDF unique + e-mail. Attendu (borné) : le runtime peut s'arrêter dès la réponse.
  try {
    const envoi = fetch(`${SUPABASE_URL}/functions/v1/contrat-v3-envoyer`, {
      method: "POST",
      headers: { Authorization: `Bearer ${SUPABASE_SERVICE_ROLE_KEY}`, "Content-Type": "application/json" },
      body: JSON.stringify({ contract_id: row.id }),
    }).then(async (r) => {
      if (!r.ok) console.error(`[contrat-v3] envoi ${row.contract_number} : ${r.status} ${await r.text()}`);
    });
    const runtime = (globalThis as { EdgeRuntime?: { waitUntil?: (p: Promise<unknown>) => void } }).EdgeRuntime;
    if (runtime?.waitUntil) runtime.waitUntil(envoi);
    else await Promise.race([envoi, new Promise((r) => setTimeout(r, 25000))]);
  } catch (e) {
    console.error("[contrat-v3] déclenchement de l'envoi impossible", e);
  }
  return row;
}

/**
 * Déduit le template_key à utiliser pour générer la row client_contracts :
 *   - pass_standard / pass_conference (selon coupon is_conference)
 *   - liberty_standard / liberty_conference
 * Lit coupons.is_conference depuis la BDD via le service_role client.
 */
async function deduceTemplateKey(
  supabase: SupabaseClient,
  productType: "bon_commande" | "pass_liberty",
  couponCode: string | null,
): Promise<"pass_standard" | "pass_conference" | "liberty_standard" | "liberty_conference"> {
  const passOrLiberty = productType === "pass_liberty" ? "liberty" : "pass";
  if (!couponCode) {
    return `${passOrLiberty}_standard` as
      | "pass_standard"
      | "pass_conference"
      | "liberty_standard"
      | "liberty_conference";
  }
  const { data } = await supabase
    .from("coupons")
    .select("is_conference")
    .eq("code", couponCode.toUpperCase())
    .maybeSingle();
  const isConf = !!(data as { is_conference?: boolean } | null)?.is_conference;
  return `${passOrLiberty}_${isConf ? "conference" : "standard"}` as
    | "pass_standard"
    | "pass_conference"
    | "liberty_standard"
    | "liberty_conference";
}

/**
 * Formate "Comptant" ou "5 × 600,00 €" selon le breakdown.
 * Affiche la base (mensualité standard) ; la dernière qui absorbe les centimes
 * (Sprint O) n'est pas explicitée ici, c'est juste la modalité de référence
 * affichée au client. Le détail complet est dans `payments`.
 */
function formatPaymentModality(installments: number, baseCents: number, _lastCents: number): string {
  if (installments <= 1) return "Comptant";
  const base = (baseCents / 100).toLocaleString("fr-FR", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
  return `${installments} × ${base} €`;
}

/**
 * Crée la ligne client_contracts pour une vente bon_commande / pass_liberty.
 * Idempotent : si une ligne existe déjà pour le sale_id, retourne l'existant
 * sans erreur ; sinon, génère un contract_number séquentiel mensuel via la
 * RPC `next_contract_number`.
 * Returns l'objet créé OU l'existant OU null en cas d'erreur.
 */
async function ensureClientContract(
  supabase: SupabaseClient,
  args: {
    saleId: string;
    contactId: string;
    buyerProfileId: string | null;
    productType: "bon_commande" | "pass_liberty";
    couponCode: string | null;
    amountTotal: number;
    amountOriginal: number;
    discountAmount: number;
    installments: number;
    paymentModality: string;
    firstPaymentDate: string;
    customer: {
      first_name: string;
      last_name: string;
      email: string;
      phone: string;
      address: string;
      postal_code: string;
      city: string;
      country: string;
    };
    agreementsCompact: string;
    agreementsFormula: string;
    /** Contrats v3 : montants des échéances (euros) et intent pour retrouver la preuve. */
    echeances?: number[];
    intentId?: string | null;
  },
): Promise<{ id: string; contract_number: string } | null> {
  // Contrats v3 (13/11/2026) : commande passée avec les nouvelles cases → contrat
  // accepté au paiement (le paiement vaut signature), PDF unique envoyé.
  if (estCompactV3(args.agreementsCompact)) {
    return await creerContratV3(supabase, {
      saleId: args.saleId,
      contactId: args.contactId,
      buyerProfileId: args.buyerProfileId,
      offre: args.productType === "pass_liberty" ? "liberty" : "pass",
      couponCode: args.couponCode,
      amountTotal: args.amountTotal,
      amountOriginal: args.amountOriginal,
      discountAmount: args.discountAmount,
      echeances: args.echeances && args.echeances.length ? args.echeances : [args.amountTotal],
      paymentModality: args.paymentModality,
      firstPaymentDate: args.firstPaymentDate,
      customer: args.customer,
      agreementsCompact: args.agreementsCompact,
      intentId: args.intentId ?? null,
    });
  }
  // Idempotence : sale_id UNIQUE sur client_contracts
  const { data: existing } = await supabase
    .from("client_contracts")
    .select("id, contract_number")
    .eq("sale_id", args.saleId)
    .maybeSingle();
  if (existing) {
    console.log(
      `[client_contracts] sale_id=${args.saleId} already has contract ${(existing as { contract_number: string }).contract_number}, skip`,
    );
    return existing as { id: string; contract_number: string };
  }

  const templateKey = await deduceTemplateKey(supabase, args.productType, args.couponCode);
  const now = new Date();
  const { data: numberData, error: numberErr } = await supabase.rpc("next_contract_number", {
    p_year: now.getUTCFullYear(),
    p_month: now.getUTCMonth() + 1,
  });
  if (numberErr || !numberData) {
    console.error("[client_contracts] next_contract_number failed", numberErr);
    return null;
  }
  const contractNumber = numberData as string;

  const agreements = expandAgreementsCompact(args.agreementsCompact, args.agreementsFormula);

  const { data: inserted, error } = await supabase
    .from("client_contracts")
    .insert({
      contract_number: contractNumber,
      sale_id: args.saleId,
      contact_id: args.contactId,
      buyer_profile_id: args.buyerProfileId,
      template_key: templateKey,
      client_first_name: args.customer.first_name,
      client_last_name: args.customer.last_name,
      client_email: args.customer.email,
      client_phone: args.customer.phone,
      client_address: args.customer.address,
      client_postal_code: args.customer.postal_code,
      client_city: args.customer.city,
      client_country: args.customer.country,
      amount_total: args.amountTotal,
      amount_original: args.amountOriginal,
      discount_amount: args.discountAmount,
      coupon_code: args.couponCode,
      payment_modality: args.paymentModality,
      installments_count: args.installments,
      first_payment_date: args.firstPaymentDate,
      agreements_snapshot: agreements,
      status: "pending_signature",
    })
    .select("id, contract_number")
    .single();

  if (error) {
    console.error("[client_contracts] insert failed", error);
    return null;
  }
  const insertedRow = inserted as { id: string; contract_number: string };
  console.log(
    `[client_contracts] created ${insertedRow.contract_number} for sale ${args.saleId}`,
  );
  return insertedRow;
}

interface BonCommandeIds {
  paymentIntentId?: string | null;
  subscriptionId?: string | null;
  invoiceId?: string | null;
}

/**
 * Idempotent creation of profile + contact + sale + N payments from a
 * bon_commande PaymentIntent or Subscription invoice. Reads all customer
 * info from metadata (set when creating the PaymentIntent/Subscription).
 *
 * If a sale already exists for the given stripe IDs, this is a no-op.
 * Otherwise it creates everything and invokes the access email.
 *
 * The first payment is marked "paid" with paid_at=today and the given PI/invoice.
 */
async function ensureBonCommandeOrder(
  supabase: SupabaseClient,
  metadata: Record<string, string>,
  ids: BonCommandeIds,
): Promise<void> {
  // 2 sources possibles : "bon_commande" (PASS AL BARAKA) ou "pass_liberty"
  const source = metadata.source;
  if (source !== "bon_commande" && source !== "pass_liberty") return;
  const isLiberty = source === "pass_liberty";

  // Configuration produit (paramétrée selon source)
  // Sprint Q (17/05/2026) : totalGross lu en priorite depuis metadata Stripe
  // (`total_brut_cents` envoye par create-payment-intent qui lit la table offers).
  // Fallback hardcoded au prix actuel du catalog au cas ou la metadata manque
  // (vieilles ventes pre-Sprint Q).
  const metaTotalBrutCents = Number(metadata.total_brut_cents) || 0;
  const totalGrossFromMeta = metaTotalBrutCents > 0 ? metaTotalBrutCents / 100 : null;
  const productCfg = isLiberty
    ? {
        productName: "PASS LIBERTY",
        totalGross: totalGrossFromMeta ?? 5000,
        passType: "liberty" as const,
        maxInstallments: 10,
        logTag: "[liberty]",
        sendOnboardingEmail: true,
      }
    : {
        productName: "PASS AL BARAKA",
        totalGross: totalGrossFromMeta ?? 3000,
        passType: "al_baraka" as const,
        maxInstallments: 8,
        logTag: "[bon_commande]",
        sendOnboardingEmail: true,
      };

  const email = String(metadata.customer_email || "").trim().toLowerCase();
  const fullName = String(metadata.customer_full_name || "").trim();
  if (!email || !fullName) {
    console.error(`${productCfg.logTag} missing email/fullName in metadata`, metadata);
    return;
  }

  const installments = Math.max(
    1,
    Math.min(productCfg.maxInstallments, Number(metadata.installments) || 1),
  );
  const discountPercent = Number(metadata.discount_percent) || 0;
  const couponCode = metadata.coupon_code || null;

  // Idempotency: look up sale by any of the stripe ids
  let existingSale: { id: string } | null = null;
  if (ids.paymentIntentId) {
    const { data } = await supabase
      .from("payments")
      .select("sale_id")
      .eq("stripe_payment_intent_id", ids.paymentIntentId)
      .limit(1);
    if (data && data.length > 0) existingSale = { id: data[0].sale_id };
  }
  if (!existingSale && ids.subscriptionId) {
    const { data } = await supabase
      .from("payments")
      .select("sale_id")
      .eq("stripe_subscription_id", ids.subscriptionId)
      .limit(1);
    if (data && data.length > 0) existingSale = { id: data[0].sale_id };
  }

  if (existingSale) {
    // Already created by a previous event, just ensure first payment is paid.
    await markFirstPaymentPaid(supabase, existingSale.id, ids);
    return;
  }

  // Find or create profile
  let profileId: string | null = null;

  const { data: existingProfile } = await supabase
    .from("profiles")
    .select("id, origin")
    .eq("email", email)
    .maybeSingle();

  if (existingProfile) {
    profileId = existingProfile.id;
    if (existingProfile.origin === "manual") {
      await supabase.from("profiles").update({ origin: "bon_commande" }).eq("id", profileId);
    }
  } else {
    const { data: created, error: createErr } = await supabase.auth.admin.createUser({
      email,
      email_confirm: true,
      user_metadata: { full_name: fullName },
    });

    if (created?.user?.id) {
      profileId = created.user.id;
    } else {
      const msg = String(createErr?.message || "").toLowerCase();
      const alreadyExists =
        msg.includes("already") ||
        msg.includes("exist") ||
        msg.includes("registered");

      if (!alreadyExists) {
        console.error("[bon_commande] createUser failed (non-conflict):", createErr);
        throw createErr ?? new Error("createUser returned no user");
      }

      console.warn(`[bon_commande] auth.users already has ${email}, fetching existing id`);
      try {
        const { data: list } = await supabase.auth.admin.listUsers({ page: 1, perPage: 1000 });
        const existing = list?.users?.find(
          (u: { email?: string | null }) => (u.email || "").toLowerCase() === email,
        );
        if (!existing?.id) {
          throw new Error(`auth user with email ${email} not found via listUsers`);
        }
        profileId = existing.id;
      } catch (e) {
        console.error("[bon_commande] listUsers failed:", e);
        throw e;
      }
    }

    // Ensure profiles row exists (handle_new_user trigger may not have fired
    // for pre-existing auth users whose profile row was deleted or desynced).
    await supabase
      .from("profiles")
      .upsert(
        {
          id: profileId,
          email,
          full_name: fullName || email,
          phone: metadata.customer_phone || null,
          address: metadata.customer_address || null,
          postal_code: metadata.customer_postal_code || null,
          city: metadata.customer_city || null,
          country: normalizeCountryToFrName(metadata.customer_country),
          role: "apporteur",
          origin: "bon_commande",
        },
        { onConflict: "id" },
      );
  }

  // Upsert contact
  // contacts has a UNIQUE index on lower(email), not on email directly,
  // so upsert with onConflict:"email" fails. Use the existing RPC which
  // handles email/phone deduplication correctly.
  const { data: contactId, error: contactErr } = await supabase.rpc(
    "find_or_create_contact",
    {
      p_email: email,
      p_phone: metadata.customer_phone || "",
      p_full_name: fullName || null,
    },
  );

  if (contactErr || !contactId) {
    console.error("[bon_commande] find_or_create_contact failed:", contactErr);
    throw contactErr ?? new Error("find_or_create_contact returned null");
  }

  const contact = { id: contactId as string };

  // ── Acompte : applicable uniquement pour PASS AL BARAKA (le checkout
  //    Liberty n'utilise pas le payment_code). Si le checkout a lookup un
  //    payment_code, l'acompte est déjà déduit côté Stripe (payable_cents).
  //    On lie la vente principale à la vente acompte via parent_sale_id.
  const payableCents = Number(metadata.payable_cents) || 0;
  const acompteSaleIds = isLiberty
    ? []
    : (metadata.acompte_sale_ids || "")
        .split(",")
        .map((s) => s.trim())
        .filter(Boolean);

  // amount_ht = ce qui est PAYÉ via cette vente.
  // discount_amount = la remise appliquée sur le brut.
  //
  // Sprint P (17/05/2026) : on lit en priorite `discount_cents` (envoye par
  // create-payment-intent depuis Sprint P, supporte fixed_eur + percent).
  // Fallback sur l'ancien calcul via `discount_percent` pour les ventes en
  // cours pre-Sprint P (rétrocompat).
  const discountCentsMeta = Number(metadata.discount_cents) || 0;
  const discountAmount = discountCentsMeta > 0
    ? discountCentsMeta / 100
    : Math.round(((productCfg.totalGross * discountPercent) / 100) * 100) / 100;
  const totalNet =
    payableCents > 0
      ? payableCents / 100
      : productCfg.totalGross - discountAmount; // fallback

  // Lien vers le 1er acompte (le plus ancien si plusieurs cumulés)
  let parentSaleId: string | null = null;
  if (acompteSaleIds.length > 0) {
    const { data: oldestAcompte } = await supabase
      .from("sales")
      .select("id, created_at")
      .in("id", acompteSaleIds)
      .order("created_at", { ascending: true })
      .limit(1)
      .maybeSingle();
    parentSaleId = oldestAcompte?.id || null;
  }

  const { data: sale, error: saleErr } = await supabase
    .from("sales")
    .insert({
      contact_id: contact.id,
      buyer_profile_id: profileId,
      product: productCfg.productName,
      amount_ht: totalNet,
      discount_amount: discountAmount,
      coupon_code: couponCode,
      mensualites: installments,
      sale_type: "bon_commande",
      parent_sale_id: parentSaleId,
      stripe_session_id: null,
      payment_status: "pending",
      sold_at: new Date().toISOString(),
    })
    .select("id")
    .single();

  if (saleErr || !sale) {
    console.error(`${productCfg.logTag} sale insert failed:`, saleErr);
    throw saleErr ?? new Error("sale insert failed");
  }

  // Decoupage exact "derniere absorbe les centimes" (cf. Sprint O — 17/05/2026).
  // Garantit sum(amount) == amount_ht au centime pres. La derniere mensualite
  // est ≥ aux N-1 premieres (de 0 a N-1 centimes max). Cote Stripe, le
  // Subscription Schedule cree par create-payment-intent emet bien des
  // invoices alignees (phase 1 a baseCents x N-1, phase 2 a lastCents x 1).
  const totalCentsBon = Math.round(totalNet * 100);
  const breakdownCents = splitIntoInstallmentsCents(totalCentsBon, installments);
  const today = new Date();

  const rows = breakdownCents.map((cents, i) => ({
    sale_id: sale.id,
    contact_id: contact.id,
    payment_number: i + 1,
    total_payments: installments,
    amount: cents / 100,
    due_date: addMonthsISO(today, i),
    status: "pending" as const,
    payment_method: "stripe",
    stripe_subscription_id: ids.subscriptionId || null,
  }));

  const { error: paymentsErr } = await supabase.from("payments").insert(rows);
  if (paymentsErr) {
    console.error(`${productCfg.logTag} payments insert failed:`, paymentsErr);
    throw paymentsErr;
  }

  await markFirstPaymentPaid(supabase, sale.id, ids);

  // Grant pass (al_baraka ou liberty) pour débloquer parcours + formations
  // via PassGuard. Idempotent: skip si un pass actif existe déjà.
  try {
    const { data: existingPass } = await supabase
      .from("user_passes")
      .select("id")
      .eq("user_id", profileId!)
      .eq("pass_type", productCfg.passType)
      .is("revoked_at", null)
      .limit(1);
    if (!existingPass || existingPass.length === 0) {
      await supabase.from("user_passes").insert({
        user_id: profileId,
        pass_type: productCfg.passType,
        notes: `auto-granted on ${source} payment`,
      });
      console.log(
        `${productCfg.logTag} pass ${productCfg.passType} granted to profile=${profileId}`,
      );
    }
  } catch (e) {
    console.error(`${productCfg.logTag} grant pass failed:`, e);
  }

  console.log(
    `${productCfg.logTag} created profile=${profileId} sale=${sale.id} installments=${installments}`,
  );

  // ── Phase 5 (19/05/2026) — Génération auto contrat client ────────────────
  // Crée la row client_contracts (snapshot complet) pour que le client puisse
  // signer son contrat depuis /contract/:id. Idempotent via sale_id UNIQUE.
  // Le wording des 5 cases est reconstruit depuis le format compact stocké
  // dans Stripe metadata par create-payment-intent v18.
  const firstSpace = fullName.indexOf(" ");
  const firstName = firstSpace > 0 ? fullName.slice(0, firstSpace).trim() : fullName.trim();
  const lastName = firstSpace > 0 ? fullName.slice(firstSpace + 1).trim() : "";
  const todayIso = todayISO();
  const baseCentsForModality = Number(metadata.base_payment_cents) || (breakdownCents[0] ?? 0);
  const lastCentsForModality =
    Number(metadata.last_payment_cents) || (breakdownCents[breakdownCents.length - 1] ?? 0);
  const paymentModality = formatPaymentModality(
    installments,
    baseCentsForModality,
    lastCentsForModality,
  );
  let createdContract: { id: string; contract_number: string } | null = null;
  try {
    createdContract = await ensureClientContract(supabase, {
      saleId: sale.id,
      contactId: contact.id,
      buyerProfileId: profileId,
      productType: source as "bon_commande" | "pass_liberty",
      couponCode,
      amountTotal: totalNet,
      amountOriginal: productCfg.totalGross,
      discountAmount,
      installments,
      paymentModality,
      firstPaymentDate: todayIso,
      customer: {
        first_name: firstName,
        last_name: lastName,
        email,
        phone: String(metadata.customer_phone || ""),
        address: String(metadata.customer_address || ""),
        postal_code: String(metadata.customer_postal_code || ""),
        city: String(metadata.customer_city || ""),
        country: normalizeCountryToFrName(metadata.customer_country) || "",
      },
      agreementsCompact: String(metadata.agreements_compact || ""),
      agreementsFormula: String(metadata.agreements_formula || ""),
      echeances: breakdownCents.map((c) => c / 100),
      intentId: ids.paymentIntentId ?? null,
    });
  } catch (e) {
    console.error(`${productCfg.logTag} ensureClientContract failed:`, e);
  }

  // Upgrade AL BARAKA -> Liberty (10/06/2026) : détecte si ce paiement Liberty
  // est un upgrade d'un membre AL BARAKA existant, pour envoyer le mail "ton
  // compte a été upgradé" (sans lien recovery) au lieu de l'onboarding standard.
  // Signal fiable = coupon LIBERTY1000 APPLIQUÉ : le garde-fou serveur
  // (validate_coupon + create-payment-intent) garantit qu'un pass al_baraka
  // actif existait sur l'email, sinon le paiement aurait été refusé en amont.
  // Fallback défensif = présence d'un pass al_baraka actif sur le profil
  // (couvre un upgrade futur hors coupon). Non bloquant.
  let isLibertyUpgrade = false;
  if (source === "pass_liberty") {
    const couponIsUpgrade = String(couponCode || "").toUpperCase() === "LIBERTY1000";
    let hadAlBaraka = false;
    if (!couponIsUpgrade) {
      try {
        const { data: ab } = await supabase
          .from("user_passes")
          .select("id")
          .eq("user_id", profileId!)
          .eq("pass_type", "al_baraka")
          .is("revoked_at", null)
          .limit(1);
        hadAlBaraka = !!(ab && ab.length > 0);
      } catch (e) {
        console.error(`${productCfg.logTag} hadAlBaraka check failed:`, e);
      }
    }
    isLibertyUpgrade = couponIsUpgrade || hadAlBaraka;
  }

  // Email d'onboarding (création password + accès plateforme)
  if (productCfg.sendOnboardingEmail) {
    try {
      const res = await fetch(
        `${SUPABASE_URL}/functions/v1/send-apporteur-access-email`,
        {
          method: "POST",
          headers: {
            Authorization: `Bearer ${SUPABASE_SERVICE_ROLE_KEY}`,
            "Content-Type": "application/json",
          },
          body: JSON.stringify({
            user_ids: [profileId],
            // La vente : elle déclenche le bloc contractuel de l'e-mail
            // (récapitulatif, CGV, renonciation). Sans elle, l'e-mail reste
            // un simple message d'accès — ce qui est le cas d'un accès
            // accordé à la main ou d'un upgrade offert.
            sale_id: sale.id,
            pass_type: productCfg.passType, // "al_baraka" ou "liberty"
            // Sprint T (18/05/2026) : bouton Discord pour tous les Pass
            include_discord_button: true,
            // Upgrade (10/06/2026) : mail "compte upgradé" sans lien recovery
            // si membre AL BARAKA -> Liberty (coupon LIBERTY1000 / pass al_baraka existant)
            is_upgrade: isLibertyUpgrade,
            // Phase 6 (19/05/2026) : la signature du contrat est gérée dans
            // le wizard /onboarding (étape 1/2). Un seul CTA dans l'email.
          }),
        },
      );
      if (!res.ok) {
        const text = await res.text();
        console.error(`${productCfg.logTag} access-email failed ${res.status}: ${text}`);
      } else {
        console.log(`${productCfg.logTag} access-email sent to profile=${profileId}`);
      }
    } catch (e) {
      console.error(`${productCfg.logTag} failed to invoke access-email:`, e);
    }
  }
}

async function markFirstPaymentPaid(
  supabase: SupabaseClient,
  saleId: string,
  ids: BonCommandeIds,
): Promise<void> {
  const patch: Record<string, unknown> = {
    status: "paid",
    paid_at: todayISO(),
  };
  if (ids.paymentIntentId) patch.stripe_payment_intent_id = ids.paymentIntentId;
  if (ids.invoiceId) patch.stripe_invoice_id = ids.invoiceId;

  // Update + récupère l'id pour déclencher la facture client
  const { data: updated } = await supabase
    .from("payments")
    .update(patch)
    .eq("sale_id", saleId)
    .eq("payment_number", 1)
    .eq("status", "pending")
    .select("id")
    .maybeSingle();

  if (updated?.id) {
    triggerClientInvoice(updated.id);
  }
}

/**
 * Déclenche la génération + envoi de la facture client en arrière-plan.
 * Non-bloquant : si la function échoue, on log mais on n'interrompt pas
 * le flow Stripe (la facture peut être (re)générée manuellement plus tard
 * via /payments → bouton facture).
 */
function triggerClientInvoice(payment_id: string): void {
  fetch(`${SUPABASE_URL}/functions/v1/generate-client-invoice`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${SUPABASE_SERVICE_ROLE_KEY}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({ payment_id, send_email: true }),
  })
    .then(async (res) => {
      if (!res.ok) {
        const text = await res.text();
        console.error(`[client-invoice] failed ${res.status}: ${text}`);
      } else {
        console.log(`[client-invoice] generated and sent for payment=${payment_id}`);
      }
    })
    .catch((e) => console.error("[client-invoice] invoke failed:", e));
}

/**
 * CUSTOM_LINK — création idempotente de contact + sale + N payments depuis
 * un lien de paiement sur mesure (table payment_links).
 *
 * Aucune vente n'existe avant le paiement : c'est cette fonction qui crée
 * tout au moment du paiement réussi. Appelée :
 *   - depuis handlePaymentIntentSucceeded (mode immédiat) → markFirstPaid=true
 *   - depuis handleCustomLinkSubscriptionCreated (mode différé, trial) →
 *     markFirstPaid=false (rien n'est encore débité), baseDate=trial_end.
 *
 * Idempotent : si le payment_link a déjà un sale_id, ou si une sale existe
 * déjà pour les stripe ids, on ne recrée rien.
 */
async function ensureCustomLinkOrder(
  supabase: SupabaseClient,
  metadata: Record<string, string>,
  ids: BonCommandeIds,
  opts: { markFirstPaid: boolean; baseDate?: Date },
): Promise<void> {
  if (metadata.source !== "custom_link") return;

  const linkId = metadata.payment_link_id;
  if (!linkId) {
    console.error("[custom_link] missing payment_link_id in metadata");
    return;
  }

  const email = String(metadata.customer_email || "").trim().toLowerCase();
  const fullName = String(metadata.customer_full_name || "").trim();
  if (!email || !fullName) {
    console.error("[custom_link] missing email/fullName in metadata", metadata);
    return;
  }

  const productLabel = String(metadata.product || "Paiement sur mesure");
  const installments = Math.max(1, Number(metadata.installments) || 1);
  const totalCents = Number(metadata.total_cents) || 0;
  const firstPaymentCents = Number(metadata.first_payment_cents) || 0;
  if (totalCents < 1 || firstPaymentCents < 1) {
    console.error("[custom_link] invalid amounts in metadata", metadata);
    return;
  }

  // ── Idempotency 1 : le lien a-t-il déjà une vente ? ──
  // On lit aussi grants_* pour pouvoir creer l'enrollment plus bas si besoin.
  const { data: linkRow } = await supabase
    .from("payment_links")
    .select("id, status, sale_id, grants_offer_id, grants_formation_ids, auto_generated")
    .eq("id", linkId)
    .maybeSingle();
  if (linkRow?.sale_id) {
    if (opts.markFirstPaid) {
      await markFirstPaymentPaid(supabase, linkRow.sale_id, ids);
    }
    console.log(`[custom_link] sale already exists for link=${linkId}, idempotent`);
    return;
  }

  // ── Idempotency 2 : une vente existe-t-elle déjà via les stripe ids ? ──
  let existingSaleId: string | null = null;
  if (ids.subscriptionId) {
    const { data } = await supabase
      .from("payments")
      .select("sale_id")
      .eq("stripe_subscription_id", ids.subscriptionId)
      .limit(1);
    if (data && data.length > 0) existingSaleId = data[0].sale_id;
  }
  if (!existingSaleId && ids.paymentIntentId) {
    const { data } = await supabase
      .from("payments")
      .select("sale_id")
      .eq("stripe_payment_intent_id", ids.paymentIntentId)
      .limit(1);
    if (data && data.length > 0) existingSaleId = data[0].sale_id;
  }
  if (existingSaleId) {
    if (opts.markFirstPaid) {
      await markFirstPaymentPaid(supabase, existingSaleId, ids);
    }
    await supabase
      .from("payment_links")
      .update({
        status: "paid",
        sale_id: existingSaleId,
        paid_at: new Date().toISOString(),
      })
      .eq("id", linkId)
      .neq("status", "paid");
    console.log(`[custom_link] sale ${existingSaleId} already created, link backfilled`);
    return;
  }

  // ── Contact ──
  const { data: contactId, error: contactErr } = await supabase.rpc(
    "find_or_create_contact",
    {
      p_email: email,
      p_phone: metadata.customer_phone || "",
      p_full_name: fullName || null,
    },
  );
  if (contactErr || !contactId) {
    console.error("[custom_link] find_or_create_contact failed:", contactErr);
    throw contactErr ?? new Error("find_or_create_contact returned null");
  }

  // ── Vente ──
  const { data: sale, error: saleErr } = await supabase
    .from("sales")
    .insert({
      contact_id: contactId,
      product: productLabel,
      amount_ht: totalCents / 100,
      discount_amount: 0,
      mensualites: installments,
      sale_type: "custom_link",
      payment_status: "pending",
      sold_at: new Date().toISOString(),
    })
    .select("id")
    .single();
  if (saleErr || !sale) {
    console.error("[custom_link] sale insert failed:", saleErr);
    throw saleErr ?? new Error("sale insert failed");
  }

  // ── Échéances ──
  // Sprint O (17/05/2026) : algo "DERNIERE absorbe les centimes" (au lieu de
  // l'ancien "1re absorbe"). Garantit sum(payments) == total_cents pile et
  // cohérence avec le Subscription Schedule cote create-payment-intent qui
  // emet phase 1 (N-1 invoices a baseCents) + phase 2 (1 invoice a lastCents).
  //
  // Note retrocompat : firstPaymentCents reste dans la metadata pour les
  // anciennes ventes en cours (logique aucun impact ici, on n'utilise plus).
  const breakdownCents = splitIntoInstallmentsCents(totalCents, installments);
  const baseDate = opts.baseDate ?? new Date();
  const rows = breakdownCents.map((cents, i) => ({
    sale_id: sale.id,
    contact_id: contactId,
    payment_number: i + 1,
    total_payments: installments,
    amount: cents / 100,
    due_date: addMonthsISO(baseDate, i),
    status: "pending" as const,
    payment_method: "stripe",
    stripe_subscription_id: ids.subscriptionId || null,
  }));
  const { error: paymentsErr } = await supabase.from("payments").insert(rows);
  if (paymentsErr) {
    console.error("[custom_link] payments insert failed:", paymentsErr);
    throw paymentsErr;
  }

  // ── 1re échéance payée (mode immédiat uniquement) ──
  if (opts.markFirstPaid) {
    await markFirstPaymentPaid(supabase, sale.id, ids);
  }

  // ── Bascule le lien en "payé" ──
  await supabase
    .from("payment_links")
    .update({
      status: "paid",
      sale_id: sale.id,
      paid_at: new Date().toISOString(),
    })
    .eq("id", linkId);

  // ── Application des grants_* (perimetre d'acces) ──
  // Si le lien a des grants (formations a la carte ou pass), on cree le
  // profile (auth user + profiles) + l'enrollment ou le pass associes. Mode
  // identique a ensureBonCommandeOrder : access auto-grant + email d'acces.
  //
  // Pour un lien custom CEO classique sans grants_* (juste un encaissement),
  // ce bloc est skip → comportement actuel inchange.
  if (linkRow && (linkRow.grants_offer_id || (linkRow.grants_formation_ids && linkRow.grants_formation_ids.length > 0))) {
    try {
      await applyPaymentLinkGrants(supabase, {
        saleId: sale.id,
        email,
        fullName,
        metadata,
        grantsOfferId: linkRow.grants_offer_id,
        grantsFormationIds: linkRow.grants_formation_ids ?? [],
        autoGenerated: !!linkRow.auto_generated,
      });
    } catch (e) {
      // On ne fail PAS le webhook si l'application des grants echoue : la
      // vente est deja persistee, l'admin peut rejouer manuellement. On log
      // explicitement pour pouvoir corriger.
      console.error(
        `[custom_link/grants] applyPaymentLinkGrants failed for sale=${sale.id} link=${linkId}:`,
        e,
      );
    }
  }

  // ── Contrats v3 (13/11/2026) : Pass, Liberty ou module à la carte vendu par lien ──
  // Avant, une vente par lien ne produisait aucun contrat. Désormais, si le client
  // a coché les cases v3, son contrat accepté et l'attestation lui sont envoyés.
  const offreV3 = offreDeFormule(metadata.agreements_formula);
  if (offreV3 && estCompactV3(metadata.agreements_compact)) {
    try {
      const { data: venteRow } = await supabase.from("sales").select("buyer_profile_id").eq("id", sale.id).maybeSingle();
      const firstSpace = fullName.indexOf(" ");
      const discount = (Number(metadata.discount_cents) || 0) / 100;
      const echeances = breakdownCents.map((c) => c / 100);
      await creerContratV3(supabase, {
        saleId: sale.id,
        contactId: contactId as string,
        buyerProfileId: (venteRow as { buyer_profile_id?: string | null } | null)?.buyer_profile_id ?? null,
        offre: offreV3,
        module: offreV3 === "carte" ? productLabel : null,
        couponCode: String(metadata.coupon_code || "") || null,
        amountTotal: totalCents / 100,
        amountOriginal: totalCents / 100 + discount,
        discountAmount: discount,
        echeances,
        paymentModality: formatPaymentModality(installments, breakdownCents[0] ?? totalCents, breakdownCents[breakdownCents.length - 1] ?? totalCents),
        firstPaymentDate: addMonthsISO(baseDate, 0),
        customer: {
          first_name: firstSpace > 0 ? fullName.slice(0, firstSpace).trim() : fullName,
          last_name: firstSpace > 0 ? fullName.slice(firstSpace + 1).trim() : "",
          email,
          phone: String(metadata.customer_phone || ""),
          address: String(metadata.customer_address || ""),
          postal_code: String(metadata.customer_postal_code || ""),
          city: String(metadata.customer_city || ""),
          country: normalizeCountryToFrName(metadata.customer_country) || String(metadata.customer_country || ""),
        },
        agreementsCompact: String(metadata.agreements_compact || ""),
        intentId: ids.paymentIntentId ?? null,
      });
    } catch (e) {
      console.error(`[custom_link] contrat v3 non créé pour la vente ${sale.id}:`, e);
    }
  }

  console.log(
    `[custom_link] created sale=${sale.id} contact=${contactId} installments=${installments} markFirstPaid=${opts.markFirstPaid}`,
  );
}

/**
 * Applique le perimetre d'acces (grants_*) d'un payment_link apres creation
 * de la vente. Cree le profile (auth user + row profiles) si necessaire,
 * met a jour sale.buyer_profile_id, puis :
 *   - grants_formation_ids : INSERT formation_enrollments (source='a_la_carte')
 *     idempotent grace au UNIQUE INDEX (user_id, formation_id).
 *   - grants_offer_id : reserve pour Sprint H (pass AL BARAKA / Liberty via
 *     un lien custom). Pour l'instant, log seulement.
 *
 * Email d'acces : envoye via send-apporteur-access-email pour que le client
 * puisse se loguer et acceder a la formation immediatement (meme en mode
 * differe : il a achete, il a l'acces).
 */
async function applyPaymentLinkGrants(
  supabase: SupabaseClient,
  args: {
    saleId: string;
    email: string;
    fullName: string;
    metadata: Record<string, string>;
    grantsOfferId: string | null;
    grantsFormationIds: string[];
    autoGenerated: boolean;
  },
): Promise<void> {
  const { saleId, email, fullName, metadata, grantsOfferId, grantsFormationIds } = args;
  const logTag = args.autoGenerated ? "[formation_a_la_carte]" : "[custom_link/grants]";

  // ── Find or create profile (pattern bon_commande lignes 192-260) ──
  let profileId: string | null = null;

  const { data: existingProfile } = await supabase
    .from("profiles")
    .select("id, origin")
    .eq("email", email)
    .maybeSingle();

  if (existingProfile) {
    profileId = existingProfile.id;
    if (existingProfile.origin === "manual") {
      await supabase.from("profiles").update({ origin: "a_la_carte" }).eq("id", profileId);
    }
  } else {
    const { data: created, error: createErr } = await supabase.auth.admin.createUser({
      email,
      email_confirm: true,
      user_metadata: { full_name: fullName },
    });

    if (created?.user?.id) {
      profileId = created.user.id;
    } else {
      const msg = String(createErr?.message || "").toLowerCase();
      const alreadyExists =
        msg.includes("already") || msg.includes("exist") || msg.includes("registered");
      if (!alreadyExists) {
        console.error(`${logTag} createUser failed:`, createErr);
        throw createErr ?? new Error("createUser returned no user");
      }
      // L'utilisateur existe dans auth.users mais pas dans profiles (cas rare)
      const { data: list } = await supabase.auth.admin.listUsers({ page: 1, perPage: 1000 });
      const existing = list?.users?.find(
        (u: { email?: string | null }) => (u.email || "").toLowerCase() === email,
      );
      if (!existing?.id) {
        throw new Error(`auth user with email ${email} not found via listUsers`);
      }
      profileId = existing.id;
    }

    // Ensure profiles row exists
    await supabase
      .from("profiles")
      .upsert(
        {
          id: profileId,
          email,
          full_name: fullName || email,
          phone: metadata.customer_phone || null,
          address: metadata.customer_address || null,
          postal_code: metadata.customer_postal_code || null,
          city: metadata.customer_city || null,
          country: normalizeCountryToFrName(metadata.customer_country),
          role: "apporteur",
          origin: args.autoGenerated ? "a_la_carte" : "custom_link",
        },
        { onConflict: "id" },
      );
  }

  if (!profileId) {
    throw new Error("profileId is null after find_or_create");
  }

  // ── Attache buyer_profile_id sur la vente ──
  await supabase.from("sales").update({ buyer_profile_id: profileId }).eq("id", saleId);

  // ── Grants : formations a la carte ──
  if (grantsFormationIds.length > 0) {
    const enrollmentRows = grantsFormationIds.map((formationId) => ({
      user_id: profileId,
      formation_id: formationId,
      source: "a_la_carte" as const,
      notes: `Achat via payment_link sale=${saleId}`,
    }));
    // ON CONFLICT (user_id, formation_id) DO NOTHING grace au UNIQUE INDEX existant.
    // Supabase ne supporte pas `.onConflict()` chainable mais upsert le gere.
    const { error: enrollErr } = await supabase
      .from("formation_enrollments")
      .upsert(enrollmentRows, { onConflict: "user_id,formation_id", ignoreDuplicates: true });
    if (enrollErr) {
      console.error(`${logTag} formation_enrollments insert failed:`, enrollErr);
      // On continue : la vente est OK, l'enrollment pourra etre cree manuellement.
    } else {
      console.log(
        `${logTag} granted ${grantsFormationIds.length} formation(s) to profile=${profileId}`,
      );
    }
  }

  // ── Grants : Pass via offer (Sprint H) ──
  // Lit la categorie de l'offre liee : 'al_baraka', 'al_baraka_200' ou
  // 'liberty' (validee par la RPC create_payment_link → garantie de ne jamais
  // avoir 'a_la_carte' ici).
  // Insert un user_pass idempotent : skip si le user a deja un pass actif du
  // meme type. Pattern aligne avec ensureBonCommandeOrder lignes 366-386.
  // Sprint T (18/05/2026) : trace le pass_type accorde pour adapter le mail
  // (subject + bouton Discord) lors de l'envoi plus bas.
  let grantedPassType: "al_baraka" | "liberty" | null = null;
  if (grantsOfferId) {
    try {
      const { data: offerRow } = await supabase
        .from("offers")
        .select("category")
        .eq("id", grantsOfferId)
        .maybeSingle();
      const cat = offerRow?.category as string | undefined;
      // 23/09/2026 : l'offre « Al Baraka 200 €/mois » a sa propre categorie
      // (al_baraka_200) pour que les codes promo du Pass a 3 000 € ne soient
      // pas valables dessus. Ce qu'elle vend reste le Pass AL BARAKA :
      // meme pass, meme onboarding, meme Discord.
      const passType =
        cat === "al_baraka" || cat === "al_baraka_200"
          ? "al_baraka"
          : cat === "liberty"
            ? "liberty"
            : null;
      if (passType) {
        grantedPassType = passType;
        const { data: existingPass } = await supabase
          .from("user_passes")
          .select("id")
          .eq("user_id", profileId)
          .eq("pass_type", passType)
          .is("revoked_at", null)
          .limit(1);
        if (!existingPass || existingPass.length === 0) {
          const { error: passErr } = await supabase.from("user_passes").insert({
            user_id: profileId,
            pass_type: passType,
            notes: `auto-granted via payment_link grants_offer_id sale=${saleId}`,
          });
          if (passErr) {
            console.error(`${logTag} user_passes insert failed:`, passErr);
          } else {
            console.log(`${logTag} granted pass=${passType} to profile=${profileId}`);
          }
        } else {
          console.log(`${logTag} pass=${passType} already active for profile=${profileId}, skip`);
        }
      } else {
        console.warn(
          `${logTag} grants_offer_id=${grantsOfferId} has unexpected category="${cat}", skipping pass grant`,
        );
      }
    } catch (e) {
      console.error(`${logTag} grants_offer_id processing failed:`, e);
    }
  }

  // ── Email d'acces (createPassword + login) ──
  // Sprint T : si un Pass (AL BARAKA ou Liberty) a ete accorde, l'email
  // inclut un bouton "Rejoindre l'espace Discord" + le bon subject/wording.
  // Pour les formations a la carte (pas de pass), email generique sans Discord.
  // `saleId` déclenche le bloc contractuel de l'e-mail (récapitulatif, CGV en
  // pièce jointe, phrase de renonciation). Il est toujours présent ici : ce
  // chemin n'est emprunté qu'après une vente.
  const emailBody: Record<string, unknown> = { user_ids: [profileId], sale_id: saleId };
  if (grantedPassType) {
    emailBody.pass_type = grantedPassType;
    emailBody.include_discord_button = true;
  }
  try {
    const res = await fetch(
      `${SUPABASE_URL}/functions/v1/send-apporteur-access-email`,
      {
        method: "POST",
        headers: {
          Authorization: `Bearer ${SUPABASE_SERVICE_ROLE_KEY}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify(emailBody),
      },
    );
    if (!res.ok) {
      const text = await res.text();
      console.error(`${logTag} access-email failed ${res.status}: ${text}`);
    } else {
      console.log(`${logTag} access-email sent to profile=${profileId}`);
    }
  } catch (e) {
    console.error(`${logTag} failed to invoke access-email:`, e);
  }
}

/**
 * CUSTOM_LINK — démarrage différé : la subscription est créée en mode trial.
 * À sa création, on crée la vente + les payments (tous pending) calés sur
 * trial_end. Rien n'est marqué paid (aucun débit avant trial_end). Les
 * échéances seront ensuite auto-marquées par handleInvoicePaid (générique).
 */
async function handleCustomLinkSubscriptionCreated(
  supabase: SupabaseClient,
  sub: Record<string, unknown>,
  metadata: Record<string, string>,
): Promise<void> {
  const subscriptionId = typeof sub.id === "string" ? sub.id : null;
  if (!subscriptionId) {
    console.error("[custom_link/sub.created] subscription has no id");
    return;
  }

  // Mode immédiat (pas de trial) : la vente est créée via
  // payment_intent.succeeded → no-op ici pour ne pas dupliquer.
  const trialEndUnix =
    typeof sub.trial_end === "number" && sub.trial_end > Math.floor(Date.now() / 1000)
      ? sub.trial_end
      : null;
  if (!trialEndUnix) return;

  await ensureCustomLinkOrder(
    supabase,
    metadata,
    { subscriptionId },
    { markFirstPaid: false, baseDate: new Date(trialEndUnix * 1000) },
  );
}

/**
 * Idempotent creation of contact + sale (sale_type=acompte) + payment from
 * an acompte PaymentIntent. Generates a payment_code on the contact (or
 * reuses existing). Triggers the client invoice. NO access grant, NO
 * onboarding email, NO subscription.
 */
async function ensureAcompteOrder(
  supabase: SupabaseClient,
  metadata: Record<string, string>,
  ids: BonCommandeIds,
): Promise<void> {
  if (metadata.source !== "acompte") return;

  const email = String(metadata.customer_email || "").trim().toLowerCase();
  const fullName = String(metadata.customer_full_name || "").trim();
  if (!email || !fullName) {
    console.error("[acompte] missing email/fullName", metadata);
    return;
  }

  const acompteAmount = Number(metadata.acompte_amount_eur);
  if (!Number.isFinite(acompteAmount) || acompteAmount <= 0) {
    console.error("[acompte] invalid acompte_amount_eur", metadata);
    return;
  }

  // Idempotency: lookup existing sale by paymentIntentId
  if (ids.paymentIntentId) {
    const { data } = await supabase
      .from("payments")
      .select("sale_id, id, status")
      .eq("stripe_payment_intent_id", ids.paymentIntentId)
      .limit(1);
    if (data && data.length > 0) {
      const existing = data[0];
      if (existing.status !== "paid") {
        await supabase
          .from("payments")
          .update({ status: "paid", paid_at: todayISO() })
          .eq("id", existing.id);
        triggerClientInvoice(existing.id);
      }
      console.log(
        `[acompte] already exists for PI=${ids.paymentIntentId}, idempotent`,
      );
      return;
    }
  }

  // find_or_create_contact (gère dédup email/téléphone)
  const { data: contactId, error: contactErr } = await supabase.rpc(
    "find_or_create_contact",
    {
      p_email: email,
      p_phone: metadata.customer_phone || "",
      p_full_name: fullName || null,
    },
  );
  if (contactErr || !contactId) {
    console.error("[acompte] find_or_create_contact failed:", contactErr);
    throw contactErr ?? new Error("find_or_create_contact returned null");
  }

  // Génère le payment_code (ou récupère l'existant si déjà attribué)
  const { data: paymentCode, error: codeErr } = await supabase.rpc(
    "generate_payment_code",
    { p_contact_id: contactId },
  );
  if (codeErr) {
    console.error("[acompte] generate_payment_code failed:", codeErr);
  } else {
    console.log(
      `[acompte] payment_code=${paymentCode} for contact=${contactId}`,
    );
  }

  // INSERT vente acompte
  const { data: sale, error: saleErr } = await supabase
    .from("sales")
    .insert({
      contact_id: contactId,
      product: `Acompte AL BARAKA — ${acompteAmount} €`,
      amount_ht: acompteAmount,
      discount_amount: 0,
      mensualites: 1,
      sale_type: "acompte",
      payment_status: "paid",
      sold_at: new Date().toISOString(),
    })
    .select("id")
    .single();

  if (saleErr || !sale) {
    console.error("[acompte] sale insert failed:", saleErr);
    throw saleErr ?? new Error("sale insert failed");
  }

  // INSERT 1 payment déjà payé
  const { data: payment, error: paymentErr } = await supabase
    .from("payments")
    .insert({
      sale_id: sale.id,
      contact_id: contactId,
      payment_number: 1,
      total_payments: 1,
      amount: acompteAmount,
      due_date: todayISO(),
      status: "paid",
      paid_at: todayISO(),
      payment_method: "stripe",
      stripe_payment_intent_id: ids.paymentIntentId || null,
    })
    .select("id")
    .single();

  if (paymentErr) {
    console.error("[acompte] payment insert failed:", paymentErr);
    throw paymentErr;
  }

  console.log(
    `[acompte] created sale=${sale.id} payment=${payment.id} contact=${contactId} amount=${acompteAmount}€ code=${paymentCode}`,
  );

  // Déclenche la facture client (PDF + email)
  // NOTE : pas d'ouverture d'accès, pas d'email apporteur, pas d'onboarding
  if (payment?.id) {
    triggerClientInvoice(payment.id);
  }
}

/**
 * checkout.session.completed — legacy flow (Stripe Checkout hosted).
 * Inlined minimal version: delegates to ensureBonCommandeOrder when applicable.
 */
async function handleCheckoutCompleted(
  supabase: SupabaseClient,
  session: Record<string, unknown>,
): Promise<void> {
  const metadata = (session.metadata as Record<string, string>) || {};
  if (metadata.usage === USAGE_RECHARGE) {
    await handleStudioRecharge(supabase, session);
    return;
  }
  if (metadata.source !== "bon_commande") return;

  const details = (session.customer_details as Record<string, unknown>) || {};
  const address = (details.address as Record<string, unknown>) || {};

  // Merge customer_details into metadata (legacy sessions didn't have them)
  const enriched: Record<string, string> = {
    ...metadata,
    customer_email:
      metadata.customer_email ||
      String(details.email || session.customer_email || "").toLowerCase(),
    customer_full_name: metadata.customer_full_name || String(details.name || ""),
    customer_phone: metadata.customer_phone || String(details.phone || ""),
    customer_address: metadata.customer_address || String((address.line1 as string) || ""),
    customer_postal_code:
      metadata.customer_postal_code || String((address.postal_code as string) || ""),
    customer_city: metadata.customer_city || String((address.city as string) || ""),
    customer_country: metadata.customer_country || String((address.country as string) || ""),
  };

  const ids: BonCommandeIds = {
    paymentIntentId: extractId(session.payment_intent),
    subscriptionId: extractId(session.subscription),
  };

  await ensureBonCommandeOrder(supabase, enriched, ids);
}

/**
 * REBILL : la 1re mensualité du nouveau plan vient d'être payée. La vente
 * existe déjà (créée auparavant), les pending payments existent déjà (réécrits
 * par le wizard ReschedulePaymentsModal). Il faut :
 *   1. Attacher le nouveau stripe_subscription_id à TOUS les pending de la vente
 *      (pour que les invoice.paid suivants puissent les retrouver).
 *   2. Marquer la 1re mensualité comme paid (paid_at, stripe_payment_intent_id,
 *      stripe_invoice_id).
 *   3. Réaligner les due_date des mensualités pending restantes sur la date
 *      RÉELLE de la 1re autorisation client (= aujourd'hui), parce que Stripe
 *      va prélever tous les mois à cette date-là (pas à la date estimée saisie
 *      par le CEO dans le wizard).
 *   4. Déclencher la génération de la facture client.
 *
 * Idempotent : si déjà fait (1re pending est déjà paid), no-op.
 */
async function ensureRebillFirstPaid(
  supabase: SupabaseClient,
  metadata: Record<string, string>,
  ids: BonCommandeIds,
): Promise<void> {
  if (metadata.source !== "rebill") return;

  const saleId = metadata.rebill_sale_id;
  if (!saleId) {
    console.error("[rebill] missing rebill_sale_id in metadata");
    return;
  }

  // ── Idempotency étendue : check par PI ET par invoice ──────────────
  // Stripe peut envoyer plusieurs fois le même event (retry ou parallèle PI+
  // invoice quasi-simultanés). Si l'un de ces IDs est déjà attaché à un
  // payment de la vente, c'est qu'on l'a déjà traité → skip.
  if (ids.paymentIntentId || ids.invoiceId) {
    let q = supabase
      .from("payments")
      .select("id, payment_number, status")
      .eq("sale_id", saleId);
    if (ids.paymentIntentId && ids.invoiceId) {
      q = q.or(
        `stripe_payment_intent_id.eq.${ids.paymentIntentId},stripe_invoice_id.eq.${ids.invoiceId}`,
      );
    } else if (ids.paymentIntentId) {
      q = q.eq("stripe_payment_intent_id", ids.paymentIntentId);
    } else if (ids.invoiceId) {
      q = q.eq("stripe_invoice_id", ids.invoiceId);
    }
    const { data: existing } = await q.maybeSingle();
    if (existing) {
      console.log(
        `[rebill] PI/invoice already attached to payment #${existing.payment_number} (${existing.status}), skip`,
      );
      return;
    }
  }

  // 1) Attache le nouveau sub_id à TOUS les pending (et late) de la vente.
  if (ids.subscriptionId) {
    const { error: attachErr } = await supabase
      .from("payments")
      .update({ stripe_subscription_id: ids.subscriptionId })
      .eq("sale_id", saleId)
      .in("status", ["pending", "late"]);
    if (attachErr) {
      console.error("[rebill] failed to attach sub_id to pendings:", attachErr);
    } else {
      console.log(
        `[rebill] attached sub=${ids.subscriptionId} to pending payments of sale=${saleId}`,
      );
    }
  }

  // 2) Marque la 1re pending (par payment_number, fallback due_date) comme paid.
  const { data: firstPending } = await supabase
    .from("payments")
    .select("id, payment_number")
    .eq("sale_id", saleId)
    .eq("status", "pending")
    .order("payment_number", { ascending: true })
    .order("due_date", { ascending: true })
    .limit(1)
    .maybeSingle();

  if (!firstPending) {
    console.warn(
      `[rebill] no pending payment found for sale=${saleId}, can't mark paid`,
    );
    return;
  }

  const today = todayISO();
  const todayDate = new Date(today);

  const patch: Record<string, unknown> = {
    status: "paid",
    paid_at: today,
    // due_date alignée à la date réelle de paiement (au lieu de la date
    // estimée par le CEO). Couvre le cas client paie quelques jours après
    // la création du lien.
    due_date: today,
  };
  if (ids.paymentIntentId) patch.stripe_payment_intent_id = ids.paymentIntentId;
  if (ids.invoiceId) patch.stripe_invoice_id = ids.invoiceId;
  if (ids.subscriptionId) patch.stripe_subscription_id = ids.subscriptionId;

  // UPDATE atomique :
  //   - .eq("status", "pending") garantit qu'on ne réécrit pas une ligne
  //     déjà passée à paid par un autre webhook parallèle.
  //   - L'UNIQUE INDEX partiel sur stripe_payment_intent_id et
  //     stripe_invoice_id (migration payments_unique_stripe_ids_to_prevent_
  //     double_marking) rejette toute 2e tentative d'attacher les mêmes
  //     IDs Stripe à une ligne différente → race-safe par construction.
  const { data: updated, error: paidErr } = await supabase
    .from("payments")
    .update(patch)
    .eq("id", firstPending.id)
    .eq("status", "pending")
    .select("id")
    .maybeSingle();
  if (paidErr) {
    // Code 23505 = violation unique constraint (stripe_payment_intent_id
    // ou stripe_invoice_id déjà attaché à un autre payment).
    // → un webhook parallèle a déjà fait le job, on skip silencieusement.
    if ((paidErr as { code?: string }).code === "23505") {
      console.log(
        `[rebill] unique violation on Stripe IDs (race detected), already processed, skip`,
      );
      return;
    }
    console.error("[rebill] failed to mark first pending paid:", paidErr);
    return;
  }
  if (!updated) {
    // 0 rows affected : la ligne n'est plus pending (un autre webhook
    // l'a marquée paid entre notre SELECT et notre UPDATE). Race détectée.
    console.log(`[rebill] payment ${firstPending.id} no longer pending (race), skip`);
    return;
  }

  // 3) Réaligne les due_date des pending restants sur today + N mois.
  // Stripe va prélever chaque mois à la date d'aujourd'hui (date d'autorisation
  // du client), donc nos due_date BDD doivent suivre cette même cadence — pas
  // celle estimée par le CEO au moment du replan.
  const { data: remainingPendings } = await supabase
    .from("payments")
    .select("id, payment_number")
    .eq("sale_id", saleId)
    .eq("status", "pending")
    .order("payment_number", { ascending: true });

  if (remainingPendings && remainingPendings.length > 0) {
    let monthOffset = 1;
    for (const p of remainingPendings) {
      const newDue = addMonthsISO(todayDate, monthOffset);
      await supabase
        .from("payments")
        .update({ due_date: newDue })
        .eq("id", p.id);
      monthOffset++;
    }
    console.log(
      `[rebill] realigned ${remainingPendings.length} pending due_date on today=${today}`,
    );
  }

  // 4) Update sale.payment_status = 'in_progress' (au cas où elle serait restée
  // en 'lost' ou 'pending' si le wizard a planté entre-deux).
  await supabase
    .from("sales")
    .update({ payment_status: "in_progress" })
    .eq("id", saleId);

  console.log(
    `[rebill] sale=${saleId} payment ${firstPending.id} (#${firstPending.payment_number}) marked paid via rebill`,
  );

  triggerClientInvoice(firstPending.id);
}

/**
 * REBILL — DÉMARRAGE DIFFÉRÉ (trial_end futur)
 *
 * Quand le CEO génère un lien rebill avec `?start=YYYY-MM-DD` futur, le client
 * autorise sa carte aujourd'hui via SetupIntent + la sub Stripe est créée en
 * status="trialing" avec trial_end. AUCUN payment_intent.succeeded ne sera émis
 * tant que trial_end n'est pas atteint.
 *
 * À la création serveur de la sub, Stripe émet `customer.subscription.created`.
 * On écoute cet event ICI pour :
 *   1. Détecter le mode trial (rebill + trial_end futur)
 *   2. Attacher le nouveau sub_id à TOUS les pending de la vente
 *   3. Réaligner les due_date des pending sur trial_end (1re = trial_end,
 *      2e = trial_end+1mois, etc.)
 *   4. NE PAS marquer la 1re paid (elle le sera quand `invoice.paid` arrivera
 *      à trial_end via handleInvoicePaid existant)
 *
 * Idempotent : si le sub_id est déjà attaché aux pending, on log et on quitte.
 */
async function handleSubscriptionCreated(
  supabase: SupabaseClient,
  sub: Record<string, unknown>,
): Promise<void> {
  const metadata = (sub.metadata as Record<string, string>) || {};

  // Branche custom_link : lien sur mesure en démarrage différé.
  if (metadata.source === "custom_link") {
    await handleCustomLinkSubscriptionCreated(supabase, sub, metadata);
    return;
  }

  if (metadata.source !== "rebill") return;

  const saleId = metadata.rebill_sale_id;
  if (!saleId) {
    console.error("[rebill/sub.created] missing rebill_sale_id in metadata");
    return;
  }

  const subscriptionId = typeof sub.id === "string" ? sub.id : null;
  if (!subscriptionId) {
    console.error("[rebill/sub.created] subscription has no id");
    return;
  }

  // Détection du mode trial : trial_end est un unix timestamp dans le futur.
  const trialEndUnix =
    typeof sub.trial_end === "number" && sub.trial_end > Math.floor(Date.now() / 1000)
      ? sub.trial_end
      : null;

  if (!trialEndUnix) {
    // Pas en mode trial → mode immédiat. handlePaymentIntentSucceeded fera son
    // travail à la confirmation client (PI succeeded). On no-op ici pour ne pas
    // dupliquer la logique.
    return;
  }

  // ── Idempotency : si la sub est déjà attachée aux pending de la vente, no-op
  const { data: alreadyAttached } = await supabase
    .from("payments")
    .select("id")
    .eq("sale_id", saleId)
    .eq("stripe_subscription_id", subscriptionId)
    .limit(1);
  if (alreadyAttached && alreadyAttached.length > 0) {
    console.log(
      `[rebill/sub.created] sub=${subscriptionId} already attached to sale=${saleId}, skip`,
    );
    return;
  }

  // 1) Attache le sub_id à tous les pending/late de la vente.
  const { error: attachErr } = await supabase
    .from("payments")
    .update({ stripe_subscription_id: subscriptionId })
    .eq("sale_id", saleId)
    .in("status", ["pending", "late"]);
  if (attachErr) {
    console.error("[rebill/sub.created] failed to attach sub_id:", attachErr);
    return;
  }

  // 2) Réaligne les due_date des pending sur trial_end.
  // 1re pending = trial_end, 2e = trial_end+1mois, etc.
  const { data: pendings } = await supabase
    .from("payments")
    .select("id, payment_number")
    .eq("sale_id", saleId)
    .in("status", ["pending", "late"])
    .order("payment_number", { ascending: true })
    .order("due_date", { ascending: true });

  if (pendings && pendings.length > 0) {
    const trialEndDate = new Date(trialEndUnix * 1000);
    const trialEndIso = trialEndDate.toISOString().slice(0, 10);
    let monthOffset = 0;
    for (const p of pendings) {
      const newDue = monthOffset === 0 ? trialEndIso : addMonthsISO(trialEndDate, monthOffset);
      await supabase.from("payments").update({ due_date: newDue }).eq("id", p.id);
      monthOffset++;
    }
    console.log(
      `[rebill/sub.created] sale=${saleId} sub=${subscriptionId} trial_end=${trialEndIso} ` +
        `attached + realigned ${pendings.length} pending due_date`,
    );
  }
}

/**
 * REBILL — DÉMARRAGE DIFFÉRÉ : SETUP INTENT CONFIRMÉ
 *
 * Quand le client a autorisé sa carte via le SetupIntent (mode trial), Stripe
 * émet `setup_intent.succeeded`. La PaymentMethod est désormais attachée au
 * customer, MAIS Stripe n'attache PAS automatiquement cette PM comme
 * default_payment_method sur la subscription en trial. Sans ce patch, la 1re
 * invoice à trial_end serait émise sans méthode de paiement et la sub passerait
 * en past_due. On fait donc l'attach explicitement ici.
 *
 * Idempotent : si la sub a déjà default_payment_method = cette PM, no-op (le
 * PATCH Stripe est lui-même idempotent).
 */
async function handleSetupIntentSucceeded(
  si: Record<string, unknown>,
  apiKey: string,
  supabase: SupabaseClient,
): Promise<void> {
  const metadata = (si.metadata as Record<string, string>) || {};
  // SetupIntent confirmé (carte autorisée). 3 sources l'utilisent :
  //   - rebill / custom_link : démarrage différé (sub trialing) → attacher la PM
  //     comme default sur la sub pour que la 1re invoice à trial_end débite.
  //   - card_update : changement de carte sur un abo existant → attacher la PM
  //     comme default (sub + customer) PUIS rejouer immédiatement l'échéance ouverte.
  const source = metadata.source;
  if (source !== "rebill" && source !== "custom_link" && source !== "card_update") return;

  const subscriptionId = metadata.stripe_subscription_id;
  const paymentMethodId =
    typeof si.payment_method === "string"
      ? si.payment_method
      : extractId(si.payment_method);

  if (!subscriptionId || !paymentMethodId) {
    console.warn(
      `[si.succeeded/${source}] missing sub_id (${subscriptionId}) or pm_id (${paymentMethodId})`,
    );
    return;
  }

  const stripeHeaders = {
    Authorization: `Bearer ${apiKey}`,
    "Content-Type": "application/x-www-form-urlencoded",
  };

  try {
    // PATCH subscription.default_payment_method (commun aux 3 sources).
    const res = await fetch(`https://api.stripe.com/v1/subscriptions/${subscriptionId}`, {
      method: "POST",
      headers: stripeHeaders,
      body: new URLSearchParams({ default_payment_method: paymentMethodId }).toString(),
    });
    if (!res.ok) {
      const text = await res.text();
      console.error(
        `[si.succeeded/${source}] failed to attach default_pm to sub=${subscriptionId}: ${res.status} ${text}`,
      );
      return;
    }
    console.log(`[si.succeeded/${source}] attached default_pm=${paymentMethodId} to sub=${subscriptionId}`);
  } catch (err) {
    console.error(`[si.succeeded/${source}] fatal:`, err);
    return;
  }

  // ── card_update : carte par défaut aussi sur le CUSTOMER + rejeu de l'échéance ──
  if (source === "card_update") {
    const customerId = typeof si.customer === "string" ? si.customer : extractId(si.customer);
    try {
      // 1) default_payment_method sur le customer (pour les factures futures).
      if (customerId) {
        await fetch(`https://api.stripe.com/v1/customers/${customerId}`, {
          method: "POST",
          headers: stripeHeaders,
          body: new URLSearchParams({
            "invoice_settings[default_payment_method]": paymentMethodId,
          }).toString(),
        });
      }
      // 2) Rejoue immédiatement l'échéance ouverte de l'abo sur la nouvelle carte.
      //    invoice.paid (si succès) réconcilie la mensualité DB via la logique existante.
      const invRes = await fetch(
        `https://api.stripe.com/v1/invoices?subscription=${subscriptionId}&status=open&limit=1`,
        { headers: { Authorization: `Bearer ${apiKey}` } },
      );
      const invList = await invRes.json();
      const openInv = invList?.data?.[0];
      if (openInv?.id) {
        const payRes = await fetch(`https://api.stripe.com/v1/invoices/${openInv.id}/pay`, {
          method: "POST",
          headers: stripeHeaders,
          body: new URLSearchParams({ payment_method: paymentMethodId }).toString(),
        });
        if (!payRes.ok) {
          const t = await payRes.text();
          // La nouvelle carte a aussi échoué : elle reste la carte par défaut →
          // les retries automatiques Stripe l'utiliseront. On ne bloque pas.
          console.error(`[card_update] pay invoice ${openInv.id} failed: ${payRes.status} ${t}`);
        } else {
          console.log(`[card_update] invoice ${openInv.id} paid on new card for sub=${subscriptionId}`);
        }
      } else {
        console.log(`[card_update] no open invoice for sub=${subscriptionId} (rien à rejouer)`);
      }
      // 3) Marque le lien comme utilisé (idempotent via .eq status active).
      if (metadata.token) {
        await supabase
          .from("card_update_links")
          .update({ status: "used", used_at: new Date().toISOString() })
          .eq("token", metadata.token)
          .eq("status", "active");
      }
    } catch (err) {
      console.error("[card_update] finalize error:", err);
    }
  }
}

async function handlePaymentIntentSucceeded(
  supabase: SupabaseClient,
  pi: Record<string, unknown>,
): Promise<void> {
  const metadata = (pi.metadata as Record<string, string>) || {};

  // Legacy path (systeme.io)
  if (metadata.payment_id) {
    await supabase
      .from("payments")
      .update({ status: "paid", paid_at: todayISO() })
      .eq("id", metadata.payment_id);
    console.log(`[payment_intent.succeeded] legacy payment ${metadata.payment_id}`);
    return;
  }

  const piId = typeof pi.id === "string" ? pi.id : null;
  const subscriptionId = metadata.stripe_subscription_id || null;
  const invoiceId = typeof pi.invoice === "string" ? pi.invoice : extractId(pi.invoice);

  // Branche acompte : paiement one-shot 50/100/150 €
  if (metadata.source === "acompte") {
    await ensureAcompteOrder(supabase, metadata, {
      paymentIntentId: piId,
      subscriptionId,
      invoiceId,
    });
    return;
  }

  // Branche rebill : nouveau plan de paiement après modification.
  // Pas de création de vente : on attache le nouveau sub_id aux pending
  // existants et on marque la 1re comme paid.
  if (metadata.source === "rebill") {
    await ensureRebillFirstPaid(supabase, metadata, {
      paymentIntentId: piId,
      subscriptionId,
      invoiceId,
    });
    return;
  }

  // Branche custom_link : lien de paiement sur mesure (mode immédiat).
  // Crée la vente + le plan de paiement et marque la 1re échéance payée.
  if (metadata.source === "custom_link") {
    await ensureCustomLinkOrder(
      supabase,
      metadata,
      { paymentIntentId: piId, subscriptionId, invoiceId },
      { markFirstPaid: true },
    );
    return;
  }

  // Branche bon_commande (PASS AL BARAKA) OU pass_liberty (PASS LIBERTY)
  if (metadata.source !== "bon_commande" && metadata.source !== "pass_liberty") return;

  await ensureBonCommandeOrder(supabase, metadata, {
    paymentIntentId: piId,
    subscriptionId,
    invoiceId,
  });
}

/**
 * STUDIO — accès payant : à chaque paiement passé ou refusé, l'abonnement est relu chez
 * Stripe et recopié en base (23/12/2026). Avant, il n'était relu que sur la page
 * « Abonnement Studio » : un élève qui avait payé perdait l'accès au renouvellement
 * tant qu'il ne l'ouvrait pas. Live uniquement. N'empêche jamais la suite du traitement.
 */
async function synchroniserAbonnementStudio(
  supabase: SupabaseClient,
  invoice: Record<string, unknown>,
  livemode: boolean,
): Promise<void> {
  try {
    const parent = (invoice.parent as Record<string, any>) || {};
    const details = (invoice.subscription_details as Record<string, any>) || parent.subscription_details || {};
    if (!livemode || details.metadata?.usage !== "studio" || !details.metadata?.user_id) return;
    const subscriptionId = extractId(invoice.subscription) || extractId(parent.subscription_details?.subscription);
    if (!subscriptionId) return;
    const r = await fetch(`https://api.stripe.com/v1/subscriptions/${subscriptionId}`, {
      headers: { Authorization: `Bearer ${STRIPE_SECRET_KEY_LIVE}` },
    });
    const sub = await r.json();
    if (!r.ok) throw new Error(sub?.error?.message ?? `Stripe ${r.status}`);
    const ligne = ligneAbonnement(sub, details.metadata.user_id, "live");
    const { data: actuelle, error: lecture } = await supabase
      .from("studio_abonnements")
      .select("stripe_subscription_id, statut, mode")
      .eq("user_id", ligne.user_id)
      .maybeSingle();
    if (lecture) throw lecture;
    if (!peutEcrire(actuelle, ligne)) {
      console.log(`[studio] ${subscriptionId} (${ligne.statut}) ignoré : un autre abonnement est en place`);
      return;
    }
    const { error } = await supabase.from("studio_abonnements").upsert(ligne);
    if (error) throw error;
    console.log(`[studio] accès mis à jour : ${subscriptionId} ${ligne.statut} jusqu'au ${ligne.fin_periode}`);
  } catch (e) {
    console.error("[studio] accès non mis à jour :", e);
  }
}

/**
 * STUDIO — recharge d'un mois (paiement unique, 01/2027). L'élève est aussi confirmé au
 * retour de la page Stripe : ici, on couvre celui qui ferme l'onglet avant. Idempotent par
 * session (`cree`). Live uniquement : les évènements de test arrivent sur la même base.
 */
async function handleStudioRecharge(
  supabase: SupabaseClient,
  session: Record<string, unknown>,
): Promise<void> {
  const recharge = rechargePayee(session);
  if (!recharge || recharge.p_mode !== "live") {
    console.log(`[studio] recharge ${session.id} ignorée (test ou non payée)`);
    return;
  }
  const { data, error } = await supabase.rpc("enregistrer_recharge_studio", recharge);
  if (error) {
    console.error(`[studio] recharge ${recharge.p_session} non enregistrée :`, error);
    return;
  }
  const res = data as { cree?: boolean; fin?: string; payment_id?: string } | null;
  console.log(`[studio] recharge ${recharge.p_session} : ${res?.cree ? "ouverte" : "déjà enregistrée"} jusqu'au ${res?.fin}`);
  if (res?.cree && res.payment_id) triggerClientInvoice(res.payment_id);
}

/**
 * STUDIO — chaque facture Stripe encaissée d'un abonnement Studio
 * (subscription metadata usage=studio) devient une échéance payée d'une vente
 * « ABONNEMENT STUDIO », puis une facture client FAC-… (demande de Sidali,
 * 07/11/2026 : le comptable doit tout retrouver dans les factures).
 *
 * Live uniquement : les évènements de test arrivent sur la même base.
 * Idempotent côté SQL (verrou par abonnement + unicité de stripe_invoice_id).
 * Renvoie true si la facture était une facture Studio (traitée ou non).
 */
async function handleStudioInvoicePaid(
  supabase: SupabaseClient,
  invoice: Record<string, unknown>,
  livemode: boolean,
): Promise<boolean> {
  const parent = (invoice.parent as Record<string, any>) || {};
  const meta: Record<string, string> =
    ((invoice.subscription_details as Record<string, any>)?.metadata as Record<string, string>) ||
    (parent.subscription_details?.metadata as Record<string, string>) || {};
  if (meta.usage !== "studio") return false;

  const subscriptionId = extractId(invoice.subscription) || extractId(parent.subscription_details?.subscription);
  const invoiceId = typeof invoice.id === "string" ? invoice.id : null;
  const amountPaid = typeof invoice.amount_paid === "number" ? invoice.amount_paid : 0;
  if (!livemode) {
    console.log(`[studio] facture de test ${invoiceId} ignorée (même base que la production)`);
    return true;
  }
  if (!subscriptionId || !invoiceId || amountPaid <= 0) return true;

  const transitions = (invoice.status_transitions as Record<string, unknown>) || {};
  const paidUnix = typeof transitions.paid_at === "number" ? transitions.paid_at : null;
  const payeLe = paidUnix ? new Date(paidUnix * 1000).toISOString().slice(0, 10) : todayISO();

  const { data: res, error } = await supabase.rpc("enregistrer_paiement_studio", {
    p_user_id: meta.user_id || null,
    p_email: typeof invoice.customer_email === "string" ? invoice.customer_email : null,
    p_nom: typeof invoice.customer_name === "string" ? invoice.customer_name : null,
    p_montant: Math.round(amountPaid) / 100,
    p_paye_le: payeLe,
    p_subscription: subscriptionId,
    p_invoice: invoiceId,
    p_payment_intent: extractId(invoice.payment_intent),
  });
  const paymentId = (res as { payment_id?: string } | null)?.payment_id;
  if (error || !paymentId) {
    console.error(`[studio] enregistrement impossible pour ${invoiceId}:`, error);
    return true;
  }
  if ((res as { cree?: boolean }).cree !== true) {
    console.log(`[studio] facture ${invoiceId} déjà enregistrée (payment ${paymentId}), skip`);
    return true;
  }
  console.log(`[studio] facture ${invoiceId} → payment ${paymentId}`);
  triggerClientInvoice(paymentId);
  return true;
}

async function handleInvoicePaid(
  supabase: SupabaseClient,
  invoice: Record<string, unknown>,
  livemode = true,
): Promise<void> {
  if (await handleStudioInvoicePaid(supabase, invoice, livemode)) return;

  const metadata = (invoice.metadata as Record<string, string>) || {};

  // Legacy systeme.io path
  if (metadata.payment_id) {
    await supabase
      .from("payments")
      .update({ status: "paid", paid_at: todayISO() })
      .eq("id", metadata.payment_id);
    return;
  }

  const subscriptionId = extractId(invoice.subscription);
  const invoiceId = typeof invoice.id === "string" ? invoice.id : null;
  const paymentIntentId = extractId(invoice.payment_intent);

  if (!subscriptionId || !invoiceId) return;

  // Skip les invoices à 0 € : Stripe en émet automatiquement pour matérialiser
  // certains événements (démarrage de trial, sub avec trial_end futur, etc.)
  // qui déclenchent quand même `invoice.paid` côté webhook. Sans ce filtre
  // on marque par erreur la prochaine pending comme paid (bug Mahir 18/05/2026
  // après repair-sale-subscription). Une vraie mensualité a forcément amount_paid > 0.
  const amountPaid = typeof invoice.amount_paid === "number" ? invoice.amount_paid : 0;
  if (amountPaid === 0) {
    console.log(
      `[invoice.paid] zero-amount invoice ${invoiceId} (billing_reason=${invoice.billing_reason}), skip (trial start / coupon 100% / autre).`,
    );
    return;
  }

  // Idempotency étendue : check par invoice_id ET par PI (Stripe peut envoyer
  // 2 events distincts portant les mêmes IDs sur des lignes pending différentes).
  let idempQ = supabase
    .from("payments")
    .select("id, payment_number, status")
    .eq("stripe_subscription_id", subscriptionId);
  if (paymentIntentId) {
    idempQ = idempQ.or(
      `stripe_invoice_id.eq.${invoiceId},stripe_payment_intent_id.eq.${paymentIntentId}`,
    );
  } else {
    idempQ = idempQ.eq("stripe_invoice_id", invoiceId);
  }
  const { data: already } = await idempQ.maybeSingle();
  if (already) {
    // Idempotence : si l'échéance portant déjà cet invoice/PI est PAYÉE, rien à faire.
    if (already.status === "paid") {
      console.log(
        `[invoice.paid] invoice/PI déjà réconcilié sur payment #${already.payment_number} (paid), skip`,
      );
      return;
    }
    // Sinon elle est late/pending : c'est un RETRY réussi après échec (handleInvoiceFailed
    // avait gravé l'invoice_id en la passant `late`). On la marque payée — sans ça,
    // l'échéance restait bloquée « late » alors que Stripe avait bien encaissé au retry.
    const { data: retried } = await supabase
      .from("payments")
      .update({ status: "paid", paid_at: todayISO() })
      .eq("id", already.id)
      .in("status", ["pending", "late"])
      .select("id")
      .maybeSingle();
    if (retried) {
      console.log(
        `[invoice.paid] payment #${already.payment_number} late/pending → paid (retry réussi)`,
      );
      triggerClientInvoice(already.id);
    } else {
      console.log(
        `[invoice.paid] payment #${already.payment_number} déjà traité en parallèle (race), skip`,
      );
    }
    return;
  }

  // Find oldest unpaid payment (pending OR late) for this subscription.
  // Inclure "late" permet aux retries Stripe de récupérer une échéance
  // précédemment marquée en échec.
  const { data: unpaids } = await supabase
    .from("payments")
    .select("id, payment_number, amount, notes")
    .eq("stripe_subscription_id", subscriptionId)
    .in("status", ["pending", "late"])
    .order("payment_number", { ascending: true })
    .limit(1);

  const target = unpaids?.[0];
  if (!target) {
    // Probably the sale hasn't been created yet (payment_intent.succeeded
    // hasn't fired). It will handle it.
    console.log(`[invoice.paid] no unpaid payment yet for subscription ${subscriptionId}`);
    return;
  }

  // UPDATE atomique :
  //   - .in("status", ["pending","late"]) garantit qu'on ne réécrit pas
  //     une ligne déjà paid par un autre webhook parallèle.
  //   - L'UNIQUE INDEX sur stripe_payment_intent_id / stripe_invoice_id
  //     rejette toute 2e tentative d'attacher ces IDs ailleurs (race-safe).
  // STRIPE FAIT FOI SUR LE MONTANT, PAS SEULEMENT SUR LE STATUT.
  //
  // Jusqu'au 05/09/2026 on n'ecrivait que le statut : une echeance prevue a
  // 500 € mais encaissee 381,42 € (proration Stripe apres un report d'echeance)
  // restait affichee a 500 € en base. Le chiffre d'affaires etait surevalue, les
  // commissions calculees sur un montant jamais encaisse, et RIEN ne le signalait.
  //
  // On enregistre donc le montant REEL. Le trigger de rebalance recalcule les
  // commissions dessus, et l'ecart est trace dans `notes` : le corriger en
  // silence reviendrait a effacer une dette. Quelqu'un doit decider quoi faire
  // des 118,58 € manquants — la machine ne le decide pas a sa place.
  const montantEncaisse = Math.round(amountPaid) / 100;
  const montantPrevu = Number(target.amount);
  const ecart = Number.isFinite(montantPrevu)
    ? Math.round((montantPrevu - montantEncaisse) * 100) / 100
    : 0;
  const champsMontant: Record<string, unknown> = {};
  if (ecart !== 0) {
    const signe = ecart > 0 ? "manque" : "excedent";
    const trace = `[${todayISO()}] Encaisse ${montantEncaisse.toFixed(2)} € au lieu de ` +
      `${montantPrevu.toFixed(2)} € (${signe} ${Math.abs(ecart).toFixed(2)} €, facture ${invoiceId}).`;
    champsMontant.amount = montantEncaisse;
    champsMontant.notes = target.notes ? `${target.notes} ${trace}` : trace;
    console.error(
      `[invoice.paid] ECART DE MONTANT sur payment #${target.payment_number} : ` +
      `prevu ${montantPrevu}, encaisse ${montantEncaisse} (facture ${invoiceId})`,
    );
  }

  const { data: updated, error: updErr } = await supabase
    .from("payments")
    .update({
      status: "paid",
      paid_at: todayISO(),
      stripe_invoice_id: invoiceId,
      stripe_payment_intent_id: paymentIntentId,
      ...champsMontant,
    })
    .eq("id", target.id)
    .in("status", ["pending", "late"])
    .select("id")
    .maybeSingle();
  if (updErr) {
    if ((updErr as { code?: string }).code === "23505") {
      console.log(
        `[invoice.paid] unique violation on Stripe IDs (race detected), already processed, skip`,
      );
      return;
    }
    console.error("[invoice.paid] update failed:", updErr);
    return;
  }
  if (!updated) {
    console.log(
      `[invoice.paid] payment ${target.id} no longer pending/late (race), skip`,
    );
    return;
  }

  console.log(`[invoice.paid] payment ${target.id} (#${target.payment_number}) marked paid`);

  // Déclenche la génération + envoi de la facture client (mensualité N×)
  triggerClientInvoice(target.id);
}

/**
 * Sprint O (17/05/2026) — Ajustement automatique de la DERNIERE invoice pour
 * que Stripe encaisse EXACTEMENT le total prevu (au lieu d'avoir +/- 0.03€
 * d'ecart du a l'arrondi des invoices recurrentes).
 *
 * Mecanique :
 *   1. create-payment-intent stocke dans la sub.metadata :
 *        - installments_total (ex: 7)
 *        - base_payment_cents (ex: 28571 = montant emis par chaque invoice)
 *        - last_payment_cents (ex: 28574 = montant attendu de la derniere)
 *   2. Stripe Subscription emet baseCents x N invoices
 *   3. A chaque invoice.paid : on compte les payments paid en BDD pour cette sub
 *   4. Si count == installments_total - 1 (l'avant-derniere vient d'etre payee)
 *      -> POST /invoice_items avec adjustment = lastCents - baseCents
 *      -> Stripe ajoute automatiquement cet item a la PROCHAINE invoice (= la
 *         derniere) -> facture finale = baseCents + adjustment = lastCents
 *
 * Idempotence via tag metadata sur l'invoice_item (sprint_o_last_adjust).
 *
 * Skip silencieux si sub pre-Sprint O (pas de metadata installments_total).
 */
async function maybeAdjustLastInvoiceForSubscription(
  supabase: SupabaseClient,
  invoice: Record<string, unknown>,
  apiKey: string,
): Promise<void> {
  if (!apiKey) return;
  const subscriptionId = extractId(invoice.subscription);
  const customerId = extractId(invoice.customer);
  if (!subscriptionId || !customerId) return;

  try {
    // 1. Recuperer la metadata de la sub
    const subRes = await fetch(
      `https://api.stripe.com/v1/subscriptions/${subscriptionId}`,
      { method: "GET", headers: { Authorization: `Bearer ${apiKey}` } },
    );
    if (!subRes.ok) {
      console.warn(
        `[sprint-o/adjust] failed to fetch sub ${subscriptionId}: ${subRes.status}`,
      );
      return;
    }
    const sub = await subRes.json() as { metadata?: Record<string, string> };
    const meta = sub.metadata || {};
    const installmentsTotal = Number(meta.installments_total || 0);
    const baseCents = Number(meta.base_payment_cents || 0);
    const lastCents = Number(meta.last_payment_cents || 0);

    if (!installmentsTotal || installmentsTotal < 2 || !baseCents || !lastCents) {
      // Sub pre-Sprint O (pas de metadata) ou plan 1x -> rien a faire
      return;
    }

    const adjustment = lastCents - baseCents;
    if (adjustment <= 0) {
      // Cas rare : total parfaitement divisible (ex: 1000€ en 5×) -> aucun ajustement
      return;
    }

    // 2. Compter les payments paid pour cette sub (incl. celui qu'on vient de marquer)
    const { count } = await supabase
      .from("payments")
      .select("id", { count: "exact", head: true })
      .eq("stripe_subscription_id", subscriptionId)
      .eq("status", "paid");

    const paidCount = count || 0;
    if (paidCount !== installmentsTotal - 1) {
      console.log(
        `[sprint-o/adjust] sub ${subscriptionId}: paid=${paidCount}/${installmentsTotal}, no adjustment yet`,
      );
      return;
    }

    // 3. Idempotence : verifier qu'on n'a pas deja cree l'invoice_item
    //    On liste les invoice_items pending pour ce customer.
    const listRes = await fetch(
      `https://api.stripe.com/v1/invoiceitems?customer=${customerId}&pending=true&limit=20`,
      { method: "GET", headers: { Authorization: `Bearer ${apiKey}` } },
    );
    if (listRes.ok) {
      const list = await listRes.json() as {
        data?: Array<{
          metadata?: Record<string, string>;
          subscription?: string;
        }>;
      };
      const alreadyExists = (list.data || []).some(
        (item) =>
          item.subscription === subscriptionId &&
          item.metadata?.sprint_o_last_adjust === "1",
      );
      if (alreadyExists) {
        console.log(
          `[sprint-o/adjust] sub ${subscriptionId}: invoice_item already exists, skip`,
        );
        return;
      }
    }

    // 4. Creer l'invoice_item pour la prochaine (= derniere) invoice
    const body = new URLSearchParams();
    body.set("customer", customerId);
    body.set("subscription", subscriptionId);
    body.set("currency", "eur");
    body.set("unit_amount", String(adjustment));
    body.set("quantity", "1");
    body.set("description", "Ajustement final");
    body.set("metadata[sprint_o_last_adjust]", "1");

    const createRes = await fetch("https://api.stripe.com/v1/invoiceitems", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${apiKey}`,
        "Content-Type": "application/x-www-form-urlencoded",
      },
      body: body.toString(),
    });
    if (!createRes.ok) {
      const text = await createRes.text();
      console.error(
        `[sprint-o/adjust] failed to POST invoiceitem for sub ${subscriptionId}: ${createRes.status} ${text}`,
      );
      return;
    }
    console.log(
      `[sprint-o/adjust] sub ${subscriptionId}: invoice_item +${adjustment}c queued for next (last) invoice`,
    );
  } catch (e) {
    console.error("[sprint-o/adjust] unexpected error:", e);
  }
}

async function handleInvoiceFailed(
  supabase: SupabaseClient,
  obj: Record<string, unknown>,
): Promise<void> {
  const metadata = (obj.metadata as Record<string, string>) || {};
  // Refus d'un « Déclencher maintenant » : l'échéance n'est pas en retard pour
  // autant, Stripe la prélèvera à sa date. La passer « late » ici faisait
  // ensuite tomber le vrai refus Stripe sur la mensualité du mois suivant
  // (cas du 15/12/2026). On ne touche à rien.
  if (metadata.trigger === "manual_admin") {
    console.log(`[payment_failed] déclenchement manuel refusé pour ${metadata.payment_id}, statut inchangé`);
    return;
  }
  if (metadata.payment_id) {
    await supabase.from("payments").update({ status: "late" }).eq("id", metadata.payment_id);
    return;
  }

  const subscriptionId = extractId(obj.subscription);
  const invoiceId = typeof obj.id === "string" ? obj.id : null;
  const paymentIntentId = extractId(obj.payment_intent);
  if (!subscriptionId) return;

  // La plus ancienne échéance non payée qui ne porte pas déjà une AUTRE facture
  // Stripe. Avant le 15/12/2026 on ne prenait que les « pending » : une
  // échéance déjà « late » sans facture (refus d'un déclenchement manuel) était
  // sautée et le refus tombait sur la mensualité du mois suivant.
  const filtreFacture = invoiceId
    ? `stripe_invoice_id.is.null,stripe_invoice_id.eq.${invoiceId}`
    : "stripe_invoice_id.is.null";
  const { data: pendings } = await supabase
    .from("payments")
    .select("id")
    .eq("stripe_subscription_id", subscriptionId)
    .in("status", ["pending", "late"])
    .or(filtreFacture)
    .order("payment_number", { ascending: true })
    .limit(1);

  if (pendings?.[0]) {
    const patch: Record<string, unknown> = { status: "late" };
    if (invoiceId) patch.stripe_invoice_id = invoiceId;
    if (paymentIntentId) patch.stripe_payment_intent_id = paymentIntentId;
    await supabase.from("payments").update(patch).eq("id", pendings[0].id);
  }
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") {
    return new Response(null, { headers: corsHeaders });
  }

  try {
    const supabase = createClient(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, {
      auth: { autoRefreshToken: false, persistSession: false },
    });

    const body = await req.text();
    const signature = req.headers.get("stripe-signature");

    if (signature) {
      const secrets = [STRIPE_WEBHOOK_SECRET_LIVE, STRIPE_WEBHOOK_SECRET_TEST].filter(
        (s): s is string => typeof s === "string" && s.length > 0,
      );
      if (secrets.length === 0) {
        console.warn("No webhook secret configured — skipping signature verification");
      } else {
        let valid = false;
        for (const secret of secrets) {
          if (await verifyStripeSignature(body, signature, secret)) {
            valid = true;
            break;
          }
        }
        if (!valid) {
          console.error("Invalid Stripe signature (tried all configured secrets)");
          return new Response(JSON.stringify({ error: "Invalid signature" }), {
            status: 400,
            headers: { ...corsHeaders, "Content-Type": "application/json" },
          });
        }
      }
    }

    const event = JSON.parse(body);
    console.log(`Stripe event: ${event.type} (${event.id})`);

    try {
      switch (event.type) {
        case "checkout.session.completed":
          await handleCheckoutCompleted(supabase, event.data.object);
          break;

        case "payment_intent.succeeded":
          await handlePaymentIntentSucceeded(supabase, event.data.object);
          break;

        case "customer.subscription.created":
          // Spécifique au mode rebill différé (trial_end futur). Le mode immédiat
          // n'a pas besoin de cet event — il est géré via payment_intent.succeeded.
          await handleSubscriptionCreated(supabase, event.data.object);
          break;

        case "setup_intent.succeeded": {
          // Spécifique au mode rebill différé : attache la PM autorisée comme
          // default sur la sub trialing pour que la 1re invoice à trial_end
          // débite correctement. Sans ça → past_due. Sélectionne la clé Stripe
          // selon event.livemode (true = live, false = test).
          const apiKey = event.livemode ? STRIPE_SECRET_KEY_LIVE : STRIPE_SECRET_KEY_TEST;
          if (!apiKey) {
            console.error(
              `[setup_intent.succeeded] no Stripe ${event.livemode ? "live" : "test"} key configured`,
            );
            break;
          }
          await handleSetupIntentSucceeded(event.data.object, apiKey, supabase);
          break;
        }

        case "invoice.paid":
        case "invoice.payment_succeeded": {
          await synchroniserAbonnementStudio(supabase, event.data.object, event.livemode === true);
          await handleInvoicePaid(supabase, event.data.object, event.livemode === true);
          // Sprint O (17/05/2026) : si on vient de payer l'avant-derniere
          // invoice d'une sub avec metadata Sprint O, ajoute un invoice_item
          // a la prochaine (= derniere) invoice pour que Stripe encaisse le
          // total exact (ajustement de qq centimes). Skip silencieusement si
          // sub pre-Sprint O ou si ce n'est pas l'avant-derniere.
          const apiKeyForAdjust = event.livemode ? STRIPE_SECRET_KEY_LIVE : STRIPE_SECRET_KEY_TEST;
          if (apiKeyForAdjust) {
            await maybeAdjustLastInvoiceForSubscription(
              supabase,
              event.data.object,
              apiKeyForAdjust,
            );
          }
          break;
        }

        case "invoice.payment_failed":
        case "charge.failed":
          await synchroniserAbonnementStudio(supabase, event.data.object, event.livemode === true);
          await handleInvoiceFailed(supabase, event.data.object);
          break;

        default:
          console.log(`Unhandled event type: ${event.type}`);
      }
    } catch (handlerErr) {
      console.error(`Handler error for ${event.type}:`, handlerErr);
    }

    return new Response(JSON.stringify({ received: true }), {
      status: 200,
      headers: { ...corsHeaders, "Content-Type": "application/json" },
    });
  } catch (error) {
    console.error("Webhook fatal error:", error);
    return new Response(
      JSON.stringify({ error: error instanceof Error ? error.message : "Unknown error" }),
      { status: 500, headers: { ...corsHeaders, "Content-Type": "application/json" } },
    );
  }
});
