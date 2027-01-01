// generate-client-invoice v18 — Génération PDF côté Deno + email Resend.
//
// v18 : Abonnement Studio (sale_type studio, 07/11/2026) : libellé « Abonnement
//   Studio Al Baraka (mensuel) » et « Abonnement mensuel » au lieu de « Mensualité n/N ».
//
// v17 : en-tête droit aligné sur la marge droite (FACTURE, numéro, dates)
//   - Avant, FACTURE / numéro / dates étaient à des x fixes différents, ce
//     qui donnait un bord gauche en escalier. Désormais chaque élément est
//     right-aligné sur rightEdge = width - margin → bord droit net.
//
// v16 : adresses en MAJUSCULES (style normes postales)
//   - address, postal_code, city, country sont systématiquement normalisés
//     en UPPERCASE avant rendering PDF et avant snapshot BDD.
//   - Cohérence visuelle sur toutes les factures + facilité comptable.
//
// v15 : préservation du snapshot manuel si la cascade ne trouve rien
//   - Quand on régénère, on ne blank plus client_address/postal/city/country
//     si la cascade ne donne rien : on conserve les valeurs déjà en BDD.
//     Permet de stocker des adresses récupérées via Stripe lookup
//     directement dans client_invoices (sans profile correspondant).
//
// v14 : cascade fallback élargie au nom complet
//   - Ajout d'un niveau P3 : si pas de match par buyer_profile_id ni par email,
//     on tente un match strict par full_name normalisé (case-insensitive).
//     Match retenu uniquement si EXACTEMENT 1 profile correspond, pour éviter
//     les faux positifs sur les homonymes.
//   - Permet de récupérer l'adresse pour les clients dont l'email facture
//     diffère de l'email profile (ex: SANA NASSER, AMELLE ARRIOUI, etc.).
//
// v12 : enrichissement des coordonnées client + bloc TVA explicite
//   - Cascade fallback : sale.buyer_profile_id → match profile par email
//     du contact → contact seul. Permet de récupérer adresse + tel pour
//     les anciennes ventes (avant les nouveaux liens checkout).
//   - Téléphone du client affiché dans le PDF (sous l'email).
//   - Bloc TVA explicite : Sous-total HT / TVA (0%) / Total avant le total.
//   - Mention en footer : "TVA 0% — Société établie aux Émirats arabes unis".
//   - Lors d'une regenerate, les snapshots BDD client_* sont aussi mis à jour.
//
// Workflow (1 seul appel) :
//   1. Auth : CEO (anon JWT) OU service role (appelé par stripe-webhook).
//   2. Récupère payment + sale + contact + buyer profile (cascade fallback).
//   3. Idempotent : si facture existe avec PDF, retourne (sauf regenerate).
//   4. Génère un numéro séquentiel via RPC next_client_invoice_number.
//   5. Génère le PDF avec pdf-lib (rendering serveur, branding AL BARAKA).
//   6. Upload PDF dans Storage `invoices/clients/{contact_id}/{number}.pdf`.
//   7. Insert/update DB row (snapshot client mis à jour si regenerate).
//   8. Si send_email = true : email Resend avec PDF en pièce jointe.
//
// Auto-trigger : appelé par stripe-webhook (1ère mensualité + invoice.paid)
// et par le front (CEO marquage manuel paid + bulk download mensuel).

import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import { PDFDocument, rgb, StandardFonts, type PDFFont, type PDFPage } from "https://esm.sh/pdf-lib@1.17.1";
import { buildInvoiceEmailHtml, sendInvoiceEmail } from "./email.ts";
import { lireFacturation, societeAImprimer } from "./facturation.ts";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers":
    "authorization, x-client-info, apikey, content-type, x-supabase-client-platform, x-supabase-client-platform-version, x-supabase-client-runtime, x-supabase-client-runtime-version",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

const SUPABASE_URL = Deno.env.get("SUPABASE_URL")!;
const SERVICE_ROLE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
const ANON_KEY = Deno.env.get("SUPABASE_ANON_KEY")!;
const RESEND_API_KEY = Deno.env.get("RESEND_API_KEY");
const RESEND_FROM = Deno.env.get("RESEND_FROM_EMAIL") || "AL BARAKA <noreply@albarakaecosysteme.com>";

// ===== Brand AL BARAKA =====
const BRAND = {
  gold: "#D4AF37",
  goldSoft: "rgba(212,175,55,0.25)",
  black: "#0A0A0A",
  cardBg: "#141414",
  textMain: "#EDEDED",
  textSecondary: "#9A9A9A",
  domain: "https://plateforme.albarakaecosysteme.com",
  domainLabel: "plateforme.albarakaecosysteme.com",
};

// ===== Issuer =====
const ISSUER = {
  name: "ETHICARENA LLC",
  rep: "Sidali GHALMI",
  line1: "Meydan Grandstand, 6th floor",
  line2: "Meydan Road, Nad Al Sheba",
  city: "Dubai",
  country: "United Arab Emirates",
};

