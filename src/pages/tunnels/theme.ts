// ─────────────────────────────────────────────────────────────────────────
// Tokens de marque du MODULE « tunnels ».
//
// Ce module est VOLONTAIREMENT autonome : il ne dépend d'aucun des systèmes
// existants (quiz, rdv, redif, conferences…). On y recopie ce dont on a besoin
// plutôt que d'importer, pour que les tunnels restent une île isolée qu'on
// peut faire évoluer sans rien casser ailleurs.
//
// Palette calée sur la landing Systeme.io de référence
// (go.albarakaecosysteme.com : fond ~#040404, or #C9A04E, CTA pilule dorée)
// — puis poussée d'un cran vers le « premium ».
// ─────────────────────────────────────────────────────────────────────────

export const T = {
  // Fonds
  bg: "#060504", // near-black chaud
  bgDeep: "#0A0807",
  bgCard: "rgba(255,255,255,0.028)",

  // Or Al Baraka
  gold: "#C9A04E",
  goldBright: "#E4C57A",
  goldDeep: "#A67C3D",
  goldLine: "rgba(201,160,78,0.22)",
  goldDim: "rgba(201,160,78,0.12)",
  goldGlow: "rgba(201,160,78,0.35)",

  // Crème / texte
  cream: "#F6F1E7",
  creamMuted: "rgba(246,241,231,0.66)",
  creamDim: "rgba(246,241,231,0.40)",
  creamFaint: "rgba(246,241,231,0.14)",

  // États
  danger: "#E08A6A",
  ok: "#8FBF7F",

  // Typo
  display: "'Fraunces', Georgia, 'Times New Roman', serif",
  body: "'Poppins', system-ui, -apple-system, 'Segoe UI', sans-serif",
} as const;

// Config « conférence ».
//
// La date et le groupe WhatsApp affichés viennent de la fiche de la conférence
// en base (`lib/conference.ts` → `conference_courante()`), qui bascule d'elle-
// même sur le dimanche suivant à l'heure de début. Les groupes des semaines à
// venir se renseignent dans /admin/conferences.
//
// `whatsappGroupUrl` n'est que le SECOURS, le temps que la base réponde ou si
// elle ne répond pas. Jusqu'au 14/12/2026, c'était le lien en dur du groupe du
// 30/08 (avec la date du 30 août) : un prospect venu d'une pub Snap le 13/12 y
// a atterri, et ce vieux groupe comptait 99 membres. Le secours passe
// désormais par la redirection `r-sms`, qui sert côté serveur le groupe de la
// conférence en cours : il ne peut plus vieillir. La date de secours, elle,
// est calculée (dimanche à venir, 11h00) dans `lib/conference.ts`.
export const CONFERENCE = {
  tz: "heure de Paris",
  whatsappGroupUrl: "https://ktvszjzryabjgxyobtyc.supabase.co/functions/v1/r-sms",
  // Événement Calendly (tunnel VSL — agenda sous la vidéo).
  // ⚠️ null = l'agenda est remplacé par un panneau « ouvre très bientôt ».
  // Le round-robin d'origine avait été supprimé lors de la réduction des
  // licences Calendly (08/2026) ; agenda recréé et rebranché le 22/08/2026.
  // Ne PAS laisser une URL morte : le prospect tomberait sur une page d'erreur
  // Calendly en fin de tunnel. Une URL supprimée renvoie un 404.
  calendlyUrl: "https://calendly.com/d/dtth-66k-rn8/vsl" as string | null,
  // Événement Calendly de la page INDÉPENDANTE /appel-conference (réservation
  // d'appel pendant/après la conférence). Même événement que l'ancienne page
  // Systeme.io « call-webinaire » → remonte au CRM via webhook-calendly
  // (event_type = 'inscription_conference'), sans code back à écrire.
  appelCalendlyUrl: "https://calendly.com/d/ctp9-hkm-4kh/inscription-conference",
  // Événement Calendly du bouton « Prendre rendez-vous » de la page
  // INDÉPENDANTE /temoignages (redirection externe, pas d'embed).
  // ⚠️ null = le bouton laisse place au même panneau d'attente. Recréé et
  // rebranché le 22/08/2026, comme `calendlyUrl` ci-dessus — mais c'est un
  // événement DISTINCT, pour distinguer les rendez-vous venus des témoignages.
  temoignagesCalendlyUrl: "https://calendly.com/d/dv88-rth-yg6/temoignages" as string | null,
} as const;

// Injection unique des webfonts du module (Fraunces display + Poppins body).
// On l'injecte au runtime plutôt que dans index.html pour ne pas alourdir
// le reste de l'app et garder le module autonome.
const FONTS_HREF =
  "https://fonts.googleapis.com/css2?family=Fraunces:opsz,wght@9..144,400;9..144,600;9..144,700;9..144,900&family=Poppins:wght@400;500;600;700&display=swap";

export function ensureTunnelFonts(): void {
  if (typeof document === "undefined") return;
  if (document.getElementById("alb-tunnel-fonts")) return;

  const preconnect1 = document.createElement("link");
  preconnect1.rel = "preconnect";
  preconnect1.href = "https://fonts.googleapis.com";

  const preconnect2 = document.createElement("link");
  preconnect2.rel = "preconnect";
  preconnect2.href = "https://fonts.gstatic.com";
  preconnect2.crossOrigin = "anonymous";

  const link = document.createElement("link");
  link.id = "alb-tunnel-fonts";
  link.rel = "stylesheet";
  link.href = FONTS_HREF;

  document.head.appendChild(preconnect1);
  document.head.appendChild(preconnect2);
  document.head.appendChild(link);
}
