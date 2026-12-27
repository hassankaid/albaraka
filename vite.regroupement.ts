import path from "path";
import type { Plugin } from "vite";

/**
 * Regroupe les petits fichiers partagés entre les pages (27/12/2026).
 *
 * Rollup crée un fichier par combinaison de pages : chaque icône, chaque petit utilitaire partagé devenait un fichier
 * à part (367 en tout, 21 pour ouvrir un tunnel, 47 pour le tableau de bord). Vercel compte chaque fichier comme une
 * requête, et le palier inclus (1 million par mois) a été dépassé en décembre 2026.
 *
 * Deux garanties, à garder si on touche à ces règles :
 *  - un module que les tunnels n'utilisent pas ne va jamais dans un fichier chargé par les tunnels ;
 *  - un module partagé lourd (graphiques, PDF…) n'entre pas dans les fichiers communs : il reste chargé à la demande.
 *
 * Rollup ajoute à un groupe les dépendances sans nom de ses modules : tout module utilisable par un groupe doit donc
 * recevoir un nom ici, sinon un tunnel pourrait se mettre à charger du code de la plateforme.
 */
interface InfosModule {
  code: string | null;
  importedIds: readonly string[];
  dynamicallyImportedIds: readonly string[];
}
type LireModule = (id: string) => InfosModule | null;

/** Au-delà, un module (avec ce qu'il entraîne) est trop lourd pour un fichier commun. */
const POIDS_MAX = 30_000;
/** Nombre de pages de la plateforme qui doivent partager un module pour qu'il soit commun. */
const PAGES_MIN = 8;

const TELEPHONE = /node_modules\/(libphonenumber-js|react-phone-number-input|country-flag-icons|input-format)\//;
/** Contient l'identifiant du build : dans un fichier commun, il ferait changer toutes les pages à chaque mise en ligne. */
const CHANGE_A_CHAQUE_BUILD = "/src/components/NouvelleVersion.tsx";

export function regrouperPetitsFichiers(racine: string) {
  const src = (f: string) => path.resolve(racine, "src", f);
  let nommer: ((id: string) => string | undefined) | null = null;

  function preparer(lire: LireModule) {
    const atteints = (depart: string) => {
      const vus = new Set<string>();
      const file = [depart];
      while (file.length) {
        const id = file.pop()!;
        if (vus.has(id)) continue;
        vus.add(id);
        file.push(...(lire(id)?.importedIds ?? []));
      }
      return vus;
    };
    const pages = (f: string) => [...(lire(src(f))?.dynamicallyImportedIds ?? [])];
    const pagesTunnels = pages("routesPartagees.tsx");
    const pagesPlateforme = pages("FullApp.tsx").filter((p) => !pagesTunnels.includes(p));
    if (!pagesTunnels.length || !pagesPlateforme.length) throw new Error("Regroupement des fichiers : pages introuvables.");

    const entrees = new Set([src("main.tsx"), src("vitrine/main.tsx"), src("FullApp.tsx"), ...pagesTunnels, ...pagesPlateforme]);
    const accueil = atteints(src("main.tsx"));
    const vitrine = atteints(src("vitrine/main.tsx"));
    const plateforme = atteints(src("FullApp.tsx"));
    const compter = (listes: Set<string>[]) => {
      const n = new Map<string, number>();
      for (const l of listes) for (const id of l) n.set(id, (n.get(id) ?? 0) + 1);
      return (id: string) => n.get(id) ?? 0;
    };
    const nbTunnels = compter(pagesTunnels.map(atteints));
    const nbPlateforme = compter(pagesPlateforme.map(atteints));
    const avecTelephone = (id: string) => [...atteints(id)].some((d) => TELEPHONE.test(d));
    const poids = (id: string) => {
      let total = 0;
      for (const d of atteints(id)) if (!accueil.has(d) && !plateforme.has(d)) total += lire(d)?.code?.length ?? 0;
      return total;
    };

    return (id: string): string | undefined => {
      if (entrees.has(id) || id.endsWith(CHANGE_A_CHAQUE_BUILD) || /\.css($|\?)/.test(id)) return undefined;
      const t = nbTunnels(id);
      const p = nbPlateforme(id);
      // App.tsx et routesPartagees.tsx contiennent les noms de toutes les pages : dans un fichier commun, ils le feraient
      // changer à chaque mise en ligne, et toutes les pages avec lui.
      if (accueil.has(id) && lire(id)?.dynamicallyImportedIds.length) return undefined;
      if (accueil.has(id)) return vitrine.has(id) ? "react" : "socle";
      if (plateforme.has(id)) return t > 0 ? "donnees" : "plateforme";
      if (t > 0 && avecTelephone(id) && (t > 1 || p > 0)) return "telephone";
      if (t > 1 || (t > 0 && p > 0)) return "communs-tunnels";
      if (t > 0 || vitrine.has(id)) return undefined;
      const seuil = /node_modules\/lucide-react\//.test(id) ? 2 : PAGES_MIN;
      return p >= seuil && poids(id) <= POIDS_MAX ? "communs-plateforme" : undefined;
    };
  }

  return (id: string, { getModuleInfo }: { getModuleInfo: LireModule }) => {
    nommer ??= preparer(getModuleInfo);
    return nommer(id);
  };
}

/** Arrête le build si une page de tunnel se met à charger du code de la plateforme. */
export const tunnelsSansPlateforme = (): Plugin => ({
  name: "tunnels-sans-plateforme",
  apply: "build",
  generateBundle(_options, bundle) {
    const morceau = (f: string) => {
      const m = bundle[f];
      return m?.type === "chunk" ? m : null;
    };
    const depart = Object.values(bundle).filter(
      (m) => m.type === "chunk" && /\/src\/(main\.tsx|pages\/(tunnels|legal)\/.*)$/.test(m.facadeModuleId ?? ""),
    );
    if (depart.length < 10) this.error("Contrôle des tunnels : pages introuvables dans le build.");
    for (const page of depart) {
      const vus = new Set<string>();
      const file = [page.fileName];
      while (file.length) {
        const f = file.pop()!;
        if (vus.has(f)) continue;
        vus.add(f);
        file.push(...(morceau(f)?.imports ?? []));
      }
      const intrus = [...vus].find((f) => ["plateforme", "communs-plateforme", "FullApp"].includes(morceau(f)?.name ?? ""));
      if (intrus) this.error(`${page.fileName} (tunnel) charge ${intrus} (plateforme) : voir vite.regroupement.ts.`);
    }
  },
});
