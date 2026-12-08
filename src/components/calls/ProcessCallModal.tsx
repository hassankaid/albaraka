import { useState, useEffect } from "react";
import { ReponsesPostConf } from "@/components/leads/ReponsesPostConf";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/hooks/useAuth";
import { useToast } from "@/hooks/use-toast";
import { Tables } from "@/integrations/supabase/types";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import HistoriqueCallsPersonne from "@/components/calls/HistoriqueCallsPersonne";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Separator } from "@/components/ui/separator";
import { AlertTriangle, Save, UserCheck } from "lucide-react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { formatDateTime } from "@/lib/formatDate";
import ActionsRdvAgenda from "@/components/agenda/ActionsRdvAgenda";
import { MOTIFS_FOLLOW_UP } from "@/lib/leadConfig";
import FollowUpEnCours, { clePersonne } from "@/components/followups/FollowUpEnCours";
import ChampsDateHeure from "@/components/followups/ChampsDateHeure";
import { estAVenir, heureDeBase } from "@/lib/followUps";

type CallEnriched = Tables<"calls_enriched">;

// Fonctions ajoutées le 10/11/2026, absentes des types générés.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const db = supabase as any;

interface CloserPossible {
  id: string;
  full_name: string;
  habituel: boolean;
}

export const CALL_STATUS_COLORS: Record<string, string> = {
  planifie: "bg-blue-500/20 text-blue-300 border-blue-500/30",
  annule: "bg-muted text-muted-foreground border-border",
  no_show: "bg-red-500/20 text-red-300 border-red-500/30",
  pas_interesse: "bg-orange-500/20 text-orange-300 border-orange-500/30",
  disqualifie: "bg-orange-400/20 text-orange-300 border-orange-400/30",
  non_close: "bg-red-400/20 text-red-300 border-red-400/30",
  renvoye_pole_vente: "bg-blue-600/20 text-blue-300 border-blue-600/30",
  renvoye_conference: "bg-gold-500/20 text-gold-300 border-gold-500/30",
  rediffusion: "bg-gold-300/20 text-gold-200 border-gold-300/30",
  follow_up: "bg-yellow-500/20 text-yellow-300 border-yellow-500/30",
  close: "bg-emerald-500/20 text-emerald-300 border-emerald-500/30",
  // Legacy
  effectue: "bg-emerald-400/20 text-emerald-300 border-emerald-400/30",
};

export const CALL_STATUS_LABELS: Record<string, string> = {
  planifie: "Planifié",
  annule: "Annulé",
  no_show: "No show",
  pas_interesse: "Pas intéressé",
  disqualifie: "Disqualifié",
  non_close: "Non close",
  renvoye_pole_vente: "Renvoi Pôle Vente",
  renvoye_conference: "Renvoi Conférence",
  rediffusion: "Rediffusion",
  follow_up: "Follow up",
  close: "Close",
  // Legacy
  effectue: "Effectué",
};

