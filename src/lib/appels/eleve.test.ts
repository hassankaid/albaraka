import { describe, expect, it } from "vitest";
import {
  attendUnRetour,
  compteurRoleplays,
  dureeHumaine,
  echeance,
  envoisRestants,
  jourRemiseAZero,
  erreurGrille,
  estAdresseDEssai,
  modeEssai,
  REGLAGES_PAR_DEFAUT,
  roleDuType,
  statutFile,
  trierFile,
  typesDuRole,
  type AppelEleve,
  type LigneFile, composerPoints, manqueAutoCritique } from "@/lib/appels/eleve";

const H = 3600000;
const maintenant = new Date("2026-12-03T12:00:00Z").getTime();
const ilYA = (heures: number) => new Date(maintenant - heures * H).toISOString();

describe("délai de retour du coach", () => {
  it("compte le temps restant avant 24 h", () => {
    const e = echeance(ilYA(21), REGLAGES_PAR_DEFAUT, maintenant)!;
    expect(e.niveau).toBe("bientot");
    expect(e.texte).toBe("reste 3 h");
  });

  it("reste « ok » tant qu'il reste plus de 4 h", () => {
    expect(echeance(ilYA(2), REGLAGES_PAR_DEFAUT, maintenant)!.niveau).toBe("ok");
  });

  it("passe en retard après 24 h, en alerte après 48 h", () => {
    const retard = echeance(ilYA(26), REGLAGES_PAR_DEFAUT, maintenant)!;
    expect(retard.niveau).toBe("retard");
    expect(retard.texte).toBe("en retard de 2 h");
    expect(echeance(ilYA(50), REGLAGES_PAR_DEFAUT, maintenant)!.niveau).toBe("alerte");
  });

  it("suit les délais réglés par l'administrateur", () => {
    const r = { delai_relance_h: 12, delai_alerte_h: 24 };
    expect(echeance(ilYA(13), r, maintenant)!.niveau).toBe("retard");
    expect(echeance(ilYA(25), r, maintenant)!.niveau).toBe("alerte");
  });

  it("ne dit rien d'un appel pas encore soumis", () => {
    expect(echeance(null, REGLAGES_PAR_DEFAUT, maintenant)).toBeNull();
  });
});

describe("durées lisibles", () => {
  it("écrit les minutes, les heures et les jours", () => {
    expect(dureeHumaine(35 * 60000)).toBe("35 min");
    expect(dureeHumaine(2 * H + 10 * 60000)).toBe("2 h 10");
    expect(dureeHumaine(26 * H)).toBe("26 h");
    expect(dureeHumaine(72 * H)).toBe("3 j");
  });
});

describe("file d'attente du coach", () => {
  const ligne = (p: Partial<LigneFile>): LigneFile => ({
    statut: "transcrit",
    origine: "eleve",
    nature: "roleplay",
    soumis_le: ilYA(1),
    cree_le: ilYA(1),
    envoye_le: null,
    ...p,
  });

  it("fait passer les vrais appels devant les roleplays, puis le plus ancien d'abord", () => {
    const file = trierFile([
      { ...ligne({ soumis_le: ilYA(20) }), id: "rp-ancien" },
      { ...ligne({ nature: "vrai", soumis_le: ilYA(1) }), id: "vrai-recent" },
      { ...ligne({ soumis_le: ilYA(3) }), id: "rp-recent" },
      { ...ligne({ nature: "vrai", soumis_le: ilYA(10) }), id: "vrai-ancien" },
    ]);
    expect(file.map((a) => a.id)).toEqual(["vrai-ancien", "vrai-recent", "rp-ancien", "rp-recent"]);
  });

  it("ne compte comme « en attente » que les appels d'élèves sans retour envoyé", () => {
    expect(attendUnRetour(ligne({}))).toBe(true);
    expect(attendUnRetour(ligne({ statut: "a_valider" }))).toBe(true);
    expect(attendUnRetour(ligne({ statut: "valide", envoye_le: ilYA(0) }))).toBe(false);
    expect(attendUnRetour(ligne({ statut: "refuse" }))).toBe(false);
    expect(attendUnRetour(ligne({ statut: "brouillon" }))).toBe(false);
    // dépôt par le coach (outil d'origine) : pas de délai de retour
    expect(attendUnRetour(ligne({ origine: "coach", statut: "a_valider" }))).toBe(false);
  });
});

describe("statut dans la file", () => {
  it("emploie les mots du cahier : soumis, transcrit, analysé, retour envoyé", () => {
    const s = (p: Partial<LigneFile> & { etape?: string }) => statutFile({ statut: "depose", origine: "eleve", envoye_le: null, ...p }).texte;
    expect(s({})).toBe("Soumis");
    expect(s({ statut: "en_cours", etape: "transcription" })).toBe("Transcription en cours");
    expect(s({ statut: "transcrit" })).toBe("Transcrit");
    expect(s({ statut: "en_cours", etape: "analyse" })).toBe("Analyse en cours");
    expect(s({ statut: "a_valider" })).toBe("Analysé");
    expect(s({ statut: "valide", envoye_le: "2026-12-03T10:00:00Z" })).toBe("Retour envoyé");
    expect(s({ statut: "refuse" })).toBe("Renvoyé à l'élève");
  });

  it("garde les mots de l'outil d'origine pour un dépôt par le coach", () => {
    expect(statutFile({ statut: "valide", origine: "coach", envoye_le: null }).texte).toBe("Validé");
    expect(statutFile({ statut: "depose", origine: "coach", envoye_le: null }).texte).toBe("Dépôt en cours");
  });
});