// ===== Helpers =====
function escapeHtml(s: string): string {
  return String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#039;");
}

function firstName(fullName: string): string {
  return (fullName || "").trim().split(/\s+/)[0] || "";
}

function fmtEur(n: number): string {
  // toLocaleString("fr-FR") insere une ESPACE FINE INSECABLE (U+202F) comme
  // separateur de milliers (montants >= 1000) -> hors WinAnsi, pdf-lib plante.
  // On neutralise ces espaces speciales. NB: la valeur brute passe dans
  // widthOfTextAtSize AVANT sanitize, donc le fix doit etre ici aussi.
  const raw = n.toLocaleString("fr-FR", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  return raw.replace(/[\u00a0\u202f\u2009\u2007\u2060]/g, " ") + " €";
}

function fmtDate(iso: string): string {
  return new Date(iso).toLocaleDateString("fr-FR");
}

// v16 : normalise les champs d'adresse en MAJUSCULES (style normes postales).
// Utilisé pour address, postal_code, city, country avant rendering PDF + snapshot.
function toUpperOrNull(s: string | null | undefined): string | null {
  if (!s) return null;
  const t = String(s).trim();
  return t ? t.toUpperCase() : null;
}

// pdf-lib avec WinAnsi ne supporte pas tous les unicodes (ex: ﷻ). On sanitize.
function sanitize(s: string): string {
  return String(s)
    .replace(/[\u00a0\u202f\u2009\u2007\u2060]/g, " ")
    .replace(/[ﷻ]/g, "")
    .replace(/[…]/g, "...")
    .replace(/[—–]/g, "-")
    .replace(/[«»]/g, '"')
    .replace(/['']/g, "'");
}

const LIBELLE_RECHARGE_STUDIO = "Studio Al Baraka (1 mois)"; // recharge manuelle, 01/2027

/**
 * Libellé de la ligne de facture, à partir du produit de la vente.
 *
 * Depuis le 13/09/2026, les Pass sont facturés comme un accès à la plateforme :
 * « Accès à la plateforme : Pass Al Baraka » ou « … : Pass Liberty ». Les
 * anciens produits (Business Developer, Acompte…) gardent leur nom : ces
 * clients n'ont pas acheté un Pass.
 *
 * Le libellé est FIGÉ sur la facture à sa création (`client_invoices.product`) :
 * une régénération réutilise ce qui a été facturé, elle ne réécrit jamais une
 * facture déjà émise avec un libellé qu'elle ne portait pas.
 */
function libelleFacture(produit: string | null | undefined): string {
  const p = String(produit || "PASS AL BARAKA").trim();
  const cle = p.toUpperCase();
  if (cle === "PASS AL BARAKA") return "Accès à la plateforme : Pass Al Baraka";
  if (cle === "PASS LIBERTY" || cle === "LIBERTY") return "Accès à la plateforme : Pass Liberty";
  if (cle === "ABONNEMENT STUDIO") return "Abonnement Studio Al Baraka (mensuel)";
  if (cle === "STUDIO 1 MOIS") return LIBELLE_RECHARGE_STUDIO;
  return p;
}

function uint8ToBase64(bytes: Uint8Array): string {
  let binary = "";
  for (let i = 0; i < bytes.byteLength; i++) binary += String.fromCharCode(bytes[i]);
  return btoa(binary);
}

// ===== PDF generation =====
interface InvoicePdfData {
  invoiceNumber: string;
  paidAt: string;
  amount: number;
  paymentNumber: number | null;
  totalPayments: number | null;
  product: string;
  saleType: string | null;
  paymentCode: string | null; // affiché dans le PDF des factures d'acompte
  remplace: string | null; // numéro de la facture annulée et remplacée
  client: {
    name: string;
    siret: string | null;
    tva: string | null;
    email: string | null;
    phone: string | null;
    address: string | null;
    postal_code: string | null;
    city: string | null;
    country: string | null;
  };
}

async function generateInvoicePdf(data: InvoicePdfData): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  const page = doc.addPage([595.28, 841.89]); // A4 portrait
  const { width, height } = page.getSize();

  const helv = await doc.embedFont(StandardFonts.Helvetica);
  const helvBold = await doc.embedFont(StandardFonts.HelveticaBold);
  const courier = await doc.embedFont(StandardFonts.Courier);

  // Colors
  const gold = rgb(0xC5 / 255, 0xA5 / 255, 0x5A / 255);
  const goldLight = rgb(0xFD / 255, 0xF8 / 255, 0xED / 255);
  const goldDark = rgb(0x8A / 255, 0x6D / 255, 0x2C / 255);
  const dark = rgb(0x1A / 255, 0x1A / 255, 0x2E / 255);
  const gray = rgb(0.4, 0.4, 0.4);
  const grayBorder = rgb(0xF0 / 255, 0xE6 / 255, 0xD0 / 255);
  const lightGray = rgb(0.6, 0.6, 0.6);

  const drawText = (
    p: PDFPage,
    txt: string,
    x: number,
    y: number,
    opts: { size?: number; font?: PDFFont; color?: ReturnType<typeof rgb> } = {},
  ) => {
    p.drawText(sanitize(txt), {
      x,
      y,
      size: opts.size ?? 10,
      font: opts.font ?? helv,
      color: opts.color ?? dark,
    });
  };

  const margin = 50;
  let y = height - margin;

  // ── Header AL BARAKA + FACTURE ──
  drawText(page, "AL BARAKA", margin, y - 10, { size: 22, font: helvBold, color: dark });
  drawText(page, "Ecosysteme by Ethicarena", margin, y - 28, { size: 8, font: helv, color: gold });

  // Bloc en-tête droit : tout est aligné sur la marge droite (rightEdge) pour
  // un bord droit net (FACTURE, numéro, dates) — fini le décalage en escalier.
  const rightEdge = width - margin;
  const factureText = "FACTURE";
  drawText(page, factureText, rightEdge - helvBold.widthOfTextAtSize(factureText, 20), y - 10, { size: 20, font: helvBold, color: gold });

  const invNumText = sanitize(data.invoiceNumber);
  drawText(page, data.invoiceNumber, rightEdge - courier.widthOfTextAtSize(invNumText, 11), y - 32, { size: 11, font: courier, color: gray });

  const issueDate = new Date().toISOString();
  const emissionText = `Date d'emission : ${fmtDate(issueDate)}`;
  drawText(page, emissionText, rightEdge - helv.widthOfTextAtSize(sanitize(emissionText), 9), y - 50, { size: 9, font: helv, color: gray });
  const paiementText = `Date de paiement : ${fmtDate(data.paidAt)}`;
  drawText(page, paiementText, rightEdge - helv.widthOfTextAtSize(sanitize(paiementText), 9), y - 64, { size: 9, font: helv, color: gray });

  // Gold separator
  page.drawRectangle({ x: margin, y: y - 80, width: width - 2 * margin, height: 2, color: gold });
  y -= 110;

  // ── Émetteur / Destinataire ──
  const colWidth = (width - 2 * margin - 30) / 2;
  const colLeftX = margin;
  const colRightX = margin + colWidth + 30;

  drawText(page, "EMETTEUR", colLeftX, y, { size: 8, font: helvBold, color: gold });
  drawText(page, "DESTINATAIRE", colRightX, y, { size: 8, font: helvBold, color: gold });
  y -= 16;

  drawText(page, ISSUER.name, colLeftX, y, { size: 11, font: helvBold, color: dark });
  drawText(page, data.client.name, colRightX, y, { size: 11, font: helvBold, color: dark });
  y -= 14;

  drawText(page, ISSUER.rep, colLeftX, y, { size: 9, font: helv, color: gray });
  if (data.client.address) drawText(page, data.client.address, colRightX, y, { size: 9, font: helv, color: gray });
  y -= 12;

  drawText(page, ISSUER.line1, colLeftX, y, { size: 9, font: helv, color: gray });
  if (data.client.postal_code || data.client.city) {
    drawText(page, `${data.client.postal_code || ""} ${data.client.city || ""}`.trim(), colRightX, y, { size: 9, font: helv, color: gray });
  }
  y -= 12;

  drawText(page, ISSUER.line2, colLeftX, y, { size: 9, font: helv, color: gray });
  if (data.client.country) drawText(page, data.client.country, colRightX, y, { size: 9, font: helv, color: gray });
  y -= 12;

  drawText(page, `${ISSUER.city}, ${ISSUER.country}`, colLeftX, y, { size: 9, font: helv, color: gray });
  if (data.client.email) drawText(page, data.client.email, colRightX, y, { size: 9, font: helv, color: gray });
  y -= 12;

  // Téléphone du client (sous l'email) — utile pour la compta
  if (data.client.phone) {
    drawText(page, data.client.phone, colRightX, y, { size: 9, font: helv, color: gray });
  }
  // Société facturée : SIRET et numéro de TVA, demandés par son comptable.
  for (const ligne of [data.client.siret && `SIRET : ${data.client.siret}`, data.client.tva && `TVA : ${data.client.tva}`]) {
    if (!ligne) continue;
    y -= 12;
    drawText(page, ligne, colRightX, y, { size: 9, font: helv, color: gray });
  }
  y -= 28;

  if (data.remplace) {
    drawText(page, `Cette facture annule et remplace la facture ${data.remplace}.`, margin, y, { size: 9, font: helvBold, color: dark });
    y -= 34;
  }

  // Bandeau "Code paiement personnel" — uniquement pour les factures d'acompte.
  // Visible et bien identifié pour que le client puisse le retrouver et que
  // le commercial puisse l'utiliser pour générer le lien de paiement final.
  if (data.saleType === "acompte" && data.paymentCode) {
    const codeBoxHeight = 36;
    page.drawRectangle({
      x: margin,
      y: y - codeBoxHeight + 10,
      width: width - 2 * margin,
      height: codeBoxHeight,
      color: goldLight,
      borderColor: gold,
      borderWidth: 0.8,
    });
    drawText(page, "CODE PAIEMENT PERSONNEL", margin + 12, y - 2, {
      size: 8,
      font: helvBold,
      color: goldDark,
    });
    drawText(page, data.paymentCode, margin + 12, y - 18, {
      size: 14,
      font: courier,
      color: dark,
    });
    const noteText = "A communiquer pour reglement final - acompte deduit automatiquement";
    drawText(page, noteText, width - margin - 280, y - 18, {
      size: 7,
      font: helv,
      color: gray,
    });
    y -= codeBoxHeight + 12;
  }

  // ── Table Description / Montant ──
  const tableTop = y;
  const colDescX = margin + 12;
  const colAmountX = width - margin - 12;

  // Header bar
  page.drawRectangle({ x: margin, y: y - 4, width: width - 2 * margin, height: 26, color: goldLight });
  drawText(page, "DESCRIPTION", colDescX, y + 6, { size: 8, font: helvBold, color: goldDark });
  const amountHeader = "MONTANT";
  const amountHeaderWidth = helvBold.widthOfTextAtSize(amountHeader, 8);
  drawText(page, amountHeader, colAmountX - amountHeaderWidth, y + 6, { size: 8, font: helvBold, color: goldDark });
  y -= 26;

  // Row 1 : Description + montant
  // Studio : un abonnement sans fin prévue, pas une mensualité « n/N ».
  const mensLabel = data.product === LIBELLE_RECHARGE_STUDIO
    ? "Paiement unique"
    : data.saleType === "studio"
    ? "Abonnement mensuel"
    : data.paymentNumber && data.totalPayments
    ? `Mensualite ${data.paymentNumber}/${data.totalPayments}`
    : "Paiement";

  drawText(page, sanitize(data.product || "PASS AL BARAKA"), colDescX, y - 5, { size: 11, font: helvBold, color: dark });
  drawText(page, `${mensLabel} - Paiement recu le ${fmtDate(data.paidAt)}`, colDescX, y - 20, { size: 9, font: helv, color: lightGray });

  const amountStr = fmtEur(data.amount);
  const amountStrWidth = helv.widthOfTextAtSize(amountStr, 11);
  drawText(page, amountStr, colAmountX - amountStrWidth, y - 5, { size: 11, font: helv, color: dark });

  y -= 40;
  page.drawRectangle({ x: margin, y, width: width - 2 * margin, height: 1, color: grayBorder });
  y -= 18;

  // Sous-total HT (= amount, car TVA non applicable société hors UE)
  drawText(page, "Sous-total HT", colDescX, y, { size: 10, font: helv, color: gray });
  const htStr = fmtEur(data.amount);
  const htStrWidth = helv.widthOfTextAtSize(htStr, 10);
  drawText(page, htStr, colAmountX - htStrWidth, y, { size: 10, font: helv, color: dark });
  y -= 16;

  // TVA (0%) — visible explicitement pour la conformité comptable
  drawText(page, "TVA (0%)", colDescX, y, { size: 10, font: helv, color: gray });
  const tvaStr = fmtEur(0);
  const tvaStrWidth = helv.widthOfTextAtSize(tvaStr, 10);
  drawText(page, tvaStr, colAmountX - tvaStrWidth, y, { size: 10, font: helv, color: dark });
  y -= 14;

  // Total row
  page.drawRectangle({ x: margin, y: y - 22, width: width - 2 * margin, height: 30, color: goldLight });
  drawText(page, "TOTAL PAYE", colDescX, y - 14, { size: 12, font: helvBold, color: dark });
  const totalStr = fmtEur(data.amount);
  const totalStrWidth = helvBold.widthOfTextAtSize(totalStr, 13);
  drawText(page, totalStr, colAmountX - totalStrWidth, y - 14, { size: 13, font: helvBold, color: gold });

  // ── Footer ──
  const footerY = 72; // Légèrement remonté pour laisser place à la mention TVA
  page.drawRectangle({ x: margin, y: footerY + 30, width: width - 2 * margin, height: 1, color: grayBorder });
  const ecosysText = "AL BARAKA - ECOSYSTEME BY ETHICARENA";
  const ecosysWidth = helvBold.widthOfTextAtSize(ecosysText, 9);
  drawText(page, ecosysText, (width - ecosysWidth) / 2, footerY + 14, { size: 9, font: helvBold, color: gold });
  const issuerText = `Facture emise par ${ISSUER.name} (${ISSUER.city}, ${ISSUER.country})`;
  const issuerWidth = helv.widthOfTextAtSize(issuerText, 8);
  drawText(page, issuerText, (width - issuerWidth) / 2, footerY, { size: 8, font: helv, color: gray });
  // Mention legale TVA — societe hors UE (Emirats arabes unis), donc pas
  // d'application de TVA. On l'explicite pour la comptabilite du client.
  const tvaLegalText = "TVA 0% - Societe etablie aux Emirats arabes unis";
  const tvaLegalWidth = helv.widthOfTextAtSize(tvaLegalText, 8);
  drawText(page, tvaLegalText, (width - tvaLegalWidth) / 2, footerY - 12, { size: 8, font: helv, color: gray });
  const thanksText = "Document genere automatiquement - Merci pour votre confiance.";
  const thanksWidth = helv.widthOfTextAtSize(thanksText, 8);
  drawText(page, thanksText, (width - thanksWidth) / 2, footerY - 24, { size: 8, font: helv, color: gray });

  return await doc.save();
}


