// ─────────────────────────────────────────────────────────────────────────
// agenda-synchro — synchronisation dans les deux sens (28/11/2026, demande de Hassan).
//
// La plateforme → l'agenda : déjà fait au fil de l'eau par le moteur (réserver,
// déplacer, réattribuer, annuler écrivent dans l'agenda perso de l'hôte).
//
// L'agenda → la plateforme : cette fonction, appelée toutes les 5 minutes par
// pg_cron (public.tick_agenda_synchro), regarde chaque rendez-vous à venir :
//   - événement supprimé dans Google / Outlook  → rendez-vous annulé (par l'hôte),
//     call annulé, prospect prévenu ;
//   - événement déplacé                          → la plateforme suit (nouveau call,
//     e-mails), sans vérifier les horaires de l'hôte : c'est lui qui décide ;
//     jamais par-dessus un autre de ses rendez-vous (conflit journalisé) ;
//   - call passé « annulé » ou supprimé dans Mes Calls → rendez-vous annulé partout
//     (agenda, prospect) : la plateforme reste cohérente avec elle-même.
//
// Protégée par un jeton interne (secrets_internes, clé « agenda_synchro ») ;
// Verify JWT: false. Une connexion illisible est marquée « à reconnecter »
// (bandeau dans Mon agenda) et ses rendez-vous sont laissés tels quels.
// ─────────────────────────────────────────────────────────────────────────
import { serve } from "https://deno.land/std@0.168.0/http/server.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import { annuler, COLONNES_RDV, Refus, suivreDeplacementExterne, type Rdv } from "../_shared/agenda/reservation.ts";
import { lireCx, type Connexion } from "../_shared/agenda/fournisseurs.ts";
import type { Evenement } from "../_shared/agenda/disponibilites.ts";

const json = (d: unknown, status = 200) => new Response(JSON.stringify(d), { status, headers: { "Content-Type": "application/json" } });
const ECART_MS = 60_000; // moins d'une minute d'écart : pas un déplacement

serve(async (req) => {
  const db = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, { auth: { persistSession: false } });
  const { data: s } = await db.from("secrets_internes").select("valeur").eq("cle", "agenda_synchro").maybeSingle();
  if (!s?.valeur || req.headers.get("x-jeton-interne") !== s.valeur) return json({ error: "interdit" }, 401);

  const depuis = new Date(Date.now() - 2 * 3600_000).toISOString();
  // Un rendez-vous que le moteur vient de modifier (< 2 min) est laissé de côté :
  // l'agenda perso est peut-être encore en train d'être mis à jour par ce même changement.
  const calme = new Date(Date.now() - 2 * 60_000).toISOString();
  const { data: rdvs } = await db.from("agenda_rdv").select(COLONNES_RDV).eq("statut", "confirme").gt("fin", depuis).lt("updated_at", calme)
    .order("debut").limit(500);
  const bilan = { lus: 0, annules_agenda: 0, deplaces_agenda: 0, annules_crm: 0, conflits: 0, erreurs: 0 };
  const evs = new Map<string, Evenement>();
  const cxs = new Map<string, (Connexion & { statut: string }) | null>();

  for (const rdv of (rdvs ?? []) as Rdv[]) {
    bilan.lus++;
    try {
      if (!evs.has(rdv.evenement_id)) {
        const { data } = await db.from("agenda_evenements").select("*").eq("id", rdv.evenement_id).single();
        evs.set(rdv.evenement_id, data as Evenement);
      }
      const ev = evs.get(rdv.evenement_id)!;

      // 1) Le CRM : call supprimé, ou annulé à la main dans Mes Calls.
      if (!rdv.call_id) {
        const { data: sup } = await db.from("agenda_rdv").select("call_supprime_le").eq("id", rdv.id).maybeSingle();
        if (sup?.call_supprime_le) {
          await annuler(db, ev, rdv, "equipe", "Call supprimé dans la plateforme");
          bilan.annules_crm++;
          continue;
        }
      }
      if (rdv.call_id) {
        const { data: call } = await db.from("calls").select("status").eq("id", rdv.call_id).maybeSingle();
        if (call?.status === "annule") {
          await annuler(db, ev, rdv, "equipe", "Annulé dans Mes Calls");
          bilan.annules_crm++;
          continue;
        }
      }

      // 2) L'agenda perso de l'hôte.
      if (!rdv.connexion_id || !rdv.externe_event_id) continue;
      if (!cxs.has(rdv.connexion_id)) {
        const { data } = await db.from("agenda_connexions").select("id, fournisseur, agenda_ecriture, statut").eq("id", rdv.connexion_id).maybeSingle();
        cxs.set(rdv.connexion_id, (data as Connexion & { statut: string }) ?? null);
      }
      const cx = cxs.get(rdv.connexion_id);
      if (!cx || cx.statut !== "ok") continue; // connexion à reconnecter : on ne conclut rien
      const etat = await lireCx(db, cx, rdv.externe_event_id);
      if (etat.etat === "absent") {
        await annuler(db, ev, rdv, "hote", "Supprimé dans l'agenda de l'hôte", { sansAgenda: true });
        bilan.annules_agenda++;
        continue;
      }
      if (Math.abs(Date.parse(etat.debut) - Date.parse(rdv.debut)) > ECART_MS || Math.abs(Date.parse(etat.fin) - Date.parse(rdv.fin)) > ECART_MS) {
        try {
          await suivreDeplacementExterne(db, ev, rdv, etat.debut, etat.fin);
          bilan.deplaces_agenda++;
        } catch (e) {
          if (e instanceof Refus && e.code === "creneau_pris") {
            bilan.conflits++;
            // Une seule alerte par heure demandée, pas toutes les 5 minutes.
            const { data: deja } = await db.from("agenda_journal").select("id").eq("rdv_id", rdv.id).eq("type", "synchro_conflit")
              .contains("details", { debut: etat.debut }).limit(1);
            if (!deja?.length) {
              await db.from("agenda_journal").insert({ rdv_id: rdv.id, type: "synchro_conflit", details: { debut: etat.debut, fin: etat.fin } });
              await db.from("notifications").insert({
                user_id: rdv.hote_id, type: "agenda_conflit", title: "Déplacement non repris",
                body: `Tu as déplacé le rendez-vous de ${rdv.prenom} dans ton agenda, mais le nouveau créneau chevauche un autre de tes rendez-vous. Déplace-le depuis Mes Calls.`,
                metadata: { rdv_id: rdv.id },
              }).then(() => undefined, () => undefined);
            }
          } else throw e;
        }
      }
    } catch (e) {
      bilan.erreurs++;
      console.error("[agenda-synchro]", rdv.id, e);
      await db.from("agenda_journal").insert({ rdv_id: rdv.id, type: "synchro_erreur", details: { message: String((e as Error)?.message ?? e) } }).then(() => undefined, () => undefined);
    }
  }
  if (bilan.annules_agenda || bilan.deplaces_agenda || bilan.annules_crm || bilan.conflits || bilan.erreurs) {
    await db.from("agenda_journal").insert({ type: "synchro", details: bilan }).then(() => undefined, () => undefined);
  }
  return json(bilan);
});
