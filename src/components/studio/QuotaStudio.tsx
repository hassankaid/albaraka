// Studio : vidéos du jour (1 gratuite, 5 avec la recharge à 10 € le mois, Sidali 30/12/2026).
// Depuis le 29/10/2026, la version gratuite a un motion design léger ; la recharge donne le
// motion design complet. Les durées sont les mêmes pour tous (5 min, 3 en voix off) tant que
// `duree_max_gratuit` est vide (Sidali, 29/10 au soir).
// Une « vidéo » = une nouvelle vidéo importée ; refaire le rendu d'une vidéo ne compte pas.
import { Link } from "react-router-dom";
import { differenceInCalendarDays, format } from "date-fns";
import { fr } from "date-fns/locale";
import { Crown, Film, Lock } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { useStudioAcces, type QuotaStudio as Quota } from "@/hooks/useStudioAcces";
import { minutes } from "@/lib/studio/reglages";

export const quotaEpuise = (q?: Quota) => !!q && q.restantes !== null && q.restantes <= 0;


/** Dernier jour de la version complète, s'il arrive dans les 3 jours : « 4 février ». */
export function finProche(q: Quota, maintenant = new Date()): string | null {
  if (!q.fin_acces) return null;
  const fin = new Date(q.fin_acces);
  return differenceInCalendarDays(fin, maintenant) <= 3 ? format(fin, "do MMMM", { locale: fr }) : null;
}

/** Bandeau compact : « Aujourd'hui : 0 / 1 vidéo » + lien vers la recharge. */
export function BandeauQuota() {
  const { data: q } = useStudioAcces();
  if (!q || q.limite === null) return null;
  const fin = finProche(q);
  return (
    <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border bg-muted/30 px-4 py-3 text-sm" data-testid="bandeau-quota">
      <span className="flex items-center gap-2">
        <Film className="h-4 w-4 text-primary" />
        Aujourd'hui : <b>{q.utilisees} / {q.limite}</b> {q.limite > 1 ? "nouvelles vidéos" : "nouvelle vidéo"}
        {q.abonne && <span className="ml-1 inline-flex items-center gap-1 text-xs text-amber-600"><Crown className="h-3.5 w-3.5" /> Version complète</span>}
        {q.formule === "gratuit" && (
          <span className="text-xs text-muted-foreground" data-testid="formule-gratuite">
            · version gratuite : {q.duree_max_s ? `${minutes(q.duree_max_s)} max, ` : ""}motion design léger
          </span>
        )}
      </span>
      {!q.abonne ? (
        <Button asChild size="sm" variant="outline" className="gap-2">
          <Link to="/studio/abonnement">
            <Crown className="h-4 w-4" /> 5 vidéos par jour et motion design complet : 10 € le mois
          </Link>
        </Button>
      ) : fin ? (
        <Button asChild size="sm" variant="outline" className="gap-2" data-testid="fin-proche">
          <Link to="/studio/abonnement">
            <Crown className="h-4 w-4" /> Se termine le {fin} : recharger
          </Link>
        </Button>
      ) : (
        <Link to="/studio/abonnement" className="text-xs text-muted-foreground underline-offset-2 hover:underline">
          Mon Studio
        </Link>
      )}
    </div>
  );
}

/** Affiché à la place de l'import quand les vidéos du jour sont utilisées. */
export function QuotaAtteint() {
  const { data: q } = useStudioAcces();
  if (!q) return null;
  return (
    <Card className="border-amber-500/40" data-testid="quota-atteint">
      <CardContent className="flex flex-col items-center gap-3 p-8 text-center">
        <Lock className="h-8 w-8 text-amber-500" />
        {q.abonne ? (
          <>
            <h2 className="text-lg font-semibold">Tes {q.limite} vidéos du jour sont faites</h2>
            <p className="max-w-md text-sm text-muted-foreground">Reviens demain pour en importer de nouvelles. Tu peux toujours retoucher et refaire le rendu de tes vidéos.</p>
          </>
        ) : (
          <>
            <h2 className="text-lg font-semibold">Ta vidéo gratuite du jour est faite</h2>
            <p className="max-w-md text-sm text-muted-foreground">
              Reviens demain pour la suivante, ou recharge ton Studio : <b>5 nouvelles vidéos par jour, jusqu'à 5 minutes, avec le motion design complet, pour 10 € le mois</b>, sans prélèvement automatique. Tu peux toujours retoucher tes vidéos.
            </p>
            <Button asChild className="gap-2">
              <Link to="/studio/abonnement">
                <Crown className="h-4 w-4" /> Passer à 5 vidéos par jour
              </Link>
            </Button>
          </>
        )}
      </CardContent>
    </Card>
  );
}
