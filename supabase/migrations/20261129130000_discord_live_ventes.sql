-- ─────────────────────────────────────────────────────────────────────────
-- Discord en direct, suite : les VENTES dans leur propre canal (29/11/2026).
--
-- Même mécanique que 20261129120000_discord_live_conference.sql : le tick de
-- chaque minute appelle aussi `discord_ventes_tick()`, qui poste chaque vente
-- nouvelle (table sales) dans le canal « ventes », par un second webhook.
--
-- Le closer n'est saisi qu'après coup (commissions) : au moment de la vente,
-- on affiche le closer du DERNIER CALL du client (celui que la vente fait
-- passer en « Closé »), et « achat direct, sans call » s'il n'y en a pas.
--
-- 🔑 Secret Vault `discord_webhook_ventes` (jamais dans ce dépôt public).
-- Appliqué en base le 29/11/2026.
-- ─────────────────────────────────────────────────────────────────────────

-- L'envoi prend maintenant le nom du secret (le canal).
drop function if exists public._dl_poster(jsonb);
create or replace function public._dl_poster(p_payload jsonb, p_secret text default 'discord_webhook_conference')
returns bigint language plpgsql security definer set search_path to 'public' as $$
declare
  v_url text;
begin
  select decrypted_secret into v_url from vault.decrypted_secrets where name = p_secret limit 1;
  if v_url is null then
    raise warning '[discord_live] secret % absent', p_secret;
    return null;
  end if;
  return net.http_post(
    url := v_url,
    body := p_payload,
    headers := '{"Content-Type": "application/json"}'::jsonb,
    timeout_milliseconds := 10000
  );
end $$;
revoke all on function public._dl_poster(jsonb, text) from public, anon, authenticated;

create or replace function public._dl_euros(p numeric)
returns text language sql immutable set search_path to 'public' as $$
  -- Format français, quelle que soit la locale de la base : 2 000 €, 1 234,50 €.
  select case when p is null then '—'
              when p = round(p) then replace(to_char(p, 'FM999,999,990'), ',', ' ') || ' €'
              else replace(replace(to_char(p, 'FM999,999,990.00'), ',', ' '), '.', ',') || ' €' end
$$;

create or replace function public.discord_ventes_tick(p_envoyer boolean default true, p_fenetre interval default '3 hours')
returns jsonb language plpgsql security definer set search_path to 'public' as $$
declare
  v_ev     record;
  v_embeds jsonb := '[]'::jsonb;
  v_lignes text[] := '{}';
  v_cles   text[] := '{}';
  v_payload jsonb;
  v_req    bigint;
  v_debut  timestamptz := date_trunc('day', now() at time zone 'Europe/Paris') at time zone 'Europe/Paris';
  v_jour   text;
