// Assistant équipe : la bulle en bas à droite (demande de Sidali, 29/11/2026).
// Réservée à qui pilote l'équipe des setters : Sabrina (droit d'attribuer les
// leads) et le CEO. Elle pose ses questions en français ; l'edge function
// assistant-equipe lit les vrais chiffres (fonctions ae_*, lecture seule, rien
// sur l'argent) et répond. La conversation tient tant que l'onglet est ouvert.
// Le bouton se déplace en le faisant glisser (demande de Sidali, 15/12/2026 :
// il cachait le bouton « Com. » des ventes) ; sa place est gardée dans le navigateur.
import { useCallback, useEffect, useRef, useState, type CSSProperties, type PointerEvent as PointerEventReact } from "react";
import ReactMarkdown from "react-markdown";
import { BarChart3, Loader2, RotateCcw, Send, X } from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/hooks/useAuth";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { cn } from "@/lib/utils";

export interface MessageAssistant {
  role: "user" | "assistant";
  content: string;
  erreur?: boolean;
}

export const SUGGESTIONS = [
  "Fais-moi le point du jour sur les setters",
  "Qui n'a encore rien fait aujourd'hui ?",
  "Classe les setters par inscrits cette semaine",
  "Quels portefeuilles ont des leads sans action depuis 48 h ?",
  "Pourquoi on a perdu des leads cette semaine ?",
];

const CLE = "assistant-equipe-conversation";
const CLE_POSITION = "assistant-equipe-position";

/** Place du bouton : distance en pixels au bord droit et au bord bas de l'écran. */
export interface PositionBulle {
  droite: number;
  bas: number;
}

export const TAILLE_BOUTON = 56;
const BORD = 8; // le bouton ne sort jamais de l'écran
const ESPACE = 16; // entre le bouton et la fenêtre de discussion
const SEUIL_GLISSER = 5; // en dessous, c'est un clic
export const POSITION_DEFAUT: PositionBulle = { droite: 24, bas: 24 };

/** Ramène le bouton à l'intérieur de l'écran (après un glisser ou un redimensionnement). */
export function bornerPosition(p: PositionBulle, largeur: number, hauteur: number): PositionBulle {
  const borne = (v: number, max: number) => Math.round(Math.min(Math.max(v, BORD), Math.max(BORD, max)));
  return {
    droite: borne(p.droite, largeur - TAILLE_BOUTON - BORD),
    bas: borne(p.bas, hauteur - TAILLE_BOUTON - BORD),
  };
}

/** La fenêtre de discussion s'ouvre du côté où il y a de la place : au-dessus ou en dessous du bouton, calée à gauche ou à droite. */
export function placerFenetre(p: PositionBulle, largeur: number, hauteur: number): CSSProperties {
  const largeurFenetre = Math.min(420, largeur - 2 * BORD);
  const gauche = largeur - p.droite - TAILLE_BOUTON;
  const haut = hauteur - p.bas - TAILLE_BOUTON;
  const style: CSSProperties = { width: largeurFenetre };

  if (gauche + TAILLE_BOUTON / 2 >= largeur / 2) {
    style.right = Math.max(BORD, Math.min(p.droite, largeur - largeurFenetre - BORD));
  } else {
    style.left = Math.max(BORD, Math.min(gauche, largeur - largeurFenetre - BORD));
  }

  if (haut + TAILLE_BOUTON / 2 >= hauteur / 2) {
    style.bottom = p.bas + TAILLE_BOUTON + ESPACE;
    style.height = Math.min(640, hauteur - (style.bottom as number) - BORD);
  } else {
    style.top = haut + TAILLE_BOUTON + ESPACE;
    style.height = Math.min(640, hauteur - (style.top as number) - BORD);
  }
  return style;
}

