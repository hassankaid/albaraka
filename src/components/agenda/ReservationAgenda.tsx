// Calendrier de réservation du moteur interne (remplace le widget Calendly), 28/11/2026.
//
// Présentation reprise de Calendly (refonte du 28/11 après le retour de Hassan) :
//   - écran 1 : à gauche l'agenda (nom, durée, lieu), au centre le calendrier du
//     mois (jours disponibles en or), à droite les heures du jour choisi ;
//     cliquer une heure fait apparaître « Suivant » ;
//   - écran 2 : récapitulatif du créneau + coordonnées.
// La mise en page suit la largeur RÉELLE du cadre (le calendrier est intégré dans
// des pages de largeurs différentes) : trois colonnes, deux, ou tout empilé sur
// téléphone. Les heures sont affichées dans le fuseau de l'appareil du prospect.
//
// Après la réservation, redirection vers la page de confirmation de l'agenda,
// avec les mêmes paramètres que Calendly : la page compte le rendez-vous pour
// les pixels exactement comme avant.
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import PhoneInput, { isValidPhoneNumber } from "react-phone-number-input";
import frLocale from "react-phone-number-input/locale/fr.json";
import "react-phone-number-input/style.css";
import {
  appelAgenda, cleJour, ErreurAgenda, formatHeure, formatJour, fuseauDuNavigateur, suiviDeLaPage,
  type EvenementPublic, type RdvPublic,
} from "./agendaApi";

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

export type PrefillAgenda = { prenom?: string | null; nom?: string | null; email?: string | null; telephone?: string | null };

type Props = {
  cle: string;
  jeton?: string | null;
  prefill?: PrefillAgenda | null;
  /** Appelé avant la redirection (ou à la place, s'il n'y en a pas). */
  onReserve?: (rdv: RdvPublic, redirection: string | null) => void;
  /** Ne pas quitter la page après la réservation (le site vitrine affiche sa propre page merci). */
  sansRedirection?: boolean;
  /** Suivi pub déjà capté par la page (ajouté à celui de l'adresse). */
  suivi?: Record<string, string | null | undefined>;
  /** Mode « décaler » : le rendez-vous à déplacer (lien de gestion). */
  decalage?: { jetonGestion: string; onDecale: (rdv: RdvPublic) => void };
};

const MESSAGES: Record<string, string> = {
  creneau_pris: "Ce créneau vient d'être pris. Choisis-en un autre.",
  aucun_hote: "Plus aucun créneau n'est disponible pour le moment.",
  telephone: "Ton numéro de téléphone n'est pas valide.",
  email: "Ton e-mail ne semble pas valide.",
  prenom: "Ton prénom est requis.",
  jeton_requis: "Ce lien de réservation n'est pas valide.",
  deja_reserve: "Ce lien de réservation a déjà servi : ton rendez-vous est déjà pris.",
  trop_tard: "Ce rendez-vous ne peut plus être modifié.",
  agenda_introuvable: "Cet agenda n'est pas disponible pour le moment.",
  deja_annule: "Ce rendez-vous a déjà été annulé.",
};

