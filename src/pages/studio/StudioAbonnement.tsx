// Studio : recharge de 10 € TTC pour un mois à 5 nouvelles vidéos par jour. L'élève recharge
// lui-même, rien n'est prélevé automatiquement (Sidali, 30/12/2026). Les anciens abonnements
// encore en cours restent affichés et résiliables ici.
// Paiement sur la page Stripe ; au retour (?session_id=…) le mois est ouvert.
import { useEffect, useRef } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { format } from "date-fns";
import { fr } from "date-fns/locale";
import { ArrowLeft, Check, CreditCard, Crown, Loader2 } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { useToast } from "@/hooks/use-toast";
import { useAbonnementStudio, useActionsAbonnementStudio } from "@/hooks/useStudioAcces";

const message = (e: unknown) => (e instanceof Error ? e.message : String(e));
const AVANTAGES = [
  "5 nouvelles vidéos par jour au lieu d'une",
  "Le format hybride : ton visage, et des vidéos de la banque aux bons moments",
  "Le motion design complet : mot géant derrière toi, styles, bruitages",
  "Face caméra et voix off, avec toute la bibliothèque de scripts",
  "Retouches et nouveaux rendus toujours illimités",
];

export default function StudioAbonnement() {
  const { toast } = useToast();
  const [params, setParams] = useSearchParams();
  const { data, isLoading, refetch } = useAbonnementStudio();
  const { recharger, confirmer, resilier } = useActionsAbonnementStudio();
  const sessionTraitee = useRef(false);

  // Retour de la page de paiement Stripe.
  useEffect(() => {
    const session = params.get("session_id");
    if (!session || sessionTraitee.current) return;
    sessionTraitee.current = true;
    confirmer
      .mutateAsync(session)
      .then(() => {
        toast({ title: "Ton Studio est rechargé", description: "Tu as 5 nouvelles vidéos par jour pendant un mois." });
        refetch();
      })
      .catch((e) => toast({ title: "Recharge non confirmée", description: message(e), variant: "destructive" }))
      .finally(() => setParams({}, { replace: true }));
  }, [params, confirmer, refetch, setParams, toast]);

  const agir = async (action: typeof recharger | typeof resilier, succes?: string) => {
    try {
      await action.mutateAsync();
      if (succes) toast({ title: succes });
      refetch();
    } catch (e) {
      toast({ title: "Action impossible", description: message(e), variant: "destructive" });
    }
  };

  const jour = (d: string) => format(new Date(d), "do MMMM yyyy", { locale: fr });
  const q = data?.quota;
  const actif = !!q?.abonne;
  const auto = actif && !!q?.renouvellement_auto;
  const boutonRecharge = (libelle: string) => (
    <Button size="lg" className="w-full gap-2" onClick={() => agir(recharger)} disabled={recharger.isPending} data-testid="bouton-recharger">
      {recharger.isPending ? <Loader2 className="h-4 w-4 animate-spin" /> : <CreditCard className="h-4 w-4" />}
      {libelle}
    </Button>
  );

  return (
    <div className="mx-auto max-w-2xl space-y-6 p-4 md:p-6">
      <Link to="/studio" className="inline-flex items-center gap-1.5 text-sm text-muted-foreground hover:text-foreground">
        <ArrowLeft className="h-4 w-4" /> Studio
      </Link>
      <div className="flex items-center gap-3">
        <h1 className="font-heading text-3xl text-foreground">Mon Studio</h1>
        {data?.mode === "test" && <Badge variant="outline" className="border-amber-500/50 text-amber-600">mode test</Badge>}
      </div>

      {isLoading || confirmer.isPending ? (
        <Skeleton className="h-64 rounded-xl" />
      ) : (
        <Card className={actif ? "border-emerald-500/40" : "border-amber-500/40"} data-testid="carte-abonnement">
          <CardContent className="space-y-5 p-6">
            <div className="flex items-start justify-between gap-4">
              <div>
                <div className="flex items-center gap-2 text-lg font-semibold">
                  <Crown className="h-5 w-5 text-amber-500" /> Studio AL BARAKA
                </div>
                <p className="text-sm text-muted-foreground">5 nouvelles vidéos par jour</p>
              </div>
              <div className="text-right">
                <div className="text-3xl font-bold">10 €</div>
                <div className="text-xs text-muted-foreground">le mois, TTC</div>
              </div>
            </div>
            <ul className="space-y-1.5">
              {[...AVANTAGES, ...(auto ? [] : ["Un seul paiement de 10 € : rien n'est prélevé automatiquement ensuite"])].map((a) => (
                <li key={a} className="flex items-center gap-2 text-sm">
                  <Check className="h-4 w-4 shrink-0 text-emerald-500" /> {a}
                </li>
              ))}
            </ul>

            {auto ? (
              <div className="space-y-3 rounded-lg bg-muted/40 p-4 text-sm" data-testid="abonnement-auto">
                <p>
                  <b className="text-emerald-600">Ton Studio est actif.</b> Ton ancien abonnement se renouvelle encore tout seul
                  {data?.abonnement?.fin_periode ? `, le ${jour(data.abonnement.fin_periode)}` : ""}. Si tu préfères recharger toi-même, arrête-le : tu gardes ton mois déjà payé.
                </p>
                <Button variant="outline" onClick={() => agir(resilier, "Prélèvement automatique arrêté")} disabled={resilier.isPending} className="gap-2">
                  {resilier.isPending && <Loader2 className="h-4 w-4 animate-spin" />} Arrêter le prélèvement automatique
                </Button>
              </div>
            ) : actif ? (
              <div className="space-y-3 rounded-lg bg-muted/40 p-4 text-sm" data-testid="recharge-active">
                <p>
                  <b className="text-emerald-600">Ton Studio est actif{q?.fin_acces ? ` jusqu'au ${jour(q.fin_acces)}` : ""}.</b>{" "}
                  Rien ne sera prélevé automatiquement. Tu peux recharger dès maintenant : le nouveau mois s'ajoute à la suite, tu ne perds aucun jour.
                </p>
                {boutonRecharge("Ajouter un mois pour 10 €")}
              </div>
            ) : (
              <div className="space-y-3">
                {q?.a_regler && (
                  <p className="rounded-lg border border-amber-500/40 bg-amber-500/10 p-4 text-sm" data-testid="ancien-refuse">
                    Ton dernier prélèvement a été refusé. Recharge quand tu veux : ton ancien abonnement est alors arrêté, et ce prélèvement ne sera plus retenté.
                  </p>
                )}
                {boutonRecharge("Recharger un mois pour 10 €")}
              </div>
            )}
            <p className="text-center text-xs text-muted-foreground">
              Paiement sécurisé par Stripe.{!actif && " Sans recharge : 1 nouvelle vidéo par jour, gratuitement, avec un motion design léger."}
            </p>
          </CardContent>
        </Card>
      )}
    </div>
  );
}
