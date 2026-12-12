import { assertEquals } from "https://deno.land/std@0.168.0/testing/asserts.ts";
import { type AbonnementStripe, ecartDeDate, prochainPrelevementStripe } from "./ecart.ts";

const t = (iso: string) => Date.parse(iso) / 1000;
const abo = (x: Partial<AbonnementStripe>): AbonnementStripe => ({
  id: "sub_x", status: "active", trial_end: null, cancel_at: null, pause_collection: null,
  current_period_end: null, montant: 250, relance: null, ...x,
});

Deno.test("abonnement actif : prochain prélèvement = fin de période", () => {
  assertEquals(prochainPrelevementStripe(abo({ current_period_end: t("2026-12-25T15:39:03Z") })),
    { date: "2026-12-25", montant: 250, relance: false });
});

Deno.test("abonnement en essai : prochain prélèvement = fin de l'essai", () => {
  assertEquals(prochainPrelevementStripe(abo({ status: "trialing", trial_end: t("2027-01-15T09:00:00Z") }))?.date, "2027-01-15");
});

Deno.test("abonnement en retard : la relance de la facture ouverte passe en premier", () => {
  const p = prochainPrelevementStripe(abo({
    status: "past_due", current_period_end: t("2027-01-11T15:56:02Z"),
    relance: { date: t("2026-12-13T13:56:55Z"), montant: 250 },
  }));
  assertEquals(p, { date: "2026-12-13", montant: 250, relance: true });
});

Deno.test("abonnement qui s'arrête avant la fin de période, ou en pause : plus rien", () => {
  assertEquals(prochainPrelevementStripe(abo({ current_period_end: t("2027-03-10T09:00:00Z"), cancel_at: t("2027-03-10T09:00:00Z") })), null);
  assertEquals(prochainPrelevementStripe(abo({ current_period_end: t("2027-01-10T09:00:00Z"), pause_collection: { behavior: "void" } })), null);
});

Deno.test("date décalée au crayon : Stripe prélève avant la plateforme", () => {
  const stripe = { date: "2026-12-25", montant: 333.33, relance: false };
  assertEquals(ecartDeDate({ due_date: "2027-03-25", status: "pending" }, stripe, "2026-12-12"), "stripe_avant");
});

Deno.test("mensualité en retard décalée au crayon : la relance Stripe est un écart", () => {
  const stripe = { date: "2026-12-14", montant: 500, relance: true };
  assertEquals(ecartDeDate({ due_date: "2027-01-15", status: "late" }, stripe, "2026-12-12"), "stripe_avant");
});

Deno.test("relance normale d'un refus : pas d'alerte", () => {
  const stripe = { date: "2026-12-14", montant: 500, relance: true };
  assertEquals(ecartDeDate({ due_date: "2026-12-10", status: "late" }, stripe, "2026-12-12"), null);
});

Deno.test("dates identiques à 2 jours près (heure de prélèvement, fuseau) : pas d'alerte", () => {
  const stripe = { date: "2027-01-11", montant: 250, relance: false };
  assertEquals(ecartDeDate({ due_date: "2027-01-10", status: "pending" }, stripe, "2026-12-12"), null);
});

Deno.test("Stripe prélève bien plus tard que la plateforme : écart signalé", () => {
  const stripe = { date: "2027-02-10", montant: 500, relance: false };
  assertEquals(ecartDeDate({ due_date: "2027-01-10", status: "pending" }, stripe, "2026-12-12"), "stripe_apres");
});
