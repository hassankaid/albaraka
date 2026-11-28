// ─────────────────────────────────────────────────────────────────────────
// Moteur de rendez-vous : un seul accès aux agendas perso, Google ou Microsoft
// (28/11/2026). Le reste du moteur ne sait pas quel fournisseur est derrière.
// ─────────────────────────────────────────────────────────────────────────
import type { SupabaseClient } from "https://esm.sh/@supabase/supabase-js@2";
import {
  creerEvenement, ErreurGoogle, jetonAcces, lireEvenement, listerCalendriers, modifierEvenement, occupations, supprimerEvenement,
  type EtatEvenement, type EvenementAgenda,
} from "../agenda_google.ts";
import {
  creerEvenementMicrosoft, ErreurMicrosoft, lireEvenementMicrosoft, listerCalendriersMicrosoft, modifierEvenementMicrosoft,
  occupationsMicrosoft, rafraichirMicrosoft, supprimerEvenementMicrosoft,
} from "../agenda_microsoft.ts";

export type Connexion = { id: string; fournisseur: "google" | "microsoft"; agenda_ecriture: string };

export const aReconnecter = (e: unknown) =>
  (e instanceof ErreurGoogle || e instanceof ErreurMicrosoft) && e.aReconnecter;

/** Marque la connexion « à reconnecter » (la date de début d'erreur n'est posée qu'une fois). */
export async function marquerErreur(db: SupabaseClient, connexionId: string, message: string) {
  await db.from("agenda_connexions").update({ statut: "erreur", derniere_erreur: message }).eq("id", connexionId);
  await db.from("agenda_connexions").update({ erreur_depuis: new Date().toISOString() }).eq("id", connexionId).is("erreur_depuis", null);
}

/** Jeton d'accès frais pour une connexion (Microsoft : le nouveau jeton de rafraîchissement est réenregistré). */
export async function acces(db: SupabaseClient, cx: Pick<Connexion, "id" | "fournisseur">): Promise<string> {
  const { data: rt } = await db.rpc("agenda_connexion_jeton", { p_connexion_id: cx.id });
  try {
    if (!rt) throw new ErreurGoogle(401, "invalid_grant", "Aucun jeton enregistré pour cette connexion");
    if (cx.fournisseur === "microsoft") {
      const r = await rafraichirMicrosoft(rt as string);
      if (r.nouveau) await db.rpc("agenda_connexion_enregistrer_jeton", { p_connexion_id: cx.id, p_jeton: r.nouveau });
      return r.acces;
    }
    return await jetonAcces(rt as string);
  } catch (e) {
    if (aReconnecter(e)) await marquerErreur(db, cx.id, "Accès retiré ou expiré : reconnecter l'agenda");
    throw e;
  }
}

export function listerCalendriersCx(fournisseur: Connexion["fournisseur"], jeton: string) {
  return fournisseur === "microsoft" ? listerCalendriersMicrosoft(jeton) : listerCalendriers(jeton);
}

export async function occupationsCx(db: SupabaseClient, cx: Connexion, calendriers: string[], debut: Date, fin: Date) {
  if (!calendriers.length) return [];
  const j = await acces(db, cx);
  return cx.fournisseur === "microsoft" ? occupationsMicrosoft(j, calendriers, debut, fin) : occupations(j, calendriers, debut, fin);
}

export async function creerCx(db: SupabaseClient, cx: Connexion, e: EvenementAgenda): Promise<string> {
  const j = await acces(db, cx);
  return cx.fournisseur === "microsoft" ? creerEvenementMicrosoft(j, cx.agenda_ecriture, e) : creerEvenement(j, cx.agenda_ecriture, e);
}

export async function modifierCx(db: SupabaseClient, cx: Connexion, eventId: string, e: EvenementAgenda): Promise<void> {
  const j = await acces(db, cx);
  return cx.fournisseur === "microsoft" ? modifierEvenementMicrosoft(j, eventId, e) : modifierEvenement(j, cx.agenda_ecriture, eventId, e);
}

export async function supprimerCx(db: SupabaseClient, cx: Connexion, eventId: string): Promise<void> {
  const j = await acces(db, cx);
  return cx.fournisseur === "microsoft" ? supprimerEvenementMicrosoft(j, eventId) : supprimerEvenement(j, cx.agenda_ecriture, eventId);
}

export async function lireCx(db: SupabaseClient, cx: Connexion, eventId: string): Promise<EtatEvenement> {
  const j = await acces(db, cx);
  return cx.fournisseur === "microsoft" ? lireEvenementMicrosoft(j, eventId) : lireEvenement(j, cx.agenda_ecriture, eventId);
}
