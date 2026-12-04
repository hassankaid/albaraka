// « Enregistrer maintenant » : l'élève enregistre son appel avec le micro de son appareil.
// Boutons du cahier de Sidali (07/11/2026) : « Démarrer l'enregistrement », « Arrêter
// l'enregistrement ». Le son est sauvegardé sur la plateforme toutes les 10 secondes.
// Pour un vrai appel passé au téléphone : le téléphone est en haut-parleur, et c'est un autre
// appareil (ordinateur, tablette) qui enregistre les deux voix.
import { useState } from "react";
import { Loader2, Mic } from "lucide-react";
import { Button } from "@/components/ui/button";
import { useEnregistreur } from "@/hooks/useEnregistreur";
import { VoyantEnregistrement } from "@/components/appels/VoyantEnregistrement";
import { ChoixMicro } from "@/components/appels/ChoixMicro";
import type { FormatEnregistrement } from "@/lib/appels/enregistreur";

export function EnregistreurAppel({
  vraiAppel,
  onDemarrer,
  onMorceau,
  onTermine,
}: {
  vraiAppel: boolean;
  onDemarrer: (format: FormatEnregistrement) => Promise<void>;
  onMorceau: (morceau: Blob, n: number) => Promise<void>;
  onTermine: (fichier: File) => void;
}) {
  const [micro, setMicro] = useState<string | undefined>();
  const e = useEnregistreur({
    // Pas de filtre de bruit ni d'annulation d'écho : la voix du prospect sort d'un haut-parleur,
    // ces filtres la prendraient pour du bruit et l'effaceraient.
    obtenirSource: async () => {
      const flux = await navigator.mediaDevices.getUserMedia({
        audio: { ...(micro ? { deviceId: { exact: micro } } : {}), echoCancellation: false, noiseSuppression: false, autoGainControl: true, channelCount: 1 },
      });
      return { flux, liberer: () => flux.getTracks().forEach((t) => t.stop()) };
    },
    onDemarrer,
    onMorceau,
    onTermine,
  });

  return (
    <div className="space-y-4" data-testid="enregistreur">
      {vraiAppel && e.etat !== "en_cours" && e.etat !== "arret" && (
        <div className="rounded-xl border border-amber-500/40 bg-amber-500/10 p-4 text-sm" data-testid="consigne-vrai-appel">
          <p className="font-semibold">Avant de démarrer ton vrai appel</p>
          <ul className="mt-1.5 space-y-0.5 text-foreground/85">
            <li>📱 Ton téléphone est en haut-parleur, posé près de cet appareil.</li>
            <li>🔊 Le volume est assez fort pour qu'on entende bien ton prospect.</li>
            <li>🤫 Tu es dans une pièce calme.</li>
            <li>🗣️ Préviens ton prospect que l'appel est enregistré.</li>
          </ul>
        </div>
      )}

      {e.etat === "en_cours" || e.etat === "arret" ? (
        <VoyantEnregistrement
          ecoule={e.ecoule}
          niveau={e.niveau}
          sauveIlYA={e.sauveIlYA}
          enRetard={e.enRetard}
          muet={e.muet}
          conseilMuet={`On n'entend presque rien depuis quelques secondes. Rapproche-toi du micro${vraiAppel ? ", monte le volume du haut-parleur de ton téléphone" : ""} et vérifie que le bon micro est choisi dans ton navigateur.`}
          enArret={e.etat === "arret"}
          onArreter={e.arreter}
        />
      ) : (
        <div className="space-y-3">
          <ChoixMicro valeur={micro} onChange={setMicro} actif={e.etat === "pret" || e.etat === "erreur"} />
          <Button size="lg" className="w-full gap-2" onClick={e.demarrer} disabled={e.etat === "demande"} data-testid="demarrer-enregistrement">
            {e.etat === "demande" ? <Loader2 className="h-4 w-4 animate-spin" /> : <Mic className="h-4 w-4" />} Démarrer l'enregistrement
          </Button>
          <p className="text-center text-xs text-muted-foreground">
            Garde cette page ouverte et l'écran allumé pendant tout l'appel.
          </p>
          {e.erreur && (
            <p className="rounded-lg border border-red-500/40 bg-red-500/10 p-3 text-sm" role="alert" data-testid="erreur-micro">
              {e.erreur}
            </p>
          )}
        </div>
      )}
    </div>
  );
}
