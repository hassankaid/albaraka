// « Mon agenda » — moteur de rendez-vous interne (28/11/2026).
//
// Chaque closer connecte SON agenda personnel (Gmail perso…) : pas de Google
// Workspace chez Al Baraka. La connexion sert à deux choses :
//   1. ses rendez-vous perso bloquent les créneaux proposés aux prospects
//      (les agendas cochés « bloque mes créneaux ») ;
//   2. chaque rendez-vous pris s'inscrit dans son agenda.
// Le jeton Google reste côté serveur (Supabase Vault) : cette page ne voit que
// l'e-mail du compte, l'état et la liste des agendas.
import { useCallback, useEffect, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/hooks/useAuth";
import { useToast } from "@/hooks/use-toast";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Switch } from "@/components/ui/switch";
import { formatDateTime } from "@/lib/formatDate";
import { CalendarCheck, CalendarX, Loader2, RefreshCw, Unplug } from "lucide-react";
import HorairesEditeur from "@/components/agenda/HorairesEditeur";

type Connexion = {
  id: string;
  fournisseur: "google" | "microsoft";
  compte_email: string;
  statut: "ok" | "erreur" | "deconnectee";
  derniere_erreur: string | null;
  derniere_lecture: string | null;
  created_at: string;
};
type Calendrier = { connexion_id: string; calendrier_id: string; nom: string; bloque: boolean };

const MESSAGES_RETOUR: Record<string, { titre: string; texte: string; ok?: boolean }> = {
  ok: { titre: "Agenda connecté", texte: "Tes rendez-vous perso bloqueront désormais tes créneaux.", ok: true },
  refus: { titre: "Connexion annulée", texte: "Tu as refusé l'accès dans Google. Rien n'a été enregistré." },
  portees: {
    titre: "Accès incomplet",
    texte: "Il faut cocher toutes les cases demandées par Google (« Tout sélectionner »). Recommence la connexion.",
  },
  erreur: { titre: "La connexion n'a pas abouti", texte: "Recommence dans un instant. Si ça se reproduit, préviens Hassan." },
};

async function appeler(body: Record<string, unknown>) {
  const { data, error } = await supabase.functions.invoke("agenda-connexion", { body });
  if (error) {
    const detail = await (error as { context?: Response }).context?.json?.().catch(() => null);
    throw new Error(detail?.message ?? detail?.error ?? error.message);
  }
  return data;
}

