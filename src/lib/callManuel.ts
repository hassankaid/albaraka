// Ajout manuel d'un call (07/12/2026) : petites règles de la fenêtre « Ajouter un call »,
// isolées ici pour être testées. La base revérifie tout (creer_call_manuel).

export interface AgendaCallManuel {
  cle: string;
  nom: string;
  event_type: string;
  duree_min: number;
  closers: string[];
}

export interface CloserCallManuel {
  id: string;
  full_name: string;
  habituel: boolean;
}

export interface GroupeClosers {
  titre: string;
  closers: CloserCallManuel[];
}

/** Préfixe des calls ajoutés à la main (calendly_event_id = « manuel:<id> »). */
export const PREFIXE_MANUEL = "manuel:";

export const estAjouteALaMain = (ref: string | null | undefined): boolean => String(ref ?? "").startsWith(PREFIXE_MANUEL);

/**
 * Closers proposés : d'abord ceux de l'agenda choisi (dans l'ordre de l'agenda),
 * puis ceux qui ont eu des calls ces 90 derniers jours, puis tous les autres.
 */
export function grouperClosers(closers: CloserCallManuel[], agenda: AgendaCallManuel | null): GroupeClosers[] {
  const deLAgenda = agenda
    ? agenda.closers.map((id) => closers.find((c) => c.id === id)).filter((c): c is CloserCallManuel => !!c)
    : [];
  const pris = new Set(deLAgenda.map((c) => c.id));
  const reste = closers.filter((c) => !pris.has(c.id));
  const groupes: GroupeClosers[] = [
    { titre: agenda ? `Closers de l'agenda « ${agenda.nom} »` : "", closers: deLAgenda },
    { titre: "Closers actifs ces 90 derniers jours", closers: reste.filter((c) => c.habituel) },
    { titre: "Autres membres de l'équipe", closers: reste.filter((c) => !c.habituel) },
  ];
  return groupes.filter((g) => g.closers.length > 0);
}

const deux = (n: number) => String(n).padStart(2, "0");

/** Valeur d'un champ datetime-local (heure de l'ordinateur), arrondie aux 5 minutes inférieures. */
export function versChampDateHeure(d: Date): string {
  const m = d.getMinutes() - (d.getMinutes() % 5);
  return `${d.getFullYear()}-${deux(d.getMonth() + 1)}-${deux(d.getDate())}T${deux(d.getHours())}:${deux(m)}`;
}

/** Date du jour au format AAAA-MM-JJ (heure de l'ordinateur), pour un champ date. */
export function versChampDate(d: Date): string {
  return `${d.getFullYear()}-${deux(d.getMonth() + 1)}-${deux(d.getDate())}`;
}

export interface SaisieCallManuel {
  contactId: string | null;
  nouveau: { nom: string; email: string; telephone: string } | null;
  agenda: string;
  quand: string; // datetime-local
  closer: string;
  statut: string;
  followUpLe: string;
  /** Heure du follow-up (08/12/2026). */
  followUpHeure?: string;
}

/** Premier problème bloquant de la saisie, ou null si elle peut partir. */
export function verifierSaisie(s: SaisieCallManuel, maintenant: Date = new Date()): string | null {
  if (!s.contactId) {
    if (!s.nouveau) return "Choisis le prospect.";
    if (!s.nouveau.nom.trim()) return "Indique le nom du prospect.";
    if (!s.nouveau.telephone.trim() && !s.nouveau.email.trim()) return "Indique au moins le téléphone ou l'e-mail du prospect.";
  }
  if (!s.agenda) return "Choisis l'agenda d'origine.";
  if (!s.quand) return "Indique la date et l'heure du call.";
  const quand = new Date(s.quand);
  if (Number.isNaN(quand.getTime())) return "Date du call invalide.";
  if (!s.closer) return "Choisis le closer.";
  if (!s.statut) return "Choisis le statut.";
  if (s.statut !== "planifie" && quand.getTime() > maintenant.getTime() + 15 * 60_000) {
    return "Un call à venir ne peut pas encore avoir de résultat : laisse-le « Planifié ».";
  }
  if (s.statut === "follow_up" && (!s.followUpLe || s.followUpLe < versChampDate(maintenant))) {
    return "Choisis une date de relance (aujourd'hui ou plus tard).";
  }
  if (s.statut === "follow_up" && !s.followUpHeure) {
    return "Choisis l'heure du follow-up.";
  }
  return null;
}
