// Coût par lead jour par jour et par plateforme, sur la période d'une conférence
// (demande de Sidali, 08/12/2026) : voir l'évolution sans attendre la fin de la semaine.
//
// Chaque plateforme est comptée sur SES jours : Snap et Google découpent à l'heure de Dubaï,
// Meta à l'heure de Paris. La dépense du dimanche est partagée entre les deux
// conférences au prorata des leads de la journée (marketing_cpl_jours).
import { useMemo } from "react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { useCplJours, type CplJour, type PlateformeCpl } from "@/hooks/useMarketingPerf";
import { fmtEuros, fmtNombre } from "@/lib/marketing/perf";
import { cn } from "@/lib/utils";

const PAYANTES: { cle: Exclude<PlateformeCpl, "autres">; libelle: string }[] = [
  { cle: "snap", libelle: "Snap Ads" },
  { cle: "meta", libelle: "Meta Ads" },
  { cle: "google", libelle: "Google Ads" },
];

interface Cellule { depense: number; leads: number; connu: boolean }

const VIDE: Cellule = { depense: 0, leads: 0, connu: true };

export function libelleJour(jour: string, conference: string): string {
  const [a, m, j] = jour.split("-").map(Number);
  const d = new Date(Date.UTC(a, m - 1, j, 12));
  const js = new Intl.DateTimeFormat("fr-FR", { weekday: "short", timeZone: "UTC" }).format(d);
  const base = `${js.charAt(0).toUpperCase()}${js.slice(1)} ${String(j).padStart(2, "0")}/${String(m).padStart(2, "0")}`;
  if (jour === conference) return `${base} (avant la conf.)`;
  if (d.getUTCDay() === 0) return `${base} (après la conf.)`;
  return base;
}

/** Regroupe les lignes par jour ; totaux des seuls jours connus, par plateforme et au global. */
export function tableauCpl(lignes: CplJour[]) {
  const jours = [...new Set(lignes.map((l) => l.jour))].sort();
  const cellule = (jour: string, p: PlateformeCpl): Cellule => {
    const l = lignes.find((x) => x.jour === jour && x.plateforme === p);
    return l ? { depense: l.depense, leads: l.leads, connu: l.connu } : VIDE;
  };
  const totalJour = (jour: string): Cellule => {
    const cs = lignes.filter((x) => x.jour === jour);
    return {
      depense: cs.reduce((s, c) => s + c.depense, 0),
      leads: cs.reduce((s, c) => s + c.leads, 0),
      // le total d'un jour n'est fiable que si toutes ses plateformes sont connues
      connu: cs.every((c) => c.connu),
    };
  };
  const totalPlateforme = (p: PlateformeCpl | null): Cellule => {
    const cs = lignes.filter((x) => x.connu && (p === null || x.plateforme === p));
    return { depense: cs.reduce((s, c) => s + c.depense, 0), leads: cs.reduce((s, c) => s + c.leads, 0), connu: true };
  };
  const enAttente = lignes.filter((x) => !x.connu).reduce((s, c) => s + c.leads, 0);
  return { jours, cellule, totalJour, totalPlateforme, enAttente, avecAutres: lignes.some((l) => l.plateforme === "autres" && l.leads > 0) };
}

const cpl = (c: Cellule): number | null => (c.depense > 0 && c.leads > 0 ? c.depense / c.leads : null);

function Case({ c, fort }: { c: Cellule; fort?: boolean }) {
  if (c.leads === 0 && c.depense === 0) return <span className="text-muted-foreground">—</span>;
  if (!c.connu) {
    return (
      <div className="leading-tight">
        <div className="text-muted-foreground">en attente</div>
        <div className="text-[11px] text-muted-foreground">{fmtNombre(c.leads)} lead{c.leads > 1 ? "s" : ""}</div>
      </div>
    );
  }
  const v = cpl(c);
  return (
    <div className="leading-tight">
      <div className={cn("tabular-nums", fort ? "font-bold" : "font-semibold")}>{v === null ? "—" : fmtEuros(v, 2)}</div>
      <div className="text-[11px] text-muted-foreground tabular-nums whitespace-nowrap">
        {fmtEuros(c.depense, 2)} · {fmtNombre(c.leads)} lead{c.leads > 1 ? "s" : ""}
      </div>
    </div>
  );
}

