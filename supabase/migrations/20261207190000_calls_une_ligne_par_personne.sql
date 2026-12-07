-- Calls : une ligne par personne (07/12/2026, demande de Sidali).
--
-- Le moteur de rendez-vous ne crée plus de nouveau call quand un RDV est déplacé :
-- le même call suit (nouvelle heure, nouveau closer), avec une trace
-- call_activities « deplace » (ancienne → nouvelle date, par qui).
--
-- 1) La trace d'un déplacement fait par le prospect n'a pas d'auteur dans
--    l'équipe : user_id devient facultatif.
-- 2) Discord (canal staff) : « 🔁 RDV déplacé » lu dans ces traces ; un call
--    relié à plusieurs rendez-vous ne prend que le plus récent.

alter table public.call_activities alter column user_id drop not null;

CREATE OR REPLACE FUNCTION public.discord_live_tick(p_envoyer boolean DEFAULT true, p_fenetre interval DEFAULT '03:00:00'::interval)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_ev     record;
  v_embeds jsonb := '[]'::jsonb;
  v_lignes text[] := '{}';
  v_cles   text[] := '{}';
  v_types  text[] := '{}';
  v_payload jsonb;
  v_req    bigint;
  v_bilan  jsonb;
  v_paris  timestamp := now() at time zone 'Europe/Paris';
