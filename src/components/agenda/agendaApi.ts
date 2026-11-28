// Appels publics du moteur de rendez-vous (edge function agenda-public), 28/11/2026.
import { useEffect, useState } from "react";
import { SUPABASE_PUBLISHABLE_KEY, SUPABASE_URL } from "@/integrations/supabase/client";

const URL_AGENDA = `${SUPABASE_URL}/functions/v1/agenda-public`;

export type EvenementPublic = {
  cle: string;
  nom: string;
  description: string | null;
  duree_min: number;
  lieu_type: "telephone" | "zoom" | "meet" | "autre";
  lieu_detail: string | null;
  question_telephone: string;
  acces: "public" | "jeton";
  /** Coaching payé : coordonnées de l'élève, pour pré-remplir. */
  prefill?: { prenom: string | null; nom: string | null; email: string | null; telephone: string | null } | null;
};

export type RdvPublic = { debut: string; fin: string; hote: string | null; jeton_gestion: string; statut?: string; prenom?: string; visio_url?: string | null };

export class ErreurAgenda extends Error {
  constructor(public code: string, public statut: number) {
    super(code);
  }
}

export async function appelAgenda<T = Record<string, unknown>>(corps: Record<string, unknown>): Promise<T> {
  const r = await fetch(URL_AGENDA, {
    method: "POST",
    headers: { "Content-Type": "application/json", apikey: SUPABASE_PUBLISHABLE_KEY, Authorization: `Bearer ${SUPABASE_PUBLISHABLE_KEY}` },
    body: JSON.stringify(corps),
  });
  const d = await r.json().catch(() => ({}));
  if (!r.ok) throw new ErreurAgenda(String(d?.error ?? "interne"), r.status);
  return d as T;
}

/** Suivi pub de la page (comme Calendly, qui reprenait les utm_* de la page hôte). */
export function suiviDeLaPage(): Record<string, string> {
  if (typeof window === "undefined") return {};
  const sp = new URLSearchParams(window.location.search);
  const res: Record<string, string> = { page: window.location.pathname };
  for (const k of ["utm_source", "utm_medium", "utm_campaign", "utm_content", "utm_term", "src", "fbclid", "gclid", "ScCid", "ttclid"]) {
    const v = sp.get(k);
    if (v) res[k] = v;
  }
  if (document.referrer) res.referrer = document.referrer.slice(0, 300);
  return res;
}

/**
 * L'agenda `cle` est-il ouvert dans le moteur interne ? Tant qu'il ne l'est pas,
 * les pages gardent Calendly : la bascule se fait en base, agenda par agenda,
 * sans redéployer. `null` = réponse pas encore arrivée.
 */
export function useAgendaActif(cle: string | null | undefined): boolean | null {
  const [actif, setActif] = useState<boolean | null>(cle ? null : false);
  useEffect(() => {
    if (!cle) return;
    // Une seule décision : si le moteur répond après le délai, on ne change plus d'agenda sous les yeux du visiteur.
    let decide = false;
    const decider = (v: boolean) => { if (!decide) { decide = true; setActif(v); } };
    appelAgenda({ action: "evenement", cle })
      .then(() => decider(true))
      .catch((e: ErreurAgenda) => decider(e.code === "jeton_requis"));
    const t = setTimeout(() => decider(false), 4000); // moteur injoignable : Calendly
    return () => { decide = true; clearTimeout(t); };
  }, [cle]);
  return actif;
}

export function fuseauDuNavigateur(): string {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || "Europe/Paris";
  } catch {
    return "Europe/Paris";
  }
}

export function formatJour(iso: string, fuseau: string) {
  return new Intl.DateTimeFormat("fr-FR", { timeZone: fuseau, weekday: "long", day: "numeric", month: "long" }).format(new Date(iso));
}
export function formatHeure(iso: string, fuseau: string) {
  return new Intl.DateTimeFormat("fr-FR", { timeZone: fuseau, hour: "2-digit", minute: "2-digit" }).format(new Date(iso));
}
export function cleJour(iso: string, fuseau: string) {
  return new Intl.DateTimeFormat("en-CA", { timeZone: fuseau, year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date(iso));
}

/**
 * Lien Calendly → agenda du moteur interne (relevé le 27/11/2026). Les pages qui
 * affichent encore un lien ou un widget Calendly basculent automatiquement sur
 * l'agenda interne dès qu'il est ouvert en base.
 */
const CORRESPONDANCE_CALENDLY: Record<string, string> = {
  "ctp9-hkm-4kh": "inscription-conference",
  "dtth-66k-rn8": "vsl",
  "dv88-rth-yg6": "temoignages",
  "d3n4-p7g-trn": "al-baraka-200",
  "dv7b-mbd-5zk": "liberty",
  "dz73-r3j-q2v": "site-web",
  "d36b-3v4-xk6": "coaching-individuel",
  "d3r7-r3q-p5f": "pole-vente",
  "cvyb-4ts-83b": "rediffusion-conference",
  "dtgg-cbx-qtz": "rediffusion-conference",
};

export function cleDepuisCalendly(url: string | null | undefined): string | null {
  const m = /calendly\.com\/d\/([a-z0-9-]+)/i.exec(url ?? "");
  return m ? CORRESPONDANCE_CALENDLY[m[1].toLowerCase()] ?? null : null;
}

/** Page de réservation autonome du moteur interne. */
export function lienReservation(cle: string, jeton?: string | null): string {
  const u = new URL(`https://plateforme.albarakaecosysteme.com/reserver/${cle}`);
  if (jeton) u.searchParams.set("jeton", jeton);
  return u.toString();
}

/** Lien de prise de rendez-vous : l'agenda interne s'il est ouvert, sinon le lien Calendly d'origine. */
export function useLienRdv(urlCalendly: string | null | undefined): string | null {
  const cle = cleDepuisCalendly(urlCalendly);
  const actif = useAgendaActif(cle);
  if (!urlCalendly) return null;
  return cle && actif ? lienReservation(cle) : urlCalendly;
}

/** Lien Calendly d'origine de chaque agenda (pour les liens permanents tant qu'il n'est pas ouvert chez nous). */
export const CALENDLY_D_ORIGINE: Record<string, string> = {
  "inscription-conference": "https://calendly.com/d/ctp9-hkm-4kh/inscription-conference",
  vsl: "https://calendly.com/d/dtth-66k-rn8/vsl",
  temoignages: "https://calendly.com/d/dv88-rth-yg6/temoignages",
  "al-baraka-200": "https://calendly.com/d/d3n4-p7g-trn/al-baraka-200-mois",
  liberty: "https://calendly.com/d/dv7b-mbd-5zk/liberty",
  "site-web": "https://calendly.com/d/dz73-r3j-q2v/site-web-al-baraka",
  "pole-vente": "https://calendly.com/d/d3r7-r3q-p5f/pole-vente",
  "rediffusion-conference": "https://calendly.com/d/cvyb-4ts-83b/rediffusion-conference",
};

/** Lien permanent à partager (e-mails, Systeme.io, réseaux) : suit la bascule tout seul. */
/** « Appel découverte Liberty » → « appel-decouverte-liberty » (format des clés d'agenda exigé par la base). */
export function cleDepuisNom(nom: string): string {
  return nom.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 60).replace(/-+$/, "");
}

export function lienPermanent(cle: string): string {
  return `https://plateforme.albarakaecosysteme.com/prendre-rdv/${cle}`;
}
