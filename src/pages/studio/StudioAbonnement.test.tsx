import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";
import StudioAbonnement from "./StudioAbonnement";

type Quota = { abonne: boolean; a_regler?: boolean; renouvellement_auto?: boolean; fin_acces?: string | null };
const etat = vi.hoisted(() => ({ quota: { abonne: false } as Quota }));
const action = () => ({ mutateAsync: vi.fn().mockResolvedValue(undefined), isPending: false });
const actions = vi.hoisted(() => ({ courant: {} as Record<string, { mutateAsync: ReturnType<typeof vi.fn>; isPending: boolean }> }));

vi.mock("@/hooks/useStudioAcces", () => ({
  useAbonnementStudio: () => ({
    data: { quota: etat.quota, abonnement: { statut: "active", fin_periode: "2027-01-22T19:05:46Z", resiliation_prevue: false }, mode: "live" },
    isLoading: false,
    refetch: vi.fn(),
  }),
  useActionsAbonnementStudio: () => actions.courant,
}));

const afficher = (quota: Quota, adresse = "/studio/abonnement") => {
  etat.quota = quota;
  return render(<MemoryRouter initialEntries={[adresse]}><StudioAbonnement /></MemoryRouter>);
};

describe("page Mon Studio", () => {
  beforeEach(() => {
    actions.courant = { recharger: action(), confirmer: action(), resilier: action() };
  });

  it("version gratuite : propose de recharger un mois", async () => {
    afficher({ abonne: false });
    expect(screen.queryByTestId("ancien-refuse")).toBeNull();
    fireEvent.click(screen.getByTestId("bouton-recharger"));
    await waitFor(() => expect(actions.courant.recharger.mutateAsync).toHaveBeenCalled());
  });

  it("ancien prélèvement refusé : l'explique et propose de recharger", () => {
    afficher({ abonne: false, a_regler: true });
    expect(screen.getByTestId("ancien-refuse")).toBeTruthy();
    expect(screen.getByTestId("bouton-recharger")).toBeTruthy();
  });

  it("recharge en cours : affiche la date de fin et permet d'ajouter un mois", () => {
    afficher({ abonne: true, renouvellement_auto: false, fin_acces: "2027-02-04T10:00:00Z" });
    expect(screen.getByTestId("recharge-active").textContent).toContain("4 février 2027");
    expect(screen.getByTestId("bouton-recharger").textContent).toContain("Ajouter un mois");
  });

  it("ancien abonnement automatique : peut l'arrêter, sans payer un mois en double", async () => {
    afficher({ abonne: true, renouvellement_auto: true, fin_acces: null });
    expect(screen.queryByTestId("bouton-recharger")).toBeNull();
    expect(screen.queryByText(/rien n'est prélevé automatiquement/)).toBeNull();
    fireEvent.click(screen.getByText("Arrêter le prélèvement automatique"));
    await waitFor(() => expect(actions.courant.resilier.mutateAsync).toHaveBeenCalled());
  });

  it("retour de Stripe : confirme la session une seule fois", async () => {
    afficher({ abonne: false }, "/studio/abonnement?session_id=cs_live_abc");
    await waitFor(() => expect(actions.courant.confirmer.mutateAsync).toHaveBeenCalledWith("cs_live_abc"));
    expect(actions.courant.confirmer.mutateAsync).toHaveBeenCalledTimes(1);
  });
});
