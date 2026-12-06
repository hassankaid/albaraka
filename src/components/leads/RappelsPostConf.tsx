// Rappels post-conférence (06/12/2026) : statuts, badge et historique d'un rappel
// (essais sans réponse et comptes rendus), affichés dans « À rappeler aujourd'hui »
// et dans l'encadré « Formulaire post-conférence » des fiches.
import { cn } from "@/lib/utils";

export type EntreeRappel = {
  statut: string;
  note: string | null;
  follow_up_le: string | null;
  cree_le: string;
  auteur: string | null;
};

export const jourHeure = (iso: string) =>
  new Date(iso).toLocaleString("fr-FR", { weekday: "short", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", timeZone: "Europe/Paris" });
export const dateFr = (d: string) => d.slice(0, 10).split("-").reverse().join("/");

/** Résultats possibles d'un rappel : ceux des calls, plus « RDV pris ». */
export const STATUTS_RAPPEL = [
  { value: "rdv_pris", label: "RDV pris" },
  { value: "follow_up", label: "Follow up" },
  { value: "pas_interesse", label: "Pas intéressé" },
  { value: "disqualifie", label: "Disqualifié" },
  { value: "non_close", label: "Non close" },
  { value: "renvoye_pole_vente", label: "Renvoi Pôle Vente" },
  { value: "renvoye_conference", label: "Renvoi Conférence" },
  { value: "rediffusion", label: "Rediffusion" },
  { value: "close", label: "Close" },
] as const;

const LIBELLES: Record<string, string> = {
  pas_de_reponse: "Pas de réponse",
  ...Object.fromEntries(STATUTS_RAPPEL.map((s) => [s.value, s.label])),
};

const COULEURS: Record<string, string> = {
  pas_de_reponse: "border-border text-muted-foreground",
  rdv_pris: "border-emerald-500/40 bg-emerald-500/10 text-emerald-300",
  close: "border-emerald-500/40 bg-emerald-500/10 text-emerald-300",
  follow_up: "border-pink-500/40 bg-pink-500/10 text-pink-200",
  pas_interesse: "border-orange-500/40 bg-orange-500/10 text-orange-300",
  disqualifie: "border-orange-400/40 bg-orange-400/10 text-orange-300",
  non_close: "border-red-400/40 bg-red-400/10 text-red-300",
};

/** Dernier compte rendu (hors « pas de réponse »), ou null s'il reste à faire. */
export function dernierCompteRendu(h: EntreeRappel[] | undefined): EntreeRappel | null {
  const liste = (h ?? []).filter((e) => e.statut !== "pas_de_reponse");
  return liste.length ? liste[liste.length - 1] : null;
}

export function BadgeStatutRappel({ statut, className }: { statut: string; className?: string }) {
  return (
    <span className={cn("inline-flex items-center rounded-full border px-2 py-0.5 text-[11px] font-medium", COULEURS[statut] ?? "border-sky-500/40 bg-sky-500/10 text-sky-200", className)}>
      {LIBELLES[statut] ?? statut}
    </span>
  );
}

/** Historique d'un rappel : essais sans réponse et comptes rendus, avec auteur et heure. */
export function HistoriqueRappel({ historique }: { historique?: EntreeRappel[] }) {
  if (!historique?.length) return null;
  return (
    <ul className="space-y-1.5 text-xs" data-testid="historique-rappel">
      {historique.map((e, i) => (
        <li key={i} className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
          <span className="text-muted-foreground tabular-nums">{jourHeure(e.cree_le)}</span>
          <BadgeStatutRappel statut={e.statut} />
          {e.follow_up_le && <span className="text-pink-200">le {dateFr(e.follow_up_le)}</span>}
          {e.auteur && <span className="text-muted-foreground">par {e.auteur}</span>}
          {e.note && <span className="basis-full italic text-foreground/80">« {e.note} »</span>}
        </li>
      ))}
    </ul>
  );
}
