// Réponses au formulaire post-conférence (v2 du 28/11/2026, cahier de Sidali ;
// v1 à 5 questions oui/non pour les calls réservés avant la mise en ligne),
// affichées aux closers sur la fiche lead (ProcessLeadModal) et dans la fenêtre
// du call (ProcessCallModal) : motivations bien visibles, « Bismillah » ou
// « J'hésite », les deux budgets, et l'endroit où la personne s'est arrêtée.
//
// Lecture par la fonction rdv_postconf_fiche (security definer) : la table
// rdv_funnel_leads reste fermée aux lectures directes.

import { useQuery } from "@tanstack/react-query";
import { ClipboardList, PhoneCall } from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import { LIBELLES_FICHE, etapeEnClair } from "@/pages/public/rdv/formulaireV2";
import { HistoriqueRappel, type EntreeRappel } from "@/components/leads/RappelsPostConf";

export type FichePostConf = {
  version?: 1 | 2;
  statut?: string | null;
  disqualifie_a?: number | null;
  rappel_question?: number | null;
  parcours: "standard" | "rediffusion" | null;
  created_at: string;
  derniere_activite_at: string | null;
  etape: string | null;
  reponses: {
    q1?: string; q2?: { choix: string[]; autre?: string | null }; q3?: string; q4?: string; q5?: string;
    q6?: { depart: number; mensuel: number }; q7?: boolean;
  };
  /** Rappels « À rappeler aujourd'hui » de ce formulaire (06/12/2026). */
  historique?: EntreeRappel[];
};

const euros = (n?: number) => (typeof n === "number" ? `${n.toLocaleString("fr-FR")} €` : "—");

export function ReponsesPostConf({ email, telephone }: { email?: string | null; telephone?: string | null }) {
  const { data } = useQuery({
    queryKey: ["rdv_postconf_fiche", email ?? "", telephone ?? ""],
    enabled: !!(email || telephone),
    queryFn: async () => {
      const { data, error } = await (supabase.rpc as any)("rdv_postconf_fiche", {
        p_email: email ?? null,
        p_telephone: telephone ?? null,
      });
      if (error) throw error;
      return (data ?? null) as FichePostConf | null;
    },
  });
  if (!data) return null;
  return (
    <div className="space-y-2">
      <EncadreReponses fiche={data} />
      {!!data.historique?.length && (
        <div className="rounded-lg border border-border bg-muted/30 p-3 space-y-2" data-testid="rappels-postconf">
          <div className="flex items-center gap-2">
            <PhoneCall className="h-4 w-4 text-sky-300" />
            <h4 className="text-sm font-semibold text-foreground">Rappels après le formulaire</h4>
          </div>
          <HistoriqueRappel historique={data.historique} />
        </div>
      )}
    </div>
  );
}

// Formulaire v1 (jusqu'au 29/11/2026) : 5 questions oui/non, aucun montant.
const QUESTIONS_V1 = ["Conférence regardée", "Souhait de rejoindre", "Investissement connu", "Faire les causes", "Budget raisonnable"];

function resultatV1(f: FichePostConf): string {
  if (f.statut === "booked") return "A réservé un créneau";
  if (f.statut === "qualified") return "Qualifié(e), n'a pas réservé de créneau";
  if (f.statut === "rappel_demande" || f.rappel_question) return `A demandé à être rappelé(e) (après la question ${f.rappel_question ?? "?"})`;
  if (f.disqualifie_a) return `Arrêté(e) à la question ${f.disqualifie_a}`;
  return "Coordonnées laissées, questions non terminées";
}

