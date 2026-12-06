// Bibliothèque des meilleurs appels, côté coach (cahier de Sidali du 07/11/2026, sections 3 et 4) :
// le coach propose un appel comme exemplaire ; il n'est partagé qu'après l'accord de l'élève.
import { useState } from "react";
import { toast } from "sonner";
import { Loader2, Star } from "lucide-react";
import { Button } from "@/components/ui/button";
import { proposerBibliotheque, retirerBibliotheque, type AppelDetail } from "@/hooks/useAppels";

export function BibliothequeCoach({ a, prenomEleve, vraisAppelsAcceptes, onChange }: { a: AppelDetail; prenomEleve: string; vraisAppelsAcceptes: boolean; onChange: () => void }) {
  const [action, setAction] = useState(false);
  if (!a.envoye_le) return null;
  const eleve = prenomEleve || "l'élève";
  // un vrai appel entre dans la bibliothèque seulement si les vrais appels y sont autorisés
  // et si l'élève a confirmé l'accord de son prospect pour l'enregistrement
  const interdit = a.nature === "vrai" && (!vraisAppelsAcceptes || !a.prospect_informe);

  async function agir(f: () => Promise<void>, succes: string) {
    setAction(true);
    try {
      await f();
      toast.success(succes);
      onChange();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "L'action a échoué.");
    } finally {
      setAction(false);
    }
  }

  return (
    <section className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-border bg-card p-4" data-testid="bibliotheque-coach">
      <div className="flex min-w-0 items-start gap-3">
        <Star className="mt-0.5 h-5 w-5 shrink-0 text-amber-500" />
        <div className="text-sm">
          <p className="font-semibold">Bibliothèque des meilleurs appels</p>
          <p className="text-muted-foreground">
            {a.biblio_statut === "accepte"
              ? `${eleve} a donné son accord : cet appel est visible par tous les élèves, avec sa transcription et ton retour.`
              : a.biblio_statut === "propose"
                ? `Proposé : on attend l'accord de ${eleve}. Sans son accord, rien n'est partagé.`
                : a.biblio_statut === "refuse"
                  ? `${eleve} n'a pas souhaité partager cet appel.`
                  : interdit
                    ? vraisAppelsAcceptes
                      ? "Ce vrai appel ne peut pas être proposé : l'élève n'a pas confirmé l'accord de son prospect pour l'enregistrement."
                      : "Seuls les roleplays peuvent être proposés : un vrai appel contient la voix et la situation d'un prospect."
                    : `Cet appel est un bon exemple ? Propose-le : ${eleve} recevra une demande d'accord.`}
          </p>
        </div>
      </div>
      {a.biblio_statut === "accepte" || a.biblio_statut === "propose" ? (
        <Button variant="outline" size="sm" disabled={action} onClick={() => agir(() => retirerBibliotheque(a.id), a.biblio_statut === "accepte" ? "Appel retiré de la bibliothèque" : "Proposition annulée")}>
          {action && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
          {a.biblio_statut === "accepte" ? "Retirer de la bibliothèque" : "Annuler la proposition"}
        </Button>
      ) : (
        !interdit && (
          <Button size="sm" className="gap-2" disabled={action} onClick={() => agir(() => proposerBibliotheque(a.id), `Demande d'accord envoyée à ${eleve}`)} data-testid="proposer-bibliotheque">
            {action ? <Loader2 className="h-4 w-4 animate-spin" /> : <Star className="h-4 w-4" />}
            {a.biblio_statut === "refuse" ? "Proposer à nouveau" : "Proposer comme appel exemplaire"}
          </Button>
        )
      )}
    </section>
  );
}
