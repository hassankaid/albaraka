// Réponses au formulaire post-conférence v2 (28/11/2026, cahier de Sidali),
// affichées aux closers sur la fiche lead (ProcessLeadModal) et dans la fenêtre
// du call (ProcessCallModal) : motivations bien visibles, « Bismillah » ou
// « J'hésite », les deux budgets, et l'endroit où la personne s'est arrêtée.
//
// Lecture par la fonction rdv_postconf_fiche (security definer) : la table
// rdv_funnel_leads reste fermée aux lectures directes.

import { useQuery } from "@tanstack/react-query";
import { ClipboardList } from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import { LIBELLES_FICHE, etapeEnClair } from "@/pages/public/rdv/formulaireV2";

export type FichePostConf = {
  parcours: "standard" | "rediffusion" | null;
  created_at: string;
  derniere_activite_at: string | null;
  etape: string | null;
  reponses: {
    q1?: string; q2?: { choix: string[]; autre?: string | null }; q3?: string; q4?: string; q5?: string;
    q6?: { depart: number; mensuel: number }; q7?: boolean;
  };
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
  return <EncadreReponses fiche={data} />;
}

export function EncadreReponses({ fiche }: { fiche: FichePostConf }) {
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
