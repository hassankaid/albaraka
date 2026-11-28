// deno test supabase/functions/_shared/agenda_google_test.ts
import { assert, assertEquals } from "https://deno.land/std@0.168.0/testing/asserts.ts";
import { aleatoire, defiPkce, emailDuJeton, PORTEES_GOOGLE, RETOUR_GOOGLE, urlAutorisation } from "./agenda_google.ts";

Deno.env.set("GOOGLE_AGENDA_CLIENT_ID", "id-test.apps.googleusercontent.com");
Deno.env.set("GOOGLE_AGENDA_CLIENT_SECRET", "secret-test");

Deno.test("PKCE : défi S256 = SHA-256 en base64url sans remplissage (référence calculée avec le module crypto de Node)", async () => {
  assertEquals(await defiPkce("dBjftJeZ4CVP-mJ92K9ZEGFEc7rmQkDZ6RyLuqUEJxk"), "WThupmG92qX1E3eaw-zAsBNOskdHnpHFHRfB5r52LpQ");
  assert(/^[A-Za-z0-9_-]{43}$/.test(aleatoire(32)));
});

Deno.test("URL d'autorisation : hors ligne, consentement forcé, retour sur notre domaine", () => {
  const u = new URL(urlAutorisation("etat-123", "defi-456", "closer@gmail.com"));
  assertEquals(u.origin + u.pathname, "https://accounts.google.com/o/oauth2/v2/auth");
  assertEquals(u.searchParams.get("redirect_uri"), RETOUR_GOOGLE);
  assert(RETOUR_GOOGLE.startsWith("https://plateforme.albarakaecosysteme.com/"));
  assertEquals(u.searchParams.get("access_type"), "offline");
  assertEquals(u.searchParams.get("prompt"), "consent");
  assertEquals(u.searchParams.get("code_challenge_method"), "S256");
  assertEquals(u.searchParams.get("state"), "etat-123");
  assertEquals(u.searchParams.get("login_hint"), "closer@gmail.com");
  assertEquals(u.searchParams.get("scope")!.split(" "), PORTEES_GOOGLE);
});

Deno.test("e-mail lu dans l'id_token", () => {
  const charge = btoa(JSON.stringify({ email: "Closer@Gmail.com", sub: "1" })).replace(/=+$/, "").replace(/\+/g, "-").replace(/\//g, "_");
  assertEquals(emailDuJeton(`x.${charge}.y`), "closer@gmail.com");
  assertEquals(emailDuJeton(undefined), null);
  assertEquals(emailDuJeton("pas-un-jwt"), null);
});
