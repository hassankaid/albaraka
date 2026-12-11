/* eslint-disable @typescript-eslint/no-explicit-any -- table follow_ups du 08/12/2026, absente des types générés */
// « Mes follow-up » (refonte du 08/12/2026) : une ligne par personne, avec la date ET
// l'heure du follow-up en cours. Chaque follow-up se termine par un compte rendu
// (issue obligatoire) ; « Pas de réponse » ou « Nouveau follow-up » planifient le suivant.
import { useMemo, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { CalendarClock, ClipboardCheck, Eye, Loader2, Phone, User, UserRoundPen } from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import type { Tables } from "@/integrations/supabase/types";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { useAuth } from "@/hooks/useAuth";
import { useToast } from "@/hooks/use-toast";
import { cn } from "@/lib/utils";
import ChampsDateHeure from "@/components/followups/ChampsDateHeure";
import CompteRenduFollowUp from "@/components/followups/CompteRenduFollowUp";
import ReaffecterFollowUp, { type MembrePossible } from "@/components/followups/ReaffecterFollowUp";
import {
  COLONNES_FOLLOW_UP, dateHeureParis, echeance, estAVenir, heureDeBase, libelleQuand, ORIGINE_LIBELLES,
  type Echeance, type FollowUp,
} from "@/lib/followUps";

type CallEnriched = Tables<"calls_enriched">;

export interface LigneFollowUp {
  fu: FollowUp;
  nom: string;
  telephone: string | null;
  responsable: string | null;
  echeance: Echeance;
}

const ORDRE: Record<Echeance, number> = { retard: 0, aujourdhui: 1, a_dater: 2, a_venir: 3 };

/** Tri : en retard, aujourd'hui, à dater, puis à venir ; par heure prévue à l'intérieur. */
export function trierFollowUps(lignes: LigneFollowUp[]): LigneFollowUp[] {
  return [...lignes].sort((a, b) =>
    ORDRE[a.echeance] - ORDRE[b.echeance] || (a.fu.prevu_le || "").localeCompare(b.fu.prevu_le || ""));
}

const COULEUR: Record<Echeance, string> = {
  retard: "border-red-500/50 bg-red-500/15 text-red-300",
  aujourdhui: "border-amber-400/60 bg-amber-400/15 text-amber-200",
  a_venir: "border-pink-500/40 bg-pink-500/10 text-pink-200",
  a_dater: "border-dashed text-muted-foreground",
};

export default function MesFollowUps({
  calls,
  onTraiterCall,
  onOuvrirContact,
}: {
  calls: CallEnriched[];
  onTraiterCall: (c: CallEnriched) => void;
  onOuvrirContact: (contactId: string) => void;
}) {
  const { profile } = useAuth();
  const { toast } = useToast();
  const qc = useQueryClient();
  const isCeo = profile?.role === "ceo";
  const [tous, setTous] = useState(false);
  const [crFu, setCrFu] = useState<LigneFollowUp | null>(null);
  const [datation, setDatation] = useState<{ id: string; date: string; heure: string } | null>(null);
  // Réaffecter (11/12/2026) : membres à qui confier un follow-up (CEO + collaborateurs actifs)
  const [aConfier, setAConfier] = useState<LigneFollowUp | null>(null);
  const { data: membres } = useQuery({
    queryKey: ["closers-possibles"],
    enabled: !!profile?.id,
    staleTime: 5 * 60_000,
    queryFn: async (): Promise<MembrePossible[]> => {
      const { data, error } = await (supabase as any).rpc("closers_possibles");
      if (error) throw error;
      return (data ?? []) as MembrePossible[];
    },
  });
  const nomMembre = (id: string | null | undefined) => (id ? membres?.find((m) => m.id === id)?.full_name ?? null : null);

  const { data, isLoading } = useQuery({
    queryKey: ["mes-follow-ups", profile?.id, isCeo && tous],
    enabled: !!profile?.id,
    queryFn: async (): Promise<LigneFollowUp[]> => {
      const db = supabase as any;
      let req = db.from("follow_ups").select(COLONNES_FOLLOW_UP).eq("statut", "a_faire");
      if (!(isCeo && tous)) req = req.eq("responsable_id", profile!.id);
      const { data: fus, error } = await req;
      if (error) throw error;
      const liste = (fus || []) as FollowUp[];
      const contactIds = [...new Set(liste.map((f) => f.contact_id).filter(Boolean))] as string[];
      const respIds = [...new Set(liste.map((f) => f.responsable_id))];
      const [{ data: cs }, { data: ps }] = await Promise.all([
        contactIds.length ? db.from("contacts").select("id, full_name, phone_normalized").in("id", contactIds) : Promise.resolve({ data: [] }),
        isCeo && respIds.length ? db.from("profiles").select("id, full_name").in("id", respIds) : Promise.resolve({ data: [] }),
      ]);
      const contacts = new Map(((cs || []) as any[]).map((c) => [c.id, c]));
      const profils = new Map(((ps || []) as any[]).map((p) => [p.id, p.full_name as string]));
      return trierFollowUps(liste.map((f) => {
        const c = f.contact_id ? contacts.get(f.contact_id) : null;
        return {
          fu: f,
          nom: c?.full_name || f.nom || "Prospect",
          telephone: c?.phone_normalized || f.telephone || null,
          responsable: profils.get(f.responsable_id) ?? null,
          echeance: echeance(f),
        };
      }));
    },
  });
  const lignes = useMemo(() => data ?? [], [data]);

  const rafraichir = () => {
    qc.invalidateQueries({ queryKey: ["mes-follow-ups"] });
    qc.invalidateQueries({ queryKey: ["follow-ups-personne"] });
  };

  const ouvrirCall = async (id: string) => {
    const deja = calls.find((c) => c.id === id);
    if (deja) return onTraiterCall(deja);
    const { data: c } = await supabase.from("calls_enriched").select("*").eq("id", id).maybeSingle();
    if (c) onTraiterCall(c as CallEnriched);
  };

  const dater = async () => {
    if (!datation?.date || !datation.heure) return;
    if (!estAVenir(datation.date, datation.heure)) {
      toast({ title: "Date passée", description: "Choisis une date et une heure à venir.", variant: "destructive" });
      return;
    }
    const { error } = await (supabase as any).rpc("dater_follow_up", { p_id: datation.id, p_le: datation.date, p_heure: datation.heure });
    if (error) toast({ title: "Date non enregistrée", description: error.message, variant: "destructive" });
    else { toast({ title: "Follow-up daté" }); setDatation(null); rafraichir(); }
  };

  const compte = (e: Echeance) => lignes.filter((l) => l.echeance === e).length;

  if (isLoading) return <div className="flex justify-center py-16"><Loader2 className="h-6 w-6 animate-spin text-primary" /></div>;

  return (
    <div className="space-y-3" data-testid="mes-follow-up">
      <div className="flex flex-wrap items-center gap-2 text-xs">
        <Badge variant="outline" className="border-red-500/50 text-red-300">En retard : {compte("retard")}</Badge>
        <Badge variant="outline" className="border-amber-400/60 text-amber-200">Aujourd'hui : {compte("aujourdhui")}</Badge>
        <Badge variant="outline" className="border-pink-500/40 text-pink-200">À venir : {compte("a_venir")}</Badge>
        {compte("a_dater") > 0 && <Badge variant="outline" className="text-muted-foreground">À dater : {compte("a_dater")}</Badge>}
        {isCeo && (
          <div className="ml-auto flex gap-1">
            <Button size="sm" variant={tous ? "outline" : "default"} className="h-7 text-xs" onClick={() => setTous(false)}>Les miens</Button>
            <Button size="sm" variant={tous ? "default" : "outline"} className="h-7 text-xs" onClick={() => setTous(true)}>Toute l'équipe</Button>
          </div>
        )}
      </div>
      {lignes.length === 0 ? (
        <div className="py-16 text-center text-muted-foreground">Aucun follow-up en cours.</div>
      ) : (
        <div className="divide-y divide-border rounded-lg border border-border bg-card">
          {lignes.map((l) => {
            const f = l.fu;
            const aDater = !f.prevu_le || !f.heure_precisee;
            const peutAgir = f.responsable_id === profile?.id || isCeo;
            return (
              <div key={f.id} className="flex flex-wrap items-center gap-3 px-4 py-3" data-testid="ligne-follow-up">
                <div className="min-w-[200px] flex-1">
                  <div className="flex items-center gap-2">
                    <button className="text-sm font-semibold text-foreground hover:underline text-left"
                      onClick={() => f.contact_id && onOuvrirContact(f.contact_id)}>
                      {l.nom}
                    </button>
                    {f.rang > 1 && <Badge variant="outline" className="h-5 px-1.5 text-[10px]">{f.rang}ᵉ follow-up</Badge>}
                  </div>
                  <div className="flex flex-wrap items-center gap-x-2 text-xs text-muted-foreground">
                    {l.telephone && <span>{l.telephone}</span>}
                    <span className="inline-flex items-center gap-1">
                      {f.origine === "call" ? <Phone className="h-3 w-3" /> : <User className="h-3 w-3" />}
                      {ORIGINE_LIBELLES[f.origine]}
                    </span>
                    {isCeo && tous && l.responsable && <span>· {l.responsable}</span>}
                  </div>
                  {f.confie_par && f.confie_par !== profile?.id && (
                    <p className="mt-0.5 text-[11px] text-pink-300/90">
                      Confié par {nomMembre(f.confie_par) ?? "un membre de l'équipe"}
                      {f.confie_le ? ` le ${new Date(f.confie_le).toLocaleDateString("fr-FR", { timeZone: "Europe/Paris", day: "2-digit", month: "2-digit" })}` : ""}
                    </p>
                  )}
                  {(f.motif || f.note) && (
                    <p className="mt-1 text-xs text-muted-foreground italic line-clamp-2">
                      {f.motif}{f.motif && f.note ? " · " : ""}{f.note ? `« ${f.note} »` : ""}
                    </p>
                  )}
                </div>
                <div className="w-[200px]">
                  <span className={cn("inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[11px] font-semibold", COULEUR[l.echeance])}>
                    <CalendarClock className="h-3 w-3" />
                    {libelleQuand(f)}
                  </span>
                </div>
                <div className="flex items-center gap-2">
                  {f.call_id && (
                    <Button size="icon" variant="ghost" className="h-7 w-7" title="Voir le call" onClick={() => ouvrirCall(f.call_id!)}>
                      <Eye className="h-3.5 w-3.5" />
                    </Button>
                  )}
                  {peutAgir && aDater && datation?.id !== f.id && (
                    <Button size="sm" variant="outline" className="h-7 text-xs"
                      onClick={() => setDatation({ id: f.id, date: f.prevu_le ? dateHeureParis(f.prevu_le).date : "", heure: "" })}>
                      {f.prevu_le ? "Préciser l'heure" : "Fixer la date"}
                    </Button>
                  )}
                  {peutAgir && (
                    <Button size="sm" variant="outline" className="h-7 gap-1 text-xs" onClick={() => setAConfier(l)}
                      title="Confier ce follow-up à un autre membre de l'équipe" data-testid="bouton-reaffecter">
                      <UserRoundPen className="h-3.5 w-3.5" /> Réaffecter
                    </Button>
                  )}
                  {peutAgir && (
                    <Button size="sm" className="h-7 gap-1 text-xs" onClick={() => setCrFu(l)} data-testid="bouton-compte-rendu">
                      <ClipboardCheck className="h-3.5 w-3.5" /> Compte rendu
                    </Button>
                  )}
                </div>
                {datation?.id === f.id && (
                  <div className="basis-full rounded-md border border-border bg-muted/20 p-3 space-y-2">
                    <ChampsDateHeure date={datation.date} heure={datation.heure}
                      onDate={(v) => setDatation({ ...datation, date: v })} onHeure={(v) => setDatation({ ...datation, heure: v })}
                      base={heureDeBase(null, false)} idPrefixe={`dater-${f.id}`} />
                    <div className="flex gap-2">
                      <Button size="sm" className="h-7 text-xs" onClick={dater} disabled={!datation.date || !datation.heure}>Enregistrer</Button>
                      <Button size="sm" variant="ghost" className="h-7 text-xs" onClick={() => setDatation(null)}>Annuler</Button>
                    </div>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}
      <ReaffecterFollowUp fuId={aConfier?.fu.id ?? null} nom={aConfier?.nom} responsableId={aConfier?.fu.responsable_id}
        membres={membres ?? []} open={!!aConfier} onOpenChange={(v) => !v && setAConfier(null)} onFait={rafraichir} />
      <CompteRenduFollowUp fu={crFu?.fu ?? null} nom={crFu?.nom} open={!!crFu} onOpenChange={(v) => !v && setCrFu(null)} onFait={rafraichir} />
    </div>
  );
}
