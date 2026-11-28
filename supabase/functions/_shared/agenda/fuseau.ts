// Repris du moteur de rendez-vous de Qamar (src/lib/fuseau.ts), 28/11/2026 : module pur, sans dépendance.
/**
 * Passages entre heure locale d'un fuseau et instant UTC, sans bibliothèque.
 * Gère les changements d'heure : l'heure locale est recalculée deux fois.
 */

const formats = new Map<string, Intl.DateTimeFormat>();
function format(fuseau: string) {
  let f = formats.get(fuseau);
  if (!f) {
    f = new Intl.DateTimeFormat("en-US", {
      timeZone: fuseau,
      hourCycle: "h23",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
      weekday: "short",
    });
    formats.set(fuseau, f);
  }
  return f;
}

/** Les éléments de l'heure locale d'un instant. jour : 1 = lundi … 7 = dimanche. */
export function heureLocale(instant: number, fuseau: string) {
  const p = Object.fromEntries(format(fuseau).formatToParts(new Date(instant)).map((x) => [x.type, x.value]));
  const jours: Record<string, number> = { Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6, Sun: 7 };
  return {
    date: `${p.year}-${p.month}-${p.day}`,
    jour: jours[p.weekday as string],
    minutes: Number(p.hour) * 60 + Number(p.minute),
    secondes: Number(p.second),
  };
}

/** Décalage du fuseau par rapport à UTC à cet instant, en millisecondes. */
function decalage(instant: number, fuseau: string) {
  const l = heureLocale(instant, fuseau);
  const [a, m, j] = l.date.split("-").map(Number);
  const commeUtc = Date.UTC(a, m - 1, j, Math.floor(l.minutes / 60), l.minutes % 60, l.secondes);
  return commeUtc - Math.floor(instant / 1000) * 1000;
}

/** Instant UTC d'une date (AAAA-MM-JJ) et d'une heure en minutes, dans un fuseau. */
export function instantLocal(date: string, minutes: number, fuseau: string): number {
  const [a, m, j] = date.split("-").map(Number);
  const naif = Date.UTC(a, m - 1, j, 0, 0) + minutes * 60000;
  let t = naif - decalage(naif, fuseau);
  t = naif - decalage(t, fuseau);
  return t;
}

/** Date du lendemain, AAAA-MM-JJ. */
export function lendemain(date: string, n = 1) {
  const [a, m, j] = date.split("-").map(Number);
  return new Date(Date.UTC(a, m - 1, j + n)).toISOString().slice(0, 10);
}

/** Jour de la semaine d'une date (1 = lundi). */
export function jourDeSemaine(date: string) {
  const [a, m, j] = date.split("-").map(Number);
  const d = new Date(Date.UTC(a, m - 1, j)).getUTCDay();
  return d === 0 ? 7 : d;
}
