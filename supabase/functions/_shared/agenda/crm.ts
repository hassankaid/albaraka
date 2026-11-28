// ─────────────────────────────────────────────────────────────────────────
// Moteur de rendez-vous : le CRM, exactement comme webhook-calendly (28/11/2026).
//
// Même enchaînement que processCalendlyPayload, pour que dashboards, lead
// scoring, follow-up, onglet Équipe et funnel /rdv ne voient aucune différence :
//   - find_or_create_contact (e-mail, téléphone, nom) ;
//   - lead : le plus récent non converti du contact ; site vitrine : la fiche
//     « site_vitrine » ouverte, sinon une nouvelle (titulaire = l'hôte) ;
//   - call « planifie » (event_type de l'agenda, assigned_to = l'hôte,
//     rescheduled_from = dernier call annulé du contact), identifié
//     calendly_event_id = « agenda:<id du rendez-vous> » ;
//     les déclencheurs de la table calls font le reste (date de conférence,
//     lead, rapprochement funnel /rdv) ;
//   - annulation : call « annule » et lead remis « contacte » ;
//   - déplacement : comme Calendly (annulation de l'ancien call + nouveau call
//     rattaché par rescheduled_from) ;
//   - coaching individuel : coaching_reservations (payé par le jeton du lien de
//     paiement), jamais de call.
// ─────────────────────────────────────────────────────────────────────────
import type { SupabaseClient } from "https://esm.sh/@supabase/supabase-js@2";
import type { Evenement, Hote } from "./disponibilites.ts";

export type RdvCrm = {
  id: string; debut: string; fin: string; prenom: string; nom: string | null; email: string; telephone: string | null;
  suivi: Record<string, unknown>; contact_id: string | null; lead_id: string | null; call_id: string | null;
  jeton_reservation: string | null; hote_id: string;
};
export type Changement = "cree" | "decale" | "annule";

const SITE_VITRINE = "site_vitrine";
const COACHING = "coaching_individuel";
const ref = (rdvId: string) => `agenda:${rdvId}`;
const minutes = (r: RdvCrm) => Math.round((Date.parse(r.fin) - Date.parse(r.debut)) / 60000);
const nomComplet = (r: RdvCrm) => [r.prenom, r.nom].filter(Boolean).join(" ");

async function contact(db: SupabaseClient, r: RdvCrm): Promise<string> {
  if (r.contact_id) return r.contact_id;
  const { data, error } = await db.rpc("find_or_create_contact", { p_email: r.email, p_phone: r.telephone, p_full_name: nomComplet(r) });
  if (error || !data) throw new Error(`find_or_create_contact : ${error?.message ?? "null"}`);
  return data as string;
}

async function annulerCall(db: SupabaseClient, rdvId: string, motif: string | null, par: string) {
  const { data: call } = await db.from("calls")
    .update({ status: "annule", canceled_at: new Date().toISOString(), canceled_by: par, cancellation_reason: motif })
    .eq("calendly_event_id", ref(rdvId)).neq("status", "annule").select("id, lead_id").maybeSingle();
  if (call?.lead_id) await db.from("leads").update({ status: "contacte" }).eq("id", call.lead_id);
  return call?.id as string | undefined;
}

async function coaching(db: SupabaseClient, quoi: Changement, r: RdvCrm, contactId: string, ancien?: RdvCrm) {
  if (quoi === "annule") {
    await db.from("coaching_reservations").update({ statut: "annule", annule_le: new Date().toISOString() }).eq("calendly_event_uri", ref(r.id));
    return;
  }
  if (quoi === "decale" && ancien) {
    const { data } = await db.from("coaching_reservations").update({ calendly_event_uri: ref(r.id), scheduled_at: r.debut, coach_id: r.hote_id })
      .eq("calendly_event_uri", ref(ancien.id)).select("id").maybeSingle();
    if (data) return;
  }
  type Paiement = { id: string; sale_id: string; offre_coaching: string };
  let paiement: Paiement | null = null;
  if (r.jeton_reservation) {
    const { data } = await db.from("payment_links").select("id, sale_id, offre_coaching").eq("token", r.jeton_reservation).maybeSingle();
    paiement = (data as Paiement | null) ?? null;
  }
  const { error } = await db.from("coaching_reservations").upsert({
    calendly_event_uri: ref(r.id),
    offre_coaching: paiement?.offre_coaching ?? "coaching-individuel",
    payment_link_id: paiement?.id ?? null,
    sale_id: paiement?.sale_id ?? null,
    contact_id: contactId,
    coach_id: r.hote_id,
    invitee_nom: nomComplet(r),
    invitee_email: r.email,
    scheduled_at: r.debut,
    statut: "planifie",
    paye: !!paiement,
  }, { onConflict: "calendly_event_uri" });
  if (error) throw new Error(`coaching_reservations : ${error.message}`);
}

