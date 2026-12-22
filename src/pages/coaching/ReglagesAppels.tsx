// Appels des élèves, espace administrateur (cahier de Sidali du 07/11/2026, sections 3, 5 et 6) :
//  - les appels sans retour depuis plus de 48 h ;
//  - les réglages (envois par semaine, durées minimum, délais, conservation, types ouverts) ;
//  - les grilles d'analyse, modifiables sans redéveloppement : chaque modification crée une
//    nouvelle version, qu'on met en service d'un clic (et on peut revenir à l'ancienne) ;
//  - l'export « analyse de l'IA / version du coach », pour améliorer l'outil.
import { useEffect, useMemo, useState } from "react";
import { Link, Navigate } from "react-router-dom";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import { toast } from "sonner";
import { AlertTriangle, ArrowLeft, Download, Loader2, Pencil, Plus, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Checkbox } from "@/components/ui/checkbox";
import { Switch } from "@/components/ui/switch";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { cn } from "@/lib/utils";
import { useAuth } from "@/hooks/useAuth";
import {
  activerReferentiel,
  enregistrerReferentiel,
  enregistrerReglages,
  exporterAppels,
  lireReferentiel,
  supprimerReferentiel,
  useAppels,
  useReglagesAppels,
  useVersionsGrilles,
} from "@/hooks/useAppels";
import { nomType, TYPES_APPEL } from "@/lib/appels/retour";
import { attendUnRetour, echeance, erreurGrille, nomNature, REGLAGES_PAR_DEFAUT, type EtapeGrille, type Referentiel, type ReglagesAppels as Reglages, type VersionGrille } from "@/lib/appels/eleve";

function Bloc({ titre, aide, children }: { titre: string; aide?: string; children: React.ReactNode }) {
  return (
    <section className="space-y-4 rounded-xl border border-border bg-card p-5">
      <div>
        <h2 className="text-lg font-bold">{titre}</h2>
        {aide && <p className="text-sm text-muted-foreground">{aide}</p>}
      </div>
      {children}
    </section>
  );
}

function Nombre({ nom, aide, valeur, onChange, suffixe, vide }: { nom: string; aide?: string; valeur: number | null; onChange: (v: number | null) => void; suffixe: string; vide?: string }) {
  return (
    <label className="block space-y-1 text-sm">
      <span className="font-semibold">{nom}</span>
      <span className="flex items-center gap-2">
        <Input
          type="number"
          min={0}
          className="h-9 w-24"
          value={valeur ?? ""}
          placeholder={vide}
          onChange={(e) => onChange(e.target.value === "" ? null : Math.max(0, Math.round(Number(e.target.value))))}
        />
        <span className="text-muted-foreground">{suffixe}</span>
      </span>
      {aide && <span className="block text-xs text-muted-foreground">{aide}</span>}
    </label>
  );
}

