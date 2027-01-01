// Facturer une société à la place de l'acheteur (01/01/2027). Règles pures, testées dans
// src/lib/facturationSociete.test.ts.

export interface Facturation { societe: string; siret: string | null; tva: string | null }

/** Nettoie et vérifie la saisie ; lève une erreur lisible si un numéro est faux. */
export function lireFacturation(x: { societe?: unknown; siret?: unknown; tva?: unknown }): Facturation {
  const societe = String(x.societe ?? "").trim().replace(/\s+/g, " ");
  const siret = String(x.siret ?? "").replace(/[\s.]/g, "");
  const tva = String(x.tva ?? "").replace(/[\s.]/g, "").toUpperCase();
  if (!societe) throw new Error("Le nom de la société est obligatoire.");
  if (siret && !/^\d{14}$/.test(siret)) throw new Error("Le SIRET doit contenir 14 chiffres.");
  if (tva && !/^[A-Z]{2}[0-9A-Z]{2,13}$/.test(tva)) throw new Error("Le numéro de TVA doit commencer par le code du pays, par exemple FR.");
  return { societe, siret: siret || null, tva: tva || null };
}

/**
 * Société à imprimer, ou null pour l'acheteur. Une facture déjà émise garde son
 * destinataire : changer de société passe par un remplacement, jamais par une réécriture.
 */
export function societeAImprimer(
  vente: { facturation_societe?: string | null; facturation_siret?: string | null; facturation_tva?: string | null } | null,
  existante: { client_name?: string | null } | null,
): Facturation | null {
  const societe = vente?.facturation_societe?.trim();
  if (!societe) return null;
  if (existante && existante.client_name !== societe) return null;
  return { societe, siret: vente?.facturation_siret || null, tva: vente?.facturation_tva || null };
}
