import { useState, useEffect, useCallback } from "react";
import { supabase } from "@/integrations/supabase/client";
import { abonnementStripeEnCours, dateTenueParStripe, estNonReglee } from "@/lib/abonnementStripe";
import { estEnRetard } from "@/lib/echeanceRetard";
import { useAuth } from "@/hooks/useAuth";
import { useToast } from "@/hooks/use-toast";
import {
  Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription, DialogFooter,
} from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Separator } from "@/components/ui/separator";
import { FacturesVenteSection } from "@/components/payments/FacturesEcheance";
import { useFacturesDeVente } from "@/hooks/useRecouvrement";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Calendar } from "@/components/ui/calendar";
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle, AlertDialogTrigger } from "@/components/ui/alert-dialog";
import { Check, RefreshCw, Trash2, Plus, CalendarIcon, Pencil, X, Save, AlertTriangle, Loader2, CreditCard, Ban, TrendingUp, CalendarClock, RotateCcw, Link2, Copy, Mail, MessageCircle, ExternalLink, CheckCircle2, Calculator, Lock } from "lucide-react";
import ReschedulePaymentsModal from "./ReschedulePaymentsModal";
import AdjustTotalAmountModal from "./AdjustTotalAmountModal";
import { formatDateOnly } from "@/lib/formatDate";
import { format } from "date-fns";
import { fr } from "date-fns/locale";
import { useDeleteSaleAdmin } from "@/hooks/usePaymentAdmin";
import { useQuery } from "@tanstack/react-query";

interface Payment {
  id: string;
  payment_number: number;
  total_payments: number;
  amount: number;
  due_date: string;
  paid_at: string | null;
  status: string;
  payment_method: string | null;
  stripe_subscription_id: string | null;
  stripe_payment_intent_id: string | null;
}

interface SaleDetailModalProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  saleId: string | null;
  saleProduct: string;
  saleAmountHt: number;
  contactName: string;
  onUpdated: () => void;
}

const getPaymentStatusInfo = (status: string, dueDate: string, subscriptionId: string | null) => {
  if (status === "paid") return { label: "Payé", className: "bg-emerald-500/20 text-emerald-300 border-emerald-500/30" };
  if (status === "cancelled" || status === "lost") return { label: "Perdu", className: "bg-red-500/20 text-red-300 border-red-500/30 line-through" };
  if (estEnRetard({ status, due_date: dueDate, stripe_subscription_id: subscriptionId })) return { label: "En retard", className: "bg-orange-500/20 text-orange-300 border-orange-500/30" };
  return { label: "En attente", className: "bg-yellow-500/20 text-yellow-300 border-yellow-500/30" };
};

const METHOD_LABELS: Record<string, string> = {
  virement: "Virement",
  carte: "Carte",
  especes: "Espèces",
  cheque: "Chèque",
};

