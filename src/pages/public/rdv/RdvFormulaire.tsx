// RdvFormulaire — formulaire post-conférence v2 (cahier de Sidali, 28/11/2026).
//
// Remplace les 5 questions oui/non de RdvQuestions sur /rdv/questions et
// /rdv-rediffusion/questions. Une question par écran :
//   Q1 conférence en entier   (Non → message + « Revenir à la question »)
//   Q2 motivations (multiple) (ne disqualifie jamais)
//   Q3 rejoindre l'écosystème (Oui / J'hésite → suite ; Non → fin sans relance)
//   Q4 faire les causes       (Non → fin, disqualifié)
//   Q5 investissement         (Non → message + « Revenir à la question »)
//   Q6 deux budgets en €      (le serveur décide : refus si les deux < seuil)
//   Q7 engagement (case)      → agenda du closer (/…/calendly)
//
// Chaque réponse part au serveur (action « reponse ») au moment du clic : la
// fiche du prospect et l'endroit où il s'est arrêté sont donc toujours à jour
// côté closers, même s'il ferme la page.

import { useEffect, useRef, useState } from "react";
import { useLocation, useNavigate } from "react-router-dom";
import { supabase } from "@/integrations/supabase/client";
import logo from "@/assets/al-baraka-logo-v2.png";
import { Check, ChevronLeft } from "lucide-react";
import { THEME, baseCourante, getStoredLeadId, parcoursCourant } from "./rdvShared";
import {
  BOUTON_RETOUR, FINS, MESSAGES_RETOUR, NB_QUESTIONS, Q1, Q2, Q3, Q4, Q5, Q6, Q7, VERSION_FORMULAIRE,
  type Choix,
} from "./formulaireV2";

type Ecran = 1 | 2 | 3 | 4 | 5 | 6 | 7 | "msg1" | "msg5" | "fin_q3" | "fin_q4" | "fin_budget";

type Reponses = {
  q1?: string; q2?: string[]; q2_autre?: string; q3?: string; q4?: string; q5?: string;
  q6_depart?: string; q6_mensuel?: string; q7?: boolean;
};

const ERREUR = "Une erreur est survenue. Merci de réessayer.";

