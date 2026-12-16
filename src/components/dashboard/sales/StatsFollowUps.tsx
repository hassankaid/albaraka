/* eslint-disable @typescript-eslint/no-explicit-any -- table follow_ups du 08/12/2026, absente des types générés */
// Follow-up dans le dashboard Sales (08/12/2026) : comptes rendus faits sur la période,
// ventes closées en follow-up et taux de closing en follow-up (à part du taux des calls).
import { useQuery } from "@tanstack/react-query";
import { CalendarClock } from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { ajouterJours, echeance, type IssueFollowUp } from "@/lib/followUps";
import type { ConferenceFilter } from "@/lib/marketing/conferenceFilter";

export interface LigneStatsFollowUp {
  nom: string;
  faits: number;
  closes: number;
  decides: number;
  sansReponse: number;
  /** Suivis arrêtés faute de réponse (issue « Injoignable », 16/12/2026). */
  injoignables: number;
  ouverts: number;
  enRetard: number;
}

/** Taux de closing en follow-up : closés / (closés + pas closés + pas intéressés). */
export function tauxClosingFollowUp(closes: number, decides: number): number | null {
  return decides > 0 ? Math.round((closes / decides) * 100) : null;
}

const DECIDEES: IssueFollowUp[] = ["close", "non_close", "pas_interesse"];

export function calculerStatsFollowUps(
  faits: { responsable_id: string; issue: IssueFollowUp | null }[],
  ouverts: { responsable_id: string; prevu_le: string | null; heure_precisee: boolean }[],
  noms: Map<string, string>,
  maintenant: Date = new Date(),
): { total: LigneStatsFollowUp; lignes: LigneStatsFollowUp[] } {
  const parResp = new Map<string, LigneStatsFollowUp>();
  const ligne = (id: string) => {
    if (!parResp.has(id)) parResp.set(id, { nom: noms.get(id) ?? "?", faits: 0, closes: 0, decides: 0, sansReponse: 0, injoignables: 0, ouverts: 0, enRetard: 0 });
    return parResp.get(id)!;
  };
  for (const f of faits) {
    if (!f.issue || f.issue === "remplace" || f.issue === "autre") continue;
    const l = ligne(f.responsable_id);
    l.faits++;
    if (f.issue === "close") l.closes++;
    if (DECIDEES.includes(f.issue)) l.decides++;
    if (f.issue === "pas_de_reponse") l.sansReponse++;
    if (f.issue === "injoignable") l.injoignables++;
  }
  for (const o of ouverts) {
    const l = ligne(o.responsable_id);
    l.ouverts++;
    if (echeance(o, maintenant) === "retard") l.enRetard++;
  }
  const lignes = [...parResp.values()].sort((a, b) => b.faits - a.faits || b.ouverts - a.ouverts);
  const total = lignes.reduce<LigneStatsFollowUp>((t, l) => ({
    nom: "Total", faits: t.faits + l.faits, closes: t.closes + l.closes, decides: t.decides + l.decides,
    sansReponse: t.sansReponse + l.sansReponse, injoignables: t.injoignables + l.injoignables, ouverts: t.ouverts + l.ouverts, enRetard: t.enRetard + l.enRetard,
  }), { nom: "Total", faits: 0, closes: 0, decides: 0, sansReponse: 0, injoignables: 0, ouverts: 0, enRetard: 0 });
  return { total, lignes };
}

