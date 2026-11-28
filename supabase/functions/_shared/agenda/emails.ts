// ─────────────────────────────────────────────────────────────────────────
// Moteur de rendez-vous : e-mails et invitations agenda (28/11/2026).
//
// Au même niveau que Calendly (qui n'envoyait que la confirmation, le
// déplacement et l'annulation ; aucun rappel n'était activé) :
//   - au PROSPECT : confirmation, déplacement, annulation, avec l'invitation
//     .ics (même UID d'un bout à l'autre : l'événement de son agenda se met à
//     jour au lieu de se dédoubler) et le lien « déplacer / annuler ».
//     Réponse (Reply-To) = l'hôte du rendez-vous, comme chez Qamar.
//   - à l'HÔTE : nouveau rendez-vous, déplacé, annulé, avec l'invitation .ics
//     (utile s'il n'a pas connecté son agenda) ; réponse = le prospect.
// Expéditeur : « Al Baraka <rdv@albarakaecosysteme.com> » (domaine authentifié
// chez Resend).
// ─────────────────────────────────────────────────────────────────────────
import type { SupabaseClient } from "https://esm.sh/@supabase/supabase-js@2";
import type { Evenement, Hote } from "./disponibilites.ts";

export const EXPEDITEUR = "Al Baraka <rdv@albarakaecosysteme.com>";
const PLATEFORME = "https://plateforme.albarakaecosysteme.com";

export type RdvEmail = {
  id: string; debut: string; fin: string; statut: string; prenom: string; nom: string | null; email: string;
  telephone: string | null; fuseau_prospect: string | null; jeton_gestion: string; jeton_reservation?: string | null;
  uid_ics: string; sequence_ics: number; call_id?: string | null; visio_url?: string | null; externe_event_id?: string | null;
};
export type Changement = "cree" | "decale" | "annule";

const echap = (s: string) => s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]!));

export function quand(iso: string, fuseau: string) {
  const d = new Date(iso);
  const jour = new Intl.DateTimeFormat("fr-FR", { timeZone: fuseau, weekday: "long", day: "numeric", month: "long" }).format(d);
  const heure = new Intl.DateTimeFormat("fr-FR", { timeZone: fuseau, hour: "2-digit", minute: "2-digit" }).format(d);
  return { jour, heure, texte: `${jour} à ${heure}` };
}

// ── Invitation .ics (RFC 5545) ───────────────────────────────────────────
const dt = (iso: string) => new Date(iso).toISOString().replace(/[-:]/g, "").replace(/\.\d{3}/, "");
const txt = (s: string) => s.replace(/\\/g, "\\\\").replace(/;/g, "\\;").replace(/,/g, "\\,").replace(/\r?\n/g, "\\n");
/** Plie les lignes à 75 octets comme l'exige la norme. */
function plier(ligne: string): string {
  const octets = new TextEncoder().encode(ligne);
  if (octets.length <= 75) return ligne;
  const morceaux: string[] = [];
  let cur = "";
  for (const ch of ligne) {
    if (new TextEncoder().encode(cur + ch).length > (morceaux.length ? 74 : 75)) { morceaux.push(cur); cur = ""; }
    cur += ch;
  }
  morceaux.push(cur);
  return morceaux.join("\r\n ");
}

