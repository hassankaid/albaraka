/* eslint-disable @typescript-eslint/no-explicit-any -- maquettes Supabase */
import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";

vi.mock("@/hooks/useAuth", () => ({ useAuth: () => ({ profile: { email: "ceo@exemple.fr" } }) }));
let facture: any = null;
const refaire = vi.fn(async () => ({ invoice: { invoice_number: "FAC-2027-01-0009" } }));
vi.mock("@/hooks/useClientInvoice", () => ({
  useClientInvoiceForPayment: () => ({ data: facture, isLoading: false }),
  useFacturerSociete: () => ({ mutateAsync: refaire, isPending: false }),
  useGeneratePdfOnly: () => ({ mutateAsync: vi.fn(), isPending: false }),
  useSendClientInvoice: () => ({ mutateAsync: vi.fn(), isPending: false }),
  getInvoiceSignedUrl: vi.fn(),
}));
let montantRec: number | null = 500;
vi.mock("@/integrations/supabase/client", () => {
  const chaine = (table: string): any => {
    const c: any = {
      select: () => c,
      eq: () => c,
      order: () => c,
      limit: () => c,
      // Pas de récupération du cabinet dans ces cas : seule la REC répond.
      maybeSingle: async () => ({
        data: table === "factures_recouvrement" && montantRec != null ? { montant: montantRec } : null,
        error: null,
      }),
    };
    return c;
  };
  return { supabase: { from: (t: string) => chaine(t) } };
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

  it("facturer une société : envoie les informations saisies, pas avant d'avoir un nom", async () => {
    montantRec = null;
    facture = { invoice_number: "FAC-2026-12-0001", html_path: "x.pdf", client_name: "CLIENTE TEST", client_email: "compte@exemple.fr", client_siret: null, client_tva: null, created_at: "2026-12-31T10:00:00Z", amount: 413.65 };
    rendre();
    fireEvent.click(await screen.findByText("Facturer une société"));
    expect(screen.getByText("compte@exemple.fr")).toBeInTheDocument();
    expect(screen.getByText("Refaire la facture").closest("button")).toBeDisabled();
    fireEvent.change(screen.getByLabelText("Nom de la société"), { target: { value: "MA SOCIETE" } });
    fireEvent.change(screen.getByLabelText("SIRET (14 chiffres)"), { target: { value: "12345678900012" } });
    expect(screen.getByText(/remplacera FAC-2026-12-0001/)).toBeInTheDocument();
    fireEvent.click(screen.getByText("Refaire la facture"));
    await waitFor(() => expect(refaire).toHaveBeenCalledWith({ payment_id: "p4", societe: "MA SOCIETE", siret: "12345678900012", tva: "" }));
    facture = null;
  });
});
