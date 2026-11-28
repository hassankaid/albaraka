// Champ téléphone des pages publiques (28/11/2026).
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { useState } from "react";
import TelephoneInternational from "./TelephoneInternational";

afterEach(cleanup);

function Banc({ espion, initial }: { espion: (v?: string) => void; initial?: string }) {
  const [v, setV] = useState<string | undefined>(initial);
  return <TelephoneInternational id="t" value={v} onChange={(x) => { setV(x); espion(x); }} />;
}

describe("TelephoneInternational", () => {
  it("numéro français avec ou sans le 0 : même valeur, format 06 12 34 56 78", () => {
    for (const saisie of ["0612345678", "612345678"]) {
      const espion = vi.fn();
      render(<Banc espion={espion} />);
      const champ = document.getElementById("t") as HTMLInputElement;
      fireEvent.change(champ, { target: { value: saisie } });
      expect(champ.value).toBe("06 12 34 56 78");
      expect(espion).toHaveBeenLastCalledWith("+33612345678");
      cleanup();
    }
  });

  it("numéro reçu avec indicatif : le bon pays est choisi", () => {
    render(<Banc espion={vi.fn()} initial="+41791234567" />);
    expect(screen.getByRole("button", { name: /Pays : Suisse/ })).toBeTruthy();
  });

  it("liste cherchable par nom sans accents et par indicatif", () => {
    render(<Banc espion={vi.fn()} />);
    fireEvent.click(screen.getByRole("button", { name: /Pays :/ }));
    const recherche = screen.getByLabelText("Rechercher un pays");
    fireEvent.change(recherche, { target: { value: "algerie" } });
    const options = screen.getAllByRole("option");
    expect(options).toHaveLength(1);
    expect(options[0].textContent?.normalize("NFC").endsWith("Algérie+213".normalize("NFC"))).toBe(true);
    fireEvent.change(recherche, { target: { value: "+212" } });
    expect(screen.getAllByRole("option").some((o) => o.textContent?.endsWith("Maroc+212"))).toBe(true);
    fireEvent.keyDown(recherche, { key: "Enter" });
    expect(screen.getByRole("button", { name: /Pays : Maroc/ })).toBeTruthy();
  });
});