const JOURS_SEMAINE = ["lun.", "mar.", "mer.", "jeu.", "ven.", "sam.", "dim."];
const majuscule = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
const libelleMois = (m: string) => {
  const [a, mo] = m.split("-").map(Number);
  return new Intl.DateTimeFormat("fr-FR", { timeZone: "UTC", month: "long", year: "numeric" }).format(Date.UTC(a, mo - 1, 15));
};
const moisVoisin = (m: string, n: number) => {
  const [a, mo] = m.split("-").map(Number);
  const d = new Date(Date.UTC(a, mo - 1 + n, 1));
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}`;
};
/** Cases du mois, semaine commençant le lundi (null = case vide avant le 1er). */
function grilleMois(m: string): (string | null)[] {
  const [a, mo] = m.split("-").map(Number);
  const decalage = (new Date(Date.UTC(a, mo - 1, 1)).getUTCDay() + 6) % 7;
  const nb = new Date(Date.UTC(a, mo, 0)).getUTCDate();
  return [...Array<null>(decalage).fill(null), ...Array.from({ length: nb }, (_, i) => `${m}-${String(i + 1).padStart(2, "0")}`)];
}
const villeDuFuseau = (f: string) => (f.split("/").pop() ?? f).replace(/_/g, " ");

function Icone({ nom }: { nom: "horloge" | "telephone" | "video" | "globe" | "calendrier" | "retour" | "gauche" | "droite" }) {
  const p: Record<string, JSX.Element> = {
    horloge: <><circle cx="12" cy="12" r="9" /><path d="M12 7v5l3 2" /></>,
    telephone: <path d="M5 4h4l2 5-2.5 1.5a11 11 0 0 0 5 5L15 13l5 2v4a2 2 0 0 1-2 2A16 16 0 0 1 3 6a2 2 0 0 1 2-2" />,
    video: <><rect x="3" y="6" width="13" height="12" rx="2" /><path d="m16 10 5-3v10l-5-3" /></>,
    globe: <><circle cx="12" cy="12" r="9" /><path d="M3 12h18M12 3a14 14 0 0 1 0 18M12 3a14 14 0 0 0 0 18" /></>,
    calendrier: <><rect x="3" y="5" width="18" height="16" rx="2" /><path d="M3 10h18M8 3v4M16 3v4" /></>,
    retour: <path d="M19 12H5m6-6-6 6 6 6" />,
    gauche: <path d="m15 6-6 6 6 6" />,
    droite: <path d="m9 6 6 6-6 6" />,
  };
  return (
    <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      {p[nom]}
    </svg>
  );
}

export default function ReservationAgenda({ cle, jeton, prefill, onReserve, decalage, sansRedirection, suivi }: Props) {
  const fuseau = useMemo(fuseauDuNavigateur, []);
  const [ev, setEv] = useState<EvenementPublic | null>(null);
  const [creneaux, setCreneaux] = useState<string[] | null>(null);
  const [erreurChargement, setErreurChargement] = useState<string | null>(null);
  const [jour, setJour] = useState<string | null>(null);
  const [mois, setMois] = useState<string | null>(null);
  const [choisi, setChoisi] = useState<string | null>(null);
  const [etape, setEtape] = useState<"choix" | "infos">("choix");
  const [prenom, setPrenom] = useState(prefill?.prenom ?? "");
  const [nom, setNom] = useState(prefill?.nom ?? "");
  const [email, setEmail] = useState(prefill?.email ?? "");
  const [tel, setTel] = useState<string | undefined>(prefill?.telephone ?? undefined);
  const [piege, setPiege] = useState("");
  const [envoi, setEnvoi] = useState(false);
  const [erreur, setErreur] = useState<string | null>(null);

  // Largeur réelle du cadre → mise en page.
  const cadre = useRef<HTMLDivElement>(null);
  const colHeures = useRef<HTMLDivElement>(null);
  const [largeur, setLargeur] = useState(0);
  useLayoutEffect(() => {
    const el = cadre.current;
    if (!el) return;
    setLargeur(el.getBoundingClientRect().width);
    if (typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(([e]) => setLargeur(e.contentRect.width));
    ro.observe(el);
    return () => ro.disconnect();
  }, [creneaux, ev]);
  const large = largeur >= 860; // infos à gauche
  const moyen = largeur >= 600; // calendrier et heures côte à côte

  const charger = useCallback(async () => {
    setErreurChargement(null);
    try {
      if (!decalage) {
        const e = await appelAgenda<{ evenement: EvenementPublic }>({ action: "evenement", cle, jeton });
        setEv(e.evenement);
        const pf = e.evenement.prefill;
        if (pf && !prefill) {
          if (pf.prenom) setPrenom(pf.prenom);
          if (pf.nom) setNom(pf.nom);
          if (pf.email) setEmail(pf.email);
          if (pf.telephone) setTel(pf.telephone);
        }
      }
      const c = await appelAgenda<{ creneaux: string[] }>(
        decalage ? { action: "creneaux_decalage", jeton_gestion: decalage.jetonGestion } : { action: "creneaux", cle, jeton },
      );
      setCreneaux(c.creneaux);
    } catch (e) {
      setErreurChargement(MESSAGES[(e as ErreurAgenda).code] ?? "L'agenda ne répond pas. Réessaie dans un instant.");
    }
  }, [cle, jeton, decalage]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => { charger(); }, [charger]);

  const parJour = useMemo(() => {
    const m = new Map<string, string[]>();
    for (const c of creneaux ?? []) {
      const k = cleJour(c, fuseau);
      m.set(k, [...(m.get(k) ?? []), c]);
    }
    return m;
  }, [creneaux, fuseau]);
  const joursDispo = useMemo(() => [...parJour.keys()].sort(), [parJour]);

  useEffect(() => {
    if (!joursDispo.length) return;
    if (!jour || !parJour.has(jour)) {
      setJour(joursDispo[0]);
      setMois(joursDispo[0].slice(0, 7));
    }
  }, [joursDispo, parJour, jour]);

  // Revenir en haut du calendrier quand on change d'écran (téléphone surtout).
  useEffect(() => {
    const el = cadre.current;
    if (el && el.getBoundingClientRect().top < 0) el.scrollIntoView({ behavior: "smooth", block: "start" });
  }, [etape]);

  async function confirmer() {
    setErreur(null);
    if (!choisi) return;
    if (!decalage) {
      if (prenom.trim().length < 2) return setErreur(MESSAGES.prenom);
      if (!EMAIL_RE.test(email.trim())) return setErreur(MESSAGES.email);
      if (!tel || !isValidPhoneNumber(tel)) return setErreur(MESSAGES.telephone);
    }
    setEnvoi(true);
    try {
      if (decalage) {
        const r = await appelAgenda<{ rdv: RdvPublic }>({ action: "decaler", jeton_gestion: decalage.jetonGestion, debut: choisi });
        decalage.onDecale(r.rdv);
        return;
      }
      const r = await appelAgenda<{ rdv: RdvPublic; redirection: string | null }>({
        action: "reserver", cle, jeton, debut: choisi, prenom: prenom.trim(), nom: nom.trim() || null, email: email.trim(),
        telephone: tel, fuseau, suivi: { ...Object.fromEntries(Object.entries(suivi ?? {}).filter(([, v]) => v)), ...suiviDeLaPage() }, site_web: piege || undefined,
      });
      onReserve?.(r.rdv, r.redirection);
      if (r.redirection && !sansRedirection) window.location.assign(r.redirection);
    } catch (e) {
      const code = (e as ErreurAgenda).code;
      setErreur(MESSAGES[code] ?? "Une erreur est survenue. Réessaie dans un instant.");
      if (code === "creneau_pris") {
        setChoisi(null);
        setEtape("choix");
        charger();
      }
      setEnvoi(false);
    }
  }

  const classes = `alr${large ? " alr--large" : ""}${moyen ? " alr--moyen" : ""}`;

  if (erreurChargement) {
    return <div ref={cadre} className={classes}><style>{CSS}</style><p className="alr-vide">{erreurChargement}</p></div>;
  }
  if (!creneaux || (!ev && !decalage)) {
    return (
      <div ref={cadre} className={classes}>
        <style>{CSS}</style>
        <div style={{ display: "flex", justifyContent: "center", padding: 64 }}><div className="alr-roue" /></div>
      </div>
    );
  }

  const lieu = ev?.lieu_type === "telephone"
    ? { icone: "telephone" as const, texte: "On t'appelle au numéro indiqué" }
    : ev?.lieu_type === "zoom" ? { icone: "video" as const, texte: "Visio Zoom (lien envoyé par e-mail)" } : null;
  const fin = (iso: string) => new Date(Date.parse(iso) + (ev?.duree_min ?? 0) * 60000).toISOString();
  const aujourdhui = cleJour(new Date().toISOString(), fuseau);
  const moisCourant = mois ?? aujourdhui.slice(0, 7);
  const premierMois = joursDispo[0]?.slice(0, 7) ?? moisCourant;
  const dernierMois = joursDispo[joursDispo.length - 1]?.slice(0, 7) ?? moisCourant;
  const heuresDuJour = jour ? parJour.get(jour) ?? [] : [];
  const titreJour = jour && heuresDuJour[0] ? majuscule(formatJour(heuresDuJour[0], fuseau)) : "";

  const infos = (
    <div className="alr-info">
      {ev ? (
        <>
          <h2 className="alr-titre">{ev.nom}</h2>
          <div className="alr-meta"><Icone nom="horloge" /> {ev.duree_min} min</div>
          {lieu && <div className="alr-meta"><Icone nom={lieu.icone} /> {lieu.texte}</div>}
          {ev.description && <p className="alr-desc">{ev.description}</p>}
        </>
      ) : (
        <h2 className="alr-titre">Choisis ton nouveau créneau</h2>
      )}
      {etape === "infos" && choisi && (
        <div className="alr-recap">
          <Icone nom="calendrier" />
          <span>{majuscule(formatJour(choisi, fuseau))}<br />{formatHeure(choisi, fuseau)}{ev ? ` – ${formatHeure(fin(choisi), fuseau)}` : ""}</span>
        </div>
      )}
      {etape === "infos" && <div className="alr-meta"><Icone nom="globe" /> Heure locale ({villeDuFuseau(fuseau)})</div>}
    </div>
  );

  const ecranChoix = !joursDispo.length ? (
    <p className="alr-vide">Aucun créneau n'est disponible pour le moment. Reviens un peu plus tard.</p>
  ) : (
    <div className="alr-choix">
      <div>
        {erreur && <div role="alert" className="alr-alerte">{erreur}</div>}
        <h3 className="alr-h">Choisis une date</h3>
        <div className="alr-mois">
          <button type="button" className="alr-nav" aria-label="Mois précédent" disabled={moisCourant <= premierMois} onClick={() => setMois(moisVoisin(moisCourant, -1))}><Icone nom="gauche" /></button>
          <span>{libelleMois(moisCourant)}</span>
          <button type="button" className="alr-nav" aria-label="Mois suivant" disabled={moisCourant >= dernierMois} onClick={() => setMois(moisVoisin(moisCourant, 1))}><Icone nom="droite" /></button>
        </div>
        <div className="alr-grille" role="grid">
          {JOURS_SEMAINE.map((j) => <div key={j} className="alr-jsem">{j}</div>)}
          {grilleMois(moisCourant).map((k, i) => {
            if (!k) return <div key={`v${i}`} />;
            const dispo = parJour.has(k);
            const cls = `alr-jour${dispo ? " alr-jour--dispo" : ""}${k === jour ? " alr-jour--choisi" : ""}${k === aujourdhui ? " alr-jour--auj" : ""}`;
            return (
              <button
                key={k} type="button" className={cls} disabled={!dispo}
                aria-label={dispo ? majuscule(formatJour(parJour.get(k)![0], fuseau)) : undefined}
                aria-pressed={k === jour}
                onClick={() => {
                  setJour(k); setChoisi(null); setErreur(null);
                  // Téléphone : les heures sont sous le calendrier → on y descend.
                  if (!moyen) setTimeout(() => colHeures.current?.scrollIntoView({ behavior: "smooth", block: "start" }), 50);
                }}
              >
                {Number(k.slice(8))}
              </button>
            );
          })}
        </div>
        <div className="alr-fuseau"><Icone nom="globe" /> Heures affichées à ton heure locale ({villeDuFuseau(fuseau)})</div>
      </div>

      <div className="alr-colheures" ref={colHeures} style={{ scrollMarginTop: 16 }}>
        <div className="alr-jourtitre">{titreJour}</div>
        <div className="alr-heures">
          {heuresDuJour.map((c) => (moyen && c === choisi ? (
            <div key={c} className="alr-paire">
              <button type="button" className="alr-heure alr-heure--choisie" onClick={() => setChoisi(null)}>{formatHeure(c, fuseau)}</button>
              <button type="button" className="alr-suivant" onClick={() => setEtape("infos")}>Suivant</button>
            </div>
          ) : (
            <button key={c} type="button" className={`alr-heure${c === choisi ? " alr-heure--choisie" : ""}`} onClick={() => { setChoisi(c); setErreur(null); }}>
              {formatHeure(c, fuseau)}
            </button>
          )))}
        </div>
        {!moyen && choisi && (
          <button type="button" className="alr-cta alr-cta--colle" onClick={() => setEtape("infos")}>
            Suivant · {formatHeure(choisi, fuseau)}
          </button>
        )}
      </div>
    </div>
  );

  const ecranInfos = (
    <div className="alr-form">
      <button type="button" className="alr-retour" onClick={() => { setEtape("choix"); setErreur(null); }}><Icone nom="retour" /> Changer de créneau</button>
      {decalage ? (
        <h3 className="alr-h">Confirme ton nouveau créneau</h3>
      ) : (
        <>
          <h3 className="alr-h">Tes coordonnées</h3>
          <div className="alr-champs">
            <div className="alr-duo">
              <label><span className="alr-label">Prénom *</span>
                <input className="alr-input" autoComplete="given-name" value={prenom} onChange={(e) => setPrenom(e.target.value)} /></label>
              <label><span className="alr-label">Nom</span>
                <input className="alr-input" autoComplete="family-name" value={nom} onChange={(e) => setNom(e.target.value)} /></label>
            </div>
            <label><span className="alr-label">E-mail *</span>
              <input className="alr-input" type="email" autoComplete="email" value={email} onChange={(e) => setEmail(e.target.value)} /></label>
            <div>
              <span className="alr-label">{ev?.question_telephone ?? "Numéro de téléphone"} *</span>
              <div className="alr-input alr-tel">
                <PhoneInput international defaultCountry="FR" labels={frLocale} value={tel} onChange={setTel} />
              </div>
            </div>
            <input tabIndex={-1} autoComplete="off" aria-hidden="true" value={piege} onChange={(e) => setPiege(e.target.value)}
              style={{ position: "absolute", left: -9999, width: 1, height: 1, opacity: 0 }} name="site_web" />
          </div>
        </>
      )}
      {erreur && <div role="alert" className="alr-alerte" style={{ marginTop: 16, marginBottom: 0 }}>{erreur}</div>}
      <button type="button" className="alr-cta" disabled={envoi} onClick={confirmer}>
        {envoi ? "Un instant…" : decalage ? "Déplacer mon rendez-vous" : "Confirmer le rendez-vous"}
      </button>
      {!decalage && (
        <p className="alr-legal">
          En confirmant, tu acceptes d'être recontacté(e) au sujet de ta demande.{" "}
          <a href="https://www.albarakaecosysteme.com/politique-de-confidentialite" target="_blank" rel="noreferrer">Politique de confidentialité</a>.
        </p>
      )}
    </div>
  );

  return (
    <div ref={cadre} className={classes}>
      <style>{CSS}</style>
      <div className="alr-corps">
        {infos}
        {etape === "choix" ? ecranChoix : ecranInfos}
      </div>
    </div>
  );
}

const CSS = `
.alr{--or:#C9A04E;--orf:#946A1E;--encre:#1A1206;--gris:rgba(26,18,6,.6);--ligne:#ECE4D6;
  width:100%;max-width:1060px;margin:0 auto;background:#fff;color:var(--encre);border-radius:20px;
  box-shadow:0 24px 60px rgba(0,0,0,.45),0 0 0 1px rgba(201,160,78,.22);font-family:'Poppins',system-ui,sans-serif;text-align:left;box-sizing:border-box}
