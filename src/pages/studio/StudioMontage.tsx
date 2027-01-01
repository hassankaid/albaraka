// Studio vidéo : un montage. Écran d'attente (étapes en direct), puis résultat : lecteur,
// téléchargement, corrections et « Signaler un problème ». Les corrections s'enregistrent sans
// relancer le montage ; « Relancer le montage avec les corrections » les prend toutes en compte
// en un seul rendu, et « Télécharger » revient à la fin de ce rendu (Sidali, 01/11/2026).
import { useEffect, useState } from "react";
import { Link, useParams } from "react-router-dom";
import {
  AlertTriangle,
  ArrowLeft,
  AudioLines,
  Captions,
  Check,
  Download,
  Flag,
  Loader2,
  Lock,
  Palette,
  PenLine,
  RotateCcw,
  ScanEye,
  Scissors,
  Settings2,
  Sparkles,
  type LucideIcon,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { toast } from "@/hooks/use-toast";
import { demarrer, enregistrerCorrections, lienStudio, signalerProbleme, useMontage, useRafraichirStudio } from "@/hooks/useStudio";
import { useStudioAcces } from "@/hooks/useStudioAcces";
import { useAuth } from "@/hooks/useAuth";
import { useQuery } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import { dollars } from "@/lib/studio/creditIA";
import {
  completerReglages,
  correctionsEnAttente,
  enTraitement,
  equipeAuTravail,
  etapesAffichees,
  lienDuMontage,
  messageErreur,
  type Montage,
  type Reglages,
} from "@/lib/studio/reglages";
import { ApercuStudio } from "@/components/studio/ApercuStudio";
import { Bloc, BlocCoupes, BlocDesign, BlocSon, BlocSousTitres, BlocVisage } from "@/components/studio/Reglages";
import { VerifierCoupes } from "@/components/studio/VerifierCoupes";
import { PlansVoixOff } from "@/components/studio/PlansVoixOff";
import { CorrigerSousTitres } from "@/components/studio/CorrigerSousTitres";

const message = (e: unknown) => (e instanceof Error ? e.message : String(e));

const ICONES_ROLES: Record<string, LucideIcon> = {
  son: AudioLines,
  monteur: Scissors,
  sous_titres: Captions,
  da: Palette,
  motion: Sparkles,
  verif: ScanEye,
};

/** L'équipe au travail : qui s'occupe de la vidéo en ce moment, et ce qu'il fait. */
function Equipe({ m }: { m: Montage }) {
  const { etapes, courant } = etapesAffichees(m);
  const { actuel, nomActuel, roles } = equipeAuTravail(etapes, courant);
  const Icone = ICONES_ROLES[actuel.role] ?? Scissors;
  return (
    <div className="space-y-4" data-testid="equipe-montage">
      <div className="flex items-center gap-3 rounded-xl border border-primary/40 bg-primary/5 p-3">
        <span className="relative flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-primary/15 text-primary">
          <span className="absolute inset-0 animate-ping rounded-full bg-primary/20" />
          <Icone className="relative h-5 w-5" />
        </span>
        <p className="text-sm text-foreground">
          <span className="font-semibold">Le {nomActuel.toLowerCase()}</span> {actuel.action}…
        </p>
      </div>
      <ul className="flex flex-wrap gap-2">
        {roles.map((r) => {
          const I = ICONES_ROLES[r.id] ?? Scissors;
          return (
            <li
              key={r.id}
              className={`flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-xs ${r.etat === "travaille" ? "border-primary text-primary" : r.etat === "fait" ? "border-emerald-500/50 text-emerald-400" : "border-border text-muted-foreground"}`}
            >
              {r.etat === "fait" ? <Check className="h-3 w-3" /> : <I className="h-3 w-3" />}
              {r.nom}
            </li>
          );
        })}
      </ul>
    </div>
  );
}

function Etapes({ m }: { m: Montage }) {
  const { etapes, courant: i } = etapesAffichees(m);
  return (
    <ol className="space-y-2" data-testid="etapes-montage">
      {etapes.map((e, k) => {
        const fait = i > k;
        const courant = i === k;
        return (
          <li key={e.id} className="flex items-center gap-3 text-sm">
            <span
              className={`flex h-6 w-6 items-center justify-center rounded-full border ${fait ? "border-emerald-500 bg-emerald-500/15 text-emerald-400" : courant ? "border-primary text-primary" : "border-border text-muted-foreground"}`}
            >
              {fait ? <Check className="h-3.5 w-3.5" /> : courant ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : k + 1}
            </span>
            <span className={fait || courant ? "text-foreground" : "text-muted-foreground"}>{e.nom}</span>
          </li>
        );
      })}
    </ol>
  );
}

export default function StudioMontage() {
  const { id } = useParams();
  const { data: m, isLoading } = useMontage(id);
  const estCeo = useAuth().profile?.role === "ceo";
  // le coût IA est réservé à l'admin : table à part, lisible par le CEO seulement (migration 20261019210000)
  const { data: coutIA } = useQuery({
    queryKey: ["studio-cout-montage", id],
    enabled: estCeo && !!id,
    queryFn: async () => {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any -- table absente des types générés
      const { data } = await (supabase as any).from("studio_montages_couts").select("cout_ia_usd").eq("montage_id", id).maybeSingle();
      return data ? Number(data.cout_ia_usd) : null;
    },
  });
  const rafraichir = useRafraichirStudio();
  const [video, setVideo] = useState<string | null>(null);
  const [modifier, setModifier] = useState(false);
  const [reglages, setReglages] = useState<Reglages | null>(null);
  const [apercu, setApercu] = useState<string | null>(null);
  const [envoi, setEnvoi] = useState(false);
  const [signal, setSignal] = useState<string | null>(null);
  // « central » : depuis l'espace central, on enregistre tout de suite ; « regler » : depuis les
  // réglages, tout s'enregistre ensemble avec « Enregistrer les modifications »
  const [verifier, setVerifier] = useState<"central" | "regler" | null>(null);
  const [corriger, setCorriger] = useState<"central" | "regler" | null>(null);
  const { data: acces } = useStudioAcces();

  useEffect(() => {
    if (m?.statut === "termine" && m.sortie_path) {
      lienStudio(m.sortie_path).then((u) => setVideo(`${u}&v=${m.version}`)).catch(() => setVideo(null));
    }
  }, [m?.statut, m?.sortie_path, m?.version]);

  useEffect(() => {
    if (modifier && m?.apercu?.fichier && !apercu) {
      lienStudio(`${m.user_id}/${m.id}/${m.apercu.fichier}`).then(setApercu).catch(() => undefined);
    }
  }, [modifier, m, apercu]);

  if (isLoading) return <Loader2 className="m-8 h-6 w-6 animate-spin text-muted-foreground" />;
  if (!m) return <p className="p-6 text-sm text-muted-foreground">Ce montage n'existe plus.</p>;

  const actuels = completerReglages(m.reglages);
  const r = reglages ?? completerReglages(m.reglages_attente ?? m.reglages);
  const enAttente = correctionsEnAttente(m.reglages, m.reglages_attente);
  const sonChange = r.son.ameliorer !== actuels.son.ameliorer || r.son.niveau !== actuels.son.niveau;
  // ancienne vidéo avec une musique de fond : elle disparaît au prochain montage (décision 3A)
  const ancienFond = (m.reglages?.son as { fond?: string } | undefined)?.fond;
  const fondPerdu = !!ancienFond && ancienFond !== "aucun";
  // format hybride en version gratuite : la vidéo reste téléchargeable, seule la relance est réservée
  const hybrideVerrouille = m.outil === "hybride" && acces?.formule === "gratuit";

  async function enregistrer(nouveaux: Reglages | null, titre: string) {
    setEnvoi(true);
    try {
      await enregistrerCorrections(m!.id, nouveaux);
      await rafraichir();
      setModifier(false);
      setReglages(null);
      toast({ title: titre });
    } catch (e) {
      toast({ title: "Enregistrement impossible", description: message(e), variant: "destructive" });
    } finally {
      setEnvoi(false);
    }
  }

  async function relancer(nouveaux: Reglages) {
    setEnvoi(true);
    try {
      await demarrer(m!.id, "lancer", nouveaux);
      setModifier(false);
      setReglages(null);
      setVideo(null);
      rafraichir();
    } catch (e) {
      toast({ title: "Relance impossible", description: message(e), variant: "destructive" });
    } finally {
      setEnvoi(false);
    }
  }

  async function telecharger() {
    try {
      const nom = `${(m!.source_nom ?? "video").replace(/\.[^.]+$/, "")}-albaraka.mp4`;
      // le stockage répond parfois 503 quelques secondes : on vérifie le lien avant d'y aller,
      // sinon l'élève tomberait sur une page d'erreur brute
      for (let essai = 1; ; essai++) {
        const lien = await lienStudio(m!.sortie_path!, nom);
        const rep = await fetch(lien, { method: "HEAD" }).catch(() => null);
        if (rep?.ok || (rep && rep.status < 500) || essai >= 3) {
          if (rep && !rep.ok && rep.status >= 500) throw new Error("Le stockage ne répond pas, réessaie dans un instant.");
          window.location.href = lien;
          return;
        }
        await new Promise((ok) => setTimeout(ok, 1500 * essai));
      }
    } catch (e) {
      toast({ title: "Téléchargement impossible", description: message(e), variant: "destructive" });
    }
  }

  async function envoyerSignalement() {
    if (!signal?.trim()) return;
    try {
      await signalerProbleme(m!.id, signal.trim());
      setSignal(null);
      toast({ title: "Merci, c'est transmis", description: "L'équipe AL BARAKA va regarder ta vidéo." });
    } catch (e) {
      toast({ title: "Envoi impossible", description: message(e), variant: "destructive" });
    }
  }

  return (
    <div className="mx-auto max-w-5xl space-y-6 p-4 md:p-6">
      <div className="flex items-center gap-3">
        <Button asChild variant="ghost" size="sm" className="gap-1">
          <Link to="/studio">
            <ArrowLeft className="h-4 w-4" /> Studio
          </Link>
        </Button>
        <h1 className="truncate font-heading text-2xl text-foreground">{m.source_nom ?? "Ma vidéo"}</h1>
      </div>

      {(enTraitement(m) || m.statut === "import") && (
        <div className="grid gap-6 rounded-2xl border border-border p-6 md:grid-cols-2">
          <div className="space-y-2">
            <h2 className="text-lg font-semibold text-foreground">Montage en cours…</h2>
            <p className="text-sm text-muted-foreground">
              Compte quelques minutes. Tu peux fermer cette page : tu recevras une notification quand ta vidéo sera prête.
            </p>
            <div className="pt-2">
              <Equipe m={m} />
            </div>
          </div>
          <Etapes m={m} />
        </div>
      )}

      {(m.statut === "pret" || (m.statut === "preparation" && !m.lance)) && (
        <div className="space-y-3 rounded-2xl border border-border p-6">
          <p className="text-sm text-foreground">Ta vidéo est importée : il reste à choisir tes réglages.</p>
          <Button asChild>
            <Link to={lienDuMontage(m)}>Choisir mes réglages</Link>
          </Button>
        </div>
      )}

      {m.statut === "erreur" && (
        <div className="space-y-3 rounded-2xl border border-red-500/40 bg-red-500/10 p-6">
          <p className="flex items-center gap-2 font-semibold text-red-200">
            <AlertTriangle className="h-4 w-4" /> Le montage n'a pas abouti
          </p>
          <p className="text-sm text-red-100/80">{messageErreur(m.erreur).texte}</p>
          {messageErreur(m.erreur).detail && (
            <p className="font-mono text-[10px] text-red-100/40">Détail pour l'équipe : {messageErreur(m.erreur).detail}</p>
          )}
          <div className="flex flex-wrap gap-2">
            <Button onClick={() => relancer(r)} disabled={envoi} className="gap-2">
              {envoi ? <Loader2 className="h-4 w-4 animate-spin" /> : <RotateCcw className="h-4 w-4" />} Relancer le montage
            </Button>
            <Button variant="outline" onClick={() => setSignal("")} className="gap-2">
              <Flag className="h-4 w-4" /> Signaler un problème
            </Button>
          </div>
        </div>
      )}

      {m.statut === "termine" && !modifier && (
        <div className="grid gap-6 md:grid-cols-[auto_1fr]">
          {/* la vidéo tient dans l'écran, lecteur compris (écran de portable) */}
          <div className="mx-auto aspect-[9/16] h-[min(568px,calc(100vh-200px))] min-h-[320px] max-w-full overflow-hidden rounded-2xl border border-border bg-black">
            {video ? (
              <video src={video} controls playsInline className="h-full w-full" data-testid="studio-video" />
            ) : (
              <Loader2 className="m-auto mt-24 h-6 w-6 animate-spin text-muted-foreground" />
            )}
          </div>
          <div className="space-y-4">
            <div className="space-y-1">
              <h2 className="text-lg font-semibold text-foreground">
                {enAttente.length ? "Tes corrections sont enregistrées" : "Ta vidéo est prête"}
              </h2>
              {m.rapport && (
                <p className="text-sm text-muted-foreground">
                  {Math.round(Number(m.rapport.entree_s))} s filmées, {Math.round(Number(m.rapport.sortie_s))} s gardées.
                </p>
              )}
              {estCeo && !!coutIA && (
                <p className="text-xs text-muted-foreground" data-testid="cout-ia">
                  Coût IA de ce montage (réservé à l'admin) : {dollars(coutIA)}
                </p>
              )}
              <p className="text-xs text-muted-foreground">
                Elle reste dans ton espace jusqu'au{" "}
                {new Date(m.expire_le).toLocaleDateString("fr-FR", { day: "numeric", month: "long" })}.
              </p>
            </div>
            <div className="flex flex-col gap-2 sm:max-w-xs">
              {enAttente.length > 0 ? (
                <>
                  <div className="rounded-lg border border-primary/40 bg-primary/5 p-3 text-xs" data-testid="corrections-en-attente">
                    <p className="font-semibold text-foreground">
                      {enAttente.length} correction{enAttente.length > 1 ? "s" : ""} en attente
                    </p>
                    <p className="text-muted-foreground">{enAttente.join(" · ")}</p>
                    {(sonChange || fondPerdu) && (
                      <p className="mt-1 text-amber-300">
                        {[sonChange && "Le son a changé : tout le montage sera refait (quelques minutes).", fondPerdu && "La musique de fond n'existe plus : elle ne sera pas dans la nouvelle version."]
                          .filter(Boolean)
                          .join(" ")}
                      </p>
                    )}
                  </div>
                  <Button onClick={() => relancer(r)} disabled={envoi} className="gap-2" data-testid="relancer-corrections">
                    {envoi ? <Loader2 className="h-4 w-4 animate-spin" /> : <RotateCcw className="h-4 w-4" />} Relancer le montage avec les corrections
                  </Button>
                  <button
                    type="button"
                    disabled={envoi}
                    onClick={() => enregistrer(null, "Corrections annulées")}
                    className="text-xs text-muted-foreground underline underline-offset-2 hover:text-foreground"
                    data-testid="annuler-corrections"
                  >
                    Annuler mes corrections
                  </button>
                </>
              ) : (
                <Button onClick={telecharger} className="gap-2">
                  <Download className="h-4 w-4" /> Télécharger
                </Button>
              )}
              {hybrideVerrouille ? (
                <Link
                  to="/studio/abonnement"
                  className="flex items-start gap-2 rounded-lg border border-primary/40 p-3 text-xs text-muted-foreground hover:border-primary"
                  data-testid="hybride-verrouille"
                >
                  <Lock className="mt-0.5 h-3.5 w-3.5 shrink-0 text-primary" />
                  Le format hybride est réservé à la version complète : ta vidéo reste téléchargeable, mais recharge ton Studio pour la corriger et la relancer.
                </Link>
              ) : (
                <>
                  {m.travail_pret && (
                    <Button variant="outline" onClick={() => setCorriger("central")} className="gap-2">
                      <PenLine className="h-4 w-4" /> Corriger les sous-titres
                    </Button>
                  )}
                  <Button variant="outline" onClick={() => setVerifier("central")} className="gap-2">
                    <Scissors className="h-4 w-4" /> Vérifier les coupes
                  </Button>
                  <Button variant="outline" onClick={() => setModifier(true)} className="gap-2">
                    <Settings2 className="h-4 w-4" /> Changer les réglages
                  </Button>
                </>
              )}
              <Button variant="ghost" onClick={() => setSignal("")} className="gap-2 text-muted-foreground">
                <Flag className="h-4 w-4" /> Signaler un problème
              </Button>
            </div>
          </div>
        </div>
      )}

      {m.statut === "termine" && !modifier && m.outil !== "face_camera" && !hybrideVerrouille && (
        <PlansVoixOff
          montage={m}
          envoi={envoi}
          enAttente={Object.fromEntries(
            Object.entries(r.voix_off.remplacements).filter(([i, id]) => actuels.voix_off.remplacements[i] !== id),
          )}
          onAppliquer={(choix) =>
            enregistrer({ ...r, voix_off: { remplacements: { ...actuels.voix_off.remplacements, ...choix } } }, "Plans enregistrés")
          }
        />
      )}

      {m.statut === "termine" && modifier && (
        <div className={`grid gap-6 ${m.outil === "voix_off" ? "" : "md:grid-cols-[1fr_300px]"}`}>
          <div className="space-y-4">
            {m.outil !== "voix_off" && (
              <Bloc titre="Visage">
                <BlocVisage reglages={r} onChange={setReglages} />
              </Bloc>
            )}
            <Bloc titre="Son">
              <BlocSon reglages={r} onChange={setReglages} />
            </Bloc>
            <Bloc titre="Sous-titres">
              <BlocSousTitres
                reglages={r}
                onChange={setReglages}
                onCorriger={m.travail_pret ? () => setCorriger("regler") : undefined}
              />
            </Bloc>
            <Bloc titre="Design">
              <BlocDesign reglages={r} onChange={setReglages} />
            </Bloc>
            <Bloc titre="Coupes">
              <BlocCoupes reglages={r} onChange={setReglages} onVerifier={() => setVerifier("regler")} />
            </Bloc>
            {sonChange && (
              <p className="text-xs text-amber-300">
                Le réglage du son a changé : tout le montage sera refait (quelques minutes) quand tu le relanceras.
              </p>
            )}
            {fondPerdu && (
              <p className="text-xs text-amber-300" data-testid="fond-perdu">
                La musique de fond n'existe plus dans le Studio : elle ne sera pas dans la nouvelle version.
              </p>
            )}
            <div className="flex flex-wrap justify-between gap-2">
              <Button
                variant="outline"
                onClick={() => {
                  setModifier(false);
                  setReglages(null);
                }}
              >
                Annuler
              </Button>
              <Button onClick={() => enregistrer(r, "Modifications enregistrées")} disabled={envoi} className="gap-2" data-testid="enregistrer-modifications">
                {envoi ? <Loader2 className="h-4 w-4 animate-spin" /> : <Check className="h-4 w-4" />} Enregistrer les modifications
              </Button>
            </div>
          </div>
          {m.outil !== "voix_off" && (
            <div className="md:sticky md:top-4 md:self-start">
              <ApercuStudio image={apercu} visages={m.apercu?.visages ?? []} reglages={r} flou />
            </div>
          )}
        </div>
      )}

      {m.travail_pret && (
        <VerifierCoupes
          open={verifier !== null}
          onOpenChange={(o) => !o && setVerifier(null)}
          montage={m}
          reglages={r}
          libelleValider="Valider la correction des coupes"
          onValider={(plages) => {
            const nouveaux = { ...r, coupes: { ...r.coupes, plages } };
            if (verifier === "central") enregistrer(nouveaux, "Coupes enregistrées");
            else setReglages(nouveaux);
          }}
        />
      )}

      {m.travail_pret && (
        <CorrigerSousTitres
          open={corriger !== null}
          onOpenChange={(o) => !o && setCorriger(null)}
          montage={m}
          reglages={r}
          libelleValider="Valider la correction des sous-titres"
          onValider={(corrections) => {
            const nouveaux = { ...r, sous_titres: { ...r.sous_titres, corrections } };
            if (corriger === "central") enregistrer(nouveaux, "Sous-titres enregistrés");
            else setReglages(nouveaux);
          }}
        />
      )}

      <Dialog open={signal !== null} onOpenChange={(o) => !o && setSignal(null)}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>Signaler un problème</DialogTitle>
            <DialogDescription>Dis-nous ce qui ne va pas dans ta vidéo (mot coupé, sous-titre faux, visage visible…).</DialogDescription>
          </DialogHeader>
          <Textarea value={signal ?? ""} onChange={(e) => setSignal(e.target.value)} rows={4} maxLength={2000} />
          <DialogFooter>
            <Button variant="outline" onClick={() => setSignal(null)}>
              Annuler
            </Button>
            <Button onClick={envoyerSignalement} disabled={!signal?.trim()}>
              Envoyer
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
