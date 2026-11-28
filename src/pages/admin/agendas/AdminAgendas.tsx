// Administration des agendas du moteur de rendez-vous interne (CEO, 28/11/2026).
//
// - Ouvrir / fermer un agenda : c'est LA bascule depuis Calendly. Ouvert, toutes
//   les pages qui affichaient son widget ou son lien Calendly affichent l'agenda
//   interne, sans redéploiement. Fermé, elles reviennent à Calendly.
// - Réglages (durée, pas, préavis, horizon, pauses, répartition, lieu, redirection).
// - Hôtes : qui reçoit les rendez-vous, priorité, modèle d'horaires.
// - Équipe : horaires et adresse de réponse de chaque hôte.
// - Nouvel agenda (29/11) : créé fermé, réglages par défaut proches de ceux
//   repris de Calendly ; son lien permanent /prendre-rdv/<clé> se copie d'un clic.
import { useCallback, useEffect, useState } from "react";
import { supabase } from "@/integrations/supabase/client";
import { useToast } from "@/hooks/use-toast";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import HorairesEditeur from "@/components/agenda/HorairesEditeur";
import { CALENDLY_D_ORIGINE, cleDepuisNom, lienPermanent } from "@/components/agenda/agendaApi";
import { Copy, ExternalLink, Loader2, Plus, Trash2 } from "lucide-react";

type Ev = {
  id: string; cle: string; nom: string; event_type: string; description: string | null; duree_min: number; pas_min: number;
  preavis_min: number; horizon_min: number; pause_avant_min: number; pause_apres_min: number; repartition: "disponibilite" | "egalite";
  lieu_type: string; lieu_detail: string | null; question_telephone: string; redirection_url: string | null; acces: string; actif: boolean;
};
type Hote = { hote_id: string; nom_affiche: string; email_reponse: string; max_par_jour: number | null; actif: boolean };
type Lien = { evenement_id: string; hote_id: string; priorite: number; horaire_id: string | null; actif: boolean };
type Horaire = { id: string; hote_id: string; nom: string };
type Membre = { id: string; full_name: string | null; email: string | null };

const tbl = (t: string) => supabase.from(t as never);
const PRIORITES = ["Très basse", "Basse", "Normale", "Haute", "Très haute"];

async function apercu(cle: string): Promise<string[]> {
  const { data, error } = await supabase.functions.invoke("agenda-equipe", { body: { action: "creneaux", cle } });
  if (error) throw error;
  return (data?.creneaux ?? []) as string[];
}

