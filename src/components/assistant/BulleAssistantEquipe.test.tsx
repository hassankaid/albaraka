import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";

const invoke = vi.fn();
let profil: Record<string, unknown> | null = null;
vi.mock("@/integrations/supabase/client", () => ({ supabase: { functions: { invoke: (...a: unknown[]) => invoke(...a) } } }));
vi.mock("@/hooks/useAuth", () => ({ useAuth: () => ({ profile: profil }) }));

import BulleAssistantEquipe, { peutVoirAssistant, SUGGESTIONS } from "./BulleAssistantEquipe";

describe("Bulle Assistant équipe", () => {
  beforeEach(() => {
    invoke.mockReset();
    sessionStorage.clear();
    localStorage.setItem("assistant-equipe-test", "1");
  });

  it("n'est visible que pour le CEO et la personne qui attribue les leads", () => {
    expect(peutVoirAssistant({ role: "ceo" })).toBe(true);
    expect(peutVoirAssistant({ role: "collaborateur", can_assign_leads: true })).toBe(true);
    expect(peutVoirAssistant({ role: "collaborateur", can_assign_leads: false })).toBe(false);
    expect(peutVoirAssistant({ role: "apporteur", can_assign_leads: null })).toBe(false);
    expect(peutVoirAssistant(null)).toBe(false);
  });

  it("un setter ne voit pas le bouton", () => {
    profil = { role: "collaborateur", can_assign_leads: false, full_name: "ADIL DAMDAM" };
    render(<BulleAssistantEquipe />);
    expect(screen.queryByLabelText("Ouvrir l'assistant équipe")).toBeNull();
  });

  it("Sabrina ouvre la bulle, clique une suggestion et lit la réponse", async () => {
    profil = { role: "collaborateur", can_assign_leads: true, full_name: "SABRINA DA CUNHA" };
    invoke.mockResolvedValue({ data: { reponse: "Aujourd'hui : **Adil Damdam** a traité **9** leads." }, error: null });
    render(<BulleAssistantEquipe />);
    fireEvent.click(screen.getByLabelText("Ouvrir l'assistant équipe"));
    expect(screen.getByText(/Salamou ‘alaykoum Sabrina/)).toBeInTheDocument();
    fireEvent.click(screen.getByText(SUGGESTIONS[0]));
    await waitFor(() => expect(screen.getByText("Adil Damdam")).toBeInTheDocument());
    expect(invoke).toHaveBeenCalledWith("assistant-equipe", {
      body: { messages: [{ role: "user", content: SUGGESTIONS[0] }] },
    });
  });

  it("affiche le message d'erreur renvoyé par le serveur", async () => {
    profil = { role: "ceo", full_name: "SIDALI GHALMI" };
    invoke.mockResolvedValue({ data: null, error: { context: { json: async () => ({ message: "Limite du jour atteinte. Réessaie demain." }) } } });
    render(<BulleAssistantEquipe />);
    fireEvent.click(screen.getByLabelText("Ouvrir l'assistant équipe"));
    fireEvent.change(screen.getByPlaceholderText("Ta question sur l'équipe…"), { target: { value: "Point du jour" } });
    fireEvent.keyDown(screen.getByPlaceholderText("Ta question sur l'équipe…"), { key: "Enter" });
    await waitFor(() => expect(screen.getByText("Limite du jour atteinte. Réessaie demain.")).toBeInTheDocument());
  });
});