function lirePosition(): PositionBulle {
  try {
    const v = JSON.parse(localStorage.getItem(CLE_POSITION) || "null");
    if (v && Number.isFinite(v.droite) && Number.isFinite(v.bas)) return { droite: v.droite, bas: v.bas };
  } catch {
    /* rien d'enregistré */
  }
  return POSITION_DEFAUT;
}

function tailleEcran() {
  return { largeur: window.innerWidth, hauteur: window.innerHeight };
}

/** Qui voit la bulle : le CEO et la personne qui attribue les leads. */
export function peutVoirAssistant(profile: { role?: string | null; can_assign_leads?: boolean | null } | null | undefined) {
  return !!profile && (profile.role === "ceo" || profile.can_assign_leads === true);
}

// Mise en service : tant que c'est false, la bulle n'apparaît qu'avec
// localStorage « assistant-equipe-test » = 1 (essais en production avant ouverture).
const OUVERT = true;
function ouvertIci() {
  if (OUVERT) return true;
  try {
    return localStorage.getItem("assistant-equipe-test") === "1";
  } catch {
    return false;
  }
}

function lire(): MessageAssistant[] {
  try {
    const v = JSON.parse(sessionStorage.getItem(CLE) || "[]");
    return Array.isArray(v) ? v.slice(-40) : [];
  } catch {
    return [];
  }
}

function ecrire(m: MessageAssistant[]) {
  try {
    sessionStorage.setItem(CLE, JSON.stringify(m.slice(-40)));
  } catch {
    /* stockage indisponible : la conversation reste en mémoire */
  }
}

async function messageErreur(error: unknown): Promise<string> {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const ctx = (error as any)?.context;
  if (ctx && typeof ctx.json === "function") {
    try {
      const corps = await ctx.json();
      if (corps?.message) return corps.message;
    } catch {
      /* corps illisible */
    }
  }
  return "Je n'ai pas pu répondre. Vérifie ta connexion et réessaie.";
}

