import { useState, useEffect, useMemo, useCallback, type ReactNode } from "react";
import { useSearchParams } from "react-router-dom";
import { BadgeFollowUp } from "@/components/leads/FollowUp";
import { dateHeureParis } from "@/lib/followUps";
import { supabase } from "@/integrations/supabase/client";
import { fetchAllQuery } from "@/lib/fetchAllRows";
import { useAuth } from "@/hooks/useAuth";
import { useToast } from "@/hooks/use-toast";
import { anyPhoneMatches } from "@/lib/phoneSearch";
import { Tables } from "@/integrations/supabase/types";
import { Badge } from "@/components/ui/badge";
import {
  AlertDialog, AlertDialogContent, AlertDialogHeader, AlertDialogTitle,
  AlertDialogDescription, AlertDialogFooter, AlertDialogCancel,
} from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Checkbox } from "@/components/ui/checkbox";
import { Calendar } from "@/components/ui/calendar";
import type { DateRange } from "react-day-picker";

import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import {
  Command, CommandEmpty, CommandGroup, CommandInput, CommandItem, CommandList,
} from "@/components/ui/command";
import {
  Users, UserPlus, RefreshCw, Search, Phone, Inbox, ChevronDown, Instagram, Pencil, Eye, Info, Copy,
  ChevronLeft, ChevronRight, PartyPopper, CheckSquare, UserMinus, CalendarRange, Recycle,
  Settings2, MessageCircle, PhoneCall,
} from "lucide-react";
import { Textarea } from "@/components/ui/textarea";
import { AlertDialogAction } from "@/components/ui/alert-dialog";
import { getDateKey } from "@/lib/formatDate";
import { fr } from "date-fns/locale";
import LeadInstagramForm from "@/components/LeadInstagramForm";
import LeadApporteurForm from "@/components/LeadApporteurForm";
import ProcessLeadModal from "@/components/leads/ProcessLeadModal";
import { BoutonRelanceFaite, StatutLead } from "@/components/leads/Relances";
import { apresRelance, etapeRelance, RELANCES_MAX, STATUT_RELANCE } from "@/lib/relances";
import { delaiTraitement } from "@/lib/delaiTraitement";
import { estHorsZone } from "@/lib/zoneLead";
import { BadgeHorsZone } from "@/components/leads/HorsZone";
import { cn } from "@/lib/utils";
import ContactSheet from "@/components/ContactSheet";
import {
  LEAD_STATUS_COLORS,
  aujourdhuiParis,
  LEAD_STATUS_LABELS,
  STATUS_FILTER_OPTIONS,
  isAdsSource, estStatutDm, STATUT_RAPPEL, statutApresRecyclage,
} from "@/lib/leadConfig";
import { badgeCanal, estAds, GROUPES, libelleCanal, libelleTunnel, useCanaux, useTunnels } from "@/lib/leadSources";
import { GestionSources } from "@/components/leads/GestionSources";
import { SaisieQuestionnaire } from "@/components/leads/SaisieQuestionnaire";
import { useScoringReglages } from "@/hooks/useScoringReglages";
import {
  comparerFileArrivee,
  comparerOrdreAppel,
  infosScoring,
  peutVoirScoring,
  questionnaireComplet,
  PRIORITE_BADGES,
  PRIORITE_LABELS,
  reponsesCles,
  type Category as ScoringCategory,
  type Priorite,
} from "@/lib/leadScoring";
// Vue leads_enriched étendue avec les colonnes scoring (quiz_*) et any_call_*.
// Les types Supabase régénérés ne reflètent pas encore ces colonnes — on type-
// cast côté usage. À synchroniser avec types.ts à la prochaine régénération.
type LeadEnriched = Tables<"leads_enriched"> & {
  // Parcours Setter DM (16/11/2026)
  dm_depuis?: string | null;
  dm_perdu_par?: string | null;
  dm_perdu_par_name?: string | null;
  dm_contact_reussi_par?: string | null;
  contact_deja_perdu_dm?: boolean | null;
  // canal / tunnel / précision calculés en base (lead_attribution, 28/10/2026)
  canal?: string | null;
  tunnel?: string | null;
  canal_precision?: string | null;
  quiz_filled?: boolean | null;
  quiz_score?: number | null;
  quiz_category?: ScoringCategory | null;
  quiz_completed_at?: string | null;
  quiz_flags?: string[] | null;
  quiz_answers?: Record<string, string> | null;
  // Score /100 et priorité d'appel A-D (grille versionnée, 28/10/2026)
  quiz_score_100?: number | null;
  quiz_priorite?: Priorite | null;
  quiz_grille_version?: number | null;
  quiz_saisi_par?: string | null;
  // Signaux (28/10/2026) : autre fiche du même contact dans les 30 jours, et entrée un jour « Jeu-Ven »
  reinscrit_de?: string | null;
  signal_jeu_ven?: boolean | null;
  any_call_id?: string | null;
  any_call_scheduled_at?: string | null;
  any_call_status?: string | null;
  has_any_call?: boolean | null;
  // Lead auto-libéré du pot apporteur vers le pool "À affecter" via le cron
  // hebdomadaire (lundi 00h Europe/Paris). NULL = lead jamais passé par la
  // bascule (== pas issu d'un apport, ou apport encore dans la semaine en cours).
  auto_released_at?: string | null;
  // Système de relances (15/10/2026) : étape 1 à 3 d'un lead « À relancer ».
  relance_etape?: number | null;
  relance_derniere_le?: string | null;
  // Délai de traitement (15/10/2026) : première action de l'équipe sur la fiche.
  premiere_action_le?: string | null;
};

// Convert a Date picked on the calendar (browser-local interpretation)
// to a YYYY-MM-DD string based on its visible day parts — this is the day the user clicked.
const dateToYMD = (d: Date): string => {
  const year = d.getFullYear();
  const month = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
};

// A lead is in the logical "À recycler" queue when it has recycled_at set and no assignee.
// recycled_at is set either:
//  - instantly by ProcessLeadModal when a setter saves pas_de_reponse / pas_de_reponse_post_conference
//  - by the daily cron (recycle-stale-leads) for organic leads unassigned > 14 days
// The lead's status column remains unchanged — it still reflects the pipeline stage,
// the reason for recycling lives in the activity log (action: 'recycled').
const isRecycled = (l: Pick<LeadEnriched, "assigned_to" | "recycled_at" | "status">): boolean =>
  !l.assigned_to && !!l.recycled_at && !estStatutDm(l.status);

// ─────────────────────────────────────────────────────────────────
// Combobox d'affectation : liste searchable d'utilisateurs (CEO,
// collaborateurs, apporteurs) groupée par rôle. Utilisé partout où
// le CEO ou un délégué can_assign_leads choisit à qui affecter
// un lead (réassign, "Affecter" sur recyclé, bulk assign).
// ─────────────────────────────────────────────────────────────────
type Assignee = {
  id: string;
  full_name: string;
  role: string;
  collaborateur_level: string | null;
  // Setter DM (16/11/2026) : apporteur qui relance par message ; charte obligatoire
  is_setter_dm?: boolean;
  charte_dm_ok?: boolean;
};

const ROLE_BADGE_LABEL = (a: Assignee): string => {
  if (a.role === "ceo") return "CEO";
  if (a.is_setter_dm) return a.charte_dm_ok ? "Setter DM" : "Setter DM · charte à accepter";
  if (a.role === "apporteur") return "Apporteur";
  if (a.collaborateur_level === "confirme") return "Collab confirmé";
  if (a.collaborateur_level === "intermediaire") return "Collab intermédiaire";
  return "Collab";
};

const ROLE_BADGE_CLASS = (role: string): string => {
  if (role === "ceo") return "bg-amber-500/15 text-amber-300 border-amber-500/20";
  if (role === "apporteur") return "bg-cyan-500/15 text-cyan-300 border-cyan-500/20";
  return "bg-blue-500/15 text-blue-300 border-blue-500/20";
};

const ROLE_GROUP_ORDER: { key: string; label: string }[] = [
  { key: "ceo", label: "CEO" },
  { key: "collab_confirme", label: "Collaborateurs confirmés" },
  { key: "collab_intermediaire", label: "Collaborateurs intermédiaires" },
  { key: "apporteur", label: "Apporteurs" },
];

function groupKeyOf(a: Assignee): string {
  if (a.role === "ceo") return "ceo";
  if (a.role === "apporteur") return "apporteur";
  if (a.collaborateur_level === "intermediaire") return "collab_intermediaire";
  return "collab_confirme";
}

interface AssigneeComboboxProps {
  assignees: Assignee[];
  onSelect: (id: string) => void;
  triggerNode: ReactNode;
  excludeId?: string | null; // ne propose pas le user déjà assigné
  align?: "start" | "center" | "end";
  searchPlaceholder?: string;
}

function AssigneeCombobox({
  assignees,
  onSelect,
  triggerNode,
  excludeId,
  align = "start",
  searchPlaceholder = "Rechercher...",
}: AssigneeComboboxProps) {
  const [open, setOpen] = useState(false);
  // Tri alphabétique global (ignore les groupes pour ordonner) puis on regroupe par rôle.
  // Garantit que dans chaque groupe, les noms sont en A→Z.
  const sorted = [...(excludeId ? assignees.filter((a) => a.id !== excludeId) : assignees)]
    .sort((a, b) => a.full_name.localeCompare(b.full_name, "fr", { sensitivity: "base" }));
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>{triggerNode}</PopoverTrigger>
      {/*
        collisionPadding évite que le popover ne se colle exactement au bord
        de l'écran, et la max-height dynamique (--radix-popper-available-height)
        garantit que le popover ne dépasse jamais en haut/bas de l'écran.
      */}
      <PopoverContent
        className="w-[280px] p-0"
        align={align}
        collisionPadding={12}
        style={{ maxHeight: "var(--radix-popper-available-height)" }}
      >
        <Command>
          <CommandInput placeholder={searchPlaceholder} className="h-9" />
          <CommandList className="max-h-[calc(var(--radix-popper-available-height)-3rem)]">
            <CommandEmpty>Aucun résultat.</CommandEmpty>
            {ROLE_GROUP_ORDER.map((group) => {
              const items = sorted.filter((a) => groupKeyOf(a) === group.key);
              if (items.length === 0) return null;
              return (
                <CommandGroup key={group.key} heading={group.label}>
                  {items.map((a) => (
                    <CommandItem
                      key={a.id}
                      value={`${a.full_name} ${ROLE_BADGE_LABEL(a)}`}
                      onSelect={() => {
                        onSelect(a.id);
                        setOpen(false);
                      }}
                      className="flex items-center justify-between gap-2"
                    >
                      <span className="truncate">{a.full_name}</span>
                      <Badge
                        variant="outline"
                        className={`text-[9px] leading-tight shrink-0 ${ROLE_BADGE_CLASS(a.role)}`}
                      >
                        {ROLE_BADGE_LABEL(a)}
                      </Badge>
                    </CommandItem>
                  ))}
                </CommandGroup>
              );
            })}
          </CommandList>
        </Command>
      </PopoverContent>
    </Popover>
  );
}

