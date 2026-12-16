// ── Lead Source Config ──

export const leadSourceConfig: Record<string, { label: string; color: string }> = {
  // ── Tunnels natifs (src/pages/tunnels) — source de leads actuelle ──
  // Le libellé est construit par `tunnels/lib/source.ts` (`${srcPrefix}_${suffixe}`),
  // écrit par l'edge fn `tunnel-lead-submit` et validé par `leads_source_check`.
  // Ces 8 valeurs vivaient en base depuis le 22/07/2026 mais PAS ici : le CRM
  // affichait la clé brute (« webi_vsl_ads ») et, faute d'appartenir au groupe
  // Ads plus bas, rangeait ces leads publicitaires dans « Organique ».
  webi_wa_ads: { label: "Tunnel WhatsApp - Ads", color: "green" },
  webi_wa_instagram_organic: { label: "Tunnel WhatsApp - Instagram", color: "fuchsia" },
  webi_wa_tiktok_organic: { label: "Tunnel WhatsApp - TikTok", color: "slate" },
  webi_wa_youtube_organic: { label: "Tunnel WhatsApp - YouTube", color: "red" },
  webi_wa_direct: { label: "Tunnel WhatsApp - Direct", color: "gray" },
  webi_wa_tiktok_ads: { label: "Tunnel WhatsApp - TikTok Ads", color: "slate" },
  webi_wa_snap_ads: { label: "Tunnel WhatsApp - Snap Ads", color: "yellow" },
  webi_wa_google_ads: { label: "Tunnel WhatsApp - Google Ads", color: "indigo" },
  webi_vsl_ads: { label: "Tunnel VSL - Ads", color: "blue" },
  webi_vsl_instagram_organic: { label: "Tunnel VSL - Instagram", color: "fuchsia" },
  webi_vsl_tiktok_organic: { label: "Tunnel VSL - TikTok", color: "slate" },
  webi_vsl_youtube_organic: { label: "Tunnel VSL - YouTube", color: "red" },
  webi_vsl_direct: { label: "Tunnel VSL - Direct", color: "gray" },
  webi_vsl_tiktok_ads: { label: "Tunnel VSL - TikTok Ads", color: "slate" },
  webi_vsl_snap_ads: { label: "Tunnel VSL - Snap Ads", color: "yellow" },
  webi_vsl_google_ads: { label: "Tunnel VSL - Google Ads", color: "indigo" },
  // Tunnel Liberty (22/09/2026). Même oubli que ci-dessus : les cinq valeurs
  // sont passées en base et dans l'edge fn sans arriver jusqu'ici.
  liberty_ads: { label: "Tunnel Liberty - Ads", color: "amber" },
  liberty_instagram_organic: { label: "Tunnel Liberty - Instagram", color: "fuchsia" },
  liberty_tiktok_organic: { label: "Tunnel Liberty - TikTok", color: "slate" },
  liberty_youtube_organic: { label: "Tunnel Liberty - YouTube", color: "red" },
  liberty_direct: { label: "Tunnel Liberty - Direct", color: "gray" },
  // TikTok Ads et Snap Ads (30/09/2026) : liens ?src=tiktok_ads et ?src=snap_ads.
  liberty_tiktok_ads: { label: "Tunnel Liberty - TikTok Ads", color: "slate" },
  liberty_snap_ads: { label: "Tunnel Liberty - Snap Ads", color: "yellow" },
  // Google Ads (04/10/2026) : lien ?src=google_ads, ou clic Google (gclid).
  liberty_google_ads: { label: "Tunnel Liberty - Google Ads", color: "indigo" },
  // Site vitrine (albarakaecosysteme.com, 28/09/2026) : demandes de rendez-vous
  // du site de marque. Organique — aucune publicité n'y mène.
  site_vitrine: { label: "Site vitrine", color: "amber" },
  // ── Historique (Systeme.io + saisie manuelle) ──
  vsl_a: { label: "VSL A", color: "blue" },
  vsl_b: { label: "VSL B", color: "indigo" },
  webi: { label: "Webinaire", color: "purple" },
  instagram_ads: { label: "Instagram Ads", color: "pink" },
  whatsapp_ads: { label: "WhatsApp Ads", color: "green" },
  instagram_organic: { label: "Instagram Organic", color: "fuchsia" },
  apporteur_facebook: { label: "Apporteur - Facebook", color: "blue" },
  apporteur_whatsapp: { label: "Apporteur - WhatsApp", color: "green" },
  apporteur_instagram: { label: "Apporteur - Instagram", color: "pink" },
  apporteur_linkedin: { label: "Apporteur - LinkedIn", color: "sky" },
  apporteur_recommandation: { label: "Apporteur - Recommandation", color: "amber" },
  apporteur_telegram: { label: "Apporteur - Telegram", color: "cyan" },
  apporteur_tiktok: { label: "Apporteur - TikTok", color: "slate" },
  apporteur_autre: { label: "Apporteur - Autre", color: "gray" },
  apporteur_quiz: { label: "Apporteur - Quiz", color: "violet" },
  quiz_scoring: { label: "Quiz Scoring", color: "amber" },
  autre: { label: "Autre", color: "gray" },
};

