import { useState, useEffect, useCallback } from "react";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/hooks/useAuth";
import { useToast } from "@/hooks/use-toast";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  Table, TableBody, TableCell, TableHead, TableHeader, TableRow,
} from "@/components/ui/table";
import {
  Select, SelectContent, SelectItem, SelectTrigger, SelectValue,
} from "@/components/ui/select";
import {
  Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription,
} from "@/components/ui/dialog";
import { Label } from "@/components/ui/label";
import {
  Popover, PopoverContent, PopoverTrigger,
} from "@/components/ui/popover";
import { Calendar } from "@/components/ui/calendar";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { cn } from "@/lib/utils";
import {
  RefreshCw, Search, Filter, Pencil, CalendarIcon, BadgeEuro,
  CheckCircle2, Clock, AlertCircle, XCircle, FileText, TrendingUp,
} from "lucide-react";
import { ROLE_CONFIG } from "@/lib/roleConfig";
import { format } from "date-fns";
import { fr } from "date-fns/locale";
import { formatDateOnly } from "@/lib/formatDate";
import CommissionProjection from "@/components/commissions/CommissionProjection";

interface CommissionRow {
  id: string;
  role: string;
  percentage: number;
  amount: number | null;
  status: string | null;
  paid_at: string | null;
  created_at: string | null;
  beneficiary_user_id: string | null;
  beneficiary_external: string | null;
  beneficiary_name: string;
  sale_product: string;
  sale_amount_ht: number;
  sale_sold_at: string | null;
  contact_name: string;
  payment_number: number | null;
  total_payments: number | null;
  payment_status: string | null;
  payment_amount: number | null;
  payment_due_date: string | null;
  payment_paid_at: string | null;
}

const STATUS_CONFIG: Record<string, { label: string; color: string; icon: typeof Clock }> = {
  pending: { label: "En attente", color: "bg-muted text-muted-foreground border-border", icon: Clock },
  due: { label: "À payer", color: "bg-amber-500/15 text-amber-600 dark:text-amber-400 border-amber-500/30", icon: AlertCircle },
  invoiced: { label: "Facturée", color: "bg-blue-500/15 text-blue-600 dark:text-blue-400 border-blue-500/30", icon: FileText },
  paid: { label: "Payée", color: "bg-emerald-500/15 text-emerald-600 dark:text-emerald-400 border-emerald-500/30", icon: CheckCircle2 },
  cancelled: { label: "Annulée", color: "bg-destructive/15 text-destructive border-destructive/30", icon: XCircle },
};

// ROLE_CONFIG imported from @/lib/roleConfig

