/* eslint-disable @typescript-eslint/no-explicit-any -- maquettes Supabase */
// « Récupération du cabinet » (11/12/2026) : brut, part du cabinet selon le pays,
// net = base des commissions, reste dû.
import { describe, expect, it, vi, beforeEach } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";

const tables: Record<string, any[]> = {
  factures_recouvrement: [{ id: "r3", numero: "REC0000003", montant: 500, client_pays: "BELGIQUE", payment_id: "p2" }],
  payments: [
    { id: "p1", amount: 500, status: "paid" },
    { id: "p2", amount: 1500, status: "lost" },
  ],
  commissions: [
    { role: "setter", percentage: 5, beneficiary_external: null, profiles: { full_name: "SETTER TEST" } },
    { role: "agence_marketing", percentage: 20, beneficiary_external: null, profiles: { full_name: "AGENCE TEST" } },
  ],
};
vi.mock("@/integrations/supabase/client", () => {
  const chaine = (t: string): any => {
    const c: any = { select: () => c, eq: () => c, then: (ok: any) => ok({ data: tables[t] ?? [], error: null }) };
    return c;
  };
  return { supabase: { from: (t: string) => chaine(t), functions: { invoke: vi.fn(async () => ({})) } } };
});
const muter = vi.fn(async (_v: unknown) => ({ payment_id: "p9", solde: false, restant_apres: 1400, acces_rouvert: false }));
vi.mock("@/hooks/useRecouvrement", () => ({
  useEnregistrerRecuperation: () => ({ mutateAsync: muter, isPending: false }),
  useRecuperationsDeVente: () => ({ data: [] }),
}));
vi.mock("@/hooks/use-toast", () => ({ toast: vi.fn() }));

import RecuperationCabinetDialog from "./RecuperationCabinetDialog";

const rendre = () =>
  render(
    <QueryClientProvider client={new QueryClient()}>
      <RecuperationCabinetDialog saleId="s1" contactName="CLIENTE TEST" open onClose={() => {}} />
    </QueryClientProvider>,
  );

beforeEach(() => muter.mockClear());

describe("Récupération du cabinet", () => {
  it("prend 15 % hors de France : 100 € récupérés → 85 € de base, 1 400 € restants", async () => {
    rendre();
    await waitFor(() => expect(screen.getByTestId("rappel-dossier")).toHaveTextContent("1 500,00"));
    fireEvent.change(screen.getByTestId("montant-brut"), { target: { value: "100" } });
    const calcul = screen.getByTestId("calcul");
    expect(calcul).toHaveTextContent("Part du cabinet (15 %)");
    expect(calcul).toHaveTextContent("15,00");
    expect(calcul).toHaveTextContent("85,00");
    expect(calcul).toHaveTextContent("1 400,00");
    const coms = screen.getByTestId("commissions");
    expect(coms).toHaveTextContent("4,25"); // 5 % de 85
    expect(coms).toHaveTextContent("17,00"); // 20 % de 85
    expect(screen.getByTestId("ensuite")).toHaveTextContent("reste fermé jusqu'au solde");
    fireEvent.click(screen.getByTestId("valider-recuperation"));
    await waitFor(() => expect(muter).toHaveBeenCalled());
    expect(muter.mock.calls[0][0]).toMatchObject({ saleId: "s1", montant: 100, taux: 15 });
  });

  it("refuse plus que le restant dû et annonce la réouverture au solde", async () => {
    rendre();
    await waitFor(() => expect(screen.getByTestId("rappel-dossier")).toHaveTextContent("1 500,00"));
    fireEvent.change(screen.getByTestId("montant-brut"), { target: { value: "1600" } });
    expect(screen.getByTestId("erreur")).toHaveTextContent("ne peut pas dépasser");
    expect(screen.getByTestId("valider-recuperation")).toBeDisabled();
    fireEvent.click(screen.getByText("Tout le restant dû"));
    expect(screen.getByTestId("ensuite")).toHaveTextContent("accès à la formation est rouvert");
  });
});
