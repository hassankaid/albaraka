import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";
import StudioAbonnement from "./StudioAbonnement";

const etat = vi.hoisted(() => ({ statut: "past_due" as string | null, abonne: false }));
const action = () => ({ mutateAsync: vi.fn().mockResolvedValue(undefined), isPending: false });
const actions = vi.hoisted(() => ({ courant: {} as Record<string, { mutateAsync: ReturnType<typeof vi.fn>; isPending: boolean }> }));

vi.mock("@/hooks/useStudioAcces", () => ({
  useAbonnementStudio: () => ({
    data: {
      quota: { abonne: etat.abonne },
      abonnement: etat.statut ? { statut: etat.statut, fin_periode: "2027-01-22T19:05:46Z", resiliation_prevue: false } : null,
      mode: "live",
    },
    isLoading: false,
    refetch: vi.fn(),
  }),
  useActionsAbonnementStudio: () => actions.courant,
}));

const afficher = () => render(<MemoryRouter><StudioAbonnement /></MemoryRouter>);

describe("page Abonnement Studio", () => {
  beforeEach(() => {
    actions.courant = { souscrire: action(), regler: action(), confirmer: action(), resilier: action(), reprendre: action() };
  });

  it("paiement refusé : règle l'abonnement existant, sans en proposer un deuxième", async () => {
    Object.assign(etat, { statut: "past_due", abonne: false });
    afficher();
    expect(screen.queryByTestId("bouton-souscrire")).toBeNull();
    fireEvent.click(screen.getByTestId("bouton-regler"));
    await waitFor(() => expect(actions.courant.regler.mutateAsync).toHaveBeenCalled());
    expect(actions.courant.souscrire.mutateAsync).not.toHaveBeenCalled();
  });

  it.each([null, "canceled"])("sans abonnement en vie (%s) : propose de s'abonner", (statut) => {
    Object.assign(etat, { statut, abonne: false });
    afficher();
    expect(screen.getByTestId("bouton-souscrire")).toBeTruthy();
    expect(screen.queryByTestId("bouton-regler")).toBeNull();
  });

  it("abonné : aucun des deux boutons", () => {
    Object.assign(etat, { statut: "active", abonne: true });
    afficher();
    expect(screen.queryByTestId("bouton-souscrire")).toBeNull();
    expect(screen.queryByTestId("bouton-regler")).toBeNull();
  });
});