// Lead Setting DM : réaffecter à n'importe qui (demande de Sidali, 25/11 ; en ligne le 29/11).
// Un Setter DM garde le lead dans le Setting DM ; toute autre personne le fait sortir
// du Setting DM (statut « À qualifier », fonction sortir_leads_dm).
function ReaffecterDmCombobox({
  assignables,
  excludeId,
  onSetterDm,
  onSortie,
  triggerNode,
  align = "start",
}: {
  assignables: Assignee[];
  excludeId?: string | null;
  onSetterDm: (id: string) => void;
  onSortie: (id: string) => void;
  triggerNode: React.ReactNode;
  align?: "start" | "end";
}) {
  const [open, setOpen] = useState(false);
  const tri = [...assignables.filter((a) => a.id !== excludeId)]
    .sort((a, b) => a.full_name.localeCompare(b.full_name, "fr", { sensitivity: "base" }));
  const setters = tri.filter((a) => a.is_setter_dm);
  const autres = tri.filter((a) => !a.is_setter_dm);
  const item = (a: Assignee, onPick: (id: string) => void) => (
    <CommandItem
      key={a.id}
      value={`${a.full_name} ${ROLE_BADGE_LABEL(a)}`}
      onSelect={() => { onPick(a.id); setOpen(false); }}
      className="flex items-center justify-between gap-2"
    >
      <span className="truncate">{a.full_name}</span>
      <Badge variant="outline" className={`text-[9px] leading-tight shrink-0 ${ROLE_BADGE_CLASS(a.role)}`}>{ROLE_BADGE_LABEL(a)}</Badge>
    </CommandItem>
  );
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>{triggerNode}</PopoverTrigger>
      <PopoverContent className="w-[300px] p-0" align={align} collisionPadding={12} style={{ maxHeight: "var(--radix-popper-available-height)" }}>
        <Command>
          <CommandInput placeholder="Rechercher une personne..." className="h-9" />
          <CommandList className="max-h-[calc(var(--radix-popper-available-height)-3rem)]">
            <CommandEmpty>Aucun résultat.</CommandEmpty>
            {setters.length > 0 && (
              <CommandGroup heading="Setters DM · le lead reste dans le Setting DM">
                {setters.map((a) => item(a, onSetterDm))}
              </CommandGroup>
            )}
            {ROLE_GROUP_ORDER.map((group) => {
              const items = autres.filter((a) => groupKeyOf(a) === group.key);
              if (items.length === 0) return null;
              return (
                <CommandGroup key={group.key} heading={`${group.label} · sort du Setting DM, repasse « À qualifier »`}>
                  {items.map((a) => item(a, onSortie))}
                </CommandGroup>
              );
            })}
          </CommandList>
        </Command>
      </PopoverContent>
    </Popover>
  );
}

const COLLAB_CONFIRME_TABS = [
  { value: "a_affecter", label: "À affecter" },
  { value: "mes_leads", label: "Mes leads" },
  { value: "follow_up", label: "Follow-up" },
] as const;

const COLLAB_INTERMEDIAIRE_TABS = [
  { value: "mes_leads", label: "Mes leads" },
  { value: "follow_up", label: "Follow-up" },
] as const;

const CEO_TABS = [
  { value: "a_affecter", label: "À affecter" },
  { value: "a_recycler", label: "À recycler" },
  { value: "lead_setting_dm", label: "Lead Setting DM" },
  { value: "mes_leads", label: "Mes leads" },
  { value: "follow_up", label: "Follow-up" },
  { value: "tous", label: "Tous" },
] as const;

// Les files de travail s'ouvrent dans l'ordre d'arrivée : les plus anciens à traiter
// en haut (demande de Sidali du 11/12/2026, remplace l'ordre par priorité du 27/10).
const fileDeTravail = (t: string) => t === "a_affecter" || t === "mes_leads";
// À recycler et Setting DM : le plus ancien en haut aussi ; « Tous » reste du plus récent.
const triParDefaut = (t: string) => (fileDeTravail(t) ? "file" : t === "a_recycler" || t === "lead_setting_dm" ? "anciens" : "recents");

