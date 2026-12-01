import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";

const commissions = [
  { id: "c1", role: "closer", percentage: 15, amount: 75, status: "cancelled", beneficiary_external: null, profiles: { full_name: "SABRINA DA CUNHA" } },
  { id: "c2", role: "agence_marketing", percentage: 20, amount: 100, status: "cancelled", beneficiary_external: null, profiles: { full_name: "SKALESY" } },
];
vi.mock("@/integrations/supabase/client", () => {
  const chaine = { select: () => chaine, eq: () => chaine, order: async () => ({ data: commissions, error: null }) };
  return { supabase: { from: () => chaine, rpc: vi.fn(), functions: { invoke: vi.fn() } } };
});

import EcheanceRecupereeDialog from "./EcheanceRecupereeDialog";

const echeance = { id: "p4", payment_number: 4, total_payments: 4, amount: 500, due_date: "2026-08-03" };
const rendre = () =>
  render(
    <QueryClientProvider client={new QueryClient()}>
      <EcheanceRecupereeDialog echeance={echeance} contactName="MERYEM HANAFI" onClose={() => {}} />
    </QueryClientProvider>,
  );

describe("Échéance récupérée par le recouvrement", () => {
  it("calcule les commissions sur ce que la société garde (reçu − remboursé)", async () => {
    rendre();
    await waitFor(() => expect(screen.getByText("SABRINA DA CUNHA")).toBeInTheDocument());
    fireEvent.change(screen.getByTestId("montant-recu"), { target: { value: "422,65" } });
    fireEvent.change(screen.getByTestId("montant-rembourse"), { target: { value: "9" } });
    const base = screen.getByTestId("base");
    expect(base).toHaveTextContent("77,35");
    expect(base).toHaveTextContent("413,65");
    const liste = screen.getByTestId("commissions");
    expect(liste).toHaveTextContent("62,05");
    expect(liste).toHaveTextContent("82,73");
    expect(liste).toHaveTextContent("144,78");
  });

  it("refuse un montant reçu supérieur à l'échéance et exige une date", async () => {
    rendre();
    fireEvent.change(screen.getByTestId("montant-recu"), { target: { value: "600" } });
    expect(screen.getByText(/ne peut pas dépasser/)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Enregistrer l'encaissement/ })).toBeDisabled();
  });
});