export default function RdvFormulaire() {
  const navigate = useNavigate();
  const { pathname } = useLocation();
  const base = baseCourante(pathname);
  const parcours = parcoursCourant(pathname);

  const [leadId, setLeadId] = useState<string | null>(null);
  const [ecran, setEcran] = useState<Ecran>(1);
  const [rep, setRep] = useState<Reponses>({});
  const [envoi, setEnvoi] = useState(false);
  const [erreur, setErreur] = useState<string | null>(null);
  const verrou = useRef(false);

  useEffect(() => {
    const id = getStoredLeadId();
    if (!id) { navigate(base, { replace: true }); return; }
    setLeadId(id);
  }, [navigate, base]);

  /** Envoie une réponse. Renvoie la réponse du serveur, ou null en cas d'échec. */
  async function envoyer(question: number, valeur: unknown): Promise<{ suite?: string } | null> {
    if (verrou.current || !leadId) return null;
    verrou.current = true;
    setEnvoi(true);
    setErreur(null);
    try {
      const { data, error } = await supabase.functions.invoke<{ ok?: boolean; suite?: string }>("rdv-funnel-submit", {
        body: { action: "reponse", version: VERSION_FORMULAIRE, lead_id: leadId, question, valeur },
      });
      if (error || !data?.ok) { setErreur(ERREUR); return null; }
      return data;
    } catch {
      setErreur(ERREUR);
      return null;
    } finally {
      verrou.current = false;
      setEnvoi(false);
    }
  }

  async function choixUnique(q: 1 | 3 | 4 | 5, valeur: string) {
    setRep((r) => ({ ...r, [`q${q}`]: valeur }));
    const ok = await envoyer(q, valeur);
    if (!ok) return;
    if (q === 1) setEcran(valeur === "oui" ? 2 : "msg1");
    if (q === 3) setEcran(valeur === "non" ? "fin_q3" : 4);
    if (q === 4) setEcran(valeur === "non" ? "fin_q4" : 5);
    if (q === 5) setEcran(valeur === "non" ? "msg5" : 6);
  }

  async function validerQ2() {
    const ok = await envoyer(2, { choix: rep.q2 ?? [], autre: rep.q2?.includes("autre") ? (rep.q2_autre ?? "").trim() : null });
    if (ok) setEcran(3);
  }

  async function validerQ6() {
    const res = await envoyer(6, { depart: Number(rep.q6_depart), mensuel: Number(rep.q6_mensuel) });
    if (!res) return;
    setEcran(res.suite === "refus" ? "fin_budget" : 7);
  }

  async function validerQ7() {
    const ok = await envoyer(7, true);
    if (ok) navigate(`${base}/calendly`);
  }

  function precedent() {
    setErreur(null);
    if (ecran === 1) { navigate(`${base}/coordonnees`); return; }
    if (typeof ecran === "number") setEcran((ecran - 1) as Ecran);
  }

  if (!leadId) return <Fond><div className="rdvf-spin" /></Fond>;

  const numero = typeof ecran === "number" ? ecran : ecran === "msg1" ? 1 : ecran === "msg5" ? 5 : null;
  const q2Valide = (rep.q2?.length ?? 0) > 0 && (!rep.q2?.includes("autre") || (rep.q2_autre ?? "").trim().length >= 2);
  const montantValide = (v?: string) => v !== undefined && v !== "" && /^\d{1,7}$/.test(v);
  const q6Valide = montantValide(rep.q6_depart) && montantValide(rep.q6_mensuel);

  return (
    <Fond>
      <div style={{ position: "relative", zIndex: 1, width: "100%", maxWidth: 580 }}>
        <div style={{ textAlign: "center", marginBottom: 28 }}>
          <img src={logo} alt="AL BARAKA" style={{ width: 56, height: 56, objectFit: "contain", margin: "0 auto 22px", display: "block", filter: "drop-shadow(0 0 18px rgba(201,160,78,0.24))" }} />
          {numero !== null && <Progression n={numero} />}
        </div>

        <div key={String(ecran)} className="rdvf-carte" data-ecran={String(ecran)}>
          {ecran === 1 && <Question n={1} titre={Q1.titre}><Options choix={Q1.choix} actif={rep.q1} desactive={envoi} onChoix={(v) => choixUnique(1, v)} /></Question>}

          {ecran === "msg1" && <MessageRetour texte={MESSAGES_RETOUR[parcours].q1} onRetour={() => setEcran(1)} />}

          {ecran === 2 && (
            <Question n={2} titre={Q2.titre} aide={Q2.aide}>
              <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
                {Q2.choix.map((c) => {
                  const coche = rep.q2?.includes(c.valeur) ?? false;
                  return (
                    <button key={c.valeur} type="button" className={`rdvf-opt${coche ? " on" : ""}`} aria-pressed={coche}
                      onClick={() => setRep((r) => {
                        const l = new Set(r.q2 ?? []);
                        if (l.has(c.valeur)) l.delete(c.valeur); else l.add(c.valeur);
                        return { ...r, q2: [...l] };
                      })}>
                      <span className={`rdvf-case${coche ? " on" : ""}`}>{coche && <Check size={13} strokeWidth={3} />}</span>
                      {c.libelle}
                    </button>
                  );
                })}
                {rep.q2?.includes("autre") && (
                  <input className="rdvf-champ" autoFocus placeholder="Précisez…" value={rep.q2_autre ?? ""} maxLength={200}
                    onChange={(e) => setRep((r) => ({ ...r, q2_autre: e.target.value }))} />
                )}
              </div>
              <Continuer actif={q2Valide && !envoi} onClick={validerQ2} />
            </Question>
          )}

          {ecran === 3 && <Question n={3} titre={Q3.titre}><Options choix={Q3.choix} actif={rep.q3} desactive={envoi} onChoix={(v) => choixUnique(3, v)} /></Question>}
          {ecran === 4 && <Question n={4} titre={Q4.titre}><Options choix={Q4.choix} actif={rep.q4} desactive={envoi} onChoix={(v) => choixUnique(4, v)} /></Question>}
          {ecran === 5 && <Question n={5} titre={Q5.titre}><Options choix={Q5.choix} actif={rep.q5} desactive={envoi} onChoix={(v) => choixUnique(5, v)} /></Question>}

          {ecran === "msg5" && <MessageRetour texte={MESSAGES_RETOUR[parcours].q5} onRetour={() => setEcran(5)} />}

          {ecran === 6 && (
            <Question n={6} titre={Q6.titre}>
              <div style={{ display: "flex", flexDirection: "column", gap: 18 }}>
                <Montant id="q6-depart" libelle={Q6.depart} valeur={rep.q6_depart} onChange={(v) => setRep((r) => ({ ...r, q6_depart: v }))} />
                <Montant id="q6-mensuel" libelle={Q6.mensuel} valeur={rep.q6_mensuel} onChange={(v) => setRep((r) => ({ ...r, q6_mensuel: v }))} />
              </div>
              <Continuer actif={q6Valide && !envoi} onClick={validerQ6} />
            </Question>
          )}

          {ecran === 7 && (
            <Question n={7} titre={Q7.titre}>
              <label className={`rdvf-opt${rep.q7 ? " on" : ""}`} style={{ cursor: "pointer" }}>
                <input type="checkbox" checked={!!rep.q7} onChange={(e) => setRep((r) => ({ ...r, q7: e.target.checked }))} style={{ position: "absolute", opacity: 0, width: 1, height: 1 }} />
                <span className={`rdvf-case${rep.q7 ? " on" : ""}`}>{rep.q7 && <Check size={13} strokeWidth={3} />}</span>
                {Q7.engagement}
              </label>
              <Continuer actif={!!rep.q7 && !envoi} onClick={validerQ7} libelle={Q7.bouton} />
            </Question>
          )}

          {ecran === "fin_q3" && <Fin {...FINS.q3} />}
          {ecran === "fin_q4" && <Fin {...FINS.q4} />}
          {ecran === "fin_budget" && <Fin titre={FINS.budget.titre} texte={FINS.budget.texte} />}

          {erreur && <div className="rdvf-erreur">{erreur}</div>}
        </div>

        {typeof ecran === "number" && (
          <div style={{ display: "flex", justifyContent: "center", marginTop: 20 }}>
            <button type="button" className="rdvf-retour" onClick={precedent} disabled={envoi}>
              <ChevronLeft size={14} />
              {ecran === 1 ? "Retour aux coordonnées" : "Question précédente"}
            </button>
          </div>
        )}
      </div>
    </Fond>
  );
}

