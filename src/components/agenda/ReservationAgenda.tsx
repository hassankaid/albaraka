// Calendrier de réservation du moteur interne (remplace le widget Calendly), 28/11/2026.
//
// Carte claire sur fond sombre (comme l'ancien widget), pensée d'abord pour le
// téléphone : 1) le jour, 2) l'heure, 3) les coordonnées. Les heures sont
// affichées dans le fuseau de l'appareil du prospect.
//
// Après la réservation, redirection vers la page de confirmation de l'agenda,
// avec les mêmes paramètres que Calendly : la page compte le rendez-vous pour
// les pixels exactement comme avant.
import { useCallback, useEffect, useMemo, useState } from "react";
import PhoneInput, { isValidPhoneNumber } from "react-phone-number-input";
import frLocale from "react-phone-number-input/locale/fr.json";
import "react-phone-number-input/style.css";
import {
  appelAgenda, cleJour, ErreurAgenda, formatHeure, formatJour, fuseauDuNavigateur, suiviDeLaPage,
  type EvenementPublic, type RdvPublic,
} from "./agendaApi";

const OR = "#C9A04E";
const OR_FONCE = "#9A7124";
const ENCRE = "#1A1206";
const GRIS = "rgba(26,18,6,0.58)";
const LIGNE = "#E8DFCF";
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

