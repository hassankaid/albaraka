// Planning — vue agenda du moteur de rendez-vous interne (28/11/2026).
//
// Semaine (une personne) ou Jour (une colonne par personne ; le CEO voit toute
// l'équipe, un closer se voit lui-même). On y voit, à l'heure de Paris :
//   - les horaires de chacun (fond vert pâle) ;
//   - ses occupations perso lues dans Google / Outlook (gris, « Occupé » : le
//     détail n'est jamais lu) ;
//   - les rendez-vous du moteur (couleur de l'agenda) — clic : fiche et actions ;
//     glisser-déposer : déplacer (le prospect est prévenu) ;
//   - les calls encore réservés par Calendly pendant la transition (contour).
// Clic sur un moment libre : réserver pour un prospect chez cette personne.
// Rafraîchi toutes les minutes (la synchro avec les agendas perso tourne toutes les 5 min).
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { PhoneInputField, isValidPhoneNumber } from "@/components/ui/PhoneInputField";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/hooks/useAuth";
import { useToast } from "@/hooks/use-toast";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Sheet, SheetContent, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import ActionsRdvAgenda from "@/components/agenda/ActionsRdvAgenda";
import { ChevronLeft, ChevronRight, Loader2, Phone, RefreshCw, Video } from "lucide-react";

const PARIS = "Europe/Paris";
const PX_MIN = 1.5; // hauteur d'une minute (1 h = 90 px : un rendez-vous de 20 min reste lisible)
const PAS_DEPOT = 5; // minutes

type Hote = { hote_id: string; nom_affiche: string; agenda_lisible: boolean };
type RdvVue = {
  id: string; hote_id: string; debut: string; fin: string; prenom: string; nom: string | null; email: string; telephone: string | null;
  call_id: string | null; visio_url: string | null; origine: string; agenda: { cle: string; nom: string } | null;
};
type CallVue = { id: string; assigned_to: string; scheduled_at: string; duration_minutes: number | null; raw_full_name: string | null; raw_phone: string | null; event_type: string | null };
type Plage = { hote_id: string; debut: string; fin: string };
type Vue = { hotes: Hote[]; rdvs: RdvVue[]; calls: CallVue[]; dispos: Plage[]; occupe: Plage[] };

