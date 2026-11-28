// « Déplacé » dans Mes Calls (28/11/2026, demande de Hassan).
//
// Un déplacement (Calendly ou moteur interne) laisse deux calls : l'ancien en
// « annule », le nouveau qui pointe vers lui (rescheduled_from). L'ancien est
// AFFICHÉ « Déplacé », avec le nouveau créneau ; les données et les
// statistiques ne changent pas (il reste « annule » en base).
//
// Le lien rescheduled_from relie aussi un call annulé puis REPRIS plus tard
// (relevé du 28/11 : écarts de 1 à 29 jours) : ce n'est pas un déplacement. Un
// vrai déplacement crée le nouveau call dans la même minute que l'annulation.
export const ECART_MAX_DEPLACEMENT_MS = 10 * 60_000;

type CallLien = { id: string | null; status: string | null; canceled_at: string | null; created_at: string | null; rescheduled_from: string | null };

/** Pour chaque call déplacé : le call qui l'a remplacé. */
export function callsDeplaces<T extends CallLien>(calls: T[]): Map<string, T> {
  const parId = new Map(calls.filter((c) => c.id).map((c) => [c.id as string, c]));
  const res = new Map<string, T>();
  for (const n of calls) {
    const a = n.rescheduled_from ? parId.get(n.rescheduled_from) : undefined;
    if (!a || a.status !== "annule" || !a.canceled_at || !n.created_at) continue;
    if (Math.abs(Date.parse(n.created_at) - Date.parse(a.canceled_at)) <= ECART_MAX_DEPLACEMENT_MS) res.set(a.id as string, n);
  }
  return res;
}
