// Assistant équipe — la bulle en bas à droite (demande de Sidali, 29/11/2026).
//
// Sabrina (et le CEO) pose une question en français sur l'équipe des setters ;
// le modèle choisit parmi quelques outils, chacun branché sur UNE fonction SQL
// de lecture (ae_*, migration 20261129220000_assistant_equipe.sql), appelée
// avec le jeton de la personne connectée : la base refuse tout autre profil.
// Aucun accès libre à la base, rien sur l'argent, aucune modification.
// Chaque appel au modèle est noté dans ia_consommations (« assistant_equipe »).
import { serve } from "https://deno.land/std@0.168.0/http/server.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2.49.4";
import { appelerIAOutils, IAIndisponible, utilisateurDe } from "../_shared/ia.ts";

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers":
    "authorization, x-client-info, apikey, content-type, x-supabase-client-platform, x-supabase-client-platform-version, x-supabase-client-runtime, x-supabase-client-runtime-version",
};
const json = (corps: unknown, status = 200) =>
  new Response(JSON.stringify(corps), { status, headers: { ...cors, "Content-Type": "application/json" } });

const MODELE = "anthropic/claude-sonnet-5.5";
const TOURS_MAX = 6; // allers-retours modèle ↔ outils par question
const APPELS_MAX_JOUR = 600; // garde-fou de dépense par personne et par jour

const STATUTS: Record<string, string> = {
  a_qualifier: "À qualifier", inscrit_conference: "Inscrit conférence", envoi_rediffusion: "Envoi rediffusion",
  pas_de_reponse_post_conference: "Pas de réponse post conférence", faux_numero: "Faux numéro",
  pas_de_reponse: "Pas de réponse", pas_qualifie: "Pas qualifié", a_relancer: "À relancer",
  rappel_demande: "Rappel demandé", follow_up: "Follow-up", perdu: "Perdu", call_booke: "Call booké",
  renvoi_pole_vente: "Renvoi Pôle Vente", close: "Close", dm_a_contacter: "À contacter (DM)",
  contact_dm1: "Contact DM1", relance_dm1: "Relance DM1", relance_dm2: "Relance DM2", perdu_definitif: "Perdu définitivement",
};
const ETIQUETTES: Record<string, string> = {
  pas_a_laise_avec_les_gens: "Pas à l'aise avec les gens", accent_prononce: "Accent prononcé",
  ne_parle_pas_bien_francais: "Ne parle pas bien français", sans_emploi: "Sans emploi", salarie: "Salarié",
  etudiant: "Étudiant", entrepreneur: "Entrepreneur", plus_de_55_ans: "+ de 55 ans", zero_budget: "Zéro budget",
  budget_a_venir: "Budget à venir", budget_qualifie: "Budget qualifié", pas_de_temps: "Pas de temps à consacrer",
  trop_mefiant: "Trop méfiant", non_musulman: "Non musulman",
};