export default function AdminAgendas() {
  const { toast } = useToast();
  const [evs, setEvs] = useState<Ev[]>([]);
  const [hotes, setHotes] = useState<Hote[]>([]);
  const [liens, setLiens] = useState<Lien[]>([]);
  const [horaires, setHoraires] = useState<Horaire[]>([]);
  const [membres, setMembres] = useState<Membre[]>([]);
  const [ouvert, setOuvert] = useState<string | null>(null);
  const [hoteOuvert, setHoteOuvert] = useState<string | null>(null);
  const [apercus, setApercus] = useState<Record<string, string>>({});
  const [chargement, setChargement] = useState(true);
  const [nouveau, setNouveau] = useState({ nom: "", duree: 30, lieu: "telephone" });
  const [creation, setCreation] = useState(false);

  const charger = useCallback(async () => {
    const [e, h, l, ho, m] = await Promise.all([
      tbl("agenda_evenements").select("*").order("nom"),
      tbl("agenda_hotes").select("hote_id, nom_affiche, email_reponse, max_par_jour, actif").order("nom_affiche"),
      tbl("agenda_evenement_hotes").select("evenement_id, hote_id, priorite, horaire_id, actif"),
      tbl("agenda_horaires").select("id, hote_id, nom").order("nom"),
      supabase.from("profiles").select("id, full_name, email").in("role", ["ceo", "collaborateur"]).order("full_name"),
    ]);
    setEvs((e.data ?? []) as unknown as Ev[]);
    setHotes((h.data ?? []) as unknown as Hote[]);
    setLiens((l.data ?? []) as unknown as Lien[]);
    setHoraires((ho.data ?? []) as unknown as Horaire[]);
    setMembres((m.data ?? []) as unknown as Membre[]);
    setChargement(false);
  }, []);
  useEffect(() => { charger(); }, [charger]);

  const nomHote = (id: string) => hotes.find((h) => h.hote_id === id)?.nom_affiche ?? id;

  async function maj(table: string, valeurs: Record<string, unknown>, filtre: Record<string, string>) {
    let q = tbl(table).update(valeurs as never);
    for (const [k, v] of Object.entries(filtre)) q = q.eq(k, v);
    const { error } = await q;
    if (error) toast({ title: "Non enregistré", description: error.message, variant: "destructive" });
    await charger();
    return !error;
  }

  async function basculer(ev: Ev, actif: boolean) {
    const calendly = !!CALENDLY_D_ORIGINE[ev.cle];
    const msg = actif
      ? calendly
        ? `Ouvrir « ${ev.nom} » ? Les pages qui affichent son agenda Calendly afficheront l'agenda interne, immédiatement.`
        : `Ouvrir « ${ev.nom} » ? Son lien de réservation devient actif immédiatement.`
      : calendly
        ? `Fermer « ${ev.nom} » ? Les pages reviennent à Calendly. Les rendez-vous déjà pris restent valables.`
        : `Fermer « ${ev.nom} » ? Son lien affichera « agenda indisponible ». Les rendez-vous déjà pris restent valables.`;
    if (!window.confirm(msg)) return;
    if (await maj("agenda_evenements", { actif }, { id: ev.id })) toast({ title: actif ? "Agenda ouvert" : "Agenda fermé" });
  }

  async function enregistrerEv(ev: Ev) {
    if (ev.horizon_min < 60) return toast({ title: "Horizon trop court", description: "Mets au moins une heure (0,05 jour).", variant: "destructive" });
    if (await maj("agenda_evenements", {
      nom: ev.nom, description: ev.description || null, duree_min: ev.duree_min, pas_min: ev.pas_min, preavis_min: ev.preavis_min,
      horizon_min: ev.horizon_min, pause_avant_min: ev.pause_avant_min, pause_apres_min: ev.pause_apres_min, repartition: ev.repartition,
      lieu_type: ev.lieu_type, lieu_detail: ev.lieu_detail || null, question_telephone: ev.question_telephone, redirection_url: ev.redirection_url || null,
    }, { id: ev.id })) toast({ title: "Réglages enregistrés" });
  }

  async function creerAgenda() {
    const nom = nouveau.nom.trim();
    if (nom.length < 3) return toast({ title: "Donne un nom à l'agenda (3 caractères au moins).", variant: "destructive" });
    const base = cleDepuisNom(nom) || "agenda";
    let cle = base;
    for (let i = 2; evs.some((e) => e.cle === cle); i++) cle = `${base}-${i}`;
    setCreation(true);
    const { data, error } = await tbl("agenda_evenements").insert({
      cle, nom, event_type: nom, duree_min: nouveau.duree, pas_min: 15, preavis_min: 180, horizon_min: 7 * 1440,
      lieu_type: nouveau.lieu, actif: false,
    } as never).select("id").single();
    setCreation(false);
    if (error) return toast({ title: "Agenda non créé", description: error.message, variant: "destructive" });
    toast({ title: "Agenda créé (fermé)", description: "Ajoute ses hôtes, vérifie les réglages, puis ouvre-le." });
    setNouveau({ nom: "", duree: 30, lieu: "telephone" });
    await charger();
    setOuvert((data as { id: string }).id);
  }

  async function copier(texte: string) {
    try {
      await navigator.clipboard.writeText(texte);
      toast({ title: "Lien copié", description: texte });
    } catch {
      window.prompt("Copie le lien :", texte);
    }
  }

  async function ajouterHote(ev: Ev, hoteId: string) {
    if (!hoteId) return;
    if (!hotes.some((h) => h.hote_id === hoteId)) {
      const m = membres.find((x) => x.id === hoteId);
      if (!m?.email) return toast({ title: "Adresse e-mail introuvable pour ce membre", variant: "destructive" });
      const nom = (m.full_name ?? m.email).toLowerCase().replace(/(^|[\s-])\S/g, (c) => c.toUpperCase());
      const { error } = await tbl("agenda_hotes").insert({ hote_id: hoteId, nom_affiche: nom, email_reponse: m.email.toLowerCase() } as never);
      if (error) return toast({ title: "Hôte non créé", description: error.message, variant: "destructive" });
    }
    const { error } = await tbl("agenda_evenement_hotes").insert({ evenement_id: ev.id, hote_id: hoteId, priorite: 2 } as never);
    if (error) toast({ title: "Non ajouté", description: error.message, variant: "destructive" });
    charger();
  }

  async function retirerHote(ev: Ev, hoteId: string) {
    if (!window.confirm(`Retirer ${nomHote(hoteId)} de « ${ev.nom} » ? Ses rendez-vous déjà pris restent valables.`)) return;
    const { error } = await tbl("agenda_evenement_hotes").delete().eq("evenement_id", ev.id).eq("hote_id", hoteId);
    if (error) toast({ title: "Échec", description: error.message, variant: "destructive" });
    charger();
  }

  async function voirApercu(ev: Ev) {
    setApercus((a) => ({ ...a, [ev.id]: "…" }));
    try {
      const c = await apercu(ev.cle);
      const f = (iso: string) => new Intl.DateTimeFormat("fr-FR", { timeZone: "Europe/Paris", weekday: "short", day: "numeric", hour: "2-digit", minute: "2-digit" }).format(new Date(iso));
      setApercus((a) => ({ ...a, [ev.id]: c.length ? `${c.length} créneaux, du ${f(c[0])} au ${f(c[c.length - 1])}` : "Aucun créneau" }));
    } catch (e) {
      setApercus((a) => ({ ...a, [ev.id]: `Erreur : ${(e as Error).message}` }));
    }
  }

  if (chargement) return <div className="flex items-center gap-2 p-6 text-sm text-muted-foreground"><Loader2 className="h-4 w-4 animate-spin" /> Chargement…</div>;

  const champ = (ev: Ev, k: keyof Ev, label: string, type: "number" | "text" = "number", aide?: string) => (
    <label className="space-y-1 text-sm">
      <span className="text-muted-foreground">{label}</span>
      <Input type={type} value={(ev[k] as string | number | null) ?? ""} onChange={(e) => setEvs((xs) => xs.map((x) => (x.id === ev.id ? { ...x, [k]: type === "number" ? Number(e.target.value) : e.target.value } : x)))} />
      {aide && <span className="block text-xs text-muted-foreground">{aide}</span>}
    </label>
  );

  // Préavis et horizon : stockés en minutes, saisis en heures / jours.
  const champConverti = (ev: Ev, k: "preavis_min" | "horizon_min", label: string, unite: number, aide: string) => (
    <label className="space-y-1 text-sm">
      <span className="text-muted-foreground">{label}</span>
      <Input type="number" min={0} step="any" value={Math.round(((ev[k] as number) / unite) * 100) / 100}
        onChange={(e) => setEvs((xs) => xs.map((x) => (x.id === ev.id ? { ...x, [k]: Math.round(Number(e.target.value) * unite) } : x)))} />
      <span className="block text-xs text-muted-foreground">{aide}</span>
    </label>
  );

  return (
    <div className="mx-auto max-w-5xl space-y-6 p-4 md:p-6">
      <div>
        <h1 className="text-2xl font-semibold">Agendas</h1>
        <p className="mt-1 text-sm text-muted-foreground">
          Moteur de rendez-vous interne. Un agenda <b>ouvert</b> remplace son équivalent Calendly sur toutes les pages, immédiatement ; <b>fermé</b>, Calendly reprend.
          Chaque agenda a un lien permanent à partager (e-mails, réseaux, Systeme.io) : il mène à Calendly tant que l'agenda est fermé, à notre page dès qu'il est ouvert.
        </p>
      </div>

      <Card>
        <CardHeader className="pb-3">
          <CardTitle className="text-base">Nouvel agenda</CardTitle>
          <CardDescription>Créé fermé : ajoute ses hôtes, vérifie les réglages, puis ouvre-le. Les closers gèrent leurs disponibilités dans « Mon agenda ».</CardDescription>
        </CardHeader>
        <CardContent className="flex flex-wrap items-end gap-3">
          <label className="min-w-[220px] flex-1 space-y-1 text-sm">
            <span className="text-muted-foreground">Nom affiché au prospect</span>
            <Input value={nouveau.nom} placeholder="Ex. Appel découverte" onChange={(e) => setNouveau((n) => ({ ...n, nom: e.target.value }))} />
          </label>
          <label className="w-28 space-y-1 text-sm">
            <span className="text-muted-foreground">Durée (min)</span>
            <Input type="number" min={5} max={480} value={nouveau.duree} onChange={(e) => setNouveau((n) => ({ ...n, duree: Number(e.target.value) }))} />
          </label>
          <label className="space-y-1 text-sm">
            <span className="text-muted-foreground">Lieu</span>
            <select className="h-10 rounded-md border bg-background px-2" value={nouveau.lieu} onChange={(e) => setNouveau((n) => ({ ...n, lieu: e.target.value }))}>
              <option value="telephone">Téléphone (on appelle le prospect)</option>
              <option value="zoom">Zoom (une réunion par rendez-vous)</option>
            </select>
          </label>
          <Button onClick={creerAgenda} disabled={creation}>{creation ? <Loader2 className="mr-1 h-4 w-4 animate-spin" /> : <Plus className="mr-1 h-4 w-4" />} Créer l'agenda</Button>
        </CardContent>
      </Card>

      {evs.map((ev) => {
        const lesHotes = liens.filter((l) => l.evenement_id === ev.id);
        const candidats = membres.filter((m) => !lesHotes.some((l) => l.hote_id === m.id));
        return (
          <Card key={ev.id}>
            <CardHeader className="pb-3">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <CardTitle className="text-base">{ev.nom}</CardTitle>
                  <CardDescription>
                    {ev.duree_min} min · {lesHotes.filter((l) => l.actif).map((l) => nomHote(l.hote_id)).join(", ") || "aucun hôte"} · clé « {ev.cle} »{ev.acces === "jeton" ? " · réservé aux paiements" : ""}
                  </CardDescription>
                </div>
                <div className="flex items-center gap-3">
                  {ev.actif ? <Badge className="bg-emerald-600">Ouvert</Badge> : <Badge variant="secondary">{CALENDLY_D_ORIGINE[ev.cle] ? "Fermé (Calendly)" : "Fermé"}</Badge>}
                  <Switch checked={ev.actif} onCheckedChange={(v) => basculer(ev, v)} />
                </div>
              </div>
            </CardHeader>
            <CardContent className="space-y-3">
              <div className="flex flex-wrap items-center gap-2 rounded-md bg-muted/40 px-3 py-2 text-sm">
                <span className="text-muted-foreground">Lien à partager :</span>
                <code className="truncate text-xs">{lienPermanent(ev.cle)}</code>
                <Button size="sm" variant="outline" className="ml-auto h-7" onClick={() => copier(lienPermanent(ev.cle))}>
                  <Copy className="mr-1 h-3.5 w-3.5" /> Copier
                </Button>
              </div>
              {ev.acces === "jeton" && <p className="text-xs text-muted-foreground">Agenda réservé aux paiements : le lien de chaque élève est envoyé automatiquement après son paiement.</p>}
              <div className="flex flex-wrap gap-2">
                <Button size="sm" variant="outline" onClick={() => setOuvert(ouvert === ev.id ? null : ev.id)}>{ouvert === ev.id ? "Masquer les réglages" : "Réglages et hôtes"}</Button>
                <Button size="sm" variant="outline" onClick={() => voirApercu(ev)}>Aperçu des créneaux</Button>
                <Button size="sm" variant="ghost" asChild><a href={`/reserver/${ev.cle}`} target="_blank" rel="noreferrer"><ExternalLink className="mr-1 h-4 w-4" /> Page de réservation</a></Button>
                {apercus[ev.id] && <span className="self-center text-sm text-muted-foreground">{apercus[ev.id]}</span>}
              </div>

              {ouvert === ev.id && (
                <div className="space-y-5 rounded-md border p-4">
                  <div className="grid gap-3 sm:grid-cols-3">
                    {champ(ev, "nom", "Nom affiché", "text")}
                    {champ(ev, "duree_min", "Durée (min)")}
                    {champ(ev, "pas_min", "Créneaux toutes les (min)")}
                    {champConverti(ev, "preavis_min", "Préavis (heures)", 60, "Pas de rendez-vous dans les X prochaines heures (0 = immédiat)")}
                    {champConverti(ev, "horizon_min", "Horizon (jours)", 1440, "Jusqu'où les prospects voient des créneaux (1 = 24 h glissantes)")}
                    {champ(ev, "pause_avant_min", "Pause avant (min)")}
                    {champ(ev, "pause_apres_min", "Pause après (min)")}
                    <label className="space-y-1 text-sm">
                      <span className="text-muted-foreground">Répartition</span>
                      <select className="h-10 w-full rounded-md border bg-background px-2" value={ev.repartition} onChange={(e) => setEvs((xs) => xs.map((x) => (x.id === ev.id ? { ...x, repartition: e.target.value as Ev["repartition"] } : x)))}>
                        <option value="disponibilite">Disponibilité maximale (priorité, puis tour de rôle)</option>
                        <option value="egalite">Répartition égale</option>
                      </select>
                    </label>
                    <label className="space-y-1 text-sm">
                      <span className="text-muted-foreground">Lieu</span>
                      <select className="h-10 w-full rounded-md border bg-background px-2" value={ev.lieu_type} onChange={(e) => setEvs((xs) => xs.map((x) => (x.id === ev.id ? { ...x, lieu_type: e.target.value } : x)))}>
                        <option value="telephone">Téléphone (on appelle le prospect)</option>
                        <option value="zoom">Zoom</option>
                        <option value="meet">Google Meet</option>
                        <option value="autre">Autre</option>
                      </select>
                    </label>
                    {champ(ev, "lieu_detail", "Lien de visio / détail du lieu", "text", "Zoom laissé vide = une réunion Zoom créée pour chaque rendez-vous")}
                    {champ(ev, "question_telephone", "Libellé du téléphone", "text")}
                    {champ(ev, "redirection_url", "Page après réservation", "text", "Vide = page de confirmation Al Baraka")}
                  </div>
                  <label className="block space-y-1 text-sm">
                    <span className="text-muted-foreground">Description (affichée au prospect)</span>
                    <Input value={ev.description ?? ""} onChange={(e) => setEvs((xs) => xs.map((x) => (x.id === ev.id ? { ...x, description: e.target.value } : x)))} />
                  </label>
                  <Button size="sm" onClick={() => enregistrerEv(ev)}>Enregistrer les réglages</Button>

                  <div>
                    <div className="mb-2 text-sm font-medium">Hôtes</div>
                    <div className="space-y-2">
                      {lesHotes.map((l) => (
                        <div key={l.hote_id} className="flex flex-wrap items-center gap-2 rounded-md border p-2 text-sm">
                          <span className="w-44 font-medium">{nomHote(l.hote_id)}</span>
                          <select className="h-8 rounded-md border bg-background px-2" value={l.priorite} onChange={(e) => maj("agenda_evenement_hotes", { priorite: Number(e.target.value) }, { evenement_id: ev.id, hote_id: l.hote_id })}>
                            {PRIORITES.map((p, i) => <option key={i} value={i}>Priorité {p.toLowerCase()}</option>)}
                          </select>
                          <select className="h-8 rounded-md border bg-background px-2" value={l.horaire_id ?? ""} onChange={(e) => maj("agenda_evenement_hotes", { horaire_id: e.target.value || null }, { evenement_id: ev.id, hote_id: l.hote_id })}>
                            <option value="">Horaires par défaut</option>
                            {horaires.filter((h) => h.hote_id === l.hote_id).map((h) => <option key={h.id} value={h.id}>{h.nom}</option>)}
                          </select>
                          <span className="ml-auto flex items-center gap-2">
                            <Switch checked={l.actif} onCheckedChange={(v) => maj("agenda_evenement_hotes", { actif: v }, { evenement_id: ev.id, hote_id: l.hote_id })} />
                            <Button size="icon" variant="ghost" className="h-8 w-8" onClick={() => retirerHote(ev, l.hote_id)}><Trash2 className="h-4 w-4" /></Button>
                          </span>
                        </div>
                      ))}
                      <select className="h-9 rounded-md border bg-background px-2 text-sm" value="" onChange={(e) => ajouterHote(ev, e.target.value)}>
                        <option value="">+ Ajouter un hôte…</option>
                        {candidats.map((m) => <option key={m.id} value={m.id}>{m.full_name ?? m.email}</option>)}
                      </select>
                    </div>
                  </div>
                </div>
              )}
            </CardContent>
          </Card>
        );
      })}

      <Card>
        <CardHeader className="pb-3">
          <CardTitle className="text-base">Équipe : horaires et adresse de réponse</CardTitle>
          <CardDescription>Les prospects qui répondent aux e-mails de rendez-vous écrivent directement à cette adresse.</CardDescription>
        </CardHeader>
        <CardContent className="space-y-3">
          {hotes.map((h) => (
            <div key={h.hote_id} className="rounded-md border p-3">
              <div className="flex flex-wrap items-center gap-2">
                <span className="w-44 font-medium">{h.nom_affiche}</span>
                <Input className="h-8 w-64" defaultValue={h.email_reponse} onBlur={(e) => e.target.value.trim() !== h.email_reponse && maj("agenda_hotes", { email_reponse: e.target.value.trim().toLowerCase() }, { hote_id: h.hote_id })} />
                <Input className="h-8 w-36" type="number" placeholder="Max / jour" defaultValue={h.max_par_jour ?? ""} onBlur={(e) => maj("agenda_hotes", { max_par_jour: e.target.value ? Number(e.target.value) : null }, { hote_id: h.hote_id })} />
                <span className="flex items-center gap-2 text-sm">Actif <Switch checked={h.actif} onCheckedChange={(v) => maj("agenda_hotes", { actif: v }, { hote_id: h.hote_id })} /></span>
                <Button size="sm" variant="ghost" className="ml-auto" onClick={() => setHoteOuvert(hoteOuvert === h.hote_id ? null : h.hote_id)}>
                  <Plus className="mr-1 h-4 w-4" /> {hoteOuvert === h.hote_id ? "Masquer les horaires" : "Horaires"}
                </Button>
              </div>
              {hoteOuvert === h.hote_id && <div className="mt-3"><HorairesEditeur hoteId={h.hote_id} /></div>}
            </div>
          ))}
        </CardContent>
      </Card>
    </div>
  );
}
