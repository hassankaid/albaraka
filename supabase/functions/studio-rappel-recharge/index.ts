// studio-rappel-recharge : e-mail 3 jours avant la fin d'un mois de Studio (01/2027).
// Le Studio ne se renouvelle plus tout seul : sans ce rappel, l'élève perdrait ses
// 5 vidéos par jour sans avoir été prévenu.
//
// POST { mode }   en-tête `x-jeton-interne` obligatoire (secrets_internes.studio_rappel)
//   apercu : la liste, adresses masquées. N'envoie rien.
//   test   : { to } reçoit un exemple, objet préfixé [TEST].
//   envoi  : envoie et note rappel_le (appelé par pg_cron à 10 h, heure de Paris).
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import { appelInterne, refusInterne } from "../_shared/jeton_interne.ts";
import { masquer } from "../rappel-prelevement/email.ts";
import { construireRappel } from "./email.ts";

const FROM = "AL BARAKA <noreply@albarakaecosysteme.com>";
const REPLY_TO = ["sidali@albarakaecosysteme.com"];
const json = (d: unknown, status = 200) =>
  new Response(JSON.stringify(d), { status, headers: { "Content-Type": "application/json" } });

Deno.serve(async (req) => {
  if (req.method !== "POST") return json({ error: "method_not_allowed" }, 405);
  const admin = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, { auth: { persistSession: false } });
  if (!(await appelInterne(admin, req, "studio_rappel"))) return refusInterne();

  const corps = await req.json().catch(() => ({}));
  const mode = corps?.mode ?? "apercu";
  const resend = Deno.env.get("RESEND_API_KEY");
  if (!resend) return json({ error: "RESEND_API_KEY manquante" }, 500);

  const envoyer = async (to: string, r: { nom: string | null; fin: string }, cle: string, prefixe = "") => {
    const { sujet, texte, html } = construireRappel(r);
    const rep = await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: { Authorization: `Bearer ${resend}`, "Content-Type": "application/json", "Idempotency-Key": cle },
      body: JSON.stringify({ from: FROM, to: [to], reply_to: REPLY_TO, subject: prefixe + sujet, html, text: texte }),
    });
    if (!rep.ok) throw new Error(`Resend ${rep.status} : ${(await rep.text()).slice(0, 200)}`);
  };

  if (mode === "test") {
    const to = String(corps?.to ?? "");
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(to)) return json({ error: "adresse_invalide" }, 400);
    await envoyer(to, { nom: "Yasmine", fin: new Date(Date.now() + 3 * 86400_000).toISOString() }, crypto.randomUUID(), "[TEST] ");
    return json({ ok: true });
  }

  const { data, error } = await admin.rpc("studio_recharges_a_rappeler");
  if (error) return json({ error: error.message }, 500);
  const liste = (data ?? []) as { origine: "recharge" | "abonnement"; id: string; email: string | null; nom: string | null; fin: string }[];
  if (mode === "apercu") return json({ a_envoyer: liste.map((r) => ({ origine: r.origine, email: masquer(r.email ?? ""), fin: r.fin })) });
  if (mode !== "envoi") return json({ error: "mode_inconnu" }, 400);

  const bilan = { envoyes: 0, erreurs: 0 };
  for (const r of liste) {
    try {
      if (!r.email) throw new Error("élève sans adresse");
      await envoyer(r.email, r, `studio-${r.origine}-${r.id}-${r.fin.slice(0, 10)}`);
      const { error: e } = r.origine === "recharge"
        ? await admin.from("studio_recharges").update({ rappel_le: new Date().toISOString() }).eq("id", r.id)
        : await admin.from("studio_abonnements").update({ rappel_le: new Date().toISOString() }).eq("user_id", r.id);
      if (e) throw new Error(e.message);
      bilan.envoyes++;
    } catch (e) {
      bilan.erreurs++;
      console.error("[studio-rappel-recharge]", r.id, e);
    }
  }
  console.log("[studio-rappel-recharge]", JSON.stringify(bilan));
  return json(bilan);
});