export function ics(p: {
  methode: "REQUEST" | "CANCEL"; uid: string; sequence: number; debut: string; fin: string; titre: string;
  description: string; lieu?: string | null; invite: { nom: string; email: string };
}): string {
  const lignes = [
    "BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//Al Baraka//Moteur de rendez-vous//FR", "CALSCALE:GREGORIAN", `METHOD:${p.methode}`,
    "BEGIN:VEVENT",
    `UID:${p.uid}`, `SEQUENCE:${p.sequence}`, `DTSTAMP:${dt(new Date().toISOString())}`,
    `DTSTART:${dt(p.debut)}`, `DTEND:${dt(p.fin)}`,
    `SUMMARY:${txt(p.titre)}`, `DESCRIPTION:${txt(p.description)}`,
    ...(p.lieu ? [`LOCATION:${txt(p.lieu)}`] : []),
    `ORGANIZER;CN=Al Baraka:mailto:rdv@albarakaecosysteme.com`,
    `ATTENDEE;CN=${txt(p.invite.nom)};ROLE=REQ-PARTICIPANT;PARTSTAT=ACCEPTED;RSVP=FALSE:mailto:${p.invite.email}`,
    `STATUS:${p.methode === "CANCEL" ? "CANCELLED" : "CONFIRMED"}`,
    ...(p.methode === "REQUEST" ? ["BEGIN:VALARM", "ACTION:DISPLAY", "DESCRIPTION:Rendez-vous Al Baraka", "TRIGGER:-PT15M", "END:VALARM"] : []),
    "END:VEVENT", "END:VCALENDAR",
  ];
  return lignes.map(plier).join("\r\n") + "\r\n";
}

// ── Mise en page ─────────────────────────────────────────────────────────
function gabarit(titre: string, corps: string, bouton?: { texte: string; lien: string }, pied?: string) {
  return `<!doctype html><html lang="fr"><body style="margin:0;background:#F4F1EA;font-family:Arial,Helvetica,sans-serif;color:#1A1206">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#F4F1EA;padding:28px 12px"><tr><td align="center">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:560px;background:#FFFFFF;border-radius:16px;overflow:hidden">
<tr><td style="background:#0A0A0A;padding:22px 28px;color:#C9A04E;font-size:13px;letter-spacing:4px;font-weight:bold">AL BARAKA</td></tr>
<tr><td style="padding:28px">
<h1 style="margin:0 0 16px;font-size:22px;line-height:1.3">${titre}</h1>
${corps}
${bouton ? `<p style="margin:26px 0 8px"><a href="${bouton.lien}" style="display:inline-block;background:#C9A04E;color:#1A1206;text-decoration:none;font-weight:bold;padding:13px 22px;border-radius:999px">${bouton.texte}</a></p>` : ""}
${pied ? `<p style="margin:22px 0 0;font-size:13px;color:#6B6152;line-height:1.5">${pied}</p>` : ""}
</td></tr></table></td></tr></table></body></html>`;
}

function encadre(lignes: [string, string][]) {
  return `<table role="presentation" cellpadding="0" cellspacing="0" style="width:100%;background:#FBF8F1;border:1px solid #EADFC8;border-radius:12px">
${lignes.map(([k, v]) => `<tr><td style="padding:10px 14px;font-size:13px;color:#6B6152;width:110px;vertical-align:top">${k}</td><td style="padding:10px 14px;font-size:15px;font-weight:bold">${v}</td></tr>`).join("")}
</table>`;
}

function lieuProspect(ev: Evenement, rdv: RdvEmail) {
  if (ev.lieu_type === "telephone") return rdv.telephone ? `On t'appelle au ${echap(rdv.telephone)}` : "Par téléphone";
  const lien = rdv.visio_url ?? ev.lieu_detail;
  if (ev.lieu_type === "zoom") return lien ? `Visio Zoom : <a href="${echap(lien)}">rejoindre la réunion</a>` : "Visio Zoom (le lien t'est envoyé avant le rendez-vous)";
  return ev.lieu_detail ? echap(ev.lieu_detail) : "—";
}

// ── Envoi ────────────────────────────────────────────────────────────────
async function envoyer(m: { a: string; objet: string; html: string; repondreA?: string | null; ics?: { contenu: string; methode: string } }) {
  const cle = Deno.env.get("RESEND_API_KEY");
  if (!cle) throw new Error("RESEND_API_KEY absente");
  const corps: Record<string, unknown> = { from: EXPEDITEUR, to: [m.a], subject: m.objet, html: m.html };
  if (m.repondreA) corps.reply_to = m.repondreA;
  if (m.ics) {
    corps.attachments = [{
      filename: m.ics.methode === "CANCEL" ? "annulation.ics" : "invitation.ics",
      content: btoa(String.fromCharCode(...new TextEncoder().encode(m.ics.contenu))),
      content_type: `text/calendar; charset=utf-8; method=${m.ics.methode}`,
    }];
  }
  const r = await fetch("https://api.resend.com/emails", {
    method: "POST",
    headers: { Authorization: `Bearer ${cle}`, "Content-Type": "application/json" },
    body: JSON.stringify(corps),
  });
  const d = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(`Resend ${r.status} : ${d?.message ?? ""}`);
  return d?.id as string | undefined;
}

