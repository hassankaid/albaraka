/* eslint-disable @typescript-eslint/no-explicit-any -- maquettes Supabase */
// « Injoignable » (16/12/2026) : la case ferme le suivi sans demander de date.
import { describe, expect, it, vi, beforeEach } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";

const faits: any[] = [
  { issue: "pas_de_reponse", fait_le: "2026-12-15T20:00:00Z" },
  { issue: "pas_de_reponse", fait_le: "2026-12-14T20:00:00Z" },
];
const rpc = vi.fn(async (_n: string, _a: unknown) => ({ data: null, error: null }));
vi.mock("@/integrations/supabase/client", () => {
  const c: any = { select: () => c, eq: () => c, then: (ok: any) => ok({ data: faits, error: null }) };
  return { supabase: { from: () => c, rpc: (n: string, a: unknown) => rpc(n, a) } };
});
const toast = vi.fn();
vi.mock("@/hooks/use-toast", () => ({ useToast: () => ({ toast }) }));

import CompteRenduFollowUp from "./CompteRenduFollowUp";
import type { FollowUp } from "@/lib/followUps";

const fu = {
  id: "f2", contact_id: "c1", lead_id: "l1", call_id: null, origine: "postconf", responsable_id: "h",
  prevu_le: "2026-12-16T20:15:00Z", heure_precisee: true, motif: "Autre", note: null, statut: "a_faire",
  issue: null, compte_rendu: null, fait_le: null, fait_par: null, precedent_id: "f1", rang: 3,
  nom: "PROSPECT TEST", telephone: null, cree_le: "2026-12-15T20:00:00Z", cree_par: "h", personne: "c1",
} as FollowUp;

beforeEach(() => { rpc.mockClear(); toast.mockClear(); });

describe("compte rendu : Injoignable", () => {
  it("se choisit sans date et clôt le suivi", async () => {
    const onFait = vi.fn();
    render(<CompteRenduFollowUp fu={fu} open onOpenChange={() => {}} onFait={onFait} nom="PROSPECT TEST" />);

    // Après 2 « Pas de réponse », l'avertissement oriente vers « Injoignable »
    expect(await screen.findByTestId("alerte-sans-reponse")).toHaveTextContent("choisis « Injoignable » pour arrêter le suivi");

    fireEvent.click(screen.getByRole("button", { name: /^Injoignable/ }));
    expect(screen.queryByTestId("prochain-follow-up")).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "Enregistrer le compte rendu" }));
    await waitFor(() => expect(rpc).toHaveBeenCalledTimes(1));
    expect(rpc.mock.calls[0][0]).toBe("compte_rendu_follow_up");
    expect(rpc.mock.calls[0][1]).toMatchObject({ p_id: "f2", p_issue: "injoignable", p_le: null, p_heure: null });
    await waitFor(() => expect(onFait).toHaveBeenCalled());
    expect(toast.mock.calls[0][0].title).toBe("Compte rendu enregistré : Injoignable");
  });
});
