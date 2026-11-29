// Actions de l'équipe sur un rendez-vous pris par le moteur interne (28/11/2026),
// depuis la fenêtre d'un call de « Mes Calls » : déplacer, réattribuer, annuler.
// Tout passe par le moteur (edge function agenda-equipe) : agenda Google de
// l'hôte, e-mails, CRM et répartition restent cohérents. Ne JAMAIS changer
// l'hôte d'un tel call directement dans `calls` (leçon de Qamar, 09/11).
import { useEffect, useMemo, useState } from "react";
import { supabase } from "@/integrations/supabase/client";
import { useToast } from "@/hooks/use-toast";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Loader2 } from "lucide-react";

const PARIS = "Europe/Paris";
const jourDe = (iso: string) => new Intl.DateTimeFormat("fr-FR", { timeZone: PARIS, weekday: "short", day: "numeric", month: "short" }).format(new Date(iso));
const heureDe = (iso: string) => new Intl.DateTimeFormat("fr-FR", { timeZone: PARIS, hour: "2-digit", minute: "2-digit" }).format(new Date(iso));

const MESSAGES: Record<string, string> = {
  creneau_pris: "Ce créneau n'est plus libre.",
  deja_annule: "Ce rendez-vous est déjà annulé ou déplacé.",
  rdv_introuvable: "Rendez-vous introuvable (ou pas le tien).",
  session: "Session expirée : recharge la page.",
};

async function appeler(body: Record<string, unknown>) {
  const { data, error } = await supabase.functions.invoke("agenda-equipe", { body });
  if (error) {
    const d = await (error as { context?: Response }).context?.json?.().catch(() => null);
    throw new Error(MESSAGES[d?.error] ?? d?.error ?? error.message);
  }
  return data;
}