export default function StatsFollowUps({ filtre }: { filtre: ConferenceFilter | null }) {
  const from = filtre?.mode === "single" ? filtre.date : filtre?.mode === "range" ? filtre.from : null;
  const to = filtre?.mode === "single" ? filtre.date : filtre?.mode === "range" ? filtre.to : null;
  // Une conférence couvre sa semaine : du dimanche au samedi suivant
  const fin = to ? ajouterJours(to, 7) : null;
  const { data } = useQuery({
    queryKey: ["stats-follow-ups", from, fin],
    queryFn: async () => {
      const db = supabase as any;
      let req = db.from("follow_ups").select("responsable_id, issue").eq("statut", "fait").gte("fait_le", "2026-12-08");
      if (from) req = req.gte("fait_le", from);
      if (fin) req = req.lt("fait_le", fin);
      const [{ data: faits, error: e1 }, { data: ouverts, error: e2 }, { data: profils }] = await Promise.all([
        req,
        db.from("follow_ups").select("responsable_id, prevu_le, heure_precisee").eq("statut", "a_faire"),
        db.from("profiles").select("id, full_name").in("role", ["ceo", "collaborateur", "apporteur"]),
      ]);
      if (e1) throw e1;
      if (e2) throw e2;
      return calculerStatsFollowUps(faits || [], ouverts || [], new Map(((profils || []) as any[]).map((p) => [p.id, p.full_name])));
    },
  });
  if (!data) return null;
  const { total, lignes } = data;
  const taux = tauxClosingFollowUp(total.closes, total.decides);

  return (
    <Card data-testid="stats-follow-ups">
      <CardHeader className="pb-2">
        <CardTitle className="text-base flex items-center gap-2">
          <CalendarClock className="h-4 w-4 text-primary" /> Follow-up
        </CardTitle>
      </CardHeader>
      <CardContent className="space-y-3">
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-sm">
          <div><p className="text-xs text-muted-foreground">Comptes rendus faits</p><p className="text-xl font-semibold">{total.faits}</p></div>
          <div><p className="text-xs text-muted-foreground">Closés en follow-up</p><p className="text-xl font-semibold text-emerald-300">{total.closes}</p></div>
          <div><p className="text-xs text-muted-foreground">Taux de closing en follow-up</p><p className="text-xl font-semibold">{taux === null ? "—" : `${taux} %`}</p></div>
          <div><p className="text-xs text-muted-foreground">En cours (dont en retard)</p><p className="text-xl font-semibold">{total.ouverts} <span className="text-sm text-red-300">({total.enRetard})</span></p></div>
        </div>
        {lignes.length > 0 && (
          <div className="rounded-lg border border-border overflow-x-auto">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Responsable</TableHead>
                  <TableHead className="text-right">Faits</TableHead>
                  <TableHead className="text-right">Closés</TableHead>
                  <TableHead className="text-right">Taux</TableHead>
                  <TableHead className="text-right">Sans réponse</TableHead>
                  <TableHead className="text-right">Injoignables</TableHead>
                  <TableHead className="text-right">En cours</TableHead>
                  <TableHead className="text-right">En retard</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {lignes.map((l) => {
                  const t = tauxClosingFollowUp(l.closes, l.decides);
                  return (
                    <TableRow key={l.nom}>
                      <TableCell className="font-medium">{l.nom}</TableCell>
                      <TableCell className="text-right">{l.faits}</TableCell>
                      <TableCell className="text-right">{l.closes}</TableCell>
                      <TableCell className="text-right">{t === null ? "—" : `${t} %`}</TableCell>
                      <TableCell className="text-right">{l.sansReponse}</TableCell>
                      <TableCell className="text-right">{l.injoignables}</TableCell>
                      <TableCell className="text-right">{l.ouverts}</TableCell>
                      <TableCell className={l.enRetard ? "text-right text-red-300" : "text-right"}>{l.enRetard}</TableCell>
                    </TableRow>
                  );
                })}
              </TableBody>
            </Table>
          </div>
        )}
        <p className="text-xs text-muted-foreground">
          Comptes rendus faits pendant la période (depuis le 08/12/2026, date de la nouvelle façon de faire). Le taux de
          closing en follow-up se lit à part de celui des calls : closés ÷ (closés + pas closés + pas intéressés) ; les injoignables n'y entrent pas. « En
          cours » et « En retard » sont ceux d'aujourd'hui.
        </p>
      </CardContent>
    </Card>
  );
}
