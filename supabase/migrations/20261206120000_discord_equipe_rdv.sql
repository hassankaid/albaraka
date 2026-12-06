-- ─────────────────────────────────────────────────────────────────────────
-- Canal Discord de l'équipe : un message par NOUVEAU rendez-vous
-- (demande de Hassan, 06/12/2026).
--
-- Tous les agendas (sauf l'agenda de test), pris sur la plateforme ou sur
-- Calendly. Le closer du rendez-vous est tagué. Les replanifications, les
-- annulations, les rappels et les bilans n'y vont pas.
--
-- Le closer est tagué grâce à son identifiant Discord :
--   1. celui saisi dans discord_equipe_mentions (s'il y en a un) ;
--   2. sinon celui de son compte Discord relié à la plateforme (discord_links).
--
-- 🔑 L'URL DU WEBHOOK EST UN SECRET : elle vit dans Vault
-- (nom `discord_webhook_rdv_equipe`), jamais dans ce dépôt public.
-- ─────────────────────────────────────────────────────────────────────────

create table if not exists public.discord_equipe_mentions (
  profile_id      uuid primary key references public.profiles(id) on delete cascade,
  discord_user_id text not null check (discord_user_id ~ '^[0-9]{15,22}$'),
  maj_le          timestamptz not null default now()
);
alter table public.discord_equipe_mentions enable row level security;
comment on table public.discord_equipe_mentions is
  'Identifiant Discord à taguer pour un membre de l''équipe (canal RDV de l''équipe), quand son compte Discord n''est pas relié à la plateforme. Service seulement.';

-- Identifiant Discord d'un membre de l'équipe (null si inconnu).
create or replace function public._dl_discord_id(p_profile uuid)
returns text language sql stable security definer set search_path to 'public' as $$
  select coalesce(
    (select m.discord_user_id from public.discord_equipe_mentions m where m.profile_id = p_profile),
    (select d.discord_user_id from public.discord_links d
      where d.user_id = p_profile and d.unlinked_at is null
      order by d.linked_at desc limit 1))
$$;
revoke all on function public._dl_discord_id(uuid) from public, anon, authenticated;

-- p_envoyer = false : rend le message sans l'envoyer ni rien inscrire (test).
create or replace function public.discord_equipe_rdv_tick(p_envoyer boolean default true, p_fenetre interval default '3 hours')
returns jsonb language plpgsql security definer set search_path to 'public' as $$
declare
  v_ev      record;
  v_embeds  jsonb := '[]'::jsonb;
  v_lignes  text[] := '{}';
  v_cles    text[] := '{}';
  v_tags    text[] := '{}';
  v_payload jsonb;
  v_req     bigint;
begin
  for v_ev in
    select 'equipe:call:' || c.id as cle,
           public._dl_discord_id(c.assigned_to) as discord_id,
           jsonb_build_object(
             'title', '📅 Nouveau RDV — ' || public._dl_agenda(c.event_type),
             'url', 'https://plateforme.albarakaecosysteme.com/calls?call=' || c.id,
             'color', case when c.event_type = 'inscription_conference' then 13938487 else 15844367 end,
             'fields', jsonb_build_array(
               jsonb_build_object('name', 'Prospect', 'value', coalesce(nullif(c.raw_full_name, ''), l.contact_full_name, '—'), 'inline', true),
               jsonb_build_object('name', 'Closer', 'value', coalesce(p.full_name, 'Non affecté'), 'inline', true),
               jsonb_build_object('name', 'Créneau', 'value', public._dl_quand(c.scheduled_at), 'inline', true),
               jsonb_build_object('name', 'Téléphone', 'value', coalesce(nullif(c.raw_phone, ''), l.contact_phone, '—'), 'inline', true),
               jsonb_build_object('name', 'E-mail', 'value', coalesce(nullif(c.raw_email, ''), l.contact_email, '—'), 'inline', true),
               jsonb_build_object('name', 'Source', 'value', public._dl_canal(l.canal) || coalesce(' · ' || t.libelle, ''), 'inline', true),
               jsonb_build_object('name', 'Formulaire', 'value', public._dl_formulaire(coalesce(nullif(c.raw_email, ''), l.contact_email), c.created_at)
                                  || coalesce(' · score ' || l.quiz_score_100 || '/100' || coalesce(' (' || l.quiz_priorite || ')', ''), ''), 'inline', false)
             )
           ) as embed,
           coalesce(nullif(c.raw_full_name, ''), l.contact_full_name, 'Prospect') || ', '
             || public._dl_quand(c.scheduled_at) || ' (' || public._dl_agenda(c.event_type) || ')' as ligne,
           coalesce(initcap(split_part(p.full_name, ' ', 1)), 'non affecté') as prenom
      from public.calls c
      left join public.leads_enriched_base l on l.id = c.lead_id
      left join public.lead_tunnels t on t.cle = l.tunnel
      left join public.profiles p on p.id = c.assigned_to
     where c.created_at >= now() - p_fenetre
       and c.rescheduled_from is null
       and coalesce(c.event_type, '') <> 'test_agenda'
       and not exists (select 1 from public.discord_live_envois j where j.cle = 'equipe:call:' || c.id)
     order by c.created_at
     limit 10
  loop
    v_embeds := v_embeds || jsonb_build_array(v_ev.embed);
    v_lignes := v_lignes || ('📅 ' || coalesce('<@' || v_ev.discord_id || '>', v_ev.prenom) || ' : ' || v_ev.ligne);
    v_cles   := v_cles || v_ev.cle;
    if v_ev.discord_id is not null and not v_ev.discord_id = any(v_tags) then
      v_tags := v_tags || v_ev.discord_id;
    end if;
  end loop;

  if jsonb_array_length(v_embeds) = 0 then
    return jsonb_build_object('message', null);
  end if;

  v_payload := jsonb_build_object(
    'username', 'Al Baraka Bot',
    'content', left(array_to_string(v_lignes, E'\n'), 1900),
    'embeds', v_embeds,
    -- seuls les closers des rendez-vous sont notifiés (jamais @everyone)
    'allowed_mentions', jsonb_build_object('parse', '[]'::jsonb, 'users', to_jsonb(v_tags)));

  if p_envoyer then
    v_req := public._dl_poster(v_payload, 'discord_webhook_rdv_equipe');
    if v_req is not null then
      insert into public.discord_live_envois (cle, type, request_id)
      select k, 'rdv_equipe', v_req from unnest(v_cles) as k
      on conflict (cle) do nothing;
    end if;
  end if;

  return jsonb_build_object('message', v_payload);
end $$;
revoke all on function public.discord_equipe_rdv_tick(boolean, interval) from public, anon, authenticated;

-- Mise en service : les rendez-vous déjà pris ne sont pas renvoyés.
insert into public.discord_live_envois (cle, type)
select 'equipe:call:' || c.id, 'rdv_equipe_reprise'
  from public.calls c
 where c.created_at >= now() - interval '1 day'
on conflict (cle) do nothing;

-- Chaque minute, comme le direct.
select cron.schedule('discord-equipe-rdv', '* * * * *', $cron$ select public.discord_equipe_rdv_tick(); $cron$);
