// Analyse d'appels, côté coach : la file d'attente.
// Les appels envoyés par les élèves arrivent ici dès qu'ils sont soumis (cahier de Sidali du
// 07/11/2026, section 3) : les vrais appels passent devant les roleplays, puis le plus urgent
// d'abord, avec le temps restant avant la fin du délai de retour. Le coach peut toujours
// déposer lui-même l'appel d'un élève (outil d'origine).
// Réservé aux coachs (profiles.is_coach) et à l'administrateur.
import { useMemo, useState } from "react";
import { Link, Navigate } from "react-router-dom";
import { AlertTriangle, Loader2, Plus, Search, Settings2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { cn } from "@/lib/utils";
import { useAuth } from "@/hooks/useAuth";
import { useAppels, useReglagesAppels, type AppelResume } from "@/hooks/useAppels";
import { duree, nomType, TYPES_APPEL } from "@/lib/appels/retour";
import { attendUnRetour, dureeHumaine, echeance, nomNature, REGLAGES_PAR_DEFAUT, roleDuType, statutFile, trierFile, type StatutFile } from "@/lib/appels/eleve";
import { DeposerAppel } from "@/components/appels/DeposerAppel";

type Onglet = "a_traiter" | "envoyes" | "tous";
const TOUS = "tous";

function quand(iso: string) {
  const d = new Date(iso);
  const jours = Math.floor((Date.now() - d.getTime()) / 86400000);
  const heure = d.toLocaleTimeString("fr-FR", { hour: "2-digit", minute: "2-digit" });
  if (jours === 0 && new Date().getDate() === d.getDate()) return `aujourd'hui ${heure}`;
  if (jours <= 1) return `hier ${heure}`;
  return d.toLocaleDateString("fr-FR", { day: "numeric", month: "short" });
}

const TONS: Record<StatutFile["ton"], string> = {
  neutre: "bg-muted text-muted-foreground",
  bleu: "bg-sky-500/15 text-sky-700 dark:text-sky-300",
  ambre: "bg-amber-500/15 text-amber-700 dark:text-amber-300",
  vert: "bg-emerald-500/15 text-emerald-700 dark:text-emerald-300",
  rouge: "bg-red-500/15 text-red-700 dark:text-red-300",
};

/** À traiter : les appels d'élèves sans retour, et les dépôts de coach pas encore validés. */
const aTraiter = (a: AppelResume) => attendUnRetour(a) || (a.origine === "coach" && ["depose", "en_cours", "a_valider", "erreur"].includes(a.statut));

export default function AnalyseAppels() {
  const { profile } = useAuth();
  const acces = !!profile && (profile.is_coach || profile.role === "ceo");
  const { data: appels, isLoading } = useAppels();
  const { data: reglages = REGLAGES_PAR_DEFAUT } = useReglagesAppels();
  const [onglet, setOnglet] = useState<Onglet>("a_traiter");
  const [q, setQ] = useState("");
  const [nature, setNature] = useState(TOUS);
  const [role, setRole] = useState(TOUS);
  const [type, setType] = useState(TOUS);
  const [depot, setDepot] = useState(false);

  const tous = useMemo(() => appels ?? [], [appels]);
  const file = useMemo(() => tous.filter(aTraiter), [tous]);
  const compte: Record<Onglet, number> = {
    a_traiter: file.length,
    envoyes: tous.filter((a) => a.statut === "valide").length,
    tous: tous.length,
  };

  const visibles = useMemo(() => {
    const m = q.trim().toLowerCase();
    const base = onglet === "a_traiter" ? file : onglet === "envoyes" ? tous.filter((a) => a.statut === "valide") : tous;
    const filtres = base.filter(
      (a) =>
        (!m || `${a.eleve?.full_name ?? ""} ${a.eleve?.email ?? ""}`.toLowerCase().includes(m)) &&
        (nature === TOUS || a.nature === nature) &&
        (role === TOUS || roleDuType(a.type_appel) === role) &&
        (type === TOUS || a.type_appel === type),
    );
    if (onglet !== "a_traiter") return filtres;
    // les appels d'élèves d'abord (vrais appels, puis le plus urgent), ensuite les dépôts de coach
    return [...trierFile(filtres.filter((a) => a.origine === "eleve")), ...filtres.filter((a) => a.origine === "coach")];
  }, [file, tous, onglet, q, nature, role, type]);

  // délai moyen de retour sur les 30 derniers jours (appels envoyés par les élèves)
  const delaiMoyen = useMemo(() => {
    const depuis = Date.now() - 30 * 86400000;
    const d = tous
      .filter((a) => a.origine === "eleve" && a.envoye_le && a.soumis_le && new Date(a.envoye_le).getTime() > depuis)
      .map((a) => new Date(a.envoye_le!).getTime() - new Date(a.soumis_le!).getTime());
    return d.length ? d.reduce((s, x) => s + x, 0) / d.length : null;
  }, [tous]);

  const enAttente = tous.filter(attendUnRetour);
  const enRetard = enAttente.filter((a) => (echeance(a.soumis_le, reglages)?.restantMs ?? 0) < 0);
  const enAlerte = enAttente.filter((a) => echeance(a.soumis_le, reglages)?.niveau === "alerte");

  if (profile && !acces) return <Navigate to="/dashboard" replace />;

  return (
    <div className="mx-auto max-w-6xl space-y-6" data-testid="analyse-appels">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold">Appels des élèves</h1>
          <p className="text-sm text-muted-foreground" data-testid="resume-file">
            {enAttente.length} en attente de retour
            {delaiMoyen != null ? ` · délai moyen de retour sur 30 jours : ${dureeHumaine(delaiMoyen)}` : ""}
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          {profile?.role === "ceo" && (
            <Button asChild variant="ghost" className="gap-2 text-muted-foreground" data-testid="lien-reglages">
              <Link to="/coaching/analyse-appels/reglages">
                <Settings2 className="h-4 w-4" /> Réglages
              </Link>
            </Button>
          )}
          <Button variant="outline" className="gap-2" onClick={() => setDepot(true)} data-testid="analyser-appel">
            <Plus className="h-4 w-4" /> Déposer pour un élève
          </Button>
        </div>
      </div>

      {enRetard.length > 0 && (
        <div
          className={cn(
            "flex items-start gap-3 rounded-xl border p-4 text-sm",
            enAlerte.length ? "border-red-500/40 bg-red-500/10" : "border-amber-500/40 bg-amber-500/10",
          )}
          role="alert"
          data-testid="relance-delai"
        >
          <AlertTriangle className={cn("mt-0.5 h-4 w-4 shrink-0", enAlerte.length ? "text-red-600" : "text-amber-600")} />
          <p>
            <span className="font-semibold">
              {enRetard.length} appel{enRetard.length > 1 ? "s attendent" : " attend"} un retour depuis plus de {reglages.delai_relance_h} heures
            </span>
            {enAlerte.length > 0 && `, dont ${enAlerte.length} depuis plus de ${reglages.delai_alerte_h} heures`}. Ils sont en haut de la file.
          </p>
        </div>
      )}

      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex gap-1 rounded-xl border border-border bg-card p-1">
          {(
            [
              { cle: "a_traiter", nom: "À traiter" },
              { cle: "envoyes", nom: "Retour envoyé" },
              { cle: "tous", nom: "Tous" },
            ] as { cle: Onglet; nom: string }[]
          ).map((o) => (
            <button
              key={o.cle}
              type="button"
              onClick={() => setOnglet(o.cle)}
              className={cn(
                "rounded-lg px-3 py-1.5 text-sm font-semibold transition-colors",
                onglet === o.cle ? "bg-primary/15 text-primary" : "text-muted-foreground hover:text-foreground",
              )}
              data-testid={`onglet-${o.cle}`}
            >
              {o.nom}
              <span className={cn("ml-1.5 text-xs", o.cle === "a_traiter" && compte[o.cle] > 0 && "rounded-full bg-primary px-1.5 py-px text-primary-foreground")}>
                {compte[o.cle]}
              </span>
            </button>
          ))}
        </div>
        <div className="flex flex-wrap items-center gap-2" data-testid="filtres">
          <div className="relative w-full sm:w-52">
            <Search className="pointer-events-none absolute left-3 top-2.5 h-4 w-4 text-muted-foreground" />
            <Input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Rechercher un élève" className="h-9 pl-9" />
          </div>
          <Select value={nature} onValueChange={setNature}>
            <SelectTrigger className="h-9 w-[150px]" aria-label="Roleplay ou vrai appel">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value={TOUS}>Roleplay et vrai</SelectItem>
              <SelectItem value="roleplay">Roleplays</SelectItem>
              <SelectItem value="vrai">Vrais appels</SelectItem>
            </SelectContent>
          </Select>
          <Select
            value={role}
            onValueChange={(v) => {
              setRole(v);
              setType(TOUS);
            }}
          >
            <SelectTrigger className="h-9 w-[150px]" aria-label="Setting ou closing">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value={TOUS}>Setting et closing</SelectItem>
              <SelectItem value="setter">Setting</SelectItem>
              <SelectItem value="closer">Closing</SelectItem>
            </SelectContent>
          </Select>
          <Select value={type} onValueChange={setType}>
            <SelectTrigger className="h-9 w-[170px]" aria-label="Type d'appel">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value={TOUS}>Tous les types</SelectItem>
              {TYPES_APPEL.filter((t) => role === TOUS || t.role === role).map((t) => (
                <SelectItem key={t.cle} value={t.cle}>
                  {t.nom}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
      </div>

      {isLoading ? (
        <Loader2 className="mx-auto my-16 h-6 w-6 animate-spin text-muted-foreground" />
      ) : visibles.length === 0 ? (
        <div className="rounded-xl border border-dashed border-border px-6 py-14 text-center text-sm text-muted-foreground">
          {onglet === "a_traiter" ? "Aucun appel à traiter : la file est vide." : onglet === "envoyes" ? "Aucun retour envoyé pour l'instant." : "Aucun appel."}
        </div>
      ) : (
        <div className="overflow-hidden rounded-xl border border-border bg-card">
          <table className="w-full text-sm">
            <thead className="hidden border-b border-border text-left text-[11px] uppercase tracking-wider text-muted-foreground md:table-header-group">
              <tr>
                <th className="px-4 py-3 font-semibold">Élève</th>
                <th className="px-4 py-3 font-semibold">Appel</th>
                <th className="px-4 py-3 font-semibold">Reçu</th>
                <th className="px-4 py-3 font-semibold">Durée</th>
                <th className="px-4 py-3 font-semibold">Statut</th>
                <th className="px-4 py-3 font-semibold">{onglet === "envoyes" ? "Retour" : "Temps restant"}</th>
                <th className="px-4 py-3" />
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {visibles.map((a) => {
                const s = statutFile(a);
                const e = attendUnRetour(a) ? echeance(a.soumis_le, reglages) : null;
                return (
                  <tr key={a.id} className="flex flex-wrap items-center gap-x-4 gap-y-1 px-4 py-3 md:table-row md:px-0 md:py-0" data-testid="ligne-appel">
                    <td className="w-full md:w-auto md:px-4 md:py-3">
                      <p className="font-semibold">
                        <Link to={`/coaching/analyse-appels/eleve/${a.eleve_id}`} className="hover:underline" title="Voir la fiche de l'élève">
                          {a.eleve?.full_name ?? "—"}
                        </Link>
                        {a.essai_de && <span className="ml-2 rounded bg-muted px-1.5 py-0.5 text-[10px] font-semibold uppercase text-muted-foreground">Essai</span>}
                      </p>
                      <p className="text-xs text-muted-foreground">{a.eleve?.email}</p>
                    </td>
                    <td className="md:px-4 md:py-3">
                      <div className="flex flex-wrap gap-1.5">
                        {a.nature && (
                          <span
                            className={cn(
                              "rounded-full px-2.5 py-0.5 text-xs font-semibold",
                              a.nature === "vrai" ? "bg-violet-500/15 text-violet-700 dark:text-violet-300" : "bg-muted text-muted-foreground",
                            )}
                          >
                            {nomNature(a.nature)}
                          </span>
                        )}
                        <span className="rounded-full bg-primary/10 px-2.5 py-0.5 text-xs font-semibold text-primary">{nomType(a.type_appel)}</span>
                      </div>
                    </td>
                    <td className="text-muted-foreground md:px-4 md:py-3">
                      {quand(a.soumis_le ?? a.cree_le)}
                      {a.origine === "coach" && a.coach?.full_name && <span className="block text-[11px]">déposé par {a.coach.full_name.split(" ")[0]}</span>}
                    </td>
                    <td className="md:px-4 md:py-3">
                      {duree(a.duree_s)}
                      {a.alerte_duree && (
                        <span className="ml-2 inline-flex items-center gap-1 rounded-full bg-amber-500/15 px-2 py-0.5 text-[11px] font-semibold text-amber-700 dark:text-amber-300">
                          <AlertTriangle className="h-3 w-3" /> {a.alerte_duree.includes("court") ? "trop court" : "trop long"}
                        </span>
                      )}
                    </td>
                    <td className="md:px-4 md:py-3">
                      <span className={cn("rounded-full px-2.5 py-0.5 text-xs font-semibold", TONS[s.ton])}>{s.texte}</span>
                      {(a.statut === "a_valider" || a.statut === "valide") && (a.note_finale ?? a.note_ia) != null && (
                        <span className="ml-2 text-xs tabular-nums text-muted-foreground" title="Note pour le coach seulement">
                          {Math.round((a.statut === "valide" ? a.note_finale : a.note_ia) ?? 0)}/100
                        </span>
                      )}
                    </td>
                    <td className="md:px-4 md:py-3">
                      {e ? (
                        <span
                          className={cn(
                            "inline-flex items-center gap-1 text-xs font-semibold",
                            e.niveau === "ok" && "text-muted-foreground",
                            e.niveau === "bientot" && "text-amber-700 dark:text-amber-300",
                            (e.niveau === "retard" || e.niveau === "alerte") && "text-red-700 dark:text-red-300",
                          )}
                          data-testid="temps-restant"
                        >
                          {e.niveau !== "ok" && e.niveau !== "bientot" && <AlertTriangle className="h-3.5 w-3.5" />}
                          {e.texte}
                        </span>
                      ) : a.envoye_le ? (
                        <span className="text-xs text-muted-foreground">
                          envoyé {quand(a.envoye_le)}
                          {a.origine === "eleve" && <span className="block">{a.lu_le ? "lu par l'élève" : "pas encore lu"}</span>}
                        </span>
                      ) : (
                        <span className="text-muted-foreground">—</span>
                      )}
                    </td>
                    <td className="ml-auto md:px-4 md:py-3 md:text-right">
                      <Button asChild size="sm" variant={aTraiter(a) ? "default" : "outline"}>
                        <Link to={`/coaching/analyse-appels/${a.id}`}>Ouvrir</Link>
                      </Button>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}

      <DeposerAppel open={depot} onOpenChange={setDepot} />
    </div>
  );
}