export default function BulleAssistantEquipe() {
  const { profile } = useAuth();
  const [ouvert, setOuvert] = useState(false);
  const [messages, setMessages] = useState<MessageAssistant[]>(lire);
  const [saisie, setSaisie] = useState("");
  const [enCours, setEnCours] = useState(false);
  const fil = useRef<HTMLDivElement>(null);
  const champ = useRef<HTMLTextAreaElement>(null);

  // Déplacement du bouton
  const [ecran, setEcran] = useState(tailleEcran);
  const [position, setPosition] = useState<PositionBulle>(() => {
    const { largeur, hauteur } = tailleEcran();
    return bornerPosition(lirePosition(), largeur, hauteur);
  });
  const glisser = useRef<{ x: number; y: number; depart: PositionBulle; bouge: boolean } | null>(null);
  const vientDeGlisser = useRef(false);

  useEffect(() => {
    const surRedimension = () => {
      const t = tailleEcran();
      setEcran(t);
      setPosition((p) => bornerPosition(p, t.largeur, t.hauteur));
    };
    window.addEventListener("resize", surRedimension);
    return () => window.removeEventListener("resize", surRedimension);
  }, []);

  const debutGlisser = useCallback((e: PointerEventReact<HTMLButtonElement>) => {
    if (e.button !== 0) return;
    glisser.current = { x: e.clientX, y: e.clientY, depart: position, bouge: false };
    e.currentTarget.setPointerCapture?.(e.pointerId);
  }, [position]);

  const pendantGlisser = useCallback((e: PointerEventReact<HTMLButtonElement>) => {
    const g = glisser.current;
    if (!g) return;
    const dx = e.clientX - g.x;
    const dy = e.clientY - g.y;
    if (!g.bouge && Math.hypot(dx, dy) < SEUIL_GLISSER) return;
    g.bouge = true;
    const t = tailleEcran();
    setPosition(bornerPosition({ droite: g.depart.droite - dx, bas: g.depart.bas - dy }, t.largeur, t.hauteur));
  }, []);

  const finGlisser = useCallback((e: PointerEventReact<HTMLButtonElement>) => {
    const g = glisser.current;
    glisser.current = null;
    e.currentTarget.releasePointerCapture?.(e.pointerId);
    if (!g?.bouge) return;
    vientDeGlisser.current = true; // le clic qui suit le glisser n'ouvre pas la fenêtre
    setPosition((p) => {
      try {
        localStorage.setItem(CLE_POSITION, JSON.stringify(p));
      } catch {
        /* stockage indisponible : la place tient jusqu'au rechargement */
      }
      return p;
    });
  }, []);

  const remettreEnPlace = useCallback(() => {
    const t = tailleEcran();
    setPosition(bornerPosition(POSITION_DEFAUT, t.largeur, t.hauteur));
    try {
      localStorage.removeItem(CLE_POSITION);
    } catch {
      /* rien à effacer */
    }
  }, []);

  useEffect(() => ecrire(messages), [messages]);
  useEffect(() => {
    const el = fil.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [messages, enCours, ouvert]);
  useEffect(() => {
    if (ouvert) setTimeout(() => champ.current?.focus(), 50);
  }, [ouvert]);

  if (!peutVoirAssistant(profile) || !ouvertIci()) return null;

  const prenom = (profile?.full_name || "").trim().split(/\s+/)[0] || "";
  const prenomAffiche = prenom ? prenom.charAt(0).toUpperCase() + prenom.slice(1).toLowerCase() : "";

  async function envoyer(texte: string) {
    const question = texte.trim();
    if (!question || enCours) return;
    const suite: MessageAssistant[] = [...messages, { role: "user", content: question }];
    setMessages(suite);
    setSaisie("");
    setEnCours(true);
    try {
      const { data, error } = await supabase.functions.invoke("assistant-equipe", {
        body: { messages: suite.filter((m) => !m.erreur).map(({ role, content }) => ({ role, content })) },
      });
      if (error) throw error;
      setMessages([...suite, { role: "assistant", content: String(data?.reponse ?? "") }]);
    } catch (e) {
      setMessages([...suite, { role: "assistant", content: await messageErreur(e), erreur: true }]);
    } finally {
      setEnCours(false);
    }
  }

  return (
    <div className="print:hidden">
      {ouvert && (
        <div
          role="dialog"
          aria-label="Assistant équipe"
          style={placerFenetre(position, ecran.largeur, ecran.hauteur)}
          className="fixed z-40 flex flex-col overflow-hidden rounded-2xl border border-border bg-card shadow-2xl"
        >
          <div className="flex items-center gap-3 border-b border-border px-4 py-3">
            <div className="flex h-9 w-9 items-center justify-center rounded-full gradient-primary text-primary-foreground">
              <BarChart3 className="h-4 w-4" />
            </div>
            <div className="min-w-0 flex-1">
              <div className="text-sm font-semibold">Assistant équipe</div>
              <div className="text-xs text-muted-foreground">Les chiffres des setters, en direct</div>
            </div>
            {messages.length > 0 && (
              <Button variant="ghost" size="icon" title="Nouvelle conversation" aria-label="Nouvelle conversation" onClick={() => setMessages([])} disabled={enCours}>
                <RotateCcw className="h-4 w-4" />
              </Button>
            )}
            <Button variant="ghost" size="icon" title="Fermer" aria-label="Fermer" onClick={() => setOuvert(false)}>
              <X className="h-4 w-4" />
            </Button>
          </div>

          <div ref={fil} className="flex-1 space-y-3 overflow-y-auto overscroll-contain px-4 py-4">
            {messages.length === 0 && (
              <div className="space-y-3">
                <div className="rounded-2xl rounded-tl-sm bg-muted px-4 py-3 text-sm leading-relaxed">
                  Salamou ‘alaykoum{prenomAffiche ? ` ${prenomAffiche}` : ""} ! Pose-moi une question sur l'équipe des setters :
                  qui a traité quoi, les inscrits, les perdus, les portefeuilles, les leads qui attendent… Je lis les chiffres
                  de la plateforme en direct.
                </div>
                <div className="text-xs font-medium text-muted-foreground">Pour commencer :</div>
                <div className="flex flex-col items-start gap-2">
                  {SUGGESTIONS.map((s) => (
                    <button
                      key={s}
                      type="button"
                      onClick={() => envoyer(s)}
                      className="rounded-full border border-border bg-background px-3 py-1.5 text-left text-xs transition-colors hover:border-primary hover:text-primary"
                    >
                      {s}
                    </button>
                  ))}
                </div>
              </div>
            )}
            {messages.map((m, i) =>
              m.role === "user" ? (
                <div key={i} className="ml-auto w-fit max-w-[85%] whitespace-pre-wrap rounded-2xl rounded-tr-sm gradient-primary px-4 py-2.5 text-sm text-primary-foreground">
                  {m.content}
                </div>
              ) : (
                <div
                  key={i}
                  className={cn(
                    "max-w-[92%] rounded-2xl rounded-tl-sm px-4 py-3 text-sm leading-relaxed",
                    m.erreur ? "border border-destructive/40 bg-destructive/10 text-destructive" : "bg-muted",
                    "[&_p]:my-1.5 [&_ul]:my-1.5 [&_ul]:list-disc [&_ul]:pl-5 [&_ol]:my-1.5 [&_ol]:list-decimal [&_ol]:pl-5 [&_li]:my-0.5 [&_strong]:font-semibold",
                  )}
                >
                  <ReactMarkdown>{m.content}</ReactMarkdown>
                </div>
              ),
            )}
            {enCours && (
              <div className="flex w-fit items-center gap-2 rounded-2xl rounded-tl-sm bg-muted px-4 py-3 text-sm text-muted-foreground">
                <Loader2 className="h-4 w-4 animate-spin" /> Je regarde les chiffres…
              </div>
            )}
          </div>

          <form
            className="flex items-end gap-2 border-t border-border p-3"
            onSubmit={(e) => {
              e.preventDefault();
              envoyer(saisie);
            }}
          >
            <Textarea
              ref={champ}
              value={saisie}
              onChange={(e) => setSaisie(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter" && !e.shiftKey) {
                  e.preventDefault();
                  envoyer(saisie);
                }
              }}
              rows={1}
              placeholder="Ta question sur l'équipe…"
              className="max-h-32 min-h-[40px] resize-none text-sm"
              disabled={enCours}
            />
            <Button type="submit" size="icon" disabled={enCours || !saisie.trim()} aria-label="Envoyer">
              <Send className="h-4 w-4" />
            </Button>
          </form>
        </div>
      )}

      {/* Le placement fixe est sur l'enveloppe : la classe gradient-primary impose
          position: relative (index.css) et collait le bouton en haut de l'écran. */}
      <div
        className="fixed z-40"
        style={{ right: position.droite, bottom: position.bas }}
        data-testid="bulle-assistant"
      >
        <button
          type="button"
          onPointerDown={debutGlisser}
          onPointerMove={pendantGlisser}
          onPointerUp={finGlisser}
          onPointerCancel={finGlisser}
          onClick={() => {
            if (vientDeGlisser.current) {
              vientDeGlisser.current = false;
              return;
            }
            setOuvert((v) => !v);
          }}
          onDoubleClick={remettreEnPlace}
          aria-label={ouvert ? "Fermer l'assistant équipe" : "Ouvrir l'assistant équipe"}
          title="Assistant équipe — fais-moi glisser pour me déplacer (double-clic : retour en bas à droite)"
          className="flex h-14 w-14 cursor-grab touch-none select-none items-center justify-center rounded-full gradient-primary text-primary-foreground shadow-xl transition-transform hover:scale-105 active:cursor-grabbing"
        >
          {ouvert ? <X className="h-6 w-6" /> : <BarChart3 className="h-6 w-6" />}
        </button>
      </div>
    </div>
  );
}
