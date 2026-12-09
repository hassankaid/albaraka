import { useState, useMemo } from "react";
import BandeauConnexions from "./BandeauConnexions";
import { trier, type CritereTri } from "./tri-eleves";
import { Navigate, useNavigate } from "react-router-dom";
import { useAuth } from "@/hooks/useAuth";
import { useQuery } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import { usd } from "@/lib/ia/consommation";
import { useStudentsList, type StudentSummary } from "@/hooks/useStudentTracking";
import { Card, CardContent } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import { Progress } from "@/components/ui/progress";
import { Button } from "@/components/ui/button";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Loader2, Search, Users, Trophy, ChevronRight } from "lucide-react";
import { format, formatDistanceToNow } from "date-fns";
import { fr } from "date-fns/locale";
import { cn } from "@/lib/utils";

type ActivityFilter = "all" | "active" | "moderate" | "inactive" | "completed";

function getActivityStatus(student: StudentSummary): {
  label: string;
  emoji: string;
  color: string;
  filter: ActivityFilter;
} {
  // Completed: 100% formations + tous quiz validés
  if (
    student.global_progress_pct >= 100 &&
    student.quiz_attempted_count > 0 &&
    student.quiz_validated_count === student.quiz_attempted_count
  ) {
    return { label: "Terminé", emoji: "🏆", color: "text-amber-500", filter: "completed" };
  }

  if (!student.last_activity_at) {
    return { label: "Jamais", emoji: "⚪", color: "text-muted-foreground", filter: "inactive" };
  }

  const daysSince = Math.floor(
    (Date.now() - new Date(student.last_activity_at).getTime()) / (1000 * 60 * 60 * 24)
  );

  if (daysSince <= 7) return { label: "Actif", emoji: "🟢", color: "text-emerald-500", filter: "active" };
  if (daysSince <= 30) return { label: "Modéré", emoji: "🟡", color: "text-amber-500", filter: "moderate" };
  return { label: "Inactif", emoji: "🔴", color: "text-red-500", filter: "inactive" };
}