// ─── Morceaux d'écran ────────────────────────────────────────────────────

function Fond({ children }: { children: React.ReactNode }) {
  return (
    <div style={{ minHeight: "100vh", background: THEME.bg, color: THEME.cream, position: "relative", overflow: "hidden", fontFamily: '"Inter", -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif', display: "flex", alignItems: "flex-start", justifyContent: "center", padding: "40px 20px 60px" }}>
      <div aria-hidden style={{ position: "absolute", inset: 0, background: "radial-gradient(ellipse at top, rgba(201,160,78,0.10) 0%, rgba(10,9,8,0) 55%)", pointerEvents: "none" }} />
      {children}
      <style>{CSS}</style>
    </div>
  );
}

function Progression({ n }: { n: number }) {
  return (
    <div style={{ display: "flex", alignItems: "center", gap: 12, maxWidth: 320, marginInline: "auto" }}>
      <div style={{ flex: 1, height: 4, borderRadius: 999, background: THEME.goldDim, overflow: "hidden" }}>
        <div style={{ height: "100%", width: `${Math.round((n / NB_QUESTIONS) * 100)}%`, background: `linear-gradient(90deg, ${THEME.gold} 0%, ${THEME.goldBright} 100%)`, borderRadius: 999, transition: "width 280ms ease" }} />
      </div>
      <div style={{ fontSize: 11, color: THEME.gold, letterSpacing: "0.08em", fontVariantNumeric: "tabular-nums" }}>{n} / {NB_QUESTIONS}</div>
    </div>
  );
}