export const STATUS_LIST = [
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

interface Props {
  call: CallEnriched | null;
  open: boolean;
  onClose: () => void;
  onSuccess: () => void;
  onOpenContact: (contactId: string) => void;
}

export default function ProcessCallModal({ call, open, onClose, onSuccess, onOpenContact }: Props) {
  // Rendez-vous pris par le moteur interne (28/11/2026) : actions dédiées, jamais de changement direct du closer.
  const rdvAgenda = (call as { calendly_event_id?: string | null } | null)?.calendly_event_id?.startsWith("agenda:")
    ? (call as { calendly_event_id: string }).calendly_event_id.slice("agenda:".length)
    : null;
  const { profile: user } = useAuth();
  const { toast } = useToast();
  const qc = useQueryClient();
  const [status, setStatus] = useState("");
  // Follow-up (refonte du 08/12/2026) : date ET heure, via mettre_call_en_follow_up
  const [fuLe, setFuLe] = useState("");
  const [fuHeure, setFuHeure] = useState("");
  const [fuMotif, setFuMotif] = useState("");
  const [note, setNote] = useState("");
  const [saving, setSaving] = useState(false);
  const [otherLeadsCount, setOtherLeadsCount] = useState(0);
  const [otherCallsCount, setOtherCallsCount] = useState(0);
  const [changement, setChangement] = useState(false);
  const [nouveauCloser, setNouveauCloser] = useState("");
  const [confiage, setConfiage] = useState(false);

  const { data: closers } = useQuery({
    queryKey: ["closers-possibles"],
    enabled: open && changement,
    staleTime: 5 * 60_000,
    queryFn: async (): Promise<CloserPossible[]> => {
      const { data, error } = await db.rpc("closers_possibles");
      if (error) throw error;
      return (data ?? []) as CloserPossible[];
    },
  });

  useEffect(() => {
    if (call && open) {
      setStatus(call.status || "planifie");
      setNote("");
      setFuLe("");
      setFuHeure("");
      setFuMotif("");
      setChangement(false);
      setNouveauCloser("");
      if (call.contact_id) {
        Promise.all([
          supabase
            .from("leads")
            .select("id", { count: "exact", head: true })
            .eq("contact_id", call.contact_id),
          supabase
            .from("calls")
            .select("id", { count: "exact", head: true })
            .eq("contact_id", call.contact_id)
            .neq("id", call.id!),
        ]).then(([leadsRes, callsRes]) => {
          setOtherLeadsCount(leadsRes.count || 0);
          setOtherCallsCount(callsRes.count || 0);
        });
      }
    }
  }, [call, open]);

  if (!call) return null;

  const handleSave = async () => {
    if (!user || !call.id) return;
    setSaving(true);

    try {
      const oldStatus = call.status;
      const statusChanged = status !== oldStatus;
      const hasNote = note.trim().length > 0;

      const versFollowUp = statusChanged && status === "follow_up";
      if (versFollowUp && (!fuLe || !fuHeure)) {
        toast({ title: "Date et heure obligatoires", description: "Choisis quand recontacter ce prospect.", variant: "destructive" });
        setSaving(false);
        return;
      }
      if (versFollowUp && !estAVenir(fuLe, fuHeure)) {
        toast({ title: "Date passée", description: "Choisis une date et une heure à venir.", variant: "destructive" });
        setSaving(false);
        return;
      }

      if (!statusChanged && !hasNote) {
        toast({ title: "Aucune modification" });
        setSaving(false);
        return;
      }

      if (versFollowUp) {
        // Le call passe « Follow up » et un follow-up est créé (activité tracée par la base)
        const { error } = await db.rpc("mettre_call_en_follow_up", {
          p_call_id: call.id, p_le: fuLe, p_heure: fuHeure, p_motif: fuMotif || null, p_note: null,
        });
        if (error) throw error;
      }

      const updatePayload: Record<string, any> = { updated_at: new Date().toISOString() };
      if (statusChanged && !versFollowUp) updatePayload.status = status;
      if (hasNote) updatePayload.closer_notes = note.trim();

      if (Object.keys(updatePayload).length > 1) {
        const { error: erreurMaj } = await supabase.from("calls").update(updatePayload).eq("id", call.id);
        if (erreurMaj) throw erreurMaj;
      }

      if (statusChanged && !versFollowUp) {
        await supabase.from("call_activities").insert({
          call_id: call.id,
          user_id: user.id,
          action: "status_change",
          old_value: oldStatus,
          new_value: status,
        });
      }

      if (hasNote) {
        await supabase.from("call_activities").insert({
          call_id: call.id,
          user_id: user.id,
          action: "note_added",
          note: note.trim(),
        });
      }

      toast({ title: "Call mis à jour" });
      qc.invalidateQueries({ queryKey: ["mes-follow-ups"] });
      qc.invalidateQueries({ queryKey: ["follow-ups-personne"] });
      onSuccess();
      onClose();
    } catch (e) {
      toast({ title: "Erreur", description: (e as { message?: string })?.message, variant: "destructive" });
    } finally {
      setSaving(false);
    }
  };

  const enFollowUp = call.status === "follow_up";
  const personne = clePersonne(call.contact_id, (call as { lead_id?: string | null }).lead_id);

  const userTz = user?.timezone || "Europe/Paris";
  const canEdit = call.assigned_to === user?.id || user?.role === "ceo";
  // Confier le call à un autre closer (10/11/2026) : le CEO, ou le closer actuel du call.
  const peutConfier = canEdit;

  const confier = async () => {
    if (!call.id || !nouveauCloser) return;
    setConfiage(true);
    try {
      const { error } = await db.rpc("changer_closer_call", { p_call_id: call.id, p_nouveau: nouveauCloser });
      if (error) throw error;
      const nom = closers?.find((c) => c.id === nouveauCloser)?.full_name ?? "le nouveau closer";
      toast({ title: `Call confié à ${nom}` });
      setChangement(false);
      setNouveauCloser("");
      onSuccess();
      onClose();
    } catch (e) {
      toast({
        title: "Impossible de changer le closer",
        description: e instanceof Error ? e.message : (e as { message?: string })?.message,
        variant: "destructive",
      });
    } finally {
      setConfiage(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={(v) => !v && onClose()}>
      <DialogContent className="sm:max-w-lg max-h-[90dvh] overflow-y-auto overscroll-contain bg-card border-border">
        <DialogHeader>
          <DialogTitle className="text-foreground">
            {canEdit ? "Traiter le call" : "Consulter le call"}
          </DialogTitle>
        </DialogHeader>

        {/* Section 1: Call info */}
        <div className="space-y-2">
          <h4 className="text-sm font-semibold text-foreground">Infos du call</h4>
          <div className="grid grid-cols-2 gap-x-4 gap-y-1.5 text-sm">
            <span className="text-muted-foreground">Contact</span>
            <span className="text-foreground">{call.contact_full_name || "—"}</span>
            <span className="text-muted-foreground">Email</span>
            <span className="text-foreground truncate">{call.contact_email || "—"}</span>
            <span className="text-muted-foreground">Téléphone</span>
            <span className="text-foreground">{call.contact_phone || "—"}</span>
            <span className="text-muted-foreground">Type</span>
            <span className="text-foreground">{call.event_type_label || call.event_type || "—"}</span>
            <span className="text-muted-foreground">Date</span>
            <span className="text-foreground">{call.scheduled_at ? formatDateTime(call.scheduled_at, userTz) : "—"}</span>
            <span className="text-muted-foreground">Closer</span>
            <span className="text-foreground flex items-center gap-2">
              {call.assigned_to_name || "—"}
              {peutConfier && !changement && !rdvAgenda && (
                <Button
                  type="button"
                  variant="link"
                  size="sm"
                  className="h-auto p-0 text-xs"
                  onClick={() => setChangement(true)}
                >
                  Changer
                </Button>
              )}
            </span>
          </div>

          {rdvAgenda && call.status === "planifie" && (
            <ActionsRdvAgenda rdvId={rdvAgenda} onChange={() => { onSuccess(); onClose(); }} />
          )}

          {changement && (
            <div className="rounded-md border border-border bg-muted/30 p-3 space-y-2">
              <p className="text-xs text-muted-foreground">
                Confier ce call à un autre closer. Le rendez-vous Calendly et le lien Zoom ne changent pas : pense à
                transmettre le lien.
              </p>
              <Select value={nouveauCloser} onValueChange={setNouveauCloser}>
                <SelectTrigger className="bg-background" aria-label="Nouveau closer">
                  <SelectValue placeholder="Choisir le nouveau closer" />
                </SelectTrigger>
                <SelectContent>
                  {(closers ?? [])
                    .filter((c) => c.id !== call.assigned_to)
                    .map((c) => (
                      <SelectItem key={c.id} value={c.id}>
                        {c.full_name}
                        {c.habituel ? "" : " (pas de call récent)"}
                      </SelectItem>
                    ))}
                </SelectContent>
              </Select>
              <div className="flex gap-2 justify-end">
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  onClick={() => {
                    setChangement(false);
                    setNouveauCloser("");
                  }}
                  disabled={confiage}
                >
                  Annuler
                </Button>
                <Button type="button" size="sm" className="gap-2" onClick={confier} disabled={!nouveauCloser || confiage}>
                  <UserCheck className="h-4 w-4" />
                  {confiage ? "En cours..." : "Confier le call"}
                </Button>
              </div>
            </div>
          )}
        </div>

        {/* Formulaire post-conférence v2 (28/11/2026) : réponses du prospect */}
        <ReponsesPostConf email={call.contact_email} telephone={call.contact_phone} />

        <Separator />

        {/* Section 2: Alerts */}
        {call.contact_id && otherLeadsCount > 0 && (
          <>
            <div className="space-y-2">
              <Alert className="border-yellow-500/30 bg-yellow-500/10">
                <AlertTriangle className="h-4 w-4 text-yellow-400" />
                <AlertDescription className="text-yellow-300 text-xs">
                  ⚠️ Ce contact a {otherLeadsCount} lead{otherLeadsCount > 1 ? "s" : ""}
                </AlertDescription>
              </Alert>
            </div>
            <Separator />
          </>
        )}

        {/* Historique des RDV de la personne (07/12/2026) : remplace « Ce contact a N autres calls » */}
        {call.contact_id && <HistoriqueCallsPersonne contactId={call.contact_id} callId={call.id} userTz={userTz} separateur />}

        {/* Follow-up en cours et précédents (08/12/2026) : le résultat du call se met à jour par le compte rendu */}
        {personne && (
          <FollowUpEnCours
            personne={personne}
            nom={call.contact_full_name || undefined}
            peutAgir={(fu) => fu.responsable_id === user?.id || user?.role === "ceo"}
            onChange={onSuccess}
          />
        )}

        {/* Section 3: Status change */}
        <div className="space-y-2">
          <h4 className="text-sm font-semibold text-foreground">Statut</h4>
          {enFollowUp ? (
            <p className="text-xs text-muted-foreground" data-testid="statut-par-compte-rendu">
              Ce call est en <strong>Follow up</strong> : son résultat (Closé, Pas closé…) se met à jour par le compte rendu du follow-up.
            </p>
          ) : (
          <Select value={status} onValueChange={setStatus} disabled={!canEdit}>
            <SelectTrigger className="bg-background">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {STATUS_LIST.map((item) => (
                <SelectItem key={item.value} value={item.value}>
                  {item.label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          )}
          {!enFollowUp && status === "follow_up" && (
            <div className="rounded-md border border-pink-500/30 bg-pink-500/5 p-3 space-y-2" data-testid="bloc-follow-up-call">
              <p className="text-xs font-medium">Quand le recontacter ?</p>
              <ChampsDateHeure date={fuLe} heure={fuHeure} onDate={setFuLe} onHeure={setFuHeure} base={heureDeBase(null, false)} disabled={!canEdit} idPrefixe="fu-call" />
              <Select value={fuMotif} onValueChange={setFuMotif} disabled={!canEdit}>
                <SelectTrigger className="bg-background h-8 text-xs" aria-label="Motif"><SelectValue placeholder="Motif (facultatif)" /></SelectTrigger>
                <SelectContent>
                  {MOTIFS_FOLLOW_UP.map((m) => <SelectItem key={m} value={m}>{m}</SelectItem>)}
                </SelectContent>
              </Select>
              <p className="text-xs text-muted-foreground">Il apparaît dans « Mes follow-up » : rappel le matin même et 15 minutes avant l'heure.</p>
            </div>
          )}
        </div>

        <Separator />

        {/* Section 4: Note */}
        <div className="space-y-2">
          <h4 className="text-sm font-semibold text-foreground">Note</h4>
          {call.closer_notes && (
            <p className="text-xs text-muted-foreground italic bg-muted/50 rounded p-2">
              Note actuelle : {call.closer_notes}
            </p>
          )}
          <Textarea
            placeholder="Ajouter un commentaire..."
            value={note}
            onChange={(e) => setNote(e.target.value)}
            className="bg-background min-h-[80px]"
            disabled={!canEdit}
          />
        </div>

        {/* Save or read-only message */}
        {canEdit ? (
          /* Collé en bas de la fenêtre : toujours atteignable, même quand le bloc follow-up allonge la fenêtre (retour de Sabrina, 29/11). */
          <div className="sticky -bottom-6 -mx-6 -mb-6 border-t border-border bg-card px-6 py-3">
            <Button onClick={handleSave} disabled={saving} className="w-full gap-2">
              <Save className="h-4 w-4" />
              {saving ? "Enregistrement..." : "Enregistrer"}
            </Button>
          </div>
        ) : (
          <p className="text-xs text-muted-foreground text-center py-2">
            Seul {call.assigned_to_name || "le collaborateur assigné"} ou le CEO peut modifier ce call
          </p>
        )}
      </DialogContent>
    </Dialog>
  );
}
