-- ─────────────────────────────────────────────────────────────────────────
-- Discord en direct : les RDV qui tombent, et les bilans de la conférence
-- (demande de Hassan, 29/11/2026, sur le modèle des notifications Qamar Ecom).
--
-- Chaque minute, `discord_live_tick()` regarde ce qui est nouveau et le poste
-- dans le canal Discord du staff, par son webhook :
--   📅 RDV pris (tous les agendas, avec l'agenda, le closer, le prospect, la
--      source canal · tunnel, les réponses au formulaire et le score),
--   🔁 RDV replanifié, ❌ RDV annulé,
--   📞 demande « Être rappelé(e) »,
--   ⏳ prospect qualifié au formulaire /rdv qui n'a pas réservé au bout de 15 min.
-- Le dimanche (jour de conférence), un bilan part à 16:00 et à 20:00 (Paris).
--
-- 🔑 LECTURE SEULE SUR LE MÉTIER. Rien ne se branche sur la prise de RDV :
-- si Discord ou pg_net tombe, les réservations continuent comme avant.
-- 🔑 UN SEUL MESSAGE PAR MINUTE (jusqu'à 10 événements, un encadré chacun) :
-- le webhook Discord refuse plus de 5 envois en 2 s. Le surplus part à la
-- minute suivante, car seul ce qui est envoyé est inscrit au journal.
-- 🔑 L'URL DU WEBHOOK EST UN SECRET : elle vit dans Vault
-- (nom `discord_webhook_conference`), jamais dans ce dépôt public.
--
-- Appliqué en base le 29/11/2026.
-- ─────────────────────────────────────────────────────────────────────────

create table if not exists public.discord_live_envois (
  cle        text primary key,
  type       text not null,
  envoye_at  timestamptz not null default now(),
  request_id bigint
);
alter table public.discord_live_envois enable row level security;
comment on table public.discord_live_envois is
  'Journal anti-doublon des notifications Discord en direct (RDV, annulations, rappels, bilans). Service seulement.';

-- ── Petits formats ───────────────────────────────────────────────────────
create or replace function public._dl_quand(p timestamptz)
returns text language sql immutable set search_path to 'public' as $$
  select case when p is null then '—' else
    (array['dim.','lun.','mar.','mer.','jeu.','ven.','sam.'])[extract(dow from p at time zone 'Europe/Paris')::int + 1]
    || ' ' || to_char(p at time zone 'Europe/Paris', 'DD/MM "à" HH24:MI') end
$$;

create or replace function public._dl_canal(p text)
returns text language sql immutable set search_path to 'public' as $$
  select case coalesce(p, '')
    when '' then 'Inconnue'
    when 'snap_ads' then 'Snap Ads' when 'meta_ads' then 'Meta Ads'
    when 'google_ads' then 'Google Ads' when 'tiktok_ads' then 'TikTok Ads'
    when 'apporteur' then 'Apporteur' when 'site_vitrine' then 'Site vitrine'
    when 'sans_source' then 'Sans source' when 'youtube' then 'YouTube'
    when 'instagram' then 'Instagram' when 'tiktok' then 'TikTok'
    else initcap(replace(p, '_', ' ')) end
$$;

create or replace function public._dl_agenda(p_event_type text)
returns text language sql stable set search_path to 'public' as $$
  select coalesce(
    (select case e.event_type when 'inscription_conference' then '🎤 '
                              when 'rediffusion_conference' then '📺 ' else '' end || e.nom
       from public.agenda_evenements e where e.event_type = p_event_type limit 1),
    coalesce(p_event_type, 'Agenda inconnu'))
$$;

-- Les 5 questions du formulaire /rdv, en court (src/pages/public/rdv/rdvShared.ts).
create or replace function public._dl_question(p smallint)
returns text language sql immutable set search_path to 'public' as $$
  select 'Q' || coalesce(p::text, '?') || coalesce(' (' || (array['conférence regardée', 'souhait de rejoindre',
         'investissement connu', 'sincérité, faire les causes', 'budget raisonnable'])[p] || ')', '')
$$;

-- Les réponses au formulaire /rdv d'un e-mail (dernière fiche du formulaire).
create or replace function public._dl_formulaire(p_email text, p_avant timestamptz)
returns text language sql stable set search_path to 'public' as $$
  with f as (
    select r.* from public.rdv_funnel_leads r
     where p_email is not null and lower(r.email) = lower(p_email)
       and r.created_at <= p_avant + interval '5 minutes'
       and r.created_at >= p_avant - interval '3 days'
     order by r.created_at desc limit 1
  )
  select case
    when not exists (select 1 from f) then 'Pas passé par le formulaire /rdv'
    when (select status from f) in ('qualified', 'booked') then '✅ Qualifié (5 « oui »)'
    when (select disqualified_at_question from f) is not null
      then '⚠️ « Non » à ' || public._dl_question((select disqualified_at_question from f))
    when (select status from f) = 'coords_only' then 'Coordonnées laissées, questions non terminées'
    else 'Formulaire commencé (' || (select status from f) || ')' end
$$;

-- Compteur du jour (Paris) : RDV conférence par closer, et tous agendas.
create or replace function public._dl_compteur()
returns text language sql stable set search_path to 'public' as $$
  with jour as (select (date_trunc('day', now() at time zone 'Europe/Paris')) at time zone 'Europe/Paris' as debut),
  c as (
    select c.event_type, coalesce(split_part(p.full_name, ' ', 1), '?') closer
      from public.calls c join jour on c.created_at >= jour.debut
      left join public.profiles p on p.id = c.assigned_to
     where coalesce(c.event_type, '') <> 'test_agenda' and c.status <> 'annule'
  ),
  conf as (
    select string_agg(initcap(closer) || ' ' || n, ' · ' order by n desc) t, sum(n) total
      from (select closer, count(*) n from c where event_type = 'inscription_conference' group by 1) x
  )
  select 'Aujourd''hui : ' || coalesce((select total from conf), 0) || ' RDV conférence'
         || coalesce(' (' || (select t from conf) || ')', '')
         || ' · ' || (select count(*) from c) || ' RDV tous agendas'
$$;

-- ── Envoi au webhook ─────────────────────────────────────────────────────
create or replace function public._dl_poster(p_payload jsonb)
returns bigint language plpgsql security definer set search_path to 'public' as $$
declare
  v_url text;
begin
  select decrypted_secret into v_url from vault.decrypted_secrets
   where name = 'discord_webhook_conference' limit 1;
  if v_url is null then
    raise warning '[discord_live] secret discord_webhook_conference absent';
    return null;
  end if;
  return net.http_post(
    url := v_url,
    body := p_payload,
    headers := '{"Content-Type": "application/json"}'::jsonb,
    timeout_milliseconds := 10000
  );
end $$;

-- ── Le direct ────────────────────────────────────────────────────────────
-- p_envoyer = false : rend le message sans l'envoyer ni rien inscrire (test).
create or replace function public.discord_live_tick(p_envoyer boolean default true, p_fenetre interval default '3 hours')
returns jsonb language plpgsql security definer set search_path to 'public' as $$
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
               'title', case when c.rescheduled_from is not null then '🔁 RDV replanifié' else '📅 Nouveau RDV' end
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
                   case when ar.id is null then 'Calendly'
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
        left join public.agenda_rdv ar on ar.call_id = c.id
        left join public.profiles pc on pc.id = ar.cree_par
       where c.created_at >= now() - p_fenetre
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
end $$;

-- ── Le bilan ─────────────────────────────────────────────────────────────
-- p_forcer : envoie même si le bilan de cette heure est déjà parti (bilan à la demande).
create or replace function public.discord_bilan(p_envoyer boolean default true, p_forcer boolean default false)
returns jsonb language plpgsql security definer set search_path to 'public' as $$
declare
  v_paris   timestamp := now() at time zone 'Europe/Paris';
  v_debut   timestamptz := date_trunc('day', now() at time zone 'Europe/Paris') at time zone 'Europe/Paris';
  v_cle     text := 'bilan:' || to_char(now() at time zone 'Europe/Paris', 'YYYY-MM-DD:HH24');
  v_form    text; v_conf text; v_autres text; v_sources text; v_annul text;
  v_avenir  text; v_sans_rdv text; v_ventes text; v_compar text;
  v_payload jsonb; v_req bigint;
begin
  if not p_forcer and exists (select 1 from public.discord_live_envois where cle = v_cle) then
    return null;
  end if;

  -- Formulaire /rdv du jour
  select coalesce(count(*), 0) || ' remplis · ' || count(*) filter (where status = 'qualified') || ' qualifiés · '
         || count(*) filter (where status = 'disqualified') || ' refusés'
         || coalesce(' (' || (select string_agg('Q' || q || ' : ' || n, ', ' order by q)
                               from (select disqualified_at_question q, count(*) n from public.rdv_funnel_leads
                                      where created_at >= v_debut and status = 'disqualified' group by 1) z) || ')', '')
         || ' · ' || count(*) filter (where rappel_demande_at is not null) || ' rappels demandés'
    into v_form
    from public.rdv_funnel_leads where created_at >= v_debut;

  -- RDV conférence par closer
  select coalesce(sum(n), 0) || ' RDV' || coalesce(' — ' || string_agg(initcap(c) || ' ' || n, ' · ' order by n desc), '')
    into v_conf
    from (select split_part(coalesce(p.full_name, 'Non affecté'), ' ', 1) c, count(*) n
            from public.calls k left join public.profiles p on p.id = k.assigned_to
           where k.created_at >= v_debut and k.event_type = 'inscription_conference' and k.status <> 'annule'
           group by 1) x;

  -- Autres agendas
  select string_agg(public._dl_agenda(event_type) || ' : ' || n, E'\n' order by n desc)
    into v_autres
    from (select event_type, count(*) n from public.calls
           where created_at >= v_debut and coalesce(event_type, '') not in ('inscription_conference', 'test_agenda')
             and status <> 'annule' group by 1) x;

  -- Sources des RDV du jour
  select string_agg(s || ' : ' || n, ' · ' order by n desc)
    into v_sources
    from (select public._dl_canal(l.canal) s, count(*) n
            from public.calls k left join public.leads_enriched_base l on l.id = k.lead_id
           where k.created_at >= v_debut and coalesce(k.event_type, '') <> 'test_agenda' and k.status <> 'annule'
           group by 1) x;

  -- Annulations et replanifications
  select count(*) filter (where status = 'annule' and canceled_at >= v_debut) || ' annulés · '
         || (select count(*) from public.calls where created_at >= v_debut and rescheduled_from is not null) || ' replanifiés'
    into v_annul from public.calls where canceled_at >= v_debut;

  -- Appels encore à venir aujourd'hui
  select coalesce(string_agg(initcap(c) || ' : ' || n || ' (' || h || ')', E'\n' order by c), 'Aucun')
    into v_avenir
    from (select split_part(coalesce(p.full_name, 'Non affecté'), ' ', 1) c, count(*) n,
                 string_agg(to_char(k.scheduled_at at time zone 'Europe/Paris', 'HH24:MI'), ', ' order by k.scheduled_at) h
            from public.calls k left join public.profiles p on p.id = k.assigned_to
           where k.scheduled_at >= now() and k.scheduled_at < v_debut + interval '1 day'
             and k.status = 'planifie' and coalesce(k.event_type, '') <> 'test_agenda'
           group by 1) x;

  -- Qualifiés sans RDV
  select coalesce(count(*) || coalesce(' : ' || string_agg(trim(coalesce(f.first_name, '') || ' ' || coalesce(f.last_name, '')) || ' ' || coalesce(f.phone, ''), ', '), ''), '0')
    into v_sans_rdv
    from public.rdv_funnel_leads f
   where f.created_at >= v_debut and f.status = 'qualified'
     and not exists (select 1 from public.calls c where lower(c.raw_email) = lower(f.email) and c.created_at >= f.qualified_at - interval '10 minutes');

  -- Ventes du jour
  select count(*) || ' vente' || case when count(*) > 1 then 's' else '' end
         || coalesce(' · ' || to_char(sum(amount_ht), 'FM999G999D00') || ' € HT', '')
    into v_ventes
    from public.sales where coalesce(sold_at, created_at) >= v_debut and coalesce(sale_type, '') <> 'studio';

  -- Dimanche dernier, à la même heure
  select (select count(*) from public.calls where event_type = 'inscription_conference' and status <> 'annule'
            and created_at >= v_debut - interval '7 days' and created_at < now() - interval '7 days') || ' RDV conférence · '
         || (select count(*) from public.rdv_funnel_leads
              where created_at >= v_debut - interval '7 days' and created_at < now() - interval '7 days') || ' formulaires remplis'
    into v_compar;

  v_payload := jsonb_build_object(
    'username', 'Al Baraka Bot',
    'content', '📊 **Bilan conférence de ' || to_char(v_paris, 'HH24:MI') || '**',
    'allowed_mentions', jsonb_build_object('parse', '[]'::jsonb),
    'embeds', jsonb_build_array(jsonb_build_object(
      'title', '📊 Bilan du ' || public._dl_quand(now()),
      'color', 13938487,
      'fields', jsonb_build_array(
        jsonb_build_object('name', '🎤 RDV conférence pris aujourd''hui', 'value', v_conf, 'inline', false),
        jsonb_build_object('name', '📝 Formulaire /rdv', 'value', v_form, 'inline', false),
        jsonb_build_object('name', '📅 Autres agendas', 'value', coalesce(v_autres, 'Aucun'), 'inline', false),
        jsonb_build_object('name', '🧭 Sources des RDV', 'value', coalesce(v_sources, '—'), 'inline', false),
        jsonb_build_object('name', '⏳ Qualifiés sans RDV', 'value', left(v_sans_rdv, 1000), 'inline', false),
        jsonb_build_object('name', '❌ Annulations', 'value', v_annul, 'inline', true),
        jsonb_build_object('name', '💶 Ventes du jour', 'value', v_ventes, 'inline', true),
        jsonb_build_object('name', '⏭️ Appels encore à venir aujourd''hui', 'value', left(v_avenir, 1000), 'inline', false),
        jsonb_build_object('name', '↔️ Dimanche dernier à la même heure', 'value', v_compar, 'inline', false)
      ),
      'footer', jsonb_build_object('text', 'Al Baraka Bot · bilans le dimanche à 16:00 et 20:00')
    )));

  if p_envoyer then
    v_req := public._dl_poster(v_payload);
    if v_req is not null then
      insert into public.discord_live_envois (cle, type, request_id) values (v_cle, 'bilan', v_req)
      on conflict (cle) do update set envoye_at = now(), request_id = excluded.request_id;
    end if;
  end if;
  return v_payload;
end $$;

revoke all on function public._dl_poster(jsonb) from public, anon, authenticated;
revoke all on function public.discord_live_tick(boolean, interval) from public, anon, authenticated;
revoke all on function public.discord_bilan(boolean, boolean) from public, anon, authenticated;

-- Le direct, chaque minute (le bilan se déclenche depuis ce même appel).
select cron.unschedule(jobid) from cron.job where jobname = 'discord-live-conference';
select cron.schedule('discord-live-conference', '* * * * *', $$ select public.discord_live_tick(); $$);