export default function ActionsRdvAgenda({ rdvId, onChange }: { rdvId: string; onChange: () => void }) {
  const { toast } = useToast();
  const [mode, setMode] = useState<"" | "deplacer" | "reattribuer" | "annuler">("");
  const [creneaux, setCreneaux] = useState<string[] | null>(null);
  const [hotes, setHotes] = useState<{ hote_id: string; nom: string; libre: boolean; raison?: string | null; prochain?: string | null }[] | null>(null);
  const [aConfirmer, setAConfirmer] = useState<string | null>(null);
  const [jour, setJour] = useState<string | null>(null);
  const [motif, setMotif] = useState("");
  const [envoi, setEnvoi] = useState(false);

  useEffect(() => {
    setCreneaux(null); setHotes(null); setJour(null); setAConfirmer(null);
    if (mode === "deplacer") appeler({ action: "creneaux", rdv_id: rdvId }).then((d) => setCreneaux(d.creneaux)).catch((e) => toast({ title: "Créneaux indisponibles", description: e.message, variant: "destructive" }));
    if (mode === "reattribuer") appeler({ action: "hotes", rdv_id: rdvId }).then((d) => setHotes(d.hotes)).catch((e) => toast({ title: "Hôtes indisponibles", description: e.message, variant: "destructive" }));
  }, [mode, rdvId, toast]);

  const parJour = useMemo(() => {
    const m = new Map<string, string[]>();
    for (const c of creneaux ?? []) m.set(jourDe(c), [...(m.get(jourDe(c)) ?? []), c]);
    return m;
  }, [creneaux]);

  async function faire(body: Record<string, unknown>, ok: string) {
    setEnvoi(true);
    try {
      await appeler({ ...body, rdv_id: rdvId });
      toast({ title: ok, description: "Le prospect et l'hôte sont prévenus par e-mail." });
      setMode("");
      onChange();
    } catch (e) {
      toast({ title: "Échec", description: (e as Error).message, variant: "destructive" });
    } finally {
      setEnvoi(false);
    }
  }

  return (
    <div className="space-y-2 rounded-md border border-border bg-muted/30 p-3">
      <div className="flex flex-wrap items-center gap-2">
        <span className="text-xs font-medium text-muted-foreground">Rendez-vous de l'agenda Al Baraka :</span>
        <Button size="sm" variant={mode === "deplacer" ? "default" : "outline"} onClick={() => setMode(mode === "deplacer" ? "" : "deplacer")}>Déplacer</Button>
        <Button size="sm" variant={mode === "reattribuer" ? "default" : "outline"} onClick={() => setMode(mode === "reattribuer" ? "" : "reattribuer")}>Réattribuer</Button>
        <Button size="sm" variant={mode === "annuler" ? "destructive" : "outline"} onClick={() => setMode(mode === "annuler" ? "" : "annuler")}>Annuler</Button>
      </div>

      {mode === "deplacer" && (
        !creneaux ? <Loader2 className="h-4 w-4 animate-spin" /> : !creneaux.length ? <p className="text-sm text-muted-foreground">Aucun créneau libre.</p> : (
          <div className="space-y-2">
            <div className="flex flex-wrap gap-1">
              {[...parJour.keys()].map((j) => <Button key={j} size="sm" variant={j === (jour ?? [...parJour.keys()][0]) ? "secondary" : "ghost"} onClick={() => setJour(j)}>{j}</Button>)}
            </div>
            <div className="flex flex-wrap gap-1">
              {(parJour.get(jour ?? [...parJour.keys()][0]) ?? []).map((c) => (
                <Button key={c} size="sm" variant="outline" disabled={envoi} onClick={() => faire({ action: "decaler", debut: c }, `Déplacé au ${jourDe(c)} à ${heureDe(c)}`)}>{heureDe(c)}</Button>
              ))}
            </div>
            <p className="text-xs text-muted-foreground">Heures de Paris. Même hôte s'il est libre, sinon la répartition choisit.</p>
          </div>
        )
      )}

      {mode === "reattribuer" && (
        !hotes ? <Loader2 className="h-4 w-4 animate-spin" /> : !hotes.length ? <p className="text-sm text-muted-foreground">Aucun autre hôte sur cet agenda.</p> : (
          <div className="space-y-2">
            {hotes.map((h) => h.libre ? (
              <Button key={h.hote_id} size="sm" variant="outline" disabled={envoi}
                onClick={() => faire({ action: "reattribuer", hote_id: h.hote_id }, `Confié à ${h.nom}`)}>
                {h.nom}
              </Button>
            ) : (
              // Pas libre à cette heure : on dit pourquoi et on propose son prochain créneau libre (retour de Sabrina, 29/11).
              <div key={h.hote_id} className="space-y-1.5 rounded-md border border-border bg-background/50 p-2" data-testid="hote-occupe">
                <p className="text-sm">
                  <span className="font-medium">{h.nom}</span>
                  <span className="text-muted-foreground"> n'est pas libre à cette heure{h.raison ? ` : ${h.raison.replace(/\.$/, "")}` : ""}.</span>
                </p>
                {h.prochain ? (
                  aConfirmer === h.hote_id ? (
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-xs text-muted-foreground">Le prospect recevra un e-mail avec la nouvelle heure.</span>
                      <Button size="sm" disabled={envoi}
                        onClick={() => faire({ action: "reattribuer", hote_id: h.hote_id, debut: h.prochain }, `Déplacé au ${jourDe(h.prochain!)} à ${heureDe(h.prochain!)} et confié à ${h.nom}`)}>
                        {envoi && <Loader2 className="mr-1 h-4 w-4 animate-spin" />}Confirmer
                      </Button>
                      <Button size="sm" variant="ghost" disabled={envoi} onClick={() => setAConfirmer(null)}>Retour</Button>
                    </div>
                  ) : (
                    <Button size="sm" variant="outline" className="h-auto whitespace-normal text-left" disabled={envoi} onClick={() => setAConfirmer(h.hote_id)}>
                      Déplacer au {jourDe(h.prochain)} à {heureDe(h.prochain)} et lui confier
                    </Button>
                  )
                ) : (
                  <p className="text-xs text-muted-foreground">Aucun créneau libre dans les prochains jours.</p>
                )}
              </div>
            ))}
          </div>
        )
      )}

      {mode === "annuler" && (
        <div className="flex flex-wrap items-center gap-2">
          <Input className="h-8 flex-1" placeholder="Motif (facultatif, non envoyé au prospect)" value={motif} onChange={(e) => setMotif(e.target.value)} />
          <Button size="sm" variant="destructive" disabled={envoi} onClick={() => faire({ action: "annuler", motif: motif.trim() || null }, "Rendez-vous annulé")}>
            {envoi && <Loader2 className="mr-1 h-4 w-4 animate-spin" />}Confirmer l'annulation
          </Button>
        </div>
      )}
    </div>
  );
}