begin
  for v_ev in
    with v as (
      select s.*, ct.full_name as client, ct.email as client_email,
             coalesce(ct.phone_original, ct.phone_normalized) as client_tel,
             l.canal, t.libelle as tunnel_lib, l.assigned_to_name as suivi_par,
             dc.closer, dc.event_type as call_agenda, dc.scheduled_at as call_le
        from public.sales s
        left join public.contacts ct on ct.id = s.contact_id
        left join public.leads_enriched_base l on l.id = s.lead_origine_id
        left join public.lead_tunnels t on t.cle = l.tunnel
        left join lateral (
          select p.full_name as closer, k.event_type, k.scheduled_at
            from public.calls k left join public.profiles p on p.id = k.assigned_to
           where s.contact_id is not null and k.contact_id = s.contact_id
             and k.status <> 'annule'
             and k.scheduled_at <= coalesce(s.sold_at, s.created_at) + interval '1 hour'
           order by k.scheduled_at desc limit 1
        ) dc on true
       where s.created_at >= now() - p_fenetre
         and not exists (select 1 from public.discord_live_envois j where j.cle = 'vente:' || s.id)
       order by s.created_at
       limit 10
    )
    select 'vente:' || v.id as cle,
           jsonb_build_object(
             'title', case when v.sale_type = 'studio' then '🎬 Abonnement Studio'
                           when v.sale_type = 'custom_link' then '💳 Vente — ' || coalesce(v.product, '?')
                           else '🎉 Nouvelle vente — ' || coalesce(v.product, '?') end,
             'color', case when v.sale_type = 'bon_commande' then 5763719 else 3447003 end,
             'fields', jsonb_build_array(
               jsonb_build_object('name', 'Client', 'value', coalesce(v.client, '—'), 'inline', true),
               jsonb_build_object('name', 'Montant', 'value', public._dl_euros(v.amount_ht) || ' HT'
                                  || case when coalesce(v.mensualites, 1) > 1 then ' en ' || v.mensualites || ' fois' else ' en 1 fois' end, 'inline', true),
               jsonb_build_object('name', 'Code promo', 'value', coalesce(v.coupon_code || case when coalesce(v.discount_amount, 0) > 0 then ' (−' || public._dl_euros(v.discount_amount) || ')' else '' end, '—'), 'inline', true),
               jsonb_build_object('name', 'Closer (dernier call)', 'value',
                 coalesce(v.closer || ' · ' || public._dl_agenda(v.call_agenda) || ', ' || public._dl_quand(v.call_le), 'Achat direct, sans call'), 'inline', false),
               jsonb_build_object('name', 'Source', 'value', public._dl_canal(v.canal) || coalesce(' · ' || v.tunnel_lib, '')
                                  || coalesce(' · suivi par ' || v.suivi_par, ''), 'inline', false),
               jsonb_build_object('name', 'Conférence', 'value', coalesce('du ' || to_char(v.conference_date, 'DD/MM'), '—'), 'inline', true),
               jsonb_build_object('name', 'Téléphone', 'value', coalesce(v.client_tel, '—'), 'inline', true),
               jsonb_build_object('name', 'E-mail', 'value', coalesce(v.client_email, '—'), 'inline', true)
             )
           ) as embed,
           (case when v.sale_type = 'bon_commande' then '🎉 ' else '💳 ' end) || coalesce(v.client, 'Client') || ' — '
             || coalesce(v.product, '?') || ', ' || public._dl_euros(v.amount_ht) || ' HT'
             || coalesce(' (closer : ' || initcap(split_part(v.closer, ' ', 1)) || ')', '') as ligne
      from v
  loop
    v_embeds := v_embeds || jsonb_build_array(v_ev.embed);
    v_lignes := v_lignes || v_ev.ligne;
    v_cles   := v_cles || v_ev.cle;
  end loop;

  if jsonb_array_length(v_embeds) = 0 then
    return null;
  end if;

  select 'Aujourd''hui : ' || count(*) || ' vente' || case when count(*) > 1 then 's' else '' end
         || ' · ' || public._dl_euros(coalesce(sum(amount_ht), 0)) || ' HT'
    into v_jour
    from public.sales where created_at >= v_debut and coalesce(sale_type, '') <> 'studio';

  v_embeds := jsonb_set(v_embeds, array[(jsonb_array_length(v_embeds) - 1)::text, 'footer'],
                        jsonb_build_object('text', v_jour || ' (hors Studio)'));
  v_payload := jsonb_build_object(
    'username', 'Al Baraka Bot',
    'content', left(array_to_string(v_lignes, E'\n'), 1900),
    'embeds', v_embeds,
    'allowed_mentions', jsonb_build_object('parse', '[]'::jsonb));

  if p_envoyer then
    v_req := public._dl_poster(v_payload, 'discord_webhook_ventes');
    if v_req is not null then
      insert into public.discord_live_envois (cle, type, request_id)
      select k, 'vente', v_req from unnest(v_cles) as k
      on conflict (cle) do nothing;
    end if;
  end if;
  return v_payload;
end $$;
revoke all on function public.discord_ventes_tick(boolean, interval) from public, anon, authenticated;

-- Le bilan : montant des ventes au format français (même fonction, une ligne changée).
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
         || ' · ' || public._dl_euros(coalesce(sum(amount_ht), 0)) || ' HT'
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

-- Le cron existant appelle les deux.
select cron.unschedule(jobid) from cron.job where jobname = 'discord-live-conference';
select cron.schedule('discord-live-conference', '* * * * *',
  $$ select public.discord_live_tick(); select public.discord_ventes_tick(); $$);