// ── l'éditeur d'une grille : le texte du référentiel, les étapes et leurs poids
function EditeurGrille({ depart, brouillon, onFerme }: { depart: Referentiel; brouillon: boolean; onFerme: (enregistre: boolean) => void }) {
  const [contenu, setContenu] = useState(depart.contenu);
  const [grille, setGrille] = useState<EtapeGrille[]>(depart.grille);
  const [penalite, setPenalite] = useState<number | null>(Number(depart.penalite_enregistrement) || 0);
  const [dureeMin, setDureeMin] = useState<number | null>(depart.duree_min_s ? Math.round(depart.duree_min_s / 60) : null);
  const [dureeMax, setDureeMax] = useState<number | null>(depart.duree_max_s ? Math.round(depart.duree_max_s / 60) : null);
  const [envoi, setEnvoi] = useState(false);
  const total = grille.reduce((s, e) => s + (Number(e.poids) || 0), 0);
  const erreur = erreurGrille(grille) ?? (contenu.trim().length < 200 ? "Le référentiel est trop court : décris le script, les exigences et le format du retour." : null);
  const maj = (i: number, c: Partial<EtapeGrille>) => setGrille((g) => g.map((e, k) => (k === i ? { ...e, ...c } : e)));

  async function enregistrer() {
    setEnvoi(true);
    try {
      await enregistrerReferentiel({
        type_appel: depart.type_appel,
        contenu,
        grille,
        penalite_enregistrement: penalite ?? 0,
        duree_min_s: dureeMin ? dureeMin * 60 : null,
        duree_max_s: dureeMax ? dureeMax * 60 : null,
        format: depart.format || "coach",
        brouillon: brouillon ? depart.id : null,
      });
      toast.success(brouillon ? "Version enregistrée" : "Nouvelle version enregistrée : elle n'est pas encore en service.");
      onFerme(true);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "L'enregistrement a échoué.");
    } finally {
      setEnvoi(false);
    }
  }

  return (
    <Dialog open onOpenChange={(o) => !o && !envoi && onFerme(false)}>
      <DialogContent className="max-h-[92vh] max-w-4xl overflow-y-auto" data-testid="editeur-grille">
        <DialogHeader>
          <DialogTitle>
            {nomType(depart.type_appel)} · {brouillon ? `version ${depart.version} (pas encore en service)` : `nouvelle version à partir de la ${depart.version || "page blanche"}`}
          </DialogTitle>
          <DialogDescription>
            La version en service n'est jamais modifiée : tes changements sont enregistrés dans une nouvelle version, que tu mets en service quand tu es prêt.
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-5">
          <div className="space-y-2">
            <p className="text-sm font-semibold">Les étapes notées et leur poids dans la note sur 100</p>
            <div className="space-y-1.5">
              {grille.map((e, i) => (
                <div key={i} className="flex flex-wrap items-center gap-2">
                  <Input className="h-9 w-24" value={e.code} onChange={(x) => maj(i, { code: x.target.value })} placeholder="Code" aria-label="Code de l'étape" />
                  <Input className="h-9 min-w-0 flex-1" value={e.nom} onChange={(x) => maj(i, { nom: x.target.value })} placeholder="Nom de l'étape" aria-label="Nom de l'étape" />
                  <Input type="number" min={0} max={100} className="h-9 w-20" value={e.poids} onChange={(x) => maj(i, { poids: Number(x.target.value) })} aria-label="Poids" />
                  <span className="text-xs text-muted-foreground">%</span>
                  {Array.isArray(e.liste) && <span className="rounded bg-muted px-1.5 py-0.5 text-[11px] text-muted-foreground">liste de {(e.liste as unknown[]).length} points</span>}
                  <Button variant="ghost" size="icon" className="h-8 w-8 text-muted-foreground" onClick={() => setGrille((g) => g.filter((_, k) => k !== i))} aria-label="Retirer l'étape">
                    <Trash2 className="h-4 w-4" />
                  </Button>
                </div>
              ))}
            </div>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <Button variant="outline" size="sm" className="gap-1" onClick={() => setGrille((g) => [...g, { code: "", nom: "", poids: 0 }])}>
                <Plus className="h-3.5 w-3.5" /> Ajouter une étape
              </Button>
              <p className={cn("text-sm font-semibold tabular-nums", total === 100 ? "text-emerald-600 dark:text-emerald-400" : "text-red-600 dark:text-red-400")} data-testid="total-poids">
                Total : {total} / 100
              </p>
            </div>
          </div>

          <div className="grid gap-4 sm:grid-cols-3">
            <Nombre nom="Durée minimum" valeur={dureeMin} onChange={setDureeMin} suffixe="min" aide="En dessous, l'appel est signalé « trop court »." vide="aucune" />
            <Nombre nom="Durée maximum" valeur={dureeMax} onChange={setDureeMax} suffixe="min" aide="Au-dessus, l'appel est signalé « trop long »." vide="aucune" />
            <Nombre nom="Enregistrement non annoncé" valeur={penalite} onChange={setPenalite} suffixe="point(s) en moins" />
          </div>

          <div className="space-y-1.5">
            <label htmlFor="referentiel-texte" className="text-sm font-semibold">
              Le référentiel : le script, les exigences du coach, les réponses types et le format du retour
            </label>
            <Textarea id="referentiel-texte" value={contenu} onChange={(e) => setContenu(e.target.value)} rows={18} className="font-mono text-xs leading-relaxed" data-testid="texte-referentiel" />
            <p className="text-xs text-muted-foreground">{contenu.length.toLocaleString("fr-FR")} caractères. C'est ce texte que l'IA suit pour analyser l'appel.</p>
          </div>
        </div>

        <DialogFooter className="items-center gap-2 sm:justify-between">
          <p className="text-sm text-red-600 dark:text-red-400" role="alert">
            {erreur}
          </p>
          <div className="flex gap-2">
            <Button variant="outline" onClick={() => onFerme(false)} disabled={envoi}>
              Annuler
            </Button>
            <Button onClick={enregistrer} disabled={envoi || !!erreur} data-testid="enregistrer-grille">
              {envoi && <Loader2 className="mr-2 h-4 w-4 animate-spin" />} {brouillon ? "Enregistrer" : "Enregistrer comme nouvelle version"}
            </Button>
          </div>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

export default function ReglagesAppels() {
  const { profile } = useAuth();
  const qc = useQueryClient();
  const admin = profile?.role === "ceo";
  const { data: enBase } = useReglagesAppels();
  const { data: appels } = useAppels();
  const { data: versions, isLoading: chargementGrilles } = useVersionsGrilles(admin);
  // les coachs qui peuvent recevoir les appels des élèves
  const { data: coachs } = useQuery({
    queryKey: ["appels-coachs"],
    enabled: admin,
    queryFn: async () => {
      const { data, error } = await supabase.from("profiles").select("id, full_name, role").eq("is_coach", true).eq("is_active", true).order("full_name");
      if (error) throw error;
      return (data ?? []) as { id: string; full_name: string | null; role: string }[];
    },
  });
  const [r, setR] = useState<Reglages>(REGLAGES_PAR_DEFAUT);
  const [envoi, setEnvoi] = useState(false);
  const [edition, setEdition] = useState<{ depart: Referentiel; brouillon: boolean } | null>(null);
  const [action, setAction] = useState<string | null>(null);

  useEffect(() => {
    if (enBase) setR(enBase);
  }, [enBase]);

  const enAlerte = useMemo(() => (appels ?? []).filter((a) => attendUnRetour(a) && echeance(a.soumis_le, enBase ?? REGLAGES_PAR_DEFAUT)?.niveau === "alerte"), [appels, enBase]);
  const modifie = !!enBase && JSON.stringify(r) !== JSON.stringify(enBase);

  if (profile && !admin) return <Navigate to="/coaching/analyse-appels" replace />;

  async function enregistrer() {
    setEnvoi(true);
    try {
      await enregistrerReglages(r);
      await qc.invalidateQueries({ queryKey: ["appels-reglages"] });
      toast.success("Réglages enregistrés");
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "L'enregistrement a échoué.");
    } finally {
      setEnvoi(false);
    }
  }

  async function agir(cle: string, f: () => Promise<unknown>, succes: string) {
    setAction(cle);
    try {
      await f();
      toast.success(succes);
      qc.invalidateQueries({ queryKey: ["appels-grilles"] });
      qc.invalidateQueries({ queryKey: ["appels-types-analysables"] });
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "L'action a échoué.");
    } finally {
      setAction(null);
    }
  }

  async function ouvrir(v: VersionGrille) {
    setAction(`ouvrir-${v.id}`);
    try {
      // une version inactive jamais utilisée se modifie en place ; sinon on part d'elle pour en créer une nouvelle
      setEdition({ depart: await lireReferentiel(v.id), brouillon: !v.actif && v.appels === 0 });
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Cette version n'a pas pu être ouverte.");
    } finally {
      setAction(null);
    }
  }

  async function exporter() {
    setAction("export");
    try {
      const blob = await exporterAppels(null);
      const lien = document.createElement("a");
      lien.href = URL.createObjectURL(blob);
      lien.download = `appels-ia-et-coach-${new Date().toISOString().slice(0, 10)}.json`;
      lien.click();
      URL.revokeObjectURL(lien.href);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "L'export a échoué.");
    } finally {
      setAction(null);
    }
  }

  return (
    <div className="mx-auto max-w-4xl space-y-6" data-testid="reglages-appels">
      <Button asChild variant="ghost" size="sm" className="gap-1.5 text-muted-foreground">
        <Link to="/coaching/analyse-appels">
          <ArrowLeft className="h-4 w-4" /> Appels des élèves
        </Link>
      </Button>
      <div>
        <h1 className="text-2xl font-bold">Réglages des appels</h1>
        <p className="text-sm text-muted-foreground">Réservé à l'administrateur.</p>
      </div>

      <Bloc titre={`Appels sans retour depuis plus de ${(enBase ?? r).delai_alerte_h} heures`}>
        {enAlerte.length === 0 ? (
          <p className="text-sm text-muted-foreground" data-testid="aucune-alerte">
            Aucun : tous les élèves ont eu leur retour dans les temps, ou l'attendent depuis moins de {(enBase ?? r).delai_alerte_h} heures.
          </p>
        ) : (
          <ul className="divide-y divide-border rounded-lg border border-red-500/40" data-testid="alertes-48h">
            {enAlerte.map((a) => (
              <li key={a.id} className="flex flex-wrap items-center justify-between gap-3 px-3 py-2 text-sm">
                <span className="flex items-center gap-2">
                  <AlertTriangle className="h-4 w-4 text-red-600" />
                  <span className="font-semibold">{a.eleve?.full_name ?? "Élève"}</span>
                  <span className="text-muted-foreground">
                    {nomNature(a.nature)} · {nomType(a.type_appel)} · {echeance(a.soumis_le, enBase ?? r)?.texte}
                  </span>
                </span>
                <Button asChild size="sm" variant="outline">
                  <Link to={`/coaching/analyse-appels/${a.id}`}>Ouvrir</Link>
                </Button>
              </li>
            ))}
          </ul>
        )}
      </Bloc>

      <Bloc titre="Qui traite les appels des élèves" aide="Toi, tu vois toujours tous les appels.">
        <label className="block max-w-sm space-y-1 text-sm">
          <span className="font-semibold">Coach responsable</span>
          <Select value={r.coach_responsable ?? ""} onValueChange={(v) => setR({ ...r, coach_responsable: v || null })}>
            <SelectTrigger className="h-9" data-testid="coach-responsable">
              <SelectValue placeholder="Choisir un coach" />
            </SelectTrigger>
            <SelectContent>
              {(coachs ?? [])
                .filter((c) => c.role !== "ceo")
                .map((c) => (
                  <SelectItem key={c.id} value={c.id}>
                    {c.full_name ?? "Coach"}
                  </SelectItem>
                ))}
            </SelectContent>
          </Select>
          <span className="block text-xs text-muted-foreground">Il reçoit les nouveaux appels et les relances quand la file n'est pas partagée.</span>
        </label>

        <label className="flex items-start gap-3 text-sm">
          <Switch checked={r.file_partagee} onCheckedChange={(v) => setR({ ...r, file_partagee: v })} className="mt-0.5" data-testid="file-partagee" />
          <span>
            <span className="font-semibold">File partagée entre les coachs</span>
            <span className="block text-xs text-muted-foreground">
              {r.file_partagee
                ? "Activée : tous les coachs voient les appels des élèves et sont prévenus à chaque nouvel appel."
                : "Désactivée : seul le coach responsable voit les appels des élèves et en est prévenu. Les autres coachs gardent ceux qu'ils ont déjà pris en main."}
            </span>
          </span>
        </label>

        <div className="flex justify-end">
          <Button onClick={enregistrer} disabled={!modifie || envoi} data-testid="enregistrer-file">
            {envoi && <Loader2 className="mr-2 h-4 w-4 animate-spin" />} Enregistrer
          </Button>
        </div>
      </Bloc>

      <Bloc titre="Les règles" aide="Elles s'appliquent tout de suite, à tous les élèves.">
        <div className="grid gap-5 sm:grid-cols-2">
          <Nombre
            nom="Appels par élève et par semaine"
            valeur={r.quota_semaine}
            onChange={(v) => setR({ ...r, quota_semaine: v || null })}
            suffixe="appels par semaine"
            vide="illimité"
            aide="Du lundi au dimanche. Laisse vide pour ne pas limiter. Un appel renvoyé à l'élève ne compte pas."
          />
          <Nombre nom="Roleplays à effectuer" valeur={r.objectif_roleplays} onChange={(v) => setR({ ...r, objectif_roleplays: v || 1 })} suffixe="roleplays" aide="Le compteur affiché à l'élève." />
          <Nombre
            nom="Durée minimum d'un roleplay de setting"
            valeur={Math.round(r.duree_min_setting_s / 60)}
            onChange={(v) => setR({ ...r, duree_min_setting_s: (v ?? 0) * 60 })}
            suffixe="minutes"
            aide="En dessous, il est conservé mais ne compte pas."
          />
          <Nombre
            nom="Durée minimum d'un roleplay de closing"
            valeur={Math.round(r.duree_min_closing_s / 60)}
            onChange={(v) => setR({ ...r, duree_min_closing_s: (v ?? 0) * 60 })}
            suffixe="minutes"
          />
          <Nombre nom="Délai de retour du coach" valeur={r.delai_relance_h} onChange={(v) => setR({ ...r, delai_relance_h: v || 1 })} suffixe="heures" aide="Au-delà, une relance s'affiche chez les coachs." />
          <Nombre nom="Alerte à l'administrateur" valeur={r.delai_alerte_h} onChange={(v) => setR({ ...r, delai_alerte_h: v || 1 })} suffixe="heures" aide="Au-delà, l'appel apparaît en haut de cette page." />
          <Nombre
            nom="Conservation des enregistrements"
            valeur={r.conservation_jours}
            onChange={(v) => setR({ ...r, conservation_jours: v || 30 })}
            suffixe="jours"
            aide="Passé ce délai, l'audio est effacé. Les transcriptions, auto-analyses et retours sont gardés."
          />
        </div>

        <div className="space-y-2">
          <p className="text-sm font-semibold">Types d'appel que les élèves peuvent envoyer</p>
          <div className="flex flex-wrap gap-x-5 gap-y-2">
            {TYPES_APPEL.map((t) => (
              <label key={t.cle} className="flex cursor-pointer items-center gap-2 text-sm">
                <Checkbox
                  checked={r.types_ouverts.includes(t.cle)}
                  onCheckedChange={(v) => setR({ ...r, types_ouverts: v === true ? [...r.types_ouverts, t.cle] : r.types_ouverts.filter((x) => x !== t.cle) })}
                />
                {t.nom}
                {!(versions ?? []).some((v) => v.type_appel === t.cle && v.actif) && <span className="text-xs text-muted-foreground">(pas de grille en service : le coach écrit son retour lui-même)</span>}
              </label>
            ))}
          </div>
        </div>

        <label className="flex items-start gap-3 text-sm">
          <Switch checked={r.biblio_vrais_appels} onCheckedChange={(v) => setR({ ...r, biblio_vrais_appels: v })} className="mt-0.5" />
          <span>
            <span className="font-semibold">Autoriser les vrais appels dans la bibliothèque</span>
            <span className="block text-xs text-muted-foreground">
              {r.biblio_vrais_appels
                ? "Activé : un vrai appel peut être proposé si l'élève a confirmé que son prospect a accepté l'enregistrement. L'élève donne ensuite son propre accord."
                : "Désactivé : seuls les roleplays peuvent être partagés."}
            </span>
          </span>
        </label>

        <div className="flex justify-end">
          <Button onClick={enregistrer} disabled={!modifie || envoi} data-testid="enregistrer-reglages">
            {envoi && <Loader2 className="mr-2 h-4 w-4 animate-spin" />} Enregistrer les réglages
          </Button>
        </div>
      </Bloc>

      <Bloc
        titre="Les grilles d'analyse"
        aide="Une grille par type d'appel : les étapes notées, leur poids, et le référentiel que l'IA suit. Modifie-les ici, sans développement."
      >
        {chargementGrilles ? (
          <Loader2 className="h-5 w-5 animate-spin text-muted-foreground" />
        ) : (
          <div className="space-y-4" data-testid="grilles">
            {TYPES_APPEL.map((t) => {
              const duType = (versions ?? []).filter((v) => v.type_appel === t.cle);
              return (
                <div key={t.cle} className="rounded-lg border border-border">
                  <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border px-3 py-2">
                    <p className="font-semibold">{t.nom}</p>
                    {duType.length === 0 && (
                      <Button
                        size="sm"
                        variant="outline"
                        className="gap-1"
                        onClick={() =>
                          setEdition({
                            brouillon: false,
                            depart: { id: "", type_appel: t.cle, version: "", actif: false, format: "coach", contenu: "", grille: [{ code: "P1", nom: "", poids: 100 }], penalite_enregistrement: 0, duree_min_s: null, duree_max_s: null },
                          })
                        }
                      >
                        <Plus className="h-3.5 w-3.5" /> Créer la grille
                      </Button>
                    )}
                  </div>
                  {duType.length === 0 ? (
                    <p className="px-3 py-3 text-sm text-muted-foreground">Pas encore de grille : l'IA ne peut pas analyser ce type d'appel.</p>
                  ) : (
                    <ul className="divide-y divide-border">
                      {duType.map((v) => (
                        <li key={v.id} className="flex flex-wrap items-center gap-x-3 gap-y-2 px-3 py-2 text-sm">
                          <span className="font-mono font-semibold">v{v.version}</span>
                          {v.actif ? (
                            <span className="rounded-full bg-emerald-500/15 px-2 py-0.5 text-xs font-semibold text-emerald-700 dark:text-emerald-300">En service</span>
                          ) : (
                            <span className="rounded-full bg-muted px-2 py-0.5 text-xs text-muted-foreground">Inactive</span>
                          )}
                          <span className="min-w-0 flex-1 text-xs text-muted-foreground">
                            {v.etapes} étapes · {v.appels} appel{v.appels > 1 ? "s" : ""} analysé{v.appels > 1 ? "s" : ""} · {new Date(v.cree_le).toLocaleDateString("fr-FR")}
                          </span>
                          <Button size="sm" variant="outline" className="gap-1" disabled={!!action} onClick={() => ouvrir(v)}>
                            {action === `ouvrir-${v.id}` ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Pencil className="h-3.5 w-3.5" />}
                            {!v.actif && v.appels === 0 ? "Modifier" : "Modifier (nouvelle version)"}
                          </Button>
                          {!v.actif && (
                            <Button size="sm" disabled={!!action} onClick={() => agir(`activer-${v.id}`, () => activerReferentiel(v.id), `Version ${v.version} mise en service`)}>
                              {action === `activer-${v.id}` && <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" />} Mettre en service
                            </Button>
                          )}
                          {!v.actif && v.appels === 0 && (
                            <Button size="icon" variant="ghost" className="h-8 w-8 text-muted-foreground" disabled={!!action} onClick={() => agir(`suppr-${v.id}`, () => supprimerReferentiel(v.id), "Version supprimée")} aria-label="Supprimer cette version">
                              <Trash2 className="h-4 w-4" />
                            </Button>
                          )}
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </Bloc>

      <Bloc titre="Améliorer l'outil" aide="Pour chaque appel : l'analyse d'origine de l'IA, la version finale du coach, le message généré et le message envoyé.">
        <Button variant="outline" className="gap-2" onClick={exporter} disabled={action === "export"} data-testid="exporter-appels">
          {action === "export" ? <Loader2 className="h-4 w-4 animate-spin" /> : <Download className="h-4 w-4" />} Exporter les analyses (IA et coach)
        </Button>
      </Bloc>

      {edition && (
        <EditeurGrille
          depart={edition.depart}
          brouillon={edition.brouillon}
          onFerme={(enregistre) => {
            setEdition(null);
            if (enregistre) qc.invalidateQueries({ queryKey: ["appels-grilles"] });
          }}
        />
      )}
    </div>
  );
}
