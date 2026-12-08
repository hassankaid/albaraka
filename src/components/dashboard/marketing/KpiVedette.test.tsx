import { describe, expect, it } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import KpiVedette from "./KpiVedette";
import { calculerKpis } from "@/lib/marketing/perf";

const kpis = calculerKpis({ leads: 335, ventes: 3, ca: 6000, depense: 1952.73 });

describe("carte ROI", () => {
  it("dit jusqu'à quand les dépenses sont connues", () => {
    const html = renderToStaticMarkup(<KpiVedette kpis={kpis} mentionDepenses="dépense connue jusqu'au 31/10" />);
    expect(html).toContain("investis, dépense connue jusqu&#x27;au 31/10");
  });

  it("n'ajoute rien quand la période est couverte", () => {
    const html = renderToStaticMarkup(<KpiVedette kpis={kpis} />);
    expect(html).toContain("investis");
    expect(html).not.toContain("connue");
  });
});

describe("carte coût par lead", () => {
  // Cas remonté par Sidali le 08/12 : la dépense du lundi divisée par les leads du
  // dimanche, du lundi ET du mardi donnait 3,96 € au lieu de 9,74 €.
  it("ne divise la dépense que par les leads des jours dont la dépense est connue", () => {
    const k = calculerKpis({ leads: 128, ventes: 0, ca: 0, depense: 506.6, leadsCpl: 52 });
    expect(k.cpl).toBeCloseTo(9.74, 2);
    const html = renderToStaticMarkup(<KpiVedette kpis={k} mentionDepenses="dépense connue jusqu'au 07/12" />);
    expect(html).toContain("9,74");
    expect(html).toContain("sur 52 leads, dépense connue jusqu&#x27;au 07/12");
  });
});
