// Fichiers des ressources de formation dans le stockage privé (voir ressourcesFormation.ts).
import { supabase } from "@/integrations/supabase/client";
import { STOCKAGE_RESSOURCES, cheminStockage, estFichierStocke } from "@/lib/ressourcesFormation";

/**
 * Supprime du stockage les fichiers de ces ressources (une ressource supprimée ou
 * remplacée, une vidéo supprimée…). À appeler APRÈS la mise à jour en base.
 *
 * Plusieurs parcours peuvent partager le même fichier : on garde celui qu'une autre
 * ressource utilise encore (23/12/2026 : deux scripts avaient disparu du Parcours
 * Liberty après un remplacement dans Setting/Closing). Dans le doute, on garde.
 */
export async function supprimerFichiersStockes(ressources: { url: string }[]) {
  const urls = [...new Set(ressources.map((r) => r.url).filter(estFichierStocke))];
  if (!urls.length) return;
  const { data, error } = await supabase.from("chapitre_ressources").select("url").in("url", urls);
  if (error || !data) return;
  const utilises = new Set(data.map((r) => r.url));
  const chemins = urls.filter((u) => !utilises.has(u)).map(cheminStockage);
  if (chemins.length) await supabase.storage.from(STOCKAGE_RESSOURCES).remove(chemins);
}