export default function Leads() {
  const { profile: user } = useAuth();
  const realUser = user;
  const userTz = user?.timezone || "Europe/Paris";
  const { toast } = useToast();
  const [leads, setLeads] = useState<LeadEnriched[]>([]);
  // Index { contact_id -> { count, leads[] } } pour les contacts ayant >1
  // fiche lead. Alimenté par la RPC SECURITY DEFINER get_contact_leads_index
  // afin que même les collab intermédiaires (limités par RLS à leurs propres
  // leads) voient le signal de doublon. Périmètre strict : id/date/statut/
  // setter des autres fiches, rien de sensible. Cf. migration dédiée.
  const [contactLeadsIndex, setContactLeadsIndex] = useState<Record<string, {
    count: number;
    leads: { id: string; created_at: string; status: string; setter_name: string | null }[];
  }>>({});
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  // Les collaborateurs intermédiaires n'ont pas l'onglet "À affecter" (ils ne
  // doivent jamais voir les coordonnées des leads qu'ils n'ont pas affectés pour
  // ne pas "griller" une cartouche prévue pour un confirmé).
  const isIntermediaire =
    user?.role === "collaborateur" && user?.collaborateur_level === "intermediaire";
  // Lien d'une notification (« Rappel demandé », 22/11/2026) : /leads?q=<téléphone>
  // ouvre la liste déjà filtrée sur la fiche, onglet « Tous ».
  const [searchParams] = useSearchParams();
  const qParam = searchParams.get("q");
  const [tab, setTab] = useState<string>(isIntermediaire ? "mes_leads" : qParam ? "tous" : "a_affecter");
  const [statusFilter, setStatusFilter] = useState("all");
  // Sous-filtre de « À relancer » : toutes les étapes, ou Relance 1 à 6 (4 à 6 = 2e passage)
  const [relanceFilter, setRelanceFilter] = useState("all");
  const [prioriteFilter, setPrioriteFilter] = useState("all");
  // Zone des pubs (24/11/2026) : « hors zone » = indicatif autre que +33 et +32
  const [zoneFilter, setZoneFilter] = useState<"all" | "hors_zone" | "cible">("all");
  const [saisie, setSaisie] = useState<LeadEnriched | null>(null);
  const { data: reglagesScoring } = useScoringReglages();
  const [tri, setTri] = useState(() => triParDefaut(isIntermediaire ? "mes_leads" : "a_affecter"));
  // Sous-onglet de « À affecter » : Ads (défaut) ou Organique. Sépare les
  // leads publicitaires des leads organiques pour ne plus mélanger les
  // compteurs (cf. demande CEO 20/05/2026).
  const [aAffecterSegment, setAAffecterSegment] = useState<"ads" | "organique">("ads");
  // Sous-onglet de « Lead Setting DM » (16/11/2026) : leads à attribuer à un Setter DM,
  // ou déjà chez un Setter DM (suivi de leur avancement).
  const [dmSegment, setDmSegment] = useState<"a_attribuer" | "chez_dm">("a_attribuer");
  // Filtre source = affinage optionnel (popover). Vide par défaut : c'est le
  // sous-onglet Ads/Organique qui fait la séparation principale.
  const [sourceFilter, setSourceFilter] = useState<string[]>([]);
  const [tunnelFilter, setTunnelFilter] = useState<string[]>([]);
  const [gestionSources, setGestionSources] = useState(false);
  const { data: canaux } = useCanaux();
  const { data: tunnels } = useTunnels();
  // Lead publicitaire : d'après son canal (géré en base) ; l'ancienne liste en dur sert le temps du chargement.
  const leadAds = useCallback((l: LeadEnriched) => (canaux ? estAds(l, canaux) : isAdsSource(l.source)), [canaux]);
  const [search, setSearch] = useState(qParam ?? "");
  const [followUps, setFollowUps] = useState<Map<string, { le: string; motif: string | null; heure?: string | null }>>(new Map());
  useEffect(() => {
    if (!qParam) return;
    setSearch(qParam);
    if (!isIntermediaire) setTab("tous");
  }, [qParam, isIntermediaire]);
  // Liste fusionnée des "assignables" : CEO + collaborateurs (tous niveaux)
  // + apporteurs actifs. Sert à la fois au dropdown d'affectation (CEO + délégués
  // peuvent affecter à n'importe qui) et aux filtres dérivés (collabs/apporteurs).
  const [assignables, setAssignables] = useState<Assignee[]>([]);
  // Setters DM actifs : seuls destinataires possibles d'un lead de Lead Setting DM
  const settersDm = useMemo(() => assignables.filter((a) => a.is_setter_dm), [assignables]);
  const collaborateurs = useMemo(
    () => assignables.filter((a) => a.role !== "apporteur"),
    [assignables]
  );
  const apporteurs = useMemo(
    () => assignables.filter((a) => a.role === "apporteur"),
    [assignables]
  );
  const [collabFilter, setCollabFilter] = useState("all");
  const [apporteurFilter, setApporteurFilter] = useState("all");
  const [dateRange, setDateRange] = useState<DateRange | undefined>(undefined);
  const [igFormOpen, setIgFormOpen] = useState(false);
  const [apporteurFormOpen, setApporteurFormOpen] = useState(false);
  const [processLead, setProcessLead] = useState<LeadEnriched | null>(null);
  const [contactSheetId, setContactSheetId] = useState<string | null>(null);
  const [page, setPage] = useState(0);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [bulkAssigning, setBulkAssigning] = useState(false);
  const [bulkConfirm, setBulkConfirm] = useState<{
    targetUserId: string;
    targetName: string;
    allIds: string[];
    alreadyAssigned: { id: string; assignedToName: string | null }[];
  } | null>(null);
  // Recyclage manuel (CEO)
  const [recycleDialog, setRecycleDialog] = useState<{ ids: string[] } | null>(null);
  const [recycleReason, setRecycleReason] = useState("");
  const [recyclingBulk, setRecyclingBulk] = useState(false);
  const PAGE_SIZE = 50;

  const fetchLeads = useCallback(async () => {
    // Toutes les lignes en UN appel (fonction leads_enriched_toutes, ~0,4 s) au
    // lieu de 8 tranches de 1000 qui recalculaient chacune toute la vue
    // (audit perf 11/11/2026). Repli sur la lecture par tranches si l'appel
    // échoue.
    let allLeads: LeadEnriched[] = [];
    const { data: toutes, error: errToutes } = await (supabase as any).rpc("leads_enriched_toutes");
    if (!errToutes && Array.isArray(toutes)) {
      allLeads = toutes as LeadEnriched[];
    } else {
      allLeads = await fetchAllQuery<LeadEnriched>(() =>
        supabase.from("leads_enriched").select("*").order("created_at", { ascending: false }),
      );
    }

    setLeads(allLeads);

    // Follow-up (22/11/2026) : date et motif, colonnes récentes hors vue enrichie
    const { data: fus } = await (supabase as any)
      .from("leads")
      .select("id, follow_up_le, follow_up_motif")
      .eq("status", "follow_up");
    // Heure du follow-up ouvert (08/12/2026)
    // eslint-disable-next-line @typescript-eslint/no-explicit-any -- table follow_ups (08/12/2026) absente des types générés
    const { data: ouverts } = await (supabase as any)
      .from("follow_ups").select("lead_id, prevu_le, heure_precisee").eq("statut", "a_faire").not("lead_id", "is", null);
    const heures = new Map(((ouverts || []) as { lead_id: string; prevu_le: string | null; heure_precisee: boolean }[])
      .filter((o) => o.prevu_le && o.heure_precisee).map((o) => [o.lead_id, dateHeureParis(o.prevu_le!).heure]));
    setFollowUps(new Map(((fus || []) as { id: string; follow_up_le: string; follow_up_motif: string | null }[])
      .map((f) => [f.id, { le: f.follow_up_le, motif: f.follow_up_motif, heure: heures.get(f.id) ?? null }])));

    // Fetch de l'index des contacts à fiches multiples (RPC scopée, bypasse
    // RLS uniquement pour count + date/statut/setter). Permet aux collab
    // intermédiaires de voir le signal de doublon sur leurs propres leads.
    const contactIds = Array.from(
      new Set(allLeads.map((l) => l.contact_id).filter(Boolean) as string[]),
    );
    if (contactIds.length > 0) {
      const { data: indexData } = await (supabase as any).rpc("get_contact_leads_index", {
        p_contact_ids: contactIds,
      });
      setContactLeadsIndex(indexData || {});
    } else {
      setContactLeadsIndex({});
    }

    setLoading(false);
  }, []);

  // Charge en une seule requête tous les utilisateurs susceptibles d'être
  // affectés à un lead (CEO + collabs + apporteurs actifs). Le tri par nom
  // facilite la recherche dans le combobox.
  const fetchAssignables = useCallback(async () => {
    const { data } = await (supabase as any)
      .from("profiles")
      .select("id, full_name, role, collaborateur_level, is_active, is_setter_dm, charte_dm_acceptee_le")
      .in("role", ["ceo", "collaborateur", "apporteur"])
      .eq("is_active", true)
      .order("full_name");
    if (data) {
      setAssignables(
        (data as any[]).map((p) => ({
          id: p.id,
          full_name: p.full_name,
          role: p.role,
          collaborateur_level: p.collaborateur_level,
          is_setter_dm: !!p.is_setter_dm,
          charte_dm_ok: !!p.charte_dm_acceptee_le,
        }))
      );
    }
  }, []);

  useEffect(() => {
    fetchLeads();
    fetchAssignables();
  }, [fetchLeads, fetchAssignables]);

  useEffect(() => {
    const channel = supabase
      .channel("leads-realtime")
      .on("postgres_changes", { event: "*", schema: "public", table: "leads" }, () => fetchLeads())
      .subscribe();
    return () => { supabase.removeChannel(channel); };
  }, [fetchLeads]);

  const handleRefresh = async () => {
    setRefreshing(true);
    await fetchLeads();
    setRefreshing(false);
    toast({ title: "Données actualisées" });
  };

  const handleAssignToMe = async (leadId: string, currentStatus?: string | null) => {
    if (!realUser) return;
    const leadRow = leads.find((l) => l.id === leadId);
    const fromRecycled = !!leadRow && isRecycled(leadRow);
    const updatePayload: Record<string, unknown> = {
      assigned_to: realUser.id,
      assigned_at: new Date().toISOString(),
    };
    const statutCible = statutApresRecyclage(leadRow?.status ?? currentStatus);
    if (fromRecycled) {
      updatePayload.status = statutCible;
      updatePayload.recycled_at = null;
    }
    const { error } = await supabase
      .from("leads")
      .update(updatePayload)
      .eq("id", leadId);

    if (error) {
      toast({ title: "Erreur", description: error.message, variant: "destructive" });
      return;
    }

    await supabase.from("lead_activities").insert({
      lead_id: leadId, user_id: realUser.id, action: "assigned",
      old_value: null, new_value: realUser.id,
      note: fromRecycled ? "Réaffectation depuis recyclage" : null,
    });
    if (fromRecycled && currentStatus !== statutCible) {
      await supabase.from("lead_activities").insert({
        lead_id: leadId, user_id: realUser.id, action: "status_change",
        old_value: currentStatus || null, new_value: statutCible,
        note: "Réinitialisation après auto-affectation depuis recyclage",
      });
    }
    toast({ title: "Lead affecté avec succès" });
    fetchLeads();
  };

  const handleReassign = async (leadId: string, oldAssignedTo: string | null, newUserId: string, currentStatus?: string | null) => {
    if (!realUser) return;
    const leadRow = leads.find((l) => l.id === leadId);
    const fromRecycled = !!leadRow && isRecycled(leadRow);
    const updatePayload: Record<string, unknown> = {
      assigned_to: newUserId,
      assigned_at: new Date().toISOString(),
    };
    const statutCible = statutApresRecyclage(leadRow?.status ?? currentStatus);
    if (fromRecycled) {
      updatePayload.status = statutCible;
      updatePayload.recycled_at = null;
    }
    const { error } = await supabase
      .from("leads")
      .update(updatePayload)
      .eq("id", leadId);

    if (error) {
      toast({ title: "Erreur", description: error.message, variant: "destructive" });
    } else {
      await supabase.from("lead_activities").insert({
        lead_id: leadId, user_id: realUser.id, action: "reassigned",
        old_value: oldAssignedTo, new_value: newUserId,
        note: fromRecycled ? "Réaffectation depuis recyclage" : null,
      });
      if (fromRecycled && currentStatus !== statutCible) {
        await supabase.from("lead_activities").insert({
          lead_id: leadId, user_id: realUser.id, action: "status_change",
          old_value: currentStatus || null, new_value: statutCible,
          note: "Réinitialisation après redistribution depuis recyclage",
        });
      }
      toast({ title: "Lead réassigné avec succès" });
      fetchLeads();
    }
  };

  const handleRelease = async (leadId: string, oldAssignedToName: string | null, oldAssignedTo: string | null) => {
    if (!realUser) return;
    const { error } = await supabase
      .from("leads")
      .update({ assigned_to: null, assigned_at: null, updated_at: new Date().toISOString() })
      .eq("id", leadId);
    if (error) {
      toast({ title: "Erreur", description: error.message, variant: "destructive" });
    } else {
      await supabase.from("lead_activities").insert({
        lead_id: leadId, user_id: realUser.id, action: "unassign",
        old_value: oldAssignedToName || oldAssignedTo, new_value: null,
      });
      toast({ title: "Lead libéré" });
      fetchLeads();
    }
  };

  // Lead Setting DM (16/11/2026) : attribution à un Setter DM par la fonction du serveur
  // (garde le statut DM, refuse un Setter DM sans charte, prévient le Setter DM).
  const handleAttribuerDm = async (ids: string[], setterId: string) => {
    if (ids.length === 0) return;
    setBulkAssigning(true);
    const { data, error } = await (supabase as any).rpc("attribuer_leads_dm", { p_lead_ids: ids, p_setter: setterId });
    setBulkAssigning(false);
    if (error) {
      toast({ title: "Attribution impossible", description: error.message, variant: "destructive" });
      return;
    }
    const n = (data as { attribues?: number } | null)?.attribues ?? 0;
    const nom = settersDm.find((a) => a.id === setterId)?.full_name ?? "le Setter DM";
    toast({ title: n === 0 ? "Rien à attribuer" : `${n} lead${n > 1 ? "s" : ""} attribué${n > 1 ? "s" : ""} à ${nom}` });
    setSelectedIds(new Set());
    fetchLeads();
  };

  // Sortie du Setting DM vers quelqu'un qui n'est pas Setter DM (29/11/2026) : statut « À qualifier ».
  const handleSortieDm = async (ids: string[], versId: string) => {
    if (ids.length === 0) return;
    setBulkAssigning(true);
    const { data, error } = await (supabase as any).rpc("sortir_leads_dm", { p_lead_ids: ids, p_vers: versId });
    setBulkAssigning(false);
    if (error) {
      toast({ title: "Réaffectation impossible", description: error.message, variant: "destructive" });
      return;
    }
    const n = (data as { reaffectes?: number } | null)?.reaffectes ?? 0;
    const ignores = (data as { ignores?: number } | null)?.ignores ?? 0;
    const nom = assignables.find((a) => a.id === versId)?.full_name ?? "cette personne";
    toast({
      title: n === 0 ? "Rien à réaffecter" : `${n} lead${n > 1 ? "s" : ""} réaffecté${n > 1 ? "s" : ""} à ${nom}`,
      description: [
        n > 0 ? `Sorti${n > 1 ? "s" : ""} du Setting DM, statut « À qualifier ».` : null,
        ignores > 0 ? `${ignores} « Perdu définitivement » ignoré${ignores > 1 ? "s" : ""} : seul le CEO peut les rouvrir.` : null,
      ].filter(Boolean).join(" "),
    });
    setSelectedIds(new Set());
    fetchLeads();
  };

  useEffect(() => {
    setPage(0);
    setSelectedIds(new Set());
  }, [dmSegment]);

  const handleBulkAssign = async (newUserId: string) => {
    if (!realUser || selectedIds.size === 0) return;

    const ids = Array.from(selectedIds);
    // Check for leads already assigned to someone else
    const alreadyAssigned = leads
      .filter((l) => ids.includes(l.id!) && l.assigned_to && l.assigned_to !== newUserId)
      .map((l) => ({ id: l.id!, assignedToName: l.assigned_to_name || null }));

    const targetCollab = assignables.find((a) => a.id === newUserId);

    if (alreadyAssigned.length > 0) {
      setBulkConfirm({
        targetUserId: newUserId,
        targetName: targetCollab?.full_name || "Setter",
        allIds: ids,
        alreadyAssigned,
      });
      return;
    }

    await executeBulkAssign(ids, newUserId);
  };

  const executeBulkAssign = async (ids: string[], newUserId: string) => {
    if (!realUser) return;
    setBulkAssigning(true);

    // Capture statuses BEFORE update so we can log the transition per lead
    const leadsBefore = leads.filter((l) => l.id && ids.includes(l.id));

    // Une demande de rappel en attente garde « Rappel demandé » (24/11/2026) :
    // la redistribution ne la remet plus « À qualifier ».
    const maintenant = new Date().toISOString();
    const idsRappel = leadsBefore.filter((l) => statutApresRecyclage(l.status) === STATUT_RAPPEL).map((l) => l.id!);
    const idsQualifier = ids.filter((id) => !idsRappel.includes(id));
    let error: { message: string } | null = null;
    if (idsQualifier.length > 0) {
      ({ error } = await supabase
        .from("leads")
        .update({ assigned_to: newUserId, assigned_at: maintenant, status: "a_qualifier", recycled_at: null })
        .in("id", idsQualifier));
    }
    if (!error && idsRappel.length > 0) {
      ({ error } = await supabase
        .from("leads")
        .update({ assigned_to: newUserId, assigned_at: maintenant, recycled_at: null })
        .in("id", idsRappel));
    }

    if (error) {
      toast({ title: "Erreur", description: error.message, variant: "destructive" });
    } else {
      const activities: any[] = [];
      for (const l of leadsBefore) {
        activities.push({
          lead_id: l.id, user_id: realUser.id, action: "reassigned",
          old_value: l.assigned_to || null, new_value: newUserId,
          note: "Affectation en masse depuis recyclage",
        });
        // Log the status transition if it actually changes
        if (l.status && l.status !== statutApresRecyclage(l.status)) {
          activities.push({
            lead_id: l.id, user_id: realUser.id, action: "status_change",
            old_value: l.status, new_value: statutApresRecyclage(l.status),
            note: "Réinitialisation après redistribution depuis recyclage",
          });
        }
      }
      await supabase.from("lead_activities").insert(activities);
      toast({ title: `${ids.length} leads affectés avec succès` });
      setSelectedIds(new Set());
      fetchLeads();
    }
    setBulkAssigning(false);
    setBulkConfirm(null);
  };

  // Recyclage manuel (CEO et Sabrina) — système indépendant du cron et du recyclage instantané "pas_de_reponse"
  const handleManualRecycle = async (ids: string[], reason: string) => {
    if (!realUser || ids.length === 0) return;
    setRecyclingBulk(true);
    try {
      const { data, error } = await (supabase as any).rpc("manual_recycle_leads", {
        p_lead_ids: ids,
        p_reason: reason.trim() || null,
      });
      if (error) throw new Error(error.message);
      const recycledCount = (data as any)?.recycled_count ?? ids.length;
      const ignoresDm = (data as any)?.ignores_dm ?? 0;
      toast({
        title: `${recycledCount} lead${recycledCount > 1 ? "s" : ""} envoyé${recycledCount > 1 ? "s" : ""} dans À recycler`,
        description: ignoresDm > 0
          ? `${ignoresDm} lead${ignoresDm > 1 ? "s" : ""} du Setting DM ignoré${ignoresDm > 1 ? "s" : ""} : utilise « Réaffecter » pour les confier à quelqu'un.`
          : undefined,
      });
      setSelectedIds(new Set());
      setRecycleDialog(null);
      setRecycleReason("");
      fetchLeads();
    } catch (err: any) {
      toast({ title: "Erreur", description: err?.message || "Recyclage impossible", variant: "destructive" });
    } finally {
      setRecyclingBulk(false);
    }
  };

  const isCeo = user?.role === "ceo";
  // Scoring (lettre A-D, note /100) : CEO, agence et coachs (11/12/2026).
  const voitScoring = peutVoirScoring(user);
  // Délégation d'affectation : CEO ou collaborateur avec can_assign_leads = true
  // (cf. fonction SQL can_assign_leads_now). Donne les mêmes pouvoirs d'affectation
  // que le CEO sur la liste leads, sans pour autant donner les autres droits CEO.
  const canAssign = isCeo || user?.can_assign_leads === true;

  // Scoped leads: les délégués d'affectation (CEO + can_assign_leads) voient
  // tous les leads ; les autres collaborateurs ne voient que les leurs.
  const scopedLeads = useMemo(() => {
    if (canAssign) return leads;
    if (!user) return [];
    return leads.filter(l => l.assigned_to === user.id);
  }, [leads, user, canAssign]);

  // Counts
  const myLeadsCount = useMemo(() => {
    if (!user) return 0;
    return leads.filter(l => l.assigned_to === user.id).length;
  }, [leads, user]);

  const counts = useMemo(() => {
    // File « À affecter » : leads non affectés, hors recyclés et hors statuts
    // terminaux. Séparée en Ads vs Organique (tout ce qui n'est pas Ads).
    const aAffecter = leads.filter((l) =>
      !l.assigned_to
      && !l.recycled_at
      && !["call_booke", "renvoi_pole_vente", "close", "perdu"].includes(l.status || "")
      && !estStatutDm(l.status)
    );
    const aAffecterAds = aAffecter.filter(leadAds).length;
    const dmAAttribuer = leads.filter((l) => l.status === "dm_a_contacter" && !l.assigned_to).length;
    const dmChezSetters = leads.filter((l) => !!l.dm_depuis && !!l.assigned_to).length;
    return {
      total: scopedLeads.length,
      aQualifier: scopedLeads.filter((l) => l.status === "a_qualifier").length,
      a_affecter: aAffecter.length,
      a_affecter_ads: aAffecterAds,
      a_affecter_organique: aAffecter.length - aAffecterAds,
      a_recycler: leads.filter((l) => isRecycled(l)).length,
      call_booke: scopedLeads.filter((l) => l.status === "call_booke").length,
      mes_leads: myLeadsCount,
      follow_up: scopedLeads.filter((l) => l.status === "follow_up").length,
      follow_up_retard: scopedLeads.filter((l) => l.status === "follow_up" && (followUps.get(l.id!)?.le || "9999") < aujourdhuiParis()).length,
      dm_a_attribuer: dmAAttribuer,
      dm_chez_setters: dmChezSetters,
    };
  }, [scopedLeads, leads, myLeadsCount, leadAds, followUps]);

  // « Rappel demandé » (24/11/2026) : personnes qui ont demandé un appel au formulaire
  // de rendez-vous. Bandeau en haut de page tant qu'il en reste : les siennes pour un
  // setter, toutes pour qui répartit les leads.
  const rappelsDemandes = useMemo(
    () => leads.filter((l) => l.status === STATUT_RAPPEL && (canAssign || l.assigned_to === user?.id)),
    [leads, canAssign, user?.id],
  );

  // Groupes de sources affichés dans le popover « Sources ». Sur « À affecter »,
  // on ne montre que le groupe du sous-onglet actif (Ads ou Organique) pour
  // éviter un état de filtre incohérent avec le sous-onglet.
  // Seules les sources actives sont proposées (gérées dans « Gérer les sources »).
  const sourceGroupsForFilter = useMemo(() => {
    const actifs = (canaux ?? []).filter((c) => c.actif);
    return GROUPES.filter((g) => tab !== "a_affecter" || (aAffecterSegment === "ads" ? g.cle === "ads" : g.cle !== "ads"))
      .map((g) => ({ label: g.nom, sources: actifs.filter((c) => c.groupe === g.cle).map((c) => c.cle) }))
      .filter((g) => g.sources.length > 0);
  }, [tab, aAffecterSegment, canaux]);

  // Filtered leads (avant le sous-filtre d'étape de relance)
  const leadsAvantEtape = useMemo(() => {
    let result: LeadEnriched[];

    if (tab === "a_affecter") {
      // Tous les leads non affectés (hors file recyclés), puis split par
      // sous-onglet : Ads vs Organique (tout ce qui n'est pas Ads).
      result = leads.filter((l) =>
        !l.assigned_to
        && !l.recycled_at
        && !["call_booke", "renvoi_pole_vente", "close", "perdu"].includes(l.status || "")
        && !estStatutDm(l.status)
      );
      result = result.filter((l) =>
        aAffecterSegment === "ads" ? leadAds(l) : !leadAds(l),
      );
    } else if (tab === "a_recycler") {
      // Logical "À recycler" queue: unassigned leads with recycled_at set
      result = leads.filter((l) => isRecycled(l));
    } else if (tab === "lead_setting_dm") {
      // Lead Setting DM (16/11/2026) : à attribuer, ou déjà chez un Setter DM
      result = dmSegment === "a_attribuer"
        ? leads.filter((l) => l.status === "dm_a_contacter" && !l.assigned_to)
        : leads.filter((l) => !!l.dm_depuis && !!l.assigned_to);
    } else if (tab === "follow_up") {
      // Follow-up : les leads à recontacter à une date précise, de la personne (ou de tous pour le CEO)
      result = scopedLeads.filter((l) => l.status === "follow_up");
    } else if (tab === "mes_leads") {
      result = user ? leads.filter((l) => l.assigned_to === user.id) : [];
    } else {
      // "tous" — scoped for collaborateurs
      result = scopedLeads;
    }

    if (statusFilter !== "all") result = result.filter((l) => l.status === statusFilter);
    if (prioriteFilter !== "all")
      result = result.filter((l) => (prioriteFilter === "non_score" ? !l.quiz_priorite : l.quiz_priorite === prioriteFilter));
    if (sourceFilter.length > 0) result = result.filter((l) => !!l.canal && sourceFilter.includes(l.canal));
    if (tunnelFilter.length > 0) result = result.filter((l) => !!l.tunnel && tunnelFilter.includes(l.tunnel));
    if (zoneFilter !== "all")
      result = result.filter((l) => estHorsZone(l.raw_phone || l.contact_phone) === (zoneFilter === "hors_zone"));
    if (collabFilter !== "all") result = result.filter((l) => l.assigned_to === collabFilter);
    if (apporteurFilter !== "all") result = result.filter((l) => l.apporteur_id === apporteurFilter);

    if (dateRange?.from && dateRange?.to) {
      const fromKey = dateToYMD(dateRange.from);
      const toKey = dateToYMD(dateRange.to);
      result = result.filter((l) => {
        if (!l.created_at) return false;
        const leadKey = getDateKey(l.created_at, userTz);
        return leadKey >= fromKey && leadKey <= toKey;
      });
    }

    if (search.trim()) {
      const q = search.toLowerCase();
      result = result.filter((l) =>
        l.raw_full_name?.toLowerCase().includes(q) ||
        l.contact_full_name?.toLowerCase().includes(q) ||
        l.raw_email?.toLowerCase().includes(q) ||
        l.contact_email?.toLowerCase().includes(q) ||
        anyPhoneMatches([l.raw_phone, l.contact_phone], search)
      );
    }

    return result;
  }, [leads, scopedLeads, tab, aAffecterSegment, dmSegment, statusFilter, prioriteFilter, sourceFilter, tunnelFilter, zoneFilter, collabFilter, apporteurFilter, search, dateRange, userTz, user, leadAds]);

  // Nombre de leads à chaque étape de relance, pour le sous-filtre
  const nbParEtape = useMemo(() => {
    const n: Record<number, number> = { 1: 0, 2: 0, 3: 0, 4: 0, 5: 0, 6: 0 };
    for (const l of leadsAvantEtape) {
      const e = etapeRelance(l);
      if (e) n[e] += 1;
    }
    return n;
  }, [leadsAvantEtape]);

  const filteredLeads = useMemo(() => {
    const liste =
      statusFilter === STATUT_RELANCE && relanceFilter !== "all"
        ? leadsAvantEtape.filter((l) => etapeRelance(l) === Number(relanceFilter))
        : leadsAvantEtape;
    // Les leads arrivent du plus récent au plus ancien : seul l'ordre d'appel re-trie.
    const jeuVenEnTete = !!reglagesScoring?.jeu_ven_tri;
    if (tab === "follow_up") {
      return [...liste].sort((a, b) => (followUps.get(a.id!)?.le || "9999").localeCompare(followUps.get(b.id!)?.le || "9999"));
    }
    if (tri === "file") return [...liste].sort((a, b) => comparerFileArrivee(a, b));
    if (tri === "anciens") return [...liste].reverse();
    if (tri === "priorite" && voitScoring) return [...liste].sort((a, b) => comparerOrdreAppel(a, b, jeuVenEnTete));
    return liste;
  }, [leadsAvantEtape, statusFilter, relanceFilter, tri, reglagesScoring, tab, followUps, voitScoring]);

  useEffect(() => {
    if (statusFilter !== STATUT_RELANCE) setRelanceFilter("all");
  }, [statusFilter]);

  useEffect(() => {
    setPage(0);
    setSelectedIds(new Set());
    setAAffecterSegment("ads");
    setDmSegment("a_attribuer");
    setTri(triParDefaut(tab));
    setSourceFilter([]);
    setCollabFilter("all");
    setApporteurFilter("all");
    setDateRange(undefined);
  }, [tab]);

  // Changement de sous-onglet Ads/Organique : on remet à zéro l'affinage par
  // source et la pagination (le sous-onglet gère déjà la séparation).
  useEffect(() => {
    setPage(0);
    setSelectedIds(new Set());
    setSourceFilter([]);
  }, [aAffecterSegment]);

  useEffect(() => { setPage(0); }, [statusFilter, relanceFilter, prioriteFilter, tri, sourceFilter.length, tunnelFilter.length, zoneFilter, search, collabFilter, apporteurFilter, dateRange]);

  const totalPages = Math.max(1, Math.ceil(filteredLeads.length / PAGE_SIZE));
  const paginatedLeads = useMemo(
    () => filteredLeads.slice(page * PAGE_SIZE, (page + 1) * PAGE_SIZE),
    [filteredLeads, page]
  );

  const emptyMessage = () => {
    if (tab === "a_affecter") {
      const segLabel = aAffecterSegment === "ads" ? "Ads" : "organiques";
      return (
        <div className="flex flex-col items-center justify-center py-16 text-center">
          <PartyPopper className="h-12 w-12 text-primary mb-4" />
          <p className="text-lg font-semibold text-foreground">
            Tous les leads {segLabel} sont affectés !
          </p>
          <p className="text-sm text-muted-foreground mt-1">
            {aAffecterSegment === "ads"
              ? "Pense à traiter aussi l'onglet « Organique »."
              : "Pense à vérifier l'onglet « Ads »."}
          </p>
        </div>
      );
    }
    if (tab === "lead_setting_dm") {
      return (
        <div className="flex flex-col items-center justify-center py-16 text-center">
          <MessageCircle className="h-12 w-12 text-muted-foreground mb-4" />
          <p className="text-lg font-semibold text-foreground">
            {dmSegment === "a_attribuer" ? "Aucun lead à attribuer" : "Aucun lead chez les Setters DM"}
          </p>
          <p className="text-sm text-muted-foreground mt-1">
            Un lead de publicité arrive ici quand un setter intermédiaire le met en « Perdu », ou après la Relance 6.
          </p>
        </div>
      );
    }
    if (tab === "mes_leads") {
      return (
        <div className="flex flex-col items-center justify-center py-16 text-center">
          <Inbox className="h-12 w-12 text-muted-foreground mb-4" />
          <p className="text-lg font-semibold text-foreground">Aucun lead assigné</p>
          <p className="text-sm text-muted-foreground mt-1">Va dans "À affecter" pour en prendre.</p>
        </div>
      );
    }
    return (
      <div className="flex flex-col items-center justify-center py-16 text-center">
        <Inbox className="h-12 w-12 text-muted-foreground mb-4" />
        <p className="text-lg font-semibold text-foreground">Aucun lead pour le moment.</p>
      </div>
    );
  };

  const formatShortDate = (dateStr: string | null) => {
    if (!dateStr) return "—";
    return new Date(dateStr).toLocaleDateString("fr-FR", {
      timeZone: userTz,
      day: "numeric",
      month: "short",
    });
  };

  const formatHeure = (dateStr: string) =>
    new Date(dateStr).toLocaleTimeString("fr-FR", { timeZone: userTz, hour: "2-digit", minute: "2-digit" }).replace(":", "h");

  const formatRangeLabel = (d: Date): string =>
    d.toLocaleDateString("fr-FR", { day: "numeric", month: "short" });

  return (
    <div className="space-y-4">
      {/* Top bar: KPIs + actions */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2 flex-wrap">
          <div className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-card border border-border">
            <Users className="h-3.5 w-3.5 text-muted-foreground" />
            <span className="text-sm font-bold text-foreground">{filteredLeads.length}</span>
            <span className="text-xs text-muted-foreground">résultats</span>
          </div>
          <div className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-card border border-border">
            <span className="text-sm font-bold text-foreground">{counts.aQualifier}</span>
            <span className="text-xs text-muted-foreground">à qualifier</span>
          </div>
          <div className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-card border border-orange-500/30">
            <UserPlus className="h-3.5 w-3.5 text-orange-400" />
            <span className="text-sm font-bold text-foreground">{counts.a_affecter_ads}</span>
            <span className="text-xs text-muted-foreground">ads</span>
            <span className="text-xs text-muted-foreground/40">·</span>
            <span className="text-sm font-bold text-foreground">{counts.a_affecter_organique}</span>
            <span className="text-xs text-muted-foreground">organiques à affecter</span>
          </div>
          <div className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-card border border-border">
            <Phone className="h-3.5 w-3.5 text-blue-400" />
            <span className="text-sm font-bold text-foreground">{counts.call_booke}</span>
            <span className="text-xs text-muted-foreground">call booké</span>
          </div>
        </div>
        <div className="flex items-center gap-2">
          {user?.can_add_instagram_leads && (
            <Button size="sm" onClick={() => setIgFormOpen(true)} className="bg-gradient-to-r from-gold-400 to-gold-600 text-primary-foreground text-xs gap-1.5">
              <Instagram className="h-3.5 w-3.5" />
              Lead IG
            </Button>
          )}
          {user?.is_also_apporteur && (
            <Button size="sm" variant="outline" onClick={() => setApporteurFormOpen(true)} className="text-xs gap-1.5 border-blue-500/40 text-blue-400 hover:bg-blue-500/10">
              <UserPlus className="h-3.5 w-3.5" />
              Apporter
            </Button>
          )}
          <Button variant="ghost" size="icon" className="h-8 w-8" onClick={handleRefresh} disabled={refreshing} title="Actualiser">
            <RefreshCw className={`h-4 w-4 ${refreshing ? "animate-spin" : ""}`} />
          </Button>
        </div>
      </div>

      {/* Tabs + search row */}
      <div className="flex flex-wrap items-center gap-2">
        <div className="flex items-center bg-card border border-border rounded-lg p-0.5">
          {(canAssign
            ? CEO_TABS
            : isIntermediaire
              ? COLLAB_INTERMEDIAIRE_TABS
              : COLLAB_CONFIRME_TABS
          ).map((t) => (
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
              {t.value === "a_affecter"
                ? ` (${aAffecterSegment === "ads" ? counts.a_affecter_ads : counts.a_affecter_organique})`
                : t.value === "a_recycler" ? ` (${counts.a_recycler})`
                : t.value === "lead_setting_dm" ? ` (${counts.dm_a_attribuer})`
                : t.value === "mes_leads" ? ` (${counts.mes_leads})`
                : t.value === "follow_up" ? ` (${counts.follow_up}${counts.follow_up_retard ? ` · ${counts.follow_up_retard} en retard` : ""})`
                : t.value === "tous" ? ` (${counts.total})`
                : ""}
            </button>
          ))}
        </div>

        <div className="relative flex-1 min-w-[200px]">
          <Search className="absolute left-2.5 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-muted-foreground" />
          <Input
            placeholder="Rechercher par nom, email, téléphone..."
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            className="pl-8 h-8 text-xs bg-card"
          />
        </div>
      </div>

      {rappelsDemandes.length > 0 && !(statusFilter === STATUT_RAPPEL && tab === (canAssign ? "tous" : "mes_leads")) && (
        <button
          type="button"
          data-testid="bandeau-rappels"
          onClick={() => { setTab(canAssign ? "tous" : "mes_leads"); setStatusFilter(STATUT_RAPPEL); }}
          className="flex w-full items-center gap-3 rounded-lg border border-rose-400/60 bg-rose-500/15 px-4 py-2.5 text-left hover:bg-rose-500/25 transition-colors"
        >
          <PhoneCall className="h-4 w-4 shrink-0 text-rose-300" />
          <span className="text-sm text-rose-100">
            <strong>
              {rappelsDemandes.length} {rappelsDemandes.length > 1 ? "personnes ont demandé" : "personne a demandé"} à être rappelée{rappelsDemandes.length > 1 ? "s" : ""}
            </strong>{" "}
            au formulaire de rendez-vous : à appeler en priorité.
          </span>
          <span className="ml-auto text-xs font-medium text-rose-200 underline underline-offset-2">Voir la liste</span>
        </button>
      )}

      {/* Sous-onglets Ads / Organique — uniquement sur « À affecter ».
          Le sous-onglet fait la séparation principale ; le filtre « Sources »
          ci-dessous reste un affinage optionnel à l'intérieur du segment. */}
      {tab === "a_affecter" && (
        <div className="flex items-center gap-2 flex-wrap">
          <span className="text-xs text-muted-foreground">Type de leads :</span>
          <div className="flex items-center bg-card border border-border rounded-lg p-0.5">
            {([
              { id: "ads", label: "Ads", count: counts.a_affecter_ads },
              { id: "organique", label: "Organique", count: counts.a_affecter_organique },
            ] as const).map((s) => (
              <button
                key={s.id}
                onClick={() => setAAffecterSegment(s.id)}
                className={`px-3 py-1.5 rounded-md text-xs font-medium transition-colors ${
                  aAffecterSegment === s.id
                    ? "gradient-primary text-primary-foreground"
                    : "text-muted-foreground hover:text-foreground"
                }`}
              >
                {s.label} ({s.count})
              </button>
            ))}
          </div>
        </div>
      )}

      {/* Sous-onglets de « Lead Setting DM » (16/11/2026) */}
      {tab === "lead_setting_dm" && (
        <div className="flex items-center gap-2 flex-wrap">
          <div className="flex items-center bg-card border border-border rounded-lg p-0.5">
            {([
              { id: "a_attribuer", label: "À attribuer", count: counts.dm_a_attribuer },
              { id: "chez_dm", label: "Chez les Setters DM", count: counts.dm_chez_setters },
            ] as const).map((s) => (
              <button
                key={s.id}
                onClick={() => setDmSegment(s.id)}
                className={`px-3 py-1.5 rounded-md text-xs font-medium transition-colors ${
                  dmSegment === s.id
                    ? "gradient-primary text-primary-foreground"
                    : "text-muted-foreground hover:text-foreground"
                }`}
              >
                {s.label} ({s.count})
              </button>
            ))}
          </div>
          <span className="text-xs text-muted-foreground">
            Leads de publicité perdus par un setter : coche-les puis « Réaffecter ». Un Setter DM les relance par message ; toute autre personne les reprend en « À qualifier ».
            {settersDm.length === 0 && " Aucun Setter DM pour l'instant : coche la case « Setter DM » d'un apporteur dans Équipe."}
          </span>
        </div>
      )}

      {/* Filters row */}
      <div className="flex flex-wrap items-center gap-2">
        <Popover>
          <PopoverTrigger asChild>
            <Button variant="outline" size="sm" className="h-7 text-xs bg-card gap-1.5 justify-between">
              {sourceFilter.length === 0 ? "Sources" : `${sourceFilter.length} source${sourceFilter.length > 1 ? "s" : ""}`}
              <ChevronDown className="h-3 w-3 opacity-50" />
            </Button>
          </PopoverTrigger>
          <PopoverContent className="w-[250px] p-2" align="start">
            <div className="space-y-3">
              {sourceGroupsForFilter.map((group) => {
                const groupSources = group.sources as readonly string[];
                const selectedInGroup = groupSources.filter((s) => sourceFilter.includes(s));
                const allSelected = selectedInGroup.length === groupSources.length;
                const someSelected = selectedInGroup.length > 0 && !allSelected;

                return (
                  <div key={group.label}>
                    <button
                      className="flex items-center gap-2 w-full text-left px-2 py-1.5 rounded-md hover:bg-secondary/60 transition-colors"
                      onClick={() => {
                        if (allSelected) {
                          setSourceFilter((prev) => prev.filter((s) => !groupSources.includes(s)));
                        } else {
                          setSourceFilter((prev) => [
                            ...prev.filter((s) => !groupSources.includes(s)),
                            ...groupSources,
                          ]);
                        }
                      }}
                    >
                      <Checkbox
                        checked={allSelected ? true : someSelected ? "indeterminate" : false}
                        className="pointer-events-none"
                      />
                      <span className="text-xs font-semibold text-foreground">{group.label}</span>
                    </button>
                    <div className="ml-4 mt-1 space-y-0.5">
                      {groupSources.map((srcKey) => {
                        const isSelected = sourceFilter.includes(srcKey);
                        const cfg = canaux?.find((c) => c.cle === srcKey);
                        if (!cfg) return null;
                        return (
                          <button
                            key={srcKey}
                            className="flex items-center gap-2 w-full text-left px-2 py-1 rounded-md hover:bg-secondary/40 transition-colors"
                            onClick={() => {
                              setSourceFilter((prev) =>
                                isSelected ? prev.filter((v) => v !== srcKey) : [...prev, srcKey]
                              );
                            }}
                          >
                            <Checkbox checked={isSelected} className="pointer-events-none" />
                            <span className="text-xs text-muted-foreground">{cfg.libelle}</span>
                          </button>
                        );
                      })}
                    </div>
                  </div>
                );
              })}
            </div>
            {sourceFilter.length > 0 && (
              <div className="border-t border-border mt-2 pt-2">
                <Button variant="ghost" size="sm" className="w-full text-xs" onClick={() => setSourceFilter([])}>
                  Réinitialiser
                </Button>
              </div>
            )}
          </PopoverContent>
        </Popover>

        <Popover>
          <PopoverTrigger asChild>
            <Button variant="outline" size="sm" className="h-7 text-xs bg-card gap-1.5 justify-between" data-testid="filtre-tunnels">
              {tunnelFilter.length === 0 ? "Tunnels" : `${tunnelFilter.length} tunnel${tunnelFilter.length > 1 ? "s" : ""}`}
              <ChevronDown className="h-3 w-3 opacity-50" />
            </Button>
          </PopoverTrigger>
          <PopoverContent className="w-[250px] p-2" align="start">
            <div className="space-y-0.5">
              {(tunnels ?? []).filter((t) => t.actif).map((t) => {
                const choisi = tunnelFilter.includes(t.cle);
                return (
                  <button
                    key={t.cle}
                    className="flex items-center gap-2 w-full text-left px-2 py-1 rounded-md hover:bg-secondary/40 transition-colors"
                    onClick={() => setTunnelFilter((prev) => (choisi ? prev.filter((v) => v !== t.cle) : [...prev, t.cle]))}
                  >
                    <Checkbox checked={choisi} className="pointer-events-none" />
                    <span className="text-xs text-muted-foreground">{t.libelle}</span>
                  </button>
                );
              })}
            </div>
            {tunnelFilter.length > 0 && (
              <div className="border-t border-border mt-2 pt-2">
                <Button variant="ghost" size="sm" className="w-full text-xs" onClick={() => setTunnelFilter([])}>
                  Réinitialiser
                </Button>
              </div>
            )}
          </PopoverContent>
        </Popover>

        {isCeo && (
          <Button variant="ghost" size="sm" className="h-7 text-xs text-muted-foreground gap-1.5" onClick={() => setGestionSources(true)} data-testid="gerer-sources">
            <Settings2 className="h-3.5 w-3.5" /> Gérer les sources
          </Button>
        )}

        <Popover>
          <PopoverTrigger asChild>
            <Button variant="outline" size="sm" className="h-7 text-xs bg-card gap-1.5">
              <CalendarRange className="h-3.5 w-3.5" />
              {dateRange?.from && dateRange?.to
                ? `${formatRangeLabel(dateRange.from)} – ${formatRangeLabel(dateRange.to)}`
                : "Période"}
            </Button>
          </PopoverTrigger>
          <PopoverContent className="w-auto p-0" align="start">
            <Calendar
              mode="range"
              selected={dateRange}
              onSelect={setDateRange}
              numberOfMonths={1}
              locale={fr}
              weekStartsOn={1}
            />
            {(dateRange?.from || dateRange?.to) && (
              <div className="border-t border-border p-2">
                <Button
                  variant="ghost"
                  size="sm"
                  className="w-full text-xs"
                  onClick={() => setDateRange(undefined)}
                >
                  Effacer la période
                </Button>
              </div>
            )}
          </PopoverContent>
        </Popover>

        <Select value={statusFilter} onValueChange={setStatusFilter}>
          <SelectTrigger className="w-[140px] h-7 text-xs bg-card">
            <SelectValue placeholder="Statut" />
          </SelectTrigger>
          <SelectContent>
            {STATUS_FILTER_OPTIONS.map((s) => (
              <SelectItem key={s.value} value={s.value}>
                {s.value === "all" ? "Statut : Tous" : s.label}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>

        {voitScoring && (
        <Select value={prioriteFilter} onValueChange={setPrioriteFilter}>
          <SelectTrigger className="w-[150px] h-7 text-xs bg-card" data-testid="filtre-priorite">
            <SelectValue placeholder="Priorité" />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="all">Priorité : Toutes</SelectItem>
            {(["A", "B", "C", "D"] as Priorite[]).map((p) => (
              <SelectItem key={p} value={p}>{p} — {PRIORITE_LABELS[p]}</SelectItem>
            ))}
            <SelectItem value="non_score">Non scoré</SelectItem>
          </SelectContent>
        </Select>
        )}

        <Select value={zoneFilter} onValueChange={(v) => setZoneFilter(v as typeof zoneFilter)}>
          <SelectTrigger className="w-[150px] h-7 text-xs bg-card" data-testid="filtre-zone">
            <SelectValue placeholder="Zone" />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="all">Zone : Toutes</SelectItem>
            <SelectItem value="cible">France / Belgique</SelectItem>
            <SelectItem value="hors_zone">Hors zone</SelectItem>
          </SelectContent>
        </Select>

        <Select value={tri} onValueChange={setTri}>
          <SelectTrigger className="min-w-[170px] w-auto h-7 text-xs bg-card" data-testid="tri-leads">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {fileDeTravail(tab) && <SelectItem value="file">Tri : à traiter, anciens en haut</SelectItem>}
            {!fileDeTravail(tab) && <SelectItem value="anciens">Tri : plus anciens</SelectItem>}
            <SelectItem value="recents">Tri : plus récents</SelectItem>
            {voitScoring && <SelectItem value="priorite">Tri : priorité A-D</SelectItem>}
          </SelectContent>
        </Select>

        {statusFilter === STATUT_RELANCE && (
          <Select value={relanceFilter} onValueChange={setRelanceFilter}>
            <SelectTrigger className="min-w-[150px] w-auto h-7 text-xs bg-card" data-testid="filtre-etape-relance">
              <SelectValue placeholder="Étape" />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all">Étape : toutes ({Object.values(nbParEtape).reduce((a, b) => a + b, 0)})</SelectItem>
              {Array.from({ length: RELANCES_MAX }, (_, i) => i + 1).map((e) => (
                <SelectItem key={e} value={String(e)}>
                  Relance {e}{e > 3 ? " · 2ᵉ passage" : ""} ({nbParEtape[e]})
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        )}

        {canAssign && (
          <>
            <Select value={collabFilter} onValueChange={setCollabFilter}>
              <SelectTrigger className="w-[150px] h-7 text-xs bg-card">
                <SelectValue placeholder="Collaborateur" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all">Collab : Tous</SelectItem>
                {collaborateurs.map((c) => (
                  <SelectItem key={c.id} value={c.id}>{c.full_name}</SelectItem>
                ))}
              </SelectContent>
            </Select>

            <Select value={apporteurFilter} onValueChange={setApporteurFilter}>
              <SelectTrigger className="w-[150px] h-7 text-xs bg-card">
                <SelectValue placeholder="Apporteur" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all">Apporteur : Tous</SelectItem>
                {apporteurs.map((a) => (
                  <SelectItem key={a.id} value={a.id}>{a.full_name}</SelectItem>
                ))}
              </SelectContent>
            </Select>
          </>
        )}

        {(statusFilter !== "all" || prioriteFilter !== "all" || collabFilter !== "all" || apporteurFilter !== "all" || sourceFilter.length > 0 || tunnelFilter.length > 0 || zoneFilter !== "all" || dateRange?.from) && (
          <Button
            variant="ghost"
            size="sm"
            className="h-7 text-xs text-muted-foreground"
            onClick={() => {
              setStatusFilter("all");
              setPrioriteFilter("all");
              setCollabFilter("all");
              setApporteurFilter("all");
              setSourceFilter([]);
              setTunnelFilter([]);
              setZoneFilter("all");
              setDateRange(undefined);
            }}
          >
            Réinitialiser
          </Button>
        )}
      </div>

      {/* Table */}
      {loading ? (
        <div className="flex items-center justify-center py-16">
          <RefreshCw className="h-6 w-6 animate-spin text-muted-foreground" />
        </div>
      ) : filteredLeads.length === 0 ? (
        emptyMessage()
      ) : (
        <>
          {/* Bulk action bar */}
          {canAssign && selectedIds.size > 0 && (
            <div className="flex items-center gap-3 px-4 py-2.5 rounded-lg bg-primary/10 border border-primary/20">
              <CheckSquare className="h-4 w-4 text-primary" />
              <span className="text-sm font-medium text-foreground">{selectedIds.size} lead{selectedIds.size > 1 ? "s" : ""} sélectionné{selectedIds.size > 1 ? "s" : ""}</span>
              {tab === "lead_setting_dm" ? (
                <ReaffecterDmCombobox
                  assignables={assignables}
                  onSetterDm={(id) => handleAttribuerDm(Array.from(selectedIds), id)}
                  onSortie={(id) => handleSortieDm(Array.from(selectedIds), id)}
                  triggerNode={
                    <Button size="sm" className="gap-1.5 text-xs" disabled={bulkAssigning}>
                      <UserPlus className="h-3.5 w-3.5" />
                      Réaffecter
                      <ChevronDown className="h-3 w-3" />
                    </Button>
                  }
                />
              ) : tab === "a_recycler" ? (
                <AssigneeCombobox
                  assignees={assignables}
                  onSelect={handleBulkAssign}
                  searchPlaceholder="Rechercher un setter..."
                  triggerNode={
                    <Button size="sm" className="gap-1.5 text-xs" disabled={bulkAssigning}>
                      <UserPlus className="h-3.5 w-3.5" />
                      Affecter en masse
                      <ChevronDown className="h-3 w-3" />
                    </Button>
                  }
                />
              ) : (
                <Button
                  size="sm"
                  className="gap-1.5 text-xs bg-amber-500 hover:bg-amber-600 text-white border-0"
                  onClick={() => setRecycleDialog({ ids: Array.from(selectedIds) })}
                  disabled={recyclingBulk}
                >
                  <Recycle className="h-3.5 w-3.5" />
                  Envoyer dans À recycler
                </Button>
              )}
              <Button size="sm" variant="ghost" className="text-xs text-muted-foreground" onClick={() => setSelectedIds(new Set())}>
                Désélectionner
              </Button>
            </div>
          )}

          <div className="rounded-lg border border-border/50 overflow-hidden">
            <Table>
              <TableHeader>
                <TableRow className="border-border hover:bg-transparent">
                  {canAssign && (
                    <TableHead className="w-[40px]">
                      <input
                        type="checkbox"
                        className="rounded border-border"
                        checked={paginatedLeads.length > 0 && paginatedLeads.every((l) => selectedIds.has(l.id!))}
                        onChange={(e) => {
                          const next = new Set(selectedIds);
                          paginatedLeads.forEach((l) => {
                            if (e.target.checked) next.add(l.id!);
                            else next.delete(l.id!);
                          });
                          setSelectedIds(next);
                        }}
                      />
                    </TableHead>
                  )}
                  <TableHead className="w-[220px]">Contact</TableHead>
                  <TableHead>Source</TableHead>
                  <TableHead className="w-[170px]">{voitScoring ? "Priorité" : "Questionnaire"}</TableHead>
                  <TableHead className="w-[40px] text-center" title="Le lead a réservé un appel Calendly de lui-même">📞</TableHead>
                  <TableHead>Apporteur</TableHead>
                  <TableHead>Statut</TableHead>
                  <TableHead className="w-[140px]">Setter</TableHead>
                  <TableHead className="w-[80px]">Date</TableHead>
                  <TableHead className="w-[70px]">Actions</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {paginatedLeads.map((lead) => (
                  <TableRow key={lead.id} className={`border-border hover:bg-secondary/50 transition-colors ${selectedIds.has(lead.id!) ? "bg-primary/5" : ""}`}>
                    {canAssign && (
                      <TableCell>
                        <input
                          type="checkbox"
                          className="rounded border-border"
                          checked={selectedIds.has(lead.id!)}
                          onChange={(e) => {
                            const next = new Set(selectedIds);
                            if (e.target.checked) next.add(lead.id!);
                            else next.delete(lead.id!);
                            setSelectedIds(next);
                          }}
                        />
                      </TableCell>
                    )}
                    {/* Contact */}
                    <TableCell>
                      {/* Largeur bornée (10/11/2026) : un nom de 8 000 caractères élargissait tout le
                          tableau et poussait « M'affecter » hors de l'écran. */}
                      <div className="min-w-0 max-w-[240px]">
                        <p className="font-semibold text-foreground text-sm truncate" title={lead.raw_full_name || lead.contact_full_name || undefined}>{lead.raw_full_name || lead.contact_full_name || "—"}</p>
                        {/* Badge "fiches multiples" : ce contact a plusieurs leads,
                            certains peut-être traités par d'autres setters. Clic =
                            ouvre la timeline complète du contact (ContactSheet). */}
                        {(() => {
                          if (!lead.contact_id) return null;
                          const entry = contactLeadsIndex[lead.contact_id];
                          if (!entry || entry.count <= 1) return null;
                          const others = entry.leads.filter((sib) => sib.id !== lead.id);
                          const tooltipLines = others.map((o) => {
                            const d = new Date(o.created_at).toLocaleDateString("fr-FR");
                            const status = LEAD_STATUS_LABELS[o.status] || o.status;
                            const setter = o.setter_name ? ` (${o.setter_name})` : "";
                            return `${d} → ${status}${setter}`;
                          });
                          const tooltip = `Ce contact a ${entry.count} fiches lead.\nClique pour voir l'historique complet.\n\nAutres fiches :\n${tooltipLines.join("\n")}`;
                          return (
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                if (lead.contact_id) setContactSheetId(lead.contact_id);
                              }}
                              title={tooltip}
                              className="mt-0.5 inline-flex items-center gap-1 rounded border border-amber-500/30 bg-amber-500/10 px-1.5 py-0.5 text-[10px] font-medium text-amber-400 hover:bg-amber-500/20 transition-colors"
                            >
                              📑 {entry.count} fiches
                            </button>
                          );
                        })()}
                        {lead.raw_email || lead.contact_email ? (
                          <p className="text-xs text-muted-foreground truncate">{lead.raw_email || lead.contact_email}</p>
                        ) : null}
                        {(() => {
                          const phone = lead.raw_phone || lead.contact_phone;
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
                              {estHorsZone(phone) && <BadgeHorsZone tel={phone} />}
                            </div>
                          );
                        })()}
                      </div>
                    </TableCell>
                    {/* Source */}
                    <TableCell>
                      <div className="flex flex-col gap-1">
                        {(lead.canal || lead.source) && (
                          <Badge variant="outline" className={`text-[10px] leading-tight w-fit ${badgeCanal(lead.canal, canaux)}`}>
                            {libelleCanal(lead, canaux)}
                          </Badge>
                        )}
                        {lead.tunnel && <span className="text-[10px] leading-tight text-muted-foreground">{libelleTunnel(lead.tunnel, tunnels)}</span>}
                        {/* Marqueur "Libéré du pot apporteur" : le lead a été
                            auto-libéré le lundi par le cron parce que son
                            apporteur ne l'avait pas qualifié dans sa semaine.
                            Aide les dispatchers à comprendre l'origine du lead
                            dans la pile "À affecter". */}
                        {lead.auto_released_at && !lead.assigned_to && (
                          <Badge
                            variant="outline"
                            className="text-[9px] leading-tight w-fit bg-amber-500/10 text-amber-400 border-amber-500/25"
                            title={`Libéré du pot apporteur le ${new Date(lead.auto_released_at).toLocaleDateString("fr-FR")} (apporteur : ${lead.apporteur_name ?? "—"})`}
                          >
                            ↻ Libéré pot apporteur
                          </Badge>
                        )}
                      </div>
                    </TableCell>
                    {/* Priorité d'appel (refonte du 28/10/2026) : lettre A-D, score /100 et les deux
                          réponses qui pèsent le plus, visibles de tous les setters (cahier des
                          charges : « qui appeler en premier et pourquoi »). Le CEO voit aussi
                          l'ancien score /70, gardé 4 semaines pour comparer. */}
                    <TableCell>
                      {lead.quiz_priorite || (!voitScoring && lead.quiz_filled && questionnaireComplet(lead.quiz_answers)) ? (
                        (() => {
                          const { alertes, infos } = infosScoring(lead.quiz_flags);
                          const cles = reponsesCles(lead.quiz_answers);
                          return (
                            <div className="flex flex-col gap-0.5" data-testid="priorite-lead">
                              {lead.quiz_priorite && (
                              <Badge
                                variant="outline"
                                className={`text-[10px] leading-tight w-fit ${PRIORITE_BADGES[lead.quiz_priorite]}`}
                                title={`${PRIORITE_LABELS[lead.quiz_priorite]} — questionnaire rempli le ${lead.quiz_completed_at ? new Date(lead.quiz_completed_at).toLocaleDateString("fr-FR") : "—"}`}
                              >
                                <span className="font-bold mr-1">{lead.quiz_priorite}</span>
                                {lead.quiz_score_100}/100
                              </Badge>
                              )}
                              {!lead.quiz_priorite && (
                                <Badge variant="outline" className="text-[10px] leading-tight w-fit text-muted-foreground" title="Le lead a répondu au questionnaire">
                                  Questionnaire rempli
                                </Badge>
                              )}
                              {cles && (
                                <span className="text-[10px] text-foreground/80 leading-tight">
                                  {cles}
                                  {lead.quiz_saisi_par && <span className="text-muted-foreground" title="Réponses saisies par le setter au téléphone"> · saisi</span>}
                                </span>
                              )}
                              {(alertes.length > 0 || infos.length > 0 || (isCeo && lead.quiz_score != null)) && (
                                <span className="text-[10px] text-muted-foreground leading-tight">
                                  {alertes.length > 0 && (
                                    <span className="text-amber-400 font-medium mr-1" title={alertes.join(" · ")}>
                                      ⚠ {alertes.length}
                                    </span>
                                  )}
                                  {infos.length > 0 && <span className="mr-1" title={infos.join(" · ")}>ⓘ</span>}
                                  {isCeo && lead.quiz_score != null && <span title="Ancien score, gardé 4 semaines pour comparer">ancien {lead.quiz_score}/70</span>}
                                </span>
                              )}
                            </div>
                          );
                        })()
                      ) : (
                        <div className="flex flex-col items-start gap-0.5">
                          <span className="text-[10px] text-muted-foreground italic">
                            {lead.quiz_filled ? "Questionnaire incomplet" : voitScoring ? "Non scoré" : "Pas de questionnaire"}
                          </span>
                          {(isCeo || lead.assigned_to === user?.id) && (
                            <button
                              type="button"
                              className="text-[10px] font-medium text-primary hover:underline"
                              onClick={() => setSaisie(lead)}
                              data-testid="saisir-questionnaire"
                            >
                              + Saisir les réponses
                            </button>
                          )}
                        </div>
                      )}
                      {/* « Jeu-Ven » n'est plus affiché (Sidali, 28/10/2026) : il reste mesuré dans le
                          rapport de l'admin et peut jouer sur l'ordre d'appel par un réglage. */}
                      {lead.reinscrit_de && (
                        <div className="mt-1 flex flex-wrap gap-1">
                          <button
                            type="button"
                            onClick={() => lead.contact_id && setContactSheetId(lead.contact_id)}
                            className="rounded-full border border-orange-500/40 bg-orange-500/10 px-1.5 text-[9px] font-semibold text-orange-300 hover:bg-orange-500/20"
                            title="Déjà inscrit dans les 30 derniers jours : voir l'historique du contact"
                          >
                            Réinscrit
                          </button>
                        </div>
                      )}
                    </TableCell>
                    {/* Call autonome : icône 📞 si le lead a déjà réservé un Calendly */}
                    <TableCell className="text-center">
                      {lead.has_any_call ? (
                        <Phone
                          className="h-3.5 w-3.5 inline text-emerald-400"
                          aria-label="Le lead a réservé un appel"
                          /* On laisse hover natif via title car Tooltip exige un wrapper */
                          {...(lead.any_call_scheduled_at
                            ? {
                                title: `Calendly réservé pour le ${new Date(
                                  lead.any_call_scheduled_at,
                                ).toLocaleString("fr-FR", {
                                  day: "2-digit",
                                  month: "short",
                                  hour: "2-digit",
                                  minute: "2-digit",
                                })}`,
                              }
                            : { title: "Le lead a réservé un appel Calendly" })}
                        />
                      ) : (
                        <span className="text-muted-foreground/40 text-[10px]">—</span>
                      )}
                    </TableCell>
                    {/* Apporteur */}
                    <TableCell>
                      <span className="text-xs text-muted-foreground">{lead.apporteur_name || "—"}</span>
                    </TableCell>
                    {/* Statut */}
                    <TableCell>
                      <div className="flex flex-col items-start gap-1">
                        <StatutLead lead={lead} className="text-[10px]" />
                        {lead.status === "follow_up" && (
                          <BadgeFollowUp le={followUps.get(lead.id!)?.le} heure={followUps.get(lead.id!)?.heure} motif={followUps.get(lead.id!)?.motif} />
                        )}
                        {lead.contact_deja_perdu_dm && !estStatutDm(lead.status) && (
                          <span
                            className="rounded-full border border-red-500/40 bg-red-500/10 px-1.5 text-[9px] font-semibold text-red-300"
                            title="Une fiche précédente de cette personne a été classée « Perdu définitivement » après les relances par message"
                          >
                            Déjà perdu en DM
                          </span>
                        )}
                        {etapeRelance(lead) && (lead.assigned_to === user?.id || isCeo) && (
                          <BoutonRelanceFaite
                            lead={lead}
                            onFait={(r) => {
                              // la ligne change tout de suite ; le rechargement complet suit
                              setLeads((ls) => ls.map((l) => (l.id === lead.id ? apresRelance(l, r) : l)));
                              fetchLeads();
                            }}
                          />
                        )}
                      </div>
                    </TableCell>
                    {/* Setter */}
                    <TableCell>
                      {estStatutDm(lead.status) ? (
                        // Lead Setting DM : seulement des Setters DM, par la fonction du serveur
                        <div className="flex flex-col items-start gap-1">
                          {lead.assigned_to ? (
                            <span className="text-xs text-foreground">{lead.assigned_to_name}</span>
                          ) : (
                            // Pas attribué : on le dit d'abord (Sidali lisait « Perdu par … » comme « affecté à … »).
                            <span className="text-[11px] text-muted-foreground">
                              <span className="font-medium text-foreground/80">Non attribué</span>
                              {lead.dm_perdu_par_name ? ` · perdu par ${lead.dm_perdu_par_name}` : ""}
                            </span>
                          )}
                          {canAssign && (lead.status !== "perdu_definitif" || isCeo) && (
                            <ReaffecterDmCombobox
                              assignables={assignables}
                              excludeId={lead.assigned_to}
                              onSetterDm={(id) => handleAttribuerDm([lead.id!], id)}
                              onSortie={(id) => handleSortieDm([lead.id!], id)}
                              triggerNode={
                                <Button size="sm" variant="outline" className="gap-1 text-[11px] h-7 px-2">
                                  <UserPlus className="h-3 w-3" />
                                  {lead.assigned_to ? "Changer" : "Réaffecter"}
                                  <ChevronDown className="h-3 w-3" />
                                </Button>
                              }
                            />
                          )}
                        </div>
                      ) : lead.assigned_to ? (
                        (lead.assigned_to === user?.id || canAssign) ? (
                          // Combobox de réassign avec option "Libérer" en plus
                          <Popover>
                            <PopoverTrigger asChild>
                              <Button variant="ghost" size="sm" className="gap-1 text-xs text-muted-foreground h-auto p-0">
                                {lead.assigned_to_name || "Assigné"}
                                <ChevronDown className="h-3 w-3" />
                              </Button>
                            </PopoverTrigger>
                            <PopoverContent
                              className="w-[280px] p-0"
                              align="start"
                              collisionPadding={12}
                              style={{ maxHeight: "var(--radix-popper-available-height)" }}
                            >
                              <Command>
                                <CommandInput placeholder="Rechercher..." className="h-9" />
                                <CommandList className="max-h-[calc(var(--radix-popper-available-height)-3rem)]">
                                  <CommandEmpty>Aucun résultat.</CommandEmpty>
                                  {ROLE_GROUP_ORDER.map((group) => {
                                    const items = [...assignables]
                                      .filter((a) => groupKeyOf(a) === group.key && a.id !== lead.assigned_to)
                                      .sort((a, b) => a.full_name.localeCompare(b.full_name, "fr", { sensitivity: "base" }));
                                    if (items.length === 0) return null;
                                    return (
                                      <CommandGroup key={group.key} heading={group.label}>
                                        {items.map((a) => (
                                          <CommandItem
                                            key={a.id}
                                            value={`${a.full_name} ${ROLE_BADGE_LABEL(a)}`}
                                            onSelect={() => handleReassign(lead.id!, lead.assigned_to, a.id, lead.status)}
                                            className="flex items-center justify-between gap-2"
                                          >
                                            <span className="truncate">{a.full_name}</span>
                                            <Badge variant="outline" className={`text-[9px] leading-tight shrink-0 ${ROLE_BADGE_CLASS(a.role)}`}>
                                              {ROLE_BADGE_LABEL(a)}
                                            </Badge>
                                          </CommandItem>
                                        ))}
                                      </CommandGroup>
                                    );
                                  })}
                                  <CommandGroup heading="Action">
                                    <CommandItem
                                      value="liberer libérer"
                                      onSelect={() => handleRelease(lead.id!, lead.assigned_to_name, lead.assigned_to)}
                                      className="text-destructive"
                                    >
                                      <UserMinus className="h-3.5 w-3.5 mr-2" />
                                      Libérer (désaffecter)
                                    </CommandItem>
                                  </CommandGroup>
                                </CommandList>
                              </Command>
                            </PopoverContent>
                          </Popover>
                        ) : (
                          <span className="text-xs text-foreground">{lead.assigned_to_name}</span>
                        )
                      ) : isRecycled(lead) && canAssign ? (
                        // Admins sur lead recyclé : M'affecter rapide + Affecter à autre via combobox
                        <div className="flex items-center gap-1">
                          <Button
                            size="sm"
                            variant="outline"
                            onClick={() => handleAssignToMe(lead.id!, lead.status)}
                            className="gap-1 text-[11px] h-7 px-2"
                            title="M'affecter ce lead"
                          >
                            <UserPlus className="h-3 w-3" />
                            Moi
                          </Button>
                          <AssigneeCombobox
                            assignees={assignables.filter((a) => a.id !== user?.id)}
                            onSelect={(id) => handleReassign(lead.id!, null, id, lead.status)}
                            searchPlaceholder="Rechercher un setter..."
                            triggerNode={
                              <Button size="sm" variant="outline" className="gap-1 text-[11px] h-7 px-2" title="Affecter à quelqu'un d'autre">
                                Autre
                                <ChevronDown className="h-3 w-3" />
                              </Button>
                            }
                          />
                        </div>
                      ) : !lead.has_active_call && !lead.recycled_at && !["call_booke", "renvoi_pole_vente", "close", "perdu"].includes(lead.status || "") && canAssign ? (
                        // Admins sur lead à affecter : M'affecter rapide + Affecter à autre via combobox
                        <div className="flex items-center gap-1">
                          <Button
                            size="sm"
                            variant="outline"
                            onClick={() => handleAssignToMe(lead.id!, lead.status)}
                            className="gap-1 text-[11px] h-7 px-2"
                            title="M'affecter ce lead"
                          >
                            <UserPlus className="h-3 w-3" />
                            Moi
                          </Button>
                          <AssigneeCombobox
                            assignees={assignables.filter((a) => a.id !== user?.id)}
                            onSelect={(id) => handleReassign(lead.id!, null, id, lead.status)}
                            searchPlaceholder="Rechercher un setter..."
                            triggerNode={
                              <Button size="sm" variant="outline" className="gap-1 text-[11px] h-7 px-2" title="Affecter à quelqu'un d'autre">
                                Autre
                                <ChevronDown className="h-3 w-3" />
                              </Button>
                            }
                          />
                        </div>
                      ) : !lead.has_active_call && !lead.recycled_at && !["call_booke", "renvoi_pole_vente", "close", "perdu"].includes(lead.status || "") && user?.collaborateur_level === "confirme" ? (
                        // Collaborateurs confirmés (non-canAssign) : "M'affecter" rapide
                        <Button size="sm" variant="outline" onClick={() => handleAssignToMe(lead.id!, lead.status)} className="gap-1 text-[11px] h-7 px-2">
                          <UserPlus className="h-3 w-3" />
                          M'affecter
                        </Button>
                      ) : (
                        <span className="text-xs text-muted-foreground">—</span>
                      )}
                    </TableCell>
                    {/* Date et heure d'entrée du lead (Sidali, 15/10/2026 : voir le délai de traitement) */}
                    <TableCell>
                      <span
                        className="flex flex-col text-xs text-muted-foreground whitespace-nowrap"
                        title={lead.created_at ? `Formulaire rempli le ${formatShortDate(lead.created_at)} à ${formatHeure(lead.created_at)}` : undefined}
                      >
                        <span>{formatShortDate(lead.created_at)}</span>
                        {lead.created_at && <span className="text-[11px] text-muted-foreground/80">{formatHeure(lead.created_at)}</span>}
                        {(() => {
                          const d = delaiTraitement(lead);
                          return d ? (
                            <span
                              className={cn("mt-0.5 text-[10px]", d.enAttente ? "text-amber-300" : "text-muted-foreground/70")}
                              data-testid="delai-traitement"
                            >
                              {d.texte}
                            </span>
                          ) : null;
                        })()}
                      </span>
                    </TableCell>
                    {/* Actions */}
                    <TableCell>
                      <div className="flex items-center gap-0.5">
                        <Button
                          variant="ghost"
                          size="icon"
                          className="h-7 w-7"
                          onClick={() => setProcessLead(lead)}
                          title={lead.assigned_to === user?.id || user?.role === "ceo" ? "Traiter" : "Consulter"}
                        >
                          {lead.assigned_to === user?.id || user?.role === "ceo" ? (
                            <Pencil className="h-3.5 w-3.5" />
                          ) : (
                            <Info className="h-3.5 w-3.5" />
                          )}
                        </Button>
                        {lead.contact_id && (
                          <Button
                            variant="ghost"
                            size="icon"
                            className="h-7 w-7"
                            onClick={() => setContactSheetId(lead.contact_id)}
                            title="Voir contact"
                          >
                            <Eye className="h-3.5 w-3.5" />
                          </Button>
                        )}
                        {canAssign && !isRecycled(lead) && (
                          <Button
                            variant="ghost"
                            size="icon"
                            className="h-7 w-7 text-amber-500 hover:text-amber-600 hover:bg-amber-500/10"
                            onClick={() => setRecycleDialog({ ids: [lead.id!] })}
                            title="Envoyer dans À recycler"
                          >
                            <Recycle className="h-3.5 w-3.5" />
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
                {page * PAGE_SIZE + 1}–{Math.min((page + 1) * PAGE_SIZE, filteredLeads.length)} sur {filteredLeads.length}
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

      {/* Forms & Modals */}
      <LeadInstagramForm open={igFormOpen} onOpenChange={setIgFormOpen} onSuccess={fetchLeads} />
      <LeadApporteurForm open={apporteurFormOpen} onOpenChange={setApporteurFormOpen} onSuccess={fetchLeads} />
      <ProcessLeadModal
        lead={processLead}
        open={!!processLead}
        onClose={() => setProcessLead(null)}
        onSuccess={fetchLeads}
        onOpenContact={(id) => setContactSheetId(id)}
      />
      {saisie?.id && (
        <SaisieQuestionnaire
          leadId={saisie.id}
          nom={saisie.raw_full_name ?? saisie.contact_full_name}
          reponsesInitiales={saisie.quiz_saisi_par ? saisie.quiz_answers : null}
          open={!!saisie}
          onOpenChange={(o) => !o && setSaisie(null)}
          onSaisi={fetchLeads}
        />
      )}

      <ContactSheet
        contactId={contactSheetId}
        open={!!contactSheetId}
        onClose={() => setContactSheetId(null)}
      />

      {/* Confirmation dialog for bulk assign conflicts */}
      <AlertDialog open={!!bulkConfirm} onOpenChange={(open) => !open && setBulkConfirm(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Leads déjà assignés</AlertDialogTitle>
            <AlertDialogDescription>
              {bulkConfirm && (
                <>
                  <strong>{bulkConfirm.alreadyAssigned.length}</strong> lead{bulkConfirm.alreadyAssigned.length > 1 ? "s" : ""} sur{" "}
                  <strong>{bulkConfirm.allIds.length}</strong> {bulkConfirm.allIds.length > 1 ? "sont" : "est"} déjà assigné{bulkConfirm.allIds.length > 1 ? "s" : ""} à un collaborateur.
                  <br />
                  Voulez-vous quand même les réaffecter à <strong>{bulkConfirm.targetName}</strong> ?
                </>
              )}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter className="flex-col sm:flex-row gap-2">
            <AlertDialogCancel>Annuler</AlertDialogCancel>
            {bulkConfirm && bulkConfirm.alreadyAssigned.length < bulkConfirm.allIds.length && (
              <Button
                variant="outline"
                onClick={() => {
                  const excludeIds = new Set(bulkConfirm.alreadyAssigned.map((a) => a.id));
                  const onlyNew = bulkConfirm.allIds.filter((id) => !excludeIds.has(id));
                  executeBulkAssign(onlyNew, bulkConfirm.targetUserId);
                }}
                disabled={bulkAssigning}
              >
                Affecter uniquement les non-assignés ({bulkConfirm.allIds.length - bulkConfirm.alreadyAssigned.length})
              </Button>
            )}
            {bulkConfirm && (
              <Button
                onClick={() => executeBulkAssign(bulkConfirm.allIds, bulkConfirm.targetUserId)}
                disabled={bulkAssigning}
              >
                Tout réaffecter ({bulkConfirm.allIds.length})
              </Button>
            )}
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      {/* Confirmation du recyclage manuel (CEO et Sabrina : can_assign_leads, 30/11/2026) */}
      <AlertDialog open={!!recycleDialog} onOpenChange={(open) => { if (!open) { setRecycleDialog(null); setRecycleReason(""); } }}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle className="flex items-center gap-2">
              <Recycle className="h-5 w-5 text-amber-500" />
              Envoyer dans À recycler
            </AlertDialogTitle>
            <AlertDialogDescription>
              {recycleDialog && (
                <>
                  <strong>{recycleDialog.ids.length}</strong> lead{recycleDialog.ids.length > 1 ? "s" : ""} {recycleDialog.ids.length > 1 ? "seront désaffectés et envoyés" : "sera désaffecté et envoyé"} dans la section À recycler. Le statut actuel est préservé.
                </>
              )}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <div className="space-y-2 pt-2">
            <label className="text-xs font-medium text-muted-foreground">Raison (optionnel)</label>
            <Textarea
              value={recycleReason}
              onChange={(e) => setRecycleReason(e.target.value)}
              placeholder="Ex : Sabrina en arrêt maladie, réattribution des leads…"
              rows={2}
              className="resize-none"
            />
            <p className="text-[11px] text-muted-foreground">Consigné dans l'historique de chaque lead recyclé.</p>
          </div>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={recyclingBulk}>Annuler</AlertDialogCancel>
            <Button
              className="gap-1.5 bg-amber-500 hover:bg-amber-600 text-white border-0"
              onClick={() => recycleDialog && handleManualRecycle(recycleDialog.ids, recycleReason)}
              disabled={recyclingBulk}
            >
              <Recycle className="h-4 w-4" />
              {recyclingBulk ? "Recyclage…" : `Recycler ${recycleDialog?.ids.length ?? 0} lead${(recycleDialog?.ids.length ?? 0) > 1 ? "s" : ""}`}
            </Button>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
      <GestionSources open={gestionSources} onOpenChange={setGestionSources} onModifie={fetchLeads} />
    </div>
  );
}
