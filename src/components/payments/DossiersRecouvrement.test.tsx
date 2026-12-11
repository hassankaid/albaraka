// Onglet « Dossiers » du recouvrement (11/12/2026).
import { describe, expect, it, vi, beforeEach } from "vitest";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";

const base = {
  contact_id: null, produit: "PASS AL BARAKA", montant_vente: 2000, rec_id: null, rec_numero: null, rec_montant: null,
  rec_payment_id: null, rec_origine: null, pays: null, transmise_le: null, nb_echeances_dues: 3, premiere_impayee: "2026-11-05",
  recupere_brut: 0, recupere_net: 0, derniere_recuperation: null, abonnement_stripe: false,
};
const dossiers = [
  { ...base, sale_id: "a", client_nom: "CLIENT UN", restant_du: 1500, statut: "a_envoyer" },
  { ...base, sale_id: "b", client_nom: "CLIENT DEUX", restant_du: 600, statut: "a_envoyer", abonnement_stripe: true },
  { ...base, sale_id: "c", client_nom: "CLIENT TROIS", restant_du: 1400, statut: "chez_cabinet", rec_numero: "REC0000003",
    transmise_le: "2026-08-29", pays: "BELGIQUE", recupere_brut: 100, recupere_net: 85 },
];
const envoyer = vi.fn(async (_d: unknown) => ({ factures: [{ numero: "REC0000025" }, { numero: "REC0000026" }], echecs: [] }));
vi.mock("@/hooks/useRecouvrement", () => ({
  useDossiersRecouvrement: () => ({ data: dossiers, isLoading: false }),
  useEnvoyerAuRecouvrement: () => ({ mutateAsync: envoyer, isPending: false }),
}));
vi.mock("@/components/payments/EnvoyerRecouvrementDialog", () => ({ default: () => null }));
vi.mock("@/components/payments/RecuperationCabinetDialog", () => ({
  default: ({ open, contactName }: { open: boolean; contactName: string | null }) =>
    open ? <div data-testid="fenetre-recuperation">{contactName}</div> : null,
}));
vi.mock("@/hooks/use-toast", () => ({ toast: vi.fn() }));

import DossiersRecouvrement from "./DossiersRecouvrement";

beforeEach(() => envoyer.mockClear());

describe("Dossiers de recouvrement", () => {
  it("liste les dossiers à envoyer et envoie la sélection en un seul lot", async () => {
    render(<DossiersRecouvrement open />);
    expect(screen.getAllByTestId("ligne-dossier")).toHaveLength(2);
    expect(screen.getByText("À envoyer (2)")).toBeTruthy();
    fireEvent.click(screen.getByLabelText("Sélectionner CLIENT UN"));
    fireEvent.click(screen.getByLabelText("Sélectionner CLIENT DEUX"));
    fireEvent.click(screen.getByText("Envoyer la sélection (2)"));
    const confirm = await screen.findByRole("alertdialog");
    expect(confirm).toHaveTextContent("2 100,00");
    expect(confirm).toHaveTextContent("1 abonnement(s) Stripe");
    fireEvent.click(within(confirm).getByRole("button", { name: "Envoyer" }));
    await waitFor(() => expect(envoyer).toHaveBeenCalled());
    expect((envoyer.mock.calls[0][0] as { sale_id: string }[]).map((d) => d.sale_id)).toEqual(["a", "b"]);
  });

  it("montre le restant dû réel des dossiers chez le cabinet et ouvre la récupération", () => {
    render(<DossiersRecouvrement open />);
    fireEvent.click(screen.getByText("Chez le cabinet (1)"));
    const ligne = screen.getByTestId("ligne-dossier");
    expect(ligne).toHaveTextContent("REC0000003");
    expect(ligne).toHaveTextContent("1 400,00");
    expect(ligne).toHaveTextContent("100,00");
    fireEvent.click(screen.getByTestId("recuperation-dossier"));
    expect(screen.getByTestId("fenetre-recuperation")).toHaveTextContent("CLIENT TROIS");
  });
});