const DATE = { type: "string", description: "Date au format AAAA-MM-JJ (jour de Paris)" };
const SETTER = { type: "string", description: "Identifiant (user_id) d'un membre de l'équipe, pris dans la liste de l'équipe" };
const OUTILS = [
  {
    type: "function",
    function: {
      name: "chiffres_setters",
      description:
        "Chiffres d'activité par personne sur une période (du … au …, inclus) : leads traités, relances faites, inscrits conférence, calls bookés, taux d'inscription, passés à relancer, pas de réponse, follow-up, envois rediffusion, perdus, pas qualifiés, faux numéros, notes, première et dernière action. Sans setter_id : toute l'équipe, y compris ceux qui n'ont rien fait (zéros).",
      parameters: { type: "object", properties: { du: DATE, au: DATE, setter_id: SETTER }, required: ["du", "au"] },
    },
  },
  {
    type: "function",
    function: {
      name: "portefeuilles",
      description:
        "Ce que chacun a en portefeuille AUJOURD'HUI (leads ouverts qui lui sont attribués) : répartition par statut, À qualifier, À qualifier sans action depuis 48 h, À relancer, À relancer sans action depuis 48 h, rappels demandés, follow-up arrivés à échéance, plus ancien lead sans action.",
      parameters: { type: "object", properties: { setter_id: SETTER } },
    },
  },
  {
    type: "function",
    function: {
      name: "liste_leads",
      description:
        "Liste de leads (nom, statut, à qui, attribué le, dernière action, étape de relance, follow-up, conférence, étiquettes, dernière note), du plus ancien sans action au plus récent. Sans statut : les leads ouverts. Filtre possible : sans action depuis X heures.",
      parameters: {
        type: "object",
        properties: {
          setter_id: SETTER,
          statut: { type: "string", enum: Object.keys(STATUTS) },
          sans_action_depuis_heures: { type: "integer", minimum: 1, maximum: 2000 },
          limite: { type: "integer", minimum: 1, maximum: 100 },
        },
      },
    },
  },
  {
    type: "function",
    function: {
      name: "journal_setter",
      description:
        "Les dernières actions d'une personne sur une période, avec l'heure (changements de statut, relances, notes, étiquettes), les plus récentes d'abord. Pour savoir ce qu'elle a fait, à quelle heure elle a commencé, ce qu'elle a noté.",
      parameters: {
        type: "object",
        properties: { setter_id: SETTER, du: DATE, au: DATE, limite: { type: "integer", minimum: 1, maximum: 200 } },
        required: ["setter_id", "du", "au"],
      },
    },
  },
  {
    type: "function",
    function: {
      name: "raisons_perdus",
      description:
        "Pourquoi des leads ont été passés en Perdu, Pas qualifié ou Faux numéro sur une période : nombre de leads, étiquettes posées (profil, budget…) et motifs écrits dans les notes.",
      parameters: { type: "object", properties: { du: DATE, au: DATE, setter_id: SETTER }, required: ["du", "au"] },
    },
  },
  {
    type: "function",
    function: {
      name: "evolution_par_jour",
      description: "Jour par jour et par personne : leads traités, inscrits, calls bookés, perdus ou pas qualifiés, relances faites.",
      parameters: { type: "object", properties: { du: DATE, au: DATE, setter_id: SETTER }, required: ["du", "au"] },
    },
  },
];

const RE_DATE = /^\d{4}-\d{2}-\d{2}$/;
const RE_UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const date = (v: unknown) => (typeof v === "string" && RE_DATE.test(v) ? v : null);
const uuid = (v: unknown) => (typeof v === "string" && RE_UUID.test(v) ? v : null);
const entier = (v: unknown) => (Number.isFinite(Number(v)) && v !== null && v !== "" ? Math.round(Number(v)) : null);

// Heures en clair, à l'heure de Paris (le modèle n'a pas à convertir l'UTC)
const fmtParis = new Intl.DateTimeFormat("fr-FR", {
  timeZone: "Europe/Paris", day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit",
});
const RE_ISO = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/;
// deno-lint-ignore no-explicit-any
function lisible(v: any): any {
  if (Array.isArray(v)) return v.map(lisible);
  if (v && typeof v === "object") {
    // deno-lint-ignore no-explicit-any
    const o: any = {};
    for (const [k, x] of Object.entries(v)) if (k !== "user_id") o[k] = lisible(x);
    if (v.user_id && !o.nom) o.user_id = v.user_id;
    return o;
  }
  if (typeof v === "string" && RE_ISO.test(v)) return fmtParis.format(new Date(v));
  return v;
}

// deno-lint-ignore no-explicit-any
async function executer(sb: any, nom: string, a: Record<string, unknown>) {
  let r;
  switch (nom) {
    case "chiffres_setters":
      r = await sb.rpc("ae_chiffres", { p_du: date(a.du), p_au: date(a.au), p_user: uuid(a.setter_id) });
      break;
    case "portefeuilles":
      r = await sb.rpc("ae_portefeuille", { p_user: uuid(a.setter_id) });
      break;
    case "liste_leads":
      r = await sb.rpc("ae_leads", {
        p_user: uuid(a.setter_id),
        p_statut: typeof a.statut === "string" && a.statut in STATUTS ? a.statut : null,
        p_sans_action_depuis_heures: entier(a.sans_action_depuis_heures),
        p_limite: entier(a.limite) ?? 30,
      });
      break;
    case "journal_setter":
      if (!uuid(a.setter_id)) return { erreur: "setter_id manquant ou invalide" };
      r = await sb.rpc("ae_journal", { p_user: uuid(a.setter_id), p_du: date(a.du), p_au: date(a.au), p_limite: entier(a.limite) ?? 60 });
      break;
    case "raisons_perdus":
      r = await sb.rpc("ae_raisons_perdus", { p_du: date(a.du), p_au: date(a.au), p_user: uuid(a.setter_id) });
      break;
    case "evolution_par_jour":
      r = await sb.rpc("ae_par_jour", { p_du: date(a.du), p_au: date(a.au), p_user: uuid(a.setter_id) });
      break;
    default:
      return { erreur: `outil inconnu : ${nom}` };
  }
  if (r.error) {
    console.error(`[assistant-equipe] ${nom}`, r.error.message);
    return { erreur: "lecture impossible", detail: r.error.message };
  }
  const lignes = lisible(r.data ?? []);
  return { lignes: Array.isArray(lignes) ? lignes.length : 0, resultat: lignes };
}