// Tailwind badge classes keyed by color name
const COLOR_CLASSES: Record<string, string> = {
  blue: "bg-blue-500/20 text-blue-300 border-blue-500/30",
  indigo: "bg-gold-500/20 text-gold-300 border-gold-500/30",
  purple: "bg-gold-400/20 text-gold-300 border-gold-400/30",
  pink: "bg-pink-500/20 text-pink-300 border-pink-500/30",
  fuchsia: "bg-fuchsia-500/20 text-fuchsia-300 border-fuchsia-500/30",
  green: "bg-green-500/20 text-green-300 border-green-500/30",
  sky: "bg-sky-500/20 text-sky-300 border-sky-500/30",
  amber: "bg-amber-500/20 text-amber-300 border-amber-500/30",
  cyan: "bg-cyan-500/20 text-cyan-300 border-cyan-500/30",
  slate: "bg-slate-500/20 text-slate-300 border-slate-500/30",
  gray: "bg-zinc-500/20 text-zinc-400 border-zinc-500/30",
  red: "bg-red-500/20 text-red-300 border-red-500/30",
  orange: "bg-orange-500/20 text-orange-300 border-orange-500/30",
  yellow: "bg-yellow-500/20 text-yellow-300 border-yellow-500/30",
  emerald: "bg-emerald-500/20 text-emerald-300 border-emerald-500/30",
  violet: "bg-gold-600/20 text-gold-300 border-gold-600/30",
  zinc: "bg-zinc-600/20 text-zinc-400 border-zinc-600/30",
  "red-light": "bg-red-300/20 text-red-300 border-red-300/30",
  // « Rappel demandé » (24/11/2026) : doit sauter aux yeux dans la liste
  rose: "bg-rose-500/25 text-rose-200 border-rose-400/70 font-semibold",
};

/** Classes du badge pour une couleur (sources gérées en base : lead_canaux.couleur). */
export function badgeCouleur(couleur: string): string {
  return COLOR_CLASSES[couleur] || COLOR_CLASSES.gray;
}

export function getSourceBadgeClass(sourceKey: string, sourceDetail?: string | null): string {
  // For meta_ads, resolve via source_detail for a more specific badge
  if (sourceKey === "meta_ads" && sourceDetail) {
    const detailCfg = leadSourceConfig[sourceDetail];
    if (detailCfg) return COLOR_CLASSES[detailCfg.color] || COLOR_CLASSES.gray;
  }
  const cfg = leadSourceConfig[sourceKey];
  if (!cfg) return COLOR_CLASSES.gray;
  return COLOR_CLASSES[cfg.color] || COLOR_CLASSES.gray;
}