export default function CplParJour({ conference, mentionDepenses }: { conference: string; mentionDepenses?: string }) {
  const { data, isLoading, error } = useCplJours(conference);
  const t = useMemo(() => tableauCpl(data ?? []), [data]);

  return (
    <Card data-testid="cpl-par-jour">
      <CardHeader className="pb-3 flex-row items-center justify-between gap-4 space-y-0">
        <CardTitle className="font-heading text-lg font-semibold">Coût par lead jour par jour</CardTitle>
        {mentionDepenses && (
          <span className="rounded-full border border-amber-400/50 bg-amber-400/10 px-2.5 py-0.5 text-xs font-medium text-amber-200">
            {mentionDepenses.charAt(0).toUpperCase() + mentionDepenses.slice(1)}
          </span>
        )}
      </CardHeader>
      <CardContent>
        {isLoading ? (
          <Skeleton className="h-48" />
        ) : error ? (
          <p className="text-sm text-destructive">Impossible de charger le détail par jour : {(error as Error)?.message ?? "erreur inconnue"}</p>
        ) : t.jours.length === 0 ? (
          <p className="text-sm text-muted-foreground">Aucun lead ni dépense sur cette conférence pour l'instant.</p>
        ) : (
          <>
            <div className="rounded-lg border overflow-x-auto">
              <table className="w-full text-sm min-w-[640px]">
                <thead>
                  <tr className="border-b bg-muted/40 text-[11px] uppercase tracking-[0.12em] text-muted-foreground">
                    <th className="text-left font-medium p-3">Jour</th>
                    {PAYANTES.map((p) => <th key={p.cle} className="text-right font-medium p-3">{p.libelle}</th>)}
                    {t.avecAutres && <th className="text-right font-medium p-3">Sans pub</th>}
                    <th className="text-right font-medium p-3">Total</th>
                  </tr>
                </thead>
                <tbody>
                  {t.jours.map((j) => {
                    const autres = t.cellule(j, "autres");
                    return (
                      <tr key={j} className="border-b last:border-0" data-testid="cpl-jour">
                        <td className="p-3 whitespace-nowrap font-medium">{libelleJour(j, conference)}</td>
                        {PAYANTES.map((p) => <td key={p.cle} className="p-3 text-right"><Case c={t.cellule(j, p.cle)} /></td>)}
                        {t.avecAutres && (
                          <td className="p-3 text-right tabular-nums text-muted-foreground">
                            {autres.leads > 0 ? `${fmtNombre(autres.leads)} lead${autres.leads > 1 ? "s" : ""}` : "—"}
                          </td>
                        )}
                        <td className="p-3 text-right"><Case c={t.totalJour(j)} fort /></td>
                      </tr>
                    );
                  })}
                  <tr className="border-t-2 bg-muted/30" data-testid="cpl-total">
                    <td className="p-3 font-semibold">Jours connus</td>
                    {PAYANTES.map((p) => <td key={p.cle} className="p-3 text-right"><Case c={t.totalPlateforme(p.cle)} /></td>)}
                    {t.avecAutres && (
                      <td className="p-3 text-right tabular-nums text-muted-foreground">
                        {fmtNombre(t.totalPlateforme("autres").leads)}
                      </td>
                    )}
                    <td className="p-3 text-right"><Case c={t.totalPlateforme(null)} fort /></td>
                  </tr>
                </tbody>
              </table>
            </div>
            <ul className="mt-3 space-y-1 text-xs text-muted-foreground">
              {t.enAttente > 0 && (
                <li>
                  {fmtNombre(t.enAttente)} lead{t.enAttente > 1 ? "s" : ""} en attente : leur dépense n'arrive que le lendemain matin, ils ne comptent pas encore dans le coût par lead.
                </li>
              )}
              <li>Snap et Google Ads comptent leurs journées à l'heure de Dubaï (de 21 h à 21 h, heure de Paris, en hiver), Meta à l'heure de Paris : les leads de chaque plateforme sont comptés sur les mêmes journées que sa dépense.</li>
              <li>La dépense du dimanche est partagée entre les deux conférences, au prorata des leads de la journée : avant et après le début de la conférence.</li>
            </ul>
          </>
        )}
      </CardContent>
    </Card>
  );
}
