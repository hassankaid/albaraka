// L'entrée « Mes appels » en haut de la page Rôle-Play : envoyer un appel à son coach,
// et voir d'un coup d'œil où en sont ceux déjà envoyés. Cahier de Sidali du 07/11/2026.
import { Link } from "react-router-dom";
import { ArrowRight, Mic } from "lucide-react";
import { Button } from "@/components/ui/button";
import { useMesAppels } from "@/hooks/useMesAppels";
import { compteurRoleplays } from "@/lib/appels/eleve";

export function EntreeMesAppels() {
  const { data } = useMesAppels();
  if (!data?.acces) return null;
  const { faits } = compteurRoleplays(data.appels);
  const nouveaux = data.appels.filter((a) => a.etat === "retour_recu" && !a.lu_le).length;
  const chezLeCoach = data.appels.filter((a) => a.etat === "chez_le_coach").length;
  return (
    <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-primary/40 bg-gradient-to-r from-primary/10 to-transparent p-4" data-testid="entree-mes-appels">
      <div className="flex items-start gap-3">
        <span className="mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-primary/15 text-primary">
          <Mic className="h-4 w-4" />
        </span>
        <div>
          <div className="font-semibold">
            Envoie tes appels à ton coach
            {nouveaux > 0 && (
              <span className="ml-2 rounded-full bg-emerald-500 px-2 py-0.5 text-xs font-semibold text-white">
                {nouveaux} nouveau{nouveaux > 1 ? "x" : ""} retour{nouveaux > 1 ? "s" : ""}
              </span>
            )}
          </div>
          <p className="text-sm text-muted-foreground">
            Roleplay ou vrai appel : il l'écoute et te répond en moins de {data.reglages.delai_relance_h} heures. {faits} roleplay{faits > 1 ? "s" : ""} sur{" "}
            {data.reglages.objectif_roleplays}
            {chezLeCoach > 0 ? ` · ${chezLeCoach} chez ton coach` : ""}.
          </p>
        </div>
      </div>
      <div className="flex flex-wrap gap-2">
        <Button asChild variant="outline">
          <Link to="/training/role-play/appels">
            Mes appels <ArrowRight className="ml-1.5 h-4 w-4" />
          </Link>
        </Button>
        <Button asChild>
          <Link to="/training/role-play/nouvel-appel">Envoyer un appel</Link>
        </Button>
      </div>
    </div>
  );
}
