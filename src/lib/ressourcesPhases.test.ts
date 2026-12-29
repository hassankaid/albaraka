import { describe, expect, it } from "vitest";
import { rangerRessources, titreDeLaPartie, type FormationSource, type RessourceSource } from "./ressourcesPhases";

let n = 0;
const res = (titre: string, rubrique: RessourceSource["rubrique"] = null): RessourceSource => ({
  id: `r${++n}`, titre, type: "fichier", url: "x", ordre: n, rubrique,
});
const chap = (titre: string, ressources: RessourceSource[], status = "published") => ({
  id: `c${++n}`, titre, ordre: n, status, chapitre_ressources: ressources,
});
const mod = (titre: string, chapitres: ReturnType<typeof chap>[], status = "published") => ({
  id: `m${++n}`, titre, ordre: n, status, formation_chapitres: chapitres,
});

const sc: FormationSource = {
  id: "sc",
  slug: "parcours-setter-closer",
  formation_modules: [
    mod("PARTIE 0 — MUSLIM MINDSET", [chap("Intro", [res("Rien")])]),
    mod("PARTIE 1 — SETTING", [
      chap("M08", [res("M08 TEMPLATES DM", "script_template"), res("M08 SEQUENCE")]),
      chap("DM AL BARAKA", [res("SCRIPT DM AL BARAKA", "script_interne")]),
      chap("Brouillon", [res("Caché")], "draft"),
    ]),
    mod("PARTIE 2 — CLOSING", [chap("M12", [res("SCRIPT CLOSING PASS AL BARAKA", "script_interne")])]),
    mod("PARTIE 3 — ADMINISTRATIF", [chap("URSSAF", [res("Site")])]),
  ],
};

const cm: FormationSource = {
  id: "cm",
  slug: "parcours-community-management",
  formation_modules: [
    mod("PARTIE 1 — PERSONAL BRANDING", [chap("PB", [res("Fiche PB")])]),
    mod("PARTIE 2 — STORYTELLING", [chap("ST", [])]),
    mod("PARTIE 4 — COMMUNITY MANAGEMENT", [chap("CM", [res("Calendrier")])]),
  ],
};

describe("rangerRessources", () => {
  it("range par phase dans l'ordre de Sidali, sans Mindset ni Administratif", () => {
    const phases = rangerRessources([sc, cm]);
    expect(phases.map((p) => p.phase.titre)).toEqual([
      "Personal Branding",
      "Community Management",
      "Setting",
      "Closing",
    ]);
  });

  it("sépare les scripts internes, les templates et les autres ressources", () => {
    const setting = rangerRessources([sc]).find((p) => p.phase.cle === "setting")!;
    expect(setting.scriptsInternes.map((r) => r.titre)).toEqual(["SCRIPT DM AL BARAKA"]);
    expect(setting.scriptsTemplates.map((r) => r.titre)).toEqual(["M08 TEMPLATES DM"]);
    expect(setting.autres.map((r) => r.titre)).toEqual(["M08 SEQUENCE"]);
    expect(setting.total).toBe(3); // le chapitre brouillon est exclu
  });

  it("le même script posé dans deux chapitres n'apparaît qu'une fois", () => {
    const pdf = () => ({ ...res("Script - Appel découverte ADS", "script_interne"), url: "stockage:c19/ads.pdf" });
    const formation: FormationSource = {
      id: "sc", slug: "parcours-setter-closer",
      formation_modules: [mod("PARTIE 1 — SETTING", [chap("MODULE 10", [pdf()]), chap("Setting téléphonique AL BARAKA", [pdf()])])],
    };
    const setting = rangerRessources([formation]).find((p) => p.phase.cle === "setting")!;
    expect(setting.scriptsInternes.map((r) => r.chapitreTitre)).toEqual(["MODULE 10"]);
    expect(setting.total).toBe(1);
  });

  it("n'affiche que les parcours de l'élève", () => {
    expect(rangerRessources([cm]).some((p) => p.phase.cle === "setting")).toBe(false);
    expect(rangerRessources([])).toEqual([]);
    // formation publiée lisible sans inscription, mais modules filtrés par la RLS
    expect(rangerRessources([{ ...sc, formation_modules: [] }])).toEqual([]);
  });

  it("Estimaction : toute la formation", () => {
    const est: FormationSource = {
      id: "e", slug: "estimaction",
      formation_modules: [mod("COMPRENDRE", [chap("a", [res("Lien 1")])]), mod("AUGMENTER", [chap("b", [res("Lien 2")])])],
    };
    const [p] = rangerRessources([est]);
    expect(p.phase.titre).toBe("Estimaction");
    expect(p.autres).toHaveLength(2);
  });

  it("une nouvelle partie d'un parcours devient sa propre catégorie, après les autres", () => {
    const avecPartie6: FormationSource = {
      ...cm,
      formation_modules: [
        ...cm.formation_modules,
        mod("PARTIE 6 — PROSPECTION SUR LINKEDIN", [chap("Li", [res("Modèle message LinkedIn")])]),
        mod("PARTIE 7 — VIDE", [chap("v", [])]),
        mod("PARTIE 8 — BROUILLON", [chap("b", [res("Pas encore")])], "draft"),
      ],
    };
    const phases = rangerRessources([sc, avecPartie6]);
    expect(phases.map((p) => p.phase.titre)).toEqual([
      "Personal Branding",
      "Community Management",
      "Setting",
      "Closing",
      "Prospection sur Linkedin",
    ]);
    expect(phases.at(-1)!.autres.map((r) => r.titre)).toEqual(["Modèle message LinkedIn"]);
  });

  it("une même nouvelle partie dans les deux parcours n'apparaît qu'une fois, sans doublon", () => {
    const partie = (f: FormationSource) => ({
      ...f,
      formation_modules: [...f.formation_modules, mod("PARTIE 9 — OUTILS", [chap("o", [{ ...res("Canva"), url: "https://canva.com" }])])],
    });
    const outils = rangerRessources([partie(sc), partie(cm)]).filter((p) => p.phase.titre === "Outils");
    expect(outils).toHaveLength(1);
    expect(outils[0].total).toBe(1);
  });
});

describe("titreDeLaPartie", () => {
  it("garde les accents et les sigles, met les petits mots en minuscules", () => {
    expect(titreDeLaPartie("PARTIE 6  —  CRÉATION DE CONTENU ET IA")).toBe("Création de Contenu et IA");
    expect(titreDeLaPartie("BONUS")).toBe("Bonus");
  });
});
