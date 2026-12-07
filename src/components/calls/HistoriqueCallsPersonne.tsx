// Historique des RDV d'une personne (07/12/2026, demande de Sidali) : « Mes calls » n'affiche
// qu'une ligne par personne ; ses autres RDV (déplacés, annulés, no-show, renvois…) sont ici.
import { useQuery } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import { Badge } from "@/components/ui/badge";
import { Separator } from "@/components/ui/separator";
import { History, MoveRight } from "lucide-react";
import { formatDateTime } from "@/lib/formatDate";
import { callsDeplaces } from "@/lib/callsDeplaces";
import { trierRecentsDabord } from "@/lib/callsParPersonne";
import { CALL_STATUS_COLORS, CALL_STATUS_LABELS } from "@/components/calls/ProcessCallModal";
import type { Tables } from "@/integrations/supabase/types";

type CallEnriched = Tables<"calls_enriched">;
interface Deplacement { id: string; call_id: string; old_value: string | null; new_value: string | null; note: string | null; created_at: string }

export default function HistoriqueCallsPersonne({ contactId, callId, userTz, separateur = false }: { contactId: string; callId: string | null; userTz: string; separateur?: boolean }) {
  const { data } = useQuery({
    queryKey: ["historique-calls", contactId],
    queryFn: async () => {
      const { data: calls } = await supabase.from("calls_enriched").select("*").eq("contact_id", contactId);
      const ids = (calls ?? []).map((c) => c.id).filter(Boolean) as string[];
      const { data: dep } = ids.length
        ? await supabase.from("call_activities").select("id, call_id, old_value, new_value, note, created_at").eq("action", "deplace").in("call_id", ids)
        : { data: [] };
      return { calls: trierRecentsDabord((calls ?? []) as CallEnriched[]), deplacements: (dep ?? []) as Deplacement[] };
    },
  });
  if (!data) return null;
  const { calls, deplacements } = data;
  if (calls.length < 2 && deplacements.length === 0) return null;
  const deplaces = callsDeplaces(calls);

  return (
    <>
    <div className="space-y-2" data-testid="historique-personne">
      <h4 className="text-sm font-semibold text-foreground flex items-center gap-1.5">
        <History className="h-4 w-4 text-violet-300" />Historique de la personne
      </h4>
      <ol className="relative space-y-2 border-l border-border pl-4">
        {calls.map((c) => {
          const vers = c.id ? deplaces.get(c.id) : undefined;
          const ici = c.id === callId;
          const sesDeplacements = deplacements
            .filter((d) => d.call_id === c.id)
            .sort((a, b) => Date.parse(b.created_at) - Date.parse(a.created_at));
          return (
            <li key={c.id} className="relative">
              <span className={`absolute -left-[21px] top-1.5 h-2.5 w-2.5 rounded-full ${ici ? "bg-gold-300" : "bg-muted-foreground/50"}`} />
              <div className={`rounded-md border p-2 text-xs ${ici ? "border-gold-400/50 bg-gold-400/5" : "border-border"}`}>
                <div className="flex flex-wrap items-center gap-1.5">
                  <span className="font-medium text-foreground">{c.scheduled_at ? formatDateTime(c.scheduled_at, userTz) : "—"}</span>
                  {vers ? (
                    <Badge variant="outline" className="text-[10px] leading-tight border-sky-500/40 bg-sky-500/10 text-sky-400">Déplacé</Badge>
                  ) : (
                    <Badge variant="outline" className={`text-[10px] leading-tight ${CALL_STATUS_COLORS[c.status || ""] || ""}`}>
                      {CALL_STATUS_LABELS[c.status || ""] || c.status}
                    </Badge>
                  )}
                  {ici && <span className="text-[10px] font-semibold text-gold-300">ce call</span>}
                </div>
                <p className="text-muted-foreground mt-0.5">
                  {c.event_type_label || c.event_type || "Call"}{c.assigned_to_name ? ` · ${c.assigned_to_name}` : ""}
                </p>
                {vers?.scheduled_at && (
                  <p className="text-sky-400 mt-0.5 flex items-center gap-1">
                    <MoveRight className="h-3 w-3" />Déplacé au {formatDateTime(vers.scheduled_at, userTz)}
                  </p>
                )}
                {sesDeplacements.map((d) => (
                  <p key={d.id} className="text-sky-400 mt-0.5 flex items-center gap-1">
                    <MoveRight className="h-3 w-3 shrink-0" />
                    Déplacé{d.old_value ? ` du ${formatDateTime(d.old_value, userTz)}` : ""}{d.new_value ? ` au ${formatDateTime(d.new_value, userTz)}` : ""}
                    {d.note ? <span className="text-muted-foreground"> ({d.note})</span> : null}
                  </p>
                ))}
              </div>
            </li>
          );
        })}
      </ol>
    </div>
    {separateur && <Separator />}
    </>
  );
}
