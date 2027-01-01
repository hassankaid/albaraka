import type { ComponentProps } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, within } from "@testing-library/react";

vi.mock("@/integrations/supabase/client", () => ({ supabase: { rpc: vi.fn(), from: vi.fn() } }));
vi.mock("@/hooks/use-toast", () => ({ toast: vi.fn() }));

import ChargesCard from "./ChargesCard";

const periode = (id: string, start_date: string, end_date: string | null) => ({ id, profile_id: "c1", amount: 350, start_date, end_date });
const ouvrir = (periodes: ReturnType<typeof periode>[]) => {
  render(
    <ChargesCard
      {...({
        fixedCharges: [], activeSalaries: [], totalFixedChargesMensuel: 0, totalSalariesMensuel: 0, totalAdsCumul: 0,
        commissionsPaid: 0, commissionsDue: 0, salaryPeriods: periodes, ads: [], dateRange: null,
        profiles: [{ id: "c1", full_name: "COLLAB TEST", role: "collaborateur", is_active: true }],
        onRefreshCharges: () => {}, onRefreshSalaries: () => {},
      } as unknown as ComponentProps<typeof ChargesCard>)}
    />,
  );
  fireEvent.click(screen.getByRole("button", { name: /Gérer/ }));
  return screen.getAllByTestId("ligne-salaire");
};

describe("Dates des salaires fixes", () => {
  beforeEach(() => { vi.useFakeTimers({ toFake: ["Date"] }); vi.setSystemTime(new Date(2027, 0, 1, 10)); });
  afterEach(() => vi.useRealTimers());

  it("un fixe déjà commencé affiche sa date sans menu, et garde « Changer le montant »", () => {
    const [ligne] = ouvrir([periode("p1", "2026-12-01", null)]);
    expect(within(ligne).queryAllByRole("combobox")).toHaveLength(0);
    expect(ligne).toHaveTextContent("DepuisDécembre 2026");
    expect(within(ligne).getByTestId("changer-montant")).toBeInTheDocument();
  });

  it("un fixe terminé n'a plus aucun menu de dates", () => {
    const [ligne] = ouvrir([periode("p1", "2026-10-01", "2026-10-31")]);
    expect(within(ligne).queryAllByRole("combobox")).toHaveLength(0);
    expect(ligne).toHaveTextContent("Octobre 2026→Octobre 2026");
  });

  it("un fixe clôturé ce mois-ci garde sa date de fin modifiable", () => {
    const [ligne] = ouvrir([periode("p1", "2026-12-01", "2027-01-31")]);
    expect(within(ligne).queryAllByRole("combobox")).toHaveLength(2);
    expect(within(ligne).getByTestId("debut-fige")).toHaveTextContent("Décembre 2026");
  });

  it("un fixe à venir garde ses menus de début", () => {
    const [ligne] = ouvrir([periode("p1", "2027-03-01", null)]);
    expect(within(ligne).queryAllByRole("combobox")).toHaveLength(2);
  });
});