export function getSourceLabel(sourceKey: string, sourceDetail?: string | null): string {
  // For meta_ads, resolve via source_detail for a more specific label
  if (sourceKey === "meta_ads" && sourceDetail) {
    const detailCfg = leadSourceConfig[sourceDetail];
    if (detailCfg) return detailCfg.label;
  }
  return leadSourceConfig[sourceKey]?.label || sourceKey;
}

// ── Lead Status Config ──

export const leadStatusConfig: Record<string, { label: string; color: string }> = {
  a_qualifier: { label: "À qualifier", color: "blue" },
  inscrit_conference: { label: "Inscrit conférence", color: "violet" },
  // Rediffusion envoyée à un inscrit absent : suivi ouvert, même comportement
  // qu'« À relancer » (reste chez son commercial, jamais recyclé).
  envoi_rediffusion: { label: "Envoi rediffusion", color: "sky" },
  pas_de_reponse_post_conference: { label: "Pas de réponse post conférence", color: "amber" },
  faux_numero: { label: "Faux numéro", color: "red-light" },
  pas_de_reponse: { label: "Pas de réponse", color: "orange" },
  pas_qualifie: { label: "Pas qualifié", color: "zinc" },
  a_relancer: { label: "À relancer", color: "yellow" },
  // La personne a cliqué « Être rappelé(e) » au formulaire de rendez-vous (24/11/2026,
  // validé par Sabrina) : lead chaud, à appeler en priorité. Posé uniquement par le
  // formulaire (rdv_demande_rappel), donc absent des statuts manuels.
  rappel_demande: { label: "Rappel demandé", color: "rose" },
  // Follow-up (22/11/2026, demande de Sabrina) : intéressé, à recontacter à une date
  // précise (ex. paiement en fin de mois). Hors du circuit des relances.
  follow_up: { label: "Follow-up", color: "pink" },
  perdu: { label: "Perdu", color: "red" },
  call_booke: { label: "Call booké", color: "purple" },
  renvoi_pole_vente: { label: "Renvoi Pôle Vente", color: "cyan" },
  close: { label: "Close", color: "emerald" },
  // Parcours Setter DM (16/11/2026) : relance par message des leads de publicité perdus
  dm_a_contacter: { label: "À contacter (DM)", color: "sky" },
  contact_dm1: { label: "Contact DM1", color: "yellow" },
  relance_dm1: { label: "Relance DM1", color: "amber" },
  relance_dm2: { label: "Relance DM2", color: "orange" },
  perdu_definitif: { label: "Perdu définitivement", color: "red" },
  // Legacy
  nouveau: { label: "Nouveau", color: "gray" },
  contacte: { label: "Contacté", color: "sky" },
  converti: { label: "Close", color: "emerald" },
};

// Derived maps for backward-compatible usage
export const LEAD_STATUS_LABELS: Record<string, string> = Object.fromEntries(
  Object.entries(leadStatusConfig).map(([k, v]) => [k, v.label])
);

export const LEAD_STATUS_COLORS: Record<string, string> = Object.fromEntries(
  Object.entries(leadStatusConfig).map(([k, v]) => [k, COLOR_CLASSES[v.color] || COLOR_CLASSES.gray])
);

// Manual statuses (for dropdowns)
export const LEAD_MANUAL_STATUSES = [
  "a_qualifier",
  "inscrit_conference",
  "envoi_rediffusion",
  "pas_de_reponse_post_conference",
  "faux_numero",
  "pas_de_reponse",
  "pas_qualifie",
  "a_relancer",
  "follow_up",
  "perdu",
  "renvoi_pole_vente",
  "close",
] as const;

/** Statut posé par le formulaire /rdv quand la personne demande à être rappelée. */
export const STATUT_RAPPEL = "rappel_demande";

/**
 * Statut d'une fiche « À recycler » au moment où on la confie à un setter
 * (24/11/2026, Sabrina) : « À qualifier », sauf une demande de rappel encore en
 * attente, qui garde « Rappel demandé » pour rester prioritaire chez le setter.
 */
