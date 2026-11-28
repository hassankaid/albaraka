// Vue Planning (28/11/2026) : rendu contre un faux serveur agenda-equipe (aucun appel réel).
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";

const invoke = vi.fn();
vi.mock("@/integrations/supabase/client", () => ({
  supabase: {
    functions: { invoke: (...a: unknown[]) => invoke(...a) },
    from: () => ({ select: () => ({ eq: () => Promise.resolve({ data: [] }) }) }),
  },
}));
vi.mock("@/hooks/useAuth", () => ({ useAuth: () => ({ user: { id: "h1" }, profile: { role: "ceo" } }) }));
vi.mock("@/hooks/use-toast", () => ({ useToast: () => ({ toast: vi.fn() }) }));

import Planning from "./Planning";

const VUE = {
  hotes: [
    { hote_id: "h1", nom_affiche: "Hedi", agenda_lisible: true },
    { hote_id: "h2", nom_affiche: "Sabrina", agenda_lisible: false },
  ],
  rdvs: [{
    id: "r1", hote_id: "h1", debut: "2026-11-30T09:00:00Z", fin: "2026-11-30T09:45:00Z", prenom: "Yanis", nom: "Test", email: "y@example.com",
    telephone: "+33600000000", call_id: null, visio_url: null, origine: "public", agenda: { cle: "vsl", nom: "VSL" },
  }],
  calls: [{ id: "c1", assigned_to: "h2", scheduled_at: "2026-11-30T13:00:00Z", duration_minutes: 20, raw_full_name: "Ines Calendly", raw_phone: null, event_type: "x" }],
  dispos: [{ hote_id: "h1", debut: "2026-11-30T08:00:00Z", fin: "2026-11-30T16:00:00Z" }],
  occupe: [{ hote_id: "h1", debut: "2026-11-30T11:00:00Z", fin: "2026-11-30T12:00:00Z" }],
};

afterEach(() => { cleanup(); invoke.mockReset(); vi.useRealTimers(); });

describe("Planning", () => {
  it("vue Jour du CEO : une colonne par personne, rendez-vous, call Calendly, occupation et agenda illisible", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-11-30T07:00:00Z"));
    invoke.mockResolvedValue({ data: VUE, error: null });
    render(<MemoryRouter><Planning /></MemoryRouter>);
    await waitFor(() => expect(screen.getByText("Hedi")).toBeTruthy());
    expect(screen.getByText("Sabrina")).toBeTruthy();
    expect(screen.getByText(/Yanis/)).toBeTruthy();
    expect(screen.getByText(/Ines Calendly/)).toBeTruthy();
    expect(screen.getByText("Occupé")).toBeTruthy();
    expect(screen.getByText("agenda perso illisible")).toBeTruthy();
    const corps = invoke.mock.calls[0][1].body;
    expect(corps.action).toBe("vue");
    // Lundi 30/11 à Paris = du 29/11 23:00 UTC au 30/11 23:00 UTC.
    expect(corps.du).toBe("2026-11-29T23:00:00.000Z");
    expect(corps.au).toBe("2026-11-30T23:00:00.000Z");
    // Clic sur le rendez-vous : la fiche s'ouvre avec le téléphone.
    fireEvent.click(screen.getByText(/Yanis/));
    await waitFor(() => expect(screen.getByText("+33600000000")).toBeTruthy());
  });

  it("vue Semaine : 7 jours du lundi au dimanche pour une personne", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-12-02T10:00:00Z")); // mercredi
    invoke.mockResolvedValue({ data: VUE, error: null });
    render(<MemoryRouter><Planning /></MemoryRouter>);
    await waitFor(() => expect(screen.getByText("Hedi")).toBeTruthy());
    fireEvent.click(screen.getByText("Semaine"));
    await waitFor(() => expect(invoke.mock.calls.some((c) => c[1].body.au === "2026-12-06T23:00:00.000Z")).toBe(true));
    const derniere = invoke.mock.calls[invoke.mock.calls.length - 1][1].body;
    expect(derniere.du).toBe("2026-11-29T23:00:00.000Z");
    expect(screen.getByText(/lun\. 30/i)).toBeTruthy();
    expect(screen.getByText(/dim\. 6/i)).toBeTruthy();
  });
});
