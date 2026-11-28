// Moteur de rendez-vous interne (28/11/2026) : bascule Calendly → agenda interne
// et parcours de réservation, contre un faux serveur (aucun appel réel).
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { renderHook } from "@testing-library/react";
import { cleDepuisCalendly, lienReservation, useAgendaActif } from "./agendaApi";
import ReservationAgenda from "./ReservationAgenda";

const EV = { cle: "vsl", nom: "VSL", description: null, duree_min: 45, lieu_type: "telephone", lieu_detail: null, question_telephone: "Numéro de téléphone", acces: "public" };
// Deux créneaux le lundi 30/11 (10:00 et 10:15, heure de Paris) et un le mardi.
const CRENEAUX = ["2026-11-30T09:00:00.000Z", "2026-11-30T09:15:00.000Z", "2026-12-01T13:00:00.000Z"];

let appels: Record<string, unknown>[] = [];
let reponses: (corps: Record<string, unknown>) => { status: number; body: unknown };

beforeEach(() => {
  appels = [];
  reponses = (c) => {
    if (c.action === "evenement") return { status: 200, body: { evenement: EV } };
    if (c.action === "creneaux") return { status: 200, body: { creneaux: CRENEAUX } };
    if (c.action === "reserver") return { status: 200, body: { ok: true, rdv: { debut: c.debut, fin: c.debut, hote: "Sabrina Da Cunha", jeton_gestion: "a".repeat(48) }, redirection: null } };
    return { status: 400, body: { error: "action" } };
  };
  vi.stubGlobal("fetch", vi.fn(async (_url: string, init: RequestInit) => {
    const corps = JSON.parse(String(init.body));
    appels.push(corps);
    const r = reponses(corps);
    return new Response(JSON.stringify(r.body), { status: r.status, headers: { "Content-Type": "application/json" } });
  }));
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe("correspondance Calendly → agenda interne", () => {
  it("reconnaît chaque lien Calendly relevé le 27/11", () => {
    expect(cleDepuisCalendly("https://calendly.com/d/ctp9-hkm-4kh/inscription-conference")).toBe("inscription-conference");
    expect(cleDepuisCalendly("https://calendly.com/d/dtth-66k-rn8/vsl?x=1")).toBe("vsl");
    expect(cleDepuisCalendly("https://calendly.com/d/cvyb-4ts-83b/rediffusion-conference")).toBe("rediffusion-conference");
    expect(cleDepuisCalendly("https://calendly.com/d/dtgg-cbx-qtz/rediffusion-conference")).toBe("rediffusion-conference");
    expect(cleDepuisCalendly("https://calendly.com/d/inconnu-xyz/autre")).toBeNull();
    expect(cleDepuisCalendly(null)).toBeNull();
    expect(lienReservation("coaching-individuel", "ALB-PL-ABCD1234")).toBe("https://plateforme.albarakaecosysteme.com/reserver/coaching-individuel?jeton=ALB-PL-ABCD1234");
  });
});

describe("useAgendaActif : une seule décision", () => {
  it("agenda ouvert → true ; fermé (404) → false", async () => {
    const { result } = renderHook(() => useAgendaActif("vsl"));
    await waitFor(() => expect(result.current).toBe(true));
    reponses = () => ({ status: 404, body: { error: "agenda_introuvable" } });
    const { result: r2 } = renderHook(() => useAgendaActif("liberty"));
    await waitFor(() => expect(r2.current).toBe(false));
  });

  it("le coaching (jeton requis) compte comme ouvert", async () => {
    reponses = () => ({ status: 409, body: { error: "jeton_requis" } });
    const { result } = renderHook(() => useAgendaActif("coaching-individuel"));
    await waitFor(() => expect(result.current).toBe(true));
  });

  it("moteur qui ne répond pas : Calendly au bout de 4 s, et on ne bascule plus ensuite", async () => {
    vi.useFakeTimers();
    let liberer: () => void = () => {};
    vi.stubGlobal("fetch", vi.fn(() => new Promise<Response>((ok) => { liberer = () => ok(new Response(JSON.stringify({ evenement: EV }), { status: 200 })); })));
    const { result } = renderHook(() => useAgendaActif("vsl"));
    expect(result.current).toBeNull();
    await act(async () => { vi.advanceTimersByTime(4100); });
    expect(result.current).toBe(false);
    await act(async () => { liberer(); await Promise.resolve(); });
    expect(result.current).toBe(false);
  });
});

describe("parcours de réservation", () => {
  it("jour, heure, coordonnées → réservation avec le suivi de la page", async () => {
    window.history.replaceState({}, "", "/vsl/merci?utm_source=snap&utm_content=123&src=snap_ads");
    render(<ReservationAgenda cle="vsl" prefill={{ prenom: "Yanis", email: "yanis@exemple.fr", telephone: "+41791234567" }} />);
    await screen.findByText("VSL");
    const heure = await screen.findByRole("button", { name: /10:15/ });
    fireEvent.click(heure);
    fireEvent.click(screen.getByRole("button", { name: /Suivant/ }));
    fireEvent.click(screen.getByRole("button", { name: "Confirmer le rendez-vous" }));
    await waitFor(() => expect(appels.some((a) => a.action === "reserver")).toBe(true));
    const r = appels.find((a) => a.action === "reserver")!;
    expect(r).toMatchObject({ cle: "vsl", debut: "2026-11-30T09:15:00.000Z", prenom: "Yanis", email: "yanis@exemple.fr", telephone: "+41791234567" });
    expect(r.suivi).toMatchObject({ utm_source: "snap", utm_content: "123", src: "snap_ads", page: "/vsl/merci" });
  });

  it("refuse un e-mail invalide sans rien envoyer", async () => {
    render(<ReservationAgenda cle="vsl" prefill={{ prenom: "Yanis", email: "pas-un-email", telephone: "+33612345678" }} />);
    fireEvent.click(await screen.findByRole("button", { name: /10:00/ }));
    fireEvent.click(screen.getByRole("button", { name: /Suivant/ }));
    fireEvent.click(screen.getByRole("button", { name: "Confirmer le rendez-vous" }));
    expect(await screen.findByText(/e-mail ne semble pas valide/)).toBeTruthy();
    expect(appels.some((a) => a.action === "reserver")).toBe(false);
  });

  it("créneau pris entre-temps : message et nouvelle liste", async () => {
    reponses = (c) => (c.action === "reserver"
      ? { status: 409, body: { error: "creneau_pris" } }
      : c.action === "evenement" ? { status: 200, body: { evenement: EV } } : { status: 200, body: { creneaux: CRENEAUX } });
    render(<ReservationAgenda cle="vsl" prefill={{ prenom: "Yanis", email: "yanis@exemple.fr", telephone: "+33612345678" }} />);
    fireEvent.click(await screen.findByRole("button", { name: /10:00/ }));
    fireEvent.click(screen.getByRole("button", { name: /Suivant/ }));
    fireEvent.click(screen.getByRole("button", { name: "Confirmer le rendez-vous" }));
    expect(await screen.findByText(/vient d'être pris/)).toBeTruthy();
    await waitFor(() => expect(appels.filter((a) => a.action === "creneaux").length).toBe(2));
  });
});
