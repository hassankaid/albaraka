// La salle de visio d'un roleplay : les deux membres se voient et s'entendent ; celui qui
// s'entraîne (l'hôte) lance l'enregistrement, que son partenaire voit s'afficher.
// Seul le son est enregistré (une voix par canal) : l'image n'est pas conservée.
import { useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { Camera, CameraOff, Check, Copy, Loader2, Mic, MicOff, Video } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { cn } from "@/lib/utils";
import { lienSalle, useSalleVisio, type RoleSalle } from "@/hooks/useSalleVisio";
import { useEnregistreur } from "@/hooks/useEnregistreur";
import { VoyantEnregistrement } from "@/components/appels/VoyantEnregistrement";
import { ChoixMicro } from "@/components/appels/ChoixMicro";
import type { FormatEnregistrement } from "@/lib/appels/enregistreur";

function Vignette({ flux, nom, moi, sansImage }: { flux: MediaStream | null; nom: string; moi?: boolean; sansImage: boolean }) {
  const video = useRef<HTMLVideoElement>(null);
  useEffect(() => {
    if (video.current && video.current.srcObject !== flux) video.current.srcObject = flux;
  }, [flux]);
  return (
    <div className="relative aspect-video overflow-hidden rounded-xl border border-border bg-muted">
      {/* la vignette de l'autre porte aussi son son ; la sienne est muette pour ne pas s'entendre */}
      <video ref={video} autoPlay playsInline muted={moi} className={cn("h-full w-full object-cover", (sansImage || !flux) && "invisible", moi && "-scale-x-100")} />
      {(sansImage || !flux) && (
        <div className="absolute inset-0 flex items-center justify-center">
          <span className="flex h-16 w-16 items-center justify-center rounded-full bg-primary/15 text-2xl font-bold text-primary">{(nom || "?").charAt(0).toUpperCase()}</span>
        </div>
      )}
      <span className="absolute bottom-2 left-2 rounded bg-black/60 px-2 py-0.5 text-xs font-semibold text-white">{nom}</span>
    </div>
  );
}

export function SalleVisio({
  code,
  role,
  nom,
  enregistrement,
  onQuitte,
}: {
  code: string;
  role: RoleSalle;
  nom: string;
  /** l'hôte seulement : où part l'enregistrement */
  enregistrement?: {
    onDemarrer: (format: FormatEnregistrement) => Promise<void>;
    onMorceau: (morceau: Blob, n: number) => Promise<void>;
    onTermine: (fichier: File) => void;
  };
  onQuitte?: () => void;
}) {
  const salle = useSalleVisio({ code, role, nom });
  const [sansCamera, setSansCamera] = useState(false);
  const [micro, setMicro] = useState<string | undefined>();
  const [copie, setCopie] = useState(false);
  const hote = role === "hote";
  const e = useEnregistreur({
    obtenirSource: salle.sourceEnregistrement,
    debit: 96_000,
    onDemarrer: async (format) => {
      await enregistrement?.onDemarrer(format);
      salle.annoncerEnregistrement(true);
    },
    onMorceau: (m, n) => enregistrement?.onMorceau(m, n) ?? Promise.resolve(),
    onTermine: (fichier) => {
      salle.annoncerEnregistrement(false);
      salle.quitter();
      enregistrement?.onTermine(fichier);
    },
  });
  const enCours = e.etat === "en_cours" || e.etat === "arret";

  // ── avant d'entrer
  if (salle.etat === "dehors" || salle.etat === "demande" || (salle.etat === "erreur" && !salle.fluxLocal)) {
    return (
      <div className="space-y-4" data-testid="salle-entree">
        <div className="rounded-xl border border-border bg-card p-4 text-sm">
          <p className="font-semibold">{hote ? "Ton roleplay en visio" : "Tu rejoins un roleplay en visio"}</p>
          <ul className="mt-1.5 space-y-0.5 text-foreground/85">
            {hote ? (
              <>
                <li>1. Ouvre la salle, puis envoie le lien à ton partenaire (un autre membre, connecté à son compte).</li>
                <li>2. Quand il est là, lance l'enregistrement et faites votre roleplay.</li>
                <li>3. À la fin, arrête l'enregistrement : tu le réécoutes avant de l'envoyer à ton coach.</li>
              </>
            ) : (
              <>
                <li>🎭 Tu joues le prospect pendant que ton partenaire s'entraîne.</li>
                <li>🔴 Le roleplay est enregistré (le son seulement) et envoyé à son coach.</li>
              </>
            )}
          </ul>
        </div>
        <ChoixMicro valeur={micro} onChange={setMicro} actif={salle.etat === "dehors" || salle.etat === "erreur"} />
        <label className="flex cursor-pointer items-center gap-2 text-sm">
          <Checkbox checked={sansCamera} onCheckedChange={(v) => setSansCamera(v === true)} data-testid="sans-camera" /> Sans caméra (le son seulement)
        </label>
        <Button size="lg" className="w-full gap-2" onClick={() => salle.rejoindre(!sansCamera, micro)} disabled={salle.etat === "demande"} data-testid="entrer-salle">
          {salle.etat === "demande" ? <Loader2 className="h-4 w-4 animate-spin" /> : <Video className="h-4 w-4" />} {hote ? "Ouvrir la salle" : "Rejoindre le roleplay"}
        </Button>
        {!sansCamera && <p className="text-center text-xs text-muted-foreground">Ton navigateur va te demander l'accès à la caméra.</p>}
        {salle.erreur && (
          <p className="rounded-lg border border-red-500/40 bg-red-500/10 p-3 text-sm" role="alert" data-testid="erreur-salle">
            {salle.erreur}
          </p>
        )}
      </div>
    );
  }

  // ── dans la salle
  return (
    <div className="space-y-4" data-testid="salle-visio">
      {hote && !salle.partenaire && (
        <div className="space-y-2 rounded-xl border border-primary/40 bg-primary/5 p-4" data-testid="lien-salle">
          <p className="text-sm font-semibold">Envoie ce lien à ton partenaire</p>
          <div className="flex flex-wrap items-center gap-2">
            <code className="min-w-0 flex-1 truncate rounded-lg bg-muted px-3 py-2 text-xs">{lienSalle(code)}</code>
            <Button
              size="sm"
              variant="outline"
              className="gap-1.5"
              onClick={() =>
                navigator.clipboard.writeText(lienSalle(code)).then(() => {
                  setCopie(true);
                  toast.success("Lien copié : envoie-le à ton partenaire");
                  setTimeout(() => setCopie(false), 2500);
                })
              }
            >
              {copie ? <Check className="h-4 w-4" /> : <Copy className="h-4 w-4" />} Copier le lien
            </Button>
          </div>
          <p className="flex items-center gap-2 text-xs text-muted-foreground">
            <Loader2 className="h-3.5 w-3.5 animate-spin" /> En attente de ton partenaire… Il doit être connecté à son compte sur la plateforme.
          </p>
        </div>
      )}
      {!hote && !salle.partenaire && (
        <p className="flex items-center gap-2 rounded-xl border border-border bg-card p-4 text-sm text-muted-foreground">
          <Loader2 className="h-4 w-4 animate-spin" /> Ton partenaire n'est pas encore dans la salle…
        </p>
      )}

      <div className="grid gap-3 sm:grid-cols-2">
        <Vignette flux={salle.fluxLocal} nom={`${nom} (toi)`} moi sansImage={salle.cameraCoupee} />
        <Vignette flux={salle.fluxDistant} nom={salle.partenaire ?? "Ton partenaire"} sansImage={!salle.fluxDistant || salle.fluxDistant.getVideoTracks().length === 0} />
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <Button variant="outline" size="sm" className="gap-1.5" onClick={salle.basculerMicro} data-testid="basculer-micro">
          {salle.microCoupe ? <MicOff className="h-4 w-4 text-red-500" /> : <Mic className="h-4 w-4" />} {salle.microCoupe ? "Micro coupé" : "Micro"}
        </Button>
        {salle.aUneCamera && (
          <Button variant="outline" size="sm" className="gap-1.5" onClick={salle.basculerCamera}>
            {salle.cameraCoupee ? <CameraOff className="h-4 w-4 text-red-500" /> : <Camera className="h-4 w-4" />} {salle.cameraCoupee ? "Caméra coupée" : "Caméra"}
          </Button>
        )}
        <span className="text-xs text-muted-foreground" data-testid="etat-salle">
          {salle.etat === "connecte" ? `Connecté à ${salle.partenaire ?? "ton partenaire"}` : salle.etat === "connexion" ? "Connexion en cours…" : salle.etat === "erreur" ? "" : "Salle ouverte"}
        </span>
        {!enCours && (
          <Button
            variant="ghost"
            size="sm"
            className="ml-auto text-muted-foreground"
            onClick={() => {
              salle.quitter();
              onQuitte?.();
            }}
          >
            Quitter la salle
          </Button>
        )}
      </div>

      {salle.erreur && (
        <p className="rounded-lg border border-red-500/40 bg-red-500/10 p-3 text-sm" role="alert" data-testid="erreur-salle">
          {salle.erreur}
        </p>
      )}

      {hote ? (
        enCours ? (
          <VoyantEnregistrement
            ecoule={e.ecoule}
            niveau={e.niveau}
            sauveIlYA={e.sauveIlYA}
            enRetard={e.enRetard}
            muet={e.muet}
            conseilMuet="On n'entend presque rien depuis quelques secondes. Vérifiez vos micros tous les deux."
            enArret={e.etat === "arret"}
            onArreter={e.arreter}
          />
        ) : (
          <div className="space-y-2">
            <Button size="lg" className="w-full gap-2" onClick={e.demarrer} disabled={salle.etat !== "connecte" || e.etat === "demande"} data-testid="demarrer-enregistrement">
              {e.etat === "demande" ? <Loader2 className="h-4 w-4 animate-spin" /> : <Mic className="h-4 w-4" />} Démarrer l'enregistrement
            </Button>
            {salle.etat !== "connecte" && <p className="text-center text-xs text-muted-foreground">Le bouton s'active dès que ton partenaire est connecté.</p>}
            {e.erreur && (
              <p className="rounded-lg border border-red-500/40 bg-red-500/10 p-3 text-sm" role="alert">
                {e.erreur}
              </p>
            )}
          </div>
        )
      ) : (
        <p
          className={cn(
            "flex items-center gap-2 rounded-xl border p-4 text-sm",
            salle.enregistrementDistant ? "border-red-500/40 bg-red-500/5 font-semibold" : "border-border bg-card text-muted-foreground",
          )}
          data-testid="etat-enregistrement-invite"
        >
          {salle.enregistrementDistant ? (
            <>
              <span className="relative flex h-3 w-3">
                <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-red-500 opacity-60" />
                <span className="relative inline-flex h-3 w-3 rounded-full bg-red-500" />
              </span>
              Enregistrement en cours : tu joues le prospect.
            </>
          ) : (
            "L'enregistrement n'a pas commencé. Ton partenaire le lance quand vous êtes prêts."
          )}
        </p>
      )}
    </div>
  );
}
