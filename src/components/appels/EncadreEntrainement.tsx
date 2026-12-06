// Ce que l'élève doit comprendre avant d'envoyer un appel (retour de Sidali du 06/12/2026) :
// l'entraînement se fait sur Discord ; la plateforme sert à soumettre au coach un appel fait
// dans de parfaites conditions, analysé et suivi dans le temps, avec un nombre limité par semaine.
import { MessagesSquare } from "lucide-react";

export function EncadreEntrainement({ quota }: { quota: number | null }) {
  return (
    <section className="flex items-start gap-3 rounded-xl border border-indigo-500/40 bg-indigo-500/5 p-4 text-sm" data-testid="encadre-entrainement">
      <MessagesSquare className="mt-0.5 h-5 w-5 shrink-0 text-indigo-600 dark:text-indigo-400" />
      <div className="space-y-1">
        <p className="font-semibold">Pour t'entraîner, c'est sur Discord.</p>
        <p className="text-foreground/85">
          Ici, tu soumets un appel à ton coach{quota ? ` : ${quota} par semaine maximum` : ""}. Fais-le dans de parfaites conditions : ton coach l'analyse en détail et
          suit ton évolution d'un appel à l'autre.
        </p>
      </div>
    </section>
  );
}