export function statutApresRecyclage(status: string | null | undefined): string {
  return status === STATUT_RAPPEL ? STATUT_RAPPEL : "a_qualifier";
}

export const LEAD_STATUS_LIST = LEAD_MANUAL_STATUSES.map((key) => ({
  value: key,
  label: leadStatusConfig[key].label,
}));

// ── Parcours Setter DM (16/11/2026) ──
// Un lead de publicité perdu par un setter intermédiaire (ou arrivé au bout de la
// Relance 6) part dans « Lead Setting DM » ; un Setter DM le relance par message.
// La base vérifie les mêmes règles (trigger tg_leads_dm) : ces listes ne servent
// qu'à ne proposer que ce qui sera accepté.
export const STATUTS_DM = ["dm_a_contacter", "contact_dm1", "relance_dm1", "relance_dm2", "perdu_definitif"] as const;

/** Le lead est dans le parcours DM (Lead Setting DM ou chez un Setter DM). */
export function estStatutDm(status: string | null | undefined): boolean {
  return !!status && (STATUTS_DM as readonly string[]).includes(status);
}

/** Statuts proposés au Setter DM sur un lead DM (Sidali, 12 et 16/11/2026) ; suivi
 *  après la conférence ajouté le 16/12/2026 (fiche procédure Setting DM). */
export const DM_EDITABLE_STATUSES = [
  "contact_dm1",
  "relance_dm1",
  "relance_dm2",
  "inscrit_conference",
  "envoi_rediffusion",
  "pas_de_reponse_post_conference",
  "renvoi_pole_vente",
  "pas_qualifie",
  "faux_numero",
  "perdu_definitif",
] as const;

// Statuts qu'un collaborateur intermédiaire ne peut pas appliquer manuellement.
// Raison métier : ces statuts déclenchent un recyclage instantané (le lead
// quitte le pipeline du collab et part au pot "À recycler" du CEO), donc
// réservés aux profils confirmés.
const RESTRICTED_FOR_INTERMEDIAIRE = new Set<string>([
  "pas_de_reponse",
  "pas_de_reponse_post_conference",
]);

/**
 * Retourne la liste des statuts manuellement sélectionnables dans le dropdown
 * de qualification d'un lead, en fonction du rôle et du niveau.
 *
 * - CEO et collaborateurs confirmés : tous les statuts.
 * - Collaborateurs intermédiaires : "pas_de_reponse" est masqué.
 * - Cas non précisés (role/level non fournis) : liste complète par défaut
 *   (ne jamais bloquer plus que nécessaire).
 */
export function getLeadStatusListForLevel(
  role: string | null | undefined,
  collaborateurLevel: string | null | undefined,
): { value: string; label: string }[] {
  if (role === "collaborateur" && collaborateurLevel === "intermediaire") {
    return LEAD_STATUS_LIST.filter((s) => !RESTRICTED_FOR_INTERMEDIAIRE.has(s.value));
  }
  // « Perdu » réservé aux setters intermédiaires (Sidali, 16/11/2026) : un lead sans
  // issue chez un confirmé suit les relances, et part en DM après la Relance 6.
  if (role === "collaborateur") {
    return LEAD_STATUS_LIST.filter((s) => s.value !== "perdu");
  }
  // Le CEO a tout, statuts DM compris (il est le seul à rouvrir un « Perdu définitivement »).
  if (role === "ceo") {
    return [...LEAD_STATUS_LIST, ...STATUTS_DM.map((k) => ({ value: k, label: leadStatusConfig[k].label }))];
  }
  return LEAD_STATUS_LIST;
}

// Source filter options for dropdowns
export const SOURCE_FILTER_OPTIONS = [
  { value: "all", label: "Tous" },
  ...Object.entries(leadSourceConfig).map(([key, cfg]) => ({
    value: key,
    label: cfg.label,
  })),
];