// deno-lint-ignore no-explicit-any
function texteDe(c: any): string {
  if (typeof c === "string") return c.trim();
  // deno-lint-ignore no-explicit-any
  if (Array.isArray(c)) return c.map((b: any) => (typeof b === "string" ? b : b?.text ?? "")).join("").trim();
  return "";
}

const titre = (s: string) => s.toLowerCase().replace(/(^|[\s'’-])(\p{L})/gu, (_m, a, b) => a + b.toUpperCase());

function contexte(prenomNom: string, role: string, equipe: Array<Record<string, unknown>>) {
  const maintenant = new Date();
  const jour = new Intl.DateTimeFormat("fr-FR", { timeZone: "Europe/Paris", weekday: "long", day: "2-digit", month: "2-digit", year: "numeric" }).format(maintenant);
  const heure = new Intl.DateTimeFormat("fr-FR", { timeZone: "Europe/Paris", hour: "2-digit", minute: "2-digit" }).format(maintenant);
  const iso = new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Paris" }).format(maintenant); // AAAA-MM-JJ
  // Conférence : le dimanche à 11 h (heure de Paris). Semaine de conférence = du
  // dimanche de la dernière conférence au dimanche de la suivante.
  const d = new Date(`${iso}T12:00:00Z`);
  const dow = d.getUTCDay();
  const h = Number(heure.slice(0, 2));
  const prochaine = new Date(d);
  prochaine.setUTCDate(d.getUTCDate() + (dow === 0 ? (h < 11 ? 0 : 7) : 7 - dow));
  const derniere = new Date(prochaine);
  derniere.setUTCDate(prochaine.getUTCDate() - 7);
  // « Cette semaine » : du dimanche de la dernière conférence à aujourd'hui. Le
  // dimanche, c'est la semaine qui se termine avec la conférence du jour (sinon
  // « cette semaine » ne couvrirait que quelques heures).
  const debutSemaine = new Date(d);
  debutSemaine.setUTCDate(d.getUTCDate() - (dow === 0 ? 7 : dow));
  const f = (x: Date) => x.toISOString().slice(0, 10);
  const jourMoins = (x: Date, n: number) => new Date(x.getTime() - n * 864e5);
  const lignes = equipe
    .map((m) =>
      `- ${titre(String(m.nom))} · id ${m.user_id} · ${m.role === "ceo" ? "CEO" : m.setter_dm ? "Setter DM" : m.role === "apporteur" ? "apporteur" : "collaborateur"}` +
      `${m.peut_attribuer ? " · attribue les leads" : ""} · ${m.leads_a_traiter} leads à traiter` +
      ` (${m.leads_en_portefeuille} ouverts${Number(m.calls_bookes) ? `, dont ${m.calls_bookes} Call booké : closer` : ""})` +
      ` · dernière action ${m.derniere_action ? fmtParis.format(new Date(String(m.derniere_action))) : "jamais"}`
    )
    .join("\n");
  return `# CONTEXTE DU MOMENT
- Tu parles à ${titre(prenomNom)} (${role === "ceo" ? "CEO" : "responsable de l'équipe, elle attribue les leads"}).
- Nous sommes ${jour}, il est ${heure} (heure de Paris). Aujourd'hui = ${iso}.
- Dernière conférence : dimanche ${f(derniere)}. Prochaine conférence : dimanche ${f(prochaine)}.
- « Cette semaine » (semaine de conférence) = du ${f(debutSemaine)} au ${iso} inclus. « La semaine dernière » = du ${f(jourMoins(debutSemaine, 7))} au ${f(jourMoins(debutSemaine, 1))}. « Hier » = ${f(jourMoins(d, 1))}. « Ce matin » = aujourd'hui (précise l'heure de la première action si utile).
- Une semaine qui commence un dimanche compte aussi ce dimanche-là : dis-le si tu compares des semaines.

# L'ÉQUIPE (membres actifs)
${lignes}`;
}

const SYSTEME = `Tu es l'Assistant équipe de la plateforme AL BARAKA : un assistant de pilotage pour la responsable de l'équipe des setters (Sabrina) et le CEO (Sidali). Ton but : lui donner en quelques secondes les chiffres fiables dont elle a besoin pour manager les setters au quotidien, et l'aider à décider quoi faire.

# RÈGLES ABSOLUES
- Tout chiffre vient d'un outil. Tu n'inventes JAMAIS un chiffre, un nom ou une tendance. Si l'outil ne donne pas l'information, dis-le simplement.
- Tu ne fais que lire. Tu ne peux rien modifier (attribuer, changer un statut, recycler…). Si on te le demande, explique où le faire dans la plateforme (page Leads).
- Tu n'as accès à aucun montant : ni chiffre d'affaires, ni commission, ni paiement. Si on te le demande, dis que ce n'est pas dans ton périmètre.
- Pas de téléphone ni d'e-mail des leads : tu n'en as pas.
- Si un prénom correspond à plusieurs personnes de l'équipe, demande laquelle (ou donne les deux).
- Appelle plusieurs outils si nécessaire (par exemple : chiffres de la semaine + portefeuilles pour un point complet).

# DÉFINITIONS (à respecter et à rappeler si on te le demande)
- Lead traité : le setter a changé son statut depuis À qualifier, À relancer, Pas de réponse (ou un statut DM), ou a fait une relance. C'est la même règle que les « appelés » du tableau Équipe du CEO.
- Les actions comptent pour la personne qui les a faites ; le portefeuille, pour la personne qui a le lead aujourd'hui.
- Taux d'inscription = (inscrits conférence + calls bookés) ÷ leads traités, sur la même période.
- « Sans action depuis 48 h » : aucun changement de statut, relance ni note depuis 48 h (ou depuis l'attribution). Dis « sans action depuis 48 h », jamais « en retard » (il n'existe pas de délai officiel de relance).
- Les leads « Call booké » sont chez les closers (Hedi, Sabrina) : ce n'est pas du travail en attente des setters. Pour juger la charge d'un setter, regarde ses « leads à traiter » (À qualifier, À relancer, Pas de réponse, Rappel demandé), pas ses leads ouverts.
- Sabrina et Sidali apparaissent dans les données (ils traitent aussi des leads et en attribuent) : dans un classement « des setters », présente-les à part.
- Les jours sont en heure de Paris. Une période se donne en dates, du … au …, incluses.

# STATUTS
${Object.entries(STATUTS).map(([k, v]) => `${k} = ${v}`).join(" · ")}

# ÉTIQUETTES DES LEADS
${Object.entries(ETIQUETTES).map(([k, v]) => `${k} = ${v}`).join(" · ")}

# FORMAT DE RÉPONSE
- En français, ton simple et direct, tutoiement. Pas de jargon technique (jamais « RPC », « base de données », « outil », « requête »).
- Commence par la réponse en une phrase, avec la période utilisée (ex. « Aujourd'hui (dimanche 29/11) : … »).
- Puis le détail en liste à puces courte, une personne par ligne, chiffres en **gras**. N'utilise PAS de tableau (il ne s'affiche pas).
- Noms en casse normale : « Adil Damdam », pas « ADIL DAMDAM ». Statuts avec leur libellé (« À relancer »), jamais le code.
- Termine, quand c'est utile, par « 👉 À faire » avec 1 à 3 actions de management concrètes tirées des chiffres (qui relancer, quel portefeuille rééquilibrer, quel setter féliciter).
- Court : 12 lignes maximum, sauf si on te demande une liste.`;

serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (req.method !== "POST") return json({ error: "methode" }, 405);

  const userId = await utilisateurDe(req);
  if (!userId) return json({ error: "non_connecte" }, 401);

  const sb = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_ANON_KEY")!, {
    global: { headers: { Authorization: req.headers.get("Authorization")! } },
  });
  const { data: equipe, error: refus } = await sb.rpc("ae_equipe");
  if (refus) return json({ error: "reserve", message: "L'assistant équipe est réservé à Sidali et Sabrina." }, 403);

  let corps: { messages?: Array<{ role: string; content: string }> };
  try {
    corps = await req.json();
  } catch {
    return json({ error: "corps" }, 400);
  }
  const historique = (corps.messages ?? [])
    .filter((m) => (m.role === "user" || m.role === "assistant") && typeof m.content === "string" && m.content.trim())
    .slice(-12)
    .map((m) => ({ role: m.role, content: m.content.slice(0, 4000) }));
  if (!historique.length || historique[historique.length - 1].role !== "user") return json({ error: "question" }, 400);

  // Garde-fou de dépense
  const admin = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);
  const minuitParis = new Date(`${new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Paris" }).format(new Date())}T00:00:00+01:00`);
  const { count } = await admin.from("ia_consommations").select("id", { count: "exact", head: true })
    .eq("user_id", userId).eq("fonctionnalite", "assistant_equipe").gte("cree_le", minuitParis.toISOString());
  if ((count ?? 0) >= APPELS_MAX_JOUR) {
    return json({ error: "limite", message: "Limite du jour atteinte. Réessaie demain." }, 429);
  }

  const moi = (equipe as Array<Record<string, unknown>>).find((m) => m.user_id === userId);
  const { data: profil } = await admin.from("profiles").select("full_name, role").eq("id", userId).maybeSingle();
  const messages: unknown[] = [
    {
      role: "system",
      content: [
        { type: "text", text: SYSTEME, cache_control: { type: "ephemeral" } },
        { type: "text", text: contexte(String(moi?.nom ?? profil?.full_name ?? ""), String(profil?.role ?? ""), equipe as Array<Record<string, unknown>>) },
      ],
    },
    ...historique,
  ];

  const utilises: string[] = [];
  let relance = false;
  try {
    for (let tour = 0; tour < TOURS_MAX; tour++) {
      const dernier = tour === TOURS_MAX - 1;
      const { message, fin } = await appelerIAOutils({
        fonctionnalite: "assistant_equipe",
        userId,
        messages,
        outils: OUTILS,
        maxTokens: 2500,
        modele: MODELE,
        reference: historique[historique.length - 1].content.slice(0, 120),
        sansOutil: dernier,
      });
      const appels = dernier ? [] : (message.tool_calls ?? []);
      if (!appels.length) {
        const texte = texteDe(message.content);
        if (texte) return json({ reponse: texte, outils: utilises });
        // Réponse vide (arrivé au bout, ou le modèle s'est arrêté après les outils) :
        // on lui redemande une fois de répondre avec ce qu'il a déjà lu.
        console.error("[assistant-equipe] réponse vide", fin, JSON.stringify(message).slice(0, 400));
        if (!relance && !dernier) {
          relance = true;
          messages.push({ role: "user", content: "Donne maintenant ta réponse à ma question, à partir des chiffres que tu as obtenus. Sois concis." });
          continue;
        }
        return json({ reponse: "Je n'ai pas réussi à formuler la réponse. Peux-tu reformuler ou découper la question ?", outils: utilises, fin });
      }
      messages.push({ role: "assistant", content: message.content ?? "", tool_calls: appels });
      for (const appel of appels) {
        let args: Record<string, unknown> = {};
        try {
          args = JSON.parse(appel.function?.arguments || "{}");
        } catch { /* arguments illisibles : l'outil répondra par une erreur */ }
        utilises.push(appel.function?.name);
        const res = await executer(sb, appel.function?.name, args);
        messages.push({ role: "tool", tool_call_id: appel.id, content: JSON.stringify(res).slice(0, 30000) });
      }
    }
    return json({ reponse: "La question demande trop d'étapes. Peux-tu la découper en plus petites questions ?", outils: utilises });
  } catch (e) {
    if (e instanceof IAIndisponible) {
      return json({ error: "ia", message: "L'assistant est momentanément indisponible (crédit IA). Préviens Hassan." }, 503);
    }
    console.error("[assistant-equipe]", e);
    return json({ error: "erreur", message: "Une erreur est survenue. Réessaie dans un instant." }, 500);
  }
});
