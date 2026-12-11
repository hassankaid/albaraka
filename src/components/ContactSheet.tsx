import { useEffect, useState, useCallback } from "react";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/hooks/useAuth";
import { useToast } from "@/hooks/use-toast";
import { Badge } from "@/components/ui/badge";
import PubOrigine from "@/components/PubOrigine";
import { Sheet, SheetContent, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { Card, CardContent } from "@/components/ui/card";
import { RefreshCw, UserCheck, MessageSquare, UserPlus, Sparkles, PhoneCall, CalendarClock, Pencil, MoveRight } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { dateCourte } from "@/components/leads/FollowUp";
import ChampsDateHeure from "@/components/followups/ChampsDateHeure";
import FollowUpEnCours from "@/components/followups/FollowUpEnCours";
import { estAVenir, heureDeBase } from "@/lib/followUps";
import { formatDateTime, formatDateOnly } from "@/lib/formatDate";
import { QUIZ_QUESTIONS } from "@/lib/leadScoring";
import { BlocPriorite, type ScoringAffiche } from "@/components/leads/BlocPriorite";
import { BadgeHorsZone } from "@/components/leads/HorsZone";
import { ReponsesPostConf } from "@/components/leads/ReponsesPostConf";
import { callsDeplaces } from "@/lib/callsDeplaces";

type ScoringResponse = ScoringAffiche & { id: string };

interface ContactDetail {
  id: string;
  full_name: string | null;
  email: string | null;
  phone_normalized: string | null;
  created_at: string | null;
}

interface TimelineEvent {
  type: "lead" | "call" | "sale" | "call_activity" | "lead_activity";
  id: string;
  date: string;
  data: any;
}

const STATUS_COLORS: Record<string, string> = {
  nouveau: "bg-muted text-muted-foreground border-border",
  a_qualifier: "bg-blue-500/20 text-blue-300 border-blue-500/30",
  inscrit_conference: "bg-gold-500/20 text-gold-300 border-gold-500/30",
  envoi_rediffusion: "bg-sky-500/20 text-sky-300 border-sky-500/30",
  faux_numero: "bg-red-300/20 text-red-300 border-red-300/30",
  pas_de_reponse: "bg-orange-500/20 text-orange-300 border-orange-500/30",
  pas_qualifie: "bg-muted text-muted-foreground border-border",
  a_relancer: "bg-yellow-500/20 text-yellow-300 border-yellow-500/30",
  rappel_demande: "bg-rose-500/25 text-rose-200 border-rose-400/70",
  a_recycler: "bg-amber-500/20 text-amber-300 border-amber-500/30",
  contacte: "bg-yellow-500/20 text-yellow-300 border-yellow-500/30",
  call_booke: "bg-gold-400/20 text-gold-200 border-gold-400/30",
  converti: "bg-emerald-500/20 text-emerald-300 border-emerald-500/30",
  perdu: "bg-red-500/20 text-red-300 border-red-500/30",
  // Parcours Setter DM (16/11/2026)
  dm_a_contacter: "bg-sky-500/20 text-sky-300 border-sky-500/30",
  contact_dm1: "bg-yellow-500/20 text-yellow-300 border-yellow-500/30",
  relance_dm1: "bg-amber-500/20 text-amber-300 border-amber-500/30",
  relance_dm2: "bg-orange-500/20 text-orange-300 border-orange-500/30",
  perdu_definitif: "bg-red-500/20 text-red-300 border-red-500/30",
  planifie: "bg-blue-500/20 text-blue-300 border-blue-500/30",
  effectue: "bg-emerald-500/20 text-emerald-300 border-emerald-500/30",
  no_show: "bg-red-500/20 text-red-300 border-red-500/30",
  annule: "bg-muted text-muted-foreground border-border",
  pas_interesse: "bg-orange-500/20 text-orange-300 border-orange-500/30",
  disqualifie: "bg-orange-400/20 text-orange-300 border-orange-400/30",
  non_close: "bg-red-400/20 text-red-300 border-red-400/30",
  renvoye_pole_vente: "bg-blue-600/20 text-blue-300 border-blue-600/30",
  renvoye_conference: "bg-gold-500/20 text-gold-300 border-gold-500/30",
  rediffusion: "bg-gold-300/20 text-gold-200 border-gold-300/30",
  follow_up: "bg-yellow-500/20 text-yellow-300 border-yellow-500/30",
  close: "bg-emerald-500/20 text-emerald-300 border-emerald-500/30",
  pending: "bg-yellow-500/20 text-yellow-300 border-yellow-500/30",
  paid: "bg-emerald-500/20 text-emerald-300 border-emerald-500/30",
  failed: "bg-red-500/20 text-red-300 border-red-500/30",
};

const STATUS_LABELS: Record<string, string> = {
  nouveau: "Nouveau", contacte: "Contacté", call_booke: "Call booké",
  converti: "Close", perdu: "Perdu", planifie: "Planifié",
  effectue: "Effectué", no_show: "No show", annule: "Annulé",
  a_qualifier: "À qualifier", inscrit_conference: "Inscrit conférence", envoi_rediffusion: "Envoi rediffusion",
  faux_numero: "Faux numéro", pas_de_reponse_post_conference: "Pas de réponse post-conférence",
  renvoi_pole_vente: "Renvoi Pôle Vente",
  pas_de_reponse: "Pas de réponse", pas_qualifie: "Pas qualifié",
  a_relancer: "À relancer", a_recycler: "À recycler", rappel_demande: "Rappel demandé",
  close: "Close", disqualifie: "Disqualifié", pas_interesse: "Pas intéressé",
  non_close: "Non close", renvoye_pole_vente: "Renvoi Pôle Vente",
  renvoye_conference: "Renvoi Conférence", rediffusion: "Rediffusion",
  follow_up: "Follow up",
  dm_a_contacter: "À contacter (DM)", contact_dm1: "Contact DM1", relance_dm1: "Relance DM1",
  relance_dm2: "Relance DM2", perdu_definitif: "Perdu définitivement",
  pending: "En attente", paid: "Payé", failed: "Échoué",
};

export default function ContactSheet({
  contactId,
  open,
  onClose,
}: {
  contactId: string | null;
  open: boolean;
  onClose: () => void;
}) {
  const { toast } = useToast();
  const { profile: authProfile } = useAuth();
  const userTz = authProfile?.timezone || "Europe/Paris";
  const [contact, setContact] = useState<ContactDetail | null>(null);
  const [timeline, setTimeline] = useState<TimelineEvent[]>([]);
  const [scoring, setScoring] = useState<ScoringResponse | null>(null);
  const [loading, setLoading] = useState(false);
  // Suivi sans RDV d'un closer (22/11/2026, demande de Sabrina)
  const [dernierLeadId, setDernierLeadId] = useState<string | null>(null);
  const [suiviOuvert, setSuiviOuvert] = useState(false);
  const [suiviLe, setSuiviLe] = useState("");
  const [suiviHeure, setSuiviHeure] = useState("");
  const [suiviNote, setSuiviNote] = useState("");
  const [suiviEnvoi, setSuiviEnvoi] = useState(false);
  const estCloser = authProfile?.role === "ceo" || authProfile?.role === "collaborateur";

  const fetchData = useCallback(async () => {
    if (!contactId) return;
    setLoading(true);

    const [contactRes, leadsRes, callsRes, salesRes] = await Promise.all([
      supabase.from("contacts").select("*").eq("id", contactId).maybeSingle(),
      supabase.from("leads_enriched").select("*").eq("contact_id", contactId).order("created_at", { ascending: false }),
      supabase.from("calls_enriched").select("*").eq("contact_id", contactId).order("scheduled_at", { ascending: false }),
      supabase.from("sales").select("*").eq("contact_id", contactId).order("sold_at", { ascending: false }),
    ]);

    if (contactRes.data) setContact(contactRes.data);
    setDernierLeadId((leadsRes.data?.[0]?.id as string | undefined) ?? null);

    // ── Scoring : dernière réponse au quiz pour cet email ───────────
    setScoring(null);
    const contactEmail = contactRes.data?.email?.toLowerCase().trim() || null;
    if (contactEmail) {
      const { data: scoringData } = await supabase
        .from("lead_scoring_responses")
        .select("id, funnel_slug, score, score_100, priorite, flags, answers, completed_at, created_at")
        .ilike("contact_email", contactEmail)
        .order("completed_at", { ascending: false, nullsFirst: false })
        .order("created_at", { ascending: false })
        .limit(1)
        .maybeSingle();
      if (scoringData) {
        setScoring(scoringData as unknown as ScoringResponse);
      }
    }

    const leadIds = leadsRes.data?.map((l) => l.id).filter(Boolean) as string[] || [];
    const callIds = callsRes.data?.map((c) => c.id).filter(Boolean) as string[] || [];

    // Fetch both lead_activities and call_activities in parallel
    const [leadActivitiesRes, callActivitiesRes] = await Promise.all([
      leadIds.length > 0
        ? supabase
            .from("lead_activities")
            .select("*, profiles:user_id(full_name)")
            .in("lead_id", leadIds)
            .order("created_at", { ascending: false })
        : Promise.resolve({ data: [] }),
      callIds.length > 0
        ? supabase
            .from("call_activities")
            .select("*, profiles:user_id(full_name)")
            .in("call_id", callIds)
            .order("created_at", { ascending: false })
        : Promise.resolve({ data: [] }),
    ]);

    // Collect profile IDs from reassignment/unassignment fields to resolve names
    const allActivities = [
      ...(leadActivitiesRes.data || []),
      ...(callActivitiesRes.data || []),
    ];
    const profileIdsToResolve = new Set<string>();
    allActivities.forEach((a: any) => {
      if ((a.action === "reassigned" || a.action === "assigned") && a.new_value) {
        profileIdsToResolve.add(a.new_value);
      }
      // Also resolve old_value for unassigned/status_change to show old setter
      if (a.old_value && /^[0-9a-f]{8}-/.test(a.old_value)) {
        profileIdsToResolve.add(a.old_value);
      }
    });

    let profileNamesMap: Record<string, string> = {};
    const uniqueProfileIds = [...profileIdsToResolve];
    if (uniqueProfileIds.length > 0) {
      const { data: profilesData } = await supabase
        .from("profiles")
        .select("id, full_name")
        .in("id", uniqueProfileIds);
      (profilesData || []).forEach((p) => {
        profileNamesMap[p.id] = p.full_name;
      });
    }

    const events: TimelineEvent[] = [];

    leadsRes.data?.forEach((l) => {
      events.push({ type: "lead", id: l.id!, date: l.created_at || "", data: l });
    });

    // Ancien call annulé puis remplacé (déplacement Calendly ou ancien moteur) : affiché « Déplacé »
    const deplaces = callsDeplaces(callsRes.data ?? []);
    callsRes.data?.forEach((c) => {
      const vers = c.id ? deplaces.get(c.id) : undefined;
      events.push({ type: "call", id: c.id!, date: c.created_at || c.scheduled_at || "", data: { ...c, _deplace_vers: vers?.scheduled_at ?? null } });
    });

    salesRes.data?.forEach((s) => {
      events.push({ type: "sale", id: s.id, date: s.sold_at || s.created_at || "", data: s });
    });

    (leadActivitiesRes.data || []).forEach((a: any) => {
      const enriched = {
        ...a,
        _resolved_name: profileNamesMap[a.new_value] || null,
        _resolved_old_name: profileNamesMap[a.old_value] || null,
      };
      events.push({ type: "lead_activity", id: a.id, date: a.created_at || "", data: enriched });
    });

    (callActivitiesRes.data || []).forEach((a: any) => {
      const enriched = {
        ...a,
        _resolved_name: profileNamesMap[a.new_value] || null,
        _resolved_old_name: profileNamesMap[a.old_value] || null,
      };
      events.push({ type: "call_activity", id: a.id, date: a.created_at || "", data: enriched });
    });

    events.sort((a, b) => new Date(b.date).getTime() - new Date(a.date).getTime());
    setTimeline(events);
    setLoading(false);
  }, [contactId]);

  useEffect(() => {
    if (open && contactId) fetchData();
  }, [open, contactId, fetchData]);

  const initials = contact?.full_name
    ? contact.full_name.split(" ").map((n) => n[0]).join("").toUpperCase().slice(0, 2)
    : "?";

  return (
    <Sheet open={open} onOpenChange={(v) => !v && onClose()}>
      <SheetContent className="w-full sm:max-w-lg bg-card border-border overflow-y-auto">
        {loading ? (
          <div className="flex items-center justify-center h-full">
            <RefreshCw className="h-6 w-6 animate-spin text-muted-foreground" />
          </div>
        ) : !contact ? (
          <div className="flex items-center justify-center h-full text-muted-foreground">
            Contact introuvable
          </div>
        ) : (
          <>
            <SheetHeader className="pb-4">
              <div className="flex items-center gap-4">
                <div className="w-14 h-14 rounded-full gradient-primary flex items-center justify-center text-lg font-bold text-primary-foreground shrink-0">
                  {initials}
                </div>
                <div className="min-w-0">
                  <SheetTitle className="text-xl text-foreground">{contact.full_name || "Sans nom"}</SheetTitle>
                  <div className="space-y-0.5 mt-1">
                    {contact.email && (
                      <a href={`mailto:${contact.email}`} className="text-sm text-primary hover:underline block truncate">
                        {contact.email}
                      </a>
                    )}
                    {contact.phone_normalized && (
                      <a href={`tel:${contact.phone_normalized}`} className="text-sm text-primary hover:underline block">
                        {contact.phone_normalized}
                      </a>
                    )}
                    <BadgeHorsZone tel={contact.phone_normalized} className="mt-1" />
                  </div>
                  {contact.created_at && (
                    <p className="text-xs text-muted-foreground mt-1">
                      Contact créé le {formatDateOnly(contact.created_at, userTz)}
                    </p>
                  )}
                  {estCloser && dernierLeadId && (
                    <Button size="sm" variant="outline" className="mt-2 h-7 text-xs" onClick={() => { setSuiviLe(""); setSuiviHeure(""); setSuiviNote(""); setSuiviOuvert(true); }}>
                      <CalendarClock className="h-3.5 w-3.5 mr-1" /> Ajouter à mes follow-up
                    </Button>
                  )}
                </div>
              </div>
            </SheetHeader>
            <Dialog open={suiviOuvert} onOpenChange={setSuiviOuvert}>
              <DialogContent className="max-w-md">
                <DialogHeader>
                  <DialogTitle>Ajouter à mes follow-up</DialogTitle>
                  <DialogDescription>
                    Pour un lead transmis sans RDV booké. Il apparaît dans « Mes follow-up » : rappel le matin même et 15 minutes avant l'heure. Le setter qui le suivait est informé.
                  </DialogDescription>
                </DialogHeader>
                <div className="space-y-3">
                  <ChampsDateHeure date={suiviLe} heure={suiviHeure} onDate={setSuiviLe} onHeure={setSuiviHeure} base={heureDeBase(null, false)} idPrefixe="suivi" />
                  <div className="space-y-1">
                    <label className="text-xs font-medium" htmlFor="suivi-note">Note</label>
                    <Textarea id="suivi-note" rows={3} placeholder="Ex. : paie le 30, prêt à payer en une fois" value={suiviNote} onChange={(e) => setSuiviNote(e.target.value)} />
                  </div>
                </div>
                <DialogFooter>
                  <Button variant="outline" onClick={() => setSuiviOuvert(false)}>Annuler</Button>
                  <Button
                    disabled={!suiviLe || !suiviHeure || suiviEnvoi}
                    onClick={async () => {
                      if (!estAVenir(suiviLe, suiviHeure)) {
                        toast({ title: "Date passée", description: "Choisis une date et une heure à venir.", variant: "destructive" });
                        return;
                      }
                      setSuiviEnvoi(true);
                      const { error } = await (supabase as any).rpc("ajouter_suivi_closer", { p_lead_id: dernierLeadId, p_le: suiviLe, p_note: suiviNote || null, p_heure: suiviHeure });
                      setSuiviEnvoi(false);
                      if (error) { toast({ title: "Impossible d'ajouter le follow-up", description: error.message, variant: "destructive" }); return; }
                      toast({ title: "Ajouté à tes follow-up", description: `Relance le ${dateCourte(suiviLe)} à ${suiviHeure.replace(":", "h")}.` });
                      setSuiviOuvert(false);
                      fetchData();
                    }}
                  >
                    Ajouter
                  </Button>
                </DialogFooter>
              </DialogContent>
            </Dialog>

            <div className="border-b border-border" />

            {/* Follow-up en cours et précédents de la personne (08/12/2026) */}
            <div className="pt-4 empty:hidden" data-testid="fiche-contact-follow-ups">
              <FollowUpEnCours personne={contact.id} nom={contact.full_name || undefined}
                peutAgir={(fu) => fu.responsable_id === authProfile?.id || authProfile?.role === "ceo"} onChange={fetchData} />
            </div>

            {/* Réponses au formulaire de réservation (post-conférence), comme dans la fenêtre du call :
                demandé par Sidali le 06/12/2026, le petit œil de « Mes calls » ouvre cette fiche. */}
            {(contact.email || contact.phone_normalized) && (
              <div className="pt-4 empty:hidden" data-testid="fiche-contact-postconf">
                <ReponsesPostConf email={contact.email} telephone={contact.phone_normalized} />
              </div>
            )}

            {/* ── Diagnostic Quiz (Lead Scoring) ───────────────────────
                  Priorité A-D et score /100 : CEO et setters (refonte du 28/10/2026).
                  Les apporteurs voient seulement la date de remplissage, les
                  alertes et les 7 réponses du lead. */}
            {scoring && (
              <div className="py-4 space-y-3">
                <div className="flex items-center gap-2">
                  <Sparkles className="h-4 w-4 text-primary" />
                  <h3 className="text-sm font-semibold text-foreground">Diagnostic Quiz</h3>
                </div>

                {/* Priorité, score /100 et réponses clés : CEO et setters ; ancien score /70 : CEO */}
                <BlocPriorite
                  scoring={scoring}
                  voirPriorite={authProfile?.role === "ceo" || authProfile?.role === "collaborateur"}
                  voirAncien={authProfile?.role === "ceo"}
                  userTz={userTz}
                />

                {/* Réponses détaillées */}
                <details className="rounded-md border border-border/50 bg-secondary/20 group">
                  <summary className="cursor-pointer text-xs font-medium text-foreground p-3 flex items-center justify-between">
                    <span>Voir les 7 réponses du lead</span>
                    <span className="text-muted-foreground group-open:rotate-180 transition-transform">▾</span>
                  </summary>
                  <div className="px-3 pb-3 pt-0 space-y-3">
                    {QUIZ_QUESTIONS.map((q, idx) => {
                      const code = scoring.answers?.[q.id];
                      const opt = q.options.find((o) => o.code === code);
                      return (
                        <div key={q.id} className="space-y-1">
                          <p className="text-[11px] text-muted-foreground leading-snug">
                            <span className="font-medium text-foreground">Q{idx + 1}. {q.title} —</span> {q.prompt}
                          </p>
                          <p className="text-xs text-foreground pl-4 border-l-2 border-primary/40">
                            {opt ? `${opt.label}` : <span className="text-muted-foreground italic">— pas de réponse —</span>}
                          </p>
                        </div>
                      );
                    })}
                  </div>
                </details>
              </div>
            )}

            {scoring && <div className="border-b border-border" />}

            {/* Timeline */}
            <div className="py-4">
              <h3 className="text-sm font-semibold text-foreground mb-4">Timeline</h3>
              {timeline.length === 0 ? (
                <p className="text-sm text-muted-foreground text-center py-8">Aucun événement</p>
              ) : (
                <div className="relative space-y-0">
                  <div className="absolute left-[15px] top-2 bottom-2 w-px bg-border" />

                  {timeline.map((event) => (
                    <div key={`${event.type}-${event.id}`} className="relative flex gap-4 pb-6 last:pb-0">
                      <TimelineDot type={event.type} action={event.type === "lead_activity" || event.type === "call_activity" ? event.data.action : undefined} />

                      <Card className="flex-1 border-border/50 bg-card/50">
                        <CardContent className="p-3 space-y-1.5">
                          {event.type === "lead" && <LeadEvent data={event.data} />}
                          {event.type === "call" && <CallEvent data={event.data} userTz={userTz} contact={contact} />}
                          {event.type === "lead_activity" && <LeadActivityEvent data={event.data} userTz={userTz} />}
                          {event.type === "call_activity" && <CallActivityEvent data={event.data} userTz={userTz} />}
                          {event.type === "sale" && <SaleEvent data={event.data} />}
                          <p className="text-xs text-muted-foreground">
                            {event.date ? formatDateTime(event.date, userTz) : "—"}
                          </p>
                        </CardContent>
                      </Card>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </>
        )}
      </SheetContent>
    </Sheet>
  );
}

/* ─── Timeline Dot ─── */
function TimelineDot({ type, action }: { type: string; action?: string }) {
  let className = "bg-muted border-border";
  let icon = "📌";

  if (type === "lead") {
    className = "bg-gold-400/20 border-gold-400/40";
    icon = "📥";
  } else if (type === "call") {
    className = "bg-blue-500/20 border-blue-500/40";
    icon = "📞";
  } else if (type === "sale") {
    className = "bg-emerald-500/20 border-emerald-500/40";
    icon = "💰";
  } else if (type === "lead_activity" || type === "call_activity") {
    if (action === "status_change") {
      className = "bg-blue-500/20 border-blue-500/40";
      icon = "🔄";
    } else if (action === "reassigned" || action === "assigned" || action === "follow_up_reaffecte") {
      className = "bg-gold-500/20 border-gold-500/40";
      icon = "👤";
    } else if (action === "unassigned") {
      className = "bg-amber-500/20 border-amber-500/40";
      icon = "🔓";
    } else if (action === "note_added") {
      className = "bg-yellow-500/20 border-yellow-500/40";
      icon = "📝";
    } else if (action === "apporteur_source_change") {
      className = "bg-violet-500/20 border-violet-500/40";
      icon = "🏷️";
    } else if (action === "relance_faite") {
      className = "bg-yellow-500/20 border-yellow-500/40";
      icon = "🔁";
    } else if (action === "rappel_demande") {
      className = "bg-amber-500/20 border-amber-500/40";
      icon = "📲";
    } else {
      className = "bg-cyan-500/20 border-cyan-500/40";
      icon = "🔄";
    }
  }

  return (
    <div className={`relative z-10 w-8 h-8 rounded-full flex items-center justify-center text-sm shrink-0 border ${className}`}>
      {icon}
    </div>
  );
}

/* ─── Lead Event ─── */
function LeadEvent({ data }: { data: any }) {
  return (
    <>
      <div className="flex items-center gap-2">
        <p className="text-sm font-medium text-foreground">Lead entrant</p>
        {data.source_label && <span className="text-xs text-muted-foreground">- {data.source_label}</span>}
      </div>
      <div className="flex flex-wrap items-center gap-1.5">
        {data.status && (
          <Badge variant="outline" className={`text-xs ${STATUS_COLORS[data.status] || ""}`}>
            {STATUS_LABELS[data.status] || data.status}
          </Badge>
        )}
      </div>
      {data.apporteur_name && (
        <p className="text-xs text-muted-foreground">Apporté par {data.apporteur_name}</p>
      )}
      <PubOrigine leadId={data.id} />
      <div className="space-y-0.5 mt-1">
        {data.raw_full_name && <p className="text-xs text-muted-foreground">Prénom saisi : {data.raw_full_name}</p>}
        {data.raw_email && <p className="text-xs text-muted-foreground">Email saisi : {data.raw_email}</p>}
        {data.raw_phone && <p className="text-xs text-muted-foreground">Tél saisi : {data.raw_phone}</p>}
      </div>
    </>
  );
}

/* ─── Lead Activity Event ─── */
function LeadActivityEvent({ data, userTz }: { data: any; userTz: string }) {
  const userName = data.profiles?.full_name || "Inconnu";

  if (data.action === "status_change") {
    const isRecycling = data.new_value === "a_recycler";
    return (
      <div>
        <div className="flex items-center gap-2 flex-wrap">
          <RefreshCw className="w-4 h-4 text-blue-400 shrink-0" />
          <p className="text-sm text-foreground">
            Statut lead :{" "}
            <Badge variant="outline" className={`text-[10px] ${STATUS_COLORS[data.old_value] || ""}`}>
              {STATUS_LABELS[data.old_value] || data.old_value}
            </Badge>
            {" → "}
            <Badge variant="outline" className={`text-[10px] ${STATUS_COLORS[data.new_value] || ""}`}>
              {STATUS_LABELS[data.new_value] || data.new_value}
            </Badge>
          </p>
        </div>
        {isRecycling && data._resolved_old_name && (
          <p className="text-xs text-muted-foreground mt-1">Ancien setter : <strong>{data._resolved_old_name}</strong></p>
        )}
        {data.note && <p className="text-xs text-muted-foreground italic mt-1">{data.note}</p>}
        <span className="text-xs text-muted-foreground">par {userName}</span>
      </div>
    );
  }

  if (data.action === "unassigned") {
    return (
      <div className="flex items-center gap-2 flex-wrap">
        <UserCheck className="w-4 h-4 text-amber-400 shrink-0" />
        <p className="text-sm text-foreground">Lead désassigné de <strong>{data._resolved_old_name || data.old_value || "—"}</strong></p>
        {data.note && <span className="text-xs text-muted-foreground italic">— {data.note}</span>}
      </div>
    );
  }

  if (data.action === "reassigned") {
    return (
      <div className="flex items-center gap-2 flex-wrap">
        <UserCheck className="w-4 h-4 text-gold-400 shrink-0" />
        <p className="text-sm text-foreground">Lead réaffecté à <strong>{data._resolved_name || data.new_value || "—"}</strong></p>
        <span className="text-xs text-muted-foreground">par {userName}</span>
      </div>
    );
  }

  if (data.action === "assigned") {
    return (
      <div className="flex items-center gap-2 flex-wrap">
        <UserPlus className="w-4 h-4 text-emerald-400 shrink-0" />
        <p className="text-sm text-foreground">Lead affecté à <strong>{data._resolved_name || data.new_value || "—"}</strong></p>
        <span className="text-xs text-muted-foreground">par {userName}</span>
      </div>
    );
  }

  if (data.action === "note_added") {
    return (
      <div className="flex items-start gap-2">
        <MessageSquare className="w-4 h-4 text-yellow-400 shrink-0 mt-0.5" />
        <div>
          <p className="text-sm text-muted-foreground">Note lead ajoutée par {userName}</p>
          {data.note && <p className="text-xs text-muted-foreground italic mt-1">"{data.note}"</p>}
        </div>
      </div>
    );
  }

  if (data.action === "recycled") {
    return (
      <div className="flex items-start gap-2">
        <RefreshCw className="w-4 h-4 text-amber-400 shrink-0 mt-0.5" />
        <div>
          <p className="text-sm text-foreground">Lead recyclé</p>
          {data.note && <p className="text-xs text-muted-foreground italic mt-1">{data.note}</p>}
        </div>
      </div>
    );
  }

  // Parcours Setter DM (16/11/2026) : le lead part dans Lead Setting DM
  // Follow-up (22/11/2026) : report de date, ou lead ajouté aux follow-up d'un closer
  if (data.action === "follow_up_reporte" || data.action === "suivi_closer") {
    return (
      <div className="flex items-start gap-2">
        <CalendarClock className="w-4 h-4 text-pink-300 shrink-0 mt-0.5" />
        <div>
          <p className="text-sm text-foreground">{data.action === "suivi_closer" ? "Ajouté aux follow-up d'un closer" : "Follow-up reporté"}</p>
          {data.note && <p className="text-xs text-muted-foreground italic mt-1">{data.note}</p>}
          <span className="text-xs text-muted-foreground">par {userName}</span>
        </div>
      </div>
    );
  }

  // « À rappeler aujourd'hui » (formulaire post-conférence) : attribution au closer, puis ses comptes rendus (06/12/2026)
  if (data.action === "a_rappeler_aujourdhui" || data.action === "rappel_postconf") {
    const [titre, ...reste] = String(data.note || "Rappel post-conférence").split(" — ");
    return (
      <div className="flex items-start gap-2">
        <PhoneCall className="w-4 h-4 text-sky-300 shrink-0 mt-0.5" />
        <div>
          <p className="text-sm text-foreground">{titre}</p>
          {reste.length > 0 && <p className="text-xs text-muted-foreground italic mt-1">« {reste.join(" — ")} »</p>}
        </div>
      </div>
    );
  }

  // Formulaire de rendez-vous : la personne a demandé à être rappelée (22/11/2026)
  if (data.action === "rappel_demande") {
    const passe = data.new_value && data.new_value !== data.old_value;
    return (
      <div className="flex items-start gap-2">
        <PhoneCall className="w-4 h-4 text-amber-400 shrink-0 mt-0.5" />
        <div>
          <p className="text-sm text-foreground">Rappel demandé depuis le formulaire de rendez-vous</p>
          {data.note && <p className="text-xs text-muted-foreground italic mt-1">{data.note}</p>}
          {passe && (
            <p className="text-xs text-muted-foreground mt-1">
              Fiche passée « {STATUS_LABELS[data.new_value] || data.new_value} »
            </p>
          )}
          <p className="text-xs text-muted-foreground mt-1">Automatique : la personne a cliqué « Être rappelé(e) »</p>
        </div>
      </div>
    );
  }

  if (data.action === "dm_bascule") {
    return (
      <div className="flex items-start gap-2">
        <RefreshCw className="w-4 h-4 text-sky-400 shrink-0 mt-0.5" />
        <div>
          <p className="text-sm text-foreground">Envoyé dans Lead Setting DM</p>
          {data.note && <p className="text-xs text-muted-foreground italic mt-1">{data.note}</p>}
        </div>
      </div>
    );
  }

  if (data.action === "dm_sortie") {
    return (
      <div className="flex items-start gap-2">
        <UserCheck className="w-4 h-4 text-sky-400 shrink-0 mt-0.5" />
        <div>
          <p className="text-sm text-foreground">Sorti de Lead Setting DM</p>
          {data.note && <p className="text-xs text-muted-foreground italic mt-1">{data.note}</p>}
        </div>
      </div>
    );
  }

  // Système de relances (15/10/2026) : note = « Relance N faite — note facultative »
  if (data.action === "relance_faite") {
    const [titre, ...reste] = String(data.note || `Relance ${data.old_value} faite`).split(" — ");
    return (
      <div className="flex items-start gap-2">
        <RefreshCw className="w-4 h-4 text-yellow-400 shrink-0 mt-0.5" />
        <div>
          <p className="text-sm text-foreground">{titre}</p>
          {reste.length > 0 && <p className="text-xs text-muted-foreground italic mt-1">"{reste.join(" — ")}"</p>}
          <span className="text-xs text-muted-foreground">par {userName}</span>
        </div>
      </div>
    );
  }

  if (data.action === "apporteur_source_change") {
    return (
      <div className="flex items-start gap-2">
        <RefreshCw className="w-4 h-4 text-violet-400 shrink-0 mt-0.5" />
        <div>
          <p className="text-sm text-foreground">
            Source du lead modifiée par l'apporteur :{" "}
            <code className="text-[11px] bg-violet-500/10 px-1 py-0.5 rounded">{data.old_value || "—"}</code>
            {" → "}
            <code className="text-[11px] bg-violet-500/10 px-1 py-0.5 rounded">{data.new_value || "—"}</code>
          </p>
          {data.note && <p className="text-xs text-muted-foreground italic mt-1">{data.note}</p>}
          <span className="text-xs text-muted-foreground">par {userName}</span>
        </div>
      </div>
    );
  }

  // Follow-up confié à un autre membre (11/12/2026)
  if (data.action === "follow_up_reaffecte") {
    return (
      <div className="flex items-start gap-2">
        <UserCheck className="w-4 h-4 text-pink-400 shrink-0 mt-0.5" />
        <div>
          <p className="text-sm text-foreground">
            Follow-up confié à <strong>{data.new_value || "—"}</strong>
            {data.old_value && <> (au lieu de {data.old_value})</>}
          </p>
          <span className="text-xs text-muted-foreground">par {userName}</span>
        </div>
      </div>
    );
  }

  return <p className="text-sm text-muted-foreground">Activité lead : {data.action}</p>;
}

/* ─── Call Event ─── */
const EVENT_TYPE_LABELS: Record<string, string> = {
  appel_offert_vsl_a: "Appel VSL A",
  appel_offert_vsl_b: "Appel VSL B",
  appel_setting_webi: "Appel Setting Webi",
  inscription_conference: "Conférence",
  appel_organique: "Appel Organique",
  appel_vsl_tunnel: "Appel VSL (tunnel)",
  appel_temoignages: "Appel Témoignages",
};

function CallEvent({ data, userTz, contact }: { data: any; userTz: string; contact: ContactDetail | null }) {
  const typeLabel = data.event_type_label || (data.event_type ? (EVENT_TYPE_LABELS[data.event_type] || data.event_type) : "Appel");
  // Statut ACTUEL du call (07/12/2026) : avant, toujours « Planifié », d'où plusieurs RDV identiques dans la timeline
  const statut = data.status || "planifie";
  return (
    <>
      <div className="flex flex-wrap items-center gap-2">
        <p className="text-sm font-medium text-foreground">RDV pris · {typeLabel}</p>
        {data._deplace_vers ? (
          <Badge variant="outline" className="text-xs border-sky-500/40 bg-sky-500/10 text-sky-400">Déplacé</Badge>
        ) : (
          <Badge variant="outline" className={`text-xs ${STATUS_COLORS[statut] || ""}`}>
            {STATUS_LABELS[statut] || statut}
          </Badge>
        )}
      </div>
      {data._deplace_vers && (
        <p className="text-xs text-sky-400 flex items-center gap-1"><MoveRight className="w-3 h-3" />Déplacé au {formatDateTime(data._deplace_vers, userTz)}</p>
      )}
      {data.assigned_to_name && (
        <span className="text-xs text-muted-foreground">avec {data.assigned_to_name}</span>
      )}
      {data.scheduled_at && (
        <p className="text-xs text-muted-foreground">RDV : {formatDateTime(data.scheduled_at, userTz)}</p>
      )}
      <div className="space-y-0.5 mt-1">
        {data.raw_full_name && data.raw_full_name !== contact?.full_name && (
          <p className="text-xs text-muted-foreground">Prénom saisi : {data.raw_full_name}</p>
        )}
        {data.raw_email && data.raw_email !== contact?.email && (
          <p className="text-xs text-muted-foreground">Email saisi : {data.raw_email}</p>
        )}
        {data.raw_phone && data.raw_phone !== contact?.phone_normalized && (
          <p className="text-xs text-muted-foreground">Tél saisi : {data.raw_phone}</p>
        )}
      </div>
    </>
  );
}

/* ─── Call Activity Event ─── */
function CallActivityEvent({ data, userTz }: { data: any; userTz: string }) {
  const userName = data.profiles?.full_name || "Inconnu";

  if (data.action === "status_change") {
    return (
      <div className="flex items-center gap-2 flex-wrap">
        <RefreshCw className="w-4 h-4 text-blue-400 shrink-0" />
        <p className="text-sm text-foreground">
          Statut call : <strong>{STATUS_LABELS[data.old_value] || data.old_value}</strong> → <strong>{STATUS_LABELS[data.new_value] || data.new_value}</strong>
        </p>
        <span className="text-xs text-muted-foreground">par {userName}</span>
      </div>
    );
  }

  if (data.action === "note_added") {
    return (
      <div className="flex items-start gap-2">
        <MessageSquare className="w-4 h-4 text-yellow-400 shrink-0 mt-0.5" />
        <div>
          <p className="text-sm text-muted-foreground">Note call ajoutée par {userName}</p>
          {data.note && <p className="text-xs text-muted-foreground italic mt-1">"{data.note}"</p>}
        </div>
      </div>
    );
  }

  if (data.action === "reassigned") {
    return (
      <div className="flex items-center gap-2 flex-wrap">
        <UserCheck className="w-4 h-4 text-gold-400 shrink-0" />
        <p className="text-sm text-foreground">
          Call confié à <strong>{data._resolved_name || data.new_value || "—"}</strong>
          {data._resolved_old_name && <> (au lieu de {data._resolved_old_name})</>}
        </p>
        <span className="text-xs text-muted-foreground">par {userName}</span>
      </div>
    );
  }

  // RDV déplacé sans nouveau call (moteur de RDV, 07/12/2026) : ancienne → nouvelle date
  if (data.action === "deplace") {
    return (
      <div className="flex items-start gap-2">
        <MoveRight className="w-4 h-4 text-sky-400 shrink-0 mt-0.5" />
        <div>
          <p className="text-sm text-foreground">
            RDV déplacé{data.old_value ? <> du <strong>{formatDateTime(data.old_value, userTz)}</strong></> : null}
            {data.new_value ? <> au <strong>{formatDateTime(data.new_value, userTz)}</strong></> : null}
          </p>
          {data.note && <span className="text-xs text-muted-foreground">{data.note}</span>}
        </div>
      </div>
    );
  }

  // Call ajouté à la main (07/12/2026) : la note dit qui l'a ajouté, sur quel agenda et à qui il est confié.
  if (data.action === "cree_manuellement") {
    return (
      <div className="flex items-center gap-2 flex-wrap">
        <Pencil className="w-4 h-4 text-cyan-400 shrink-0" />
        <p className="text-sm text-foreground">{data.note || "Call ajouté à la main"}</p>
      </div>
    );
  }

  // Follow-up confié à un autre membre (11/12/2026)
  if (data.action === "follow_up_reaffecte") {
    return (
      <div className="flex items-start gap-2">
        <UserCheck className="w-4 h-4 text-pink-400 shrink-0 mt-0.5" />
        <div>
          <p className="text-sm text-foreground">
            Follow-up confié à <strong>{data.new_value || "—"}</strong>
            {data.old_value && <> (au lieu de {data.old_value})</>}
          </p>
          <span className="text-xs text-muted-foreground">par {userName}</span>
        </div>
      </div>
    );
  }

  return <p className="text-sm text-muted-foreground">Activité call : {data.action}</p>;
}

/* ─── Sale Event ─── */
function SaleEvent({ data }: { data: any }) {
  return (
    <>
      <div className="flex items-center gap-2">
        <p className="text-sm font-medium text-foreground">Vente - {data.product}</p>
      </div>
      <p className="text-sm font-semibold text-foreground">{data.amount_ht?.toLocaleString("fr-FR")} € HT</p>
      <div className="flex flex-wrap items-center gap-1.5">
        {data.payment_status && (
          <Badge variant="outline" className={`text-xs ${STATUS_COLORS[data.payment_status] || ""}`}>
            {STATUS_LABELS[data.payment_status] || data.payment_status}
          </Badge>
        )}
      </div>
      <PubOrigine leadId={data.lead_origine_id} prefixe="Vente amenée par la pub" />
    </>
  );
}