export default function AdminCommissions() {
  const { profile } = useAuth();
  const { toast } = useToast();
  const isCeo = profile?.role === "ceo";

  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [commissions, setCommissions] = useState<CommissionRow[]>([]);
  const [search, setSearch] = useState("");
  const [filterStatus, setFilterStatus] = useState<string>("all");
  const [filterRole, setFilterRole] = useState<string>("all");
  const [filterPeriod, setFilterPeriod] = useState<string>("all");

  // Edit modal
  const [editingCommission, setEditingCommission] = useState<CommissionRow | null>(null);
  const [editStatus, setEditStatus] = useState("");
  const [editAmount, setEditAmount] = useState("");
  const [editPaidAt, setEditPaidAt] = useState<Date | undefined>(undefined);
  const [saving, setSaving] = useState(false);

  const userTz = profile?.timezone || "Europe/Paris";

  const fetchData = useCallback(async () => {
    if (!profile) return;

    const selectStr = `
      id, role, percentage, amount, status, paid_at, created_at,
      beneficiary_user_id, beneficiary_external,
      profiles!commissions_beneficiary_user_id_fkey(full_name),
      sales!commissions_sale_id_fkey(
        product, amount_ht, sold_at,
        contacts!sales_contact_id_fkey(full_name)
      ),
      payments!commissions_payment_id_fkey(
        payment_number, total_payments, status, amount, due_date, paid_at
      )
    `;

    const batchSize = 1000;
    let allData: any[] = [];
    let offset = 0;
    let hasMore = true;

    while (hasMore) {
      const { data, error } = await supabase
        .from("commissions")
        .select(selectStr)
        .not("payment_id", "is", null)
        .order("created_at", { ascending: false })
        .range(offset, offset + batchSize - 1);

      if (error) {
        console.error("Error fetching commissions:", error);
        toast({ title: "Erreur de chargement", variant: "destructive" });
        setLoading(false);
        return;
      }

      if (data && data.length > 0) {
        allData.push(...data);
        offset += batchSize;
        hasMore = data.length === batchSize;
      } else {
        hasMore = false;
      }
    }

    setCommissions(
      allData.map((c: any) => ({
        id: c.id,
        role: c.role,
        percentage: c.percentage,
        amount: c.amount,
        status: c.status,
        paid_at: c.paid_at,
        created_at: c.created_at,
        beneficiary_user_id: c.beneficiary_user_id,
        beneficiary_external: c.beneficiary_external,
        beneficiary_name: c.profiles?.full_name || c.beneficiary_external || "—",
        sale_product: c.sales?.product || "—",
        sale_amount_ht: c.sales?.amount_ht || 0,
        sale_sold_at: c.sales?.sold_at,
        contact_name: c.sales?.contacts?.full_name || "—",
        payment_number: c.payments?.payment_number,
        total_payments: c.payments?.total_payments,
        payment_status: c.payments?.status,
        payment_amount: c.payments?.amount,
        payment_due_date: c.payments?.due_date,
        payment_paid_at: c.payments?.paid_at,
      }))
    );
    setLoading(false);
  }, [profile, toast]);

  useEffect(() => { fetchData(); }, [fetchData]);

  const handleRefresh = async () => {
    setRefreshing(true);
    await fetchData();
    setRefreshing(false);
    toast({ title: "Données actualisées" });
  };

  const openEdit = (c: CommissionRow) => {
    setEditingCommission(c);
    setEditStatus(c.status || "pending");
    setEditAmount(c.amount != null ? String(c.amount) : "");
    setEditPaidAt(c.paid_at ? new Date(c.paid_at) : undefined);
  };

  const handleSave = async () => {
    if (!editingCommission) return;
    setSaving(true);
    try {
      const updates: any = { status: editStatus };
      const newAmount = parseFloat(editAmount);
      if (!isNaN(newAmount) && newAmount >= 0) {
        updates.amount = newAmount;
      }
      if (editStatus === "paid" && editPaidAt) {
        updates.paid_at = editPaidAt.toISOString();
      } else if (editStatus !== "paid") {
        updates.paid_at = null;
      }

      const { error } = await supabase
        .from("commissions")
        .update(updates)
        .eq("id", editingCommission.id);

      if (error) throw error;
      toast({ title: "Commission mise à jour" });
      setEditingCommission(null);
      fetchData();
    } catch {
      toast({ title: "Erreur lors de la mise à jour", variant: "destructive" });
    } finally {
      setSaving(false);
    }
  };

  // Filters
  const filtered = commissions.filter((c) => {
    if (filterStatus !== "all" && c.status !== filterStatus) return false;
    if (filterRole !== "all" && c.role !== filterRole) return false;
    if (filterPeriod === "billing_period") {
      const d = new Date();
      d.setDate(1);
      d.setMonth(d.getMonth() - 1);
      const start = d.toISOString().split("T")[0];
      d.setMonth(d.getMonth() + 1);
      d.setDate(0);
      const end = d.toISOString().split("T")[0];
      if (!c.payment_paid_at || c.payment_paid_at < start || c.payment_paid_at > end) return false;
    }
    if (search) {
      const q = search.toLowerCase();
      if (
        !c.beneficiary_name.toLowerCase().includes(q) &&
        !c.contact_name.toLowerCase().includes(q) &&
        !c.sale_product.toLowerCase().includes(q)
      ) return false;
    }
    return true;
  });

  // Sort: by due date ascending, then payment number ascending
  filtered.sort((a, b) => {
    const dateA = a.payment_due_date || "";
    const dateB = b.payment_due_date || "";
    if (dateA !== dateB) return dateA.localeCompare(dateB);
    return (a.payment_number || 0) - (b.payment_number || 0);
  });

  // Stats
  const totalAmount = filtered.reduce((s, c) => s + (c.amount || 0), 0);
  const paidAmount = filtered.filter((c) => c.status === "paid").reduce((s, c) => s + (c.amount || 0), 0);
  const dueAmount = filtered.filter((c) => ["due", "invoiced"].includes(c.status || "")).reduce((s, c) => s + (c.amount || 0), 0);
  const pendingAmount = filtered.filter((c) => c.status === "pending").reduce((s, c) => s + (c.amount || 0), 0);

  const fmtDate = (d: string | null) => d ? formatDateOnly(d, userTz) : "—";

  if (!isCeo) {
    return (
      <div className="flex items-center justify-center py-16">
        <p className="text-muted-foreground">Accès réservé au CEO.</p>
      </div>
    );
  }

  return (
    <Tabs defaultValue="list" className="space-y-4">
      <TabsList>
        <TabsTrigger value="list" className="gap-1.5"><BadgeEuro className="h-3.5 w-3.5" /> Liste</TabsTrigger>
        <TabsTrigger value="projection" className="gap-1.5"><TrendingUp className="h-3.5 w-3.5" /> Projection</TabsTrigger>
      </TabsList>

      <TabsContent value="list" className="space-y-4 mt-0">
      {/* Top bar: KPIs + refresh */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2 flex-wrap">
          <div className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-card border border-border">
            <BadgeEuro className="h-3.5 w-3.5 text-primary" />
            <span className="text-sm font-bold text-foreground">{totalAmount.toLocaleString("fr-FR")} €</span>
            <span className="text-xs text-muted-foreground">total ({filtered.length})</span>
          </div>
          <div className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-card border border-border">
            <CheckCircle2 className="h-3.5 w-3.5 text-emerald-400" />
            <span className="text-sm font-bold text-foreground">{paidAmount.toLocaleString("fr-FR")} €</span>
            <span className="text-xs text-muted-foreground">payées</span>
          </div>
          <div className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-card border border-border">
            <AlertCircle className="h-3.5 w-3.5 text-amber-400" />
            <span className="text-sm font-bold text-foreground">{dueAmount.toLocaleString("fr-FR")} €</span>
            <span className="text-xs text-muted-foreground">à payer</span>
          </div>
          <div className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-card border border-border">
            <Clock className="h-3.5 w-3.5 text-muted-foreground" />
            <span className="text-sm font-bold text-foreground">{pendingAmount.toLocaleString("fr-FR")} €</span>
            <span className="text-xs text-muted-foreground">en attente</span>
          </div>
        </div>
        <Button variant="ghost" size="icon" className="h-8 w-8" onClick={handleRefresh} disabled={refreshing} title="Actualiser">
          <RefreshCw className={`h-4 w-4 ${refreshing ? "animate-spin" : ""}`} />
        </Button>
      </div>

      {/* Filters row */}
      <div className="flex flex-wrap items-center gap-2">
        <Select value={filterStatus} onValueChange={setFilterStatus}>
          <SelectTrigger className="w-[130px] h-8 text-xs bg-card">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="all">Tous statuts</SelectItem>
            <SelectItem value="pending">En attente</SelectItem>
            <SelectItem value="due">À payer</SelectItem>
            <SelectItem value="invoiced">Facturée</SelectItem>
            <SelectItem value="paid">Payée</SelectItem>
            <SelectItem value="cancelled">Annulée</SelectItem>
          </SelectContent>
        </Select>
        <Select value={filterRole} onValueChange={setFilterRole}>
          <SelectTrigger className="w-[130px] h-8 text-xs bg-card">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="all">Tous rôles</SelectItem>
            <SelectItem value="apporteur">Apporteur</SelectItem>
            <SelectItem value="setter">Setter</SelectItem>
            <SelectItem value="closer">Closer</SelectItem>
            <SelectItem value="setter_closer">Setter/Closer</SelectItem>
            <SelectItem value="coach">Coach</SelectItem>
            <SelectItem value="agence_marketing">Agence</SelectItem>
          </SelectContent>
        </Select>
        {(() => {
          const d = new Date();
          d.setMonth(d.getMonth() - 1);
          const label = d.toLocaleDateString("fr-FR", { month: "long", year: "numeric" });
          return (
            <Select value={filterPeriod} onValueChange={setFilterPeriod}>
              <SelectTrigger className="w-[190px] h-8 text-xs bg-card">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all">Toutes périodes</SelectItem>
                <SelectItem value="billing_period">Facturation ({label})</SelectItem>
              </SelectContent>
            </Select>
          );
        })()}
        <div className="relative flex-1 min-w-[180px] max-w-xs">
          <Search className="absolute left-2.5 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-muted-foreground" />
          <Input
            placeholder="Rechercher..."
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            className="pl-8 h-8 text-xs bg-card"
          />
        </div>
      </div>

      {/* Table */}
      {loading ? (
        <div className="flex items-center justify-center py-16">
          <RefreshCw className="h-6 w-6 animate-spin text-muted-foreground" />
        </div>
      ) : filtered.length === 0 ? (
        <div className="flex flex-col items-center justify-center py-16 text-center">
          <BadgeEuro className="h-12 w-12 text-muted-foreground mb-4" />
          <p className="text-lg font-semibold text-foreground">Aucune commission trouvée</p>
          <p className="text-sm text-muted-foreground mt-1">Modifiez vos filtres pour voir plus de résultats.</p>
        </div>
      ) : (
        <div className="rounded-lg border border-border/50 overflow-hidden">
          <Table>
            <TableHeader>
              <TableRow className="border-border hover:bg-transparent">
                <TableHead>Bénéficiaire</TableHead>
                <TableHead>Rôle</TableHead>
                <TableHead>Vente</TableHead>
                <TableHead>Mensualité</TableHead>
                <TableHead>Échéance</TableHead>
                <TableHead>Paiement client</TableHead>
                <TableHead className="text-right">Montant paiement</TableHead>
                <TableHead className="text-right">Montant</TableHead>
                <TableHead>%</TableHead>
                <TableHead>Statut</TableHead>
                <TableHead>Commission payée le</TableHead>
                <TableHead className="text-center">Actions</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {filtered.map((c) => {
                const statusConf = STATUS_CONFIG[c.status || "pending"] || STATUS_CONFIG.pending;
                const StatusIcon = statusConf.icon;
                return (
                  <TableRow key={c.id} className="border-border hover:bg-secondary/50 transition-colors">
                    <TableCell>
                      <p className="font-medium text-foreground text-sm">{c.beneficiary_name}</p>
                    </TableCell>
                    <TableCell>
                      {(() => {
                        const cfg = ROLE_CONFIG[c.role];
                        if (!cfg) return <span className="text-xs text-muted-foreground">{c.role}</span>;
                        const Icon = cfg.icon;
                        return (
                          <Badge variant="outline" className={`text-[10px] leading-tight ${cfg.class}`}>
                            <Icon className="h-3 w-3 mr-1" />
                            {cfg.label}
                          </Badge>
                        );
                      })()}
                    </TableCell>
                    <TableCell>
                      <div>
                        <p className="text-sm text-foreground">{c.sale_product}</p>
                        <p className="text-xs text-muted-foreground">{c.contact_name}</p>
                      </div>
                    </TableCell>
                    <TableCell>
                      <span className="text-xs text-muted-foreground">
                        {c.payment_number != null ? `${c.payment_number}/${c.total_payments}` : "—"}
                      </span>
                    </TableCell>
                    <TableCell className="text-xs text-muted-foreground">
                      {fmtDate(c.payment_due_date)}
                    </TableCell>
                    <TableCell className="text-xs text-muted-foreground">
                      {fmtDate(c.payment_paid_at)}
                    </TableCell>
                    <TableCell className="text-right text-sm text-muted-foreground">
                      {c.payment_amount != null ? `${c.payment_amount.toLocaleString("fr-FR")} €` : "—"}
                    </TableCell>
                    <TableCell className="text-right font-semibold text-sm text-foreground">
                      {c.amount != null ? `${c.amount.toLocaleString("fr-FR")} €` : "—"}
                    </TableCell>
                    <TableCell className="text-xs text-muted-foreground">{c.percentage}%</TableCell>
                    <TableCell>
                      <Badge variant="outline" className={`text-[10px] leading-tight gap-1 ${statusConf.color}`}>
                        <StatusIcon className="h-3 w-3" />
                        {statusConf.label}
                      </Badge>
                    </TableCell>
                    <TableCell className="text-xs text-muted-foreground">
                      {fmtDate(c.paid_at)}
                    </TableCell>
                    <TableCell className="text-center">
                      <Button variant="ghost" size="icon" className="h-7 w-7" onClick={() => openEdit(c)}>
                        <Pencil className="h-3.5 w-3.5" />
                      </Button>
                    </TableCell>
                  </TableRow>
                );
              })}
            </TableBody>
          </Table>
        </div>
      )}

      {/* Edit modal */}
      <Dialog open={!!editingCommission} onOpenChange={(v) => !v && setEditingCommission(null)}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>Modifier la commission</DialogTitle>
            <DialogDescription>
              {editingCommission && (
                <>
                  {editingCommission.beneficiary_name} — {editingCommission.sale_product}
                  {editingCommission.payment_number != null && (
                    <> (Mensualité {editingCommission.payment_number}/{editingCommission.total_payments})</>
                  )}
                </>
              )}
            </DialogDescription>
          </DialogHeader>

          {editingCommission && (
            <div className="space-y-4">
              {/* Amount */}
              <div className="space-y-2">
                <Label>Montant (€)</Label>
                <Input
                  type="number"
                  step="0.01"
                  value={editAmount}
                  onChange={(e) => setEditAmount(e.target.value)}
                  placeholder="0"
                />
                <p className="text-xs text-muted-foreground">
                  Pourcentage : {editingCommission.percentage}% — Paiement client : {editingCommission.payment_amount?.toLocaleString("fr-FR")} €
                </p>
              </div>

              {/* Status */}
              <div className="space-y-2">
                <Label>Statut</Label>
                <Select value={editStatus} onValueChange={setEditStatus}>
                  <SelectTrigger>
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="pending">En attente</SelectItem>
                    <SelectItem value="due">À payer</SelectItem>
                    <SelectItem value="invoiced">Facturée</SelectItem>
                    <SelectItem value="paid">Payée</SelectItem>
                    <SelectItem value="cancelled">Annulée</SelectItem>
                  </SelectContent>
                </Select>
              </div>

              {/* Paid at date */}
              {editStatus === "paid" && (
                <div className="space-y-2">
                  <Label>Date de paiement</Label>
                  <Popover>
                    <PopoverTrigger asChild>
                      <Button
                        variant="outline"
                        className={cn(
                          "w-full justify-start text-left font-normal",
                          !editPaidAt && "text-muted-foreground"
                        )}
                      >
                        <CalendarIcon className="mr-2 h-4 w-4" />
                        {editPaidAt ? format(editPaidAt, "d MMM yyyy", { locale: fr }) : "Sélectionner une date"}
                      </Button>
                    </PopoverTrigger>
                    <PopoverContent className="w-auto p-0" align="start">
                      <Calendar
                        mode="single"
                        selected={editPaidAt}
                        onSelect={setEditPaidAt}
                        initialFocus
                        className={cn("p-3 pointer-events-auto")}
                      />
                    </PopoverContent>
                  </Popover>
                </div>
              )}

              <div className="flex gap-2 pt-2">
                <Button variant="outline" className="flex-1" onClick={() => setEditingCommission(null)}>
                  Annuler
                </Button>
                <Button className="flex-1 gradient-primary text-primary-foreground" onClick={handleSave} disabled={saving}>
                  {saving ? "Enregistrement…" : "Enregistrer"}
                </Button>
              </div>
            </div>
          )}
        </DialogContent>
      </Dialog>
      </TabsContent>

      <TabsContent value="projection" className="mt-0">
        <CommissionProjection />
      </TabsContent>
    </Tabs>
  );
}
