import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";

const rpc = vi.fn();
vi.mock("@/integrations/supabase/client", () => ({ supabase: { rpc: (...a: unknown[]) => rpc(...a) } }));
const toast = vi.fn();
vi.mock("@/hooks/use-toast", () => ({ toast: (...a: unknown[]) => toast(...a) }));

import ChangerSalaireDialog from "./ChangerSalaireDialog";

const periode = { id: "p1", full_name: "COLLAB TEST", amount: 1670, start_date: "2026-10-01", end_date: null };

describe("Changer un salaire fixe", () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date(2026, 11, 2, 10));
    rpc.mockReset();
    toast.mockReset();
  });
  afterEach(() => vi.useRealTimers());

  it("garde les mois d'avant : le nouveau montant part du mois choisi (par défaut le mois en cours)", async () => {
    rpc.mockResolvedValue({ data: { mode: "nouvelle", deja_factures: [] }, error: null });
    const onDone = vi.fn();
    render(<ChangerSalaireDialog periode={periode} onClose={() => {}} onDone={onDone} />);

    fireEvent.change(screen.getByTestId("nouveau-montant"), { target: { value: "650" } });
    const explication = screen.getByTestId("explication");
    expect(explication).toHaveTextContent("Jusqu'à novembre 2026");
    expect(explication).toHaveTextContent("(inchangé)");
    expect(explication).toHaveTextContent("À partir de décembre 2026");

    fireEvent.click(screen.getByRole("button", { name: "Enregistrer" }));
    await waitFor(() => expect(onDone).toHaveBeenCalled());
    expect(rpc).toHaveBeenCalledWith("changer_salaire_fixe", { p_period_id: "p1", p_montant: 650, p_a_partir_de: "2026-12-01" });
  });

  it("prévient quand le mois est déjà facturé", async () => {
    rpc.mockResolvedValue({ data: { mode: "nouvelle", deja_factures: ["2026-11-01"] }, error: null });
    render(<ChangerSalaireDialog periode={periode} onClose={() => {}} onDone={() => {}} />);
    fireEvent.change(screen.getByTestId("nouveau-montant"), { target: { value: "1500" } });
    fireEvent.click(screen.getByRole("button", { name: "Enregistrer" }));
    await waitFor(() => expect(toast).toHaveBeenCalled());
    expect(toast.mock.calls[0][0].description).toContain("novembre 2026");
    expect(toast.mock.calls[0][0].description).toContain("ne change pas toute seule");
  });

  it("affiche le refus de la base tel quel", async () => {
    rpc.mockResolvedValue({ data: null, error: { message: "Impossible : octobre 2026 perdrait son fixe" } });
    render(<ChangerSalaireDialog periode={periode} onClose={() => {}} onDone={() => {}} />);
    fireEvent.change(screen.getByTestId("nouveau-montant"), { target: { value: "650" } });
    fireEvent.click(screen.getByRole("button", { name: "Enregistrer" }));
    await waitFor(() => expect(toast).toHaveBeenCalled());
    expect(toast.mock.calls[0][0]).toMatchObject({ title: "Changement refusé", variant: "destructive" });
  });
});
