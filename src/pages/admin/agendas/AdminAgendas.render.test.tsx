// Administration des agendas (28/11/2026) : création d'un agenda et lien à partager.
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { cleDepuisNom } from "@/components/agenda/agendaApi";

const inserts: { table: string; valeurs: Record<string, unknown> }[] = [];
const EVS = [{ id: "e1", cle: "temoignages", nom: "Témoignages", event_type: "temoignages", description: null, duree_min: 45, pas_min: 15, preavis_min: 180, horizon_min: 2880, pause_avant_min: 0, pause_apres_min: 0, repartition: "disponibilite", lieu_type: "telephone", lieu_detail: null, question_telephone: "Numéro de téléphone", redirection_url: null, acces: "public", actif: false }];

function requete(table: string) {
  const donnees = table === "agenda_evenements" ? EVS : [];
  const q: Record<string, unknown> = {};
  const fin = Promise.resolve({ data: donnees, error: null });
  for (const m of ["select", "order", "in", "eq"]) q[m] = () => q;
  q.then = (ok: (v: unknown) => unknown, ko: (e: unknown) => unknown) => fin.then(ok, ko);
  q.insert = (valeurs: Record<string, unknown>) => {
    inserts.push({ table, valeurs });
    return { select: () => ({ single: () => Promise.resolve({ data: { id: "nouveau" }, error: null }) }) };
  };
  return q;
}
vi.mock("@/integrations/supabase/client", () => ({ SUPABASE_URL: "https://x.supabase.co", SUPABASE_PUBLISHABLE_KEY: "k", supabase: { from: (t: string) => requete(t), functions: { invoke: vi.fn() } } }));
vi.mock("@/hooks/use-toast", () => ({ useToast: () => ({ toast: vi.fn() }) }));

import AdminAgendas from "./AdminAgendas";

afterEach(cleanup);

describe("clé d'agenda", () => {
  it("nom → clé sans accents ni espaces", () => {
    expect(cleDepuisNom("Appel découverte Liberty")).toBe("appel-decouverte-liberty");
    expect(cleDepuisNom("  RDV : Pôle vente (2) ")).toBe("rdv-pole-vente-2");
  });
});

describe("AdminAgendas", () => {
  it("lien permanent affiché ; nouvel agenda créé fermé avec une clé unique", async () => {
    render(<AdminAgendas />);
    expect(await screen.findByText("https://plateforme.albarakaecosysteme.com/prendre-rdv/temoignages")).toBeTruthy();
    expect(screen.getByText("Fermé (Calendly)")).toBeTruthy(); // Témoignages vient de Calendly
    fireEvent.change(screen.getByPlaceholderText("Ex. Appel découverte"), { target: { value: "Témoignages" } });
    fireEvent.click(screen.getByRole("button", { name: /Créer l'agenda/ }));
    await waitFor(() => expect(inserts.some((i) => i.table === "agenda_evenements")).toBe(true));
    const v = inserts.find((i) => i.table === "agenda_evenements")!.valeurs;
    expect(v).toMatchObject({ cle: "temoignages-2", nom: "Témoignages", event_type: "Témoignages", duree_min: 30, actif: false, preavis_min: 180, horizon_min: 10080 });
  });
});
