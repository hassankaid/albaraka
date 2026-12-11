import { useState, useEffect } from "react";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/hooks/useAuth";
import { useToast } from "@/hooks/use-toast";
import { Tables } from "@/integrations/supabase/types";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Separator } from "@/components/ui/separator";
import { AlertTriangle, PhoneCall, Save } from "lucide-react";
import { formatDateTime } from "@/lib/formatDate";
import {
  LEAD_TAGS,
  LEAD_TAG_CATEGORIES,
  LEAD_TAG_CATEGORY_CLASSES,
  getTagsByCategory,
  type LeadTagDefinition,
} from "@/lib/leadTags";
import { PRIORITE_BADGES, PRIORITE_LABELS, peutVoirScoring, questionnaireComplet, type Priorite } from "@/lib/leadScoring";
import { SaisieQuestionnaire } from "@/components/leads/SaisieQuestionnaire";

// relance_* : système de relances (15/10/2026), pas encore dans les types générés
type LeadEnriched = Tables<"leads_enriched"> & {
  // lead scoring /100 (28/10/2026)
  quiz_priorite?: Priorite | null;
  quiz_score_100?: number | null;
  quiz_saisi_par?: string | null;
  quiz_answers?: Record<string, string> | null;
  relance_etape?: number | null;
  relance_derniere_le?: string | null;
  premiere_action_le?: string | null;
};

import { LEAD_STATUS_COLORS, LEAD_STATUS_LABELS, STATUT_RAPPEL, getLeadStatusListForLevel, STATUT_FOLLOW_UP, MOTIFS_FOLLOW_UP } from "@/lib/leadConfig";
import { SuiviRelances } from "@/components/leads/Relances";
import { ChampsFollowUp } from "@/components/leads/FollowUp";
import FollowUpEnCours, { clePersonne } from "@/components/followups/FollowUpEnCours";
import { estAVenir } from "@/lib/followUps";
import { STATUT_RELANCE } from "@/lib/relances";
import { estAds, useCanaux } from "@/lib/leadSources";
import { delaiTraitement } from "@/lib/delaiTraitement";
import { BadgeHorsZone } from "@/components/leads/HorsZone";
import { ReponsesPostConf } from "@/components/leads/ReponsesPostConf";

export { LEAD_STATUS_COLORS, LEAD_STATUS_LABELS };

// Statuses that trigger instant recycling (unassign + route to CEO's "À recycler" queue)
const INSTANT_RECYCLE_STATUSES = ["pas_de_reponse", "pas_de_reponse_post_conference"] as const;



interface Props {
  lead: LeadEnriched | null;
  open: boolean;
  onClose: () => void;
  onSuccess: () => void;
  onOpenContact: (contactId: string) => void;
}

