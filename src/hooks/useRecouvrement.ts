// Factures de recouvrement REC (09/10/2026) — voir src/lib/recouvrement.ts.
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import JSZip from "jszip";
import { supabase } from "@/integrations/supabase/client";
import { classeurCabinet, nomFichierFacture, type FactureRecouvrement } from "@/lib/recouvrement";

export interface FactureREC extends FactureRecouvrement {
  id: string;
  payment_id: string;
  sale_id: string | null;
  contact_id: string | null;
  produit: string | null;
  client_pays: string | null;
  pdf_path: string | null;
  origine: "plateforme" | "fichier_cabinet";
  transmise_le: string | null;
  created_at: string;
  /** État ACTUEL de l'échéance : une facture REC peut être payée ensuite. */
  echeance_statut: string | null;
  echeance_payee_le: string | null;
}

/** Facture FAC (échéance payée), pour l'afficher à côté dans l'échéancier. */
export interface FactureFAC {
  id: string;
  invoice_number: string;
  payment_id: string;
  html_path: string | null;
  client_name: string;
}

// Table absente des types générés (src/integrations/supabase/types.ts).
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const db = supabase as any;

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function aplatir(r: any): FactureREC {
  return {
    ...r,
    produit_vente: r.sales?.product ?? null,
    echeance_statut: r.payments?.status ?? null,
    echeance_payee_le: r.payments?.paid_at ?? null,
  };
}

const CHAMPS = "*, sales(product), payments(status, paid_at)";

export function useFacturesRecouvrement(enabled = true) {
  return useQuery({
    queryKey: ["factures-recouvrement"],
    enabled,
    queryFn: async (): Promise<FactureREC[]> => {
      const { data, error } = await db.from("factures_recouvrement").select(CHAMPS).order("numero", { ascending: true });
      if (error) throw error;
      return (data ?? []).map(aplatir);
    },
  });
}

/** Les factures (REC et FAC) d'une vente, rangées par échéance. */
export function useFacturesDeVente(saleId: string | null | undefined) {
  return useQuery({
    queryKey: ["factures-vente", saleId],
    enabled: !!saleId,
    queryFn: async () => {
      const [rec, fac] = await Promise.all([
        db.from("factures_recouvrement").select(CHAMPS).eq("sale_id", saleId),
        db.from("client_invoices").select("id, invoice_number, payment_id, html_path, client_name").eq("sale_id", saleId).is("remplacee_le", null),
      ]);
      if (rec.error) throw rec.error;
      if (fac.error) throw fac.error;
      const recParEcheance = new Map<string, FactureREC>();
      for (const r of rec.data ?? []) recParEcheance.set(r.payment_id, aplatir(r));
      const facParEcheance = new Map<string, FactureFAC>();
      for (const f of fac.data ?? []) facParEcheance.set(f.payment_id, f);
      return { recParEcheance, facParEcheance };
    },
  });
}

async function appeler(body: Record<string, unknown>): Promise<FactureREC> {
  const { data, error } = await supabase.functions.invoke("generer-facture-recouvrement", { body });
  if (error) {
    let detail = error.message;
    try {
      const corps = await (error as { context?: Response }).context?.json?.();
      if (corps?.error) detail = corps.detail ? `${corps.error} (${corps.detail})` : corps.error;
    } catch { /* corps illisible : on garde le message */ }
    throw new Error(detail);
  }
  return data.facture as FactureREC;
}

/** Crée la facture REC d'une échéance impayée (ou renvoie celle qui existe). */
export function useCreerFactureRecouvrement() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (paymentId: string) => appeler({ payment_id: paymentId }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["factures-recouvrement"] });
      qc.invalidateQueries({ queryKey: ["factures-vente"] });
    },
  });
}

function enregistrer(blob: Blob, nom: string) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = nom;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
}

async function pdfDe(f: FactureREC): Promise<Blob> {
  // Facture reprise du fichier du cabinet : son PDF est produit au premier besoin.
  const chemin = f.pdf_path ?? (await appeler({ facture_id: f.id })).pdf_path;
  if (!chemin) throw new Error(`PDF indisponible pour ${f.numero}`);
  const { data, error } = await supabase.storage.from("invoices").download(chemin);
  if (error || !data) throw new Error(`Téléchargement impossible pour ${f.numero}`);
  return data;
}

export async function telechargerFactureREC(f: FactureREC): Promise<void> {
  enregistrer(await pdfDe(f), nomFichierFacture(f));
}

export async function telechargerFactureFAC(f: FactureFAC): Promise<void> {
  if (!f.html_path) throw new Error(`PDF indisponible pour ${f.invoice_number}`);
  const { data, error } = await supabase.storage.from("invoices").download(f.html_path);
  if (error || !data) throw new Error(`Téléchargement impossible pour ${f.invoice_number}`);
  enregistrer(data, `${f.invoice_number}.pdf`);
}