export default function MonAgenda() {
  const { user } = useAuth();
  const { toast } = useToast();
  const [params, setParams] = useSearchParams();
  const [connexions, setConnexions] = useState<Connexion[]>([]);
  const [calendriers, setCalendriers] = useState<Calendrier[]>([]);
  const [agendas, setAgendas] = useState<string[]>([]);
  const [estHote, setEstHote] = useState(false);
  const [chargement, setChargement] = useState(true);
  const [occupe, setOccupe] = useState<string | null>(null);
  const [retour] = useState(() => params.get("connexion"));

  useEffect(() => {
    if (params.get("connexion")) setParams({}, { replace: true });
  }, [params, setParams]);

  const charger = useCallback(async () => {
    if (!user) return;
    setChargement(true);
    const { data: cx } = await supabase
      .from("agenda_connexions" as never)
      .select("id, fournisseur, compte_email, statut, derniere_erreur, derniere_lecture, created_at")
      .eq("hote_id", user.id)
      .order("created_at");
    const liste = (cx ?? []) as unknown as Connexion[];
    setConnexions(liste);
    if (liste.length) {
      const { data: cals } = await supabase
        .from("agenda_connexion_calendriers" as never)
        .select("connexion_id, calendrier_id, nom, bloque")
        .in("connexion_id", liste.map((c) => c.id))
        .order("nom");
      setCalendriers((cals ?? []) as unknown as Calendrier[]);
    } else setCalendriers([]);
    const { data: ev } = await supabase
      .from("agenda_evenement_hotes" as never)
      .select("actif, agenda_evenements(nom)")
      .eq("hote_id", user.id);
    const { data: h } = await supabase.from("agenda_hotes" as never).select("hote_id").eq("hote_id", user.id).maybeSingle();
    setEstHote(!!h);
    setAgendas(((ev ?? []) as unknown as { actif: boolean; agenda_evenements: { nom: string } | null }[])
      .filter((x) => x.actif && x.agenda_evenements).map((x) => x.agenda_evenements!.nom));
    setChargement(false);
  }, [user]);

  useEffect(() => { charger(); }, [charger]);

  async function connecter(fournisseur: "google" | "microsoft" = "google") {
    setOccupe(`connecter:${fournisseur}`);
    try {
      const { url } = await appeler({ action: "demarrer", fournisseur });
      window.location.href = url;
    } catch (e) {
      setOccupe(null);
      const m = (e as Error).message;
      toast({
        title: "Impossible de démarrer la connexion",
        description: m === "pas_hote" ? "Ton compte ne reçoit pas de rendez-vous."
          : m === "fournisseur_indisponible" ? "La connexion Outlook / Hotmail ouvre très bientôt." : m,
        variant: "destructive",
      });
    }
  }

  async function action(nom: "tester" | "rafraichir_calendriers" | "deconnecter", c: Connexion) {
    if (nom === "deconnecter" && !window.confirm(`Déconnecter ${c.compte_email} ? Tes rendez-vous perso ne bloqueront plus tes créneaux.`)) return;
    setOccupe(`${nom}:${c.id}`);
    try {
      const r = await appeler({ action: nom, connexion_id: c.id });
      if (nom === "tester") {
        toast({ title: "Lecture réussie", description: `${r.agendas_lus} agenda(s) lu(s) · ${r.creneaux_occupes_7j} créneau(x) occupé(s) dans les 7 prochains jours.` });
      } else if (nom === "rafraichir_calendriers") {
        toast({ title: "Liste mise à jour", description: `${r.calendriers} agenda(s) trouvé(s).` });
      } else toast({ title: "Agenda déconnecté" });
    } catch (e) {
      const m = (e as Error).message;
      toast({
        title: "Échec",
        description: m === "a_reconnecter" ? "Google a retiré l'accès : reconnecte ton agenda." : m,
        variant: "destructive",
      });
    } finally {
      setOccupe(null);
      charger();
    }
  }

  async function basculer(cal: Calendrier, bloque: boolean) {
    setCalendriers((cs) => cs.map((x) => (x.connexion_id === cal.connexion_id && x.calendrier_id === cal.calendrier_id ? { ...x, bloque } : x)));
    const { error } = await supabase
      .from("agenda_connexion_calendriers" as never)
      .update({ bloque } as never)
      .eq("connexion_id", cal.connexion_id)
      .eq("calendrier_id", cal.calendrier_id);
    if (error) {
      toast({ title: "Non enregistré", description: error.message, variant: "destructive" });
      charger();
    }
  }

  const msg = retour ? MESSAGES_RETOUR[retour] ?? MESSAGES_RETOUR.erreur : null;

  const carteConnexion = (
    <Card>
      <CardHeader className="pb-3">
        <CardTitle className="text-base">{connexions.length ? "Ajouter un autre compte" : "Connecter mon agenda"}</CardTitle>
        <CardDescription>
          Pour le moment, seul Google Agenda peut être connecté : ton adresse Gmail et l'agenda qui va avec. Si Google
          affiche « Google n'a pas validé cette application », c'est normal (notre application est en cours de validation) :
          clique sur « Paramètres avancés » puis « Accéder à albarakaecosysteme.com (non sécurisé) ». Ensuite, coche
          « Tout sélectionner » et clique sur « Continuer ».
        </CardDescription>
      </CardHeader>
      <CardContent className="flex flex-wrap gap-2">
        <Button onClick={() => connecter("google")} disabled={!!occupe}>
          {occupe === "connecter:google" && <Loader2 className="mr-1 h-4 w-4 animate-spin" />}
          Connecter Google Agenda
        </Button>
        {/* Outlook / Hotmail : prêt côté code, en attente de l'inscription Azure (28/11/2026). */}
        <Button variant="outline" disabled title="La connexion Outlook / Hotmail ouvre bientôt">
          Outlook / Hotmail (bientôt)
        </Button>
      </CardContent>
    </Card>
  );

  return (
    <div className="mx-auto max-w-3xl space-y-6 p-4 md:p-6">
      <div>
        <h1 className="text-2xl font-semibold">Mon agenda</h1>
        <p className="mt-1 text-sm text-muted-foreground">
          Connecte ton agenda personnel : tes rendez-vous perso bloquent les créneaux proposés aux prospects, et chaque
          rendez-vous pris s'y inscrit automatiquement. La synchronisation marche dans les deux sens : si tu déplaces ou
          supprimes un rendez-vous dans ton agenda, la plateforme suit (et prévient le prospect) dans les 5 minutes.
        </p>
      </div>

      {msg && (
        <Alert variant={msg.ok ? "default" : "destructive"}>
          {msg.ok ? <CalendarCheck className="h-4 w-4" /> : <CalendarX className="h-4 w-4" />}
          <AlertTitle>{msg.titre}</AlertTitle>
          <AlertDescription>{msg.texte}</AlertDescription>
        </Alert>
      )}

      {agendas.length > 0 && (
        <p className="text-sm text-muted-foreground">
          Tu reçois les rendez-vous de : <span className="font-medium text-foreground">{agendas.join(", ")}</span>
        </p>
      )}

      {chargement ? (
        <div className="flex items-center gap-2 text-sm text-muted-foreground"><Loader2 className="h-4 w-4 animate-spin" /> Chargement…</div>
      ) : (
        <>
          {connexions.map((c) => {
            const cals = calendriers.filter((x) => x.connexion_id === c.id);
            return (
              <Card key={c.id}>
                <CardHeader className="pb-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <CardTitle className="text-base">{c.fournisseur === "google" ? "Google Agenda" : "Outlook"} · {c.compte_email}</CardTitle>
                    {c.statut === "ok" ? <Badge className="bg-emerald-600">Connecté</Badge> : <Badge variant="destructive">À reconnecter</Badge>}
                  </div>
                  <CardDescription>
                    {c.derniere_erreur ?? (c.derniere_lecture ? `Dernière lecture : ${formatDateTime(c.derniere_lecture)}` : `Connecté le ${formatDateTime(c.created_at)}`)}
                  </CardDescription>
                </CardHeader>
                <CardContent className="space-y-4">
                  <div>
                    <div className="mb-2 text-sm font-medium">Agendas qui bloquent mes créneaux</div>
                    <div className="space-y-2">
                      {cals.map((cal) => (
                        <label key={cal.calendrier_id} className="flex items-center justify-between gap-3 rounded-md border p-2 text-sm">
                          <span className="truncate">{cal.nom}</span>
                          <Switch checked={cal.bloque} onCheckedChange={(v) => basculer(cal, v)} />
                        </label>
                      ))}
                      {!cals.length && <p className="text-sm text-muted-foreground">Aucun agenda trouvé.</p>}
                    </div>
                  </div>
                  <div className="flex flex-wrap gap-2">
                    {c.statut !== "ok" && (
                      <Button size="sm" onClick={() => connecter(c.fournisseur)} disabled={!!occupe}>Reconnecter</Button>
                    )}
                    <Button size="sm" variant="outline" onClick={() => action("tester", c)} disabled={!!occupe}>
                      {occupe === `tester:${c.id}` ? <Loader2 className="mr-1 h-4 w-4 animate-spin" /> : <CalendarCheck className="mr-1 h-4 w-4" />}
                      Tester la lecture
                    </Button>
                    <Button size="sm" variant="outline" onClick={() => action("rafraichir_calendriers", c)} disabled={!!occupe}>
                      <RefreshCw className="mr-1 h-4 w-4" /> Actualiser la liste
                    </Button>
                    <Button size="sm" variant="ghost" className="text-destructive" onClick={() => action("deconnecter", c)} disabled={!!occupe}>
                      <Unplug className="mr-1 h-4 w-4" /> Déconnecter
                    </Button>
                  </div>
                </CardContent>
              </Card>
            );
          })}

          {/* Pas encore d'agenda relié : le bouton de connexion passe AVANT les horaires (sinon il est tout en bas, sous la grille). */}
          {!connexions.length && carteConnexion}

          {estHote && user && (
            <Card>
              <CardHeader className="pb-3">
                <CardTitle className="text-base">Mes horaires</CardTitle>
                <CardDescription>Les créneaux proposés aux prospects suivent ces horaires, moins tes rendez-vous perso et ceux déjà pris.</CardDescription>
              </CardHeader>
              <CardContent><HorairesEditeur hoteId={user.id} /></CardContent>
            </Card>
          )}

          {!!connexions.length && carteConnexion}
        </>
      )}
    </div>
  );
}