begin
  for v_ev in
    with evts as (
      -- 📅 / 🔁 RDV pris
      select 'call:' || c.id as cle, 'rdv' as type, c.created_at as quand,
             jsonb_build_object(
               'title', case when c.rescheduled_from is not null then '🔁 RDV replanifié' else '📅 Nouveau RDV' || case when c.calendly_event_id like 'manuel:%' then ' (ajouté à la main)' else '' end end
                        || ' — ' || public._dl_agenda(c.event_type),
               'url', 'https://plateforme.albarakaecosysteme.com/calls?call=' || c.id,
               'color', case when c.event_type = 'inscription_conference' then 13938487
                             when c.rescheduled_from is not null then 3447003 else 15844367 end,
               'fields', jsonb_build_array(
                 jsonb_build_object('name', 'Prospect', 'value', coalesce(nullif(c.raw_full_name, ''), l.contact_full_name, '—'), 'inline', true),
                 jsonb_build_object('name', 'Closer', 'value', coalesce(p.full_name, 'Non affecté'), 'inline', true),
                 jsonb_build_object('name', 'Créneau', 'value', public._dl_quand(c.scheduled_at)
                                    || case when o.id is not null then ' (au lieu du ' || public._dl_quand(o.scheduled_at) || ')' else '' end, 'inline', true),
                 jsonb_build_object('name', 'Téléphone', 'value', coalesce(nullif(c.raw_phone, ''), l.contact_phone, '—'), 'inline', true),
                 jsonb_build_object('name', 'E-mail', 'value', coalesce(nullif(c.raw_email, ''), l.contact_email, '—'), 'inline', true),
                 jsonb_build_object('name', 'Source', 'value', public._dl_canal(l.canal)
                                    || coalesce(' · ' || t.libelle, ''), 'inline', true),
                 jsonb_build_object('name', 'Formulaire', 'value', public._dl_formulaire(coalesce(nullif(c.raw_email, ''), l.contact_email), c.created_at)
                                    || coalesce(' · score ' || l.quiz_score_100 || '/100' || coalesce(' (' || l.quiz_priorite || ')', ''), ''), 'inline', false),
                 jsonb_build_object('name', 'Réservé via', 'value',
                   case when c.calendly_event_id like 'manuel:%' then 'Ajouté à la main dans la plateforme' when ar.id is null then 'Calendly'
                        when ar.origine = 'public' then 'Agenda de la plateforme (par le prospect)'
                        else 'Agenda de la plateforme (' || coalesce(ar.origine, '?') || coalesce(', par ' || pc.full_name, '') || ')' end,
                   'inline', false)
               )
             ) as embed,
             (case when c.rescheduled_from is not null then '🔁 ' else '📅 ' end)
               || coalesce(nullif(c.raw_full_name, ''), l.contact_full_name, 'Prospect') || ' → '
               || coalesce(initcap(split_part(p.full_name, ' ', 1)), 'non affecté') || ', '
               || public._dl_quand(c.scheduled_at) || ' (' || public._dl_agenda(c.event_type) || ')' as ligne
        from public.calls c
        left join public.leads_enriched_base l on l.id = c.lead_id
        left join public.lead_tunnels t on t.cle = l.tunnel
        left join public.profiles p on p.id = c.assigned_to
        left join public.calls o on o.id = c.rescheduled_from
        -- un call déplacé (07/12/2026) est relié à plusieurs rendez-vous : le plus récent
        left join lateral (select x.id, x.origine, x.cree_par from public.agenda_rdv x
                            where x.call_id = c.id order by x.created_at desc limit 1) ar on true
        left join public.profiles pc on pc.id = ar.cree_par
       where c.created_at >= now() - p_fenetre
         and coalesce(c.event_type, '') <> 'test_agenda'
         -- call ajouté à la main (07/12/2026) : annoncé seulement s'il est à venir
         and not (c.calendly_event_id like 'manuel:%' and c.scheduled_at <= c.created_at)
      union all
      -- 🔁 RDV déplacé sans nouveau call (moteur de RDV, 07/12/2026 : une ligne par personne)
      select 'deplace:' || a.id, 'rdv', a.created_at,
             jsonb_build_object(
               'title', '🔁 RDV déplacé — ' || public._dl_agenda(c.event_type),
               'url', 'https://plateforme.albarakaecosysteme.com/calls?call=' || c.id,
               'color', 3447003,
               'fields', jsonb_build_array(
                 jsonb_build_object('name', 'Prospect', 'value', coalesce(nullif(c.raw_full_name, ''), '—'), 'inline', true),
                 jsonb_build_object('name', 'Closer', 'value', coalesce(p.full_name, 'Non affecté'), 'inline', true),
                 jsonb_build_object('name', 'Créneau', 'value', public._dl_quand(a.new_value::timestamptz)
                                    || ' (au lieu du ' || public._dl_quand(a.old_value::timestamptz) || ')', 'inline', true),
                 jsonb_build_object('name', 'Téléphone', 'value', coalesce(nullif(c.raw_phone, ''), '—'), 'inline', true),
                 jsonb_build_object('name', 'Déplacé', 'value', coalesce(nullif(a.note, ''), '—'), 'inline', true)
               )
             ),
             '🔁 ' || coalesce(nullif(c.raw_full_name, ''), 'Prospect') || ' → '
               || coalesce(initcap(split_part(p.full_name, ' ', 1)), 'non affecté') || ', '
               || public._dl_quand(a.new_value::timestamptz) || ' (' || public._dl_agenda(c.event_type) || ')'
        from public.call_activities a
        join public.calls c on c.id = a.call_id
        left join public.profiles p on p.id = c.assigned_to
       where a.action = 'deplace' and a.created_at >= now() - p_fenetre
         and coalesce(c.event_type, '') <> 'test_agenda'
      union all
      -- ❌ RDV annulé (sauf s'il a été replanifié : le 🔁 le dit déjà)
      select 'annule:' || c.id, 'annulation', c.canceled_at,
             jsonb_build_object(
               'title', '❌ RDV annulé — ' || public._dl_agenda(c.event_type),
               'url', 'https://plateforme.albarakaecosysteme.com/calls?call=' || c.id,
               'color', 15548997,
               'fields', jsonb_build_array(
                 jsonb_build_object('name', 'Prospect', 'value', coalesce(nullif(c.raw_full_name, ''), '—'), 'inline', true),
                 jsonb_build_object('name', 'Closer', 'value', coalesce(p.full_name, '—'), 'inline', true),
                 jsonb_build_object('name', 'Créneau libéré', 'value', public._dl_quand(c.scheduled_at), 'inline', true),
                 jsonb_build_object('name', 'Téléphone', 'value', coalesce(nullif(c.raw_phone, ''), '—'), 'inline', true),
                 jsonb_build_object('name', 'Annulé par', 'value', coalesce(c.canceled_by, '—'), 'inline', true),
                 jsonb_build_object('name', 'Motif', 'value', coalesce(nullif(left(c.cancellation_reason, 300), ''), '—'), 'inline', false)
               )
             ),
             '❌ Annulé : ' || coalesce(nullif(c.raw_full_name, ''), 'Prospect') || ' (' || coalesce(initcap(split_part(p.full_name, ' ', 1)), '?')
               || ', ' || public._dl_quand(c.scheduled_at) || ')'
        from public.calls c
        left join public.profiles p on p.id = c.assigned_to
       where c.status = 'annule' and c.canceled_at >= now() - p_fenetre
         and c.canceled_at <= now() - interval '90 seconds'
         and coalesce(c.event_type, '') <> 'test_agenda'
         and not exists (select 1 from public.calls n where n.rescheduled_from = c.id)
      union all
      -- 📞 Demande « Être rappelé(e) »
      select 'rappel:' || f.id, 'rappel', f.rappel_demande_at,
             jsonb_build_object(
               'title', '📞 Demande de rappel (formulaire /rdv)',
               'color', 10181046,
               'fields', jsonb_build_array(
                 jsonb_build_object('name', 'Prospect', 'value', trim(coalesce(f.first_name, '') || ' ' || coalesce(f.last_name, '')), 'inline', true),
                 jsonb_build_object('name', 'Téléphone', 'value', coalesce(f.phone, '—'), 'inline', true),
                 jsonb_build_object('name', 'E-mail', 'value', coalesce(f.email, '—'), 'inline', true),
                 jsonb_build_object('name', 'Après un « Non » à', 'value', public._dl_question(f.rappel_question), 'inline', true),
                 jsonb_build_object('name', 'Où le traiter', 'value', 'Leads → « Rappel demandé »', 'inline', true)
               )
             ),
             '📞 Rappel demandé : ' || trim(coalesce(f.first_name, '') || ' ' || coalesce(f.last_name, '')) || ' ' || coalesce(f.phone, '')
        from public.rdv_funnel_leads f
       where f.rappel_demande_at >= now() - p_fenetre
      union all
      -- ⏳ Qualifié au formulaire, pas de RDV au bout de 15 min
      select 'qualifie_sans_rdv:' || f.id, 'qualifie_sans_rdv', f.qualified_at + interval '15 minutes',
             jsonb_build_object(
               'title', '⏳ Qualifié sans RDV depuis 15 min',
               'color', 16753920,
               'fields', jsonb_build_array(
                 jsonb_build_object('name', 'Prospect', 'value', trim(coalesce(f.first_name, '') || ' ' || coalesce(f.last_name, '')), 'inline', true),
                 jsonb_build_object('name', 'Téléphone', 'value', coalesce(f.phone, '—'), 'inline', true),
                 jsonb_build_object('name', 'E-mail', 'value', coalesce(f.email, '—'), 'inline', true),
                 jsonb_build_object('name', 'Qualifié', 'value', public._dl_quand(f.qualified_at), 'inline', true)
               )
             ),
             '⏳ Qualifié sans RDV : ' || trim(coalesce(f.first_name, '') || ' ' || coalesce(f.last_name, '')) || ' ' || coalesce(f.phone, '')
        from public.rdv_funnel_leads f
       where f.status = 'qualified'
         and f.qualified_at >= now() - p_fenetre
         and f.qualified_at <= now() - interval '15 minutes'
         and f.booked_at is null
         and not exists (select 1 from public.calls c
                          where lower(c.raw_email) = lower(f.email)
                            and c.created_at >= f.qualified_at - interval '10 minutes')
    )
    select e.* from evts e
     where not exists (select 1 from public.discord_live_envois j where j.cle = e.cle)
     order by e.quand
     limit 10
  loop
    v_embeds := v_embeds || jsonb_build_array(v_ev.embed);
    v_lignes := v_lignes || v_ev.ligne;
    v_cles   := v_cles || v_ev.cle;
    v_types  := v_types || v_ev.type;
  end loop;

  if jsonb_array_length(v_embeds) > 0 then
    -- Le compteur du jour en pied du dernier encadré.
    v_embeds := jsonb_set(v_embeds, array[(jsonb_array_length(v_embeds) - 1)::text, 'footer'],
                          jsonb_build_object('text', public._dl_compteur()));
    v_payload := jsonb_build_object(
      'username', 'Al Baraka Bot',
      'content', left(array_to_string(v_lignes, E'\n'), 1900),
      'embeds', v_embeds,
      'allowed_mentions', jsonb_build_object('parse', '[]'::jsonb));
    if p_envoyer then
      v_req := public._dl_poster(v_payload);
      if v_req is not null then
        insert into public.discord_live_envois (cle, type, request_id)
        select k, ty, v_req from unnest(v_cles, v_types) as u(k, ty)
        on conflict (cle) do nothing;
      end if;
    end if;
  end if;

  -- Bilans du dimanche, 16:00 et 20:00 (Paris).
  if extract(dow from v_paris) = 0 and extract(hour from v_paris)::int in (16, 20) then
    v_bilan := public.discord_bilan(p_envoyer, false);
  end if;

  return jsonb_build_object('message', v_payload, 'bilan', v_bilan);
end $function$;
