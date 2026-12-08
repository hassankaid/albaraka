// Date ET heure d'un follow-up (refonte du 08/12/2026), avec raccourcis.
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { aujourdhuiParis } from "@/lib/leadConfig";
import { raccourcis } from "@/lib/followUps";

export default function ChampsDateHeure({
  date, heure, onDate, onHeure, base, disabled, idPrefixe = "fu",
}: {
  date: string;
  heure: string;
  onDate: (v: string) => void;
  onHeure: (v: string) => void;
  /** Point de départ des raccourcis (« Demain même heure »…). */
  base: { date: string; heure: string };
  disabled?: boolean;
  idPrefixe?: string;
}) {
  return (
    <div className="space-y-2">
      <div className="grid grid-cols-[1fr_110px] gap-2">
        <div className="space-y-1">
          <label className="text-xs font-medium" htmlFor={`${idPrefixe}-date`}>Date</label>
          <Input id={`${idPrefixe}-date`} type="date" className="block w-full min-w-0 appearance-none text-left" value={date}
            min={aujourdhuiParis()} onChange={(e) => onDate(e.target.value)} disabled={disabled} />
        </div>
        <div className="space-y-1">
          <label className="text-xs font-medium" htmlFor={`${idPrefixe}-heure`}>Heure</label>
          <Input id={`${idPrefixe}-heure`} type="time" step={300} className="block w-full min-w-0 appearance-none text-left" value={heure}
            onChange={(e) => onHeure(e.target.value)} disabled={disabled} />
        </div>
      </div>
      <div className="flex flex-wrap gap-1.5">
        {raccourcis(base).map((r) => (
          <Button key={r.label} type="button" variant="outline" size="sm" className="h-6 px-2 text-[11px]" disabled={disabled}
            onClick={() => { onDate(r.date); onHeure(r.heure); }}>
            {r.label}
          </Button>
        ))}
      </div>
    </div>
  );
}
