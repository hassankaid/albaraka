// deno test --allow-env supabase/functions/_shared/agenda_microsoft_test.ts
import { assert, assertEquals } from "https://deno.land/std@0.168.0/testing/asserts.ts";
import { emailMicrosoft, microsoftConfigure, PORTEES_MICROSOFT, RETOUR_MICROSOFT, urlAutorisationMicrosoft } from "./agenda_microsoft.ts";

const jwt = (o: Record<string, unknown>) => `x.${btoa(JSON.stringify(o)).replace(/=+$/, "").replace(/\+/g, "-").replace(/\//g, "_")}.y`;

Deno.test("Microsoft non configuré tant que l'appli n'est pas inscrite", () => {
  Deno.env.delete("MICROSOFT_AGENDA_CLIENT_ID");
  assertEquals(microsoftConfigure(), false);
});

Deno.test("URL d'autorisation : comptes personnels (/common), hors ligne, PKCE, retour sur notre domaine", () => {
  Deno.env.set("MICROSOFT_AGENDA_CLIENT_ID", "id-test");
  Deno.env.set("MICROSOFT_AGENDA_CLIENT_SECRET", "secret-test");
  assert(microsoftConfigure());
  const u = new URL(urlAutorisationMicrosoft("etat", "defi", "sidali@outlook.com"));
  assertEquals(u.origin + u.pathname, "https://login.microsoftonline.com/common/oauth2/v2.0/authorize");
  assertEquals(u.searchParams.get("redirect_uri"), RETOUR_MICROSOFT);
  assert(RETOUR_MICROSOFT.startsWith("https://plateforme.albarakaecosysteme.com/"));
  assertEquals(u.searchParams.get("scope")!.split(" "), PORTEES_MICROSOFT);
  assert(PORTEES_MICROSOFT.includes("offline_access"));
  assertEquals(u.searchParams.get("code_challenge_method"), "S256");
  assertEquals(u.searchParams.get("login_hint"), "sidali@outlook.com");
});

Deno.test("e-mail : claim email, sinon preferred_username (comptes Hotmail)", () => {
  assertEquals(emailMicrosoft(jwt({ email: "Atika@Hotmail.fr" })), "atika@hotmail.fr");
  assertEquals(emailMicrosoft(jwt({ preferred_username: "issa@live.fr" })), "issa@live.fr");
  assertEquals(emailMicrosoft(jwt({ preferred_username: "pas-un-email" })), null);
});
