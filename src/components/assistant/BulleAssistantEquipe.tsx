// Assistant équipe : la bulle en bas à droite (demande de Sidali, 29/11/2026).
// Réservée à qui pilote l'équipe des setters : Sabrina (droit d'attribuer les
// leads) et le CEO. Elle pose ses questions en français ; l'edge function
// assistant-equipe lit les vrais chiffres (fonctions ae_*, lecture seule, rien
// sur l'argent) et répond. La conversation tient tant que l'onglet est ouvert.
import { useEffect, useRef, useState } from "react";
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
          className="fixed bottom-24 right-4 z-40 flex h-[min(640px,calc(100dvh-8rem))] w-[min(420px,calc(100vw-2rem))] flex-col overflow-hidden rounded-2xl border border-border bg-card shadow-2xl sm:right-6"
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
      <div className="fixed bottom-6 right-4 z-40 sm:right-6" data-testid="bulle-assistant">
        <button
          type="button"
          onClick={() => setOuvert((v) => !v)}
          aria-label={ouvert ? "Fermer l'assistant équipe" : "Ouvrir l'assistant équipe"}
          title="Assistant équipe"
          className="flex h-14 w-14 items-center justify-center rounded-full gradient-primary text-primary-foreground shadow-xl transition-transform hover:scale-105"
        >
          {ouvert ? <X className="h-6 w-6" /> : <BarChart3 className="h-6 w-6" />}
        </button>
      </div>
    </div>
  );
}
