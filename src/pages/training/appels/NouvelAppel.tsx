// « Envoyer un appel » : l'élève dit de quel appel il s'agit, dépose (ou enregistre) son appel,
// le réécoute, remplit son auto-critique, puis confirme l'envoi à son coach.
// Cahier de Sidali du 07/11/2026, section 2. Rien ne part au coach avant la confirmation.
import { useEffect, useMemo, useRef, useState } from "react";
import { Link, useNavigate, useSearchParams } from "react-router-dom";
import { useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { ArrowLeft, Check, CheckCircle2, FileAudio, Loader2, Mic, Search, Trash2, Upload, Video } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Checkbox } from "@/components/ui/checkbox";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { cn } from "@/lib/utils";
import { EXTENSIONS_APPEL, televerser, verifierFichier } from "@/hooks/useAppels";
import {
  chercherMesLeads,
  creerBrouillon,
  effacerMorceaux,
  recupererEnregistrement,
  sauverMorceau,
  soumettreAppel,
  supprimerMonAppel,
  useEcouteMonAppel,
  useMesAppels,
  useMonAppel,
  type LeadEleve,
} from "@/hooks/useMesAppels";
import { EncadreEntrainement } from "@/components/appels/EncadreEntrainement";
import { EnregistreurAppel } from "@/components/appels/EnregistreurAppel";
import { SalleVisio } from "@/components/appels/SalleVisio";
import { nouveauCodeSalle } from "@/hooks/useSalleVisio";
import { useAuth } from "@/hooks/useAuth";
import { prenom } from "@/lib/appels/retour";
import { nomType } from "@/lib/appels/retour";
import {
  composerPoints,
  envoisRestants,
  jourRemiseAZero,
  manqueAutoCritique,
  FORMATS_ACCEPTES,
  modeEssai,
  NATURES,
  nomNature,
  RESULTATS,
  roleDuType,
  ROLES,
  TYPES_MIME_APPEL,
  typesDuRole,
  type NatureAppel,
  type ResultatAppel,
  type RoleAppel,
} from "@/lib/appels/eleve";

/** Deux réponses courtes et numérotées, plutôt qu'un seul grand champ où « bonne connexion » suffisait. */
function DeuxPoints({ titre, aide, exemples, valeurs, onChange, testid }: { titre: string; aide: string; exemples: string[]; valeurs: string[]; onChange: (v: string[]) => void; testid: string }) {
  return (
    <fieldset className="space-y-2">
      <legend className="text-sm font-semibold">
        {titre} <span className="text-red-500">*</span>
      </legend>
      <p className="text-xs text-muted-foreground">{aide}</p>
      {valeurs.map((v, i) => (
        <div key={i} className="flex items-start gap-2.5">
          <span className="mt-2 flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-muted text-xs font-semibold">{i + 1}</span>
          <Textarea
            rows={2}
            value={v}
            aria-label={`${titre}, point ${i + 1}`}
            onChange={(e) => onChange(valeurs.map((x, j) => (j === i ? e.target.value : x)))}
            placeholder={exemples[i]}
            data-testid={`${testid}-${i + 1}`}
          />
        </div>
      ))}
    </fieldset>
  );
}

/** Un enregistrement fait par le navigateur n'annonce pas sa durée : aller à la fin la fait calculer. */
function LecteurAppel({ src }: { src: string }) {
  return (
    <audio
      src={src}
      controls
      preload="metadata"
      className="w-full"
      onLoadedMetadata={(e) => {
        const a = e.currentTarget;
        if (Number.isFinite(a.duration)) return;
        const revenir = () => {
          a.removeEventListener("durationchange", revenir);
          a.currentTime = 0;
        };
        a.addEventListener("durationchange", revenir);
        a.currentTime = 1e9;
      }}
    />
  );
}

type Etape = "appel" | "enregistrement" | "auto_analyse" | "envoye";
type Mode = "visio" | "micro" | "fichier";
type Depot = { etat: "attente" } | { etat: "en_cours"; pourcent: number } | { etat: "fait"; id: string } | { etat: "erreur"; message: string };

const taille = (o: number) => (o > 1024 * 1024 ? `${(o / 1024 / 1024).toFixed(1).replace(".", ",")} Mo` : `${Math.round(o / 1024)} Ko`);

