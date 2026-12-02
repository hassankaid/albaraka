import { describe, expect, it, vi } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";

vi.mock("@/hooks/useAuth", () => ({ useAuth: () => ({ profile: { email: "ceo@exemple.fr" } }) }));
vi.mock("@/hooks/useClientInvoice", () => ({
  useClientInvoiceForPayment: () => ({ data: null, isLoading: false }),
  useGeneratePdfOnly: () => ({ mutateAsync: vi.fn(), isPending: false }),
  useSendClientInvoice: () => ({ mutateAsync: vi.fn(), isPending: false }),
  getInvoiceSignedUrl: vi.fn(),
}));
let montantRec: number | null = 500;
vi.mock("@/integrations/supabase/client", () => {
  const chaine: any = {
    select: () => chaine,
    eq: () => chaine,
    maybeSingle: async () => ({ data: montantRec == null ? null : { montant: montantRec }, error: null }),
  };
  return { supabase: { from: () => chaine } };
});

import ClientInvoiceModal from "./ClientInvoiceModal";

const rendre = () =>
  render(
    <QueryClientProvider client={new QueryClient()}>
      <ClientInvoiceModal open onClose={() => {}} paymentId="p4" clientName="CLIENTE TEST" clientEmail={null}
        amount={413.65} paidAt="2026-11-26" />
    </QueryClientProvider>,
  );

describe("Fenêtre facture client", () => {
  it("échéance récupérée par le recouvrement : affiche le montant de la REC, pas la base des commissions", async () => {
    montantRec = 500;
    rendre();
    await waitFor(() => expect(screen.getByTestId("note-recouvrement")).toBeInTheDocument());
    expect(screen.getByText(/CLIENTE TEST — 500 €/)).toBeInTheDocument();
    expect(screen.getByTestId("note-recouvrement")).toHaveTextContent("413,65");
  });

  it("échéance normale : affiche son montant, sans note", async () => {
    montantRec = null;
    rendre();
    await waitFor(() => expect(screen.getByText(/CLIENTE TEST — 413,65 €/)).toBeInTheDocument());
    expect(screen.queryByTestId("note-recouvrement")).toBeNull();
  });
});