/** E-mails d'un changement : prospect puis hôte. Chaque envoi est journalisé ; un échec n'empêche pas l'autre. */
export async function suiteEmails(
  db: SupabaseClient, quoi: Changement, rdv: RdvEmail, ev: Evenement, hote: Hote, ancien?: RdvEmail,
  opts: { seulementHote?: boolean; seulementProspect?: boolean } = {},
) {
  const seq = Math.max(rdv.sequence_ics, ancien?.sequence_ics ?? 0) + 1;
  await db.from("agenda_rdv").update({ sequence_ics: seq }).eq("id", rdv.id);
  const fp = rdv.fuseau_prospect || "Europe/Paris";
  const fh = hote.fuseau || "Europe/Paris";
  const qp = quand(rdv.debut, fp), qh = quand(rdv.debut, fh);
  const qui = [rdv.prenom, rdv.nom].filter(Boolean).join(" ");
  const gestion = `${PLATEFORME}/rendez-vous/${rdv.jeton_gestion}`;
  const reprendre = `${PLATEFORME}/reserver/${ev.cle}${rdv.jeton_reservation ? `?jeton=${rdv.jeton_reservation}` : ""}`;
  const methode = quoi === "annule" ? "CANCEL" : "REQUEST";
  const visio = rdv.visio_url ?? (ev.lieu_type === "zoom" ? ev.lieu_detail : null);
  const descProspect = `${ev.nom} avec ${hote.nom_affiche}.\n${ev.lieu_type === "telephone" ? `On t'appelle au ${rdv.telephone ?? "numéro indiqué"}.` : visio ? `Visio Zoom : ${visio}` : ""}\nDéplacer ou annuler : ${gestion}`;
  const icsProspect = ics({ methode, uid: rdv.uid_ics, sequence: seq, debut: rdv.debut, fin: rdv.fin, titre: `${ev.nom} · Al Baraka`, description: descProspect, lieu: visio, invite: { nom: qui, email: rdv.email } });
  const icsHote = ics({
    methode, uid: `hote-${rdv.uid_ics}`, sequence: seq, debut: rdv.debut, fin: rdv.fin, titre: `${ev.nom} · ${qui}`,
    description: `Téléphone : ${rdv.telephone ?? "—"}\nE-mail : ${rdv.email}${visio ? `\nVisio Zoom : ${visio}` : ""}`, lieu: ev.lieu_type === "telephone" ? rdv.telephone : visio,
    invite: { nom: hote.nom_affiche, email: hote.email_reponse },
  });

  const prenom = echap(rdv.prenom);
  const details = encadre([["Quand", `${echap(qp.texte)}`], ["Durée", `${ev.duree_min} min`], ["Où", lieuProspect(ev, rdv)], ["Avec", echap(hote.nom_affiche)]]);
  const prospect = {
    cree: {
      objet: `Ton rendez-vous est confirmé — ${qp.texte}`,
      html: gabarit(`C'est confirmé, ${prenom} !`, `<p style="font-size:15px;line-height:1.6;margin:0 0 16px">Ton rendez-vous « ${echap(ev.nom)} » est bien réservé.</p>${details}<p style="font-size:14px;color:#6B6152;margin:14px 0 0">Heure affichée à ton heure locale. L'invitation jointe l'ajoute à ton agenda.</p>`,
        { texte: "Déplacer ou annuler", lien: gestion }, "Un empêchement ? Préviens-nous en déplaçant ton rendez-vous plutôt que de le manquer. Tu peux aussi répondre directement à cet e-mail."),
    },
    decale: {
      objet: `Ton rendez-vous a été déplacé — ${qp.texte}`,
      html: gabarit(`C'est noté, ${prenom}`, `<p style="font-size:15px;line-height:1.6;margin:0 0 16px">Ton rendez-vous « ${echap(ev.nom)} » a bien été déplacé.</p>${details}`,
        { texte: "Déplacer ou annuler", lien: gestion }, "L'invitation jointe met à jour ton agenda."),
    },
    annule: {
      objet: "Ton rendez-vous a bien été annulé",
      html: gabarit(`Rendez-vous annulé`, `<p style="font-size:15px;line-height:1.6;margin:0">Bonjour ${prenom}, ton rendez-vous « ${echap(ev.nom)} » du ${echap(qp.texte)} est annulé.</p>`,
        { texte: "Reprendre un rendez-vous", lien: reprendre }),
    },
  }[quoi];

  const fiche = rdv.call_id ? `${PLATEFORME}/calls?call=${rdv.call_id}` : `${PLATEFORME}/calls`;
  const detailsHote = encadre([
    ["Quand", echap(qh.texte)], ["Prospect", echap(qui)], ["Téléphone", echap(rdv.telephone ?? "—")], ["E-mail", echap(rdv.email)], ["Agenda", echap(ev.nom)],
    ...(visio ? [["Visio", `<a href="${echap(visio)}">rejoindre la réunion Zoom</a>`] as [string, string]] : []),
  ]);
  const hoteMail = {
    cree: { objet: `Nouveau RDV : ${qui} — ${qh.texte}`, html: gabarit("Nouveau rendez-vous", detailsHote, { texte: "Ouvrir dans la plateforme", lien: fiche }) },
    decale: {
      objet: `RDV déplacé : ${qui} — ${qh.texte}`,
      html: gabarit("Rendez-vous déplacé", `${ancien ? `<p style="font-size:14px;color:#6B6152;margin:0 0 12px">Ancien créneau : ${echap(quand(ancien.debut, fh).texte)}</p>` : ""}${detailsHote}`, { texte: "Ouvrir dans la plateforme", lien: fiche }),
    },
    annule: { objet: `RDV annulé : ${qui} — ${qh.texte}`, html: gabarit("Rendez-vous annulé", detailsHote, { texte: "Ouvrir dans la plateforme", lien: fiche }) },
  }[quoi];

  const envois: [string, () => Promise<string | undefined>][] = [];
  if (!opts.seulementHote) envois.push(["prospect", () => envoyer({ a: rdv.email, objet: prospect.objet, html: prospect.html, repondreA: hote.email_reponse, ics: { contenu: icsProspect, methode } })]);
  // Hôte dont l'agenda Google / Outlook est relié : l'événement y est déjà écrit
  // (et déplacé / supprimé) par le moteur. Joindre aussi l'invitation .ics le
  // ferait apparaître EN DOUBLE (Gmail ajoute seul les invitations reçues,
  // constaté au test du 28/11). Sans agenda relié, l'.ics reste son seul moyen.
  const agendaRelie = !!rdv.externe_event_id;
  if (!opts.seulementProspect) envois.push(["hote", () => envoyer({ a: hote.email_reponse, objet: hoteMail.objet, html: hoteMail.html, repondreA: rdv.email, ics: agendaRelie ? undefined : { contenu: icsHote, methode } })]);
  for (const [qui_, f] of envois) {
    try {
      const id = await f();
      await db.from("agenda_journal").insert({ rdv_id: rdv.id, type: `email_${qui_}_${quoi}`, details: { resend_id: id ?? null } });
    } catch (e) {
      await db.from("agenda_journal").insert({ rdv_id: rdv.id, type: `email_${qui_}_${quoi}_erreur`, details: { message: String((e as Error)?.message ?? e) } });
    }
  }
}
