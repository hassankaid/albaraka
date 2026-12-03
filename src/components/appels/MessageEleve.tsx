// Le message que le coach envoie à l'élève : pré-rempli à partir de l'analyse et de ses
// corrections (« Générer le message »), relu et modifié librement, puis « Envoyer à l'élève ».
// L'élève est notifié et le lit dans son espace. Cahier de Sidali du 07/11/2026, section 3.
// On garde le texte généré à côté du texte envoyé : l'écart montre ce que le coach réécrit.
import { useState } from "react";
import { toast } from "sonner";
import { ArrowLeft, Copy, Loader2, RotateCcw, Send } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { envoyerRetour } from "@/hooks/useAppels";
import type { Analyse } from "@/lib/appels/retour";

export interface BrouillonMessage {
  /** le texte généré à partir de l'analyse (vide : le coach écrit son retour sans analyse) */
  genere: string;
  analyse?: Analyse | null;
  corrections?: number;
  exemple?: boolean;
}

export function MessageEleve({
  appelId,
  prenomEleve,
  brouillon,
  surPlateforme,
  onRetour,
  onEnvoye,
}: {
  appelId: string;
  prenomEleve: string;
  brouillon: BrouillonMessage;
  /** faux : appel déposé par un coach avant l'espace élève (on rappelle que l'élève le lira sur la plateforme) */
  surPlateforme: boolean;
  onRetour: () => void;
  onEnvoye: () => void;
}) {
  const depart = brouillon.genere || `Salamou ‘alaykoum ${prenomEleve || ""},\n\n`;
  const [texte, setTexte] = useState(depart);
  const [envoi, setEnvoi] = useState(false);
  const modifie = texte.trim() !== depart.trim();

  async function envoyer() {
    setEnvoi(true);
    try {
      await envoyerRetour({
        id: appelId,
        message: texte,
        messageGenere: brouillon.genere || null,
        analyse: brouillon.analyse,
        nbCorrections: brouillon.corrections,
        exemple: brouillon.exemple,
      });
      toast.success(`Retour envoyé à ${prenomEleve || "l'élève"} : il est prévenu sur la plateforme.`);
      onEnvoye();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "L'envoi a échoué.");
    } finally {
      setEnvoi(false);
    }
  }

  return (
    <div className="space-y-4" data-testid="message-eleve">
      <div>
        <h2 className="text-xl font-bold">Le message pour {prenomEleve || "l'élève"}</h2>
        <p className="text-sm text-muted-foreground">
          {brouillon.genere
            ? "Il reprend ton analyse et tes corrections. Relis-le et modifie tout ce que tu veux avant de l'envoyer."
            : "Écris ton retour : c'est ce que l'élève lira dans son espace."}
        </p>
      </div>
      <Textarea
        value={texte}
        onChange={(e) => setTexte(e.target.value)}
        rows={Math.min(34, Math.max(14, texte.split("\n").length + 2))}
        className="font-sans text-sm leading-relaxed"
        data-testid="texte-message"
      />
      <div className="flex flex-wrap items-center gap-2">
        <Button variant="ghost" className="gap-2 text-muted-foreground" onClick={onRetour} disabled={envoi}>
          <ArrowLeft className="h-4 w-4" /> Revenir à l'analyse
        </Button>
        {brouillon.genere && modifie && (
          <Button variant="ghost" className="gap-2 text-muted-foreground" onClick={() => setTexte(depart)} disabled={envoi}>
            <RotateCcw className="h-4 w-4" /> Reprendre le texte généré
          </Button>
        )}
        <div className="ml-auto flex flex-wrap gap-2">
          <Button variant="outline" className="gap-2" onClick={() => navigator.clipboard.writeText(texte).then(() => toast.success("Texte copié"))}>
            <Copy className="h-4 w-4" /> Copier
          </Button>
          <Button size="lg" className="gap-2" onClick={envoyer} disabled={envoi || texte.trim().length < 20} data-testid="envoyer-a-l-eleve">
            {envoi ? <Loader2 className="h-4 w-4 animate-spin" /> : <Send className="h-4 w-4" />} Envoyer à l'élève
          </Button>
        </div>
      </div>
      {!surPlateforme && (
        <p className="text-xs text-muted-foreground">
          Cet appel a été déposé par un coach : en l'envoyant ici, l'élève reçoit une notification et retrouve ton retour dans « Mes appels ».
        </p>
      )}
    </div>
  );
}
