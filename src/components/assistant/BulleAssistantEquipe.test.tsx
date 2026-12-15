import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";

// jsdom n'a pas PointerEvent : on le simule à partir de MouseEvent (clientX, button…).
if (typeof window.PointerEvent === "undefined") {
  class PointerEventSimule extends MouseEvent {
    pointerId: number;
    constructor(type: string, init: PointerEventInit = {}) {
      super(type, init);
      this.pointerId = init.pointerId ?? 1;
    }
  }
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  (window as any).PointerEvent = PointerEventSimule;
}

const invoke = vi.fn();
let profil: Record<string, unknown> | null = null;
vi.mock("@/integrations/supabase/client", () => ({ supabase: { functions: { invoke: (...a: unknown[]) => invoke(...a) } } }));
vi.mock("@/hooks/useAuth", () => ({ useAuth: () => ({ profile: profil }) }));

import BulleAssistantEquipe, { bornerPosition, peutVoirAssistant, placerFenetre, POSITION_DEFAUT, SUGGESTIONS } from "./BulleAssistantEquipe";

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

  it("le bouton reste toujours dans l'écran", () => {
    expect(bornerPosition({ droite: -50, bas: 5000 }, 1280, 800)).toEqual({ droite: 8, bas: 800 - 56 - 8 });
    expect(bornerPosition({ droite: 5000, bas: -3 }, 1280, 800)).toEqual({ droite: 1280 - 56 - 8, bas: 8 });
    expect(bornerPosition(POSITION_DEFAUT, 1280, 800)).toEqual(POSITION_DEFAUT);
  });

  it("la fenêtre s'ouvre du côté où il y a de la place", () => {
    // En bas à droite (place d'origine) : au-dessus, calée à droite
    const basDroite = placerFenetre(POSITION_DEFAUT, 1280, 800);
    expect(basDroite).toMatchObject({ right: 24, bottom: 24 + 56 + 16, width: 420, height: 640 });
    // En haut à gauche : en dessous, calée à gauche, sans dépasser le bas
    const hautGauche = placerFenetre({ droite: 1280 - 56 - 20, bas: 800 - 56 - 20 }, 1280, 800);
    expect(hautGauche).toMatchObject({ left: 20, top: 20 + 56 + 16 });
    expect((hautGauche.top as number) + (hautGauche.height as number)).toBeLessThanOrEqual(800 - 8);
    // Téléphone : jamais plus large que l'écran
    const tel = placerFenetre(POSITION_DEFAUT, 375, 812);
    expect(tel.width).toBe(375 - 16);
    expect(tel.right).toBe(8);
  });

  it("glisser le bouton le déplace sans ouvrir la fenêtre, et la place est gardée", () => {
    profil = { role: "ceo", full_name: "SIDALI GHALMI" };
    localStorage.removeItem("assistant-equipe-position");
    const { unmount } = render(<BulleAssistantEquipe />);
    const bouton = screen.getByLabelText("Ouvrir l'assistant équipe");
    fireEvent.pointerDown(bouton, { button: 0, clientX: 1000, clientY: 700, pointerId: 1 });
    fireEvent.pointerMove(bouton, { clientX: 700, clientY: 500, pointerId: 1 });
    fireEvent.pointerUp(bouton, { clientX: 700, clientY: 500, pointerId: 1 });
    fireEvent.click(bouton);
    expect(screen.queryByRole("dialog")).toBeNull();
    const enveloppe = screen.getByTestId("bulle-assistant");
    expect(enveloppe.style.right).toBe("324px");
    expect(enveloppe.style.bottom).toBe("224px");
    expect(JSON.parse(localStorage.getItem("assistant-equipe-position") || "null")).toEqual({ droite: 324, bas: 224 });
    unmount();
    render(<BulleAssistantEquipe />);
    expect(screen.getByTestId("bulle-assistant").style.right).toBe("324px");
    // Un simple clic ouvre toujours la fenêtre
    fireEvent.click(screen.getByLabelText("Ouvrir l'assistant équipe"));
    expect(screen.getByRole("dialog")).toBeInTheDocument();
    localStorage.removeItem("assistant-equipe-position");
  });
});
