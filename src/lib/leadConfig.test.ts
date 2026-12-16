/**
 * Contrat entre ce qui est ÉCRIT en base et ce que le CRM sait afficher.
 *
 * Le 24/08/2026, des leads publicitaires du tunnel VSL apparaissaient sous
 * l'onglet « Organique » avec, pour libellé, leur clé brute `webi_vsl_ads`.
 * Ni bug d'affichage isolé ni donnée fausse : les 8 sources des tunnels
 * avaient été déclarées côté base (`leads_source_check`) et côté edge fn
 * (`tunnel-lead-submit`) sans l'être ici. Or `isAdsSource()` range dans
 * « Organique » TOUT ce qu'il ne reconnaît pas — un lead payant se retrouvait
 * donc dans la mauvaise file d'affectation, en silence.
 *
 * D'où ce test : la liste des sources qu'un tunnel peut écrire est lue dans
 * l'edge fn elle-même, pas recopiée. Ajouter un tunnel sans l'apprendre au CRM
 * fera échouer la suite au lieu de se voir en production trois semaines plus tard.
 */

import { describe, it, expect } from "vitest";
import { readdirSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import {
  leadSourceConfig,
  leadStatusConfig,
  LEAD_MANUAL_STATUSES,
  SOURCE_GROUPS,
  isAdsSource,
  getSourceLabel,
  getLeadStatusListForLevel,
  STATUTS_DM,
  DM_EDITABLE_STATUSES,
  estStatutDm,
  LEAD_STATUS_LABELS,
  statutApresRecyclage,
} from "./leadConfig";

/** Les sources que l'edge fn accepte d'écrire dans `leads.source`. */
function sourcesEcritesParLesTunnels(): string[] {
  const src = readFileSync("supabase/functions/tunnel-lead-submit/index.ts", "utf-8");
  const bloc = src.match(/const ALLOWED_SOURCES = new Set\(\[([\s\S]*?)\]\)/);
  if (!bloc) throw new Error("ALLOWED_SOURCES introuvable dans tunnel-lead-submit");
  return [...bloc[1].matchAll(/"([^"]+)"/g)].map((m) => m[1]);
}

const toutesLesSourcesDesGroupes = SOURCE_GROUPS.flatMap((g) => [...g.sources]);

describe("sources des tunnels natifs", () => {
  const sources = sourcesEcritesParLesTunnels();

  // Témoin : si la lecture de l'edge fn cassait et renvoyait une liste vide,
  // tous les `it.each` ci-dessous passeraient sans rien vérifier. Ce compte est
  // donc volontairement écrit en dur, et doit être mis à jour sciemment.
  // 3 tunnels x 5 origines (ads, instagram, tiktok, youtube, direct) = 15,
  // plus le site vitrine (28/09/2026) = 16,
  // plus TikTok Ads et Snap Ads sur les 3 tunnels (30/09/2026) = 22,
  // plus Google Ads sur les 3 tunnels (04/10/2026) = 25.
  it("l'edge fn en déclare bien 25 — sinon ce test ne prouverait rien", () => {
    expect(sources).toHaveLength(25);
  });

  it.each(sources)("« %s » a un libellé lisible dans le CRM", (source) => {
    expect(leadSourceConfig[source], `aucun libellé pour ${source}`).toBeTruthy();
    // Sans entrée, `getSourceLabel` renvoie la clé brute : c'est ce que Hassan
    // voyait s'afficher comme un tag technique dans la liste des leads.
    expect(getSourceLabel(source)).not.toBe(source);
  });

  it.each(sources)("« %s » appartient à exactement un groupe", (source) => {
    const groupes = SOURCE_GROUPS.filter((g) => (g.sources as readonly string[]).includes(source));
    expect(groupes.map((g) => g.label)).toHaveLength(1);
  });

  it("classe en Ads ce qui vient des ads, et seulement cela", () => {
    for (const source of sources) {
      // Le suffixe `_ads` est posé par tunnels/lib/source.ts quand le lien
      // porte `?src=ads` (Meta), `?src=tiktok_ads` ou `?src=snap_ads` — les
      // seules provenances payantes.
      expect(isAdsSource(source), `${source} mal classé`).toBe(source.endsWith("_ads"));
    }
  });

  it("laisse le trafic « direct » hors des Ads", () => {
    // Arrivée sans `?src=` : origine inconnue. La créditer aux ads gonflerait
    // leur performance et enverrait le lead dans la mauvaise file.
    expect(isAdsSource("webi_vsl_direct")).toBe(false);
    expect(isAdsSource("webi_wa_direct")).toBe(false);
  });
});

describe("cohérence interne du référentiel de sources", () => {
  it("chaque source libellée est rangée dans un groupe, et réciproquement", () => {
    // Les deux moitiés du bug : un libellé sans groupe se range en Organique
    // par défaut ; un groupe sans libellé affiche la clé brute.
    expect([...toutesLesSourcesDesGroupes].sort()).toEqual(Object.keys(leadSourceConfig).sort());
  });

  it("ne range aucune source dans deux groupes à la fois", () => {
    expect(new Set(toutesLesSourcesDesGroupes).size).toBe(toutesLesSourcesDesGroupes.length);
  });
});

/**
 * Le même contrat pour les statuts, dans l'autre sens : un statut proposé dans
 * le menu mais refusé par `leads_status_check` fait échouer l'enregistrement
 * au moment où le commercial qualifie sa fiche. La liste est lue dans la
 * dernière migration qui redéfinit la contrainte, pas recopiée.
 */
function statutsAcceptesParLaBase(): string[] {
  const dossier = "supabase/migrations";
  const derniere = readdirSync(dossier)
    .filter((f) => f.endsWith(".sql"))
    .sort()
    .map((f) => readFileSync(`${dossier}/${f}`, "utf-8"))
    .filter((sql) => /add constraint leads_status_check/i.test(sql))
    .pop();
  if (!derniere) throw new Error("aucune migration ne définit leads_status_check");
  const bloc = derniere.match(/add constraint leads_status_check[\s\S]*?array\s*\[([\s\S]*?)\]/i);
  if (!bloc) throw new Error("liste de leads_status_check illisible");
  return [...bloc[1].matchAll(/'([^']+)'/g)].map((m) => m[1]);
}

describe("statuts de fiche proposés dans le menu", () => {
  const acceptes = statutsAcceptesParLaBase();

  // Témoin, comme pour les sources : une lecture cassée renverrait une liste
  // vide et les vérifications suivantes passeraient sans rien prouver.
  // 12 depuis l'ajout d'« Envoi rediffusion » le 10/09/2026, 17 depuis les
  // cinq statuts du Setter DM le 16/11/2026, 18 avec « Follow-up » le 22/11/2026,
  // 19 avec « Rappel demandé » le 24/11/2026.
  it("la base en accepte 19 depuis le statut Rappel demandé (24/11/2026)", () => {
    expect(acceptes).toHaveLength(19);
  });

  it.each([...LEAD_MANUAL_STATUSES])("« %s » est accepté par la base et a un libellé", (statut) => {
    expect(acceptes).toContain(statut);
    expect(leadStatusConfig[statut]?.label, `aucun libellé pour ${statut}`).toBeTruthy();
  });
});

describe("TikTok Ads et Snap Ads (30/09/2026)", () => {
  // Sans ces sources, un lead payé par TikTok passait pour du TikTok organique
  // (lien ?src=tiktok) ou pour du Meta (lien ?src=ads) : coût réel incalculable.
  const base = readFileSync(resolve(process.cwd(), "supabase/migrations/20260930180000_sources_tiktok_snap_ads.sql"), "utf-8");

  it.each(["webi_wa", "webi_vsl", "liberty"])("le tunnel %s a ses deux sources, rangées en Ads", (tunnel) => {
    for (const regie of ["tiktok_ads", "snap_ads"]) {
      const source = `${tunnel}_${regie}`;
      expect(base, `${source} absente de leads_source_check`).toContain(`'${source}'`);
      expect(isAdsSource(source)).toBe(true);
      expect(getSourceLabel(source)).toMatch(regie === "tiktok_ads" ? /TikTok Ads/ : /Snap Ads/);
    }
  });

  it("le classement marketing les distingue de Meta : leurs lignes passent AVANT « _ads »", () => {
    const tiktok = base.indexOf("then 'tiktok_ads'");
    const snap = base.indexOf("then 'snap_ads'");
    const meta = base.indexOf("like '%\\_ads'");
    expect(tiktok).toBeGreaterThan(0);
    expect(snap).toBeGreaterThan(0);
    expect(meta).toBeGreaterThan(tiktok);
    expect(meta).toBeGreaterThan(snap);
  });
});

describe("Google Ads (04/10/2026)", () => {
  // Même piège que TikTok et Snap : sans source dédiée, un lead payé par Google
  // tombait en « Direct » ou en « Meta Ads ».
  const base = readFileSync(resolve(process.cwd(), "supabase/migrations/20261004120000_source_google_ads.sql"), "utf-8");

  it.each(["webi_wa", "webi_vsl", "liberty"])("le tunnel %s a sa source Google Ads, rangée en Ads", (tunnel) => {
    const source = `${tunnel}_google_ads`;
    expect(base, `${source} absente de leads_source_check`).toContain(`'${source}'`);
    expect(isAdsSource(source)).toBe(true);
    expect(getSourceLabel(source)).toMatch(/Google Ads/);
  });

  it("garde toutes les sources existantes dans la contrainte", () => {
    const avant = readFileSync(resolve(process.cwd(), "supabase/migrations/20260930180000_sources_tiktok_snap_ads.sql"), "utf-8");
    const liste = (sql: string) => [...sql.match(/check \(([\s\S]*?)\)\s*\);/)![1].matchAll(/'([^']+)'/g)].map((m) => m[1]);
    const nouvelles = liste(base);
    for (const source of liste(avant)) expect(nouvelles, source).toContain(source);
    expect(nouvelles.length - liste(avant).length).toBe(3);
  });

  it("le classement marketing la distingue de Meta : sa ligne passe AVANT « _ads »", () => {
    const google = base.indexOf("then 'google_ads'");
    const meta = base.indexOf("like '%\\_ads'");
    expect(google).toBeGreaterThan(0);
    expect(meta).toBeGreaterThan(google);
    expect(base.indexOf("then 'tiktok_ads'")).toBeGreaterThan(0);
    expect(base.indexOf("then 'snap_ads'")).toBeGreaterThan(0);
  });
});

