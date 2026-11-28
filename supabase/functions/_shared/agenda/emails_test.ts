// deno test supabase/functions/_shared/agenda/emails_test.ts
import { assert, assertEquals } from "https://deno.land/std@0.168.0/testing/asserts.ts";
import { ics, quand } from "./emails.ts";

const base = {
  uid: "abc@albarakaecosysteme.com", sequence: 2, debut: "2026-11-29T13:20:00.000Z", fin: "2026-11-29T13:40:00.000Z",
  titre: "Inscription conférence · Al Baraka", description: "Avec Sabrina, on t'appelle.\nDéplacer : https://plateforme.albarakaecosysteme.com/rendez-vous/" + "a".repeat(48),
  invite: { nom: "Yanis Benali", email: "yanis@exemple.fr" },
};

Deno.test("invitation .ics : norme (CRLF, lignes ≤ 75 octets, échappements, UID et SEQUENCE)", () => {
  const t = ics({ ...base, methode: "REQUEST" });
  assert(t.includes("\r\n") && !/[^\r]\n/.test(t), "fins de ligne CRLF");
  for (const l of t.split("\r\n")) assert(new TextEncoder().encode(l).length <= 75, `ligne trop longue : ${l}`);
  const deplie = t.replace(/\r\n /g, "");
  assert(deplie.includes("METHOD:REQUEST") && deplie.includes("STATUS:CONFIRMED"));
  assert(deplie.includes("UID:abc@albarakaecosysteme.com") && deplie.includes("SEQUENCE:2"));
  assert(deplie.includes("DTSTART:20261129T132000Z") && deplie.includes("DTEND:20261129T134000Z"));
  assert(deplie.includes("SUMMARY:Inscription conférence · Al Baraka"));
  assert(deplie.includes("DESCRIPTION:Avec Sabrina\\, on t'appelle.\\nDéplacer"));
  assert(deplie.includes("BEGIN:VALARM"));
});

Deno.test("annulation .ics : même UID, METHOD:CANCEL, pas d'alarme", () => {
  const t = ics({ ...base, methode: "CANCEL", sequence: 3 }).replace(/\r\n /g, "");
  assert(t.includes("METHOD:CANCEL") && t.includes("STATUS:CANCELLED") && t.includes("UID:abc@albarakaecosysteme.com") && t.includes("SEQUENCE:3"));
  assert(!t.includes("VALARM"));
});

Deno.test("date lisible dans le fuseau du destinataire", () => {
  assertEquals(quand("2026-11-29T13:20:00.000Z", "Europe/Paris").texte, "dimanche 29 novembre à 14:20");
  assertEquals(quand("2026-11-29T13:20:00.000Z", "America/Montreal").heure, "08:20");
});
