import { describe, expect, it } from "vitest";
import { render, screen } from "@testing-library/react";
import { EncadreReponses, type FichePostConf } from "./ReponsesPostConf";

describe("Encadré du formulaire post-conférence", () => {
  it("v2 : budget, motivations, Bismillah / J'hésite et étape", () => {
    const f: FichePostConf = {
      version: 2, statut: "booked", parcours: "rediffusion", created_at: "2026-11-29T15:00:00Z", derniere_activite_at: null, etape: "reserve",
      reponses: { q1: "oui", q2: { choix: ["quitter_salariat", "autre"], autre: "Aider ma mère" }, q3: "hesite", q4: "oui", q5: "oui", q6: { depart: 1500, mensuel: 300 }, q7: true },
    };
    render(<EncadreReponses fiche={f} />);
    expect(screen.getByText("Quitter le salariat")).toBeInTheDocument();
    expect(screen.getByText("Autre : Aider ma mère")).toBeInTheDocument();
    expect(screen.getByText("J'hésite encore")).toBeInTheDocument();
    expect(screen.getByText(/1\s?500 €/)).toBeInTheDocument();
    expect(screen.getByText("300 €")).toBeInTheDocument();
    expect(screen.getByText("A réservé un créneau")).toBeInTheDocument();
    expect(screen.getByText(/Rediffusion/)).toBeInTheDocument();
  });

  it("v1 : les 5 oui/non, le résultat, et qu'il n'y avait pas de budget", () => {
    const f: FichePostConf = {
      version: 1, statut: "booked", parcours: null, created_at: "2026-11-29T13:24:00Z", derniere_activite_at: null, etape: null,
      reponses: { q1: "yes", q2: "yes", q3: "yes", q4: "yes", q5: "yes" } as never,
    };
    render(<EncadreReponses fiche={f} />);
    expect(screen.getByTestId("reponses-postconf-v1")).toBeInTheDocument();
    expect(screen.getAllByText("Oui")).toHaveLength(5);
    expect(screen.getByText("A réservé un créneau")).toBeInTheDocument();
    expect(screen.getByText(/ne demandait pas le budget/)).toBeInTheDocument();
  });

  it("v1 : arrêté à une question", () => {
    render(<EncadreReponses fiche={{ version: 1, statut: "disqualified", disqualifie_a: 3, parcours: null, created_at: "2026-11-29T13:00:00Z", derniere_activite_at: null, etape: null, reponses: { q1: "yes", q2: "yes", q3: "no" } as never }} />);
    expect(screen.getByText("Arrêté(e) à la question 3")).toBeInTheDocument();
    expect(screen.getByText("Non")).toBeInTheDocument();
  });
});
