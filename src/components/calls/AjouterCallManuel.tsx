// Ajouter un call à la main (07/12/2026, demande de Hassan) : pour les ventes issues de calls
// organisés hors de la prise de RDV. Tout passe par la fonction creer_call_manuel, qui
// revérifie les droits, crée la fiche si besoin, signale les doublons et notifie.
import { useEffect, useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/hooks/useAuth";
import { useToast } from "@/hooks/use-toast";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Badge } from "@/components/ui/badge";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Select, SelectContent, SelectGroup, SelectItem, SelectLabel, SelectTrigger, SelectValue } from "@/components/ui/select";
import { AlertTriangle, Loader2, Search, UserPlus, X } from "lucide-react";
import { formatDateTime } from "@/lib/formatDate";
import ChampsDateHeure from "@/components/followups/ChampsDateHeure";
import { heureDeBase } from "@/lib/followUps";
import { CALL_STATUS_LABELS, STATUS_LIST } from "@/components/calls/ProcessCallModal";
import {
  grouperClosers, verifierSaisie, versChampDateHeure,
  type AgendaCallManuel, type CloserCallManuel,
} from "@/lib/callManuel";

// Fonctions ajoutées le 07/12/2026, absentes des types générés.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const db = supabase as any;

interface Prospect {
  id: string;
  full_name: string | null;
  email: string | null;
  telephone: string | null;
  dernier_call_le: string | null;
  dernier_call_statut: string | null;
  dernier_call_closer: string | null;
}

interface Doublon {
  id: string;
  scheduled_at: string;
  status: string;
  closer: string | null;
  agenda: string | null;
}

interface Props {
  open: boolean;
  onClose: () => void;
  onCree: () => void;
  onOuvrirCall: (callId: string) => void;
}

const STATUTS = [{ value: "planifie", label: "Planifié (call à venir)" }, ...STATUS_LIST];