function Question({ n, titre, aide, children }: { n: number; titre: string; aide?: string; children: React.ReactNode }) {
  return (
    <>
      <div className="rdvf-sur">Question {n} sur {NB_QUESTIONS}</div>
      <h2 className="rdvf-titre" style={{ marginBottom: aide ? 8 : 28 }}>{titre}</h2>
      {aide && <p style={{ margin: "0 0 22px", color: THEME.creamMuted, fontSize: 13.5 }}>{aide}</p>}
      {children}
    </>
  );
}

function Options({ choix, actif, desactive, onChoix }: { choix: Choix[]; actif?: string; desactive: boolean; onChoix: (v: string) => void }) {
  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
      {choix.map((c, i) => (
        <button key={c.valeur} type="button" disabled={desactive} onClick={() => onChoix(c.valeur)}
          className={`rdvf-opt${i === 0 ? " premier" : ""}${actif === c.valeur ? " on" : ""}`}>
          {c.libelle}
        </button>
      ))}
    </div>
  );
}

function Montant({ id, libelle, valeur, onChange }: { id: string; libelle: string; valeur?: string; onChange: (v: string) => void }) {
  return (
    <div>
      <label htmlFor={id} style={{ display: "block", fontSize: 14.5, lineHeight: 1.45, marginBottom: 8 }}>{libelle}</label>
      <div className="rdvf-montant">
        <input id={id} inputMode="numeric" autoComplete="off" value={valeur ?? ""} placeholder="___"
          onChange={(e) => onChange(e.target.value.replace(/[^\d]/g, "").slice(0, 7))} />
        <span>€</span>
      </div>
    </div>
  );
}

function Continuer({ actif, onClick, libelle = "Continuer" }: { actif: boolean; onClick: () => void; libelle?: string }) {
  return <button type="button" className="rdvf-continuer" disabled={!actif} onClick={onClick}>{libelle}</button>;
}

function MessageRetour({ texte, onRetour }: { texte: string; onRetour: () => void }) {
  return (
    <>
      <p style={{ fontSize: 17, lineHeight: 1.6, margin: "0 0 26px" }}>{texte}</p>
      <button type="button" className="rdvf-continuer" style={{ marginTop: 0 }} onClick={onRetour}>{BOUTON_RETOUR}</button>
    </>
  );
}

function Fin({ titre, texte }: { titre: string; texte: string }) {
  return (
    <div style={{ textAlign: "center", padding: "6px 0" }}>
      {titre && <h2 className="rdvf-titre" style={{ marginBottom: 16 }}>{titre}</h2>}
      <p style={titre ? { color: THEME.creamMuted, fontSize: 15.5, lineHeight: 1.65, margin: 0 } : { color: THEME.cream, fontSize: 17, lineHeight: 1.65, margin: 0 }}>{texte}</p>
    </div>
  );
}

