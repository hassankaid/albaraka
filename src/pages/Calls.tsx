import { useState, useEffect, useMemo, useCallback } from "react";
import { supabase } from "@/integrations/supabase/client";
import { fetchAllRows, fetchAllQuery } from "@/lib/fetchAllRows";
import { useAuth } from "@/hooks/useAuth";
import { useToast } from "@/hooks/use-toast";
import { Tables } from "@/integrations/supabase/types";
import MesFollowUps from "@/components/calls/MesFollowUps";
import ARappelerAujourdhui, { useARappeler } from "@/components/calls/ARappelerAujourdhui";
import { anyPhoneMatches } from "@/lib/phoneSearch";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import {
  Phone, RefreshCw, Search, Calendar, Clock, CheckCircle2, Pencil, Eye, Info,
  ChevronLeft, ChevronRight, Inbox, Copy, Plus, History,
} from "lucide-react";
import { isToday, isAfter, isBefore, startOfWeek, endOfWeek, differenceInMinutes } from "date-fns";
import { formatDateTime } from "@/lib/formatDate";
import { callsDeplaces } from "@/lib/callsDeplaces";
import ProcessCallModal, { CALL_STATUS_COLORS, CALL_STATUS_LABELS } from "@/components/calls/ProcessCallModal";
import ContactSheet from "@/components/ContactSheet";
import AjouterCallManuel from "@/components/calls/AjouterCallManuel";
import { estAjouteALaMain } from "@/lib/callManuel";
import { regrouperParPersonne, resumeHistorique, type GroupeCalls } from "@/lib/callsParPersonne";

type CallEnriched = Tables<"calls_enriched">;

const STATUS_OPTIONS = [
  { value: "all", label: "Tous" },
  { value: "planifie", label: "Planifié" },
  { value: "annule", label: "Annulé" },
  { value: "no_show", label: "No show" },
  { value: "pas_interesse", label: "Pas intéressé" },
  { value: "disqualifie", label: "Disqualifié" },
  { value: "non_close", label: "Non close" },
  { value: "renvoye_pole_vente", label: "Renvoi Pôle Vente" },
  { value: "renvoye_conference", label: "Renvoi Conférence" },
  { value: "rediffusion", label: "Rediffusion" },
  { value: "follow_up", label: "Follow up" },
  { value: "close", label: "Close" },
];

const TYPE_OPTIONS = [
  { value: "all", label: "Tous" },
  { value: "appel_offert_vsl_a", label: "Appel VSL A" },
  { value: "appel_offert_vsl_b", label: "Appel VSL B" },
  { value: "appel_setting_webi", label: "Setting Webi" },
  { value: "inscription_conference", label: "Conférence" },
  { value: "appel_organique", label: "Organique" },
  { value: "appel_temoignages", label: "Témoignages" },
  // Agenda sous la vidéo du tunnel VSL : le chemin de prise de RDV principal
  // du tunnel, absent d'ici alors que `webhook-calendly` l'écrit déjà.
  { value: "appel_vsl_tunnel", label: "VSL (tunnel)" },
  // Les deux tunnels de vente et la rediffusion, branchés le 22/09/2026.
  // Ces libellés doivent rester identiques à ceux de la vue `calls_enriched` :
  // c'est elle qui nomme la ligne, ce filtre ne fait que la retrouver.
  { value: "tunnel_liberty", label: "Tunnel Liberty" },
  { value: "al_baraka_200", label: "Al Baraka 200€/mois" },
  { value: "rediffusion_conference", label: "Rediffusion" },
];

const TYPE_COLORS: Record<string, string> = {
  appel_offert_vsl_a: "bg-gold-400/20 text-gold-200 border-gold-400/30",
  appel_offert_vsl_b: "bg-blue-500/20 text-blue-300 border-blue-500/30",
  appel_setting_webi: "bg-emerald-500/20 text-emerald-300 border-emerald-500/30",
  inscription_conference: "bg-amber-500/20 text-amber-300 border-amber-500/30",
  appel_organique: "bg-cyan-500/20 text-cyan-300 border-cyan-500/30",
  appel_temoignages: "bg-fuchsia-500/20 text-fuchsia-300 border-fuchsia-500/30",
  appel_vsl_tunnel: "bg-sky-500/20 text-sky-300 border-sky-500/30",
  tunnel_liberty: "bg-violet-500/20 text-violet-300 border-violet-500/30",
  al_baraka_200: "bg-teal-500/20 text-teal-300 border-teal-500/30",
  rediffusion_conference: "bg-rose-500/20 text-rose-300 border-rose-500/30",
};