/** Toutes les factures choisies dans un seul ZIP. */
export async function telechargerZipREC(factures: FactureREC[], onAvance?: (fait: number) => void): Promise<string[]> {
  const zip = new JSZip();
  const echecs: string[] = [];
  let fait = 0;
  for (const f of factures) {
    try {
      zip.file(nomFichierFacture(f), await pdfDe(f));
    } catch {
      echecs.push(f.numero);
    }
    onAvance?.(++fait);
  }
  const blob = await zip.generateAsync({ type: "blob" });
  enregistrer(blob, `factures-recouvrement-${new Date().toISOString().slice(0, 10)}.zip`);
  return echecs;
}

/** Toutes les factures d'une vente (FAC et REC) dans un seul ZIP. */
export async function telechargerZipVente(nomClient: string, recs: FactureREC[], facs: FactureFAC[]): Promise<string[]> {
  const zip = new JSZip();
  const echecs: string[] = [];
  for (const f of recs) {
    try {
      zip.file(nomFichierFacture(f), await pdfDe(f));
    } catch {
      echecs.push(f.numero);
    }
  }
  for (const f of facs) {
    try {
      if (!f.html_path) throw new Error();
      const { data, error } = await supabase.storage.from("invoices").download(f.html_path);
      if (error || !data) throw new Error();
      zip.file(`${f.invoice_number}.pdf`, data);
    } catch {
      echecs.push(f.invoice_number);
    }
  }
  const nom = nomClient.toUpperCase().replace(/[^A-Z0-9 -]/g, "").replace(/\s+/g, " ").trim() || "CLIENT";
  enregistrer(await zip.generateAsync({ type: "blob" }), `factures-${nom}.zip`);
  return echecs;
}

/**
 * Fichier Excel au format du cabinet. Les factures pas encore transmises
 * sont marquées « transmises » à la date du jour.
 */
export function useExporterCabinet() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (factures: FactureREC[]) => {
      const blob = await classeurCabinet(factures);
      enregistrer(blob, `AL BARAKA - IMPAYES A TRANSMETTRE AU CABINET - ${new Date().toISOString().slice(0, 10)}.xlsx`);
      const aMarquer = factures.filter((f) => !f.transmise_le).map((f) => f.id);
      if (aMarquer.length) {
        const { error } = await db
          .from("factures_recouvrement")
          .update({ transmise_le: new Date().toISOString().slice(0, 10) })
          .in("id", aMarquer);
        if (error) throw error;
      }
      return aMarquer.length;
    },
    onSuccess: () => qc.invalidateQueries({ queryKey: ["factures-recouvrement"] }),
  });
}

// ─── Recouvrement par dossier (11/12/2026) ─────────────────────────────────
// « Envoyer au recouvrement » : tout le restant dû d'une vente regroupé en une
// échéance perdue, UNE facture REC du total, puis l'Excel du cabinet.
// « Récupération du cabinet » : montant brut récupéré, part du cabinet, net.

export type StatutDossier = "a_envoyer" | "chez_cabinet" | "solde";

export interface DossierRecouvrement {
  sale_id: string;
  contact_id: string | null;
  client_nom: string;
  produit: string | null;
  montant_vente: number | null;
  rec_id: string | null;
  rec_numero: string | null;
  rec_montant: number | null;
  rec_payment_id: string | null;
  rec_origine: string | null;
  pays: string | null;
  transmise_le: string | null;
  restant_du: number;
  nb_echeances_dues: number;
  premiere_impayee: string | null;
  recupere_brut: number;
  recupere_net: number;
  derniere_recuperation: string | null;
  abonnement_stripe: boolean;
  statut: StatutDossier;
}

export function useDossiersRecouvrement(enabled = true) {
  return useQuery({
    queryKey: ["dossiers-recouvrement"],
    enabled,
    queryFn: async (): Promise<DossierRecouvrement[]> => {
      const { data, error } = await db.rpc("dossiers_recouvrement");
      if (error) throw error;
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      return (data ?? []).map((d: any) => ({
        ...d,
        montant_vente: d.montant_vente != null ? Number(d.montant_vente) : null,
        rec_montant: d.rec_montant != null ? Number(d.rec_montant) : null,
        restant_du: Number(d.restant_du ?? 0),
        recupere_brut: Number(d.recupere_brut ?? 0),
        recupere_net: Number(d.recupere_net ?? 0),
      }));
    },
  });
}

/** Récupérations déjà enregistrées pour une vente (historique du dossier). */
export interface Recuperation {
  id: string;
  payment_id: string;
  montant_brut: number;
  taux: number;
  frais: number;
  montant_net: number;
  restant_apres: number;
  encaisse_le: string;
  solde: boolean;
}

