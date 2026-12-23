import { beforeEach, describe, expect, it, vi } from "vitest";

const { remove, dansUrl } = vi.hoisted(() => ({ remove: vi.fn(), dansUrl: vi.fn() }));
vi.mock("@/integrations/supabase/client", () => ({
  supabase: {
    from: () => ({ select: () => ({ in: dansUrl }) }),
    storage: { from: () => ({ remove }) },
  },
}));

import { supprimerFichiersStockes } from "./ressourcesStockage";

const A = "stockage:chap/a.pdf";
const B = "stockage:chap/b.pdf";

describe("supprimerFichiersStockes", () => {
  beforeEach(() => {
    remove.mockReset().mockResolvedValue({ error: null });
    dansUrl.mockReset().mockResolvedValue({ data: [], error: null });
  });

  it("efface un fichier que plus aucune ressource n'utilise", async () => {
    await supprimerFichiersStockes([{ url: A }]);
    expect(dansUrl).toHaveBeenCalledWith("url", [A]);
    expect(remove).toHaveBeenCalledWith(["chap/a.pdf"]);
  });

  it("garde un fichier encore utilisé par un autre parcours", async () => {
    dansUrl.mockResolvedValue({ data: [{ url: A }], error: null });
    await supprimerFichiersStockes([{ url: A }, { url: B }]);
    expect(remove).toHaveBeenCalledWith(["chap/b.pdf"]);
    remove.mockClear();
    await supprimerFichiersStockes([{ url: A }]);
    expect(remove).not.toHaveBeenCalled();
  });

  it("garde tout si la vérification échoue", async () => {
    dansUrl.mockResolvedValue({ data: null, error: { message: "réseau" } });
    await supprimerFichiersStockes([{ url: A }]);
    expect(remove).not.toHaveBeenCalled();
  });

  it("ne touche pas aux liens", async () => {
    await supprimerFichiersStockes([{ url: "https://exemple.fr/x.pdf" }]);
    expect(dansUrl).not.toHaveBeenCalled();
    expect(remove).not.toHaveBeenCalled();
  });
});
