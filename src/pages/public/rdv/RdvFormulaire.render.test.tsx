/**
 * Formulaire post-conférence v2 (cahier de Sidali, 28/11/2026).
 *  • Q1 / Q5 « Non » : message + « Revenir à la question », jamais de fin ;
 *  • Q3 « Non », Q4 « Non », refus de budget : fin, sans agenda ;
 *  • Q6 : le serveur décide, aucun montant ni seuil à l'écran ;
 *  • Q7 : bouton inactif tant que la case n'est pas cochée, puis l'agenda.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, screen, cleanup, fireEvent, waitFor } from "@testing-library/react";
import { MemoryRouter, Route, Routes, useLocation } from "react-router-dom";

const invoke = vi.fn();
vi.mock("@/integrations/supabase/client", () => ({
  supabase: { functions: { invoke: (...a: unknown[]) => invoke(...a) } },
}));

import RdvFormulaire from "./RdvFormulaire";
import { RDV_LEAD_ID_KEY } from "./rdvShared";

vi.setConfig({ testTimeout: 20_000 });

function Ici() {
  const l = useLocation();
  return <div data-testid="ici">{l.pathname}</div>;
}

function monter(base = "/rdv") {
  return render(
    <MemoryRouter initialEntries={[`${base}/questions`]}>
      <Routes>
        <Route path={`${base}/questions`} element={<RdvFormulaire />} />
        <Route path="*" element={<Ici />} />
      </Routes>
    </MemoryRouter>,
  );
}

const clic = (t: string | RegExp) => fireEvent.click(screen.getByRole("button", { name: t }));
const envoye = () => invoke.mock.calls.map((c) => (c[1] as { body: { question: number; valeur: unknown } }).body);

beforeEach(() => {
  sessionStorage.clear();
  sessionStorage.setItem(RDV_LEAD_ID_KEY, "11111111-2222-3333-4444-555555555555");
  invoke.mockReset();
  invoke.mockImplementation(async (_f: string, { body }: { body: { question: number; valeur: any } }) => ({
    data: { ok: true, suite: body.question === 6 ? (body.valeur.depart < 250 && body.valeur.mensuel < 250 ? "refus" : "continuer") : undefined },
    error: null,
  }));
});
afterEach(cleanup);

async function jusquA(n: number) {
  monter();
  if (n > 1) { clic("Oui"); await screen.findByText("Qu'est-ce qui vous motive ?"); }
  if (n > 2) { clic(/Faire ma hijra/); clic("Continuer"); await screen.findByText(/rejoindre l'écosystème/); }
  if (n > 3) { clic(/Bismillah/); await screen.findByText(/faire les causes \?/); }
  if (n > 4) { clic("Oui, je veux faire les causes"); await screen.findByText(/l'investissement nécessaire/); }
  if (n > 5) { clic("Oui"); await screen.findByText("Votre budget"); }
}

describe("RdvFormulaire (v2)", () => {
  it("Q1 « Non » : message du chat puis retour à la question", async () => {
    monter();
    clic("Non, pas en entier");
    expect(await screen.findByText(/posez vos questions à Sidali dans le chat de la conférence/)).toBeTruthy();
    clic("Revenir à la question");
    expect(await screen.findByText(/regardé la conférence en entier/)).toBeTruthy();
  });

  it("rediffusion : pas de chat dans le message de la Q1", async () => {
    monter("/rdv-rediffusion");
    clic("Non, pas en entier");
    expect(await screen.findByText(/regardez la rediffusion de la conférence jusqu'au bout/)).toBeTruthy();
    expect(screen.queryByText(/chat/)).toBeNull();
  });

  it("Q2 : « Autre » exige une précision, plusieurs choix envoyés", async () => {
    await jusquA(2);
    clic(/Quitter le salariat/);
    clic(/Autre/);
    expect((screen.getByRole("button", { name: "Continuer" }) as HTMLButtonElement).disabled).toBe(true);
    fireEvent.change(screen.getByPlaceholderText("Précisez…"), { target: { value: "Ma famille" } });
    clic("Continuer");
    await screen.findByText(/rejoindre l'écosystème/);
    expect(envoye().at(-1)).toMatchObject({ question: 2, valeur: { choix: ["quitter_salariat", "autre"], autre: "Ma famille" } });
  });

  it("Q3 « Non » : fin sans agenda", async () => {
    await jusquA(3);
    clic("Non, ça ne m'intéresse pas");
    expect(await screen.findByText("Merci pour votre réponse")).toBeTruthy();
    expect(screen.queryByRole("button", { name: /Question précédente/ })).toBeNull();
  });

  it("Q6 : refus de budget, aucun montant affiché", async () => {
    await jusquA(6);
    expect(document.body.textContent).not.toMatch(/250|\d\s?€/);
    fireEvent.change(screen.getByLabelText(/pour démarrer/), { target: { value: "100" } });
    fireEvent.change(screen.getByLabelText(/chaque mois/), { target: { value: "50" } });
    clic("Continuer");
    expect(await screen.findByText(/Pour l'instant, on ne pourra pas vous accompagner/)).toBeTruthy();
  });

  it("parcours complet : Q7 cochée → agenda", async () => {
    await jusquA(6);
    fireEvent.change(screen.getByLabelText(/pour démarrer/), { target: { value: "0" } });
    fireEvent.change(screen.getByLabelText(/chaque mois/), { target: { value: "300" } });
    clic("Continuer");
    await screen.findByText(/décrocher à l'heure que j'aurai choisie/);
    const bouton = screen.getByRole("button", { name: "Choisir mon créneau" }) as HTMLButtonElement;
    expect(bouton.disabled).toBe(true);
    fireEvent.click(screen.getByText(/décrocher à l'heure/));
    expect(bouton.disabled).toBe(false);
    fireEvent.click(bouton);
    await waitFor(() => expect(screen.getByTestId("ici").textContent).toBe("/rdv/calendly"));
    expect(envoye().map((b) => b.question)).toEqual([1, 2, 3, 4, 5, 6, 7]);
  });
});
