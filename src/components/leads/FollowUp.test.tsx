import { describe, expect, it } from "vitest";
import { render, screen } from "@testing-library/react";
import { aujourdhuiParis, echeanceFollowUp, getLeadStatusListForLevel, LEAD_STATUS_LABELS } from "@/lib/leadConfig";
import { BadgeFollowUp, dateCourte } from "./FollowUp";
import { trierFollowUps, type LigneFollowUp } from "@/components/calls/MesFollowUps";

describe("follow-up (22/11/2026)", () => {
  it("échéance : en retard, aujourd'hui, à venir", () => {
    expect(echeanceFollowUp("2026-11-20", "2026-11-22")).toBe("retard");
    expect(echeanceFollowUp("2026-11-22", "2026-11-22")).toBe("aujourdhui");
    expect(echeanceFollowUp("2026-11-29", "2026-11-22")).toBe("a_venir");
    expect(echeanceFollowUp(null, "2026-11-22")).toBeNull();
  });

  it("date du jour à Paris, même à 23 h 30 UTC", () => {
    expect(aujourdhuiParis(new Date("2026-11-22T23:30:00Z"))).toBe("2026-11-23");
  });

  it("statut proposé aux setters, avec son libellé", () => {
    expect(LEAD_STATUS_LABELS.follow_up).toBe("Follow-up");
    for (const [role, niveau] of [["collaborateur", "intermediaire"], ["collaborateur", "confirme"], ["ceo", null]] as const) {
      expect(getLeadStatusListForLevel(role, niveau).map((s) => s.value)).toContain("follow_up");
    }
  });

  it("badge : date courte et échéance", () => {
    const auj = aujourdhuiParis();
    render(<BadgeFollowUp le={auj} motif="Paiement en fin de mois" />);
    expect(screen.getByTestId("badge-follow-up").textContent).toContain(dateCourte(auj));
    expect(screen.getByTestId("badge-follow-up").textContent).toContain("aujourd'hui");
  });

  it("badge : heure affichée quand elle est connue", () => {
    const auj = aujourdhuiParis();
    render(<BadgeFollowUp le={auj} heure="14:30" />);
    expect(screen.getByTestId("badge-follow-up").textContent).toContain("à 14h30");
  });

  it("Mes follow-up : en retard, aujourd'hui, à dater, puis à venir (par heure)", () => {
    const l = (id: string, echeance: LigneFollowUp["echeance"], prevu: string | null): LigneFollowUp => ({
      fu: { id, prevu_le: prevu } as LigneFollowUp["fu"], nom: id, telephone: null, responsable: null, echeance,
    });
    const tri = trierFollowUps([
      l("v2", "a_venir", "2026-12-12T10:00:00Z"), l("v1", "a_venir", "2026-12-10T10:00:00Z"),
      l("d", "a_dater", null), l("a", "aujourdhui", "2026-12-08T15:00:00Z"), l("r", "retard", "2026-12-01T10:00:00Z"),
    ]).map((x) => x.fu.id);
    expect(tri).toEqual(["r", "a", "d", "v1", "v2"]);
  });
});