export function EncadreReponses({ fiche }: { fiche: FichePostConf }) {
  if (fiche.version === 1) return <EncadreV1 fiche={fiche} />;
  const r = fiche.reponses ?? {};
  const motivations = (r.q2?.choix ?? []).map((c) => (c === "autre" && r.q2?.autre ? `Autre : ${r.q2.autre}` : LIBELLES_FICHE.q2[c] ?? c));
  const quand = new Date(fiche.derniere_activite_at ?? fiche.created_at).toLocaleString("fr-FR", {
    weekday: "long", day: "numeric", month: "long", hour: "2-digit", minute: "2-digit", timeZone: "Europe/Paris",
  });
  const ligne = (libelle: string, valeur: React.ReactNode) => (
    <div className="grid grid-cols-[150px_1fr] gap-2 text-xs">
      <span className="text-muted-foreground">{libelle}</span>
      <span className="text-foreground">{valeur}</span>
    </div>
  );
  return (
    <div className="rounded-lg border border-amber-400/40 bg-amber-500/10 p-3 space-y-2" data-testid="reponses-postconf">
      <div className="flex items-center gap-2">
        <ClipboardList className="h-4 w-4 text-amber-300" />
        <h4 className="text-sm font-semibold text-foreground">Formulaire post-conférence</h4>
        <span className="ml-auto text-[11px] text-muted-foreground">
          {fiche.parcours === "rediffusion" ? "Rediffusion" : "Conférence en direct"} · {quand}
        </span>
      </div>
      {motivations.length > 0 && (
        <div className="flex flex-wrap gap-1.5" data-testid="motivations">
          {motivations.map((m) => (
            <span key={m} className="rounded-full border border-amber-400/50 bg-amber-400/15 px-2.5 py-0.5 text-xs font-medium text-amber-100">{m}</span>
          ))}
        </div>
      )}
      {ligne("Rejoindre l'écosystème", r.q3 ? <strong className={r.q3 === "oui" ? "text-emerald-300" : "text-amber-200"}>{LIBELLES_FICHE.q3[r.q3]}</strong> : "—")}
      {ligne("Budget pour démarrer", <strong>{euros(r.q6?.depart)}</strong>)}
      {ligne("Budget par mois", <strong>{euros(r.q6?.mensuel)}</strong>)}
      {ligne("Conférence en entier", r.q1 ? LIBELLES_FICHE.q1[r.q1] : "—")}
      {ligne("Faire les causes", r.q4 ? LIBELLES_FICHE.q4[r.q4] : "—")}
      {ligne("Investissement connu", r.q5 ? LIBELLES_FICHE.q5[r.q5] : "—")}
      {ligne("S'est arrêté(e)", <strong>{etapeEnClair(fiche.etape)}</strong>)}
    </div>
  );
}

function EncadreV1({ fiche }: { fiche: FichePostConf }) {
  const r = (fiche.reponses ?? {}) as Record<string, string>;
  const quand = new Date(fiche.derniere_activite_at ?? fiche.created_at).toLocaleString("fr-FR", {
    weekday: "long", day: "numeric", month: "long", hour: "2-digit", minute: "2-digit", timeZone: "Europe/Paris",
  });
  return (
    <div className="rounded-lg border border-amber-400/40 bg-amber-500/10 p-3 space-y-2" data-testid="reponses-postconf-v1">
      <div className="flex items-center gap-2">
        <ClipboardList className="h-4 w-4 text-amber-300" />
        <h4 className="text-sm font-semibold text-foreground">Formulaire post-conférence</h4>
        <span className="ml-auto text-[11px] text-muted-foreground">{quand}</span>
      </div>
      {QUESTIONS_V1.map((q, i) => {
        const v = r[`q${i + 1}`];
        return (
          <div key={q} className="grid grid-cols-[150px_1fr] gap-2 text-xs">
            <span className="text-muted-foreground">{q}</span>
            <span className={v === "yes" ? "text-emerald-300" : v === "no" ? "text-amber-200" : "text-foreground"}>
              {v === "yes" ? "Oui" : v === "no" ? "Non" : "—"}
            </span>
          </div>
        );
      })}
      <div className="grid grid-cols-[150px_1fr] gap-2 text-xs">
        <span className="text-muted-foreground">Résultat</span>
        <strong className="text-foreground">{resultatV1(fiche)}</strong>
      </div>
      <p className="text-[11px] text-muted-foreground">Ancien formulaire (5 questions oui/non) : il ne demandait pas le budget.</p>
    </div>
  );
}