describe("côté élève", () => {
  it("rattache chaque type d'appel à un rôle", () => {
    expect(roleDuType("setting_organique")).toBe("setter");
    expect(roleDuType("closing_liberty")).toBe("closer");
    expect(typesDuRole("setter").map((t) => t.cle)).toEqual(["setting_ads", "setting_organique"]);
    expect(typesDuRole("closer").map((t) => t.cle)).toEqual(["closing_carte", "closing_pass", "closing_liberty"]);
  });

  it("calcule les envois restants de la semaine", () => {
    expect(envoisRestants({ envois_semaine: 1, reglages: REGLAGES_PAR_DEFAUT })).toBe(1);
    expect(envoisRestants({ envois_semaine: 5, reglages: REGLAGES_PAR_DEFAUT })).toBe(0);
    expect(envoisRestants({ envois_semaine: 5, reglages: { ...REGLAGES_PAR_DEFAUT, quota_semaine: null } })).toBeNull();
  });

  it("annonce le jour où la limite repart de zéro, à l'heure de Paris", () => {
    // lundi 28/12/2026 0 h à Paris = dimanche 23 h en temps universel
    expect(jourRemiseAZero("2026-12-27T23:00:00+00:00")).toBe("lundi 28 décembre");
    expect(jourRemiseAZero("2027-07-04T22:00:00+00:00")).toBe("lundi 5 juillet");
    expect(jourRemiseAZero(null)).toBe("lundi prochain");
  });

  it("compte les roleplays assez longs et les vrais appels envoyés", () => {
    const a = (p: Partial<AppelEleve>) => ({ nature: "roleplay", etat: "chez_le_coach", compte: false, ...p }) as AppelEleve;
    const c = compteurRoleplays([
      a({ compte: true }),
      a({ compte: true, etat: "retour_recu" }),
      a({ compte: false }), // trop court
      a({ nature: "vrai" }),
      a({ nature: "vrai", etat: "brouillon" }),
    ]);
    expect(c).toEqual({ faits: 2, vrais: 1 });
  });
});

describe("grilles d'analyse", () => {
  const etape = (code: string, poids: number) => ({ code, nom: `Étape ${code}`, poids });

  it("accepte une grille dont les poids font 100", () => {
    expect(erreurGrille([etape("P1", 40), etape("P2", 60)])).toBeNull();
  });

  it("refuse une grille vide, incomplète, en double ou mal pondérée", () => {
    expect(erreurGrille([])).toMatch(/au moins une étape/);
    expect(erreurGrille([{ code: "P1", nom: " ", poids: 100 }])).toMatch(/un code, un nom et un poids/);
    expect(erreurGrille([etape("P1", 50), etape("P1", 50)])).toMatch(/même code/);
    expect(erreurGrille([etape("P1", 40), etape("P2", 50)])).toBe("Les poids des étapes doivent faire 100 (ils font 90).");
  });
});

describe("mode essai", () => {
  it("est actif d'office sur une adresse d'essai, jamais sur la plateforme en ligne", () => {
    expect(estAdresseDEssai("localhost")).toBe(true);
    expect(estAdresseDEssai("albaraka-abc123-ethicarena.vercel.app")).toBe(true);
    expect(estAdresseDEssai("plateforme.albarakaecosysteme.com")).toBe(false);
    localStorage.removeItem("appels-essai");
    expect(modeEssai("albaraka-abc123-ethicarena.vercel.app")).toBe(true);
    expect(modeEssai("plateforme.albarakaecosysteme.com")).toBe(false);
  });

  it("suit le choix de l'administrateur quand il l'a réglé", () => {
    localStorage.setItem("appels-essai", "0");
    expect(modeEssai("localhost")).toBe(false);
    localStorage.setItem("appels-essai", "1");
    expect(modeEssai("plateforme.albarakaecosysteme.com")).toBe(true);
    localStorage.removeItem("appels-essai");
  });
});

describe("auto-critique (2 points bien faits, 2 points à améliorer)", () => {
  const plein = { reecoute: true, bien: ["J'ai creusé son objectif.", "J'ai obtenu une fourchette."], ameliorer: ["J'ai trop expliqué.", "Je lui ai coupé la parole."] };

  it("dit ce qui manque, dans l'ordre de l'écran", () => {
    expect(manqueAutoCritique({ ...plein, reecoute: false })).toMatch(/Réécoute ton appel/);
    expect(manqueAutoCritique({ ...plein, bien: ["J'ai creusé son objectif.", ""] })).toMatch(/2 points bien faits/);
    expect(manqueAutoCritique({ ...plein, ameliorer: ["connexion", "J'ai trop expliqué."] })).toMatch(/2 points à améliorer/);
    expect(manqueAutoCritique(plein)).toBeNull();
  });

  it("numérote les points, une ligne chacun", () => {
    expect(composerPoints([" J'ai creusé\n\nson objectif. ", "J'ai obtenu une fourchette."])).toBe("1. J'ai creusé son objectif.\n2. J'ai obtenu une fourchette.");
  });
});
