// La page que le partenaire ouvre avec le lien de la salle : il joue le prospect pendant que
// l'élève s'entraîne. C'est l'élève qui enregistre et envoie l'appel à son coach.
import { Link, useNavigate, useParams } from "react-router-dom";
import { ArrowLeft, ExternalLink } from "lucide-react";
import { Button } from "@/components/ui/button";
import { useAuth } from "@/hooks/useAuth";
import { SalleVisio } from "@/components/appels/SalleVisio";
import { prenom } from "@/lib/appels/retour";

export default function SalleRoleplay() {
  const { code } = useParams();
  const navigate = useNavigate();
  const { profile } = useAuth();
  if (!code || !/^[a-z0-9]{6,20}$/.test(code)) return <p className="py-16 text-center text-sm text-muted-foreground">Ce lien de roleplay n'est pas valable.</p>;
  return (
    <div className="mx-auto max-w-3xl space-y-5" data-testid="salle-roleplay">
      <Button asChild variant="ghost" size="sm" className="gap-1.5 text-muted-foreground">
        <Link to="/training/role-play">
          <ArrowLeft className="h-4 w-4" /> Rôle-Play
        </Link>
      </Button>
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold">Roleplay en visio</h1>
          <p className="text-sm text-muted-foreground">Tu joues le prospect. Garde les scripts de prospects ouverts à côté.</p>
        </div>
        <Button asChild variant="outline" size="sm" className="gap-1.5">
          <a href="/training/role-play" target="_blank" rel="noreferrer">
            Scripts de prospects <ExternalLink className="h-3.5 w-3.5" />
          </a>
        </Button>
      </div>
      <SalleVisio code={code} role="invite" nom={prenom(profile?.full_name) || "Partenaire"} onQuitte={() => navigate("/training/role-play")} />
    </div>
  );
}
