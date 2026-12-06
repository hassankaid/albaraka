-- ─────────────────────────────────────────────────────────────────────────
-- Canal Discord de l'équipe : un message par vente, closer tagué
-- (demande de Hassan, 06/12/2026).
--
-- Closer = celui du dernier call du client avant l'achat (comme le canal
-- ventes de Hassan) ; sans rendez-vous trouvé, personne n'est tagué.
-- Montant en euros et total du jour. Pas de téléphone, d'e-mail, de code
-- promo ni de commission. Le call rattaché à la vente (sales.call_id) passe en premier. Abonnements Studio exclus.
--
-- 🔑 L'URL DU WEBHOOK EST UN SECRET : elle vit dans Vault
-- (nom `discord_webhook_ventes_equipe`), jamais dans ce dépôt public.
-- ─────────────────────────────────────────────────────────────────────────

-- p_envoyer = false : rend le message sans l'envoyer ni rien inscrire (test).
create or replace function public.discord_equipe_ventes_tick(p_envoyer boolean default true, p_fenetre interval default '3 hours')
returns jsonb language plpgsql security definer set search_path to 'public' as $$
declare
  v_ev      record;
  v_embeds  jsonb := '[]'::jsonb;
  v_lignes  text[] := '{}';
  v_cles    text[] := '{}';
  v_tags    text[] := '{}';
  v_payload jsonb;
  v_req     bigint;
  v_debut   timestamptz := date_trunc('day', now() at time zone 'Europe/Paris') at time zone 'Europe/Paris';
  v_jour    text;
begin
  for v_ev in
    with v as (
      select s.*,
             -- prénom + initiale du nom
             nullif(trim(initcap(split_part(trim(ct.full_name), ' ', 1)) || ' '
               || coalesce(upper(left(nullif(split_part(trim(ct.full_name), ' ', 2), ''), 1)) || '.', '')), '') as client,
             l.canal, t.libelle as tunnel_lib, l.assigned_to_name as suivi_par,
             dc.closer_id, dc.closer, dc.event_type as call_agenda, dc.scheduled_at as call_le
        from public.sales s
        left join public.contacts ct on ct.id = s.contact_id
        left join public.leads_enriched_base l on l.id = s.lead_origine_id
        left join public.lead_tunnels t on t.cle = l.tunnel
        left join lateral (
          select k.assigned_to as closer_id, p.full_name as closer, k.event_type, k.scheduled_at
            from public.calls k left join public.profiles p on p.id = k.assigned_to
           where k.id = s.call_id
              or (s.contact_id is not null and k.contact_id = s.contact_id
                  and k.status <> 'annule'
                  and k.scheduled_at <= coalesce(s.sold_at, s.created_at) + interval '1 hour')
           order by (k.id = s.call_id) desc, k.scheduled_at desc limit 1
        ) dc on true
       where s.created_at >= now() - p_fenetre
         and coalesce(s.sale_type, '') <> 'studio'
         and not exists (select 1 from public.discord_live_envois j where j.cle = 'equipe:vente:' || s.id)
       order by s.created_at
       limit 10
    )
    select 'equipe:vente:' || v.id as cle,
           public._dl_discord_id(v.closer_id) as discord_id,
           jsonb_build_object(
             'title', '🎉 Nouvelle vente — ' || coalesce(v.product, '?'),
             'color', 5763719,
             'fields', jsonb_build_array(
               jsonb_build_object('name', 'Client', 'value', coalesce(v.client, '—'), 'inline', true),
               jsonb_build_object('name', 'Montant', 'value', public._dl_euros(v.amount_ht) || ' HT'
                                  || case when coalesce(v.mensualites, 1) > 1 then ' en ' || v.mensualites || ' fois' else ' en 1 fois' end, 'inline', true),
               jsonb_build_object('name', 'Closer', 'value',
                 coalesce(v.closer || ', call du ' || public._dl_quand(v.call_le) || ' (' || public._dl_agenda(v.call_agenda) || ')', 'Pas de rendez-vous trouvé avant la vente'), 'inline', false),
               jsonb_build_object('name', 'Suivi de la fiche', 'value', coalesce(v.suivi_par, '—'), 'inline', true),
               jsonb_build_object('name', 'Source', 'value', public._dl_canal(v.canal) || coalesce(' · ' || v.tunnel_lib, ''), 'inline', true),
               jsonb_build_object('name', 'Conférence', 'value', coalesce('du ' || to_char(v.conference_date, 'DD/MM'), '—'), 'inline', true)
             )
           ) as embed,
           coalesce(v.client, 'Client') || ' : ' || coalesce(v.product, '?') || ', ' || public._dl_euros(v.amount_ht) || ' HT'
             || case when coalesce(v.mensualites, 1) > 1 then ' en ' || v.mensualites || ' fois' else '' end as ligne,
           initcap(split_part(v.closer, ' ', 1)) as prenom
      from v
  loop
    v_embeds := v_embeds || jsonb_build_array(v_ev.embed);
    v_lignes := v_lignes || case
      when v_ev.discord_id is not null then '🎉 **Bravo <@' || v_ev.discord_id || '> !** ' || v_ev.ligne
      when v_ev.prenom is not null then '🎉 **Bravo ' || v_ev.prenom || ' !** ' || v_ev.ligne
      else '🎉 ' || v_ev.ligne end;
    v_cles   := v_cles || v_ev.cle;
    if v_ev.discord_id is not null and not v_ev.discord_id = any(v_tags) then
      v_tags := v_tags || v_ev.discord_id;
    end if;
  end loop;

  if jsonb_array_length(v_embeds) = 0 then
    return jsonb_build_object('message', null);
  end if;

  select 'Aujourd''hui : ' || count(*) || ' vente' || case when count(*) > 1 then 's' else '' end
         || ' · ' || public._dl_euros(coalesce(sum(amount_ht), 0)) || ' HT'
    into v_jour
    from public.sales where created_at >= v_debut and coalesce(sale_type, '') <> 'studio';

  v_embeds := jsonb_set(v_embeds, array[(jsonb_array_length(v_embeds) - 1)::text, 'footer'],
                        jsonb_build_object('text', v_jour));
  v_payload := jsonb_build_object(
    'username', 'Al Baraka Bot',
    'content', left(array_to_string(v_lignes, E'\n'), 1900),
    'embeds', v_embeds,
    -- seuls les closers des ventes sont notifiés (jamais @everyone)
    'allowed_mentions', jsonb_build_object('parse', '[]'::jsonb, 'users', to_jsonb(v_tags)));

  if p_envoyer then
    v_req := public._dl_poster(v_payload, 'discord_webhook_ventes_equipe');
    if v_req is not null then
      insert into public.discord_live_envois (cle, type, request_id)
      select k, 'vente_equipe', v_req from unnest(v_cles) as k
      on conflict (cle) do nothing;
    end if;
  end if;

  return jsonb_build_object('message', v_payload);
end $$;
revoke all on function public.discord_equipe_ventes_tick(boolean, interval) from public, anon, authenticated;

-- Mise en service : les ventes déjà enregistrées ne sont pas renvoyées.
insert into public.discord_live_envois (cle, type)
select 'equipe:vente:' || s.id, 'vente_equipe_reprise'
  from public.sales s
 where s.created_at >= now() - interval '1 day'
on conflict (cle) do nothing;

-- Chaque minute, avec les rendez-vous de l'équipe.
select cron.schedule('discord-equipe-rdv', '* * * * *',
  $cron$ select public.discord_equipe_rdv_tick(); select public.discord_equipe_ventes_tick(); $cron$);
