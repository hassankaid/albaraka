// « Mes calls » : une ligne par personne (07/12/2026, demande de Sidali).
//
// En base, chaque rendez-vous reste une ligne (statistiques, commissions,
// Discord). À l'écran, une personne n'a qu'UNE ligne : son call en cours. Les
// autres (déplacés, annulés, no-show puis nouveau RDV, renvoi conférence…) sont
// dans son historique.
//
// Call en cours : le plus récent (date du RDV) qui n'est pas annulé ; si tout
// est annulé, le plus récent. Un call à venir passe donc devant les anciens, et
// un ancien call jamais traité laisse la place au plus récent.

type CallGroupable = {
  id: string | null;
  contact_id: string | null;
  lead_id: string | null;
  status: string | null;
  scheduled_at: string | null;
  created_at: string | null;
};

export interface GroupeCalls<T> {
  /** Le call affiché sur la ligne. */
  principal: T;
  /** Tous les calls de la personne, du plus récent au plus ancien. */
  tous: T[];
}

const cle = (c: CallGroupable) => c.contact_id ?? c.lead_id ?? c.id ?? "";
const quand = (c: CallGroupable) => Date.parse(c.scheduled_at ?? c.created_at ?? "") || 0;

const plusRecentDabord = (a: CallGroupable, b: CallGroupable) =>
  quand(b) - quand(a) || (Date.parse(b.created_at ?? "") || 0) - (Date.parse(a.created_at ?? "") || 0);

/** Du plus récent au plus ancien (date du RDV, puis date de création). */
export function trierRecentsDabord<T extends CallGroupable>(calls: T[]): T[] {
  return [...calls].sort(plusRecentDabord);
}

export function callPrincipal<T extends CallGroupable>(calls: T[]): T {
  const tries = trierRecentsDabord(calls);
  return tries.find((c) => c.status !== "annule") ?? tries[0];
}

/** Regroupe les calls par personne (contact, sinon lead, sinon le call seul). */
export function regrouperParPersonne<T extends CallGroupable>(calls: T[]): GroupeCalls<T>[] {
  const groupes = new Map<string, T[]>();
  for (const c of calls) {
    const k = cle(c);
    const g = groupes.get(k);
    if (g) g.push(c);
    else groupes.set(k, [c]);
  }
  const res: GroupeCalls<T>[] = [];
  for (const g of groupes.values()) res.push({ principal: callPrincipal(g), tous: trierRecentsDabord(g) });
  return res.sort((a, b) => plusRecentDabord(a.principal, b.principal));
}

/**
 * Petit résumé de l'historique pour la ligne : « 3 RDV · déplacé 2× ».
 * `deplacements` : déplacements sans nouveau call (moteur de RDV depuis le
 * 07/12/2026) ; `anciensDeplaces` : anciens calls annulés puis remplacés.
 */
export function resumeHistorique(nbCalls: number, deplacements: number, anciensDeplaces: number): string | null {
  const dep = deplacements + anciensDeplaces;
  const rdv = nbCalls - anciensDeplaces; // un ancien call déplacé n'est pas un autre RDV
  const morceaux = [rdv > 1 ? `${rdv} RDV` : null, dep > 0 ? `déplacé ${dep}×` : null].filter(Boolean);
  return morceaux.length ? morceaux.join(" · ") : null;
}
