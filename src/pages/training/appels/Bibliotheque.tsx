// La bibliothèque des meilleurs appels (cahier de Sidali du 07/11/2026, section 4) : les appels
// que les coachs ont proposés et que leurs auteurs ont accepté de partager, classés par type
// d'appel, avec l'enregistrement, la transcription et le retour du coach.
import { Link, useParams } from "react-router-dom";
import { ArrowLeft, Loader2, Star } from "lucide-react";
import { Button } from "@/components/ui/button";
import { useQuery } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import { BUCKET_APPELS } from "@/hooks/useAppels";
import { useAppelBibliotheque, useBibliotheque } from "@/hooks/useMesAppels";
import { PanneauEcoute, useLecteur } from "@/components/appels/PanneauEcoute";
import { avecVoix, duree, nomType, TYPES_APPEL } from "@/lib/appels/retour";
import { nomNature } from "@/lib/appels/eleve";

const jour = (iso: string) => new Date(iso).toLocaleDateString("fr-FR", { day: "numeric", month: "long", year: "numeric" });

function Liste() {
  const { data: appels, isLoading } = useBibliotheque();
  if (isLoading) return <Loader2 className="mx-auto my-24 h-6 w-6 animate-spin text-muted-foreground" />;
  const types = TYPES_APPEL.filter((t) => (appels ?? []).some((a) => a.type_appel === t.cle));
  return (
    <div className="mx-auto max-w-4xl space-y-6" data-testid="bibliotheque">
      <Button asChild variant="ghost" size="sm" className="gap-1.5 text-muted-foreground">
        <Link to="/training/role-play/appels">
          <ArrowLeft className="h-4 w-4" /> Mes appels
        </Link>
      </Button>
      <div>
        <h1 className="flex items-center gap-2 text-2xl font-bold">
          <Star className="h-6 w-6 text-amber-500" /> Les meilleurs appels
        </h1>
        <p className="text-sm text-muted-foreground">
          Des appels d'élèves choisis par les coachs et partagés avec l'accord de leurs auteurs. Écoute-les et lis le retour du coach pour t'en inspirer.
        </p>
      </div>
      {!appels?.length ? (
        <div className="rounded-xl border border-dashed border-border px-6 py-14 text-center text-sm text-muted-foreground">
          La bibliothèque est encore vide. Les premiers appels exemplaires arriveront ici.
        </div>
      ) : (
        types.map((t) => (
          <section key={t.cle} className="space-y-2">
            <h2 className="text-sm font-semibold uppercase tracking-wide text-muted-foreground">{t.nom}</h2>
            <ul className="divide-y divide-border overflow-hidden rounded-xl border border-border bg-card">
              {appels
                .filter((a) => a.type_appel === t.cle)
                .map((a) => (
                  <li key={a.id} className="flex flex-wrap items-center gap-x-4 gap-y-2 px-4 py-3">
                    <div className="min-w-0 flex-1">
                      <p className="font-semibold">
                        {nomNature(a.nature)} de {a.eleve || "un élève"}
                      </p>
                      <p className="text-xs text-muted-foreground">
                        {jour(a.date)}
                        {a.duree_s ? ` · ${duree(a.duree_s)}` : ""}
                        {a.coach ? ` · retour de ${a.coach}` : ""}
                      </p>
                    </div>
                    <Button asChild size="sm" variant="outline">
                      <Link to={`/training/role-play/bibliotheque/${a.id}`}>Écouter</Link>
                    </Button>
                  </li>
                ))}
            </ul>
          </section>
        ))
      )}
    </div>
  );
}

function Fiche({ id }: { id: string }) {
  const { data: a, isLoading, error } = useAppelBibliotheque(id);
  const lecteur = useLecteur();
  const chemin = a && !a.audio_supprime_le ? a.audio_path : null;
  const { data: audio } = useQuery({
    queryKey: ["bibliotheque-audio", chemin],
    enabled: !!chemin,
    staleTime: 50 * 60 * 1000,
    queryFn: async () => {
      const { data, error: e } = await supabase.storage.from(BUCKET_APPELS).createSignedUrl(chemin!, 3600);
      if (e) throw e;
      return data.signedUrl;
    },
  });
  if (isLoading) return <Loader2 className="mx-auto my-24 h-6 w-6 animate-spin text-muted-foreground" />;
  if (error || !a) return <p className="py-16 text-center text-sm text-muted-foreground">Cet appel n'est plus dans la bibliothèque.</p>;
  return (
    <div className="mx-auto max-w-6xl space-y-5" data-testid="appel-bibliotheque">
      <Button asChild variant="ghost" size="sm" className="gap-1.5 text-muted-foreground">
        <Link to="/training/role-play/bibliotheque">
          <ArrowLeft className="h-4 w-4" /> Les meilleurs appels
        </Link>
      </Button>
      <div>
        <h1 className="text-2xl font-bold">
          {nomNature(a.nature)} de {a.eleve || "un élève"} · {nomType(a.type_appel)}
        </h1>
        <p className="text-sm text-muted-foreground">
          {jour(a.date)}
          {a.duree_s ? ` · ${duree(a.duree_s)}` : ""}
        </p>
      </div>
      <div className="grid gap-6 lg:grid-cols-[1fr_380px]">
        <section className="min-w-0 rounded-xl border border-border bg-card p-5">
          <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">Le retour de {a.coach || "son coach"}</p>
          <pre className="mt-3 whitespace-pre-wrap font-sans text-sm leading-relaxed">{a.message}</pre>
        </section>
        <aside className="lg:sticky lg:top-20 lg:h-[calc(100vh-6.5rem)] lg:self-start">
          <div className="h-[50vh] lg:h-full">
            <PanneauEcoute
              lecteur={lecteur}
              src={audio}
              tours={avecVoix(a.transcription?.tours ?? [], a.voix_inversees)}
              duree={a.duree_s ?? 0}
              prenomEleve={a.eleve || "Élève"}
              audioEfface={!!a.audio_supprime_le}
            />
          </div>
        </aside>
      </div>
    </div>
  );
}

export default function Bibliotheque() {
  const { id } = useParams();
  return id ? <Fiche id={id} /> : <Liste />;
}