export async function suiteCrm(db: SupabaseClient, quoi: Changement, r: RdvCrm, ev: Evenement, hote: Hote, ancien?: RdvCrm) {
  const contactId = await contact(db, r);

  if (ev.event_type === COACHING) {
    await coaching(db, quoi, r, contactId, ancien);
    await db.from("agenda_rdv").update({ contact_id: contactId }).eq("id", r.id);
    return;
  }

  if (quoi === "annule") {
    await annulerCall(db, r.id, null, "invitee");
    return;
  }

  // Déplacement : l'ancien call est annulé (comme une replanification Calendly), le nouveau s'y rattache.
  let replanifie: string | null = null;
  if (quoi === "decale" && ancien) replanifie = (await annulerCall(db, ancien.id, "Rendez-vous déplacé", "invitee")) ?? null;

  const { data: existant } = await db.from("calls").select("id").eq("calendly_event_id", ref(r.id)).maybeSingle();
  if (existant) return; // idempotence

  let lead = r.lead_id ? { id: r.lead_id } : null;
  if (!lead) {
    const { data } = await db.from("leads").select("id").eq("contact_id", contactId).neq("status", "converti")
      .order("created_at", { ascending: false }).limit(1).maybeSingle();
    lead = data as { id: string } | null;
  }

  if (ev.event_type === SITE_VITRINE && quoi === "cree") {
    const { data: fiche } = await db.from("leads").select("id").eq("contact_id", contactId).eq("source", SITE_VITRINE)
      .not("status", "in", "(close,perdu)").order("created_at", { ascending: false }).limit(1).maybeSingle();
    if (fiche) {
      lead = fiche as { id: string };
      await db.from("leads").update({ status: "call_booke" }).eq("id", fiche.id);
    } else {
      const s = r.suivi as Record<string, string | undefined>;
      const quand = new Date(r.debut).toLocaleString("fr-FR", { timeZone: "Europe/Paris", dateStyle: "full", timeStyle: "short" });
      const { data: nouveau, error } = await db.from("leads").insert({
        contact_id: contactId, source: SITE_VITRINE, status: "call_booke",
        assigned_to: hote.hote_id, assigned_at: new Date().toISOString(),
        raw_full_name: nomComplet(r), raw_email: r.email, raw_phone: r.telephone,
        notes: `Rendez-vous pris sur le site vitrine (agenda Al Baraka) pour le ${quand}.`,
        utm_source: s.utm_source ?? null, utm_medium: s.utm_medium ?? null, utm_campaign: s.utm_campaign ?? null,
        utm_content: s.utm_content ?? null, utm_term: s.utm_term ?? null,
      }).select("id").single();
      if (error) throw new Error(`lead site vitrine : ${error.message}`);
      lead = nouveau as { id: string };
    }
  }

  if (!replanifie) {
    const { data: annule } = await db.from("calls").select("id").eq("contact_id", contactId).eq("status", "annule")
      .order("canceled_at", { ascending: false }).limit(1).maybeSingle();
    replanifie = (annule?.id as string) ?? null;
  }

  const { data: call, error } = await db.from("calls").insert({
    contact_id: contactId,
    lead_id: lead?.id ?? null,
    calendly_event_id: ref(r.id),
    event_type: ev.event_type,
    scheduled_at: r.debut,
    duration_minutes: minutes(r),
    assigned_to: hote.hote_id,
    status: "planifie",
    rescheduled_from: replanifie,
    raw_full_name: nomComplet(r),
    raw_email: r.email,
    raw_phone: r.telephone,
  }).select("id").single();
  if (error) throw new Error(`call : ${error.message}`);
  await db.from("agenda_rdv").update({ contact_id: contactId, lead_id: lead?.id ?? null, call_id: call.id }).eq("id", r.id);
  r.call_id = call.id as string; // pour le lien « ouvrir dans la plateforme » de l'e-mail à l'hôte
}