.alr *{box-sizing:border-box}
.alr button{font-family:inherit}
.alr-corps{display:grid}
.alr--large .alr-corps{grid-template-columns:300px minmax(0,1fr);min-height:520px}
.alr-info{padding:24px 22px;border-bottom:1px solid var(--ligne)}
.alr--moyen .alr-info{padding:28px 30px}
.alr--large .alr-info{border-bottom:none;border-right:1px solid var(--ligne)}
.alr-titre{font-size:22px;font-weight:700;line-height:1.25;margin:0 0 6px;color:var(--encre)}
.alr-meta{display:flex;align-items:center;gap:10px;color:var(--gris);font-size:15px;font-weight:500;margin-top:12px}
.alr-meta svg,.alr-fuseau svg,.alr-recap svg{flex:none}
.alr-desc{color:var(--gris);font-size:14px;line-height:1.6;margin:16px 0 0}
.alr-recap{margin-top:20px;padding:14px 16px;border-radius:14px;background:rgba(201,160,78,.12);color:var(--orf);font-weight:700;font-size:15px;display:flex;gap:12px;align-items:flex-start;line-height:1.5}
.alr-choix{padding:24px 18px;display:grid;gap:26px}
.alr--moyen .alr-choix{padding:28px 30px;grid-template-columns:minmax(0,1fr) 210px;gap:30px}
.alr-h{font-size:19px;font-weight:700;margin:0 0 18px;color:var(--encre)}
.alr-mois{display:flex;align-items:center;justify-content:center;gap:18px;margin-bottom:16px;font-size:16px;font-weight:600;text-transform:capitalize}
.alr-mois span{min-width:150px;text-align:center}
.alr-nav{width:40px;height:40px;border-radius:50%;border:none;background:rgba(201,160,78,.14);color:var(--orf);cursor:pointer;display:grid;place-items:center}
.alr-nav:disabled{background:transparent;color:#CFC8BC;cursor:default}
.alr-grille{display:grid;grid-template-columns:repeat(7,minmax(0,1fr));row-gap:8px;column-gap:4px;text-align:center}
.alr-jsem{font-size:12px;font-weight:600;color:var(--gris);text-transform:uppercase;padding-bottom:4px}
.alr-jour{width:100%;max-width:50px;aspect-ratio:1;margin:0 auto;border-radius:50%;border:none;background:transparent;font-size:16px;color:#B5AD9F;position:relative;cursor:default;padding:0}
.alr-jour--dispo{background:rgba(201,160,78,.15);color:var(--orf);font-weight:700;cursor:pointer}
.alr-jour--dispo:hover{background:rgba(201,160,78,.3)}
.alr-jour--choisi,.alr-jour--choisi:hover{background:var(--or);color:#fff}
.alr-jour--auj::after{content:"";position:absolute;bottom:5px;left:50%;width:5px;height:5px;margin-left:-2.5px;border-radius:50%;background:currentColor}
.alr-fuseau{display:flex;align-items:center;gap:8px;margin-top:22px;font-size:13px;color:var(--gris)}
.alr-jourtitre{font-size:15px;font-weight:600;margin:0 0 14px;min-height:22px}
.alr--moyen .alr-jourtitre{margin-top:4px;margin-bottom:24px}
.alr-heures{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:10px}
.alr--moyen .alr-heures{display:flex;flex-direction:column;max-height:430px;overflow-y:auto;padding:2px 6px 2px 2px}
.alr-heure{height:52px;width:100%;flex:none;border-radius:10px;border:1.5px solid rgba(201,160,78,.6);background:#fff;color:var(--orf);font-weight:700;font-size:16px;cursor:pointer}
.alr-heure:hover{border:2px solid var(--or)}
.alr-heure--choisie,.alr-heure--choisie:hover{background:#5A5145;border-color:#5A5145;color:#fff}
.alr-paire{display:grid;grid-template-columns:1fr 1fr;gap:8px;flex:none}
.alr-suivant{height:52px;border-radius:10px;border:none;background:var(--or);color:var(--encre);font-weight:700;font-size:15px;cursor:pointer}
.alr-cta{width:100%;height:54px;margin-top:20px;border-radius:999px;border:none;background:linear-gradient(180deg,#E2C277,var(--or));color:var(--encre);font-size:16px;font-weight:700;cursor:pointer}
.alr-cta:disabled{opacity:.7;cursor:default}
.alr-cta--colle{position:sticky;bottom:14px;box-shadow:0 10px 30px rgba(26,18,6,.35)}
.alr-form{padding:24px 18px}
.alr--moyen .alr-form{padding:28px 30px;max-width:620px}
.alr-champs{display:grid;gap:16px}
.alr-duo{display:grid;gap:16px}
.alr--moyen .alr-duo{grid-template-columns:1fr 1fr}
.alr-label{display:block;font-size:14px;font-weight:600;margin-bottom:6px;color:var(--encre)}
.alr-input{width:100%;height:50px;padding:0 14px;border:1.5px solid var(--ligne);border-radius:12px;font-size:16px;color:var(--encre);background:#fff;outline:none;font-family:inherit}
.alr-input:focus,.alr-tel:focus-within{border-color:var(--or);box-shadow:0 0 0 3px rgba(201,160,78,.2)}
.alr-tel{display:flex;align-items:center;padding:0 12px}
.alr-tel .PhoneInput{display:flex;align-items:center;gap:10px;width:100%}
.alr-tel input.PhoneInputInput{flex:1;min-width:0;height:44px;border:none;outline:none;font-size:16px;color:var(--encre);background:transparent;font-family:inherit}
.alr-retour{display:inline-flex;align-items:center;gap:6px;margin-bottom:18px;padding:0;background:none;border:none;color:var(--orf);font-weight:600;font-size:14px;cursor:pointer}
.alr-alerte{margin-bottom:16px;padding:12px 14px;border-radius:12px;background:#FCEBEA;color:#B3261E;font-size:14px;font-weight:500}
.alr-legal{margin:12px 0 0;font-size:12px;color:var(--gris);line-height:1.5;text-align:center}
.alr-legal a{color:var(--orf)}
.alr-vide{padding:28px 26px;margin:0;font-size:15px}
.alr-roue{width:36px;height:36px;border-radius:50%;border:3px solid rgba(201,160,78,.25);border-top-color:var(--or);animation:alr-tourne .9s linear infinite}
@keyframes alr-tourne{to{transform:rotate(360deg)}}
`;