export default function AdminStudentTracking() {
  const { profile } = useAuth();
  const navigate = useNavigate();
  const { data: students, isLoading } = useStudentsList();
  // Vidéos Studio et coût IA depuis le début, par personne (RPC réservée au CEO)
  const { data: ia } = useQuery({
    queryKey: ["ia-par-eleve"],
    enabled: profile?.role === "ceo",
    staleTime: 60_000,
    queryFn: async () => {
      // ia_par_eleve est absente des types générés (migration 20261019221000)
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const { data, error } = await (supabase as any).rpc("ia_par_eleve");
      if (error) throw error;
      return new Map((data as { user_id: string; videos: number; cout: number }[]).map((l) => [l.user_id, l]));
    },
  });

  const [search, setSearch] = useState("");
  const [formationFilter, setFormationFilter] = useState<string>("all");
  const [activityFilter, setActivityFilter] = useState<ActivityFilter>("all");
  // Accès retiré (pass retiré, impayé…) : l'élève reste listé, avec une étiquette.
  const [accesFilter, setAccesFilter] = useState<"tous" | "actif" | "retire">("tous");
  // Tri par defaut : la derniere CONNEXION, du plus recent au plus lointain.
  // C'est la question qu'on se pose en ouvrant cette page — qui est encore la.
  const [tri, setTri] = useState<CritereTri>("connexion");

  if (profile?.role !== "ceo") {
    return <Navigate to="/training" replace />;
  }

  // Build formation filter options
  const allFormations = useMemo(() => {
    const map = new Map<string, string>();
    (students || []).forEach((s) =>
      s.formations.forEach((f) => map.set(f.id, f.titre))
    );
    return Array.from(map.entries()).map(([id, titre]) => ({ id, titre }));
  }, [students]);

  // KPI du haut de page. Le CEO n'est pas un élève : ses inscriptions servent à
  // tester, il est donc retiré des compteurs (même règle que le catalogue
  // Training). Les compteurs portent sur tous les élèves, filtres ignorés.
  // Les élèves dont l'accès est retiré n'y sont pas : ils ne suivent plus rien.
  const kpis = useMemo(() => {
    const eleves = (students || []).filter((s) => s.role !== "ceo" && !s.acces_retire_le);
    const parEtat = { active: 0, moderate: 0, inactive: 0, completed: 0 } as Record<Exclude<ActivityFilter, "all">, number>;
    eleves.forEach((s) => {
      const f = getActivityStatus(s).filter;
      if (f !== "all") parEtat[f] += 1;
    });
    const retires = (students || []).filter((s) => s.role !== "ceo" && s.acces_retire_le).length;
    return { total: eleves.length, retires, ...parEtat };
  }, [students]);

  // Filtered students
  const filteredStudents = useMemo(() => {
    if (!students) return [];
    const term = search.trim().toLowerCase();
    return students.filter((s) => {
      // Search
      if (term) {
        const haystack = `${s.full_name || ""} ${s.email || ""}`.toLowerCase();
        if (!haystack.includes(term)) return false;
      }
      // Formation filter
      if (formationFilter !== "all") {
        if (!s.formations.some((f) => f.id === formationFilter)) return false;
      }
      // Activity filter
      if (activityFilter !== "all") {
        if (getActivityStatus(s).filter !== activityFilter) return false;
      }
      if (accesFilter === "actif" && s.acces_retire_le) return false;
      if (accesFilter === "retire" && !s.acces_retire_le) return false;
      return true;
    });
  }, [students, search, formationFilter, activityFilter, accesFilter]);

  // Le tri s'applique APRES les filtres. La logique vit dans tri-eleves.ts
  // pour etre testable — le piege est le traitement des valeurs absentes.
  const studentsTries = useMemo(
    () => trier(filteredStudents.map((s) => ({ ...s, cout_ia: Number(ia?.get(s.user_id)?.cout ?? 0) })), tri),
    [filteredStudents, tri, ia],
  );

  return (
    <div className="space-y-6">
      <div className="flex items-start justify-between flex-wrap gap-4">
        <div>
          <h1 className="text-2xl font-bold font-heading flex items-center gap-2">
            <Users className="h-6 w-6 text-primary" />
            Suivi Élèves
          </h1>
          <p className="text-muted-foreground">
            Vue d'ensemble des élèves enrôlés, leur progression et leurs quiz
          </p>
        </div>
      </div>

      {/* KPI */}
      <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
        <Card className="col-span-2 md:col-span-1">
          <CardContent className="p-4">
            <p className="text-xs font-medium text-muted-foreground uppercase tracking-wider">
              Élèves inscrits
            </p>
            <p className="mt-1 text-3xl font-bold font-heading text-foreground">
              {isLoading ? <Loader2 className="h-6 w-6 animate-spin text-muted-foreground" /> : kpis.total}
            </p>
            <p className="text-xs text-muted-foreground">
              Avec au moins une formation ouverte
              {kpis.retires > 0 && (
                <>
                  {" · "}
                  <button
                    type="button"
                    onClick={() => setAccesFilter(accesFilter === "retire" ? "tous" : "retire")}
                    className="underline underline-offset-2 hover:text-foreground"
                  >
                    {kpis.retires} accès retiré{kpis.retires > 1 ? "s" : ""}
                  </button>
                </>
              )}
            </p>
          </CardContent>
        </Card>
        {([
          { cle: "active", label: "🟢 Actifs", aide: "Activité il y a moins de 7 jours" },
          { cle: "moderate", label: "🟡 Modérés", aide: "Activité entre 7 et 30 jours" },
          { cle: "inactive", label: "🔴 Inactifs", aide: "Plus de 30 jours ou jamais" },
        ] as const).map((k) => (
          <button
            key={k.cle}
            type="button"
            onClick={() => setActivityFilter(activityFilter === k.cle ? "all" : k.cle)}
            className="text-left"
          >
            <Card className={cn("h-full transition-colors hover:border-primary/40", activityFilter === k.cle && "border-primary")}>
              <CardContent className="p-4">
                <p className="text-xs font-medium text-muted-foreground uppercase tracking-wider">{k.label}</p>
                <p className="mt-1 text-2xl font-bold font-heading text-foreground">
                  {isLoading ? "…" : kpis[k.cle]}
                </p>
                <p className="text-xs text-muted-foreground">{k.aide}</p>
              </CardContent>
            </Card>
          </button>
        ))}
      </div>

      {/* Vue d'ensemble des connexions — distincte de l'activité pédagogique. */}
      <BandeauConnexions />

      {/* Filters */}
      <div className="flex flex-wrap items-center gap-3">
        <div className="relative flex-1 min-w-[250px]">
          <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" />
          <Input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Rechercher par nom ou email..."
            className="pl-9"
          />
        </div>
        <Select value={formationFilter} onValueChange={setFormationFilter}>
          <SelectTrigger className="w-[200px]">
            <SelectValue placeholder="Toutes formations" />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="all">Toutes formations</SelectItem>
            {allFormations.map((f) => (
              <SelectItem key={f.id} value={f.id}>
                {f.titre}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        <Select value={tri} onValueChange={(v) => setTri(v as any)}>
          <SelectTrigger className="w-[210px]"><SelectValue /></SelectTrigger>
          <SelectContent>
            <SelectItem value="connexion">Présence la plus récente</SelectItem>
            <SelectItem value="activite">Activité la plus récente</SelectItem>
            <SelectItem value="nom">Nom (A → Z)</SelectItem>
            <SelectItem value="cout_ia">Coût IA (le plus élevé)</SelectItem>
          </SelectContent>
        </Select>

        <Select value={activityFilter} onValueChange={(v) => setActivityFilter(v as ActivityFilter)}>
          <SelectTrigger className="w-[180px]">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="all">Tous les états</SelectItem>
            <SelectItem value="active">🟢 Actif (&lt; 7j)</SelectItem>
            <SelectItem value="moderate">🟡 Modéré (7-30j)</SelectItem>
            <SelectItem value="inactive">🔴 Inactif (&gt; 30j)</SelectItem>
            <SelectItem value="completed">🏆 Terminé</SelectItem>
          </SelectContent>
        </Select>

        <Select value={accesFilter} onValueChange={(v) => setAccesFilter(v as "tous" | "actif" | "retire")}>
          <SelectTrigger className="w-[170px]" data-testid="filtre-acces">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="tous">Tous les accès</SelectItem>
            <SelectItem value="actif">Accès ouvert</SelectItem>
            <SelectItem value="retire">Accès retiré</SelectItem>
          </SelectContent>
        </Select>
      </div>

      {/* Loading */}
      {isLoading && (
        <div className="flex justify-center py-24">
          <Loader2 className="h-8 w-8 animate-spin text-muted-foreground" />
        </div>
      )}

      {/* Empty */}
      {!isLoading && filteredStudents.length === 0 && (
        <Card>
          <CardContent className="py-24 text-center">
            <Users className="h-12 w-12 mx-auto text-muted-foreground/30 mb-4" />
            <p className="text-muted-foreground">
              {students && students.length > 0
                ? "Aucun élève ne correspond aux filtres."
                : "Aucun élève enrôlé pour le moment."}
            </p>
          </CardContent>
        </Card>
      )}

      {/* List */}
      {!isLoading && filteredStudents.length > 0 && (
        <Card>
          <CardContent className="p-0">
            {/* Header */}
            <div className="hidden md:grid md:grid-cols-12 gap-3 px-4 py-3 border-b border-border text-xs font-semibold text-muted-foreground uppercase tracking-wider">
              <div className="col-span-3">Élève</div>
              <div className="col-span-1 text-center">Formations</div>
              <div className="col-span-2">Progression</div>
              <div className="col-span-1 text-center">Quiz</div>
              <div className="col-span-1 text-center">Vidéos</div>
              <div className="col-span-1 text-right" title="Coût de l'IA depuis le début (Studio et autres fonctionnalités)">Coût IA</div>
              <div className="col-span-3">Dernière présence</div>
            </div>

            {/* Rows */}
            {studentsTries.map((s) => {
              const status = getActivityStatus(s);
              return (
                <div
                  key={s.user_id}
                  onClick={() => navigate(`/admin/training/students/${s.user_id}`)}
                  className="grid grid-cols-1 md:grid-cols-12 gap-3 px-4 py-4 border-b border-border last:border-0 hover:bg-muted/50 cursor-pointer transition-colors group"
                >
                  {/* Élève */}
                  <div className="col-span-3 flex items-center gap-3">
                    <span className="text-xl">{status.emoji}</span>
                    <div className="min-w-0">
                      <p className="font-medium text-foreground truncate">
                        {s.full_name || s.email}
                      </p>
                      <p className="text-xs text-muted-foreground truncate">{s.email}</p>
                      {s.acces_retire_le && (
                        <Badge variant="outline" className="mt-1 border-destructive/40 text-destructive text-[10px]" data-testid="badge-acces-retire">
                          Accès retiré le {format(new Date(s.acces_retire_le), "dd/MM/yyyy")}
                        </Badge>
                      )}
                    </div>
                  </div>

                  {/* Formations count */}
                  <div className="col-span-1 flex items-center justify-start md:justify-center">
                    <Badge variant="outline" className="text-xs">
                      {s.enrollments_count}
                    </Badge>
                  </div>

                  {/* Progression */}
                  <div className="col-span-2 flex items-center gap-2">
                    <div className="flex-1 min-w-0">
                      <Progress
                        value={s.global_progress_pct}
                        className={cn(
                          "h-2",
                          s.global_progress_pct >= 100 && "[&>div]:bg-emerald-500"
                        )}
                      />
                      <p className="text-xs text-muted-foreground mt-1">
                        {s.total_chapters_done}/{s.total_chapters} chapitres • {s.global_progress_pct}%
                      </p>
                    </div>
                  </div>

                  {/* Quiz */}
                  <div className="col-span-1 flex items-center justify-start md:justify-center">
                    {s.quiz_attempted_count > 0 ? (
                      <Badge
                        variant={
                          s.quiz_validated_count === s.quiz_attempted_count
                            ? "default"
                            : "secondary"
                        }
                        className={cn(
                          "text-xs",
                          s.quiz_validated_count === s.quiz_attempted_count &&
                            "bg-emerald-600 hover:bg-emerald-600"
                        )}
                      >
                        {s.quiz_validated_count}/{s.quiz_attempted_count}
                      </Badge>
                    ) : (
                      <span className="text-xs text-muted-foreground">—</span>
                    )}
                  </div>

                  {/* Studio et IA (admin) : sur mobile, en une ligne */}
                  <div className="col-span-1 flex items-center justify-start md:justify-center text-xs tabular-nums">
                    <span className="md:hidden text-muted-foreground mr-1">Vidéos Studio :</span>
                    {ia?.get(s.user_id)?.videos ? ia.get(s.user_id)!.videos : <span className="text-muted-foreground">—</span>}
                  </div>
                  <div className="col-span-1 flex items-center justify-start md:justify-end text-xs tabular-nums">
                    <span className="md:hidden text-muted-foreground mr-1">Coût IA :</span>
                    {s.cout_ia ? usd(s.cout_ia) : <span className="text-muted-foreground">—</span>}
                  </div>

                  {/* Connexion, puis activité — deux choses différentes, et
                      c'est la connexion qu'on regarde en premier. */}
                  <div className="col-span-3 flex items-center justify-between gap-2">
                    <div className="min-w-0">
                      <div className="truncate text-xs text-foreground">
                        {s.derniere_presence
                          ? formatDistanceToNow(new Date(s.derniere_presence), {
                              addSuffix: true,
                              locale: fr,
                            })
                          : <span className="text-destructive">jamais connecté</span>}
                      </div>
                      <div className="truncate text-[11px] text-muted-foreground">
                        {s.last_activity_at
                          ? `activité ${formatDistanceToNow(new Date(s.last_activity_at), { addSuffix: true, locale: fr })}`
                          : "aucune activité"}
                      </div>
                    </div>
                    <ChevronRight className="h-4 w-4 text-muted-foreground group-hover:text-primary opacity-0 group-hover:opacity-100 transition-opacity" />
                  </div>
                </div>
              );
            })}
          </CardContent>
        </Card>
      )}
    </div>
  );
}
