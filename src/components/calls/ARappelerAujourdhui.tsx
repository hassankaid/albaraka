/* eslint-disable @typescript-eslint/no-explicit-any -- fonctions SQL du 28/11 et du 06/12/2026, absentes des types générés */
// « À rappeler aujourd'hui » (formulaire post-conférence v2, cahier de Sidali du
// 28/11/2026) : dans Mes Calls, les prospects qui ont rempli le formulaire sans
// réserver de créneau, ou qui sont partis en cours de route après leurs
// coordonnées. Attribués automatiquement aux closers par la base
// (rdv_postconf_a_rappeler) ; la fiche lead et son setter ne changent pas.
//
// 06/12/2026 (retour d'un closer, complété par Sidali : « traçabilité » et « les FU
// tout comme les calls ») : « Rappel fait » ouvre un compte rendu (statut des
// calls + « RDV pris », commentaire, date de follow-up), chaque essai est tracé,
// et les rappels déjà faits restent visibles et complétables en bas de l'onglet.
//
// 27/12/2026 (Sidali) : « Réaffecter » confie un rappel à un autre membre de l'équipe ;
// une personne qui a déjà acheté n'entre plus dans la liste (résultat « client »).
import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Check, ChevronDown, ClipboardCheck, Eye, Loader2, MessageCircle, Phone, PhoneOff, UserRoundPen } from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { useToast } from "@/hooks/use-toast";
import { EncadreReponses, type FichePostConf } from "@/components/leads/ReponsesPostConf";
import { MOTIFS_FOLLOW_UP } from "@/lib/leadConfig";
import ChampsDateHeure from "@/components/followups/ChampsDateHeure";
import ReaffecterFollowUp, { type MembrePossible } from "@/components/followups/ReaffecterFollowUp";
import { estAVenir, heureDeBase } from "@/lib/followUps";
import { cn } from "@/lib/utils";
import { BadgeStatutRappel, dateFr, dernierCompteRendu, HistoriqueRappel, jourHeure, STATUTS_RAPPEL, type EntreeRappel } from "@/components/leads/RappelsPostConf";

export type ARappeler = FichePostConf & {
  id: string;
  prenom: string;
  nom: string;
  telephone: string;
  email: string;
  closer_nom: string | null;
  closer_id?: string | null;
  a_rappeler_at: string;
  contact_id?: string | null;
  historique?: EntreeRappel[];
};

export type RappelTraite = ARappeler & {
  resultat: "fait" | "pas_de_reponse" | "reserve" | "expire" | "client" | null;
  traite_at: string | null;
};

export const CLE_A_RAPPELER = ["rdv_postconf_a_rappeler_liste"];
const CLE_TRAITES = ["rdv_postconf_rappels_traites"];

export function useARappeler(actif = true) {
  return useQuery({
    queryKey: CLE_A_RAPPELER,
    enabled: actif,
    refetchInterval: 60_000,
    queryFn: async () => {
      const { data, error } = await (supabase.rpc as any)("rdv_postconf_a_rappeler_liste");
      if (error) throw error;
      return (data ?? []) as ARappeler[];
    },
  });
}

function useRappelsTraites() {
  return useQuery({
    queryKey: CLE_TRAITES,
    queryFn: async () => {
      const { data, error } = await (supabase.rpc as any)("rdv_postconf_rappels_traites", { p_jours: 14 });
      if (error) throw error;
      return (data ?? []) as RappelTraite[];
    },
  });
}

const heure = (iso: string) => new Date(iso).toLocaleTimeString("fr-FR", { hour: "2-digit", minute: "2-digit", timeZone: "Europe/Paris" });