// 2-level source grouping: Ads vs Organique
export const SOURCE_GROUPS = [
  {
    label: "Ads",
    sources: [
      "webi_wa_ads",
      "webi_vsl_ads",
      "liberty_ads",
      // TikTok Ads et Snap Ads (30/09/2026)
      "webi_wa_tiktok_ads",
      "webi_wa_snap_ads",
      "webi_vsl_tiktok_ads",
      "webi_vsl_snap_ads",
      "liberty_tiktok_ads",
      "liberty_snap_ads",
      "webi_wa_google_ads",
      "webi_vsl_google_ads",
      "liberty_google_ads",
      "vsl_a",
      "vsl_b",
      "webi",
      "instagram_ads",
      "whatsapp_ads",
    ],
  },
  {
    label: "Organique",
    sources: [
      // Trafic non publicitaire des tunnels. « direct » = arrivée sans `?src=`
      // (lien partagé, historique de navigation) : origine inconnue, donc NON
      // créditée aux ads — sinon on gonflerait leur performance et le lead
      // partirait dans la mauvaise file d'affectation.
      "webi_wa_instagram_organic",
      "webi_wa_tiktok_organic",
      "webi_wa_youtube_organic",
      "webi_wa_direct",
      "webi_vsl_instagram_organic",
      "webi_vsl_tiktok_organic",
      "webi_vsl_youtube_organic",
      "webi_vsl_direct",
      "liberty_instagram_organic",
      "liberty_tiktok_organic",
      "liberty_youtube_organic",
      "liberty_direct",
      "site_vitrine",
      "instagram_organic",
      "apporteur_facebook",
      "apporteur_whatsapp",
      "apporteur_instagram",
      "apporteur_linkedin",
      "apporteur_recommandation",
      "apporteur_telegram",
      "apporteur_tiktok",
      "apporteur_autre",
      "apporteur_quiz",
      "quiz_scoring",
      "autre",
    ],
  },
] as const;

// Sources publicitaires (Ads). Dérivé de SOURCE_GROUPS pour garder une seule
// source de vérité. Utilisé par la page Leads (sous-onglets « À affecter »
// Ads / Organique). Tout ce qui n'est PAS Ads est considéré organique — y
// compris une source nulle/inconnue — pour qu'Ads + Organique = total.
export const ADS_SOURCES: string[] = [...SOURCE_GROUPS[0].sources];

/** true si le lead provient d'une source publicitaire (Ads). */
export function isAdsSource(source: string | null | undefined): boolean {
  return !!source && ADS_SOURCES.includes(source);
}

// Status filter options for dropdowns
export const STATUS_FILTER_OPTIONS = [
  { value: "all", label: "Tous" },
  ...Object.entries(leadStatusConfig)
    .filter(([k]) => !["nouveau", "contacte", "converti"].includes(k))
    .map(([key, cfg]) => ({ value: key, label: cfg.label })),
];

// ── Follow-up (22/11/2026) ──
export const STATUT_FOLLOW_UP = "follow_up";
export const MOTIFS_FOLLOW_UP = ["Paiement en fin de mois", "Attend une rentrée d'argent", "Autre"] as const;

/** Échéance d'un follow-up par rapport à aujourd'hui (dates AAAA-MM-JJ, heure de Paris). */
export function echeanceFollowUp(le: string | null | undefined, aujourdhui: string): "retard" | "aujourdhui" | "a_venir" | null {
  if (!le) return null;
  const d = le.slice(0, 10);
  if (d < aujourdhui) return "retard";
  if (d === aujourdhui) return "aujourdhui";
  return "a_venir";
}

/** Date du jour à Paris, AAAA-MM-JJ. */
export function aujourdhuiParis(maintenant: Date = new Date()): string {
  return new Intl.DateTimeFormat("fr-CA", { timeZone: "Europe/Paris", year: "numeric", month: "2-digit", day: "2-digit" }).format(maintenant);
}