// Tabs are built dynamically — "Mes calls" only shown for CEO
const BASE_TABS = [
  { value: "aujourdhui", label: "Aujourd'hui" },
  { value: "a_venir", label: "À venir" },
  { value: "passes", label: "Passés" },
] as const;

const MES_CALLS_TAB = { value: "mes_calls", label: "Mes calls" } as const;
// Follow-up (22/11/2026, demande de Sabrina) : calls « Follow up » + suivis sans RDV, triés par date
const FOLLOW_UP_TAB = { value: "mes_follow_up", label: "Mes follow-up" } as const;
// Formulaire post-conférence v2 (28/11/2026)
const A_RAPPELER_TAB = { value: "a_rappeler", label: "À rappeler aujourd'hui" } as const;

const PAGE_SIZE = 50;

export default function Calls() {
  const { profile } = useAuth();
  const { toast } = useToast();
  const [calls, setCalls] = useState<CallEnriched[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [tab, setTab] = useState("aujourdhui");
  const { data: aRappeler } = useARappeler();
  const nbARappeler = aRappeler?.length ?? 0;
  const userTz = profile?.timezone || "Europe/Paris";
  const [statusFilter, setStatusFilter] = useState("all");
  const [typeFilter, setTypeFilter] = useState("all");
  const [search, setSearch] = useState("");
  const [page, setPage] = useState(0);

  const [processCall, setProcessCall] = useState<CallEnriched | null>(null);
  const [contactSheetId, setContactSheetId] = useState<string | null>(null);
  // Ajout manuel d'un call (07/12/2026)
  const [ajoutOuvert, setAjoutOuvert] = useState(false);

  // Déplacements faits sans nouveau call (moteur de RDV, 07/12/2026) : nombre par call
  const [deplacementsParCall, setDeplacementsParCall] = useState<Map<string, number>>(new Map());

  const fetchCalls = useCallback(async () => {
    // Toutes les lignes, pas seulement les 1000 premières (limite du serveur) :
    // au-delà de 1000 calls, les plus anciens disparaissaient (audit 11/11/2026).
    const [data, deplacements] = await Promise.all([
      fetchAllRows<CallEnriched>("calls_enriched", "*", {
        order: { column: "scheduled_at", ascending: false },
      }),
      fetchAllQuery<{ call_id: string }>(() => supabase.from("call_activities").select("id, call_id").eq("action", "deplace"))
        .catch(() => [] as { call_id: string }[]),
    ]);
    const parCall = new Map<string, number>();
    for (const d of deplacements) parCall.set(d.call_id, (parCall.get(d.call_id) ?? 0) + 1);
    setDeplacementsParCall(parCall);
    setCalls(data);
    setLoading(false);
  }, []);

  useEffect(() => { fetchCalls(); }, [fetchCalls]);

  useEffect(() => {
    const channel = supabase
      .channel("calls-realtime")
      .on("postgres_changes", { event: "*", schema: "public", table: "calls" }, () => fetchCalls())
      .subscribe();
    return () => { supabase.removeChannel(channel); };
  }, [fetchCalls]);

  const handleRefresh = async () => {
    setRefreshing(true);
    await fetchCalls();
    setRefreshing(false);
    toast({ title: "Données actualisées" });
  };

  const now = new Date();
  const weekStart = startOfWeek(now, { weekStartsOn: 1 });
  const weekEnd = endOfWeek(now, { weekStartsOn: 1 });
  const isCeo = profile?.role === "ceo";
  const peutAjouter = isCeo || profile?.role === "collaborateur";

  // Ouvre un call par son id (doublon signalé à l'ajout manuel)
  const ouvrirCall = async (id: string) => {
    const deja = calls.find((c) => c.id === id);
    if (deja) { setProcessCall(deja); return; }
    const { data } = await supabase.from("calls_enriched").select("*").eq("id", id).maybeSingle();
    if (data) setProcessCall(data as CallEnriched);
  };

  // Calls déplacés (affichés « Déplacé » avec le nouveau créneau ; « annule » en base)
  const deplaces = useMemo(() => callsDeplaces(calls), [calls]);

  // Une ligne par personne (07/12/2026, demande de Sidali) : son call en cours ; les autres
  // sont dans son historique. Regroupé AVANT le filtre par closer : la ligne revient au
  // closer du call en cours (un RDV déplacé vers un collègue quitte la liste de l'ancien).
  const groupes = useMemo(() => regrouperParPersonne(calls), [calls]);
  const groupeDe = useMemo(() => {
    const m = new Map<string, GroupeCalls<CallEnriched>>();
    for (const g of groupes) if (g.principal.id) m.set(g.principal.id, g);
    return m;
  }, [groupes]);
  const resumeDe = useCallback((call: CallEnriched) => {
    const g = call.id ? groupeDe.get(call.id) : undefined;
    if (!g) return null;
    const dep = g.tous.reduce((n, c) => n + (c.id ? deplacementsParCall.get(c.id) ?? 0 : 0), 0);
    const anciens = g.tous.filter((c) => c.id && deplaces.has(c.id)).length;
    return resumeHistorique(g.tous.length, dep, anciens);
  }, [groupeDe, deplacementsParCall, deplaces]);

  // Scoped calls: collaborateurs only see their own
  const scopedCalls = useMemo(() => {
    const lignes = groupes.map((g) => g.principal);
    if (isCeo) return lignes;
    if (!profile) return [];
    return lignes.filter(c => c.assigned_to === profile.id);
  }, [groupes, profile, isCeo]);

  // « Mes follow-up » : les calls en follow-up de la personne (le CEO voit les siens aussi)
  const mesFollowUpCalls = useMemo(
    () => calls.filter((c) => c.status === "follow_up" && (!profile || c.assigned_to === profile.id || (isCeo && !c.assigned_to))),
    [calls, profile, isCeo],
  );

  const counts = useMemo(() => ({
    today: scopedCalls.filter((c) => c.scheduled_at && isToday(new Date(c.scheduled_at)) && c.status === "planifie").length,
    thisWeek: scopedCalls.filter((c) => {
      if (!c.scheduled_at) return false;
      const d = new Date(c.scheduled_at);
      return d >= weekStart && d <= weekEnd;
    }).length,
    planned: scopedCalls.filter((c) => c.status === "planifie").length,
    done: scopedCalls.filter((c) => c.status === "effectue" || c.status === "close").length,
  }), [scopedCalls, weekStart, weekEnd]);

  const filteredCalls = useMemo(() => {
    let result = scopedCalls;

    if (tab === "aujourdhui") {
      result = result.filter((c) => c.scheduled_at && isToday(new Date(c.scheduled_at)) && c.status === "planifie");
    } else if (tab === "a_venir") {
      result = result.filter((c) => c.scheduled_at && isAfter(new Date(c.scheduled_at), now) && c.status === "planifie");
    } else if (tab === "passes") {
      result = result.filter((c) =>
        (c.scheduled_at && isBefore(new Date(c.scheduled_at), now)) ||
        !["planifie"].includes(c.status || "")
      );
    } else if (tab === "mes_calls" && profile) {
      result = result.filter((c) => c.assigned_to === profile.id);
    }

    if (statusFilter !== "all") result = result.filter((c) => c.status === statusFilter);
    if (typeFilter !== "all") result = result.filter((c) => c.event_type === typeFilter);

    if (search.trim()) {
      const q = search.toLowerCase();
      result = result.filter((c) =>
        c.contact_full_name?.toLowerCase().includes(q) ||
        c.contact_email?.toLowerCase().includes(q) ||
        anyPhoneMatches([c.raw_phone, c.contact_phone], search)
      );
    }

    return result;
  }, [scopedCalls, tab, statusFilter, typeFilter, search, profile, now]);

  useEffect(() => { setPage(0); }, [tab, statusFilter, typeFilter, search]);

  const totalPages = Math.max(1, Math.ceil(filteredCalls.length / PAGE_SIZE));
  const paginatedCalls = useMemo(
    () => filteredCalls.slice(page * PAGE_SIZE, (page + 1) * PAGE_SIZE),
    [filteredCalls, page]
  );

  const isUrgent = (scheduledAt: string | null) => {
    if (!scheduledAt) return false;
    const diff = differenceInMinutes(new Date(scheduledAt), now);
    return diff >= 0 && diff <= 60;
  };

  const emptyMessage = () => {
    const messages: Record<string, string> = {
      aujourdhui: "Aucun call prévu aujourd'hui",
      a_venir: "Aucun call à venir",
      mes_calls: "Aucun call assigné",
      passes: "Aucun call passé",
    };
    return (
      <div className="flex flex-col items-center justify-center py-16 text-center">
        <Inbox className="h-12 w-12 text-muted-foreground mb-4" />
        <p className="text-lg font-semibold text-foreground">{messages[tab] || "Aucun call"}</p>
      </div>
    );
  };

  return (
    <div className="space-y-4">
      {/* Top bar: KPIs + refresh */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2 flex-wrap">
          <div className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-card border border-border">
            <Calendar className="h-3.5 w-3.5 text-orange-400" />
            <span className="text-sm font-bold text-foreground">{counts.today}</span>
            <span className="text-xs text-muted-foreground">{isCeo ? "aujourd'hui" : "mes calls auj."}</span>
          </div>
          <div className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-card border border-border">
            <Clock className="h-3.5 w-3.5 text-blue-400" />
            <span className="text-sm font-bold text-foreground">{counts.thisWeek}</span>
            <span className="text-xs text-muted-foreground">cette semaine</span>
          </div>
          <div className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-card border border-border">
            <Phone className="h-3.5 w-3.5 text-gold-300" />
            <span className="text-sm font-bold text-foreground">{counts.planned}</span>
            <span className="text-xs text-muted-foreground">planifiés</span>
          </div>
          <div className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-card border border-border">
            <CheckCircle2 className="h-3.5 w-3.5 text-emerald-400" />
            <span className="text-sm font-bold text-foreground">{counts.done}</span>
            <span className="text-xs text-muted-foreground">closés</span>
          </div>
        </div>
        <div className="flex items-center gap-2">
          {peutAjouter && (
            <Button size="sm" className="h-8" onClick={() => setAjoutOuvert(true)}>
              <Plus className="h-4 w-4 mr-1.5" />Ajouter un call
            </Button>
          )}
          <Button variant="ghost" size="icon" className="h-8 w-8" onClick={handleRefresh} disabled={refreshing} title="Actualiser">
            <RefreshCw className={`h-4 w-4 ${refreshing ? "animate-spin" : ""}`} />
          </Button>
        </div>
      </div>

      {nbARappeler > 0 && tab !== "a_rappeler" && (
        <button
          type="button"
          data-testid="bandeau-a-rappeler"
          onClick={() => setTab("a_rappeler")}
          className="flex w-full items-center gap-3 rounded-lg border border-red-400/60 bg-red-500/15 px-4 py-2.5 text-left hover:bg-red-500/25 transition-colors"
        >
          <Phone className="h-4 w-4 shrink-0 text-red-300" />
          <span className="text-sm text-red-100">
            <strong>{nbARappeler} {nbARappeler > 1 ? "personnes à rappeler" : "personne à rappeler"} aujourd'hui</strong>
            {" "}: formulaire post-conférence rempli sans réserver de créneau.
          </span>
          <span className="ml-auto text-xs font-medium text-red-200 underline underline-offset-2">Voir la liste</span>
        </button>
      )}

      {/* Tabs + filters row */}
      <div className="flex flex-wrap items-center gap-2">
        <div className="flex items-center bg-card border border-border rounded-lg p-0.5">
          {[...BASE_TABS, ...(isCeo ? [MES_CALLS_TAB] : []), FOLLOW_UP_TAB, A_RAPPELER_TAB].map((t) => (
            <button
              key={t.value}
              onClick={() => setTab(t.value)}
              className={`px-3 py-1.5 rounded-md text-xs font-medium transition-colors ${
                tab === t.value
                  ? "gradient-primary text-primary-foreground"
                  : "text-muted-foreground hover:text-foreground"
              }`}
            >
              {t.label}
              {t.value === "aujourdhui" ? ` (${counts.today})` : ""}
              {t.value === "a_rappeler" && nbARappeler > 0 && (
                <span className="ml-1.5 inline-flex min-w-[18px] justify-center rounded-full bg-red-500 px-1.5 text-[10px] font-bold text-white">{nbARappeler}</span>
              )}
            </button>
          ))}
        </div>

        <Select value={typeFilter} onValueChange={setTypeFilter}>
          <SelectTrigger className="w-[130px] h-8 text-xs bg-card">
            <SelectValue placeholder="Type" />
          </SelectTrigger>
          <SelectContent>
            {TYPE_OPTIONS.map((s) => (
              <SelectItem key={s.value} value={s.value}>{s.label}</SelectItem>
            ))}
          </SelectContent>
        </Select>

        <Select value={statusFilter} onValueChange={setStatusFilter}>
          <SelectTrigger className="w-[130px] h-8 text-xs bg-card">
            <SelectValue placeholder="Statut" />
          </SelectTrigger>
          <SelectContent>
            {STATUS_OPTIONS.map((s) => (
              <SelectItem key={s.value} value={s.value}>{s.label}</SelectItem>
            ))}
          </SelectContent>
        </Select>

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
      {tab === "a_rappeler" ? (
        <ARappelerAujourdhui voirCloser={isCeo} onOuvrirContact={(id) => setContactSheetId(id)} />
      ) : tab === "mes_follow_up" ? (
        <MesFollowUps
          calls={mesFollowUpCalls}
          onTraiterCall={(c) => setProcessCall(c)}
          onOuvrirContact={(id) => setContactSheetId(id)}
        />
      ) : loading ? (
        <div className="flex items-center justify-center py-16">
          <RefreshCw className="h-6 w-6 animate-spin text-muted-foreground" />
        </div>
      ) : filteredCalls.length === 0 ? (
        emptyMessage()
      ) : (
        <>
          <div className="rounded-lg border border-border/50 overflow-hidden">
            <Table>
              <TableHeader>
                <TableRow className="border-border hover:bg-transparent">
                  <TableHead className="w-[220px]">Contact</TableHead>
                  <TableHead>Type</TableHead>
                  <TableHead>Date / Heure</TableHead>
                  <TableHead>Durée</TableHead>
                  <TableHead>Assigné à</TableHead>
                  <TableHead>Statut</TableHead>
                  <TableHead className="w-[70px]">Actions</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {paginatedCalls.map((call) => (
                  <TableRow
                    key={call.id}
                    className={`border-border hover:bg-secondary/50 transition-colors ${
                      call.status === "planifie" && isUrgent(call.scheduled_at)
                        ? "border-l-2 border-l-orange-500"
                        : ""
                    }`}
                  >
                    {/* Contact */}
                    <TableCell>
                      <div className="min-w-0">
                        <p className="font-semibold text-foreground text-sm truncate">{call.contact_full_name || "—"}</p>
                        {(() => {
                          // Historique de la personne (07/12/2026) : ses autres RDV sont dans sa fiche
                          const resume = resumeDe(call);
                          if (!resume) return null;
                          return (
                            <button
                              type="button"
                              data-testid="historique-calls"
                              onClick={() => (call.contact_id ? setContactSheetId(call.contact_id) : setProcessCall(call))}
                              className="mt-0.5 inline-flex items-center gap-1 rounded border border-violet-500/40 bg-violet-500/10 px-1.5 py-px text-[10px] font-medium text-violet-300 hover:bg-violet-500/20"
                              title="Voir l'historique de la personne"
                            >
                              <History className="h-3 w-3" />{resume}
                            </button>
                          );
                        })()}
                        {call.contact_email && (
                          <p className="text-xs text-muted-foreground truncate">{call.contact_email}</p>
                        )}
                        {(() => {
                          // Priorité au numéro donné lors du booking du call (Calendly),
                          // fallback sur le numéro du contact si le call n'en a pas.
                          const phone = call.raw_phone || call.contact_phone;
                          if (!phone) return null;
                          return (
                            <div className="flex items-center gap-1 mt-0.5">
                              <a href={`tel:${phone}`} className="text-xs text-muted-foreground hover:text-foreground hover:underline truncate">
                                {phone}
                              </a>
                              <button
                                onClick={(e) => {
                                  e.stopPropagation();
                                  navigator.clipboard.writeText(phone);
                                  toast({ title: "Numéro copié" });
                                }}
                                className="text-muted-foreground hover:text-foreground transition-colors shrink-0"
                              >
                                <Copy className="h-3 w-3" />
                              </button>
                            </div>
                          );
                        })()}
                      </div>
                    </TableCell>
                    {/* Type */}
                    <TableCell>
                      <div className="flex flex-col items-start gap-0.5">
                        {call.event_type && (
                          <Badge variant="outline" className={`text-[10px] leading-tight ${TYPE_COLORS[call.event_type] || ""}`}>
                            {call.event_type_label || call.event_type}
                          </Badge>
                        )}
                        {estAjouteALaMain(call.calendly_event_id) && (
                          <Badge variant="outline" className="text-[10px] leading-tight border-cyan-500/40 bg-cyan-500/10 text-cyan-300">
                            Ajouté à la main
                          </Badge>
                        )}
                      </div>
                    </TableCell>
                    {/* Date */}
                    <TableCell>
                      <span className="text-xs text-foreground whitespace-nowrap">
                        {call.scheduled_at ? formatDateTime(call.scheduled_at, userTz) : "—"}
                      </span>
                    </TableCell>
                    {/* Durée */}
                    <TableCell>
                      <span className="text-xs text-muted-foreground">
                        {call.duration_minutes ? `${call.duration_minutes} min` : "—"}
                      </span>
                    </TableCell>
                    {/* Assigné */}
                    <TableCell>
                      <span className="text-xs text-muted-foreground">{call.assigned_to_name || "—"}</span>
                    </TableCell>
                    {/* Statut */}
                    <TableCell>
                      {call.id && deplaces.has(call.id) ? (
                        <div className="flex flex-col items-start gap-0.5">
                          <Badge variant="outline" className="text-[10px] leading-tight border-sky-500/40 bg-sky-500/10 text-sky-400">Déplacé</Badge>
                          {deplaces.get(call.id)!.scheduled_at && (
                            <span className="text-[10px] text-muted-foreground whitespace-nowrap">→ {formatDateTime(deplaces.get(call.id)!.scheduled_at!, userTz)}</span>
                          )}
                        </div>
                      ) : (
                        <Badge variant="outline" className={`text-[10px] leading-tight ${CALL_STATUS_COLORS[call.status || ""] || ""}`}>
                          {CALL_STATUS_LABELS[call.status || ""] || call.status}
                        </Badge>
                      )}
                    </TableCell>
                    {/* Actions */}
                    <TableCell>
                      <div className="flex items-center gap-0.5">
                        <Button
                          variant="ghost"
                          size="icon"
                          className="h-7 w-7"
                          onClick={() => setProcessCall(call)}
                          title={call.assigned_to === profile?.id || profile?.role === "ceo" ? "Traiter" : "Consulter"}
                        >
                          {call.assigned_to === profile?.id || profile?.role === "ceo" ? (
                            <Pencil className="h-3.5 w-3.5" />
                          ) : (
                            <Info className="h-3.5 w-3.5" />
                          )}
                        </Button>
                        {call.contact_id && (
                          <Button
                            variant="ghost"
                            size="icon"
                            className="h-7 w-7"
                            onClick={() => setContactSheetId(call.contact_id)}
                            title="Voir contact"
                          >
                            <Eye className="h-3.5 w-3.5" />
                          </Button>
                        )}
                      </div>
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>

          {/* Pagination */}
          {totalPages > 1 && (
            <div className="flex items-center justify-between">
              <p className="text-xs text-muted-foreground">
                {page * PAGE_SIZE + 1}–{Math.min((page + 1) * PAGE_SIZE, filteredCalls.length)} sur {filteredCalls.length}
              </p>
              <div className="flex items-center gap-2">
                <Button variant="outline" size="sm" className="h-7 text-xs" disabled={page === 0} onClick={() => setPage(p => p - 1)}>
                  <ChevronLeft className="h-3.5 w-3.5 mr-1" />
                  Préc.
                </Button>
                <span className="text-xs text-muted-foreground">{page + 1}/{totalPages}</span>
                <Button variant="outline" size="sm" className="h-7 text-xs" disabled={page >= totalPages - 1} onClick={() => setPage(p => p + 1)}>
                  Suiv.
                  <ChevronRight className="h-3.5 w-3.5 ml-1" />
                </Button>
              </div>
            </div>
          )}
        </>
      )}

      {/* Modals */}
      <ProcessCallModal
        call={processCall}
        open={!!processCall}
        onClose={() => setProcessCall(null)}
        onSuccess={fetchCalls}
        onOpenContact={(id) => setContactSheetId(id)}
      />
      <AjouterCallManuel
        open={ajoutOuvert}
        onClose={() => setAjoutOuvert(false)}
        onCree={fetchCalls}
        onOuvrirCall={ouvrirCall}
      />
      <ContactSheet
        contactId={contactSheetId}
        open={!!contactSheetId}
        onClose={() => setContactSheetId(null)}
      />
    </div>
  );
}