function FenetreCompteRendu({ rappel, onFerme }: { rappel: ARappeler | null; onFerme: () => void }) {
  const qc = useQueryClient();
  const { toast } = useToast();
  const [statut, setStatut] = useState("");
  const [note, setNote] = useState("");
  const [fuLe, setFuLe] = useState("");
  const [fuMotif, setFuMotif] = useState<string>(MOTIFS_FOLLOW_UP[0]);
  const [fuPrecision, setFuPrecision] = useState("");
  const [fuHeure, setFuHeure] = useState("");
  const [enCours, setEnCours] = useState(false);

  const fermer = () => {
    setStatut(""); setNote(""); setFuLe(""); setFuHeure(""); setFuMotif(MOTIFS_FOLLOW_UP[0]); setFuPrecision("");
    onFerme();
  };

  const enregistrer = async () => {
    if (!rappel) return;
    if (!statut) { toast({ title: "Choisis le résultat du rappel", variant: "destructive" }); return; }
    if (statut === "follow_up" && (!fuLe || !fuHeure)) { toast({ title: "Choisis la date et l'heure de relance", variant: "destructive" }); return; }
    if (statut === "follow_up" && !estAVenir(fuLe, fuHeure)) { toast({ title: "Choisis une date et une heure à venir", variant: "destructive" }); return; }
    setEnCours(true);
    const { error } = await (supabase.rpc as any)("rdv_postconf_rappel_compte_rendu", {
      p_id: rappel.id,
      p_statut: statut,
      p_note: note.trim() || null,
      p_follow_up_le: statut === "follow_up" ? fuLe : null,
      p_motif: statut === "follow_up" ? (fuMotif === "Autre" ? fuPrecision.trim() || "Autre" : fuMotif) : null,
      p_heure: statut === "follow_up" ? fuHeure : null,
    });
    setEnCours(false);
    if (error) { toast({ title: "Erreur", description: error.message, variant: "destructive" }); return; }
    toast({
      title: "Compte rendu enregistré",
      description: statut === "follow_up" ? `Ajouté à tes follow-up pour le ${dateFr(fuLe)} à ${fuHeure.replace(":", "h")}.` : "Visible dans l'historique de la fiche.",
    });
    qc.invalidateQueries({ queryKey: CLE_A_RAPPELER });
    qc.invalidateQueries({ queryKey: CLE_TRAITES });
    qc.invalidateQueries({ queryKey: ["rdv_postconf_fiche"] });
    qc.invalidateQueries({ queryKey: ["mes-follow-ups"] });
    fermer();
  };

  return (
    <Dialog open={!!rappel} onOpenChange={(o) => !o && fermer()}>
      <DialogContent className="max-w-md max-h-[90vh] overflow-y-auto" data-testid="fenetre-compte-rendu">
        <DialogHeader>
          <DialogTitle>Compte rendu du rappel</DialogTitle>
          <DialogDescription>
            {rappel ? `${rappel.prenom} ${rappel.nom} · ${rappel.telephone}` : ""}
          </DialogDescription>
        </DialogHeader>
        <div className="space-y-4">
          {!!rappel?.historique?.length && (
            <div className="rounded-md border border-border bg-muted/30 p-3 space-y-1.5">
              <p className="text-xs font-medium text-muted-foreground">Déjà noté</p>
              <HistoriqueRappel historique={rappel.historique} />
            </div>
          )}
          <div className="space-y-1.5">
            <label className="text-sm font-semibold">Résultat</label>
            <Select value={statut} onValueChange={setStatut}>
              <SelectTrigger className="bg-background" aria-label="Résultat du rappel"><SelectValue placeholder="Choisir le résultat" /></SelectTrigger>
              <SelectContent>
                {STATUTS_RAPPEL.map((s) => <SelectItem key={s.value} value={s.value}>{s.label}</SelectItem>)}
              </SelectContent>
            </Select>
          </div>
          {statut === "follow_up" && (
            <div className="rounded-md border border-pink-500/30 bg-pink-500/5 p-3 space-y-2" data-testid="bloc-follow-up-rappel">
              <ChampsDateHeure date={fuLe} heure={fuHeure} onDate={setFuLe} onHeure={setFuHeure} base={heureDeBase(null, false)} idPrefixe="fu-rappel" />
              <div>
                <div className="space-y-1">
                  <label className="text-xs font-medium">Motif</label>
                  <Select value={fuMotif} onValueChange={setFuMotif}>
                    <SelectTrigger className="bg-background"><SelectValue /></SelectTrigger>
                    <SelectContent>
                      {MOTIFS_FOLLOW_UP.map((m) => <SelectItem key={m} value={m}>{m}</SelectItem>)}
                    </SelectContent>
                  </Select>
                </div>
              </div>
              {fuMotif === "Autre" && (
                <Input placeholder="Précise le motif" value={fuPrecision} onChange={(e) => setFuPrecision(e.target.value)} />
              )}
              <p className="text-xs text-muted-foreground">La personne apparaît dans « Mes follow-up » : rappel le matin même et 15 minutes avant l'heure.</p>
            </div>
          )}
          <div className="space-y-1.5">
            <label className="text-sm font-semibold" htmlFor="note-rappel">Commentaire</label>
            <Textarea id="note-rappel" placeholder="Ce qui s'est dit pendant l'appel..." value={note} onChange={(e) => setNote(e.target.value)} className="bg-background min-h-[90px]" />
          </div>
          <p className="text-xs text-muted-foreground">
            Le compte rendu s'ajoute à l'historique de la fiche ; la setter qui suit le lead est prévenue.
          </p>
          <Button className="w-full gap-2" onClick={enregistrer} disabled={enCours}>
            {enCours ? <Loader2 className="h-4 w-4 animate-spin" /> : <Check className="h-4 w-4" />}
            Enregistrer
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}

function DejaRappeles({ voirCloser, onCompteRendu, onReaffecter, onOuvrirContact }: {
  voirCloser: boolean;
  onCompteRendu: (r: ARappeler) => void;
  onReaffecter: (r: ARappeler) => void;
  onOuvrirContact?: (contactId: string) => void;
}) {
  const { data, isLoading } = useRappelsTraites();
  const [ouvert, setOuvert] = useState<string | null>(null);
  const liste = data ?? [];
  if (isLoading || liste.length === 0) return null;

  const etat = (r: RappelTraite) => {
    const cr = dernierCompteRendu(r.historique);
    if (cr) return <BadgeStatutRappel statut={cr.statut} />;
    if (r.resultat === "reserve") return <BadgeStatutRappel statut="rdv_pris" className="opacity-80" />;
    if (r.resultat === "client") return <span className="rounded-full border border-emerald-500/40 bg-emerald-500/10 px-2 py-0.5 text-[11px] font-medium text-emerald-300">Déjà client(e)</span>;
    if (r.resultat === "expire") return <span className="rounded-full border border-dashed px-2 py-0.5 text-[11px] text-muted-foreground">Non rappelé(e)</span>;
    return <span className="rounded-full border border-amber-400/60 bg-amber-400/10 px-2 py-0.5 text-[11px] font-medium text-amber-200">Compte rendu à faire</span>;
  };

  return (
    <section className="space-y-2 pt-2" data-testid="deja-rappeles">
      <h3 className="text-sm font-semibold">Déjà rappelés <span className="font-normal text-muted-foreground">· 14 derniers jours</span></h3>
      <div className="divide-y divide-border rounded-lg border border-border bg-card">
        {liste.map((r) => {
          const cr = dernierCompteRendu(r.historique);
          const deplie = ouvert === r.id;
          return (
            <div key={r.id} className="px-4 py-3 space-y-2" data-testid="deja-rappele">
              <div className="flex flex-wrap items-center gap-3">
                <div className="min-w-[180px] flex-1">
                  <p className="text-sm font-semibold">{r.prenom} {r.nom}</p>
                  <p className="text-xs text-muted-foreground">
                    {r.telephone} · à rappeler le {jourHeure(r.a_rappeler_at)}
                    {voirCloser && r.closer_nom ? ` · ${r.closer_nom}` : ""}
                  </p>
                  {cr?.note && <p className="mt-1 text-xs italic text-foreground/80 line-clamp-2">« {cr.note} »</p>}
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  {etat(r)}
                  {cr?.follow_up_le && <span className="text-xs text-pink-200">le {dateFr(cr.follow_up_le)}</span>}
                </div>
                <div className="flex items-center gap-1.5">
                  {onOuvrirContact && r.contact_id && (
                    <Button size="sm" variant="ghost" className="h-7 w-7 p-0" title="Fiche contact" onClick={() => onOuvrirContact(r.contact_id!)}>
                      <Eye className="h-3.5 w-3.5" />
                    </Button>
                  )}
                  {!!r.historique?.length && (
                    <Button size="sm" variant="ghost" className="h-7 gap-1 text-xs" onClick={() => setOuvert(deplie ? null : r.id)}>
                      Historique <ChevronDown className={cn("h-3.5 w-3.5 transition-transform", deplie && "rotate-180")} />
                    </Button>
                  )}
                  {!cr && r.resultat !== "client" && r.resultat !== "reserve" && (
                    <Button size="sm" variant="ghost" className="h-7 gap-1 text-xs" onClick={() => onReaffecter(r)}>
                      <UserRoundPen className="h-3.5 w-3.5" />Réaffecter
                    </Button>
                  )}
                  <Button size="sm" variant={cr || r.resultat === "client" ? "outline" : "default"} className="h-7 gap-1 text-xs" onClick={() => onCompteRendu(r)}>
                    <ClipboardCheck className="h-3.5 w-3.5" />{cr ? "Ajouter un compte rendu" : "Compte rendu"}
                  </Button>
                </div>
              </div>
              {deplie && <div className="rounded-md bg-muted/30 p-3"><HistoriqueRappel historique={r.historique} /></div>}
            </div>
          );
        })}
      </div>
    </section>
  );
}

export default function ARappelerAujourdhui({ voirCloser = false, onOuvrirContact }: {
  voirCloser?: boolean;
  onOuvrirContact?: (contactId: string) => void;
}) {
  const { data, isLoading } = useARappeler();
  const qc = useQueryClient();
  const { toast } = useToast();
  const [compteRendu, setCompteRendu] = useState<ARappeler | null>(null);
  const [aConfier, setAConfier] = useState<ARappeler | null>(null);
  const { data: membres } = useQuery({
    queryKey: ["closers-possibles"],
    staleTime: 5 * 60_000,
    queryFn: async (): Promise<MembrePossible[]> => {
      const { data, error } = await (supabase.rpc as any)("closers_possibles");
      if (error) throw error;
      return (data ?? []) as MembrePossible[];
    },
  });

  const pasDeReponse = async (id: string) => {
    const { error } = await (supabase.rpc as any)("rdv_postconf_a_rappeler_traiter", { p_id: id, p_resultat: "pas_de_reponse" });
    if (error) { toast({ title: "Erreur", description: error.message, variant: "destructive" }); return; }
    toast({ title: "Noté : pas de réponse, il reste dans la liste" });
    qc.invalidateQueries({ queryKey: CLE_A_RAPPELER });
  };

  if (isLoading) return <div className="flex justify-center py-16"><Loader2 className="h-6 w-6 animate-spin text-primary" /></div>;
  const liste = data ?? [];

  return (
    <div className="space-y-4">
      {liste.length === 0 ? (
        <div className="flex flex-col items-center justify-center py-12 text-center" data-testid="a-rappeler-vide">
          <Check className="h-10 w-10 text-emerald-400 mb-3" />
          <p className="font-semibold">Personne à rappeler pour l'instant</p>
          <p className="text-sm text-muted-foreground mt-1">Les prospects du formulaire post-conférence qui n'ont pas réservé arrivent ici automatiquement.</p>
        </div>
      ) : (
        <div className="space-y-3" data-testid="a-rappeler">
          <p className="text-xs text-muted-foreground">
            Formulaire post-conférence rempli sans réserver de créneau, ou abandonné après les coordonnées. À appeler aujourd'hui, entre deux calls.
          </p>
          <div className="grid gap-3 lg:grid-cols-2">
            {liste.map((p) => {
              const tel = p.telephone.replace(/[^\d+]/g, "");
              return (
                <div key={p.id} className="rounded-xl border border-red-400/40 bg-card p-4 space-y-3" data-testid="a-rappeler-carte">
                  <div className="flex items-start gap-3">
                    <div className="min-w-0">
                      <p className="font-semibold text-foreground truncate">{p.prenom} {p.nom}</p>
                      <p className="text-xs text-muted-foreground">
                        {p.telephone} · arrivé(e) à {heure(p.a_rappeler_at)}
                        {voirCloser && p.closer_nom ? ` · ${p.closer_nom}` : ""}
                      </p>
                    </div>
                    <div className="ml-auto flex gap-1.5 shrink-0">
                      <Button asChild size="sm" className="h-8 gap-1.5"><a href={`tel:${tel}`}><Phone className="h-3.5 w-3.5" />Appeler</a></Button>
                      <Button asChild size="sm" variant="outline" className="h-8 gap-1.5">
                        <a href={`https://wa.me/${tel.replace("+", "")}`} target="_blank" rel="noreferrer"><MessageCircle className="h-3.5 w-3.5" />WhatsApp</a>
                      </Button>
                    </div>
                  </div>
                  <EncadreReponses fiche={p} />
                  {!!p.historique?.length && <HistoriqueRappel historique={p.historique} />}
                  <div className="flex flex-wrap gap-2">
                    <Button size="sm" variant="secondary" className="h-8 gap-1.5" onClick={() => setCompteRendu(p)} data-testid="bouton-rappel-fait">
                      <Check className="h-3.5 w-3.5" />Rappel fait
                    </Button>
                    <Button size="sm" variant="ghost" className="h-8 gap-1.5 text-muted-foreground" onClick={() => pasDeReponse(p.id)}>
                      <PhoneOff className="h-3.5 w-3.5" />Pas de réponse
                    </Button>
                    <Button size="sm" variant="ghost" className="h-8 gap-1.5 text-muted-foreground" onClick={() => setAConfier(p)}
                      title="Confier ce rappel à un autre membre de l'équipe" data-testid="bouton-reaffecter-rappel">
                      <UserRoundPen className="h-3.5 w-3.5" />Réaffecter
                    </Button>
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}
      <DejaRappeles voirCloser={voirCloser} onCompteRendu={setCompteRendu} onReaffecter={setAConfier} onOuvrirContact={onOuvrirContact} />
      <FenetreCompteRendu rappel={compteRendu} onFerme={() => setCompteRendu(null)} />
      <ReaffecterFollowUp genre="rappel" fuId={aConfier?.id ?? null} nom={aConfier ? `${aConfier.prenom} ${aConfier.nom}` : undefined}
        responsableId={aConfier?.closer_id} membres={membres ?? []} open={!!aConfier} onOpenChange={(v) => !v && setAConfier(null)}
        onFait={() => {
          qc.invalidateQueries({ queryKey: CLE_A_RAPPELER });
          qc.invalidateQueries({ queryKey: CLE_TRAITES });
        }} />
    </div>
  );
}
