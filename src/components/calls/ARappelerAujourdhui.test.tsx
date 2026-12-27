import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";

const rpc = vi.fn();
vi.mock("@/integrations/supabase/client", () => ({ supabase: { rpc: (...a: unknown[]) => rpc(...a) } }));
vi.mock("@/hooks/use-toast", () => ({ useToast: () => ({ toast: vi.fn() }) }));
vi.mock("@/components/leads/ReponsesPostConf", () => ({ EncadreReponses: () => null }));

import ARappelerAujourdhui from "./ARappelerAujourdhui";

const fiche = (id: string, o = {}) => ({
  id, prenom: id, nom: "Test", telephone: "+33600000000", email: "a@exemple.fr", closer_id: "h", closer_nom: "Hedi",
  a_rappeler_at: "2026-12-27T10:00:00Z", contact_id: null, historique: [], ...o,
});

beforeEach(() => {
  Element.prototype.scrollIntoView = vi.fn(); // absent de jsdom, appelé par la liste déroulante
  rpc.mockReset();
  rpc.mockImplementation(async (nom: string) => ({
    error: null,
    data: nom === "rdv_postconf_a_rappeler_liste" ? [fiche("Ouverte")]
      : nom === "rdv_postconf_rappels_traites" ? [fiche("Cliente", { resultat: "client" }), fiche("Oubliee", { resultat: "expire" })]
      : nom === "closers_possibles" ? [{ id: "h", full_name: "Hedi", habituel: true }, { id: "s", full_name: "Sabrina", habituel: true }]
      : null,
  }));
});

const ouvrir = () => render(<QueryClientProvider client={new QueryClient()}><ARappelerAujourdhui voirCloser /></QueryClientProvider>);

describe("« À rappeler aujourd'hui » : réaffecter (27/12/2026)", () => {
  it("ouvre la fenêtre du rappel, au nom de la personne", async () => {
    ouvrir();
    fireEvent.click(await screen.findByTestId("bouton-reaffecter-rappel"));
    const f = await screen.findByRole("dialog");
    expect(f.textContent).toContain("Réaffecter le rappel");
    expect(f.textContent).toContain("Ouverte Test");
    expect(screen.getByTestId("reaffecter-confirmer")).toBeDisabled();
  });

  it("confie le rappel au membre choisi", async () => {
    ouvrir();
    fireEvent.click(await screen.findByTestId("bouton-reaffecter-rappel"));
    await waitFor(() => expect(rpc).toHaveBeenCalledWith("closers_possibles"));
    fireEvent.keyDown(await screen.findByTestId("reaffecter-membre"), { key: "Enter" });
    expect(screen.queryByRole("option", { name: "Hedi" })).toBeNull();
    fireEvent.click(await screen.findByRole("option", { name: "Sabrina" }));
    fireEvent.click(screen.getByTestId("reaffecter-confirmer"));
    await waitFor(() => expect(rpc).toHaveBeenCalledWith("rdv_postconf_reaffecter", { p_id: "Ouverte", p_nouveau: "s", p_message: null }));
  });

  it("déjà rappelés : une cliente est signalée, sans bouton Réaffecter", async () => {
    ouvrir();
    const [cliente, oubliee] = await screen.findAllByTestId("deja-rappele");
    expect(cliente.textContent).toContain("Déjà client(e)");
    expect(within(cliente).queryByText("Réaffecter")).toBeNull();
    expect(within(oubliee).getByText("Réaffecter")).toBeTruthy();
  });
});
