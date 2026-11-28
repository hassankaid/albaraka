// Éditeur des horaires d'un hôte (moteur de rendez-vous interne, 28/11/2026).
// Modèles nommés (comme Calendly) : plages par jour de la semaine, plusieurs par
// jour, et exceptions par date (journée bloquée ou horaires particuliers).
// Utilisé dans « Mon agenda » (ses propres horaires) et dans l'administration.
// Les droits sont portés par la base (RLS) : soi-même ou le CEO.
import { useCallback, useEffect, useMemo, useState } from "react";
import { supabase } from "@/integrations/supabase/client";
import { useToast } from "@/hooks/use-toast";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Loader2, Plus, Trash2 } from "lucide-react";

type Horaire = { id: string; nom: string; fuseau: string; par_defaut: boolean };
type Plage = { jour: number; debut: string; fin: string };
type Exception = { id?: string; date: string; type: "indisponible" | "horaires"; debut: string | null; fin: string | null };

const JOURS = ["Lundi", "Mardi", "Mercredi", "Jeudi", "Vendredi", "Samedi", "Dimanche"];
const tbl = (t: string) => supabase.from(t as never);
const hm = (t: string | null) => (t ? t.slice(0, 5) : "");

export default function HorairesEditeur({ hoteId }: { hoteId: string }) {
  const { toast } = useToast();
  const [horaires, setHoraires] = useState<Horaire[]>([]);
  const [choisi, setChoisi] = useState<string | null>(null);
  const [plages, setPlages] = useState<Plage[]>([]);
  const [exceptions, setExceptions] = useState<Exception[]>([]);
  const [sale, setSale] = useState(false);
  const [envoi, setEnvoi] = useState(false);
  const [nouveauNom, setNouveauNom] = useState("");

  const chargerModeles = useCallback(async () => {
    const { data } = await tbl("agenda_horaires").select("id, nom, fuseau, par_defaut").eq("hote_id", hoteId).order("par_defaut", { ascending: false }).order("nom");
    const liste = (data ?? []) as unknown as Horaire[];
    setHoraires(liste);
    setChoisi((c) => (c && liste.some((h) => h.id === c) ? c : liste[0]?.id ?? null));
  }, [hoteId]);

  const chargerModele = useCallback(async (id: string) => {
    const [{ data: p }, { data: e }] = await Promise.all([
      tbl("agenda_plages").select("jour, debut, fin").eq("horaire_id", id).order("jour").order("debut"),
      tbl("agenda_exceptions").select("id, date, type, debut, fin").eq("horaire_id", id).gte("date", new Date().toISOString().slice(0, 10)).order("date"),
    ]);
    setPlages(((p ?? []) as unknown as Plage[]).map((x) => ({ ...x, debut: hm(x.debut), fin: hm(x.fin) })));
    setExceptions(((e ?? []) as unknown as Exception[]).map((x) => ({ ...x, debut: x.debut ? hm(x.debut) : null, fin: x.fin ? hm(x.fin) : null })));
    setSale(false);
  }, []);

  useEffect(() => { chargerModeles(); }, [chargerModeles]);
  useEffect(() => { if (choisi) chargerModele(choisi); }, [choisi, chargerModele]);

  const parJour = useMemo(() => JOURS.map((_, i) => plages.map((p, k) => ({ ...p, k })).filter((p) => p.jour === i + 1)), [plages]);
  const modele = horaires.find((h) => h.id === choisi);

  function modifierPlage(k: number, champ: "debut" | "fin", v: string) {
    setPlages((ps) => ps.map((p, i) => (i === k ? { ...p, [champ]: v } : p)));
    setSale(true);
  }

  async function enregistrer() {
    if (!choisi) return;
    const invalide = plages.find((p) => !p.debut || !p.fin || p.fin <= p.debut);
    if (invalide) return toast({ title: "Plage invalide", description: `${JOURS[invalide.jour - 1]} : la fin doit être après le début.`, variant: "destructive" });
    const exInvalide = exceptions.find((e) => !e.date || (e.type === "horaires" && (!e.debut || !e.fin || (e.fin ?? "") <= (e.debut ?? ""))));
    if (exInvalide) return toast({ title: "Exception invalide", description: "Vérifie la date et les heures.", variant: "destructive" });
    setEnvoi(true);
    try {
      let r = await tbl("agenda_plages").delete().eq("horaire_id", choisi);
      if (r.error) throw r.error;
      if (plages.length) {
        r = await tbl("agenda_plages").insert(plages.map((p) => ({ horaire_id: choisi, jour: p.jour, debut: p.debut, fin: p.fin })) as never);
        if (r.error) throw r.error;
      }
      r = await tbl("agenda_exceptions").delete().eq("horaire_id", choisi).gte("date", new Date().toISOString().slice(0, 10));
      if (r.error) throw r.error;
      if (exceptions.length) {
        r = await tbl("agenda_exceptions").insert(exceptions.map((e) => ({
          horaire_id: choisi, date: e.date, type: e.type, debut: e.type === "horaires" ? e.debut : null, fin: e.type === "horaires" ? e.fin : null,
        })) as never);
        if (r.error) throw r.error;
      }
      toast({ title: "Horaires enregistrés", description: "Les créneaux proposés suivent immédiatement." });
      await chargerModele(choisi);
    } catch (e) {
      toast({ title: "Non enregistré", description: (e as Error).message, variant: "destructive" });
    } finally {
      setEnvoi(false);
    }
  }

  async function creerModele() {
    const nom = nouveauNom.trim();
    if (!nom) return;
    const { data, error } = await tbl("agenda_horaires").insert({ hote_id: hoteId, nom, par_defaut: horaires.length === 0 } as never).select("id").single();
    if (error) return toast({ title: "Modèle non créé", description: error.message, variant: "destructive" });
    setNouveauNom("");
    await chargerModeles();
    setChoisi((data as unknown as { id: string }).id);
  }

  async function parDefaut() {
    if (!choisi) return;
    await tbl("agenda_horaires").update({ par_defaut: false } as never).eq("hote_id", hoteId).eq("par_defaut", true);
    const { error } = await tbl("agenda_horaires").update({ par_defaut: true } as never).eq("id", choisi);
    if (error) toast({ title: "Échec", description: error.message, variant: "destructive" });
    chargerModeles();
  }

  if (!horaires.length) {
    return (
      <div className="flex flex-wrap items-center gap-2">
        <Input className="max-w-xs" placeholder="Nom du modèle (ex. Heures de travail)" value={nouveauNom} onChange={(e) => setNouveauNom(e.target.value)} />
        <Button size="sm" onClick={creerModele}><Plus className="mr-1 h-4 w-4" /> Créer mes horaires</Button>
      </div>
    );
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-2">
        {horaires.map((h) => (
          <Button key={h.id} size="sm" variant={h.id === choisi ? "default" : "outline"} onClick={() => setChoisi(h.id)}>
            {h.nom}{h.par_defaut && <Badge variant="secondary" className="ml-2">par défaut</Badge>}
          </Button>
        ))}
        <Input className="h-8 w-48" placeholder="Nouveau modèle" value={nouveauNom} onChange={(e) => setNouveauNom(e.target.value)} />
        <Button size="sm" variant="ghost" onClick={creerModele} disabled={!nouveauNom.trim()}><Plus className="h-4 w-4" /></Button>
      </div>
      {modele && !modele.par_defaut && (
        <Button size="sm" variant="link" className="px-0" onClick={parDefaut}>Utiliser « {modele.nom} » par défaut</Button>
      )}
      <p className="text-xs text-muted-foreground">Heures de {modele?.fuseau === "Europe/Paris" ? "Paris" : modele?.fuseau}.</p>

      <div className="divide-y rounded-md border">
        {JOURS.map((j, i) => (
          <div key={j} className="flex flex-wrap items-start gap-3 p-3">
            <div className="w-24 pt-1.5 text-sm font-medium">{j}</div>
            <div className="flex-1 space-y-2">
              {!parJour[i].length && <div className="pt-1.5 text-sm text-muted-foreground">Indisponible</div>}
              {parJour[i].map((p) => (
                <div key={p.k} className="flex items-center gap-2">
                  <Input type="time" step={300} className="h-8 w-28" value={p.debut} onChange={(e) => modifierPlage(p.k, "debut", e.target.value)} />
                  <span className="text-muted-foreground">→</span>
                  <Input type="time" step={300} className="h-8 w-28" value={p.fin} onChange={(e) => modifierPlage(p.k, "fin", e.target.value)} />
                  <Button size="icon" variant="ghost" className="h-8 w-8" onClick={() => { setPlages((ps) => ps.filter((_, k) => k !== p.k)); setSale(true); }}>
                    <Trash2 className="h-4 w-4" />
                  </Button>
                </div>
              ))}
            </div>
            <Button size="sm" variant="ghost" onClick={() => { setPlages((ps) => [...ps, { jour: i + 1, debut: "09:00", fin: "17:00" }]); setSale(true); }}>
              <Plus className="mr-1 h-4 w-4" /> Plage
            </Button>
          </div>
        ))}
      </div>

      <div>
        <div className="mb-2 text-sm font-medium">Exceptions (congés, horaires particuliers)</div>
        <div className="space-y-2">
          {exceptions.map((e, k) => (
            <div key={k} className="flex flex-wrap items-center gap-2">
              <Input type="date" className="h-8 w-40" value={e.date} onChange={(ev) => { setExceptions((xs) => xs.map((x, i) => (i === k ? { ...x, date: ev.target.value } : x))); setSale(true); }} />
              <select className="h-8 rounded-md border bg-background px-2 text-sm" value={e.type}
                onChange={(ev) => { setExceptions((xs) => xs.map((x, i) => (i === k ? { ...x, type: ev.target.value as Exception["type"], debut: x.debut ?? "09:00", fin: x.fin ?? "17:00" } : x))); setSale(true); }}>
                <option value="indisponible">Journée bloquée</option>
                <option value="horaires">Horaires particuliers</option>
              </select>
              {e.type === "horaires" && (
                <>
                  <Input type="time" step={300} className="h-8 w-28" value={e.debut ?? ""} onChange={(ev) => { setExceptions((xs) => xs.map((x, i) => (i === k ? { ...x, debut: ev.target.value } : x))); setSale(true); }} />
                  <span className="text-muted-foreground">→</span>
                  <Input type="time" step={300} className="h-8 w-28" value={e.fin ?? ""} onChange={(ev) => { setExceptions((xs) => xs.map((x, i) => (i === k ? { ...x, fin: ev.target.value } : x))); setSale(true); }} />
                </>
              )}
              <Button size="icon" variant="ghost" className="h-8 w-8" onClick={() => { setExceptions((xs) => xs.filter((_, i) => i !== k)); setSale(true); }}><Trash2 className="h-4 w-4" /></Button>
            </div>
          ))}
          <Button size="sm" variant="outline" onClick={() => { setExceptions((xs) => [...xs, { date: new Date().toISOString().slice(0, 10), type: "indisponible", debut: null, fin: null }]); setSale(true); }}>
            <Plus className="mr-1 h-4 w-4" /> Ajouter une exception
          </Button>
        </div>
      </div>

      <div className="flex items-center gap-3">
        <Button onClick={enregistrer} disabled={!sale || envoi}>{envoi && <Loader2 className="mr-1 h-4 w-4 animate-spin" />}Enregistrer</Button>
        {sale && <span className="text-sm text-amber-600">Modifications non enregistrées</span>}
      </div>
    </div>
  );
}
