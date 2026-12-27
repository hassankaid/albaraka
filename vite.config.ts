import { defineConfig, loadEnv, type Plugin } from "vite";
import react from "@vitejs/plugin-react-swc";
import path from "path";
import { regrouperPetitsFichiers, tunnelsSansPlateforme } from "./vite.regroupement";

/**
 * En développement, `/site-vitrine/*` sert `vitrine.html` — le même aiguillage
 * que `vercel.json` en production. Sans lui, le serveur de dev renverrait
 * `index.html`, donc la plateforme.
 */
const siteVitrineEnDev = (): Plugin => ({
  name: "site-vitrine-en-dev",
  configureServer(server) {
    server.middlewares.use((req, _res, next) => {
      if (req.url && /^\/site-vitrine(\/|\?|$)/.test(req.url)) req.url = "/vitrine.html";
      next();
    });
  },
});

/**
 * En développement seulement : `/api/appels/demarrer` (la fonction Vercel qui lance la machine
 * d'analyse d'appels) est servie par le serveur de dev, avec le code de la branche en cours.
 * Sans elle, on ne peut pas essayer en local un changement de `api/appels/demarrer.ts` ou de
 * `studio/appel.py`. Inactive tant que `.env.local` ne contient pas le jeton de l'équipe Vercel
 * (`VERCEL_TOKEN_SIDALI`) et l'identifiant de la machine modèle (`STUDIO_SNAPSHOT_ID`).
 */
const apiAppelsEnDev = (): Plugin => ({
  name: "api-appels-en-dev",
  apply: "serve",
  configureServer(server) {
    server.middlewares.use("/api/appels/demarrer", async (req, res) => {
      const repondre = (statut: number, corps: string) => {
        res.statusCode = statut;
        res.setHeader("Content-Type", "application/json");
        res.end(corps);
      };
      try {
        const env = loadEnv("development", process.cwd(), "");
        if (!env.VERCEL_TOKEN_SIDALI || !env.STUDIO_SNAPSHOT_ID || !env.OPENROUTER_API_KEY) {
          return repondre(501, JSON.stringify({ error: "La machine d'analyse n'est pas réglée sur ce poste (.env.local)." }));
        }
        Object.assign(process.env, {
          SUPABASE_URL: env.SUPABASE_URL || env.VITE_SUPABASE_URL,
          SUPABASE_ANON_KEY: env.SUPABASE_PUBLISHABLE_KEY || env.VITE_SUPABASE_PUBLISHABLE_KEY,
          OPENROUTER_API_KEY: env.OPENROUTER_API_KEY,
          STUDIO_SNAPSHOT_ID: env.STUDIO_SNAPSHOT_ID,
          VERCEL_TOKEN: env.VERCEL_TOKEN_SIDALI,
          // les mêmes identifiants que .github/workflows/deploy-vercel.yml
          VERCEL_TEAM_ID: "team_IB53JoQrPw32AvDZpMewnrno",
          VERCEL_PROJECT_ID: "prj_vyHnBgqnWqtXIWj3Y4SNAqsETEMl",
        });
        const morceaux: Buffer[] = [];
        for await (const m of req) morceaux.push(m as Buffer);
        const { POST } = await server.ssrLoadModule("/api/appels/demarrer.ts");
        const reponse: Response = await POST(
          new Request("http://localhost/api/appels/demarrer", {
            method: "POST",
            headers: { "content-type": "application/json", authorization: String(req.headers.authorization ?? "") },
            body: Buffer.concat(morceaux),
          }),
        );
        repondre(reponse.status, await reponse.text());
      } catch (e) {
        repondre(500, JSON.stringify({ error: e instanceof Error ? e.message : String(e) }));
      }
    });
  },
});

/**
 * La plateforme est publiée sous `app.html`, PAS sous `index.html`.
 *
 * Vercel sert les fichiers qui existent AVANT d'appliquer les réécritures de
 * `vercel.json`, et `/` correspond à `index.html`. Avec un `index.html` à la
 * racine, l'accueil du domaine principal ouvrait donc la plateforme au lieu
 * du site vitrine — toutes les autres adresses étant bien aiguillées. Constaté
 * le 28/09/2026 à la bascule du DNS.
 *
 * Sans fichier à la racine, `/` passe par les règles comme n'importe quelle
 * adresse : le site vitrine sur `albarakaecosysteme.com`, `app.html` ailleurs.
 * En développement rien ne change : le serveur de Vite lit toujours
 * `index.html`, seul le fichier publié est renommé.
 */
const plateformeSousAppHtml = (): Plugin => ({
  name: "plateforme-sous-app-html",
  apply: "build",
  enforce: "post",
  generateBundle(_options, bundle) {
    const html = bundle["index.html"];
    if (!html || html.type !== "asset") {
      this.error("index.html introuvable dans le build : la plateforme ne serait plus servie.");
    }
    this.emitFile({ type: "asset", fileName: "app.html", source: html.source });
    delete bundle["index.html"];
  },
});

/**
 * Identifiant du build, publié dans /version.json et intégré au code : un onglet
 * resté ouvert sur une ancienne version le compare et propose de recharger
 * (src/components/NouvelleVersion.tsx).
 */
const BUILD_ID = (process.env.VERCEL_GIT_COMMIT_SHA || Date.now().toString(36)).slice(0, 12);
const versionPubliee = (): Plugin => ({
  name: "version-publiee",
  apply: "build",
  generateBundle() {
    this.emitFile({ type: "asset", fileName: "version.json", source: JSON.stringify({ build: BUILD_ID }) });
  },
});

// https://vitejs.dev/config/
export default defineConfig(({ command }) => ({
  define: command === "build" ? { "import.meta.env.VITE_BUILD_ID": JSON.stringify(BUILD_ID) } : {},
  server: {
    host: "::",
    port: 8080,
    hmr: {
      overlay: false,
    },
  },
  plugins: [react(), siteVitrineEnDev(), apiAppelsEnDev(), plateformeSousAppHtml(), versionPubliee(), tunnelsSansPlateforme()],
  build: {
    rollupOptions: {
      // Deux applications, deux portes d'entrée : la plateforme (et les
      // tunnels), et le site vitrine du domaine principal.
      input: {
        main: path.resolve(__dirname, "index.html"),
        vitrine: path.resolve(__dirname, "vitrine.html"),
      },
      output: { manualChunks: regrouperPetitsFichiers(__dirname) },
    },
  },
  resolve: {
    alias: {
      "@": path.resolve(__dirname, "./src"),
    },
  },
}));
