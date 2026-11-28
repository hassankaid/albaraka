// Pages publiques du moteur de rendez-vous interne (28/11/2026) :
//   /reserver/:cle            — page de réservation autonome (liens partagés,
//                               coaching payant avec ?jeton=…)
//   /rendez-vous/:jeton       — « gérer mon rendez-vous » (lien des e-mails) :
//                               déplacer ou annuler.
import { useEffect, useState } from "react";
import { useParams, useSearchParams } from "react-router-dom";
import ReservationAgenda from "@/components/agenda/ReservationAgenda";
import {
  appelAgenda, CALENDLY_D_ORIGINE, ErreurAgenda, formatHeure, formatJour, fuseauDuNavigateur, lienReservation, useAgendaActif,
  type EvenementPublic, type RdvPublic,
} from "@/components/agenda/agendaApi";

const FOND = "#0A0A0A";
const OR = "#C9A04E";
const CREME = "#F5F1E6";
const CREME_DOUX = "rgba(245,241,230,0.66)";

function Cadre({ titre, children, large }: { titre: string; children: React.ReactNode; large?: boolean }) {
  useEffect(() => { document.title = `${titre} — Al Baraka`; }, [titre]);
  return (
    <div style={{ minHeight: "100vh", background: FOND, color: CREME, fontFamily: "'Poppins', system-ui, sans-serif", padding: "36px 16px 60px" }}>
      <div style={{ maxWidth: large ? 1060 : 560, margin: "0 auto" }}>
        <div style={{ textAlign: "center", letterSpacing: "0.3em", fontSize: 13, color: OR, fontWeight: 600 }}>AL BARAKA</div>
        <h1 style={{ textAlign: "center", fontSize: 26, margin: "14px 0 24px", fontWeight: 700 }}>{titre}</h1>
        {children}
      </div>
    </div>
  );
}

export function PageReservation() {
  const { cle = "" } = useParams();
  const [sp] = useSearchParams();
  const jeton = sp.get("jeton");
  const [fait, setFait] = useState<{ rdv: RdvPublic; ev: EvenementPublic | null } | null>(null);
  if (fait) return <Confirmation rdv={fait.rdv} ev={fait.ev} />;
  return (
    <Cadre titre="Prendre rendez-vous" large>
      <ReservationAgenda cle={cle} jeton={jeton} onReserve={(r, redirection, ev) => { if (!redirection) setFait({ rdv: r, ev: ev ?? null }); }} />
    </Cadre>
  );
}

/** Confirmation sur place, pour un agenda sans page de confirmation dédiée (comme l'écran final de Calendly). */
function Confirmation({ rdv, ev }: { rdv: RdvPublic; ev: EvenementPublic | null }) {
  const fuseau = fuseauDuNavigateur();
  const lieu = ev?.lieu_type === "telephone" ? "On t'appelle au numéro indiqué" : ev?.lieu_type === "zoom" ? "Visio Zoom : le lien est dans ton e-mail" : null;
  const ligne = (libelle: string, valeur: string) => (
    <div style={{ display: "flex", gap: 14, padding: "10px 0", borderTop: "1px solid rgba(201,160,78,0.18)" }}>
      <span style={{ width: 70, flex: "none", color: CREME_DOUX, fontSize: 14 }}>{libelle}</span>
      <span style={{ fontWeight: 600, fontSize: 15 }}>{valeur}</span>
    </div>
  );
  return (
    <Cadre titre="C'est confirmé !">
      <div style={{ display: "flex", justifyContent: "center", margin: "-6px 0 20px" }}>
        <div style={{ width: 64, height: 64, borderRadius: "50%", background: "rgba(201,160,78,0.16)", display: "grid", placeItems: "center" }}>
          <svg width="32" height="32" viewBox="0 0 24 24" fill="none" stroke={OR} strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="m5 12.5 4.5 4.5L19 7.5" /></svg>
        </div>
      </div>
      <div style={{ background: "rgba(245,241,230,0.05)", border: "1px solid rgba(201,160,78,0.3)", borderRadius: 18, padding: "18px 20px 8px" }}>
        {ev && <div style={{ fontSize: 13, color: OR, fontWeight: 600, letterSpacing: "0.06em", textTransform: "uppercase", marginBottom: 10 }}>{ev.nom}</div>}
        {ligne("Quand", `${formatJour(rdv.debut, fuseau)} à ${formatHeure(rdv.debut, fuseau)}`)}
        {ev && ligne("Durée", `${ev.duree_min} min`)}
        {lieu && ligne("Où", lieu)}
        {rdv.hote && ligne("Avec", rdv.hote)}
      </div>
      <p style={{ textAlign: "center", color: CREME_DOUX, lineHeight: 1.6, margin: "20px 0 0" }}>
        Tu vas recevoir un e-mail de confirmation avec une invitation pour ton agenda.
      </p>
      <p style={{ textAlign: "center", marginTop: 16 }}>
        <a href={`/rendez-vous/${rdv.jeton_gestion}`} style={{ color: OR, fontWeight: 600 }}>Déplacer ou annuler</a>
      </p>
    </Cadre>
  );
}