function Question({ n, titre, children }: { n: number; titre: string; children: React.ReactNode }) {
  return (
    <section className="space-y-2.5">
      <h2 className="text-sm font-semibold">
        <span className="mr-2 inline-flex h-5 w-5 items-center justify-center rounded-full bg-primary/15 text-xs text-primary">{n}</span>
        {titre}
      </h2>
      {children}
    </section>
  );
}

function Choix({ actif, onClick, children, disabled, testid }: { actif: boolean; onClick: () => void; children: React.ReactNode; disabled?: boolean; testid?: string }) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      data-testid={testid}
      aria-pressed={actif}
      className={cn(
        "rounded-xl border px-4 py-3 text-left text-sm transition-colors",
        actif ? "border-primary bg-primary/10" : "border-border bg-card hover:border-primary/50",
        disabled && "cursor-not-allowed opacity-50 hover:border-border",
      )}
    >
      {children}
    </button>
  );
}

export default function NouvelAppel() {
  const navigate = useNavigate();
  const qc = useQueryClient();
  const [params] = useSearchParams();
  const brouillonId = params.get("brouillon") ?? undefined;
  const { data: mes } = useMesAppels();
  const { data: brouillon } = useMonAppel(brouillonId);
  const { profile } = useAuth();
  // le code de la salle de visio (le lien que l'élève envoie à son partenaire)
  const [codeSalle] = useState(nouveauCodeSalle);

  const [etape, setEtape] = useState<Etape>("appel");
  const [nature, setNature] = useState<NatureAppel | null>(null);
  const [role, setRole] = useState<RoleAppel | null>(null);
  const [typeAppel, setTypeAppel] = useState<string | null>(null);
  const [lead, setLead] = useState<LeadEleve | null>(null);
  const [horsCrm, setHorsCrm] = useState(false);
  const [rechercheLead, setRechercheLead] = useState("");
  const [leads, setLeads] = useState<LeadEleve[]>([]);

  // « Enregistrer maintenant » ou « Déposer un fichier »
  const [mode, setMode] = useState<Mode | null>(null);
  // le brouillon existe dès le début d'un enregistrement (pour sauvegarder les morceaux), ou au dépôt du fichier
  const brouillonCree = useRef<{ id: string; chemin: string } | null>(null);
  const [recupere, setRecupere] = useState<"non" | "en_cours" | "oui" | "perdu">("non");
  const [fichier, setFichier] = useState<File | null>(null);
  const [erreurFichier, setErreurFichier] = useState<string | null>(null);
  const [depot, setDepot] = useState<Depot>({ etat: "attente" });
  const champFichier = useRef<HTMLInputElement>(null);
  const ecoute = useMemo(() => (fichier ? URL.createObjectURL(fichier) : null), [fichier]);
  useEffect(() => () => void (ecoute && URL.revokeObjectURL(ecoute)), [ecoute]);

  const [reecoute, setReecoute] = useState(false);
  const [bien, setBien] = useState(["", ""]);
  const [ameliorer, setAmeliorer] = useState(["", ""]);
  const [resultat, setResultat] = useState<ResultatAppel | null>(null);
  const [informe, setInforme] = useState(false);
  const [confirmation, setConfirmation] = useState(false);
  const [envoi, setEnvoi] = useState(false);

  // brouillon repris : le fichier n'est plus dans le navigateur, on réécoute celui de la plateforme
  const { data: ecouteBrouillon } = useEcouteMonAppel(!fichier && brouillon?.fichier_present ? brouillon : undefined);
  const sourceEcoute = ecoute ?? ecouteBrouillon ?? null;

  // Reprise d'un brouillon. Le fichier complet est déjà sur la plateforme : il reste l'auto-critique.
  // Sinon l'enregistrement a été coupé (onglet fermé, connexion perdue) : on le reconstitue à partir
  // des morceaux sauvegardés, jusqu'à l'instant de la coupure.
  useEffect(() => {
    if (!brouillon || brouillon.etat !== "brouillon" || brouillonCree.current) return;
    setNature(brouillon.nature);
    setRole(roleDuType(brouillon.type_appel));
    setTypeAppel(brouillon.type_appel);
    setHorsCrm(brouillon.hors_crm);
    brouillonCree.current = { id: brouillon.id, chemin: brouillon.fichier_path ?? "" };
    if (brouillon.fichier_present) {
      setDepot({ etat: "fait", id: brouillon.id });
      setEtape("auto_analyse");
      return;
    }
    setMode("micro");
    setEtape("enregistrement");
    setRecupere("en_cours");
    recupererEnregistrement(brouillon.id, brouillon.fichier_path ?? "")
      .then((f) => {
        setFichier(f);
        setRecupere(f ? "oui" : "perdu");
      })
      .catch(() => setRecupere("perdu"));
  }, [brouillon]);

  // les leads de l'élève (vrai appel)
  useEffect(() => {
    if (nature !== "vrai" || horsCrm) return;
    let annule = false;
    const t = setTimeout(() => {
      chercherMesLeads(rechercheLead)
        .then((l) => !annule && setLeads(l))
        .catch(() => !annule && setLeads([]));
    }, 250);
    return () => {
      annule = true;
      clearTimeout(t);
    };
  }, [nature, horsCrm, rechercheLead]);

  const ouverts = mes?.reglages.types_ouverts ?? [];
  const restants = mes ? envoisRestants(mes) : null;
  const quotaAtteint = !modeEssai() && restants === 0 && !brouillonId;
  // le lead est facultatif pour un vrai appel (retour de Sidali du 06/12)
  const appelComplet = !!nature && !!role && !!typeAppel;
  // vrai appel : le résultat, et l'accord du prospect pour l'enregistrement
  const manque =
    manqueAutoCritique({ reecoute, bien, ameliorer }) ??
    (nature === "vrai" && !resultat ? "Indique le résultat de ton appel." : nature === "vrai" && !informe ? "Confirme l'accord de ton prospect pour l'enregistrement." : null);

  function choisirFichier(f: File | undefined) {
    setErreurFichier(null);
    if (!f) return;
    try {
      verifierFichier(f);
      setFichier(f);
    } catch (e) {
      setFichier(null);
      setErreurFichier(e instanceof Error ? e.message : "Ce fichier ne peut pas être envoyé.");
    }
  }

  const nouvelAppel = (capture: "fichier" | "micro" | "visio") => ({ nature: nature!, typeAppel: typeAppel!, leadId: lead?.id ?? null, horsCrm, capture });

  // « Valider l'enregistrement » : le fichier part sur la plateforme (en brouillon) pendant que
  // l'élève remplit son auto-critique.
  async function validerEnregistrement() {
    if (!fichier || !nature || !typeAppel) return;
    setEtape("auto_analyse");
    setDepot({ etat: "en_cours", pourcent: 0 });
    try {
      const ext = verifierFichier(fichier);
      // fichier déposé : le brouillon est créé ici ; enregistrement : il existe depuis le début
      brouillonCree.current ??= await creerBrouillon(nouvelAppel("fichier"), ext, fichier.name);
      const { id, chemin } = brouillonCree.current;
      await televerser(chemin, fichier, TYPES_MIME_APPEL[ext], (pourcent) => setDepot({ etat: "en_cours", pourcent }));
      effacerMorceaux(id).catch(() => undefined);
      setDepot({ etat: "fait", id });
      qc.invalidateQueries({ queryKey: ["mes-appels"] });
    } catch (e) {
      setDepot({ etat: "erreur", message: e instanceof Error ? e.message : "L'envoi du fichier a échoué." });
    }
  }

  // « Supprimer et recommencer » : l'enregistrement et son brouillon disparaissent.
  async function recommencer() {
    const b = brouillonCree.current;
    brouillonCree.current = null;
    if (b) await supprimerMonAppel(b.id).catch(() => undefined);
    qc.invalidateQueries({ queryKey: ["mes-appels"] });
    setFichier(null);
    setRecupere("non");
    setMode(null);
    setDepot({ etat: "attente" });
    setEtape(brouillonId ? "appel" : "enregistrement");
    if (brouillonId) navigate("/training/role-play/nouvel-appel", { replace: true });
  }

  async function soumettre() {
    if (depot.etat !== "fait") return;
    setEnvoi(true);
    try {
      await soumettreAppel({ id: depot.id, bien: composerPoints(bien), bloque: composerPoints(ameliorer), reecoute, resultat: nature === "vrai" ? resultat : null, prospectInforme: nature === "vrai" ? informe : true });
      qc.invalidateQueries({ queryKey: ["mes-appels"] });
      setEtape("envoye");
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "L'envoi a échoué.");
    } finally {
      setEnvoi(false);
      setConfirmation(false);
    }
  }

  const delai = mes?.reglages.delai_relance_h ?? 24;

  if (etape === "envoye") {
    return (
      <div className="mx-auto max-w-xl space-y-5 py-10 text-center" data-testid="appel-envoye">
        <CheckCircle2 className="mx-auto h-12 w-12 text-emerald-500" />
        <h1 className="text-2xl font-bold">Ton appel est chez ton coach</h1>
        <p className="text-sm text-muted-foreground">
          Il l'écoute et te répond en moins de {delai} heures. Tu recevras une notification sur la plateforme dès que son retour sera prêt.
        </p>
        <div className="flex flex-wrap justify-center gap-2">
          <Button asChild>
            <Link to="/training/role-play/appels">Voir mes appels</Link>
          </Button>
          <Button asChild variant="outline">
            <Link to="/training/role-play">Retour au Rôle-Play</Link>
          </Button>
        </div>
      </div>
    );
  }

  return (
    <div className="mx-auto max-w-2xl space-y-6" data-testid="nouvel-appel">
      <Button asChild variant="ghost" size="sm" className="gap-1.5 text-muted-foreground">
        <Link to="/training/role-play/appels">
          <ArrowLeft className="h-4 w-4" /> Mes appels
        </Link>
      </Button>
      <div>
        <h1 className="text-2xl font-bold">Envoyer un appel</h1>
        <p className="text-sm text-muted-foreground">Ton coach te répondra en moins de {delai} heures.</p>
      </div>

      {/* où on en est */}
      <ol className="flex items-center gap-2 text-xs font-semibold text-muted-foreground" aria-label="Étapes">
        {[
          { cle: "appel", nom: "L'appel" },
          { cle: "enregistrement", nom: "L'enregistrement" },
          { cle: "auto_analyse", nom: "Ton auto-critique" },
        ].map((e, i, toutes) => {
          const rang = toutes.findIndex((x) => x.cle === etape);
          return (
            <li key={e.cle} className={cn("flex items-center gap-2", i === rang && "text-primary", i < rang && "text-foreground")}>
              <span className={cn("flex h-5 w-5 items-center justify-center rounded-full border text-[11px]", i <= rang ? "border-primary bg-primary/15" : "border-border")}>
                {i < rang ? <Check className="h-3 w-3" /> : i + 1}
              </span>
              {e.nom}
              {i < toutes.length - 1 && <span className="mx-1 h-px w-6 bg-border" />}
            </li>
          );
        })}
      </ol>

      {quotaAtteint && (
        <p className="rounded-xl border border-amber-500/40 bg-amber-500/10 p-4 text-sm" data-testid="quota-atteint">
          Tu as déjà envoyé tes {mes?.reglages.quota_semaine} appels de la semaine. Tu pourras en envoyer un nouveau à partir de {jourRemiseAZero(mes?.remise_a_zero)}.
        </p>
      )}

      {etape === "appel" && <EncadreEntrainement quota={mes?.reglages.quota_semaine ?? null} />}

      {/* ─────────────── 1. l'appel ─────────────── */}
      {etape === "appel" && (
        <div className="space-y-6 rounded-xl border border-border bg-card p-5">
          <Question n={1} titre="C'est…">
            <div className="grid gap-2 sm:grid-cols-2">
              {NATURES.map((n) => (
                <Choix
                  key={n.cle}
                  actif={nature === n.cle}
                  testid={`nature-${n.cle}`}
                  onClick={() => {
                    setNature(n.cle);
                    if (n.cle === "roleplay") {
                      setLead(null);
                      setHorsCrm(false);
                    }
                  }}
                >
                  <p className="font-semibold">
                    {n.emoji} {n.nom}
                  </p>
                  <p className="text-xs text-muted-foreground">{n.aide}</p>
                </Choix>
              ))}
            </div>
          </Question>

          <Question n={2} titre="Ton rôle">
            <div className="flex flex-wrap gap-2">
              {ROLES.map((r) => (
                <Choix
                  key={r.cle}
                  actif={role === r.cle}
                  testid={`role-${r.cle}`}
                  onClick={() => {
                    setRole(r.cle);
                    if (typeAppel && roleDuType(typeAppel) !== r.cle) setTypeAppel(null);
                  }}
                >
                  <span className="font-semibold">{r.nom}</span>
                </Choix>
              ))}
            </div>
          </Question>

          {role && (
            <Question n={3} titre="Le type d'appel">
              <div className="flex flex-wrap gap-2">
                {typesDuRole(role).map((t) => {
                  const ouvert = ouverts.includes(t.cle);
                  return (
                    <Choix key={t.cle} actif={typeAppel === t.cle} disabled={!ouvert} onClick={() => setTypeAppel(t.cle)} testid={`type-${t.cle}`}>
                      <span className="font-semibold">{t.nom}</span>
                      {!ouvert && <span className="ml-2 text-xs text-muted-foreground">Bientôt</span>}
                    </Choix>
                  );
                })}
              </div>
            </Question>
          )}

          {nature === "vrai" && (
            <Question n={4} titre="Le lead concerné (facultatif)">
              {lead ? (
                <div className="flex items-center justify-between gap-3 rounded-xl border border-primary bg-primary/10 px-4 py-3 text-sm">
                  <span className="font-semibold">{lead.nom}</span>
                  <Button variant="ghost" size="sm" onClick={() => setLead(null)}>
                    Changer
                  </Button>
                </div>
              ) : (
                <div className="space-y-2">
                  {!horsCrm && (
                    <>
                      <div className="relative">
                        <Search className="pointer-events-none absolute left-3 top-2.5 h-4 w-4 text-muted-foreground" />
                        <Input value={rechercheLead} onChange={(e) => setRechercheLead(e.target.value)} placeholder="Rechercher un de mes leads" className="h-9 pl-9" />
                      </div>
                      {leads.length > 0 ? (
                        <ul className="max-h-44 divide-y divide-border overflow-y-auto rounded-lg border border-border">
                          {leads.map((l) => (
                            <li key={l.id}>
                              <button type="button" className="flex w-full items-center justify-between gap-3 px-3 py-2 text-left text-sm hover:bg-muted/60" onClick={() => setLead(l)}>
                                <span>{l.nom}</span>
                                {l.statut && <span className="text-xs text-muted-foreground">{l.statut.split("_").join(" ")}</span>}
                              </button>
                            </li>
                          ))}
                        </ul>
                      ) : (
                        <p className="text-xs text-muted-foreground">Aucun lead trouvé dans ton CRM.</p>
                      )}
                    </>
                  )}
                  <label className="flex cursor-pointer items-center gap-2 text-sm">
                    <Checkbox checked={horsCrm} onCheckedChange={(v) => setHorsCrm(v === true)} data-testid="hors-crm" /> Mon prospect n'est pas dans le CRM
                  </label>
                </div>
              )}
            </Question>
          )}

          {nature === "vrai" && (
            <p className="rounded-lg border border-amber-500/40 bg-amber-500/10 px-3 py-2.5 text-sm" data-testid="rappel-accord-prospect">
              Au début de l'appel, préviens ton prospect qu'il est enregistré et demande-lui son accord. Sans son accord, tu ne pourras pas l'envoyer à ton coach.
            </p>
          )}

          <div className="flex justify-end">
            <Button size="lg" disabled={!appelComplet || quotaAtteint} onClick={() => setEtape("enregistrement")} data-testid="continuer">
              Continuer
            </Button>
          </div>
        </div>
      )}

      {/* ─────────────── 2. l'enregistrement ─────────────── */}
      {etape === "enregistrement" && (
        <div className="space-y-5 rounded-xl border border-border bg-card p-5">
          <p className="text-sm text-muted-foreground">
            {nomNature(nature)} · {typeAppel ? nomType(typeAppel) : ""}
            {nature !== "vrai" ? "" : lead ? ` · ${lead.nom}` : horsCrm ? " · prospect hors CRM" : ""}
          </p>

          {recupere === "en_cours" && (
            <p className="flex items-center gap-2 text-sm text-muted-foreground" data-testid="recuperation">
              <Loader2 className="h-4 w-4 animate-spin" /> On retrouve ton enregistrement…
            </p>
          )}
          {recupere === "oui" && (
            <p className="rounded-lg border border-emerald-500/40 bg-emerald-500/10 p-3 text-sm" data-testid="enregistrement-retrouve">
              Ton enregistrement a été interrompu, mais il a été retrouvé jusqu'à l'instant de la coupure. Réécoute-le, puis valide-le ou recommence.
            </p>
          )}
          {recupere === "perdu" && (
            <div className="space-y-3 rounded-lg border border-amber-500/40 bg-amber-500/10 p-3 text-sm" data-testid="enregistrement-perdu">
              <p>Cet enregistrement n'a pas pu être retrouvé : rien n'avait encore été sauvegardé.</p>
              <Button size="sm" variant="outline" onClick={recommencer}>
                Recommencer
              </Button>
            </div>
          )}

          {!fichier && recupere === "non" && !mode && (
            <div className="grid gap-2 sm:grid-cols-2" data-testid="choix-mode">
              {nature === "roleplay" && (
                <Choix actif={false} onClick={() => setMode("visio")} testid="mode-visio">
                  <p className="flex items-center gap-2 font-semibold">
                    <Video className="h-4 w-4 text-primary" /> Faire le roleplay en visio
                  </p>
                  <p className="text-xs text-muted-foreground">Avec un autre membre, ici sur la plateforme : vos deux voix sont enregistrées.</p>
                </Choix>
              )}
              <Choix actif={false} onClick={() => setMode("micro")} testid="mode-micro">
                <p className="flex items-center gap-2 font-semibold">
                  <Mic className="h-4 w-4 text-primary" /> Enregistrer maintenant
                </p>
                <p className="text-xs text-muted-foreground">
                  {nature === "vrai" ? "Ton téléphone en haut-parleur, cet appareil enregistre les deux voix." : "Vous êtes dans la même pièce : le micro de cet appareil vous enregistre."}
                </p>
              </Choix>
              <Choix actif={false} onClick={() => setMode("fichier")} testid="mode-fichier">
                <p className="flex items-center gap-2 font-semibold">
                  <Upload className="h-4 w-4 text-primary" /> Déposer un fichier
                </p>
                <p className="text-xs text-muted-foreground">Un appel déjà enregistré ailleurs : téléphone, WhatsApp, visio.</p>
              </Choix>
            </div>
          )}

          {!fichier && recupere === "non" && mode === "micro" && (
            <>
              <EnregistreurAppel
                vraiAppel={nature === "vrai"}
                onDemarrer={async (format) => {
                  brouillonCree.current = await creerBrouillon(nouvelAppel("micro"), format.ext, null);
                  qc.invalidateQueries({ queryKey: ["mes-appels"] });
                }}
                onMorceau={(morceau, n) => (brouillonCree.current ? sauverMorceau(brouillonCree.current.id, n, morceau) : Promise.resolve())}
                onTermine={setFichier}
              />
              {!brouillonCree.current && (
                <Button variant="ghost" size="sm" className="text-muted-foreground" onClick={() => setMode(null)}>
                  ← Déposer plutôt un fichier
                </Button>
              )}
            </>
          )}

          {!fichier && recupere === "non" && mode === "visio" && (
            <SalleVisio
              code={codeSalle}
              role="hote"
              nom={prenom(profile?.full_name) || "Toi"}
              enregistrement={{
                onDemarrer: async (format) => {
                  brouillonCree.current = await creerBrouillon(nouvelAppel("visio"), format.ext, null);
                  qc.invalidateQueries({ queryKey: ["mes-appels"] });
                },
                onMorceau: (morceau, n) => (brouillonCree.current ? sauverMorceau(brouillonCree.current.id, n, morceau) : Promise.resolve()),
                onTermine: setFichier,
              }}
              onQuitte={() => setMode(null)}
            />
          )}

          {fichier || recupere !== "non" || mode !== "fichier" ? null : (
            <>
              <button
                type="button"
                onClick={() => champFichier.current?.click()}
                onDragOver={(e) => e.preventDefault()}
                onDrop={(e) => {
                  e.preventDefault();
                  choisirFichier(e.dataTransfer.files?.[0]);
                }}
                className="flex w-full flex-col items-center gap-2 rounded-xl border-2 border-dashed border-border px-6 py-10 text-center transition-colors hover:border-primary/60"
                data-testid="zone-depot"
              >
                <Upload className="h-7 w-7 text-muted-foreground" />
                <span className="font-semibold">Dépose ton enregistrement</span>
                <span className="text-xs text-muted-foreground">Clique ou glisse un fichier ici · {FORMATS_ACCEPTES} · 500 Mo au maximum</span>
              </button>
              <input
                ref={champFichier}
                type="file"
                className="hidden"
                accept={EXTENSIONS_APPEL.map((e) => `.${e}`).join(",") + ",audio/*,video/*"}
                onChange={(e) => choisirFichier(e.target.files?.[0])}
                data-testid="champ-fichier"
              />
              {erreurFichier && (
                <p className="rounded-lg border border-red-500/40 bg-red-500/10 p-3 text-sm" role="alert" data-testid="erreur-fichier">
                  {erreurFichier}
                </p>
              )}
              <Button variant="ghost" size="sm" className="text-muted-foreground" onClick={() => setMode(null)}>
                ← Enregistrer plutôt maintenant
              </Button>
            </>
          )}

          {fichier && (
            <div className="space-y-4" data-testid="reecoute">
              <div className="flex items-center gap-3 rounded-xl border border-border px-4 py-3">
                <FileAudio className="h-5 w-5 shrink-0 text-primary" />
                <div className="min-w-0 flex-1">
                  <p className="truncate text-sm font-semibold">{fichier.name}</p>
                  <p className="text-xs text-muted-foreground">{taille(fichier.size)}</p>
                </div>
              </div>
              <div>
                <p className="mb-1.5 text-sm font-semibold">Vérifie ton enregistrement</p>
                {ecoute && <LecteurAppel src={ecoute} />}
                <p className="mt-1.5 text-xs text-muted-foreground">
                  Si le lecteur reste muet, ton navigateur ne sait pas lire ce format : tu peux quand même l'envoyer, il sera converti à la réception.
                </p>
              </div>
              <div className="flex flex-wrap justify-between gap-2">
                <Button variant="outline" className="gap-2" onClick={() => (brouillonCree.current ? recommencer() : setFichier(null))} data-testid="supprimer-recommencer">
                  <Trash2 className="h-4 w-4" /> Supprimer et recommencer
                </Button>
                <Button size="lg" onClick={validerEnregistrement} data-testid="valider-enregistrement">
                  Valider l'enregistrement
                </Button>
              </div>
            </div>
          )}

          {!brouillonCree.current && (
            <Button variant="ghost" size="sm" className="text-muted-foreground" onClick={() => setEtape("appel")}>
              ← Modifier les informations de l'appel
            </Button>
          )}
        </div>
      )}

      {/* ─────────────── 3. l'auto-critique ─────────────── */}
      {etape === "auto_analyse" && (
        <div className="space-y-5 rounded-xl border border-border bg-card p-5" data-testid="auto-analyse">
          <div>
            <h2 className="text-lg font-bold">Ton auto-critique</h2>
            <p className="text-sm text-muted-foreground">Réécoute-toi et juge ton appel toi-même, avant de lire le retour de ton coach. C'est là que tu progresses le plus vite.</p>
          </div>

          <div className="space-y-3 rounded-lg border border-border p-3.5">
            {sourceEcoute && <LecteurAppel src={sourceEcoute} />}
            <label className="flex cursor-pointer items-start gap-2 text-sm">
              <Checkbox checked={reecoute} onCheckedChange={(v) => setReecoute(v === true)} className="mt-0.5" data-testid="auto-reecoute" />
              <span className="font-medium">
                J'ai réécouté mon appel en entier. <span className="text-red-500">*</span>
              </span>
            </label>
          </div>

          <DeuxPoints
            titre="2 points bien faits"
            aide="Parle d'un moment précis de l'appel."
            exemples={["Ex. : j'ai creusé pourquoi il veut changer de travail.", "Ex. : j'ai proposé une fourchette quand il a hésité sur le budget."]}
            valeurs={bien}
            onChange={setBien}
            testid="auto-bien"
          />
          <DeuxPoints
            titre="2 points à améliorer"
            aide="Dis ce qui s'est passé, et ce que tu feras la prochaine fois."
            exemples={["Ex. : j'ai trop expliqué la conférence, je poserai une question plus tôt.", "Ex. : je lui ai coupé la parole deux fois, je laisserai un silence."]}
            valeurs={ameliorer}
            onChange={setAmeliorer}
            testid="auto-ameliorer"
          />

          {nature === "vrai" && (
            <>
              <div className="space-y-2">
                <p className="text-sm font-semibold">
                  Résultat de l'appel <span className="text-red-500">*</span>
                </p>
                <div className="flex flex-wrap gap-2">
                  {RESULTATS.map((r) => (
                    <Choix key={r.cle} actif={resultat === r.cle} onClick={() => setResultat(r.cle)} testid={`resultat-${r.cle}`}>
                      <span className="font-semibold">{r.nom}</span>
                    </Choix>
                  ))}
                </div>
              </div>
              <label className="flex cursor-pointer items-start gap-2 text-sm">
                <Checkbox checked={informe} onCheckedChange={(v) => setInforme(v === true)} className="mt-0.5" data-testid="prospect-informe" />
                <span>
                  J'ai prévenu mon prospect que l'appel est enregistré et il a donné son accord. <span className="text-red-500">*</span>
                </span>
              </label>
            </>
          )}

          <div className="rounded-lg border border-border px-3 py-2.5 text-sm" aria-live="polite" data-testid="etat-depot">
            {depot.etat === "en_cours" && (
              <div className="space-y-1.5">
                <p className="flex items-center gap-2 text-muted-foreground">
                  <Loader2 className="h-4 w-4 animate-spin" /> Ton enregistrement arrive sur la plateforme… {depot.pourcent} %
                </p>
                <div className="h-1.5 overflow-hidden rounded-full bg-muted">
                  <div className="h-full bg-primary transition-all" style={{ width: `${depot.pourcent}%` }} />
                </div>
              </div>
            )}
            {depot.etat === "fait" && (
              <p className="flex items-center gap-2 text-emerald-700 dark:text-emerald-300">
                <CheckCircle2 className="h-4 w-4" /> Ton enregistrement est bien arrivé sur la plateforme.
              </p>
            )}
            {depot.etat === "erreur" && (
              <div className="space-y-2">
                <p className="text-red-700 dark:text-red-300">{depot.message}</p>
                <Button size="sm" variant="outline" onClick={validerEnregistrement} disabled={!fichier}>
                  Réessayer l'envoi du fichier
                </Button>
              </div>
            )}
          </div>

          <div className="flex flex-wrap justify-between gap-2">
            <Button variant="ghost" className="gap-2 text-muted-foreground" onClick={recommencer} disabled={depot.etat === "en_cours" || envoi}>
              <Trash2 className="h-4 w-4" /> Supprimer et recommencer
            </Button>
            <Button size="lg" disabled={!!manque || depot.etat !== "fait" || envoi} onClick={() => setConfirmation(true)} data-testid="envoyer-au-coach">
              Envoyer à mon coach
            </Button>
          </div>
          {manque && (
            <p className="text-right text-xs text-muted-foreground" data-testid="ce-qui-manque">
              {manque}
            </p>
          )}
        </div>
      )}

      <AlertDialog open={confirmation} onOpenChange={(o) => !envoi && setConfirmation(o)}>
        <AlertDialogContent data-testid="confirmation-envoi">
          <AlertDialogHeader>
            <AlertDialogTitle>Êtes-vous sûr de vouloir soumettre cet enregistrement au coach ?</AlertDialogTitle>
            <AlertDialogDescription>Une fois envoyé, l'appel ne peut plus être modifié ni supprimé.</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={envoi}>Annuler</AlertDialogCancel>
            <AlertDialogAction
              disabled={envoi}
              onClick={(e) => {
                e.preventDefault();
                soumettre();
              }}
              data-testid="oui-soumettre"
            >
              {envoi && <Loader2 className="mr-2 h-4 w-4 animate-spin" />} Oui, soumettre
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
