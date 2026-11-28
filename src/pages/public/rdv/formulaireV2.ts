// Formulaire post-conférence v2 (cahier des charges de Sidali du 28/11/2026).
//
// Un seul formulaire pour la conférence en direct (/rdv) et la rediffusion
// (/rdv-rediffusion). Les textes entre guillemets du cahier sont repris mot
// pour mot. Aucun montant, aucun seuil ni exemple de chiffre n'apparaît à
// l'écran : le seuil de budget est appliqué par le serveur (rdv-funnel-submit,
// action « reponse »), jamais dans ce fichier.

import type { ParcoursRdv } from "./rdvShared";

export const VERSION_FORMULAIRE = 2;
export const NB_QUESTIONS = 7;

export const ACCUEIL = {
  titre: "Avant de réserver, quelques questions.",
  texte:
    "Nous cherchons sincèrement à vous aider à devenir libre. Pour pouvoir vous accompagner dans les meilleures conditions, nous avons besoin de mieux vous connaître.",
  duree: "Durée : 1 minute",
};

export type Choix = { valeur: string; libelle: string };

export const Q1 = {
  titre: "Avez-vous regardé la conférence en entier (en direct ou en rediffusion) ?",
  choix: [
    { valeur: "oui", libelle: "Oui" },
    { valeur: "non", libelle: "Non, pas en entier" },
  ] as Choix[],
};

export const Q2 = {
  titre: "Qu'est-ce qui vous motive ?",
  aide: "Plusieurs choix possibles",
  choix: [
    { valeur: "complement_revenu", libelle: "Un complément de revenu" },
    { valeur: "quitter_salariat", libelle: "Quitter le salariat" },
    { valeur: "hijra", libelle: "Faire ma hijra" },
    { valeur: "valeurs", libelle: "Travailler en accord avec mes valeurs" },
    { valeur: "famille", libelle: "Plus de temps pour ma famille" },
    { valeur: "autre", libelle: "Autre" },
  ] as Choix[],
};

export const Q3 = {
  titre: "Souhaitez-vous rejoindre l'écosystème et profiter de l'offre actuelle ?",
  choix: [
    { valeur: "oui", libelle: "Oui, je suis prêt(e) à dire Bismillah" },
    { valeur: "hesite", libelle: "J'hésite encore, j'aimerais en parler" },
    { valeur: "non", libelle: "Non, ça ne m'intéresse pas" },
  ] as Choix[],
};

export const Q4 = {
  titre:
    "Souhaitez-vous sincèrement vous engager dans la construction de votre projet et faire les causes ?",
  choix: [
    { valeur: "oui", libelle: "Oui, je veux faire les causes" },
    { valeur: "non", libelle: "Non, pas vraiment" },
  ] as Choix[],
};

export const Q5 = {
  titre: "Avez-vous pris connaissance de l'investissement nécessaire pour l'accompagnement ?",
  choix: [
    { valeur: "oui", libelle: "Oui" },
    { valeur: "non", libelle: "Non" },
  ] as Choix[],
};

export const Q6 = {
  titre: "Votre budget",
  depart: "Le budget que je peux consacrer pour démarrer :",
  mensuel: "Le budget que je peux consacrer chaque mois ensuite :",
};

export const Q7 = {
  titre: "Dernière étape",
  engagement: "Je m'engage à être disponible et à décrocher à l'heure que j'aurai choisie.",
  bouton: "Choisir mon créneau",
};

/** Messages « Revenir à la question » (Q1 et Q5 « Non »).
 *  Conférence : textes du cahier. Rediffusion : pas de chat → texte PROPOSÉ,
 *  en attente de validation de Sidali (décision D). */
export const MESSAGES_RETOUR: Record<ParcoursRdv, { q1: string; q5: string }> = {
  standard: {
    q1: "Avant de réserver votre rendez-vous, posez vos questions à Sidali dans le chat de la conférence. Une fois que tout est clair pour vous, revenez à cette question et répondez « Oui ».",
    q5: "Avant de réserver, posez vos questions sur l'investissement à Sidali dans le chat de la conférence, ou regardez la rediffusion. Une fois que tout est clair pour vous, revenez à cette question et répondez « Oui ».",
  },
  rediffusion: {
    q1: "Avant de réserver votre rendez-vous, regardez la rediffusion de la conférence jusqu'au bout. Une fois que tout est clair pour vous, revenez à cette question et répondez « Oui ».",
    q5: "Avant de réserver, revoyez dans la rediffusion le passage sur l'investissement. Une fois que tout est clair pour vous, revenez à cette question et répondez « Oui ».",
  },
};

export const BOUTON_RETOUR = "Revenir à la question";

/** Fins de formulaire sans agenda. Q6 : texte du cahier. Q3 et Q4 : le cahier
 *  dit seulement « fin du formulaire » → textes PROPOSÉS (décision F). */
export const FINS = {
  q3: {
    titre: "Merci pour votre réponse",
    texte:
      "Merci d'avoir pris le temps de répondre. Nous vous souhaitons beaucoup de réussite, et la porte reste ouverte si vous changez d'avis.",
  },
  q4: {
    titre: "Merci pour votre sincérité",
    texte:
      "Notre accompagnement demande un vrai engagement de votre part. Nous préférons vous le dire plutôt que de vous faire perdre votre temps.",
  },
  budget: {
    titre: "Merci pour votre honnêteté",
    texte:
      "Merci pour votre honnêteté. Pour l'instant, on ne pourra pas vous accompagner dans de bonnes conditions, et on préfère vous le dire plutôt que de vous faire perdre votre temps.",
  },
};

/** Libellés courts pour la fiche du prospect côté closers. */
export const LIBELLES_FICHE = {
  q1: { oui: "Oui", non: "Non, pas en entier" } as Record<string, string>,
  q2: Object.fromEntries(Q2.choix.map((c) => [c.valeur, c.libelle])) as Record<string, string>,
  q3: { oui: "Prêt(e) à dire Bismillah", hesite: "J'hésite encore", non: "Pas intéressé(e)" } as Record<string, string>,
  q4: { oui: "Oui, veut faire les causes", non: "Non, pas vraiment" } as Record<string, string>,
  q5: { oui: "Oui", non: "Non" } as Record<string, string>,
};

/** Où la personne s'est arrêtée, en clair, pour la fiche. */
export function etapeEnClair(etape: string | null | undefined): string {
  switch (etape) {
    case "coordonnees": return "Après ses coordonnées (aucune réponse)";
    case "q1": return "Question 1 (conférence en entier)";
    case "q1_message": return "Q1 « Non, pas en entier », pas revenu(e)";
    case "q2": return "Question 2 (motivations)";
    case "q3": return "Question 3 (rejoindre l'écosystème)";
    case "q4": return "Question 4 (faire les causes)";
    case "q5": return "Question 5 (investissement)";
    case "q5_message": return "Q5 « Non », pas revenu(e)";
    case "q6": return "Question 6 (budget)";
    case "q7": return "Question 7 (engagement)";
    case "agenda": return "Qualifié(e), n'a pas réservé de créneau";
    case "reserve": return "A réservé un créneau";
    case "fin_q3": return "A répondu « Non » à la Q3";
    case "fin_q4": return "A répondu « Non » à la Q4";
    case "fin_budget": return "Refus sur le budget";
    default: return "—";
  }
}