// ── Heure de Paris, sans bibliothèque ─────────────────────────────────────
const fmt = (o: Intl.DateTimeFormatOptions) => new Intl.DateTimeFormat("fr-FR", { timeZone: PARIS, ...o });
const jourParis = (ms: number) => new Intl.DateTimeFormat("en-CA", { timeZone: PARIS, year: "numeric", month: "2-digit", day: "2-digit" }).format(ms);
const minutesParis = (ms: number) => {
  const [h, m] = fmt({ hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).format(ms).split(":").map(Number);
  return h * 60 + m;
};
/** Instant UTC d'une date (AAAA-MM-JJ) et d'une heure (minutes) à Paris. */
function instantParis(date: string, minutes: number): number {
  const [a, mo, j] = date.split("-").map(Number);
  const naif = Date.UTC(a, mo - 1, j, 0, 0) + minutes * 60000;
  const decal = (t: number) => {
    const p = Object.fromEntries(new Intl.DateTimeFormat("en-US", { timeZone: PARIS, hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit" }).formatToParts(t).map((x) => [x.type, x.value]));
    return Date.UTC(+p.year, +p.month - 1, +p.day, +p.hour, +p.minute) - Math.floor(t / 60000) * 60000;
  };
  let t = naif - decal(naif);
  t = naif - decal(t);
  return t;
}
const ajouterJours = (date: string, n: number) => {
  const [a, m, j] = date.split("-").map(Number);
  return new Date(Date.UTC(a, m - 1, j + n)).toISOString().slice(0, 10);
};
const lundi = (date: string) => {
  const [a, m, j] = date.split("-").map(Number);
  const d = new Date(Date.UTC(a, m - 1, j)).getUTCDay();
  return ajouterJours(date, -((d + 6) % 7));
};

const PALETTE = ["#C9A04E", "#2F6B4A", "#5B4A8A", "#B5573A", "#23497E", "#8E2457", "#1F7A7A", "#7A5410"];
const couleur = (cle?: string | null) => PALETTE[[...(cle ?? "x")].reduce((a, c) => a + c.charCodeAt(0), 0) % PALETTE.length];

async function appeler(body: Record<string, unknown>) {
  const { data, error } = await supabase.functions.invoke("agenda-equipe", { body });
  if (error) {
    const d = await (error as { context?: Response }).context?.json?.().catch(() => null);
    throw new Error(d?.error ?? error.message);
  }
  return data;
}

const MESSAGES: Record<string, string> = {
  creneau_pris: "Ce moment chevauche un autre rendez-vous de cette personne.",
  creneau_invalide: "On ne peut pas déplacer un rendez-vous dans le passé.",
  deja_annule: "Ce rendez-vous a déjà été annulé ou déplacé.",
};

export default function Planning() {
  const { user, profile } = useAuth();
  const { toast } = useToast();
  const ceo = (profile as { role?: string } | null)?.role === "ceo";
  const [mode, setMode] = useState<"semaine" | "jour">(ceo ? "jour" : "semaine");
  const [ref, setRef] = useState(() => jourParis(Date.now()));
  const [filtre, setFiltre] = useState<string>("");
  const [vue, setVue] = useState<Vue | null>(null);
  const [chargement, setChargement] = useState(false);
  const [choisi, setChoisi] = useState<RdvVue | null>(null);
  const [nouveau, setNouveau] = useState<{ hote: Hote; date: string; minutes: number } | null>(null);
  const glisse = useRef<RdvVue | null>(null);

  const jours = useMemo(() => (mode === "semaine" ? Array.from({ length: 7 }, (_, i) => ajouterJours(lundi(ref), i)) : [ref]), [mode, ref]);

  const charger = useCallback(async () => {
    setChargement(true);
    try {
      const du = instantParis(jours[0], 0), au = instantParis(ajouterJours(jours[jours.length - 1], 1), 0);
      const v = (await appeler({ action: "vue", du: new Date(du).toISOString(), au: new Date(au).toISOString()})) as Vue;
      setVue(v);
      if (mode === "semaine" && !filtre && v.hotes.length) setFiltre(v.hotes.some((h) => h.hote_id === user?.id) ? user!.id : v.hotes[0].hote_id);
    } catch (e) {
      toast({ title: "Planning indisponible", description: (e as Error).message, variant: "destructive" });
    } finally {
      setChargement(false);
    }
  }, [jours, mode, filtre, user, toast]);

  useEffect(() => { charger(); }, [charger]);
  useEffect(() => { const t = setInterval(charger, 60_000); return () => clearInterval(t); }, [charger]);

  // Colonnes : en semaine, les jours d'une personne ; en jour, une colonne par personne.
  const hotesVisibles = useMemo(() => (vue?.hotes ?? []).filter((h) => mode === "jour" || !filtre || h.hote_id === filtre), [vue, mode, filtre]);
  const colonnes = useMemo(
    () => (mode === "semaine" ? jours.map((d) => ({ cle: d, date: d, hote: hotesVisibles[0] })) : hotesVisibles.map((h) => ({ cle: h.hote_id, date: jours[0], hote: h }))),
    [mode, jours, hotesVisibles],
  );

  // Amplitude horaire affichée : des horaires et rendez-vous de la période, 08:00-21:00 au minimum.
  const [debutJ, finJ] = useMemo(() => {
    let a = 8 * 60, b = 21 * 60;
    for (const x of [...(vue?.dispos ?? []), ...(vue?.rdvs ?? [])]) { a = Math.min(a, minutesParis(Date.parse(x.debut))); b = Math.max(b, minutesParis(Date.parse(x.fin)) || 24 * 60); }
    return [Math.floor(a / 60) * 60, Math.min(24 * 60, Math.ceil(b / 60) * 60)];
  }, [vue]);

  const dans = (x: { debut: string; fin?: string }, date: string) => jourParis(Date.parse(x.debut)) === date;
  const style = (debut: string, fin: string): React.CSSProperties => {
    const a = Math.max(debutJ, minutesParis(Date.parse(debut))), b = Math.min(finJ, minutesParis(Date.parse(fin)) || 24 * 60);
    return { position: "absolute", top: (a - debutJ) * PX_MIN, height: Math.max(14, (b - a) * PX_MIN), left: 2, right: 2 };
  };

  async function deposer(e: React.DragEvent, date: string, hote: Hote) {
    e.preventDefault();
    const r = glisse.current;
    glisse.current = null;
    if (!r) return;
    if (r.hote_id !== hote.hote_id) return toast({ title: "Pour confier ce rendez-vous à quelqu'un d'autre, ouvre-le et utilise « Réattribuer »." });
    const y = e.clientY - (e.currentTarget as HTMLElement).getBoundingClientRect().top;
    const minutes = Math.round((debutJ + y / PX_MIN) / PAS_DEPOT) * PAS_DEPOT;
    const debut = instantParis(date, minutes);
    if (Math.abs(debut - Date.parse(r.debut)) < 60_000) return;
    const quand = `${fmt({ weekday: "long", day: "numeric", month: "long" }).format(debut)} à ${fmt({ hour: "2-digit", minute: "2-digit" }).format(debut)}`;
    if (!window.confirm(`Déplacer le rendez-vous de ${r.prenom} au ${quand} ? Le prospect sera prévenu par e-mail.`)) return;
    try {
      await appeler({ action: "deplacer_libre", rdv_id: r.id, debut: new Date(debut).toISOString() });
      toast({ title: "Rendez-vous déplacé", description: quand });
      charger();
    } catch (err) {
      toast({ title: "Déplacement refusé", description: MESSAGES[(err as Error).message] ?? (err as Error).message, variant: "destructive" });
    }
  }

  const titre = mode === "semaine"
    ? `Semaine du ${fmt({ day: "numeric", month: "long" }).format(instantParis(jours[0], 720))}`
    : fmt({ weekday: "long", day: "numeric", month: "long" }).format(instantParis(ref, 720));

  return (
    <div className="space-y-4 p-4 md:p-6">
      <div className="flex flex-wrap items-center gap-2">
        <h1 className="mr-2 text-2xl font-semibold">Planning</h1>
        <Button size="icon" variant="outline" onClick={() => setRef(ajouterJours(ref, mode === "semaine" ? -7 : -1))}><ChevronLeft className="h-4 w-4" /></Button>
        <Button size="sm" variant="outline" onClick={() => setRef(jourParis(Date.now()))}>Aujourd'hui</Button>
        <Button size="icon" variant="outline" onClick={() => setRef(ajouterJours(ref, mode === "semaine" ? 7 : 1))}><ChevronRight className="h-4 w-4" /></Button>
        <span className="font-medium">{titre.charAt(0).toUpperCase() + titre.slice(1)}</span>
        <div className="ml-auto flex flex-wrap items-center gap-2">
          <Button size="sm" variant={mode === "jour" ? "default" : "outline"} onClick={() => setMode("jour")}>Jour{ceo ? " · équipe" : ""}</Button>
          <Button size="sm" variant={mode === "semaine" ? "default" : "outline"} onClick={() => setMode("semaine")}>Semaine</Button>
          {mode === "semaine" && (vue?.hotes.length ?? 0) > 1 && (
            <select className="h-9 rounded-md border bg-background px-2 text-sm" value={filtre} onChange={(e) => setFiltre(e.target.value)}>
              {vue!.hotes.map((h) => <option key={h.hote_id} value={h.hote_id}>{h.nom_affiche}</option>)}
            </select>
          )}
          <Button size="icon" variant="ghost" onClick={charger} disabled={chargement}>{chargement ? <Loader2 className="h-4 w-4 animate-spin" /> : <RefreshCw className="h-4 w-4" />}</Button>
        </div>
      </div>

      <div className="flex flex-wrap gap-3 text-xs text-muted-foreground">
        <span className="flex items-center gap-1"><i className="inline-block h-3 w-3 rounded-sm bg-emerald-500/15 ring-1 ring-emerald-600/30" /> Horaires</span>
        <span className="flex items-center gap-1"><i className="inline-block h-3 w-3 rounded-sm bg-muted-foreground/25" /> Occupé (agenda perso)</span>
        <span className="flex items-center gap-1"><i className="inline-block h-3 w-3 rounded-sm" style={{ background: PALETTE[0] }} /> Rendez-vous (glisser pour déplacer)</span>
        <span className="flex items-center gap-1"><i className="inline-block h-3 w-3 rounded-sm border-2 border-dashed border-sky-500" /> Call Calendly</span>
        <span>Heure de Paris · clic sur un moment libre : réserver</span>
      </div>

      {vue && !vue.hotes.length && <p className="text-sm text-muted-foreground">Aucune personne ne reçoit de rendez-vous pour l'instant.</p>}

      {!!colonnes.length && (
        <div className="overflow-x-auto rounded-md border">
          <div className="flex min-w-max">
            {/* Axe des heures */}
            <div className="sticky left-0 z-20 w-12 shrink-0 bg-background">
              <div className="h-12 border-b" />
              <div className="relative" style={{ height: (finJ - debutJ) * PX_MIN }}>
                {Array.from({ length: (finJ - debutJ) / 60 }, (_, i) => (
                  <div key={i} className="absolute right-1 -translate-y-2 text-[11px] text-muted-foreground" style={{ top: i * 60 * PX_MIN }}>{String((debutJ / 60 + i) % 24).padStart(2, "0")}:00</div>
                ))}
              </div>
            </div>

            {colonnes.map((c) => {
              const h = c.hote;
              if (!h) return null;
              const aujourdhui = c.date === jourParis(Date.now());
              return (
                <div key={c.cle} className="w-44 shrink-0 border-l md:w-48">
                  <div className={`flex h-12 flex-col justify-center border-b px-2 text-sm ${aujourdhui ? "bg-amber-500/10" : ""}`}>
                    <span className="truncate font-medium capitalize">{mode === "semaine" ? fmt({ weekday: "short", day: "numeric" }).format(instantParis(c.date, 720)) : h.nom_affiche}</span>
                    {!h.agenda_lisible && <span className="text-[11px] text-destructive">agenda perso illisible</span>}
                  </div>
                  <div
                    className="relative cursor-crosshair"
                    style={{ height: (finJ - debutJ) * PX_MIN, backgroundImage: `repeating-linear-gradient(to bottom, transparent 0, transparent ${60 * PX_MIN - 1}px, hsl(var(--border)) ${60 * PX_MIN - 1}px, hsl(var(--border)) ${60 * PX_MIN}px)` }}
                    onDragOver={(e) => e.preventDefault()}
                    onDrop={(e) => deposer(e, c.date, h)}
                    onClick={(e) => {
                      if (e.target !== e.currentTarget) return;
                      const y = e.clientY - e.currentTarget.getBoundingClientRect().top;
                      setNouveau({ hote: h, date: c.date, minutes: Math.floor((debutJ + y / PX_MIN) / 30) * 30 });
                    }}
                  >
                    {vue!.dispos.filter((x) => x.hote_id === h.hote_id && dans(x, c.date)).map((x, i) => (
                      <div key={`d${i}`} className="pointer-events-none rounded-sm bg-emerald-500/10" style={{ ...style(x.debut, x.fin), left: 0, right: 0 }} />
                    ))}
                    {vue!.occupe.filter((x) => x.hote_id === h.hote_id && dans(x, c.date)).map((x, i) => (
                      <div key={`o${i}`} className="pointer-events-none overflow-hidden rounded-sm bg-muted-foreground/20 px-1 text-[10px] text-muted-foreground" style={style(x.debut, x.fin)}>Occupé</div>
                    ))}
                    {vue!.calls.filter((x) => x.assigned_to === h.hote_id && jourParis(Date.parse(x.scheduled_at)) === c.date).map((x) => {
                      const fin = new Date(Date.parse(x.scheduled_at) + (x.duration_minutes || 30) * 60000).toISOString();
                      return (
                        <Link key={x.id} to="/calls" title="Call réservé par Calendly" className="overflow-hidden rounded-sm border-2 border-dashed border-sky-500 bg-sky-500/10 px-1 text-[11px] leading-tight" style={style(x.scheduled_at, fin)}>
                          {fmt({ hour: "2-digit", minute: "2-digit" }).format(Date.parse(x.scheduled_at))} · {x.raw_full_name ?? "Call"} <span className="text-muted-foreground">(Calendly)</span>
                        </Link>
                      );
                    })}
                    {vue!.rdvs.filter((x) => x.hote_id === h.hote_id && dans(x, c.date)).map((x) => {
                      const court = Date.parse(x.fin) - Date.parse(x.debut) < 40 * 60_000;
                      return (
                      <button
                        key={x.id} type="button" draggable
                        onDragStart={() => { glisse.current = x; }}
                        onClick={() => setChoisi(x)}
                        className={`z-10 overflow-hidden rounded-md border-l-4 border-black/25 px-1.5 text-left text-[12px] leading-tight text-white shadow-md hover:brightness-110 ${court ? "flex items-center gap-1 whitespace-nowrap" : "py-1"}`}
                        style={{ ...style(x.debut, x.fin), background: couleur(x.agenda?.cle) }}
                        title={`${fmt({ hour: "2-digit", minute: "2-digit" }).format(Date.parse(x.debut))} – ${fmt({ hour: "2-digit", minute: "2-digit" }).format(Date.parse(x.fin))} · ${x.prenom} ${x.nom ?? ""} · ${x.agenda?.nom ?? ""}`}
                      >
                        <b className="shrink-0">{fmt({ hour: "2-digit", minute: "2-digit" }).format(Date.parse(x.debut))}</b>
                        <span className={court ? "truncate" : "block truncate font-medium"}>{x.prenom} {x.nom ?? ""}</span>
                        {!court && <span className="block truncate opacity-85">{x.agenda?.nom}</span>}
                      </button>
                      );
                    })}
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}

      <Sheet open={!!choisi} onOpenChange={(o) => !o && setChoisi(null)}>
        <SheetContent className="w-full overflow-y-auto sm:max-w-md">
          {choisi && (
            <>
              <SheetHeader>
                <SheetTitle>{choisi.prenom} {choisi.nom ?? ""}</SheetTitle>
              </SheetHeader>
              <div className="mt-4 space-y-3 text-sm">
                <Badge style={{ background: couleur(choisi.agenda?.cle) }}>{choisi.agenda?.nom}</Badge>
                <div className="first-letter:uppercase">{fmt({ weekday: "long", day: "numeric", month: "long" }).format(Date.parse(choisi.debut))} · {fmt({ hour: "2-digit", minute: "2-digit" }).format(Date.parse(choisi.debut))} → {fmt({ hour: "2-digit", minute: "2-digit" }).format(Date.parse(choisi.fin))}</div>
                <div>Avec {vue?.hotes.find((h) => h.hote_id === choisi.hote_id)?.nom_affiche}</div>
                <div className="space-y-1">
                  {choisi.telephone && (
                    <div className="flex flex-wrap gap-2">
                      <Button size="sm" variant="outline" asChild><a href={`tel:${choisi.telephone}`}><Phone className="mr-1 h-4 w-4" /> {choisi.telephone}</a></Button>
                      <Button size="sm" variant="outline" asChild><a href={`https://wa.me/${choisi.telephone.replace(/\D/g, "")}`} target="_blank" rel="noreferrer">WhatsApp</a></Button>
                    </div>
                  )}
                  <div className="text-muted-foreground">{choisi.email}</div>
                  {choisi.visio_url && <Button size="sm" variant="outline" asChild><a href={choisi.visio_url} target="_blank" rel="noreferrer"><Video className="mr-1 h-4 w-4" /> Rejoindre la visio Zoom</a></Button>}
                </div>
                {choisi.call_id && <Button size="sm" variant="link" className="px-0" asChild><Link to={`/calls?call=${choisi.call_id}`}>Ouvrir le call dans Mes Calls</Link></Button>}
                <ActionsRdvAgenda rdvId={choisi.id} onChange={() => { setChoisi(null); charger(); }} />
              </div>
            </>
          )}
        </SheetContent>
      </Sheet>

      {nouveau && <ReserverPour info={nouveau} onFermer={() => setNouveau(null)} onFait={() => { setNouveau(null); charger(); }} />}
    </div>
  );
}

/** Réserver pour un prospect chez une personne, un jour donné (créneaux réels de ses agendas). */
function ReserverPour({ info, onFermer, onFait }: { info: { hote: Hote; date: string; minutes: number }; onFermer: () => void; onFait: () => void }) {
  const { toast } = useToast();
  const [agendas, setAgendas] = useState<{ cle: string; nom: string }[]>([]);
  const [cle, setCle] = useState("");
  const [creneaux, setCreneaux] = useState<string[] | null>(null);
  const [choisi, setChoisi] = useState<string | null>(null);
  const [prenom, setPrenom] = useState(""); const [nom, setNom] = useState(""); const [email, setEmail] = useState("");
  const [tel, setTel] = useState<string | undefined>();
  const [envoi, setEnvoi] = useState(false);

  useEffect(() => {
    supabase.from("agenda_evenement_hotes" as never).select("actif, agenda_evenements(cle, nom, acces)").eq("hote_id", info.hote.hote_id).then(({ data }) => {
      const l = ((data ?? []) as unknown as { actif: boolean; agenda_evenements: { cle: string; nom: string; acces: string } | null }[])
        .filter((x) => x.actif && x.agenda_evenements && x.agenda_evenements.acces === "public").map((x) => x.agenda_evenements!);
      setAgendas(l);
      if (l.length === 1) setCle(l[0].cle);
    });
  }, [info.hote.hote_id]);

  useEffect(() => {
    if (!cle) return;
    setCreneaux(null); setChoisi(null);
    appeler({ action: "creneaux", cle, hote_id: info.hote.hote_id })
      .then((d) => {
        const duJour = (d.creneaux as string[]).filter((c) => jourParis(Date.parse(c)) === info.date);
        setCreneaux(duJour);
        const proche = duJour.find((c) => minutesParis(Date.parse(c)) >= info.minutes);
        if (proche) setChoisi(proche);
      })
      .catch((e) => toast({ title: "Créneaux indisponibles", description: e.message, variant: "destructive" }));
  }, [cle, info, toast]);

  async function reserver() {
    if (!choisi || prenom.trim().length < 2 || !/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email.trim()) || !tel || !isValidPhoneNumber(tel)) {
      return toast({ title: "Complète le créneau, le prénom, l'e-mail et un téléphone valide.", variant: "destructive" });
    }
    setEnvoi(true);
    try {
      await appeler({ action: "reserver", cle, hote_id: info.hote.hote_id, debut: choisi, prenom: prenom.trim(), nom: nom.trim() || null, email: email.trim(), telephone: tel });
      toast({ title: "Rendez-vous réservé", description: "Le prospect reçoit la confirmation par e-mail." });
      onFait();
    } catch (e) {
      toast({ title: "Réservation refusée", description: MESSAGES[(e as Error).message] ?? (e as Error).message, variant: "destructive" });
      setEnvoi(false);
    }
  }

  return (
    <Dialog open onOpenChange={(o) => !o && onFermer()}>
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-lg">
        <DialogHeader><DialogTitle>Réserver pour un prospect · {info.hote.nom_affiche}</DialogTitle></DialogHeader>
        <div className="space-y-3 text-sm">
          <div className="text-muted-foreground first-letter:uppercase">{fmt({ weekday: "long", day: "numeric", month: "long" }).format(instantParis(info.date, 720))}</div>
          {!agendas.length ? <p>Cette personne ne reçoit aucun agenda public.</p> : (
            <select className="h-9 w-full rounded-md border bg-background px-2" value={cle} onChange={(e) => setCle(e.target.value)}>
              <option value="">Choisir l'agenda…</option>
              {agendas.map((a) => <option key={a.cle} value={a.cle}>{a.nom}</option>)}
            </select>
          )}
          {cle && (creneaux === null ? <Loader2 className="h-4 w-4 animate-spin" /> : !creneaux.length ? <p className="text-muted-foreground">Aucun créneau libre ce jour-là sur cet agenda.</p> : (
            <div className="flex flex-wrap gap-1">
              {creneaux.map((c) => (
                <Button key={c} size="sm" variant={c === choisi ? "default" : "outline"} onClick={() => setChoisi(c)}>{fmt({ hour: "2-digit", minute: "2-digit" }).format(Date.parse(c))}</Button>
              ))}
            </div>
          ))}
          {choisi && (
            <div className="grid gap-2">
              <Input placeholder="Prénom" value={prenom} onChange={(e) => setPrenom(e.target.value)} />
              <Input placeholder="Nom (facultatif)" value={nom} onChange={(e) => setNom(e.target.value)} />
              <Input placeholder="E-mail" type="email" value={email} onChange={(e) => setEmail(e.target.value)} />
              <PhoneInputField value={tel} onChange={setTel} placeholder="Téléphone" />
              <Button onClick={reserver} disabled={envoi}>{envoi && <Loader2 className="mr-1 h-4 w-4 animate-spin" />}Réserver et envoyer la confirmation</Button>
            </div>
          )}
        </div>
      </DialogContent>
    </Dialog>
  );
}