describe("statuts selon le niveau (Setter DM, 16/11/2026)", () => {
  const valeurs = (role: string, niveau: string | null) => getLeadStatusListForLevel(role, niveau).map((s) => s.value);

  it("l'intermédiaire garde « Perdu », sans les statuts DM", () => {
    const v = valeurs("collaborateur", "intermediaire");
    expect(v).toContain("perdu");
    expect(v).not.toContain("perdu_definitif");
    expect(v).not.toContain("pas_de_reponse");
  });

  it("le confirmé n'a ni « Perdu » ni « Perdu définitivement »", () => {
    const v = valeurs("collaborateur", "confirme");
    expect(v).not.toContain("perdu");
    expect(v).not.toContain("perdu_definitif");
    expect(v).toContain("a_relancer");
  });

  it("le CEO a tout, statuts DM compris", () => {
    const v = valeurs("ceo", null);
    expect(v).toContain("perdu");
    for (const s of STATUTS_DM) expect(v).toContain(s);
  });

  it("le Setter DM n'a pas « Perdu », mais a « Perdu définitivement »", () => {
    expect(DM_EDITABLE_STATUSES).not.toContain("perdu" as never);
    expect(DM_EDITABLE_STATUSES).toContain("perdu_definitif");
    expect(estStatutDm("contact_dm1")).toBe(true);
    expect(estStatutDm("inscrit_conference")).toBe(false);
  });

  it("le Setter DM suit son prospect après la conférence (16/12/2026)", () => {
    for (const st of ["envoi_rediffusion", "pas_de_reponse_post_conference", "renvoi_pole_vente"]) {
      expect(DM_EDITABLE_STATUSES).toContain(st as never);
      expect(LEAD_STATUS_LABELS[st]).toBeTruthy();
    }
    expect(DM_EDITABLE_STATUSES).not.toContain("a_relancer" as never);
  });

  it("chaque statut DM a un libellé", () => {
    for (const s of STATUTS_DM) expect(LEAD_STATUS_LABELS[s]).toBeTruthy();
  });
});

describe("fiche « À recycler » confiée à un setter (24/11/2026, Sabrina)", () => {
  it("repasse « À qualifier » dans le cas général", () => {
    expect(statutApresRecyclage("pas_de_reponse")).toBe("a_qualifier");
    expect(statutApresRecyclage("pas_de_reponse_post_conference")).toBe("a_qualifier");
    expect(statutApresRecyclage(null)).toBe("a_qualifier");
  });
  it("garde « Rappel demandé » : une demande de rappel ne se perd plus à la redistribution", () => {
    expect(statutApresRecyclage("rappel_demande")).toBe("rappel_demande");
  });
});