type Gestion = { evenement: EvenementPublic; rdv: RdvPublic; modifiable: boolean };

export function GestionRendezVous() {
  const { jeton = "" } = useParams();
  const fuseau = fuseauDuNavigateur();
  const [g, setG] = useState<Gestion | null>(null);
  const [erreur, setErreur] = useState<string | null>(null);
  const [mode, setMode] = useState<"vue" | "deplacer" | "annuler">("vue");
  const [motif, setMotif] = useState("");
  const [envoi, setEnvoi] = useState(false);
  const [message, setMessage] = useState<string | null>(null);

  const charger = () =>
    appelAgenda<Gestion>({ action: "gestion", jeton_gestion: jeton })
      .then(setG)
      .catch((e: ErreurAgenda) => setErreur(e.code === "rdv_introuvable" ? "Ce lien n'est pas valide." : "Le service ne répond pas. Réessaie dans un instant."));
  useEffect(() => { charger(); }, [jeton]); // eslint-disable-line react-hooks/exhaustive-deps

  async function annuler() {
    setEnvoi(true);
    try {
      await appelAgenda({ action: "annuler", jeton_gestion: jeton, motif: motif.trim() || null });
      setMessage("Ton rendez-vous est annulé.");
      setMode("vue");
      await charger();
    } catch (e) {
      setMessage((e as ErreurAgenda).code === "trop_tard" ? "Ce rendez-vous ne peut plus être annulé." : "L'annulation n'a pas abouti. Réessaie.");
    } finally {
      setEnvoi(false);
    }
  }

  if (erreur) return <Cadre titre="Mon rendez-vous"><p style={{ textAlign: "center", color: CREME_DOUX }}>{erreur}</p></Cadre>;
  if (!g) return <Cadre titre="Mon rendez-vous"><p style={{ textAlign: "center", color: CREME_DOUX }}>Chargement…</p></Cadre>;

  const bouton = (plein: boolean): React.CSSProperties => ({
    flex: 1, padding: "13px 16px", borderRadius: 999, fontSize: 15, fontWeight: 700, cursor: "pointer",
    border: `1.5px solid ${OR}`, background: plein ? OR : "transparent", color: plein ? "#1A1206" : OR,
  });
  const annule = g.rdv.statut === "annule";

  return (
    <Cadre titre="Mon rendez-vous" large={mode === "deplacer"}>
      <div style={{ maxWidth: 560, margin: "0 auto", background: "rgba(245,241,230,0.05)", border: "1px solid rgba(201,160,78,0.3)", borderRadius: 18, padding: "20px 20px" }}>
        <div style={{ fontSize: 13, color: OR, fontWeight: 600, letterSpacing: "0.06em", textTransform: "uppercase" }}>{g.evenement.nom}</div>
        <div style={{ fontSize: 20, fontWeight: 700, marginTop: 8, textDecoration: annule ? "line-through" : "none" }}>
          {/* Majuscule au premier mot seulement (« capitalize » donnait « Mercredi 2 Décembre À 09:30 »). */}
          {(() => { const t = `${formatJour(g.rdv.debut, fuseau)} à ${formatHeure(g.rdv.debut, fuseau)}`; return t.charAt(0).toUpperCase() + t.slice(1); })()}
        </div>
        <div style={{ color: CREME_DOUX, marginTop: 6, fontSize: 14 }}>
          {g.evenement.duree_min} min · {g.evenement.lieu_type === "telephone" ? "on t'appelle au numéro indiqué" : g.evenement.lieu_type === "zoom" ? "visio Zoom" : ""}
          {annule ? " · annulé" : ""}
        </div>
      </div>

      {g.rdv.visio_url && (
        <p style={{ textAlign: "center", marginTop: 18 }}>
          <a href={g.rdv.visio_url} target="_blank" rel="noreferrer" style={{ display: "inline-block", padding: "12px 22px", borderRadius: 999, background: OR, color: "#1A1206", fontWeight: 700, textDecoration: "none" }}>
            Rejoindre la visio Zoom
          </a>
        </p>
      )}

      {message && <p style={{ textAlign: "center", marginTop: 18, color: CREME }}>{message}</p>}

      {annule && (
        <p style={{ textAlign: "center", marginTop: 18 }}>
          <a href={lienReservation(g.evenement.cle)} style={{ color: OR, fontWeight: 600 }}>Reprendre un rendez-vous</a>
        </p>
      )}

      {g.modifiable && mode === "vue" && (
        <div style={{ display: "flex", gap: 12, marginTop: 20 }}>
          <button type="button" style={bouton(true)} onClick={() => setMode("deplacer")}>Déplacer</button>
          <button type="button" style={bouton(false)} onClick={() => setMode("annuler")}>Annuler</button>
        </div>
      )}
      {!g.modifiable && !annule && <p style={{ textAlign: "center", marginTop: 18, color: CREME_DOUX }}>Ce rendez-vous ne peut plus être modifié en ligne.</p>}

      {mode === "deplacer" && (
        <div style={{ marginTop: 20 }}>
          <ReservationAgenda
            cle={g.evenement.cle}
            decalage={{ jetonGestion: jeton, onDecale: async () => { setMessage("C'est déplacé. Tu vas recevoir un e-mail de confirmation."); setMode("vue"); await charger(); } }}
          />
          <p style={{ textAlign: "center", marginTop: 12 }}>
            <button type="button" onClick={() => setMode("vue")} style={{ background: "none", border: "none", color: CREME_DOUX, cursor: "pointer", textDecoration: "underline" }}>Retour</button>
          </p>
        </div>
      )}

      {mode === "annuler" && (
        <div style={{ marginTop: 20 }}>
          <textarea value={motif} onChange={(e) => setMotif(e.target.value)} placeholder="Un mot sur la raison (facultatif)" rows={3}
            style={{ width: "100%", boxSizing: "border-box", borderRadius: 12, padding: 12, fontSize: 15, border: "1px solid rgba(201,160,78,0.35)", background: "rgba(245,241,230,0.04)", color: CREME }} />
          <div style={{ display: "flex", gap: 12, marginTop: 12 }}>
            <button type="button" disabled={envoi} style={bouton(true)} onClick={annuler}>{envoi ? "Un instant…" : "Confirmer l'annulation"}</button>
            <button type="button" style={bouton(false)} onClick={() => setMode("vue")}>Retour</button>
          </div>
        </div>
      )}
    </Cadre>
  );
}

/**
 * /prendre-rdv/:cle — lien PERMANENT à partager (e-mails, Systeme.io, réseaux,
 * Discord). Agenda ouvert chez nous → notre page de réservation ; sinon →
 * Calendly. Il survit à la résiliation de Calendly. Les paramètres de
 * l'adresse (utm_*, src…) suivent.
 */
export function AiguillageRdv() {
  const { cle = "" } = useParams();
  const actif = useAgendaActif(cle);
  useEffect(() => {
    if (actif === null) return;
    const qs = window.location.search;
    const calendly = CALENDLY_D_ORIGINE[cle];
    const cible = actif ? `${lienReservation(cle)}${qs}` : calendly ? `${calendly}${qs}` : lienReservation(cle);
    window.location.replace(cible);
  }, [actif, cle]);
  return <Cadre titre="Prise de rendez-vous"><p style={{ textAlign: "center", color: CREME_DOUX }}>Un instant…</p></Cadre>;
}