export default function ProcessLeadModal({ lead, open, onClose, onSuccess, onOpenContact }: Props) {
  const { profile: user } = useAuth();
  const { toast } = useToast();
  const [status, setStatus] = useState("");
  const [note, setNote] = useState("");
  const [saving, setSaving] = useState(false);
  const [otherLeadsCount, setOtherLeadsCount] = useState(0);
  const [selectedTagKeys, setSelectedTagKeys] = useState<Set<string>>(new Set());
  const [originalTagKeys, setOriginalTagKeys] = useState<Set<string>>(new Set());
  const [saisieOuverte, setSaisieOuverte] = useState(false);
  const [demandeRappel, setDemandeRappel] = useState<{ le: string; note: string | null } | null>(null);
  // Follow-up (22/11/2026) : date de relance obligatoire + motif
  const [fuLe, setFuLe] = useState("");
  const [fuMotif, setFuMotif] = useState<string>(MOTIFS_FOLLOW_UP[0]);
  const [fuPrecision, setFuPrecision] = useState("");
  const [fuHeure, setFuHeure] = useState("");

  const canEdit = !!lead && (lead.assigned_to === user?.id || user?.role === "ceo");

  // Liste des statuts manuellement sélectionnables, adaptée au rôle/niveau du user
  // courant. Les collaborateurs intermédiaires n'ont pas accès à "Pas de réponse"
  // (réservé aux confirmés car déclenche un recyclage instantané du lead).
  const statusList = getLeadStatusListForLevel(user?.role, user?.collaborateur_level);
  const { data: canaux } = useCanaux();
  const estLeadPub = !!lead && (canaux ? estAds(lead as unknown as Parameters<typeof estAds>[0], canaux) : false);

  useEffect(() => {
    if (lead && open) {
      setStatus(lead.status || "nouveau");
      setNote("");
      // « Rappel demandé » (24/11/2026) : quand et pourquoi la personne a demandé l'appel
      setDemandeRappel(null);
      if (lead.id && lead.status === STATUT_RAPPEL) {
        supabase
          .from("lead_activities")
          .select("created_at, note")
          .eq("lead_id", lead.id)
          .eq("action", "rappel_demande")
          .order("created_at", { ascending: true })
          .limit(1)
          .then(({ data }) => {
            const d = data?.[0];
            if (d) setDemandeRappel({ le: d.created_at, note: d.note });
          });
      }
      setFuLe("");
      setFuHeure("");
      setFuMotif(MOTIFS_FOLLOW_UP[0]);
      setFuPrecision("");
      // Check other leads for this contact
      if (lead.contact_id) {
        supabase
          .from("leads")
          .select("id", { count: "exact", head: true })
          .eq("contact_id", lead.contact_id)
          .neq("id", lead.id!)
          .then(({ count }) => setOtherLeadsCount(count || 0));
      }
      // Charge les tags existants du lead
      if (lead.id) {
        supabase
          .from("lead_tags")
          .select("tag_key")
          .eq("lead_id", lead.id)
          .then(({ data }) => {
            const keys = new Set((data || []).map((r: any) => r.tag_key as string));
            setSelectedTagKeys(keys);
            setOriginalTagKeys(new Set(keys));
          });
      }
    }
  }, [lead, open]);

  const toggleTag = (def: LeadTagDefinition) => {
    if (!canEdit) return;
    setSelectedTagKeys((prev) => {
      const next = new Set(prev);
      const isActive = next.has(def.key);
      if (def.category === "budget" && !isActive) {
        // Single-select : retire les autres tags budget avant d'ajouter
        LEAD_TAGS.filter((t) => t.category === "budget").forEach((t) => next.delete(t.key));
      }
      if (isActive) next.delete(def.key);
      else next.add(def.key);
      return next;
    });
  };

  if (!lead) return null;

  const commentaireBudgetManquant =
    status === "pas_qualifie" &&
    selectedTagKeys.has("zero_budget") &&
    (status !== lead.status || !originalTagKeys.has("zero_budget")) &&
    note.trim().length === 0;

  const handleSave = async () => {
    if (!user || !lead.id) return;
    setSaving(true);

    try {
      const oldStatus = lead.status;
      const statusChanged = status !== oldStatus;
      const hasNote = note.trim().length > 0;

      // Diff tags
      const tagsToAdd = Array.from(selectedTagKeys).filter((k) => !originalTagKeys.has(k));
      const tagsToRemove = Array.from(originalTagKeys).filter((k) => !selectedTagKeys.has(k));
      const tagsChanged = tagsToAdd.length > 0 || tagsToRemove.length > 0;

      // Follow-up (08/12/2026) : date ET heure obligatoires, enregistré par la fonction du serveur.
      // Un lead déjà en follow-up se reporte par le compte rendu du follow-up.
      const motifFollowUp = fuMotif === "Autre" ? fuPrecision.trim() || "Autre" : fuMotif;
      const followUpChange = statusChanged && status === STATUT_FOLLOW_UP;
      if (followUpChange && (!fuLe || !fuHeure)) {
        toast({ title: "Date et heure obligatoires", description: "Choisis quand recontacter ce lead.", variant: "destructive" });
        setSaving(false);
        return;
      }
      if (followUpChange && !estAVenir(fuLe, fuHeure)) {
        toast({ title: "Date passée", description: "Choisis une date et une heure à venir.", variant: "destructive" });
        setSaving(false);
        return;
      }

      if (!statusChanged && !hasNote && !tagsChanged && !followUpChange) {
        toast({ title: "Aucune modification" });
        setSaving(false);
        return;
      }

      // « Pas qualifié » pour budget (cahier des charges du lead scoring, 28/10/2026) :
      // le setter rapporte ce que le lead a dit au téléphone, pas sa réponse au
      // questionnaire — 3 des 10 ventes avaient coché « moins de 500 € ».
      if (commentaireBudgetManquant) {
        toast({
          title: "Commentaire obligatoire",
          description: "« Pas qualifié » avec « Zéro budget » : écris ce que le lead t'a dit au téléphone sur son budget.",
          variant: "destructive",
        });
        setSaving(false);
        return;
      }

      const shouldInstantRecycle =
        statusChanged && (INSTANT_RECYCLE_STATUSES as readonly string[]).includes(status);
      // « Perdu » d'un setter (16/11/2026) : un lead de publicité perdu par un intermédiaire
      // part dans Lead Setting DM et n'est plus visible par lui. La modification passe donc
      // par la fonction du serveur, en DERNIER (note et tags enregistrés avant).
      const perduParServeur = statusChanged && status === "perdu" && user.role === "collaborateur";

      if (followUpChange) {
        const { error: fuErr } = await (supabase as any).rpc("mettre_en_follow_up", {
          p_lead_id: lead.id,
          p_le: fuLe,
          p_motif: motifFollowUp,
          p_note: null,
          p_heure: fuHeure,
        });
        if (fuErr) throw new Error(fuErr.message || "Erreur follow-up");
      } else if (statusChanged && !perduParServeur) {
        if (shouldInstantRecycle) {
          // Recyclage atomique via RPC SECURITY DEFINER
          // (contourne un edge case RLS qui bloquait l'UPDATE direct quand
          // la NEW row après recyclage n'est plus visible par le collab)
          const reason =
            status === "pas_de_reponse_post_conference"
              ? "pas de réponse après conférence"
              : "pas de réponse";
          const { error: rpcErr } = await (supabase as any).rpc("recycle_lead_by_setter", {
            p_lead_id: lead.id,
            p_new_status: status,
            p_reason: reason,
          });
          if (rpcErr) throw new Error(rpcErr.message || "Erreur recyclage");
        } else {
          // Changement de statut simple (pas de recyclage)
          const { error: updErr } = await supabase
            .from("leads")
            .update({ status, updated_at: new Date().toISOString() })
            .eq("id", lead.id);
          if (updErr) throw new Error(updErr.message || "Erreur mise à jour du statut");

          const { error: actErr } = await supabase.from("lead_activities").insert({
            lead_id: lead.id,
            user_id: user.id,
            action: "status_change",
            old_value: oldStatus,
            new_value: status,
          });
          if (actErr) console.warn("lead_activities insert failed:", actErr);
        }
      }

      if (hasNote) {
        await supabase
          .from("leads")
          .update({ notes: note.trim(), updated_at: new Date().toISOString() })
          .eq("id", lead.id);

        await supabase.from("lead_activities").insert({
          lead_id: lead.id,
          user_id: user.id,
          action: "note_added",
          note: note.trim(),
        });
      }

      if (tagsToRemove.length > 0) {
        await supabase
          .from("lead_tags")
          .delete()
          .eq("lead_id", lead.id)
          .in("tag_key", tagsToRemove);

        await supabase.from("lead_activities").insert(
          tagsToRemove.map((tag_key) => ({
            lead_id: lead.id!,
            user_id: user.id,
            action: "tag_removed",
            new_value: tag_key,
          }))
        );
      }

      if (tagsToAdd.length > 0) {
        const rows = tagsToAdd
          .map((tag_key) => {
            const def = LEAD_TAGS.find((t) => t.key === tag_key);
            if (!def) return null;
            return {
              lead_id: lead.id!,
              tag_key,
              tag_category: def.category,
              created_by: user.id,
            };
          })
          .filter(Boolean) as any[];

        if (rows.length > 0) {
          await supabase.from("lead_tags").insert(rows);

          await supabase.from("lead_activities").insert(
            tagsToAdd.map((tag_key) => ({
              lead_id: lead.id!,
              user_id: user.id,
              action: "tag_added",
              new_value: tag_key,
            }))
          );
        }
      }

      if (tagsChanged) {
        setOriginalTagKeys(new Set(selectedTagKeys));
      }

      if (perduParServeur) {
        const { error: perduErr } = await (supabase as any).rpc("apporteur_update_lead_status", {
          p_lead_id: lead.id,
          p_new_status: "perdu",
          p_note: null,
        });
        if (perduErr) throw new Error(perduErr.message || "Erreur mise à jour du statut");
      }

      toast({ title: "Lead mis à jour" });
      onSuccess();
      onClose();
    } catch (e: any) {
      console.error("[ProcessLeadModal] save error:", e);
      toast({
        title: "Erreur",
        description: e?.message ?? "Impossible de sauvegarder.",
        variant: "destructive",
      });
    } finally {
      setSaving(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={(v) => !v && onClose()}>
      <DialogContent className="sm:max-w-2xl max-h-[90vh] flex flex-col gap-0 p-0 bg-card border-border">
        <DialogHeader className="px-6 pt-6 pb-4 border-b border-border shrink-0">
          <DialogTitle className="text-foreground">
            {canEdit ? "Traiter le lead" : "Consulter le lead"}
          </DialogTitle>
        </DialogHeader>

        <div className="flex-1 overflow-y-auto px-6 py-4 space-y-4">
        {/* Section 1: Lead info */}
        <div className="space-y-2">
          <h4 className="text-sm font-semibold text-foreground">Infos du lead</h4>
          <div className="grid grid-cols-2 gap-x-4 gap-y-1.5 text-sm">
            <span className="text-muted-foreground">Nom</span>
            <span className="text-foreground">{lead.raw_full_name || "—"}</span>
            <span className="text-muted-foreground">Email</span>
            <span className="text-foreground truncate">{lead.raw_email || "—"}</span>
            <span className="text-muted-foreground">Téléphone</span>
            <span className="flex items-center gap-1.5 text-foreground">
              {lead.raw_phone || "—"}
              <BadgeHorsZone tel={lead.raw_phone || lead.contact_phone} />
            </span>
            <span className="text-muted-foreground">Source</span>
            <span className="text-foreground">{lead.source_label || "—"}</span>
            <span className="text-muted-foreground">Date d'entrée</span>
            <span className="text-foreground">{lead.created_at ? formatDateTime(lead.created_at, user?.timezone || "Europe/Paris") : "—"}</span>
            <span className="text-muted-foreground">Délai de traitement</span>
            <span className="text-foreground">{delaiTraitement(lead)?.texte ?? "—"}</span>
            <span className="text-muted-foreground">Apporteur</span>
            <span className="text-foreground">{lead.apporteur_name || "—"}</span>
            <span className="text-muted-foreground">Setter</span>
            <span className="text-foreground">{lead.assigned_to_name || "Non assigné"}</span>
          </div>
        </div>

        <Separator />

        {/* Section 2: Contact alert */}
        {lead.contact_id && otherLeadsCount > 0 && (
          <>
            <Alert className="border-yellow-500/30 bg-yellow-500/10">
              <AlertTriangle className="h-4 w-4 text-yellow-400" />
              <AlertDescription className="text-yellow-300 text-xs">
                ⚠️ Ce contact a {otherLeadsCount} autre{otherLeadsCount > 1 ? "s" : ""} lead{otherLeadsCount > 1 ? "s" : ""}
              </AlertDescription>
            </Alert>
            <Separator />
          </>
        )}

        {lead.status === STATUT_RAPPEL && (
          <>
            <Alert className="border-rose-400/60 bg-rose-500/15" data-testid="encadre-rappel">
              <PhoneCall className="h-4 w-4 text-rose-300" />
              <AlertDescription className="text-rose-100 text-xs space-y-1">
                <p className="font-semibold">
                  Cette personne a demandé à être rappelée
                  {demandeRappel ? ` le ${formatDateTime(demandeRappel.le, user?.timezone || "Europe/Paris")}` : ""} au formulaire de rendez-vous.
                </p>
                {demandeRappel?.note && /question 2/.test(demandeRappel.note) && <p>Motif : pas encore décidé(e).</p>}
                {demandeRappel?.note && /question 5/.test(demandeRappel.note) && <p>Motif : le budget est un frein.</p>}
                <p>À appeler en priorité, puis choisis le résultat de l'appel ci-dessous. Pas de réponse : « À relancer ».</p>
              </AlertDescription>
            </Alert>
            <Separator />
          </>
        )}

        {/* Formulaire post-conférence v2 (28/11/2026) : réponses visibles par le closer */}
        <ReponsesPostConf email={lead.raw_email || lead.contact_email} telephone={lead.raw_phone || lead.contact_phone} />

        {/* Section 3: Status change */}
        <div className="space-y-2">
          <h4 className="text-sm font-semibold text-foreground">Statut</h4>
          <Select value={status} onValueChange={setStatus} disabled={!canEdit}>
            <SelectTrigger className="bg-background">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {lead.status === STATUT_RAPPEL && (
                <SelectItem value={STATUT_RAPPEL}>{LEAD_STATUS_LABELS[STATUT_RAPPEL]} (à appeler)</SelectItem>
              )}
              {statusList.map((item) => (
                <SelectItem key={item.value} value={item.value}>
                  {item.label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          {lead.status !== "perdu" && status === "perdu" && user?.collaborateur_level === "intermediaire" && estLeadPub && (
            <p className="text-xs text-muted-foreground">
              Lead de publicité : il part dans « Lead Setting DM » pour être relancé par message par un Setter DM, et sort de tes leads.
            </p>
          )}
          {lead.status === STATUT_FOLLOW_UP && status === STATUT_FOLLOW_UP && (
            <FollowUpEnCours
              personne={clePersonne(lead.contact_id, lead.id)}
              nom={lead.contact_full_name || lead.raw_full_name || undefined}
              peutAgir={(fu) => fu.responsable_id === user?.id || user?.role === "ceo"}
              onChange={onSuccess}
            />
          )}
          {lead.status !== STATUT_FOLLOW_UP && status === STATUT_FOLLOW_UP && (
            <ChampsFollowUp
              le={fuLe} onLe={setFuLe} heure={fuHeure} onHeure={setFuHeure} motif={fuMotif} onMotif={setFuMotif}
              precision={fuPrecision} onPrecision={setFuPrecision} disabled={!canEdit}
            />
          )}
          {lead.status !== STATUT_RELANCE && status === STATUT_RELANCE && (
            <p className="text-xs text-muted-foreground">
              Le lead démarre le suivi des relances : Relance 1 à 3 puis recyclage s'il ne répond pas. S'il a déjà été recyclé sans réponse, il démarre à la Relance 4 et passe en « Perdu » après la 6ᵉ.
            </p>
          )}
        </div>

        {/* Section 3 ter : suivi des relances (lead déjà « À relancer ») */}
        {lead.status === STATUT_RELANCE && status === STATUT_RELANCE && (
          <SuiviRelances
            lead={lead}
            modifiable={canEdit}
            onFait={() => {
              onSuccess();
              onClose();
            }}
          />
        )}

        <Separator />

        {/* Questionnaire : priorité d'appel, ou saisie des réponses au téléphone (28/10/2026) */}
        <div className="space-y-2" data-testid="section-questionnaire">
          <h4 className="text-sm font-semibold text-foreground">Questionnaire</h4>
          {/* Lettre et note : CEO, agence et accès ouvert par le CEO seulement (11/12/2026) ; les autres
              voient que le questionnaire est rempli (la base leur masque la note). */}
          {lead.quiz_priorite || (!peutVoirScoring(user) && questionnaireComplet(lead.quiz_answers)) ? (
            <div className="flex flex-wrap items-center gap-2 text-xs">
              {lead.quiz_priorite ? (
                <span className={`rounded-md border px-2 py-0.5 font-semibold ${PRIORITE_BADGES[lead.quiz_priorite]}`}>
                  {lead.quiz_priorite} · {PRIORITE_LABELS[lead.quiz_priorite]} · {lead.quiz_score_100}/100
                </span>
              ) : (
                <span className="rounded-md border px-2 py-0.5 font-semibold text-foreground/80">Questionnaire rempli</span>
              )}
              {lead.quiz_saisi_par && <span className="text-muted-foreground">saisi par le setter</span>}
              {lead.quiz_saisi_par && canEdit && (
                <Button variant="link" size="sm" className="h-auto p-0 text-xs" onClick={() => setSaisieOuverte(true)}>
                  Modifier les réponses
                </Button>
              )}
            </div>
          ) : (
            <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
              Le lead n'a pas rempli le questionnaire.
              {canEdit && (
                <Button variant="outline" size="sm" className="h-7 text-xs" onClick={() => setSaisieOuverte(true)}>
                  Saisir ses réponses
                </Button>
              )}
            </div>
          )}
        </div>

        <Separator />

        {/* Section 3 bis: Étiquettes */}
        <div className="space-y-3">
          <h4 className="text-sm font-semibold text-foreground">Étiquettes</h4>
          {LEAD_TAG_CATEGORIES.map((cat) => {
            const tags = getTagsByCategory(cat.key);
            const classes = LEAD_TAG_CATEGORY_CLASSES[cat.key];
            return (
              <div key={cat.key} className="space-y-1.5">
                <div className="flex items-center gap-2">
                  <span className="text-xs font-medium text-muted-foreground uppercase tracking-wider">
                    {cat.label}
                  </span>
                  {cat.hint && (
                    <span className="text-[10px] text-muted-foreground/70">({cat.hint})</span>
                  )}
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {tags.map((def) => {
                    const active = selectedTagKeys.has(def.key);
                    return (
                      <button
                        key={def.key}
                        type="button"
                        disabled={!canEdit}
                        onClick={() => toggleTag(def)}
                        className={`text-xs px-2.5 py-1 rounded-full border transition-colors ${
                          active ? classes.active : classes.inactive
                        } ${!canEdit ? "opacity-60 cursor-not-allowed" : "cursor-pointer"}`}
                      >
                        {def.label}
                      </button>
                    );
                  })}
                </div>
              </div>
            );
          })}
        </div>

        <Separator />

        {/* Section 4: Note */}
        <div className="space-y-2">
          <h4 className="text-sm font-semibold text-foreground">Note</h4>
          {lead.notes && (
            <p className="text-xs text-muted-foreground italic bg-muted/50 rounded p-2">
              Note actuelle : {lead.notes}
            </p>
          )}
          <Textarea
            placeholder="Ajouter un commentaire..."
            value={note}
            onChange={(e) => setNote(e.target.value)}
            className="bg-background min-h-[80px]"
            disabled={!canEdit}
          />
          {commentaireBudgetManquant && (
            <p className="text-xs text-amber-500" data-testid="commentaire-budget-obligatoire">
              Obligatoire avec « Pas qualifié » et « Zéro budget » : ce que le lead a dit au téléphone sur son budget.
            </p>
          )}
        </div>
        </div>

        {/* Save or read-only message */}
        <div className="px-6 pb-6 pt-4 border-t border-border shrink-0">
          {canEdit ? (
            <Button onClick={handleSave} disabled={saving} className="w-full gap-2">
              <Save className="h-4 w-4" />
              {saving ? "Enregistrement..." : "Enregistrer"}
            </Button>
          ) : (
            <p className="text-xs text-muted-foreground text-center py-2">
              Seul {lead.assigned_to_name || "le collaborateur assigné"} ou le CEO peut modifier ce lead
            </p>
          )}
        </div>
        {lead.id && (
          <SaisieQuestionnaire
            leadId={lead.id}
            nom={lead.raw_full_name}
            reponsesInitiales={lead.quiz_saisi_par ? lead.quiz_answers : null}
            open={saisieOuverte}
            onOpenChange={setSaisieOuverte}
            onSaisi={() => {
              onSuccess();
              onClose();
            }}
          />
        )}
      </DialogContent>
    </Dialog>
  );
}