// ===== Main handler =====
Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response(null, { headers: corsHeaders });
  if (req.method !== "POST") return new Response(JSON.stringify({ error: "Method not allowed" }), { status: 405, headers: { ...corsHeaders, "Content-Type": "application/json" } });

  try {
    const authHeader = req.headers.get("Authorization") || "";
    const isServiceRoleCall = authHeader.includes(SERVICE_ROLE_KEY);

    if (!isServiceRoleCall) {
      const supabaseUser = createClient(SUPABASE_URL, ANON_KEY, { global: { headers: { Authorization: authHeader } } });
      const { data: { user } } = await supabaseUser.auth.getUser();
      if (!user) return new Response(JSON.stringify({ error: "Unauthorized" }), { status: 401, headers: { ...corsHeaders, "Content-Type": "application/json" } });
      const supabaseAdmin = createClient(SUPABASE_URL, SERVICE_ROLE_KEY);
      const { data: profile } = await supabaseAdmin.from("profiles").select("role").eq("id", user.id).single();
      if (profile?.role !== "ceo") return new Response(JSON.stringify({ error: "Forbidden" }), { status: 403, headers: { ...corsHeaders, "Content-Type": "application/json" } });
    }

    const supabase = createClient(SUPABASE_URL, SERVICE_ROLE_KEY);
    const body = await req.json();
    const payment_id = body.payment_id;
    const send_email: boolean = body.send_email !== false;
    const email_to_override: string | undefined = body.email_to_override;
    const regenerate: boolean = body.regenerate === true;
    // { societe, siret?, tva? } : facture la société de l'acheteur. Enregistré sur la
    // vente, et la facture déjà émise est remplacée par une nouvelle.
    let facturation: ReturnType<typeof lireFacturation> | null = null;
    if (body.facturation) {
      try { facturation = lireFacturation(body.facturation); }
      catch (e: any) { return new Response(JSON.stringify({ error: e.message }), { status: 400, headers: { ...corsHeaders, "Content-Type": "application/json" } }); }
    }

    if (!payment_id) return new Response(JSON.stringify({ error: "payment_id required" }), { status: 400, headers: { ...corsHeaders, "Content-Type": "application/json" } });

    console.log("[generate-client-invoice] start", { payment_id, regenerate, send_email });

    // 1. Récupère payment + sale + contact
    const { data: payment, error: payErr } = await supabase
      .from("payments")
      .select(`id, sale_id, contact_id, payment_number, total_payments, amount, paid_at, status,
               sales!payments_sale_id_fkey(id, product, sale_type, buyer_profile_id, contact_id, facturation_societe, facturation_siret, facturation_tva),
               contacts!payments_contact_id_fkey(id, full_name, email, payment_code)`)
      .eq("id", payment_id).single();
    if (payErr || !payment) return new Response(JSON.stringify({ error: "Payment not found" }), { status: 404, headers: { ...corsHeaders, "Content-Type": "application/json" } });
    if (payment.status !== "paid") return new Response(JSON.stringify({ error: "Payment not paid yet" }), { status: 400, headers: { ...corsHeaders, "Content-Type": "application/json" } });

    const sale: any = payment.sales;
    const contact: any = payment.contacts;

    // Échéance récupérée par le recouvrement (02/12/2026) : payments.amount a
    // été ramené à ce que la société garde (base des commissions, frais du
    // cabinet déduits). Le client, lui, a bien réglé son échéance : la facture
    // reprend le montant de la facture REC (montant d'origine de l'échéance).
    const { data: rec } = await supabase.from("factures_recouvrement")
      .select("montant").eq("payment_id", payment_id).maybeSingle();
    // Récupération du cabinet (11/12/2026) : le client a réglé le montant BRUT
    // récupéré par le cabinet ; payments.amount n'en garde que le net (base des
    // commissions). C'est ce brut qu'on facture, partiel ou soldé.
    const { data: recup } = await supabase.from("recouvrement_recuperations")
      .select("montant_brut").eq("payment_id", payment_id)
      .order("cree_le", { ascending: false }).limit(1).maybeSingle();
    const montantFacture = recup?.montant_brut != null
      ? Number(recup.montant_brut)
      : rec?.montant != null ? Number(rec.montant) : Number(payment.amount);
    const contactId = contact?.id || sale?.contact_id || payment.contact_id;
    const saleId = sale?.id || payment.sale_id;

    // ─── Récupération des coordonnées client (cascade fallback) ────────
    // Priorité 1 : sale.buyer_profile_id (rempli par les nouveaux liens checkout)
    // Priorité 2 : profile dont l'email matche celui du contact (pour les
    //              anciennes ventes — la plupart des acheteurs ont un profile
    //              plateforme avec leur adresse complète)
    // Priorité 3 : profile dont le full_name matche EXACTEMENT (case-insensitive)
    //              celui du contact, et un seul match → certains clients ont
    //              utilisé un email pour acheter et un autre pour leur compte
    //              plateforme (ex: SANA NASSER : facture shirine21@hotmail.com,
    //              profile shirine21.mi@gmail.com). Match uniquement si 1 seul
    //              résultat pour éviter les faux positifs sur homonymes.
    // Priorité 4 : juste les infos contact (full_name, email, phone) — minimal
    //              si vraiment aucun profile trouvé
    //
    // On récupère également le téléphone (profiles.phone OU contacts.phone_normalized)
    // pour l'afficher sur le PDF.
    let buyerProfile: any = null;

    // P1 : via buyer_profile_id direct
    if (sale?.buyer_profile_id) {
      const { data } = await supabase.from("profiles")
        .select("full_name, email, phone, address, postal_code, city, country")
        .eq("id", sale.buyer_profile_id).single();
      buyerProfile = data;
    }

    // P2 : si rien trouvé en P1, on cherche un profile par email du contact
    if (!buyerProfile && contact?.email) {
      const { data } = await supabase.from("profiles")
        .select("full_name, email, phone, address, postal_code, city, country")
        .ilike("email", contact.email)
        .limit(1)
        .maybeSingle();
      if (data) buyerProfile = data;
    }

    // P3 : si rien trouvé en P2, match par nom complet exact (case-insensitive).
    //      On normalise les espaces (trim + 1 espace simple) et on n'accepte
    //      le résultat QUE s'il y a exactement 1 profile correspondant — sinon
    //      on risque de prendre l'adresse d'un homonyme.
    if (!buyerProfile && contact?.full_name) {
      const normName = String(contact.full_name).trim().replace(/\s+/g, " ");
      if (normName.length >= 3) {
        const { data: nameMatches } = await supabase.from("profiles")
          .select("full_name, email, phone, address, postal_code, city, country")
          .ilike("full_name", normName)
          .limit(2);
        if (nameMatches && nameMatches.length === 1) {
          buyerProfile = nameMatches[0];
        }
      }
    }

    // Récupère le contact complet pour avoir aussi son phone_normalized
    const { data: contactFull } = contact?.id
      ? await supabase.from("contacts")
          .select("phone_normalized")
          .eq("id", contact.id)
          .maybeSingle()
      : { data: null };

    const acheteur = (buyerProfile?.full_name || contact?.full_name || "Client").toString().trim();
    const clientEmail = (buyerProfile?.email || contact?.email || "").toString().trim();
    const clientPhone = (buyerProfile?.phone || contactFull?.phone_normalized || "").toString().trim() || null;

    // 2. Idempotence : facture existe ?
    const { data: emise } = await supabase.from("client_invoices").select("*").eq("payment_id", payment_id).is("remplacee_le", null).maybeSingle();

    if (facturation && sale) {
      const champs = { facturation_societe: facturation.societe, facturation_siret: facturation.siret, facturation_tva: facturation.tva };
      const { error: venteErr } = await supabase.from("sales").update(champs).eq("id", sale.id);
      if (venteErr) return new Response(JSON.stringify({ error: "Impossible d'enregistrer la société", detail: venteErr }), { status: 500, headers: { ...corsHeaders, "Content-Type": "application/json" } });
      Object.assign(sale, champs);
    }
    // Facture à remplacer : déjà émise, avec un autre destinataire ou d'autres numéros.
    const ancienne: any = facturation && emise?.html_path
      && (emise.client_name !== facturation.societe || emise.client_siret !== facturation.siret || emise.client_tva !== facturation.tva)
      ? emise : null;
    const existing: any = ancienne ? null : emise;
    const societe = societeAImprimer(sale, existing?.html_path ? existing : null);
    const clientName = societe?.societe || acheteur;
    let remplace: string | null = ancienne?.invoice_number ?? null;
    if (existing?.remplace_id) {
      const { data: r } = await supabase.from("client_invoices").select("invoice_number").eq("id", existing.remplace_id).maybeSingle();
      remplace = r?.invoice_number ?? null;
    }

    let invoiceRow: any = existing;
    let invoiceNumber: string;
    let pdfPath: string;

    if (!existing) {
      // 3. Numérotation
      // Une facture de remplacement est numérotée au mois où elle est établie.
      const paidDate = ancienne ? new Date() : new Date(payment.paid_at);
      const year = paidDate.getUTCFullYear();
      const month = paidDate.getUTCMonth() + 1;
      const { data: numData, error: numErr } = await supabase.rpc("next_client_invoice_number", { p_year: year, p_month: month });
      if (numErr || !numData) return new Response(JSON.stringify({ error: "Failed to generate invoice number", detail: numErr }), { status: 500, headers: { ...corsHeaders, "Content-Type": "application/json" } });
      invoiceNumber = numData as string;
      pdfPath = `clients/${contactId}/${invoiceNumber}.pdf`;

      // L'ancienne facture sort de la liste avant la création : une seule valable par paiement.
      if (ancienne) {
        const { error: remErr } = await supabase.from("client_invoices").update({ remplacee_le: new Date().toISOString() }).eq("id", ancienne.id);
        if (remErr) return new Response(JSON.stringify({ error: "Impossible de remplacer la facture", detail: remErr }), { status: 500, headers: { ...corsHeaders, "Content-Type": "application/json" } });
      }

      // Insert row sans pdf_path (sera updaté après upload)
      // v16 : adresses snapshot en MAJUSCULES dès l'insertion.
      const { data: inserted, error: insErr } = await supabase.from("client_invoices").insert({
        invoice_number: invoiceNumber,
        payment_id,
        sale_id: saleId,
        contact_id: contactId,
        client_name: clientName,
        client_siret: societe?.siret ?? null,
        client_tva: societe?.tva ?? null,
        remplace_id: ancienne?.id ?? null,
        client_email: clientEmail || null,
        client_address: toUpperOrNull(buyerProfile?.address),
        client_postal_code: toUpperOrNull(buyerProfile?.postal_code),
        client_city: toUpperOrNull(buyerProfile?.city),
        client_country: toUpperOrNull(buyerProfile?.country),
        amount: montantFacture,
        payment_number: payment.payment_number,
        total_payments: payment.total_payments,
        product: libelleFacture(sale?.product),
        paid_at: payment.paid_at,
      }).select().single();
      if (insErr && ancienne) await supabase.from("client_invoices").update({ remplacee_le: null }).eq("id", ancienne.id);
      if (insErr) return new Response(JSON.stringify({ error: "Failed to insert invoice row", detail: insErr }), { status: 500, headers: { ...corsHeaders, "Content-Type": "application/json" } });
      invoiceRow = inserted;
    } else {
      invoiceNumber = existing.invoice_number;
      pdfPath = existing.html_path || `clients/${contactId}/${invoiceNumber}.pdf`;
    }

    // 4. Génère PDF si pas encore présent ou si regenerate
    if (!invoiceRow.html_path || regenerate) {
      // v15: pour les valeurs adresse, on préserve le snapshot existant si
      // la cascade ne trouve rien — permet d'injecter des adresses via
      // Stripe lookup directement dans client_invoices.
      // v16: tout est forcé en MAJUSCULES avant rendering + écriture BDD.
      const finalAddress = toUpperOrNull(buyerProfile?.address || existing?.client_address);
      const finalPostal = toUpperOrNull(buyerProfile?.postal_code || existing?.client_postal_code);
      const finalCity = toUpperOrNull(buyerProfile?.city || existing?.client_city);
      const finalCountry = toUpperOrNull(buyerProfile?.country || existing?.client_country);
      // Wrap PDF generation to surface the EXACT failing stage in logs.
      let pdfBytes: Uint8Array;
      try {
        pdfBytes = await generateInvoicePdf({
          invoiceNumber,
          paidAt: payment.paid_at,
          amount: montantFacture,
          paymentNumber: payment.payment_number,
          totalPayments: payment.total_payments,
          // Libellé figé sur la facture (voir libelleFacture) : une régénération
          // garde celui d'origine.
          product: invoiceRow.product || libelleFacture(sale?.product),
          saleType: sale?.sale_type || null,
          paymentCode: contact?.payment_code || null,
          remplace,
          client: {
            name: clientName,
            siret: societe?.siret ?? null,
            tva: societe?.tva ?? null,
            email: clientEmail || null,
            phone: clientPhone,
            address: finalAddress,
            postal_code: finalPostal,
            city: finalCity,
            country: finalCountry,
          },
        });
      } catch (pdfErr: any) {
        console.error("PDF generation failed for payment", payment_id, "invoice", invoiceNumber, pdfErr?.message || pdfErr, pdfErr?.stack);
        return new Response(JSON.stringify({
          error: "PDF generation failed",
          stage: "pdf_gen",
          payment_id,
          invoice_number: invoiceNumber,
          detail: pdfErr?.message || String(pdfErr),
        }), { status: 500, headers: { ...corsHeaders, "Content-Type": "application/json" } });
      }

      // Upload Storage
      const { error: uploadErr } = await supabase.storage.from("invoices").upload(pdfPath, pdfBytes, {
        contentType: "application/pdf",
        upsert: true,
      });
      if (uploadErr) {
        console.error("Storage upload failed for payment", payment_id, "path", pdfPath, uploadErr);
        return new Response(JSON.stringify({
          error: "Storage upload failed",
          stage: "storage_upload",
          payment_id,
          invoice_number: invoiceNumber,
          path: pdfPath,
          detail: uploadErr,
        }), { status: 500, headers: { ...corsHeaders, "Content-Type": "application/json" } });
      }

      // Update DB
      // Update html_path + snapshot des coordonnées client (au cas où on
      // regenere et qu'on a trouve de nouvelles infos via la cascade fallback).
      // v15: on utilise les valeurs finales (cascade OU snapshot existant).
      const { error: updErr } = await supabase.from("client_invoices").update({
        html_path: pdfPath,
        client_name: clientName,
        client_email: clientEmail || null,
        client_address: finalAddress,
        client_postal_code: finalPostal,
        client_city: finalCity,
        client_country: finalCountry,
      }).eq("id", invoiceRow.id);
      if (updErr) {
        console.error("DB update failed for payment", payment_id, updErr);
        return new Response(JSON.stringify({
          error: "DB update failed",
          stage: "db_update",
          payment_id,
          detail: updErr,
        }), { status: 500, headers: { ...corsHeaders, "Content-Type": "application/json" } });
      }
      invoiceRow.html_path = pdfPath;
    }

    // 5. Envoi email
    if (send_email) {
      if (!RESEND_API_KEY) return new Response(JSON.stringify({ ok: true, invoice: invoiceRow, email_skipped: "RESEND_API_KEY missing" }), { status: 200, headers: { ...corsHeaders, "Content-Type": "application/json" } });

      // Fetch PDF from storage
      const { data: pdfBlob, error: dlErr } = await supabase.storage.from("invoices").download(pdfPath);
      if (dlErr || !pdfBlob) return new Response(JSON.stringify({ error: "Failed to fetch PDF", detail: dlErr }), { status: 500, headers: { ...corsHeaders, "Content-Type": "application/json" } });
      const arrayBuf = await pdfBlob.arrayBuffer();
      const base64 = uint8ToBase64(new Uint8Array(arrayBuf));

      const toEmail = email_to_override || clientEmail;
      if (!toEmail) return new Response(JSON.stringify({ error: "No email to send to" }), { status: 400, headers: { ...corsHeaders, "Content-Type": "application/json" } });

      const emailHtml = buildInvoiceEmailHtml({
        clientName: acheteur, // on salue la personne, pas sa société
        remplace,
        societe: societe?.societe ?? null,
        invoiceNumber,
        amount: montantFacture,
        paidAt: payment.paid_at,
        product: sale?.product || "PASS AL BARAKA",
        paymentNumber: payment.payment_number,
        totalPayments: payment.total_payments,
        saleType: sale?.sale_type || null,
        paymentCode: contact?.payment_code || null,
      });

      const subjectPrefix = sale?.sale_type === "acompte" ? "Ton acompte AL BARAKA" : `Ta facture ${invoiceNumber}`;
      await sendInvoiceEmail({
        to: toEmail,
        subject: `${subjectPrefix} — AL BARAKA`,
        html: emailHtml,
        attachmentBase64: base64,
        attachmentFilename: `${invoiceNumber}.pdf`,
        apiKey: RESEND_API_KEY,
        fromOverride: RESEND_FROM,
      });

      if (!email_to_override) {
        const nowIso = new Date().toISOString();
        const { data: upd } = await supabase.from("client_invoices")
          .update({ email_sent_at: nowIso, email_sent_to: toEmail })
          .eq("id", invoiceRow.id).select().single();
        if (upd) invoiceRow = upd;
      }

      return new Response(JSON.stringify({ ok: true, invoice: invoiceRow, sent_to: toEmail, was_test: !!email_to_override }), { status: 200, headers: { ...corsHeaders, "Content-Type": "application/json" } });
    }

    return new Response(JSON.stringify({ ok: true, invoice: invoiceRow }), { status: 200, headers: { ...corsHeaders, "Content-Type": "application/json" } });
  } catch (err: any) {
    console.error("generate-client-invoice error:", err);
    return new Response(JSON.stringify({ error: err.message ?? String(err) }), { status: 500, headers: { ...corsHeaders, "Content-Type": "application/json" } });
  }
});