export default function AjouterCallManuel({ open, onClose, onCree, onOuvrirCall }: Props) {
  const { profile } = useAuth();
  const { toast } = useToast();
  const userTz = profile?.timezone || "Europe/Paris";

  const [recherche, setRecherche] = useState("");
  const [rechercheDiff, setRechercheDiff] = useState("");
  const [prospect, setProspect] = useState<Prospect | null>(null);
  const [nouveau, setNouveau] = useState<{ nom: string; email: string; telephone: string } | null>(null);
  const [agenda, setAgenda] = useState("");
  const [quand, setQuand] = useState("");
  const [closer, setCloser] = useState("");
  const [statut, setStatut] = useState("planifie");
  const [followUpLe, setFollowUpLe] = useState("");
  const [followUpHeure, setFollowUpHeure] = useState("");
  const [note, setNote] = useState("");
  const [envoi, setEnvoi] = useState(false);
  const [erreur, setErreur] = useState<string | null>(null);
  const [doublons, setDoublons] = useState<Doublon[] | null>(null);

  // Remise à zéro à chaque ouverture
  useEffect(() => {
    if (!open) return;
    setRecherche(""); setRechercheDiff(""); setProspect(null); setNouveau(null);
    setAgenda(""); setQuand(versChampDateHeure(new Date())); setCloser(profile?.id ?? "");
    setStatut("planifie"); setFollowUpLe(""); setFollowUpHeure(""); setNote(""); setErreur(null); setDoublons(null);
  }, [open, profile?.id]);

  // Recherche différée (300 ms)
  useEffect(() => {
    const t = setTimeout(() => setRechercheDiff(recherche.trim()), 300);
    return () => clearTimeout(t);
  }, [recherche]);

  const { data: agendas } = useQuery({
    queryKey: ["agendas-call-manuel"],
    enabled: open,
    staleTime: 5 * 60_000,
    queryFn: async (): Promise<AgendaCallManuel[]> => {
      const { data, error } = await db.rpc("agendas_call_manuel");
      if (error) throw error;
      return (data ?? []) as AgendaCallManuel[];
    },
  });

  const { data: closers } = useQuery({
    queryKey: ["closers-possibles"],
    enabled: open,
    staleTime: 5 * 60_000,
    queryFn: async (): Promise<CloserCallManuel[]> => {
      const { data, error } = await db.rpc("closers_possibles");
      if (error) throw error;
      return (data ?? []) as CloserCallManuel[];
    },
  });

  const { data: resultats, isFetching: rechercheEnCours } = useQuery({
    queryKey: ["prospect-call-manuel", rechercheDiff],
    enabled: open && !prospect && !nouveau && rechercheDiff.length >= 3,
    queryFn: async (): Promise<Prospect[]> => {
      const { data, error } = await db.rpc("chercher_prospect_call_manuel", { p_q: rechercheDiff });
      if (error) throw error;
      return (data ?? []) as Prospect[];
    },
  });

  const agendaChoisi = useMemo(() => agendas?.find((a) => a.cle === agenda) ?? null, [agendas, agenda]);
  const groupes = useMemo(() => grouperClosers(closers ?? [], agendaChoisi), [closers, agendaChoisi]);

  const envoyer = async (forcer: boolean) => {
    const probleme = verifierSaisie({ contactId: prospect?.id ?? null, nouveau, agenda, quand, closer, statut, followUpLe, followUpHeure });
    if (probleme) { setErreur(probleme); return; }
    setErreur(null);
    setEnvoi(true);
    try {
      const { data, error } = await db.rpc("creer_call_manuel", {
        p_agenda: agenda,
        p_quand: new Date(quand).toISOString(),
        p_closer: closer,
        p_statut: statut,
        p_contact_id: prospect?.id ?? null,
        p_nom: nouveau?.nom.trim() || null,
        p_email: nouveau?.email.trim() || null,
        p_telephone: nouveau?.telephone.trim() || null,
        p_follow_up_le: statut === "follow_up" ? followUpLe : null,
        p_note: note.trim() || null,
        p_forcer: forcer,
      });
      if (error) throw error;
      const r = data as { cree: boolean; doublons?: Doublon[]; lead_cree?: boolean; call_id?: string };
      if (!r.cree) {
        setDoublons(r.doublons ?? []);
        return;
      }
      // Follow-up (08/12/2026) : la base le crée à la date choisie ; on y ajoute l'heure
      if (statut === "follow_up" && r.call_id && followUpHeure) {
        const { data: fu } = await db.from("follow_ups").select("id").eq("call_id", r.call_id).eq("statut", "a_faire").maybeSingle();
        if (fu?.id) await db.rpc("dater_follow_up", { p_id: fu.id, p_le: followUpLe, p_heure: followUpHeure });
      }
      const nomCloser = closers?.find((c) => c.id === closer)?.full_name;
      toast({
        title: "Call ajouté",
        description: [
          closer !== profile?.id && nomCloser ? `Confié à ${nomCloser}, qui est prévenu(e).` : null,
          r.lead_cree ? "Nouvelle fiche prospect créée." : null,
        ].filter(Boolean).join(" ") || undefined,
      });
      onCree();
      onClose();
    } catch (e) {
      setErreur((e as { message?: string })?.message ?? "Impossible d'ajouter le call.");
    } finally {
      setEnvoi(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={(v) => !v && onClose()}>
      <DialogContent className="sm:max-w-lg max-h-[90dvh] overflow-y-auto overscroll-contain bg-card border-border">
        <DialogHeader>
          <DialogTitle className="text-foreground">Ajouter un call</DialogTitle>
          <DialogDescription>
            Pour un call organisé hors de la prise de RDV (WhatsApp, appel direct…). Il sera compté comme les autres.
          </DialogDescription>
        </DialogHeader>

        {doublons ? (
          <div className="space-y-3">
            <Alert className="border-amber-500/40 bg-amber-500/10">
              <AlertTriangle className="h-4 w-4 text-amber-400" />
              <AlertDescription className="text-sm">
                Ce prospect a déjà {doublons.length > 1 ? `${doublons.length} calls` : "un call"} à 3 jours près.
                Mets plutôt ce call à jour, sauf s'il s'agit vraiment d'un autre échange.
              </AlertDescription>
            </Alert>
            {doublons.map((d) => (
              <div key={d.id} className="flex items-center justify-between gap-2 rounded-lg border border-border p-3">
                <div className="text-sm">
                  <p className="text-foreground">{formatDateTime(d.scheduled_at, userTz)}</p>
                  <p className="text-xs text-muted-foreground">
                    {CALL_STATUS_LABELS[d.status] ?? d.status}{d.closer ? ` · ${d.closer}` : ""}
                  </p>
                </div>
                <Button size="sm" variant="outline" onClick={() => { onClose(); onOuvrirCall(d.id); }}>
                  Ouvrir ce call
                </Button>
              </div>
            ))}
            {erreur && <p className="text-sm text-destructive">{erreur}</p>}
            <div className="flex justify-end gap-2 pt-1">
              <Button variant="ghost" onClick={() => setDoublons(null)} disabled={envoi}>Retour</Button>
              <Button onClick={() => envoyer(true)} disabled={envoi}>
                {envoi && <Loader2 className="h-4 w-4 mr-2 animate-spin" />}Ajouter quand même
              </Button>
            </div>
          </div>
        ) : (
          <div className="space-y-4">
            {/* Prospect */}
            <div className="space-y-2">
              <Label>Prospect</Label>
              {prospect ? (
                <div className="flex items-start justify-between gap-2 rounded-lg border border-border p-3">
                  <div className="text-sm min-w-0">
                    <p className="font-medium text-foreground truncate">{prospect.full_name || "Sans nom"}</p>
                    <p className="text-xs text-muted-foreground truncate">
                      {[prospect.telephone, prospect.email].filter(Boolean).join(" · ") || "—"}
                    </p>
                  </div>
                  <Button size="icon" variant="ghost" className="h-7 w-7 shrink-0" title="Changer de prospect" onClick={() => setProspect(null)}>
                    <X className="h-4 w-4" />
                  </Button>
                </div>
              ) : nouveau ? (
                <div className="space-y-2 rounded-lg border border-border p-3">
                  <div className="flex items-center justify-between">
                    <p className="text-xs text-muted-foreground">Nouvelle fiche (le CEO sera prévenu)</p>
                    <Button size="sm" variant="ghost" className="h-7 text-xs" onClick={() => setNouveau(null)}>Rechercher plutôt</Button>
                  </div>
                  <Input placeholder="Prénom et nom" value={nouveau.nom} onChange={(e) => setNouveau({ ...nouveau, nom: e.target.value })} />
                  <Input placeholder="Téléphone" inputMode="tel" value={nouveau.telephone} onChange={(e) => setNouveau({ ...nouveau, telephone: e.target.value })} />
                  <Input placeholder="E-mail" type="email" value={nouveau.email} onChange={(e) => setNouveau({ ...nouveau, email: e.target.value })} />
                </div>
              ) : (
                <div className="space-y-2">
                  <div className="relative">
                    <Search className="absolute left-2.5 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-muted-foreground" />
                    <Input
                      autoFocus
                      className="pl-8"
                      placeholder="Nom, téléphone ou e-mail (3 caractères min.)"
                      value={recherche}
                      onChange={(e) => setRecherche(e.target.value)}
                    />
                  </div>
                  {rechercheDiff.length >= 3 && (
                    <div className="rounded-lg border border-border divide-y divide-border">
                      {rechercheEnCours && !resultats && (
                        <p className="p-3 text-xs text-muted-foreground flex items-center gap-2"><Loader2 className="h-3 w-3 animate-spin" />Recherche…</p>
                      )}
                      {(resultats ?? []).map((p) => (
                        <button key={p.id} type="button" className="w-full text-left p-3 hover:bg-muted/40" onClick={() => setProspect(p)}>
                          <p className="text-sm text-foreground">{p.full_name || "Sans nom"}</p>
                          <p className="text-xs text-muted-foreground">
                            {[p.telephone, p.email].filter(Boolean).join(" · ")}
                            {p.dernier_call_le && ` · dernier call ${formatDateTime(p.dernier_call_le, userTz)}`}
                            {p.dernier_call_statut && ` (${CALL_STATUS_LABELS[p.dernier_call_statut] ?? p.dernier_call_statut}${p.dernier_call_closer ? `, ${p.dernier_call_closer}` : ""})`}
                          </p>
                        </button>
                      ))}
                      {resultats && resultats.length === 0 && (
                        <div className="p-3 space-y-2">
                          <p className="text-xs text-muted-foreground">Aucun prospect trouvé.</p>
                          <Button
                            size="sm" variant="outline" className="h-7 text-xs"
                            onClick={() => {
                              const chiffres = recherche.replace(/[^0-9+]/g, "");
                              setNouveau({
                                nom: /[a-zA-ZÀ-ÿ]/.test(recherche) && !recherche.includes("@") ? recherche.trim() : "",
                                email: recherche.includes("@") ? recherche.trim() : "",
                                telephone: chiffres.length >= 6 && !/[a-zA-ZÀ-ÿ]/.test(recherche) ? recherche.trim() : "",
                              });
                            }}
                          >
                            <UserPlus className="h-3.5 w-3.5 mr-1.5" />Créer une nouvelle fiche
                          </Button>
                        </div>
                      )}
                    </div>
                  )}
                </div>
              )}
            </div>

            {/* Agenda d'origine */}
            <div className="space-y-2">
              <Label>Agenda d'origine</Label>
              <Select value={agenda} onValueChange={setAgenda}>
                <SelectTrigger><SelectValue placeholder="Choisir l'agenda" /></SelectTrigger>
                <SelectContent>
                  {(agendas ?? []).map((a) => <SelectItem key={a.cle} value={a.cle}>{a.nom}</SelectItem>)}
                </SelectContent>
              </Select>
              <p className="text-[11px] text-muted-foreground">Le call est compté comme un RDV pris sur cet agenda. Call informel : « Pôle vente ».</p>
            </div>

            {/* Date et heure */}
            <div className="space-y-2">
              <Label>Date et heure du call</Label>
              <Input type="datetime-local" value={quand} onChange={(e) => setQuand(e.target.value)} />
            </div>

            {/* Closer */}
            <div className="space-y-2">
              <Label>Closer</Label>
              <Select value={closer} onValueChange={setCloser}>
                <SelectTrigger><SelectValue placeholder="Choisir le closer" /></SelectTrigger>
                <SelectContent>
                  {groupes.map((g, i) => (
                    <SelectGroup key={i}>
                      {g.titre && <SelectLabel className="text-[11px] text-muted-foreground">{g.titre}</SelectLabel>}
                      {g.closers.map((c) => (
                        <SelectItem key={c.id} value={c.id}>
                          {c.full_name}{c.id === profile?.id ? " (moi)" : ""}
                        </SelectItem>
                      ))}
                    </SelectGroup>
                  ))}
                </SelectContent>
              </Select>
              {closer && closer !== profile?.id && (
                <p className="text-[11px] text-muted-foreground">Ce closer recevra une notification.</p>
              )}
            </div>

            {/* Statut */}
            <div className="space-y-2">
              <Label>Statut</Label>
              <Select value={statut} onValueChange={setStatut}>
                <SelectTrigger><SelectValue /></SelectTrigger>
                <SelectContent>
                  {STATUTS.map((s) => <SelectItem key={s.value} value={s.value}>{s.label}</SelectItem>)}
                </SelectContent>
              </Select>
              {statut === "follow_up" && (
                <ChampsDateHeure date={followUpLe} heure={followUpHeure} onDate={setFollowUpLe} onHeure={setFollowUpHeure}
                  base={heureDeBase(null, false)} idPrefixe="fu-manuel" />
              )}
              {statut === "close" && (
                <p className="text-[11px] text-muted-foreground">
                  La vente elle-même passe toujours par le bon de commande : elle se rattachera à ce call.
                </p>
              )}
            </div>

            {/* Note */}
            <div className="space-y-2">
              <Label>Note <span className="text-muted-foreground font-normal">(facultatif)</span></Label>
              <Textarea rows={3} placeholder="Contexte du call, ce qui a été dit…" value={note} onChange={(e) => setNote(e.target.value)} />
            </div>

            {erreur && <p className="text-sm text-destructive">{erreur}</p>}

            <div className="flex items-center justify-between gap-2 pt-1">
              <Badge variant="outline" className="text-[10px] border-cyan-500/40 bg-cyan-500/10 text-cyan-300">Ajouté à la main</Badge>
              <div className="flex gap-2">
                <Button variant="ghost" onClick={onClose} disabled={envoi}>Annuler</Button>
                <Button onClick={() => envoyer(false)} disabled={envoi}>
                  {envoi && <Loader2 className="h-4 w-4 mr-2 animate-spin" />}Ajouter le call
                </Button>
              </div>
            </div>
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}