export default function SaleDetailModal({
  open, onOpenChange, saleId, saleProduct, saleAmountHt, contactName, onUpdated,
}: SaleDetailModalProps) {
  const { profile } = useAuth();
  const { toast } = useToast();
  const isCeo = profile?.role === "ceo";
  // Recouvrement (09/10/2026) : une échéance qui a sa facture REC est figée
  // (ni modifiée, ni supprimée) — sa facture, transmise au cabinet, porte ce
  // montant et cette date.
  const facturesVente = useFacturesDeVente(isCeo && open ? saleId : null);
  const estFigee = (paymentId: string) => !!facturesVente.data?.recParEcheance.has(paymentId);
  const userTz = profile?.timezone || "Europe/Paris";

  const [payments, setPayments] = useState<Payment[]>([]);
  const [loading, setLoading] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editData, setEditData] = useState<Partial<Payment>>({});
  const [addingNew, setAddingNew] = useState(false);
  const [newPayment, setNewPayment] = useState({ amount: "", dueDate: new Date(), status: "pending", paymentMethod: "" });

  const fetchPayments = useCallback(async () => {
    if (!saleId) return;
    setLoading(true);
    const [{ data: paymentsData }, { data: saleMeta }] = await Promise.all([
      supabase
        .from("payments")
        .select("id, payment_number, total_payments, amount, due_date, paid_at, status, payment_method, stripe_subscription_id, stripe_payment_intent_id")
        .eq("sale_id", saleId)
        .order("payment_number", { ascending: true }),
      supabase.from("sales").select("systeme_io_order_id, rebill_token, contact_id").eq("id", saleId).single(),
    ]);
    setPayments(paymentsData || []);
    setSystemeIoOrderId(saleMeta?.systeme_io_order_id ?? null);
    setRebillToken((saleMeta as { rebill_token?: string | null })?.rebill_token ?? null);
    setSaleContactId((saleMeta as { contact_id?: string | null })?.contact_id ?? null);
    setLoading(false);
  }, [saleId]);

  useEffect(() => {
    if (open && saleId) {
      fetchPayments();
      setEditingId(null);
      setAddingNew(false);
    }
  }, [open, saleId, fetchPayments]);

  // --- MARK AS PAID ---
  const markAsPaid = async (paymentId: string, paidDate: Date) => {
    const dateStr = format(paidDate, "yyyy-MM-dd");
    const { error } = await supabase
      .from("payments")
      .update({ status: "paid", paid_at: dateStr })
      .eq("id", paymentId);
    if (error) {
      toast({ title: "Erreur", variant: "destructive" });
    } else {
      toast({ title: "Paiement marqué comme payé" });
      fetchPayments();
      onUpdated();
    }
  };

  // --- DELETE PAYMENT ---
  const deletePayment = async (paymentId: string) => {
    // Delete linked invoice_lines first to avoid FK constraint errors
    const { error: ilError } = await supabase.from("invoice_lines").delete().eq("payment_id", paymentId);
    if (ilError) {
      toast({ title: "Erreur de suppression", description: ilError.message, variant: "destructive" });
      return;
    }
    const { error } = await supabase.from("payments").delete().eq("id", paymentId);
    if (error) {
      toast({ title: "Erreur de suppression", description: error.message, variant: "destructive" });
    } else {
      // Update total_payments on remaining payments
      if (saleId) {
        const { data: remaining } = await supabase.from("payments").select("id").eq("sale_id", saleId);
        const newTotal = remaining?.length || 0;
        if (newTotal > 0) {
          await supabase.from("payments").update({ total_payments: newTotal }).eq("sale_id", saleId);
        }
      }
      toast({ title: "Paiement supprimé" });
      fetchPayments();
      onUpdated();
    }
  };

  // --- START EDIT ---
  // Mensualité encore due d'une vente prélevée par Stripe : sa date ne se
  // change pas au crayon (Stripe garderait l'ancienne), on renvoie vers
  // « Modifier le plan ».
  const paiementEdite = payments.find((p) => p.id === editingId);
  const dateVerrouillee = !!paiementEdite && dateTenueParStripe(paiementEdite, payments);
  const ouvrirModifierLePlan = () => {
    setEditingId(null);
    setRescheduleOpen(true);
  };

  const startEdit = (p: Payment) => {
    setEditingId(p.id);
    setEditData({
      amount: p.amount,
      due_date: p.due_date,
      paid_at: p.paid_at,
      status: p.status,
      payment_method: p.payment_method,
    });
  };

  // --- SAVE EDIT ---
  const saveEdit = async () => {
    if (!editingId) return;
    // Passer une mensualité en « Perdu » pendant que Stripe prélève encore : on
    // n'écrit pas ce statut ici, sinon la plateforme dirait Perdu pendant que
    // Stripe relance (cas Omar Sghir Ouardi, 10/09/2026). On enregistre le reste
    // et on ouvre « Stopper les prélèvements », qui arrête aussi Stripe.
    const original = payments.find((p) => p.id === editingId);
    const versPerduAvecStripe =
      editData.status === "lost" && original?.status !== "lost" && !!abonnementStripeEnCours(payments);
    const { error } = await supabase
      .from("payments")
      .update({
        amount: editData.amount,
        due_date: dateVerrouillee ? original?.due_date : editData.due_date,
        paid_at: editData.paid_at || null,
        status: versPerduAvecStripe ? original?.status : editData.status,
        payment_method: editData.payment_method || null,
      })
      .eq("id", editingId);
    if (error) {
      toast({ title: "Erreur", description: error.message, variant: "destructive" });
    } else {
      if (!versPerduAvecStripe) {
        toast({ title: "Paiement modifié" });
      } else if (isCeo) {
        toast({
          title: "Abonnement Stripe en cours",
          description: "Confirme l'arrêt des prélèvements pour passer la vente en Perdu.",
        });
        setCancelOpen(true);
      } else {
        toast({
          title: "Action réservée au CEO",
          description: "Cette vente a un abonnement Stripe en cours : seul le CEO peut la passer en Perdu.",
          variant: "destructive",
        });
      }
      setEditingId(null);
      fetchPayments();
      onUpdated();
    }
  };

  // --- ADD PAYMENT ---
  const addPayment = async () => {
    if (!saleId || !newPayment.amount || parseFloat(newPayment.amount) <= 0) {
      toast({ title: "Montant invalide", variant: "destructive" });
      return;
    }
    const maxNum = payments.length > 0 ? Math.max(...payments.map((p) => p.payment_number)) : 0;
    const newTotal = payments.length + 1;

    // Récupère contact_id de la vente pour qu'il soit rattaché au nouveau
    // payment (sinon /admin/payments n'affiche ni nom ni email).
    const { data: saleRow } = await supabase
      .from("sales")
      .select("contact_id")
      .eq("id", saleId)
      .single();
    const { error } = await supabase.from("payments").insert({
      sale_id: saleId,
      contact_id: saleRow?.contact_id ?? null,
      amount: parseFloat(newPayment.amount),
      due_date: format(newPayment.dueDate, "yyyy-MM-dd"),
      status: newPayment.status,
      payment_method: newPayment.paymentMethod || null,
      payment_number: maxNum + 1,
      total_payments: newTotal,
    });
    if (error) {
      toast({ title: "Erreur", description: error.message, variant: "destructive" });
    } else {
      // Update total_payments on all payments for this sale
      await supabase
        .from("payments")
        .update({ total_payments: newTotal })
        .eq("sale_id", saleId);
      toast({ title: "Paiement ajouté" });
      setAddingNew(false);
      setNewPayment({ amount: "", dueDate: new Date(), status: "pending", paymentMethod: "" });
      fetchPayments();
      onUpdated();
    }
  };

  const totalPaid = payments.filter((p) => p.status === "paid").reduce((s, p) => s + p.amount, 0);
  const totalPending = payments.filter((p) => p.status === "pending").reduce((s, p) => s + p.amount, 0);
  const totalLost = payments.filter((p) => p.status === "lost" || p.status === "cancelled").reduce((s, p) => s + p.amount, 0);
  const totalAll = payments.reduce((s, p) => s + p.amount, 0);
  const nbPaid = payments.filter((p) => p.status === "paid").length;
  const nbTotal = payments.length;
  const progressPct = nbTotal > 0 ? Math.round((nbPaid / nbTotal) * 100) : 0;

  // Prochaine échéance (1er paiement pending par due_date)
  const nextPending = payments
    .filter((p) => p.status === "pending")
    .sort((a, b) => new Date(a.due_date).getTime() - new Date(b.due_date).getTime())[0];

  // Métadonnées vente : systeme_io_order_id + rebill_token (alimentés par
  // fetchPayments). Le rebill_token est nul tant que le CEO n'a pas replanifié
  // (le wizard ReschedulePaymentsModal le génère). Une fois généré, il
  // persiste : un même token reflète toujours le solde courant.
  const [systemeIoOrderId, setSystemeIoOrderId] = useState<string | null>(null);
  const [rebillToken, setRebillToken] = useState<string | null>(null);
  const [rebillDialogOpen, setRebillDialogOpen] = useState(false);
  const [rebillCopied, setRebillCopied] = useState(false);
  const [saleContactId, setSaleContactId] = useState<string | null>(null);

  // ─── Changement de carte (process "Changer de carte") ──────────────
  const [cardLinkOpen, setCardLinkOpen] = useState(false);
  const [cardLinkUrl, setCardLinkUrl] = useState<string | null>(null);
  const [cardGenerating, setCardGenerating] = useState(false);
  const [cardCopied, setCardCopied] = useState(false);

  // Démarrage différé du rebill — état local de la modale "Lien client".
  // Si la date sélectionnée est ≥ today+1, on ajoute `?start=YYYY-MM-DD` à
  // l'URL → le client autorise sa carte aujourd'hui, le 1er débit aura lieu
  // à cette date (Stripe trial_end). Default = due_date de la 1re pending.
  const [rebillStartDate, setRebillStartDate] = useState<Date | undefined>(undefined);
  const [rebillStartPickerOpen, setRebillStartPickerOpen] = useState(false);
  // Quand on ouvre la modale, default sur la due_date de la 1re pending
  useEffect(() => {
    if (!rebillDialogOpen) return;
    if (rebillStartDate) return; // déjà set par l'utilisateur, ne pas écraser
    const firstPending = payments
      .filter((p) => p.status === "pending")
      .sort((a, b) => new Date(a.due_date).getTime() - new Date(b.due_date).getTime())[0];
    if (firstPending) {
      const d = new Date(firstPending.due_date);
      // Si la due_date est dans le passé ou aujourd'hui, on garde "today" =
      // mode immédiat (pas de start_at dans l'URL).
      const today = new Date();
      today.setHours(0, 0, 0, 0);
      d.setHours(0, 0, 0, 0);
      if (d.getTime() > today.getTime()) {
        setRebillStartDate(d);
      } else {
        setRebillStartDate(today);
      }
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rebillDialogOpen]);

  // Construit l'URL : avec ?start=… si la date sélectionnée est strictement
  // future (≥ today+1), sinon URL "nue" = mode immédiat.
  const rebillUrl = (() => {
    if (!rebillToken) return null;
    const base = `${window.location.origin}/rebill/${rebillToken}`;
    if (!rebillStartDate) return base;
    const today = new Date();
    today.setHours(0, 0, 0, 0);
    const sel = new Date(rebillStartDate);
    sel.setHours(0, 0, 0, 0);
    if (sel.getTime() <= today.getTime()) return base;
    return `${base}?start=${format(sel, "yyyy-MM-dd")}`;
  })();
  const isDeferredRebill = (() => {
    if (!rebillStartDate) return false;
    const today = new Date();
    today.setHours(0, 0, 0, 0);
    const sel = new Date(rebillStartDate);
    sel.setHours(0, 0, 0, 0);
    return sel.getTime() > today.getTime();
  })();

  // ─── Subscription récurrente : détection & annulation ──────────────
  // Cas natif Stripe (Nx via les nouveaux liens) : sub_id stocké en BDD sur les payments.
  // Cas Systeme.io : pas de sub_id en BDD, mais l'edge function fait un lookup
  // automatique par email du contact (Systeme.io utilise Stripe en backend).
  // Le bouton est donc proposé dans les 2 cas tant qu'il y a au moins 1 pending.
  const stripeSubscriptionId = payments.find((p) => p.stripe_subscription_id)?.stripe_subscription_id ?? null;
  const pendingCount = payments.filter((p) => p.status === "pending").length;
  // Mensualités encore dues, retards compris : une mensualité en retard a une
  // facture Stripe ouverte que Stripe relance encore. Ne compter que les
  // « en attente » masquait ce bouton alors que Stripe prélevait toujours.
  const duePayments = payments.filter(estNonReglee);
  const dueCount = duePayments.length;
  const totalDue = duePayments.reduce((s, p) => s + Number(p.amount), 0);
  const hasStripeSubInDb = !!stripeSubscriptionId;
  const isSystemeIoSale = !!systemeIoOrderId && !hasStripeSubInDb;
  const canCancelStripe = (hasStripeSubInDb || isSystemeIoSale) && dueCount > 0;
  const [cancelOpen, setCancelOpen] = useState(false);
  const [cancelling, setCancelling] = useState(false);

  // ─── Changement de carte : cible l'abo de l'échéance impayée (pending OU late) ──
  const unpaidOnSub = payments.filter((p) => p.stripe_subscription_id && (p.status === "pending" || p.status === "late"));
  const cardUpdateSub = unpaidOnSub[0]?.stripe_subscription_id ?? stripeSubscriptionId;
  const canChangeCard = !!cardUpdateSub && unpaidOnSub.length > 0;
  const PLATFORM_ORIGIN = "https://plateforme.albarakaecosysteme.com";

  async function handleGenerateCardLink() {
    if (!saleId || !cardUpdateSub) return;
    setCardGenerating(true);
    try {
      const { data, error } = await supabase.rpc("create_card_update_link", {
        p_sale_id: saleId,
        p_contact_id: saleContactId,
        p_stripe_subscription_id: cardUpdateSub,
      });
      if (error) throw error;
      setCardLinkUrl(`${PLATFORM_ORIGIN}/update-card/${data as string}`);
      setCardCopied(false);
      setCardLinkOpen(true);
    } catch (e: any) {
      toast({ title: "Erreur", description: e?.message || "Génération du lien impossible", variant: "destructive" });
    } finally {
      setCardGenerating(false);
    }
  }

  async function handleCancelStripe() {
    if (!saleId || !canCancelStripe) return;
    setCancelling(true);
    try {
      const { data, error } = await supabase.functions.invoke("cancel-stripe-subscription", {
        body: { sale_id: saleId, arret_definitif: true },
      });

      // supabase.functions.invoke met `error` dès qu'on a un 4xx/5xx. On lit
      // alors le body JSON via context (Response) pour récupérer le message
      // métier et l'afficher correctement.
      let result: { ok?: boolean; payments_marked_lost?: number; subscription_id?: string; message?: string; error?: string; stripe_already_canceled?: boolean; invoices_voided?: string[]; invoice_errors?: string[] } | null = null;
      if (error) {
        const ctx = (error as { context?: Response }).context;
        if (ctx && typeof ctx.json === "function") {
          try { result = await ctx.json(); } catch { result = null; }
        }
        if (!result) throw new Error(error.message || "Erreur réseau");
      } else {
        result = data as typeof result;
      }

      if (!result?.ok) throw new Error(result?.message || result?.error || "Annulation échouée");

      const subDesc = result.subscription_id
        ? (result.stripe_already_canceled
            ? `Sub Stripe déjà annulée. ${result.payments_marked_lost} paiement(s) marqué(s) Perdu.`
            : `${result.payments_marked_lost} paiement(s) marqué(s) Perdu. Plus aucun prélèvement Stripe.`)
        : `${result.payments_marked_lost} paiement(s) marqué(s) Perdu (pas de subscription Stripe active).`;

      const nbFactures = result.invoices_voided?.length ?? 0;
      toast({
        title: "Prélèvements stoppés ✓",
        description: nbFactures > 0 ? `${subDesc} ${nbFactures} facture(s) Stripe en cours annulée(s).` : subDesc,
      });
      if (result.invoice_errors?.length) {
        toast({
          title: "Une facture Stripe n'a pas pu être annulée",
          description: result.invoice_errors.join(" · "),
          variant: "destructive",
        });
      }
      setCancelOpen(false);
      fetchPayments();
      onUpdated();
    } catch (e: any) {
      toast({ title: "Erreur d'annulation", description: e?.message || "Réessaie ou annule depuis le dashboard Stripe", variant: "destructive" });
    } finally {
      setCancelling(false);
    }
  }

  // ─── Replanification du plan de paiement ───────────────────────────
  // On considère comme "à reprogrammer" tous les paiements non encore encaissés :
  // pending (pas encore prélevés) + late (prélèvement refusé : une fois
  // l'ancien abonnement arrêté, Stripe ne le relance plus, il doit faire partie
  // du nouveau plan — 09/12/2026) + lost (annulés via Stop, mais on peut les
  // reprogrammer en cas de renégociation avec le client). Les paid restent acquis.
  const [rescheduleOpen, setRescheduleOpen] = useState(false);
  const unsettledPayments = payments.filter((p) => ["pending", "late", "lost"].includes(p.status));
  const totalUnsettled = unsettledPayments.reduce((s, p) => s + Number(p.amount), 0);
  // Bouton visible dès qu'il reste à payer quelque chose
  const canReschedule = totalUnsettled > 0.01;

  // ─── Ajustement du montant total (sans annuler la sub Stripe) ──────
  // Visible dès qu'il y a au moins 1 mensualité pending. Ne nécessite pas
  // forcément une sub Stripe (peut juste mettre à jour la BDD pour les
  // ventes Systeme.io ou virement). CEO uniquement (cf. gate plus bas).
  const [adjustTotalOpen, setAdjustTotalOpen] = useState(false);
  const canAdjustTotal = pendingCount > 0;

  // ─── Suppression complète de la vente (CEO) ─────────────────────────
  const [deleteConfirmOpen, setDeleteConfirmOpen] = useState(false);
  const deleteSale = useDeleteSaleAdmin();

  // Calcule l'impact de la suppression (counts) pour le résumé dans la modale
  const { data: impact } = useQuery({
    queryKey: ["sale-deletion-impact", saleId],
    enabled: !!saleId && deleteConfirmOpen,
    queryFn: async () => {
      const [paymentsRes, commissionsRes, invoiceLinesRes, childSalesRes] = await Promise.all([
        (supabase as any).from("payments").select("id", { count: "exact", head: true }).eq("sale_id", saleId),
        (supabase as any).from("commissions").select("id", { count: "exact", head: true }).eq("sale_id", saleId),
        (supabase as any).from("invoice_lines").select("id", { count: "exact", head: true }).eq("sale_id", saleId),
        (supabase as any).from("sales").select("id", { count: "exact", head: true }).eq("parent_sale_id", saleId),
      ]);
      return {
        payments: paymentsRes.count ?? 0,
        commissions: commissionsRes.count ?? 0,
        invoice_lines: invoiceLinesRes.count ?? 0,
        child_sales: childSalesRes.count ?? 0,
      };
    },
  });

  const canDelete = (impact?.invoice_lines ?? 0) === 0 && (impact?.child_sales ?? 0) === 0;

  async function handleDeleteSale() {
    if (!saleId) return;
    try {
      await deleteSale.mutateAsync(saleId);
      toast({ title: "Vente supprimée", description: "La vente et toutes ses données liées ont été supprimées." });
      setDeleteConfirmOpen(false);
      onOpenChange(false);
      onUpdated();
    } catch (e: any) {
      toast({ title: "Suppression impossible", description: e.message, variant: "destructive" });
    }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-[calc(100vw-1.5rem)] sm:max-w-3xl max-h-[90dvh] p-0 gap-0 flex flex-col overflow-hidden">
        {/* Header non scrollable : garde la croix de fermeture toujours visible, mobile inclus. */}
        <DialogHeader className="shrink-0 space-y-1 border-b border-border px-4 py-4 pr-12 text-left sm:px-6">
          <DialogTitle className="text-lg sm:text-xl">{saleProduct}</DialogTitle>
          <DialogDescription className="text-sm">
            {contactName || "—"}
          </DialogDescription>
        </DialogHeader>

        <div className="flex-1 overflow-y-auto px-4 py-4 space-y-4 sm:px-6">

        {/* ── Summary cards : Total / Encaissé / Restant / Prochaine ───── */}
        {nbTotal > 0 && (
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
            <div className="rounded-lg border border-border/50 bg-card/50 p-3">
              <div className="text-[10px] uppercase tracking-wider text-muted-foreground font-medium">Total</div>
              <div className="text-lg font-bold text-foreground mt-1">{totalAll.toLocaleString("fr-FR")} €</div>
              <div className="text-[10px] text-muted-foreground">{nbTotal} mensualité{nbTotal > 1 ? "s" : ""}</div>
            </div>
            <div className="rounded-lg border border-emerald-500/30 bg-emerald-500/5 p-3">
              <div className="text-[10px] uppercase tracking-wider text-emerald-400 font-medium flex items-center gap-1">
                <TrendingUp className="h-3 w-3" /> Encaissé
              </div>
              <div className="text-lg font-bold text-emerald-300 mt-1">{totalPaid.toLocaleString("fr-FR")} €</div>
              <div className="text-[10px] text-muted-foreground">{nbPaid}/{nbTotal} payés ({progressPct}%)</div>
            </div>
            <div className="rounded-lg border border-yellow-500/30 bg-yellow-500/5 p-3">
              <div className="text-[10px] uppercase tracking-wider text-yellow-400 font-medium">Restant</div>
              <div className="text-lg font-bold text-yellow-300 mt-1">{totalPending.toLocaleString("fr-FR")} €</div>
              <div className="text-[10px] text-muted-foreground">{pendingCount} en attente</div>
            </div>
            <div className="rounded-lg border border-border/50 bg-card/50 p-3">
              <div className="text-[10px] uppercase tracking-wider text-muted-foreground font-medium flex items-center gap-1">
                <CalendarClock className="h-3 w-3" /> Prochaine échéance
              </div>
              <div className="text-base font-semibold text-foreground mt-1">
                {nextPending ? formatDateOnly(nextPending.due_date, userTz) : "—"}
              </div>
              <div className="text-[10px] text-muted-foreground">
                {nextPending ? `${nextPending.amount.toLocaleString("fr-FR")} €` : "Tous payés / annulés"}
              </div>
            </div>
          </div>
        )}

        {/* ── Progress bar visuelle ────────────────────────────────────── */}
        {nbTotal > 0 && (
          <div className="space-y-1">
            <div className="flex items-center justify-between text-[10px] text-muted-foreground">
              <span>Progression</span>
              <span className="font-medium">{nbPaid} / {nbTotal} mensualités</span>
            </div>
            <div className="h-2 w-full rounded-full bg-secondary overflow-hidden">
              <div
                className="h-full bg-gradient-to-r from-emerald-500 to-emerald-400 transition-all"
                style={{ width: `${progressPct}%` }}
              />
            </div>
          </div>
        )}

        {/* ── Encart Subscription récurrente (Stripe natif ou Systeme.io) ── */}
        {(stripeSubscriptionId || isSystemeIoSale) && (
          <div className={`rounded-lg border p-3 space-y-2 ${
            canCancelStripe
              ? "border-blue-500/30 bg-blue-500/5"
              : "border-border/50 bg-secondary/30"
          }`}>
            <div className="flex items-start justify-between gap-3">
              <div className="flex items-start gap-2 min-w-0">
                <CreditCard className={`h-4 w-4 mt-0.5 shrink-0 ${canCancelStripe ? "text-blue-400" : "text-muted-foreground"}`} />
                <div className="min-w-0">
                  <div className="text-xs font-semibold text-foreground">
                    {canCancelStripe
                      ? (hasStripeSubInDb ? "Paiement automatique Stripe actif" : "Vente Systeme.io — paiement auto via Stripe")
                      : "Subscription clôturée"}
                  </div>
                  <div className="text-[11px] text-muted-foreground mt-0.5">
                    {canCancelStripe ? (
                      hasStripeSubInDb ? (
                        <>
                          {dueCount} mensualité{dueCount > 1 ? "s" : ""} encore due{dueCount > 1 ? "s" : ""} · <code className="text-[10px] font-mono">{stripeSubscriptionId}</code>
                        </>
                      ) : (
                        <>
                          {dueCount} mensualité{dueCount > 1 ? "s" : ""} encore due{dueCount > 1 ? "s" : ""} · order Systeme.io <code className="text-[10px] font-mono">#{systemeIoOrderId}</code> (sub Stripe sous-jacente)
                        </>
                      )
                    ) : (
                      hasStripeSubInDb
                        ? <>Tous les paiements sont passés ou annulés · <code className="text-[10px] font-mono">{stripeSubscriptionId}</code></>
                        : <>Tous les paiements sont passés ou annulés · order <code className="text-[10px] font-mono">#{systemeIoOrderId}</code></>
                    )}
                  </div>
                </div>
              </div>
              {isCeo && canCancelStripe && (
                <Button
                  variant="outline"
                  size="sm"
                  className="gap-1.5 text-xs h-8 border-destructive/40 text-destructive hover:bg-destructive/10 hover:text-destructive shrink-0"
                  onClick={() => setCancelOpen(true)}
                >
                  <Ban className="h-3.5 w-3.5" />
                  Stopper les prélèvements
                </Button>
              )}
            </div>
          </div>
        )}

        <Separator />

        <div className="space-y-3">
          <div className="flex items-center justify-between flex-wrap gap-2">
            <h4 className="text-sm font-semibold text-foreground">Échéancier</h4>
            {isCeo && (
              <div className="flex items-center gap-2 flex-wrap">
                {/* Bouton "Changer la carte" : visible dès qu'un abo Stripe a une
                    échéance impayée (pending ou late). Génère un lien /update-card
                    → le client saisit sa nouvelle carte → l'échéance est reprélevée. */}
                {canChangeCard && (
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={handleGenerateCardLink}
                    disabled={cardGenerating}
                    className="gap-1.5 border-blue-500/40 bg-blue-500/5 hover:bg-blue-500/10 text-blue-300"
                    title="Génère un lien pour que le client mette à jour sa carte. L'échéance en échec sera reprélevée immédiatement sur la nouvelle carte."
                  >
                    {cardGenerating ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <CreditCard className="h-3.5 w-3.5" />} Changer la carte
                  </Button>
                )}
                {/* Bouton "Lien client" : visible dès qu'un rebill_token existe ET
                    qu'il y a encore des mensualités à payer. Ouvre la modale de
                    partage (copy/email/whatsapp). */}
                {rebillToken && pendingCount > 0 && (
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={() => { setRebillCopied(false); setRebillDialogOpen(true); }}
                    className="gap-1.5 border-emerald-500/40 bg-emerald-500/5 hover:bg-emerald-500/10 text-emerald-300"
                    title="Récupère le lien à transmettre au client pour qu'il finalise le paiement du solde restant."
                  >
                    <Link2 className="h-3.5 w-3.5" /> Lien client
                  </Button>
                )}
                {canReschedule && (
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={() => setRescheduleOpen(true)}
                    className="gap-1.5"
                    title="Redéfinit le plan des mensualités non encore encaissées (pending + lost). Annule la subscription Stripe encore active si applicable."
                  >
                    <RotateCcw className="h-3.5 w-3.5" /> Modifier le plan
                  </Button>
                )}
                {canAdjustTotal && (
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={() => setAdjustTotalOpen(true)}
                    className="gap-1.5"
                    title="Modifie le total HT de la vente sans annuler la subscription Stripe. Les futures mensualités s'ajustent automatiquement, le client n'a rien à refaire."
                  >
                    <Calculator className="h-3.5 w-3.5" /> Ajuster le total
                  </Button>
                )}
                <Button variant="outline" size="sm" onClick={() => setAddingNew(true)} disabled={addingNew}>
                  <Plus className="h-4 w-4 mr-1" /> Ajouter
                </Button>
              </div>
            )}
          </div>

          {loading ? (
            <div className="flex items-center justify-center py-8">
              <RefreshCw className="h-5 w-5 animate-spin text-muted-foreground" />
            </div>
          ) : payments.length === 0 && !addingNew ? (
            <p className="text-sm text-muted-foreground py-4 text-center">Aucun paiement enregistré pour cette vente.</p>
          ) : (
            <>
            {/* Desktop : tableau complet (7 colonnes). */}
            <div className="hidden sm:block">
            <Table>
              <TableHeader>
                <TableRow className="border-border hover:bg-transparent">
                  <TableHead>N°</TableHead>
                  <TableHead>Montant</TableHead>
                  <TableHead>Échéance</TableHead>
                  <TableHead>Payé le</TableHead>
                  <TableHead>Méthode</TableHead>
                  <TableHead>Statut</TableHead>
                  {isCeo && <TableHead className="text-right">Actions</TableHead>}
                </TableRow>
              </TableHeader>
              <TableBody>
                {payments.map((p) => {
                  const isEditing = editingId === p.id;
                  const statusInfo = getPaymentStatusInfo(p.status, p.due_date, p.stripe_subscription_id);

                  if (isEditing && isCeo) {
                    return (
                      <TableRow key={p.id} className="border-border bg-secondary/30">
                        <TableCell className="font-medium text-foreground">
                          {p.payment_number}/{p.total_payments}
                        </TableCell>
                        <TableCell>
                          <Input
                            type="number"
                            className="w-24 h-8 text-sm"
                            value={editData.amount ?? ""}
                            onChange={(e) => setEditData({ ...editData, amount: parseFloat(e.target.value) || 0 })}
                          />
                        </TableCell>
                        <TableCell>
                          {dateVerrouillee ? (
                            <div className="flex flex-col gap-0.5" title="Stripe prélève à cette date. Pour la décaler, passe par « Modifier le plan » : il refait les prélèvements Stripe aux nouvelles dates.">
                              <span className="inline-flex items-center gap-1 text-xs text-foreground/80">
                                <Lock className="h-3 w-3" />
                                {editData.due_date ? format(new Date(editData.due_date), "dd/MM/yy") : "—"}
                              </span>
                              <button type="button" onClick={ouvrirModifierLePlan} className="block whitespace-nowrap text-left text-[11px] text-primary underline-offset-2 hover:underline">
                                Décaler → Modifier le plan
                              </button>
                            </div>
                          ) : (
                          <Popover>
                            <PopoverTrigger asChild>
                              <Button variant="outline" size="sm" className="h-8 text-xs">
                                <CalendarIcon className="h-3 w-3 mr-1" />
                                {editData.due_date ? format(new Date(editData.due_date), "dd/MM/yy") : "—"}
                              </Button>
                            </PopoverTrigger>
                            <PopoverContent className="w-auto p-0" align="start">
                              <Calendar
                                mode="single"
                                selected={editData.due_date ? new Date(editData.due_date) : undefined}
                                onSelect={(d) => d && setEditData({ ...editData, due_date: format(d, "yyyy-MM-dd") })}
                                locale={fr}
                                initialFocus
                                className="pointer-events-auto"
                              />
                            </PopoverContent>
                          </Popover>
                          )}
                        </TableCell>
                        <TableCell>
                          <Popover>
                            <PopoverTrigger asChild>
                              <Button variant="outline" size="sm" className="h-8 text-xs">
                                <CalendarIcon className="h-3 w-3 mr-1" />
                                {editData.paid_at ? format(new Date(editData.paid_at), "dd/MM/yy") : "—"}
                              </Button>
                            </PopoverTrigger>
                            <PopoverContent className="w-auto p-0" align="start">
                              <Calendar
                                mode="single"
                                selected={editData.paid_at ? new Date(editData.paid_at) : undefined}
                                onSelect={(d) => setEditData({ ...editData, paid_at: d ? format(d, "yyyy-MM-dd") : null })}
                                locale={fr}
                                initialFocus
                                className="pointer-events-auto"
                              />
                            </PopoverContent>
                          </Popover>
                        </TableCell>
                        <TableCell>
                          <Select value={editData.payment_method || "none"} onValueChange={(v) => setEditData({ ...editData, payment_method: v === "none" ? null : v })}>
                            <SelectTrigger className="h-8 w-28 text-xs"><SelectValue /></SelectTrigger>
                            <SelectContent>
                              <SelectItem value="none">—</SelectItem>
                              <SelectItem value="virement">Virement</SelectItem>
                              <SelectItem value="carte">Carte</SelectItem>
                              <SelectItem value="especes">Espèces</SelectItem>
                              <SelectItem value="cheque">Chèque</SelectItem>
                            </SelectContent>
                          </Select>
                        </TableCell>
                        <TableCell>
                          <Select value={editData.status || "pending"} onValueChange={(v) => setEditData({ ...editData, status: v })}>
                            <SelectTrigger className="h-8 w-28 text-xs"><SelectValue /></SelectTrigger>
                            <SelectContent>
                              <SelectItem value="pending">En attente</SelectItem>
                              <SelectItem value="paid">Payé</SelectItem>
                              <SelectItem value="late">En retard</SelectItem>
                              <SelectItem value="lost">Perdu</SelectItem>
                            </SelectContent>
                          </Select>
                        </TableCell>
                        <TableCell className="text-right">
                          <div className="flex items-center justify-end gap-1">
                            <Button variant="ghost" size="sm" onClick={saveEdit}>
                              <Save className="h-4 w-4" />
                            </Button>
                            <Button variant="ghost" size="sm" onClick={() => setEditingId(null)}>
                              <X className="h-4 w-4" />
                            </Button>
                          </div>
                        </TableCell>
                      </TableRow>
                    );
                  }

                  return (
                    <TableRow key={p.id} className="border-border">
                      <TableCell className="font-medium text-foreground">
                        {p.payment_number}/{p.total_payments}
                      </TableCell>
                      <TableCell className="font-semibold text-foreground">
                        {p.amount.toLocaleString("fr-FR")} €
                      </TableCell>
                      <TableCell className="text-sm text-muted-foreground">
                        {formatDateOnly(p.due_date, userTz)}
                      </TableCell>
                      <TableCell className="text-sm text-muted-foreground">
                        {p.paid_at ? formatDateOnly(p.paid_at, userTz) : "—"}
                      </TableCell>
                      <TableCell className="text-sm text-muted-foreground">
                        {p.payment_method ? (METHOD_LABELS[p.payment_method] || p.payment_method) : "—"}
                      </TableCell>
                      <TableCell>
                        <Badge variant="outline" className={`text-xs ${statusInfo.className}`}>
                          {statusInfo.label}
                        </Badge>
                      </TableCell>
                      {isCeo && (
                        <TableCell className="text-right">
                          <div className="flex items-center justify-end gap-1">
                            {p.status === "pending" && (
                              <Popover>
                                <PopoverTrigger asChild>
                                  <Button variant="ghost" size="sm" title="Marquer payé">
                                    <Check className="h-4 w-4" />
                                  </Button>
                                </PopoverTrigger>
                                <PopoverContent className="w-auto p-0" align="end">
                                  <Calendar
                                    mode="single"
                                    selected={new Date()}
                                    onSelect={(date) => { if (date) markAsPaid(p.id, date); }}
                                    locale={fr}
                                    initialFocus
                                    className="pointer-events-auto"
                                  />
                                </PopoverContent>
                              </Popover>
                            )}
                            {!estFigee(p.id) && (
                            <>
                            <Button variant="ghost" size="sm" title="Modifier" onClick={() => startEdit(p)}>
                              <Pencil className="h-4 w-4" />
                            </Button>
                            <AlertDialog>
                              <AlertDialogTrigger asChild>
                                <Button variant="ghost" size="sm" title="Supprimer">
                                  <Trash2 className="h-4 w-4 text-destructive" />
                                </Button>
                              </AlertDialogTrigger>
                              <AlertDialogContent>
                                <AlertDialogHeader>
                                  <AlertDialogTitle>Supprimer ce paiement ?</AlertDialogTitle>
                                  <AlertDialogDescription>
                                    Paiement {p.payment_number}/{p.total_payments} de {p.amount.toLocaleString("fr-FR")} €. Cette action est irréversible.
                                  </AlertDialogDescription>
                                </AlertDialogHeader>
                                <AlertDialogFooter>
                                  <AlertDialogCancel>Annuler</AlertDialogCancel>
                                  <AlertDialogAction onClick={() => deletePayment(p.id)} className="bg-destructive text-destructive-foreground hover:bg-destructive/90">
                                    Supprimer
                                  </AlertDialogAction>
                                </AlertDialogFooter>
                              </AlertDialogContent>
                            </AlertDialog>
                            </>
                            )}
                          </div>
                        </TableCell>
                      )}
                    </TableRow>
                  );
                })}

                {/* ADD NEW ROW */}
                {addingNew && isCeo && (
                  <TableRow className="border-border bg-secondary/30">
                    <TableCell className="font-medium text-muted-foreground">Nouveau</TableCell>
                    <TableCell>
                      <Input
                        type="number"
                        placeholder="0"
                        className="w-24 h-8 text-sm"
                        value={newPayment.amount}
                        onChange={(e) => setNewPayment({ ...newPayment, amount: e.target.value })}
                      />
                    </TableCell>
                    <TableCell>
                      <Popover>
                        <PopoverTrigger asChild>
                          <Button variant="outline" size="sm" className="h-8 text-xs">
                            <CalendarIcon className="h-3 w-3 mr-1" />
                            {format(newPayment.dueDate, "dd/MM/yy")}
                          </Button>
                        </PopoverTrigger>
                        <PopoverContent className="w-auto p-0" align="start">
                          <Calendar
                            mode="single"
                            selected={newPayment.dueDate}
                            onSelect={(d) => d && setNewPayment({ ...newPayment, dueDate: d })}
                            locale={fr}
                            initialFocus
                            className="pointer-events-auto"
                          />
                        </PopoverContent>
                      </Popover>
                    </TableCell>
                    <TableCell className="text-sm text-muted-foreground">—</TableCell>
                    <TableCell>
                      <Select value={newPayment.paymentMethod || "none"} onValueChange={(v) => setNewPayment({ ...newPayment, paymentMethod: v === "none" ? "" : v })}>
                        <SelectTrigger className="h-8 w-28 text-xs"><SelectValue /></SelectTrigger>
                        <SelectContent>
                          <SelectItem value="none">—</SelectItem>
                          <SelectItem value="virement">Virement</SelectItem>
                          <SelectItem value="carte">Carte</SelectItem>
                          <SelectItem value="especes">Espèces</SelectItem>
                          <SelectItem value="cheque">Chèque</SelectItem>
                        </SelectContent>
                      </Select>
                    </TableCell>
                    <TableCell>
                      <Select value={newPayment.status} onValueChange={(v) => setNewPayment({ ...newPayment, status: v })}>
                        <SelectTrigger className="h-8 w-28 text-xs"><SelectValue /></SelectTrigger>
                        <SelectContent>
                          <SelectItem value="pending">En attente</SelectItem>
                          <SelectItem value="paid">Payé</SelectItem>
                        </SelectContent>
                      </Select>
                    </TableCell>
                    <TableCell className="text-right">
                      <div className="flex items-center justify-end gap-1">
                        <Button variant="ghost" size="sm" onClick={addPayment}>
                          <Save className="h-4 w-4" />
                        </Button>
                        <Button variant="ghost" size="sm" onClick={() => setAddingNew(false)}>
                          <X className="h-4 w-4" />
                        </Button>
                      </div>
                    </TableCell>
                  </TableRow>
                )}
              </TableBody>
            </Table>
            </div>

            {/* Mobile : une carte par echeance. Un tableau de 7 colonnes est
                illisible sous 640 px ; la carte redonne au passage "Paye le" et
                "Methode", que le tableau ne pouvait pas afficher a cette largeur. */}
            <div className="space-y-2 sm:hidden">
              {payments.map((p) => {
                const statusInfo = getPaymentStatusInfo(p.status, p.due_date, p.stripe_subscription_id);

                if (editingId === p.id && isCeo) {
                  return (
                    <div key={p.id} className="space-y-3 rounded-lg border border-border bg-secondary/30 p-3">
                      <p className="text-xs font-medium text-muted-foreground">
                        Modifier l'échéance {p.payment_number}/{p.total_payments}
                      </p>

                      <div className="space-y-1.5">
                        <label className="text-xs text-muted-foreground">Montant</label>
                        <Input
                          type="number"
                          inputMode="decimal"
                          className="h-10 text-sm"
                          value={editData.amount ?? ""}
                          onChange={(e) => setEditData({ ...editData, amount: parseFloat(e.target.value) || 0 })}
                        />
                      </div>

                      <div className="grid grid-cols-2 gap-2">
                        <div className="space-y-1.5">
                          <label className="text-xs text-muted-foreground">Échéance</label>
                          {dateVerrouillee ? (
                            <div className="space-y-1" title="Stripe prélève à cette date. Pour la décaler, passe par « Modifier le plan » : il refait les prélèvements Stripe aux nouvelles dates.">
                              <span className="inline-flex items-center gap-1 h-10 rounded-md border border-border px-3 text-xs text-foreground/80">
                                <Lock className="h-3 w-3" />
                                {editData.due_date ? format(new Date(editData.due_date), "dd/MM/yy") : "—"}
                              </span>
                              <button type="button" onClick={ouvrirModifierLePlan} className="block whitespace-nowrap text-left text-[11px] text-primary underline-offset-2 hover:underline">
                                Décaler → Modifier le plan
                              </button>
                            </div>
                          ) : (
                          <Popover>
                            <PopoverTrigger asChild>
                              <Button variant="outline" size="sm" className="h-10 w-full justify-start text-xs">
                                <CalendarIcon className="mr-1 h-3 w-3" />
                                {editData.due_date ? format(new Date(editData.due_date), "dd/MM/yy") : "—"}
                              </Button>
                            </PopoverTrigger>
                            <PopoverContent className="w-auto p-0" align="start">
                              <Calendar
                                mode="single"
                                selected={editData.due_date ? new Date(editData.due_date) : undefined}
                                onSelect={(d) => d && setEditData({ ...editData, due_date: format(d, "yyyy-MM-dd") })}
                                locale={fr}
                                initialFocus
                                className="pointer-events-auto"
                              />
                            </PopoverContent>
                          </Popover>
                          )}
                        </div>

                        <div className="space-y-1.5">
                          <label className="text-xs text-muted-foreground">Payé le</label>
                          <Popover>
                            <PopoverTrigger asChild>
                              <Button variant="outline" size="sm" className="h-10 w-full justify-start text-xs">
                                <CalendarIcon className="mr-1 h-3 w-3" />
                                {editData.paid_at ? format(new Date(editData.paid_at), "dd/MM/yy") : "—"}
                              </Button>
                            </PopoverTrigger>
                            <PopoverContent className="w-auto p-0" align="start">
                              <Calendar
                                mode="single"
                                selected={editData.paid_at ? new Date(editData.paid_at) : undefined}
                                onSelect={(d) => setEditData({ ...editData, paid_at: d ? format(d, "yyyy-MM-dd") : null })}
                                locale={fr}
                                initialFocus
                                className="pointer-events-auto"
                              />
                            </PopoverContent>
                          </Popover>
                        </div>
                      </div>

                      <div className="grid grid-cols-2 gap-2">
                        <div className="space-y-1.5">
                          <label className="text-xs text-muted-foreground">Méthode</label>
                          <Select value={editData.payment_method || "none"} onValueChange={(v) => setEditData({ ...editData, payment_method: v === "none" ? null : v })}>
                            <SelectTrigger className="h-10 text-xs"><SelectValue /></SelectTrigger>
                            <SelectContent>
                              <SelectItem value="none">—</SelectItem>
                              <SelectItem value="virement">Virement</SelectItem>
                              <SelectItem value="carte">Carte</SelectItem>
                              <SelectItem value="especes">Espèces</SelectItem>
                              <SelectItem value="cheque">Chèque</SelectItem>
                            </SelectContent>
                          </Select>
                        </div>

                        <div className="space-y-1.5">
                          <label className="text-xs text-muted-foreground">Statut</label>
                          <Select value={editData.status || "pending"} onValueChange={(v) => setEditData({ ...editData, status: v })}>
                            <SelectTrigger className="h-10 text-xs"><SelectValue /></SelectTrigger>
                            <SelectContent>
                              <SelectItem value="pending">En attente</SelectItem>
                              <SelectItem value="paid">Payé</SelectItem>
                              <SelectItem value="late">En retard</SelectItem>
                              <SelectItem value="lost">Perdu</SelectItem>
                            </SelectContent>
                          </Select>
                        </div>
                      </div>

                      <div className="flex gap-2">
                        <Button size="sm" className="h-10 flex-1 gap-1.5 text-xs" onClick={saveEdit}>
                          <Save className="h-3.5 w-3.5" /> Enregistrer
                        </Button>
                        <Button variant="outline" size="sm" className="h-10 flex-1 gap-1.5 text-xs" onClick={() => setEditingId(null)}>
                          <X className="h-3.5 w-3.5" /> Annuler
                        </Button>
                      </div>
                    </div>
                  );
                }

                return (
                  <div key={p.id} className="rounded-lg border border-border bg-card/50 p-3">
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <div className="flex items-baseline gap-2">
                          <span className="text-xs font-medium text-muted-foreground">{p.payment_number}/{p.total_payments}</span>
                          <span className="text-base font-bold text-foreground">{p.amount.toLocaleString("fr-FR")} €</span>
                        </div>
                        <p className="mt-0.5 text-xs text-muted-foreground">
                          Échéance {formatDateOnly(p.due_date, userTz)}
                        </p>
                      </div>
                      <Badge variant="outline" className={`shrink-0 text-xs ${statusInfo.className}`}>
                        {statusInfo.label}
                      </Badge>
                    </div>

                    {(p.paid_at || p.payment_method) && (
                      <div className="mt-2 flex flex-wrap gap-x-4 gap-y-0.5 text-xs text-muted-foreground">
                        {p.paid_at && (
                          <span>Payé le <span className="text-foreground">{formatDateOnly(p.paid_at, userTz)}</span></span>
                        )}
                        {p.payment_method && (
                          <span>Méthode <span className="text-foreground">{METHOD_LABELS[p.payment_method] || p.payment_method}</span></span>
                        )}
                      </div>
                    )}

                    {isCeo && (
                      <div className="mt-3 flex items-center gap-2 border-t border-border/50 pt-2.5">
                        {p.status === "pending" && (
                          <Popover>
                            <PopoverTrigger asChild>
                              <Button variant="outline" size="sm" className="h-9 flex-1 gap-1.5 text-xs">
                                <Check className="h-3.5 w-3.5" /> Marquer payé
                              </Button>
                            </PopoverTrigger>
                            <PopoverContent className="w-auto p-0" align="start">
                              <Calendar
                                mode="single"
                                selected={new Date()}
                                onSelect={(date) => { if (date) markAsPaid(p.id, date); }}
                                locale={fr}
                                initialFocus
                                className="pointer-events-auto"
                              />
                            </PopoverContent>
                          </Popover>
                        )}
                        {!estFigee(p.id) && (
                        <>
                        <Button variant="outline" size="sm" className="h-9 flex-1 gap-1.5 text-xs" onClick={() => startEdit(p)}>
                          <Pencil className="h-3.5 w-3.5" /> Modifier
                        </Button>
                        <AlertDialog>
                          <AlertDialogTrigger asChild>
                            <Button variant="outline" size="sm" className="h-9 w-9 shrink-0 border-destructive/30 p-0 text-destructive" title="Supprimer">
                              <Trash2 className="h-3.5 w-3.5" />
                            </Button>
                          </AlertDialogTrigger>
                          <AlertDialogContent>
                            <AlertDialogHeader>
                              <AlertDialogTitle>Supprimer ce paiement ?</AlertDialogTitle>
                              <AlertDialogDescription>
                                Paiement {p.payment_number}/{p.total_payments} de {p.amount.toLocaleString("fr-FR")} €. Cette action est irréversible.
                              </AlertDialogDescription>
                            </AlertDialogHeader>
                            <AlertDialogFooter>
                              <AlertDialogCancel>Annuler</AlertDialogCancel>
                              <AlertDialogAction onClick={() => deletePayment(p.id)} className="bg-destructive text-destructive-foreground hover:bg-destructive/90">
                                Supprimer
                              </AlertDialogAction>
                            </AlertDialogFooter>
                          </AlertDialogContent>
                        </AlertDialog>
                        </>
                        )}
                      </div>
                    )}
                  </div>
                );
              })}

              {addingNew && isCeo && (
                <div className="space-y-3 rounded-lg border border-border bg-secondary/30 p-3">
                  <p className="text-xs font-medium text-muted-foreground">Nouvelle échéance</p>

                  <div className="space-y-1.5">
                    <label className="text-xs text-muted-foreground">Montant</label>
                    <Input
                      type="number"
                      inputMode="decimal"
                      placeholder="0"
                      className="h-10 text-sm"
                      value={newPayment.amount}
                      onChange={(e) => setNewPayment({ ...newPayment, amount: e.target.value })}
                    />
                  </div>

                  <div className="grid grid-cols-2 gap-2">
                    <div className="space-y-1.5">
                      <label className="text-xs text-muted-foreground">Échéance</label>
                      <Popover>
                        <PopoverTrigger asChild>
                          <Button variant="outline" size="sm" className="h-10 w-full justify-start text-xs">
                            <CalendarIcon className="mr-1 h-3 w-3" />
                            {format(newPayment.dueDate, "dd/MM/yy")}
                          </Button>
                        </PopoverTrigger>
                        <PopoverContent className="w-auto p-0" align="start">
                          <Calendar
                            mode="single"
                            selected={newPayment.dueDate}
                            onSelect={(d) => d && setNewPayment({ ...newPayment, dueDate: d })}
                            locale={fr}
                            initialFocus
                            className="pointer-events-auto"
                          />
                        </PopoverContent>
                      </Popover>
                    </div>

                    <div className="space-y-1.5">
                      <label className="text-xs text-muted-foreground">Méthode</label>
                      <Select value={newPayment.paymentMethod || "none"} onValueChange={(v) => setNewPayment({ ...newPayment, paymentMethod: v === "none" ? "" : v })}>
                        <SelectTrigger className="h-10 text-xs"><SelectValue /></SelectTrigger>
                        <SelectContent>
                          <SelectItem value="none">—</SelectItem>
                          <SelectItem value="virement">Virement</SelectItem>
                          <SelectItem value="carte">Carte</SelectItem>
                          <SelectItem value="especes">Espèces</SelectItem>
                          <SelectItem value="cheque">Chèque</SelectItem>
                        </SelectContent>
                      </Select>
                    </div>
                  </div>

                  <div className="space-y-1.5">
                    <label className="text-xs text-muted-foreground">Statut</label>
                    <Select value={newPayment.status} onValueChange={(v) => setNewPayment({ ...newPayment, status: v })}>
                      <SelectTrigger className="h-10 text-xs"><SelectValue /></SelectTrigger>
                      <SelectContent>
                        <SelectItem value="pending">En attente</SelectItem>
                        <SelectItem value="paid">Payé</SelectItem>
                      </SelectContent>
                    </Select>
                  </div>

                  <div className="flex gap-2">
                    <Button size="sm" className="h-10 flex-1 gap-1.5 text-xs" onClick={addPayment}>
                      <Save className="h-3.5 w-3.5" /> Ajouter
                    </Button>
                    <Button variant="outline" size="sm" className="h-10 flex-1 gap-1.5 text-xs" onClick={() => setAddingNew(false)}>
                      <X className="h-3.5 w-3.5" /> Annuler
                    </Button>
                  </div>
                </div>
              )}
            </div>
            </>
          )}
        </div>

        {/* Factures de la vente : FAC (payées), REC (recouvrement) — CEO uniquement */}
        {isCeo && saleId && payments.length > 0 && (
          <>
            <Separator />
            <FacturesVenteSection saleId={saleId} contactName={contactName || "—"} echeances={payments} />
          </>
        )}

        {/* Danger zone — Supprimer la vente (CEO uniquement) */}
        {isCeo && saleId && (
          <>
            <Separator />
            <div className="flex flex-col items-start justify-between gap-3 pt-2 sm:flex-row sm:items-center sm:gap-4">
              <div className="text-xs text-muted-foreground">
                Suppression complète de la vente, des paiements et des commissions associés.
              </div>
              <Button
                variant="outline"
                size="sm"
                className="gap-2 text-destructive border-destructive/30 hover:bg-destructive/10 hover:text-destructive"
                onClick={() => setDeleteConfirmOpen(true)}
              >
                <Trash2 className="h-3.5 w-3.5" />
                Supprimer la vente
              </Button>
            </div>
          </>
        )}
        </div>
      </DialogContent>

      {/* Wizard Modifier le plan */}
      {saleId && (
        <ReschedulePaymentsModal
          open={rescheduleOpen}
          onOpenChange={setRescheduleOpen}
          saleId={saleId}
          saleProduct={saleProduct}
          contactName={contactName || "—"}
          systemeIoOrderId={systemeIoOrderId}
          pendingPayments={unsettledPayments.map((p) => ({
            id: p.id,
            payment_number: p.payment_number,
            amount: p.amount,
            due_date: p.due_date,
            status: p.status,
            stripe_subscription_id: p.stripe_subscription_id,
          }))}
          paidCount={nbPaid}
          paidTotal={totalPaid}
          onSuccess={() => {
            fetchPayments();
            onUpdated();
          }}
        />
      )}

      {/* Ajuster le montant total — modifie le total HT sans annuler la
          subscription Stripe. Les futures mensualités s'ajustent
          automatiquement, le client n'a rien à refaire. */}
      {saleId && (
        <AdjustTotalAmountModal
          open={adjustTotalOpen}
          onOpenChange={setAdjustTotalOpen}
          saleId={saleId}
          saleProduct={saleProduct}
          currentTotalHt={saleAmountHt}
          payments={payments.map((p) => ({
            id: p.id,
            payment_number: p.payment_number,
            amount: p.amount,
            status: p.status,
          }))}
          onSuccess={() => {
            fetchPayments();
            onUpdated();
          }}
        />
      )}

      {/* Lien client (rebill) — ouvert depuis le bouton "Lien client" de l'échéancier.
          Affiche le même panneau que celui montré juste après un replan, en
          permanence dès qu'un rebill_token existe sur la vente. */}
      <Dialog open={rebillDialogOpen} onOpenChange={setRebillDialogOpen}>
        <DialogContent className="sm:max-w-xl">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <Link2 className="h-5 w-5 text-emerald-400" />
              Lien de paiement client
            </DialogTitle>
            <DialogDescription>
              Transmets ce lien à <strong>{contactName || "ce client"}</strong> pour qu'il finalise le paiement du solde restant.
            </DialogDescription>
          </DialogHeader>

          {rebillUrl && (
            <>
              {/* Récap rapide */}
              <div className="rounded-md border border-emerald-500/30 bg-emerald-500/5 p-3 space-y-1.5">
                <div className="flex items-center justify-between text-xs">
                  <span className="text-muted-foreground">Solde à régler</span>
                  <span className="font-bold text-emerald-300 tabular-nums">
                    {totalPending.toLocaleString("fr-FR", { minimumFractionDigits: 2, maximumFractionDigits: 2 })} €
                  </span>
                </div>
                <div className="flex items-center justify-between text-xs">
                  <span className="text-muted-foreground">Mensualités à payer</span>
                  <span className="font-medium text-foreground">
                    {pendingCount === 1 ? "1 paiement" : `${pendingCount} mensualités`}
                  </span>
                </div>
              </div>

              {/* Date de démarrage des prélèvements (Stripe trial_end).
                  ≤ today → URL "nue" = débit immédiat à l'autorisation.
                  ≥ today+1 → ?start=YYYY-MM-DD = autorisation aujourd'hui,
                  1er débit à cette date.
                  ⚠ Désactivé en 1x (le backend rejette : un PaymentIntent ne
                  peut pas être différé). */}
              {pendingCount >= 2 && (
                <div className="rounded-md border border-amber-500/20 bg-amber-500/5 p-3 space-y-2">
                  <Label className="text-xs flex items-center gap-1.5">
                    <CalendarClock className="h-3.5 w-3.5 text-amber-300" />
                    Démarrer les prélèvements le
                  </Label>
                  <Popover open={rebillStartPickerOpen} onOpenChange={setRebillStartPickerOpen}>
                    <PopoverTrigger asChild>
                      <Button
                        variant="outline"
                        size="sm"
                        className="w-full justify-start text-left font-normal h-9"
                      >
                        <CalendarIcon className="h-3.5 w-3.5 mr-2" />
                        {rebillStartDate
                          ? format(rebillStartDate, "EEEE d MMMM yyyy", { locale: fr })
                          : "Aujourd'hui (débit immédiat)"}
                      </Button>
                    </PopoverTrigger>
                    <PopoverContent className="w-auto p-0" align="start">
                      <Calendar
                        mode="single"
                        selected={rebillStartDate}
                        onSelect={(d) => {
                          if (d) setRebillStartDate(d);
                          setRebillStartPickerOpen(false);
                        }}
                        disabled={(d) => {
                          const today = new Date();
                          today.setHours(0, 0, 0, 0);
                          return d < today;
                        }}
                        initialFocus
                        locale={fr}
                      />
                    </PopoverContent>
                  </Popover>
                  <p className="text-[10px] text-muted-foreground leading-relaxed">
                    {isDeferredRebill ? (
                      <>
                        ✅ Le client autorisera sa carte aujourd'hui. <strong>Aucun prélèvement immédiat.</strong>{" "}
                        Le 1er débit ({(payments.find((p) => p.status === "pending")?.amount ?? 0).toLocaleString("fr-FR", { minimumFractionDigits: 2, maximumFractionDigits: 2 })} €) aura lieu le{" "}
                        <strong className="text-amber-300">{format(rebillStartDate as Date, "d MMMM yyyy", { locale: fr })}</strong>,
                        puis chaque mois à cette date.
                      </>
                    ) : (
                      <>Mode <strong>immédiat</strong> : le client est débité à l'autorisation de la carte.</>
                    )}
                  </p>
                </div>
              )}

              {/* Lien à copier */}
              <div className="space-y-2">
                <Label className="text-xs flex items-center gap-1.5">
                  <Link2 className="h-3.5 w-3.5 text-primary" />
                  URL sécurisée
                </Label>
                <div className="flex items-center gap-2">
                  <Input
                    readOnly
                    value={rebillUrl}
                    onClick={(e) => (e.currentTarget as HTMLInputElement).select()}
                    className="text-xs font-mono h-9"
                  />
                  <Button
                    size="sm"
                    variant={rebillCopied ? "default" : "outline"}
                    onClick={() => {
                      navigator.clipboard.writeText(rebillUrl).then(
                        () => {
                          setRebillCopied(true);
                          toast({ title: "Lien copié", description: "Tu peux le coller dans WhatsApp, email, SMS…" });
                          setTimeout(() => setRebillCopied(false), 2500);
                        },
                        () => toast({ title: "Copie impossible", description: "Sélectionne le lien manuellement.", variant: "destructive" })
                      );
                    }}
                    className="gap-1.5 shrink-0"
                  >
                    {rebillCopied ? <CheckCircle2 className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
                    {rebillCopied ? "Copié" : "Copier"}
                  </Button>
                </div>
                <p className="text-[10px] text-muted-foreground">
                  Token <code className="font-mono">{rebillToken}</code> — toujours valable, reflète le solde courant.
                </p>
              </div>

              {/* Actions de partage */}
              <div className="grid grid-cols-3 gap-2">
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => {
                    const startStr = isDeferredRebill && rebillStartDate
                      ? format(rebillStartDate, "d MMMM yyyy", { locale: fr })
                      : null;
                    const subject = encodeURIComponent(`Lien de paiement ${saleProduct} — Solde restant`);
                    const body = encodeURIComponent(
                      `Bonjour ${contactName || ""},\n\n` +
                        `Voici le lien sécurisé pour configurer le paiement du solde de votre plan ${saleProduct} :\n\n` +
                        `${rebillUrl}\n\n` +
                        (startStr
                          ? `✅ Aucun prélèvement aujourd'hui — le 1er prélèvement aura lieu le ${startStr}, puis chaque mois à cette date jusqu'à solder le plan.\n\n`
                          : "") +
                        `Solde total : ${totalPending.toLocaleString("fr-FR", { minimumFractionDigits: 2, maximumFractionDigits: 2 })} €` +
                        (pendingCount > 1 ? ` (${pendingCount} mensualités)` : "") +
                        `.\n\nLe paiement est sécurisé par Stripe (3D Secure).\n\nBien à vous,\nL'équipe AL BARAKA`,
                    );
                    window.open(`mailto:?subject=${subject}&body=${body}`, "_blank");
                  }}
                  className="gap-1.5 h-9 text-xs"
                >
                  <Mail className="h-3.5 w-3.5" />
                  Email
                </Button>
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => {
                    const firstName = (contactName || "").split(" ")[0];
                    const startStr = isDeferredRebill && rebillStartDate
                      ? format(rebillStartDate, "d MMMM yyyy", { locale: fr })
                      : null;
                    const text = encodeURIComponent(
                      `Bonjour ${firstName} 👋\n\n` +
                        `Voici votre lien de paiement sécurisé pour le solde de votre plan ${saleProduct} :\n\n` +
                        `${rebillUrl}\n\n` +
                        (startStr
                          ? `✅ Aucun prélèvement aujourd'hui — 1er prélèvement le ${startStr}, puis chaque mois à cette date.\n\n`
                          : "") +
                        `Total : ${totalPending.toLocaleString("fr-FR", { minimumFractionDigits: 2, maximumFractionDigits: 2 })} €` +
                        (pendingCount > 1 ? ` en ${pendingCount} mensualités` : ` en 1 fois`) +
                        `.`,
                    );
                    window.open(`https://wa.me/?text=${text}`, "_blank");
                  }}
                  className="gap-1.5 h-9 text-xs"
                >
                  <MessageCircle className="h-3.5 w-3.5" />
                  WhatsApp
                </Button>
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => window.open(rebillUrl, "_blank")}
                  className="gap-1.5 h-9 text-xs"
                >
                  <ExternalLink className="h-3.5 w-3.5" />
                  Tester
                </Button>
              </div>
            </>
          )}

          <DialogFooter>
            <Button onClick={() => setRebillDialogOpen(false)}>
              Fermer
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Lien "Changer la carte" */}
      <Dialog open={cardLinkOpen} onOpenChange={setCardLinkOpen}>
        <DialogContent className="sm:max-w-xl">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <CreditCard className="h-5 w-5 text-blue-400" />
              Lien de changement de carte
            </DialogTitle>
            <DialogDescription>
              Transmets ce lien à <strong>{contactName || "ce client"}</strong>. Il saisit sa nouvelle carte,
              l'abonnement reste le même, et l'échéance en attente est reprélevée immédiatement.
            </DialogDescription>
          </DialogHeader>
          {cardLinkUrl && (
            <>
              <div className="space-y-2">
                <Label className="text-xs flex items-center gap-1.5">
                  <Link2 className="h-3.5 w-3.5 text-primary" /> URL sécurisée
                </Label>
                <div className="flex items-center gap-2">
                  <Input
                    readOnly
                    value={cardLinkUrl}
                    onClick={(e) => (e.currentTarget as HTMLInputElement).select()}
                    className="text-xs font-mono h-9"
                  />
                  <Button
                    size="sm"
                    variant={cardCopied ? "default" : "outline"}
                    onClick={() => {
                      navigator.clipboard.writeText(cardLinkUrl).then(
                        () => { setCardCopied(true); toast({ title: "Lien copié", description: "Colle-le dans WhatsApp, email, SMS…" }); setTimeout(() => setCardCopied(false), 2500); },
                        () => toast({ title: "Copie impossible", description: "Sélectionne le lien manuellement.", variant: "destructive" }),
                      );
                    }}
                    className="gap-1.5 shrink-0"
                  >
                    {cardCopied ? <CheckCircle2 className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
                    {cardCopied ? "Copié" : "Copier"}
                  </Button>
                </div>
                <p className="text-[10px] text-muted-foreground">
                  Lien à usage unique, valable 14 jours. Paiement sécurisé Stripe (3D Secure).
                </p>
              </div>

              <div className="grid grid-cols-2 gap-2">
                <Button
                  variant="outline"
                  size="sm"
                  className="gap-1.5 h-9 text-xs"
                  onClick={() => {
                    const firstName = (contactName || "").split(" ")[0];
                    const text = encodeURIComponent(
                      `Bonjour ${firstName} 👋\n\n` +
                        `Pour mettre à jour ta carte et régler ton échéance, clique ici :\n\n` +
                        `${cardLinkUrl}\n\n` +
                        `C'est 100% sécurisé (Stripe / 3D Secure). Ton abonnement reste le même.`,
                    );
                    window.open(`https://wa.me/?text=${text}`, "_blank");
                  }}
                >
                  <MessageCircle className="h-3.5 w-3.5" /> WhatsApp
                </Button>
                <Button
                  variant="outline"
                  size="sm"
                  className="gap-1.5 h-9 text-xs"
                  onClick={() => window.open(cardLinkUrl, "_blank")}
                >
                  <ExternalLink className="h-3.5 w-3.5" /> Tester
                </Button>
              </div>
            </>
          )}
          <DialogFooter>
            <Button onClick={() => setCardLinkOpen(false)}>Fermer</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Confirmation d'annulation Stripe */}
      <AlertDialog open={cancelOpen} onOpenChange={setCancelOpen}>
        <AlertDialogContent className="sm:max-w-md">
          <AlertDialogHeader>
            <AlertDialogTitle className="flex items-center gap-2">
              <Ban className="h-5 w-5 text-destructive" />
              Stopper les prélèvements Stripe ?
            </AlertDialogTitle>
            <AlertDialogDescription asChild>
              <div className="space-y-3 text-sm">
                <p>
                  <strong>{saleProduct}</strong> — {contactName || "—"}
                </p>

                <div className="rounded-md border border-amber-500/30 bg-amber-500/5 p-3 space-y-1.5">
                  <p className="text-xs font-medium text-amber-300 uppercase tracking-wider">
                    Impact côté Stripe
                  </p>
                  <p className="text-xs text-foreground/90">
                    {hasStripeSubInDb ? (
                      <>La subscription <code className="text-[10px] font-mono">{stripeSubscriptionId}</code> sera annulée immédiatement, et ses factures en cours annulées.</>
                    ) : (
                      <>La subscription Stripe liée à <strong>{contactName || "ce client"}</strong> (vente Systeme.io order <code className="text-[10px] font-mono">#{systemeIoOrderId}</code>) sera retrouvée par lookup email puis annulée immédiatement.</>
                    )}
                    <br />
                    <strong>{dueCount} mensualité{dueCount > 1 ? "s" : ""}</strong> encore due{dueCount > 1 ? "s" : ""} ({totalDue.toLocaleString("fr-FR")} €) ne ser{dueCount > 1 ? "ont" : "a"} pas prélevée{dueCount > 1 ? "s" : ""}.
                  </p>
                </div>

                <div className="rounded-md border border-border/50 bg-secondary/30 p-3 space-y-1.5">
                  <p className="text-xs font-medium text-muted-foreground uppercase tracking-wider">
                    Impact côté plateforme
                  </p>
                  <ul className="text-xs space-y-0.5 list-disc pl-5 text-foreground/80">
                    <li><strong>{dueCount}</strong> mensualité(s) en attente ou en retard → marquée(s) <strong className="text-destructive">Perdu</strong></li>
                    <li>Vente passée en statut <strong className="text-destructive">Perdu</strong></li>
                    <li>Les <strong>{nbPaid}</strong> paiement(s) déjà encaissé(s) ({totalPaid.toLocaleString("fr-FR")} €) restent acquis</li>
                  </ul>
                </div>

                <p className="text-xs text-muted-foreground italic">
                  Cette action est définitive. Tu peux toujours réactiver une vente à la main si besoin (en repassant un paiement à pending).
                </p>
              </div>
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={cancelling}>Annuler</AlertDialogCancel>
            <Button
              variant="destructive"
              onClick={handleCancelStripe}
              disabled={cancelling}
            >
              {cancelling && <Loader2 className="h-3.5 w-3.5 mr-2 animate-spin" />}
              <Ban className="h-3.5 w-3.5 mr-2" />
              Confirmer l'annulation
            </Button>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      {/* Confirmation de suppression complète */}
      <AlertDialog open={deleteConfirmOpen} onOpenChange={setDeleteConfirmOpen}>
        <AlertDialogContent className="sm:max-w-md">
          <AlertDialogHeader>
            <AlertDialogTitle className="flex items-center gap-2">
              <AlertTriangle className="h-5 w-5 text-destructive" />
              Supprimer cette vente ?
            </AlertDialogTitle>
            <AlertDialogDescription asChild>
              <div className="space-y-3 text-sm">
                <p>
                  <strong>{saleProduct}</strong> — {contactName || "—"} —{" "}
                  <strong>{saleAmountHt.toLocaleString("fr-FR")} €</strong>
                </p>

                <div className="rounded-md border border-border/50 bg-secondary/30 p-3 space-y-1">
                  <p className="text-xs font-medium text-muted-foreground uppercase tracking-wider mb-1">
                    Seront supprimés en cascade :
                  </p>
                  <ul className="text-xs space-y-0.5 list-disc pl-5">
                    <li>
                      <strong>{impact?.payments ?? "…"}</strong> paiement(s) / mensualité(s)
                    </li>
                    <li>
                      <strong>{impact?.commissions ?? "…"}</strong> commission(s) liée(s)
                    </li>
                  </ul>
                </div>

                {(impact?.invoice_lines ?? 0) > 0 && (
                  <div className="rounded-md border border-destructive/30 bg-destructive/5 p-3 text-xs text-destructive">
                    <strong>⛔ Suppression bloquée</strong>
                    <p className="mt-1 text-foreground/80">
                      Cette vente apparaît dans <strong>{impact!.invoice_lines}</strong> ligne(s) de facture déjà émise(s).
                      Détache d'abord ces lignes ou supprime les factures concernées.
                    </p>
                  </div>
                )}

                {(impact?.child_sales ?? 0) > 0 && (
                  <div className="rounded-md border border-destructive/30 bg-destructive/5 p-3 text-xs text-destructive">
                    <strong>⛔ Suppression bloquée</strong>
                    <p className="mt-1 text-foreground/80">
                      Cette vente est la vente parente de <strong>{impact!.child_sales}</strong> vente(s) liée(s)
                      (acompte ou solde). Supprime d'abord les ventes filles.
                    </p>
                  </div>
                )}

                <p className="text-xs text-muted-foreground italic">
                  Cette action est irréversible. Un audit log est enregistré (snapshot complet de la vente).
                </p>
              </div>
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Annuler</AlertDialogCancel>
            <Button
              variant="destructive"
              onClick={handleDeleteSale}
              disabled={!canDelete || deleteSale.isPending}
            >
              {deleteSale.isPending && <Loader2 className="h-3.5 w-3.5 mr-2 animate-spin" />}
              <Trash2 className="h-3.5 w-3.5 mr-2" />
              Supprimer définitivement
            </Button>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </Dialog>
  );
}
