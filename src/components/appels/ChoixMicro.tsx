// Le choix du micro, avec un test en direct, avant d'enregistrer ou d'entrer en visio.
// Un navigateur ne prend pas toujours le bon micro : écouteurs sans fil rangés dans leur boîtier,
// téléphone posé à côté qui sert de micro à l'ordinateur… (essai du 04/12/2026 : Chrome
// enregistrait le micro d'un iPhone, l'appel était muet). L'élève voit la barre bouger quand il parle.
import { useEffect, useRef, useState } from "react";
import { Mic } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { cn } from "@/lib/utils";
import { messageMicro, microParDefaut, type Micro } from "@/lib/appels/enregistreur";

export function ChoixMicro({
  valeur,
  onChange,
  actif,
  className,
}: {
  /** l'identifiant du micro choisi (indéfini : pas encore choisi) */
  valeur: string | undefined;
  onChange: (id: string) => void;
  /** faux pendant l'enregistrement : le test rend le micro */
  actif: boolean;
  className?: string;
}) {
  const [micros, setMicros] = useState<Micro[]>([]);
  const [niveau, setNiveau] = useState(0);
  const [entendu, setEntendu] = useState(false);
  const [autorise, setAutorise] = useState<boolean | null>(null);
  const [erreur, setErreur] = useState<string | null>(null);
  const [essai, setEssai] = useState(0);
  const choix = useRef(onChange);
  choix.current = onChange;

  // le micro est-il déjà autorisé pour ce site ? (sinon on attend un clic pour le demander)
  useEffect(() => {
    let vivant = true;
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    (navigator.permissions?.query({ name: "microphone" as any }) ?? Promise.reject())
      .then((p) => vivant && setAutorise(p.state === "granted"))
      .catch(() => vivant && setAutorise(false));
    return () => {
      vivant = false;
    };
  }, []);

  // le test : on écoute le micro choisi et on montre son niveau
  useEffect(() => {
    if (!actif || !autorise) return;
    let vivant = true;
    let flux: MediaStream | null = null;
    let ctx: AudioContext | null = null;
    let image = 0;
    setEntendu(false);
    setNiveau(0);
    (async () => {
      try {
        flux = await navigator.mediaDevices.getUserMedia({
          audio: { ...(valeur ? { deviceId: { exact: valeur } } : {}), echoCancellation: false, noiseSuppression: false, autoGainControl: true },
        });
        if (!vivant) return flux.getTracks().forEach((t) => t.stop());
        setErreur(null);
        const liste = (await navigator.mediaDevices.enumerateDevices())
          .filter((d) => d.kind === "audioinput" && d.deviceId)
          .map((d) => ({ id: d.deviceId, nom: d.label.replace(/^Par défaut - |^Default - /, "").replace(/\s*\((Built-in|[0-9a-f]{4}:[0-9a-f]{4})\)$/i, "") || "Micro" }));
        if (!vivant) return;
        setMicros(liste);
        if (!valeur) {
          const defaut = microParDefaut(liste);
          if (defaut) choix.current(defaut);
        }
        ctx = new AudioContext();
        await ctx.resume().catch(() => undefined);
        const analyseur = ctx.createAnalyser();
        analyseur.fftSize = 512;
        ctx.createMediaStreamSource(flux).connect(analyseur);
        const donnees = new Uint8Array(analyseur.fftSize);
        const mesurer = () => {
          analyseur.getByteTimeDomainData(donnees);
          let max = 0;
          for (const v of donnees) max = Math.max(max, Math.abs(v - 128));
          const n = Math.min(1, max / 64);
          setNiveau(n);
          if (n > 0.12) setEntendu(true);
          image = requestAnimationFrame(mesurer);
        };
        mesurer();
      } catch (e) {
        if (vivant) setErreur(messageMicro(e));
      }
    })();
    return () => {
      vivant = false;
      cancelAnimationFrame(image);
      flux?.getTracks().forEach((t) => t.stop());
      ctx?.close().catch(() => undefined);
    };
  }, [actif, autorise, valeur, essai]);

  if (!actif) return null;

  return (
    <div className={cn("space-y-2 rounded-xl border border-border bg-card p-4", className)} data-testid="choix-micro">
      <p className="flex items-center gap-2 text-sm font-semibold">
        <Mic className="h-4 w-4 text-primary" /> Ton micro
      </p>
      {autorise === false ? (
        <div className="space-y-2">
          <p className="text-xs text-muted-foreground">Autorise le micro pour vérifier qu'on t'entend bien avant de commencer.</p>
          <Button size="sm" variant="outline" onClick={() => setAutorise(true)} data-testid="autoriser-micro">
            Vérifier mon micro
          </Button>
        </div>
      ) : (
        <>
          {micros.length > 0 && (
            <Select value={valeur ?? ""} onValueChange={(v) => onChange(v)}>
              <SelectTrigger className="h-9" aria-label="Choisir le micro" data-testid="liste-micros">
                <SelectValue placeholder="Choisir le micro" />
              </SelectTrigger>
              <SelectContent>
                {micros.map((m) => (
                  <SelectItem key={m.id} value={m.id}>
                    {m.nom}
                    {m.id === "default" ? " (celui de l'appareil)" : ""}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          )}
          <div className="h-2 overflow-hidden rounded-full bg-muted" aria-hidden>
            <div className={cn("h-full transition-[width] duration-100", niveau > 0.04 ? "bg-emerald-500" : "bg-muted-foreground/40")} style={{ width: `${Math.round(niveau * 100)}%` }} />
          </div>
          <p className={cn("text-xs", entendu ? "text-emerald-700 dark:text-emerald-300" : "text-muted-foreground")} data-testid="micro-entendu" aria-live="polite">
            {entendu
              ? "✓ On t'entend bien avec ce micro."
              : "Parle normalement : la barre doit bouger. Si elle reste immobile, choisis un autre micro dans la liste."}
          </p>
        </>
      )}
      {erreur && (
        <div className="space-y-2">
          <p className="rounded-lg border border-red-500/40 bg-red-500/10 p-2.5 text-xs" role="alert">
            {erreur}
          </p>
          <Button size="sm" variant="outline" onClick={() => setEssai((n) => n + 1)}>
            Réessayer
          </Button>
        </div>
      )}
    </div>
  );
}