const CSS = `
@keyframes rdvf-in { from { opacity: 0; transform: translateY(6px); } to { opacity: 1; transform: none; } }
@keyframes rdvf-tourne { to { transform: rotate(360deg); } }
.rdvf-spin { width: 40px; height: 40px; margin-top: 30vh; border-radius: 50%; border: 3px solid ${THEME.goldDim}; border-top-color: ${THEME.gold}; animation: rdvf-tourne .9s linear infinite; }
.rdvf-carte { background: ${THEME.bgSoft}; border: 1px solid ${THEME.goldLine}; border-radius: 18px; padding: 30px 28px 28px; box-shadow: 0 20px 60px rgba(0,0,0,.5); animation: rdvf-in .4s ease-out; }
.rdvf-sur { font-size: 10.5px; letter-spacing: .22em; text-transform: uppercase; color: ${THEME.gold}; margin-bottom: 12px; }
.rdvf-titre { font-size: 22px; font-weight: 600; line-height: 1.35; margin: 0; color: ${THEME.cream}; }
.rdvf-opt { position: relative; display: flex; align-items: center; gap: 12px; width: 100%; background: transparent; color: ${THEME.cream}; font: inherit; font-weight: 500; font-size: 14.5px; padding: 14px 18px; border-radius: 12px; border: 1px solid ${THEME.goldLine}; cursor: pointer; text-align: left; line-height: 1.45; transition: background .12s, border-color .12s; }
.rdvf-opt:hover:not(:disabled) { background: rgba(201,160,78,.06); border-color: ${THEME.gold}; }
.rdvf-opt.premier { background: linear-gradient(180deg, ${THEME.goldBright} 0%, ${THEME.gold} 100%); color: #1A1407; font-weight: 600; border-color: transparent; box-shadow: 0 4px 18px rgba(201,160,78,.22); }
.rdvf-opt.premier:hover:not(:disabled) { background: linear-gradient(180deg, ${THEME.goldBright} 0%, ${THEME.gold} 100%); transform: translateY(-1px); }
.rdvf-opt.on { border-color: ${THEME.gold}; background: rgba(201,160,78,.10); }
.rdvf-opt:disabled { opacity: .6; cursor: default; }
.rdvf-case { flex: none; width: 20px; height: 20px; border-radius: 6px; border: 1.5px solid ${THEME.goldLine}; display: inline-flex; align-items: center; justify-content: center; color: #1A1407; }
.rdvf-case.on { background: ${THEME.gold}; border-color: ${THEME.gold}; }
.rdvf-champ { width: 100%; box-sizing: border-box; background: #0D0D0D; color: ${THEME.cream}; border: 1px solid ${THEME.goldLine}; border-radius: 10px; padding: 12px 14px; font: inherit; font-size: 14.5px; outline: none; }
.rdvf-champ:focus { border-color: ${THEME.gold}; }
.rdvf-montant { display: flex; align-items: center; gap: 10px; background: #0D0D0D; border: 1px solid ${THEME.goldLine}; border-radius: 10px; padding: 0 16px; max-width: 220px; }
.rdvf-montant:focus-within { border-color: ${THEME.gold}; }
.rdvf-montant input { flex: 1; min-width: 0; background: transparent; border: none; outline: none; color: ${THEME.cream}; font: inherit; font-size: 18px; font-weight: 600; padding: 12px 0; font-variant-numeric: tabular-nums; }
.rdvf-montant input::placeholder { color: ${THEME.creamDim}; font-weight: 400; }
.rdvf-montant span { color: ${THEME.gold}; font-weight: 600; font-size: 17px; }
.rdvf-continuer { display: block; width: 100%; margin-top: 24px; background: linear-gradient(180deg, ${THEME.goldBright} 0%, ${THEME.gold} 100%); color: #1A1407; font: inherit; font-weight: 600; font-size: 15px; padding: 14px 20px; border-radius: 12px; border: none; cursor: pointer; box-shadow: 0 4px 18px rgba(201,160,78,.22); }
.rdvf-continuer:disabled { background: ${THEME.goldDim}; color: ${THEME.creamDim}; box-shadow: none; cursor: not-allowed; }
.rdvf-retour { background: transparent; color: ${THEME.creamMuted}; border: none; font: inherit; font-size: 13px; cursor: pointer; padding: 6px 12px; display: flex; align-items: center; gap: 6px; }
.rdvf-retour:hover { color: ${THEME.cream}; }
.rdvf-erreur { margin-top: 16px; padding: 10px 14px; border-radius: 8px; background: rgba(224,138,106,.10); border: 1px solid rgba(224,138,106,.35); color: ${THEME.danger}; font-size: 13px; }
`;