export default function ReservationAgenda({ cle, jeton, prefill, onReserve, decalage, sansRedirection, suivi }: Props) {
  const fuseau = useMemo(fuseauDuNavigateur, []);
  const [ev, setEv] = useState<EvenementPublic | null>(null);
  const [creneaux, setCreneaux] = useState<string[] | null>(null);
  const [erreurChargement, setErreurChargement] = useState<string | null>(null);
  const [jour, setJour] = useState<string | null>(null);
  const [choisi, setChoisi] = useState<string | null>(null);
  const [prenom, setPrenom] = useState(prefill?.prenom ?? "");
  const [nom, setNom] = useState(prefill?.nom ?? "");
  const [email, setEmail] = useState(prefill?.email ?? "");
  const [tel, setTel] = useState<string | undefined>(prefill?.telephone ?? undefined);
  const [piege, setPiege] = useState("");
  const [envoi, setEnvoi] = useState(false);
  const [erreur, setErreur] = useState<string | null>(null);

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
  }, [cle, jeton, decalage]);

  useEffect(() => { charger(); }, [charger]);

  const parJour = useMemo(() => {
    const m = new Map<string, string[]>();
    for (const c of creneaux ?? []) {
      const k = cleJour(c, fuseau);
      m.set(k, [...(m.get(k) ?? []), c]);
    }
    return m;
  }, [creneaux, fuseau]);

  useEffect(() => {
    if (!jour && parJour.size) setJour([...parJour.keys()][0]);
  }, [parJour, jour]);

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
        charger();
      }
      setEnvoi(false);
    }
  }

  const carte: React.CSSProperties = {
    background: "#FFFFFF", border: `1px solid rgba(201,160,78,0.35)`, borderRadius: 18, padding: "22px 18px",
    boxShadow: "0 24px 60px rgba(0,0,0,0.45), 0 0 0 1px rgba(201,160,78,0.10)", color: ENCRE,
    fontFamily: "'Poppins', system-ui, sans-serif", textAlign: "left",
  };
  const champ: React.CSSProperties = {
    width: "100%", padding: "12px 14px", border: `1px solid ${LIGNE}`, borderRadius: 12, fontSize: 16, color: ENCRE,
    background: "#FFFFFF", outline: "none", boxSizing: "border-box",
  };
  const pastille = (actif: boolean): React.CSSProperties => ({
    flex: "none", padding: "10px 14px", borderRadius: 12, cursor: "pointer", fontSize: 15, fontWeight: 600,
    border: `1.5px solid ${actif ? OR : LIGNE}`, background: actif ? "rgba(201,160,78,0.12)" : "#FFFFFF", color: actif ? OR_FONCE : ENCRE,
    textTransform: "capitalize", whiteSpace: "nowrap",
  });

  if (erreurChargement) {
    return <div style={carte}><p style={{ margin: 0, fontSize: 16 }}>{erreurChargement}</p></div>;
  }
  if (!creneaux || (!ev && !decalage)) {
    return (
      <div style={{ ...carte, display: "flex", justifyContent: "center", padding: 48 }}>
        <div style={{ width: 34, height: 34, borderRadius: "50%", border: "3px solid rgba(201,160,78,0.25)", borderTopColor: OR, animation: "albag-tourne 0.9s linear infinite" }} />
        <style>{`@keyframes albag-tourne { to { transform: rotate(360deg); } }`}</style>
      </div>
    );
  }

  const lieu = ev?.lieu_type === "telephone" ? "📞 On t'appelle au numéro indiqué" : ev?.lieu_type === "zoom" ? "🎥 Visio Zoom (lien par e-mail)" : null;

  return (
    <div style={carte}>
      {ev && (
        <div style={{ marginBottom: 16 }}>
          <div style={{ fontSize: 20, fontWeight: 700, lineHeight: 1.25 }}>{ev.nom}</div>
          <div style={{ marginTop: 6, fontSize: 14, color: GRIS }}>⏱ {ev.duree_min} min{lieu ? ` · ${lieu}` : ""}</div>
          {ev.description && <p style={{ margin: "10px 0 0", fontSize: 14, color: GRIS, lineHeight: 1.5 }}>{ev.description}</p>}
        </div>
      )}

      {!parJour.size ? (
        <p style={{ fontSize: 15, margin: "8px 0" }}>Aucun créneau n'est disponible pour le moment. Reviens un peu plus tard.</p>
      ) : (
        <>
          {erreur && !choisi && (
            <div role="alert" style={{ marginBottom: 12, padding: "10px 12px", borderRadius: 10, background: "#FCEBEA", color: "#B3261E", fontSize: 14, fontWeight: 500 }}>{erreur}</div>
          )}
          <div style={{ fontSize: 13, fontWeight: 700, letterSpacing: "0.06em", color: GRIS, textTransform: "uppercase" }}>1 · Le jour</div>
          <div style={{ display: "flex", gap: 8, overflowX: "auto", padding: "10px 2px 6px" }}>
            {[...parJour.keys()].map((k) => (
              <button key={k} type="button" style={pastille(k === jour)} onClick={() => { setJour(k); setChoisi(null); }}>
                {formatJour(parJour.get(k)![0], fuseau)}
              </button>
            ))}
          </div>

          <div style={{ fontSize: 13, fontWeight: 700, letterSpacing: "0.06em", color: GRIS, textTransform: "uppercase", marginTop: 14 }}>2 · L'heure</div>
          <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(88px, 1fr))", gap: 8, paddingTop: 10 }}>
            {(jour ? parJour.get(jour) ?? [] : []).map((c) => (
              <button key={c} type="button" style={{ ...pastille(c === choisi), textAlign: "center" }} onClick={() => setChoisi(c)}>
                {formatHeure(c, fuseau)}
              </button>
            ))}
          </div>
          <div style={{ marginTop: 8, fontSize: 12, color: GRIS }}>Heures affichées à ton heure locale ({fuseau.replace("_", " ")}).</div>

          {choisi && (
            <div style={{ marginTop: 18, borderTop: `1px solid ${LIGNE}`, paddingTop: 16 }}>
              <div style={{ fontSize: 15, fontWeight: 700, color: OR_FONCE, textTransform: "capitalize" }}>
                {formatJour(choisi, fuseau)} à {formatHeure(choisi, fuseau)}
              </div>
              {!decalage && (
                <div style={{ display: "grid", gap: 10, marginTop: 12 }}>
                  <div style={{ fontSize: 13, fontWeight: 700, letterSpacing: "0.06em", color: GRIS, textTransform: "uppercase" }}>3 · Tes coordonnées</div>
                  <input style={champ} placeholder="Prénom" autoComplete="given-name" value={prenom} onChange={(e) => setPrenom(e.target.value)} />
                  <input style={champ} placeholder="Nom (facultatif)" autoComplete="family-name" value={nom} onChange={(e) => setNom(e.target.value)} />
                  <input style={champ} placeholder="E-mail" type="email" autoComplete="email" value={email} onChange={(e) => setEmail(e.target.value)} />
                  <div className="albag-tel" style={{ ...champ, padding: "10px 12px" }}>
                    <PhoneInput international defaultCountry="FR" labels={frLocale} value={tel} onChange={setTel} placeholder={ev?.question_telephone ?? "Numéro de téléphone"} />
                  </div>
                  <input tabIndex={-1} autoComplete="off" aria-hidden="true" value={piege} onChange={(e) => setPiege(e.target.value)}
                    style={{ position: "absolute", left: -9999, width: 1, height: 1, opacity: 0 }} name="site_web" />
                  <style>{`.albag-tel .PhoneInput{display:flex;align-items:center;gap:10px}.albag-tel input.PhoneInputInput{flex:1;min-width:0;border:none;outline:none;font-size:16px;color:${ENCRE};background:transparent}`}</style>
                </div>
              )}
              {erreur && <div style={{ marginTop: 10, color: "#B3261E", fontSize: 14, fontWeight: 500 }}>{erreur}</div>}
              <button type="button" disabled={envoi} onClick={confirmer} style={{
                marginTop: 14, width: "100%", padding: "14px 18px", borderRadius: 999, border: "none", cursor: envoi ? "default" : "pointer",
                background: `linear-gradient(180deg, #E2C277, ${OR})`, color: ENCRE, fontSize: 16, fontWeight: 700, opacity: envoi ? 0.7 : 1,
              }}>
                {envoi ? "Un instant…" : decalage ? "Déplacer mon rendez-vous" : "Confirmer le rendez-vous"}
              </button>
              {!decalage && (
                <p style={{ margin: "10px 0 0", fontSize: 12, color: GRIS, lineHeight: 1.5 }}>
                  En confirmant, tu acceptes d'être recontacté(e) au sujet de ta demande.{" "}
                  <a href="https://www.albarakaecosysteme.com/politique-de-confidentialite" target="_blank" rel="noreferrer" style={{ color: OR_FONCE }}>Politique de confidentialité</a>.
                </p>
              )}
            </div>
          )}
        </>
      )}
    </div>
  );
}