export function useRecuperationsDeVente(saleId: string | null | undefined) {
  return useQuery({
    queryKey: ["recuperations-vente", saleId],
    enabled: !!saleId,
    queryFn: async (): Promise<Recuperation[]> => {
      const { data, error } = await db
        .from("recouvrement_recuperations")
        .select("id, payment_id, montant_brut, taux, frais, montant_net, restant_apres, encaisse_le, solde")
        .eq("sale_id", saleId)
        .order("encaisse_le", { ascending: true });
      if (error) throw error;
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      return (data ?? []).map((r: any) => ({
        ...r,
        montant_brut: Number(r.montant_brut),
        taux: Number(r.taux),
        frais: Number(r.frais),
        montant_net: Number(r.montant_net),
        restant_apres: Number(r.restant_apres),
      }));
    },
  });
}

async function corpsErreur(error: { message: string; context?: Response }): Promise<string> {
  try {
    const corps = await error.context?.json?.();
    if (corps?.message) return corps.message;
    if (corps?.error) return corps.detail ? `${corps.error} (${corps.detail})` : corps.error;
  } catch { /* corps illisible */ }
  return error.message;
}

/** Arrête l'abonnement Stripe d'une vente (même fonction que « Perdu » / « Stopper les prélèvements »). */
async function arreterStripe(saleId: string): Promise<void> {
  const { data, error } = await supabase.functions.invoke("cancel-stripe-subscription", {
    body: { sale_id: saleId, arret_definitif: true },
  });
  if (error) throw new Error(await corpsErreur(error as { message: string; context?: Response }));
  if (!data?.ok) throw new Error(data?.message || data?.error || "Arrêt Stripe échoué");
}

/** Une vente : arrêt Stripe si besoin, regroupement, facture REC du total. */
async function envoyerUnDossier(d: Pick<DossierRecouvrement, "sale_id" | "abonnement_stripe">): Promise<FactureREC> {
  if (d.abonnement_stripe) await arreterStripe(d.sale_id);
  const { data, error } = await db.rpc("preparer_envoi_recouvrement", { p_sale_id: d.sale_id });
  if (error) throw new Error(error.message);
  return appeler({ payment_id: data.payment_id });
}

export interface ResultatEnvoi {
  factures: FactureREC[];
  echecs: { client: string; erreur: string }[];
}

/**
 * « Envoyer au recouvrement » pour une ou plusieurs ventes : chacune reçoit sa
 * facture REC du restant dû, puis UN fichier Excel du cabinet est téléchargé
 * (une ligne par client) et les factures sont marquées transmises aujourd'hui.
 */
export function useEnvoyerAuRecouvrement() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (dossiers: Pick<DossierRecouvrement, "sale_id" | "abonnement_stripe" | "client_nom">[]): Promise<ResultatEnvoi> => {
      const factures: FactureREC[] = [];
      const echecs: ResultatEnvoi["echecs"] = [];
      for (const d of dossiers) {
        try {
          factures.push(await envoyerUnDossier(d));
        } catch (e) {
          echecs.push({ client: d.client_nom, erreur: (e as Error).message });
        }
      }
      if (factures.length) {
        // La facture renvoyée par la fonction n'a pas le produit de la vente : on relit.
        const { data, error } = await db.from("factures_recouvrement").select(CHAMPS).in("id", factures.map((f) => f.id));
        if (error) throw error;
        const completes: FactureREC[] = (data ?? []).map(aplatir);
        enregistrer(await classeurCabinet(completes),
          `AL BARAKA - IMPAYES A TRANSMETTRE AU CABINET - ${new Date().toISOString().slice(0, 10)}.xlsx`);
        const aMarquer = completes.filter((f) => !f.transmise_le).map((f) => f.id);
        if (aMarquer.length) {
          const { error: e2 } = await db.from("factures_recouvrement")
            .update({ transmise_le: new Date().toISOString().slice(0, 10) }).in("id", aMarquer);
          if (e2) throw e2;
        }
        return { factures: completes, echecs };
      }
      return { factures, echecs };
    },
    onSettled: () => {
      for (const k of ["dossiers-recouvrement", "factures-recouvrement", "factures-vente", "schedule"]) {
        qc.invalidateQueries({ queryKey: [k] });
      }
    },
  });
}

/** « Récupération du cabinet » : montant brut, date, taux (10 % France, 15 % ailleurs). */
export function useEnregistrerRecuperation() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (v: { saleId: string; montant: number; le: string; taux: number }) => {
      const { data, error } = await db.rpc("enregistrer_recuperation_cabinet", {
        p_sale_id: v.saleId, p_montant: v.montant, p_encaisse_le: v.le, p_taux: v.taux,
      });
      if (error) throw new Error(error.message);
      return data as { rec: string; payment_id: string; brut: number; frais: number; net: number;
        restant_apres: number; solde: boolean; commissions: number; acces_rouvert: boolean };
    },
    onSettled: (_d, _e, v) => {
      for (const k of ["dossiers-recouvrement", "factures-recouvrement", "factures-vente", "schedule"]) {
        qc.invalidateQueries({ queryKey: [k] });
      }
      qc.invalidateQueries({ queryKey: ["recuperations-vente", v.saleId] });
    },
  });
}
