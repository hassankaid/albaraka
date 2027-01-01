// E-mail envoyé 3 jours avant la fin d'un mois de Studio. Aucun accès réseau ici :
// testé par vitest (src/lib/studio/rappelRecharge.test.ts).
import { dateLongue, echapper, jourParis, prenomDe } from "../rappel-prelevement/email.ts";

export const LIEN_RECHARGE = "https://plateforme.albarakaecosysteme.com/studio/abonnement";

export function construireRappel(r: { nom: string | null; fin: string }) {
  const date = dateLongue(jourParis(new Date(r.fin)), false);
  const prenom = prenomDe(r.nom);
  const salut = prenom ? `Salamou ‘alaykoum ${prenom},` : "Salamou ‘alaykoum,";
  const sujet = `Ton Studio AL BARAKA se termine le ${date}`;
  const p1 = `Ton mois de Studio se termine le ${date}. Jusque-là, tu gardes tes 5 nouvelles vidéos par jour.`;
  const p2 = "Rien ne sera prélevé automatiquement. Si tu veux continuer, recharge un mois de plus pour 10 €. Si tu le fais maintenant, tu ne perds aucun jour : le nouveau mois s'ajoute à la suite.";
  const p3 = "Si tu ne recharges pas, tu repasses simplement en version gratuite, avec une vidéo par jour. Tes vidéos restent dans ton Studio.";

  const texte = [salut, "", p1, "", p2, "", `Recharger mon Studio : ${LIEN_RECHARGE}`, "", p3, "", "Wa salamou ‘alaykoum,", "L'équipe AL BARAKA"].join("\n");

  const OR = "#D4AF37";
  const P = (t: string) => `<p style="margin:0 0 16px 0;font-size:16px;line-height:1.7;color:#EDEDED;">${echapper(t)}</p>`;
  const html = `<!DOCTYPE html><html lang="fr"><head><meta charset="utf-8"/><meta name="viewport" content="width=device-width, initial-scale=1"/><title>${echapper(sujet)}</title></head>
<body style="margin:0;padding:0;background-color:#0A0A0A;font-family:Georgia,'Times New Roman',serif;color:#EDEDED;">
<span style="display:none!important;visibility:hidden;opacity:0;height:0;width:0;overflow:hidden;">Rien n'est prélevé automatiquement : tu recharges si tu veux continuer.</span>
<table width="100%" cellpadding="0" cellspacing="0" border="0" bgcolor="#0A0A0A"><tr><td align="center" style="padding:40px 16px;">
<table width="600" cellpadding="0" cellspacing="0" border="0" bgcolor="#141414" style="width:100%;max-width:600px;background-color:#141414;border:1px solid rgba(212,175,55,0.25);border-radius:12px;">
<tr><td align="center" style="padding:44px 32px 12px;"><h1 style="margin:0;font-size:30px;color:${OR};letter-spacing:6px;font-weight:normal;">AL BARAKA</h1></td></tr>
<tr><td style="padding:28px 40px 12px;">
<h2 style="margin:0 0 20px 0;font-size:21px;color:#EDEDED;font-weight:normal;">${echapper(salut)}</h2>
${P(p1)}
${P(p2)}
<p style="margin:26px 0;text-align:center;"><a href="${LIEN_RECHARGE}" style="display:inline-block;background-color:${OR};color:#0A0A0A;text-decoration:none;font-size:16px;padding:14px 28px;border-radius:8px;">Recharger mon Studio (10 €)</a></p>
${P(p3)}
<p style="margin:24px 0 6px 0;font-size:14px;color:#9A9A9A;">Wa salamou ‘alaykoum,</p>
<p style="margin:0 0 28px 0;font-size:14px;color:${OR};">L'équipe AL BARAKA</p>
</td></tr></table></td></tr></table></body></html>`;
  return { sujet, texte, html };
}
