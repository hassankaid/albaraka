-- Scoring réservé (demande de Sidali du 11/12/2026, précisée le jour même).
--
-- Lettre A-D, note /100 (et l'ancien score /70) : visibles du CEO, de l'agence et des
-- seules personnes à qui le CEO a ouvert l'accès (profiles.voit_scoring) — pour
-- commencer, la coach du pôle setting. Les autres coachs ne le voient pas (« il ne fait
-- que du coaching »). Les réponses du lead et les alertes restent visibles des setters
-- (elles servent à préparer l'appel).
--
-- Masqué à la source, pas seulement à l'écran :
--   0. profiles.voit_scoring, modifiable par le CEO seul (trigger tg_profiles_droits) ;
--   1. voit_scoring() : vrai pour le CEO, l'agence, voit_scoring et le serveur
--      (crons, fonctions internes, rôle service) ;
--   2. leads_enriched rend ces colonnes vides pour les autres ;
--   3. lead_scoring_responses n'est plus lisible directement par les collaborateurs
--      et les apporteurs (ils lisaient TOUTES les réponses, e-mails et téléphones
--      compris) : questionnaire_contact() rend la dernière réponse d'un contact
--      qu'on a le droit de voir, note masquée selon voit_scoring() ;
--   4. lead_scoring_saisir ne renvoie plus la note au setter et ne l'écrit plus
--      dans l'historique ;
--   5. Discord : plus de score dans le canal des RDV de l'équipe (le canal staff
--      le garde).

-- 0. Droit par personne ---------------------------------------------------------
alter table public.profiles add column if not exists voit_scoring boolean not null default false;
comment on column public.profiles.voit_scoring is
  'Voit la priorité A-D et la note du lead scoring (le CEO et l''agence la voient toujours). Modifiable par le CEO seul.';

-- La coach du pôle setting (décision de Sidali du 11/12/2026).
update public.profiles set voit_scoring = true where id = '071078ef-04ff-4ddc-9a38-f6ba8e6748c4';

create or replace function public.tg_profiles_droits()
 returns trigger
 language plpgsql
 set search_path to 'public'
as $function$
begin
  if auth.uid() is null
     or coalesce(current_setting('albaraka.systeme', true), '') = '1'
     or (select role from profiles where id = auth.uid()) = 'ceo' then
    return new;
  end if;
  if new.role is distinct from old.role
     or new.collaborateur_level is distinct from old.collaborateur_level
     or new.can_assign_leads is distinct from old.can_assign_leads
     or new.can_add_instagram_leads is distinct from old.can_add_instagram_leads
     or new.is_also_apporteur is distinct from old.is_also_apporteur
     or new.is_active is distinct from old.is_active
     or new.is_coach is distinct from old.is_coach
     or new.early_access is distinct from old.early_access
     or new.is_setter_dm is distinct from old.is_setter_dm
     or new.charte_dm_acceptee_le is distinct from old.charte_dm_acceptee_le
     or new.voit_scoring is distinct from old.voit_scoring then
    raise exception 'Seul le CEO peut modifier le rôle et les droits d''un compte.' using errcode = '42501';
  end if;
  return new;
end $function$;

-- 1. Qui voit le scoring ------------------------------------------------------
create or replace function public.moi_voit_scoring()
returns boolean
language sql stable security definer
set search_path to 'public'
as $$
  select exists (
    select 1 from profiles p
    where p.id = auth.uid() and coalesce(p.is_active, true)
      and (p.role in ('ceo', 'agence') or p.voit_scoring)
  );
$$;
revoke all on function public.moi_voit_scoring() from public, anon;
grant execute on function public.moi_voit_scoring() to authenticated, service_role;

-- Sans SECURITY DEFINER : current_user est le rôle de l'appelant. Dans une
-- fonction interne (SECURITY DEFINER, crons) c'est postgres : on voit tout,
-- chaque fonction faisant déjà ses propres contrôles d'accès.
create or replace function public.voit_scoring()
returns boolean
language sql stable
set search_path to 'public'
as $$
  select current_user not in ('authenticated', 'anon') or public.moi_voit_scoring();
$$;
grant execute on function public.voit_scoring() to authenticated, service_role;

-- 2. Vue des leads ------------------------------------------------------------
create or replace view public.leads_enriched as
 SELECT id,
    contact_id,
    source,
    source_detail,
    apporteur_id,
    assigned_to,
    assigned_at,
    status,
    call_type,
    systeme_io_id,
    created_at,
    updated_at,
    raw_full_name,
    raw_email,
    raw_phone,
    notes,
    contact_email,
    contact_phone,
    contact_full_name,
    apporteur_name,
    assigned_to_name,
    contact_call_id,
    contact_call_scheduled_at,
    contact_call_status,
    contact_call_event_type,
    contact_call_assigned_to,
    contact_call_assigned_to_name,
    has_active_call,
    source_label,
    status_label,
    recycled_at,
        CASE
            WHEN ( SELECT voit_scoring() AS voit_scoring) THEN quiz_score
            ELSE NULL
        END AS quiz_score,
        CASE
            WHEN ( SELECT voit_scoring() AS voit_scoring) THEN quiz_category
            ELSE NULL
        END AS quiz_category,
    quiz_flags,
    quiz_completed_at,
    quiz_answers,
    quiz_filled,
    any_call_id,
    any_call_scheduled_at,
    any_call_status,
    has_any_call,
    auto_released_at,
    relance_etape,
    relance_derniere_le,
    premiere_action_le,
    canal,
    tunnel,
    canal_precision,
        CASE
            WHEN ( SELECT voit_scoring() AS voit_scoring) THEN quiz_score_100
            ELSE NULL
        END AS quiz_score_100,
        CASE
            WHEN ( SELECT voit_scoring() AS voit_scoring) THEN quiz_priorite
            ELSE NULL
        END AS quiz_priorite,
        CASE
            WHEN ( SELECT voit_scoring() AS voit_scoring) THEN quiz_grille_version
            ELSE NULL
        END AS quiz_grille_version,
    quiz_saisi_par,
    reinscrit_de,
    signal_jeu_ven,
    dm_depuis,
    dm_perdu_par,
    dm_perdu_par_name,
    dm_contact_reussi_par,
    contact_deja_perdu_dm
   FROM leads_enriched_base b
  WHERE (CURRENT_USER = ANY (ARRAY['postgres'::name, 'service_role'::name, 'supabase_admin'::name])) OR ((( SELECT get_user_role() AS get_user_role)) = ANY (ARRAY['ceo'::text, 'agence'::text])) OR ( SELECT can_assign_leads_now() AS can_assign_leads_now) OR apporteur_id = (( SELECT auth.uid() AS uid)) OR (( SELECT get_user_role() AS get_user_role)) = 'apporteur'::text AND (apporteur_id = (( SELECT auth.uid() AS uid)) OR assigned_to = (( SELECT auth.uid() AS uid)) AND COALESCE(assigned_at, 'infinity'::timestamp with time zone) > COALESCE(( SELECT moi_ancien_collaborateur_le() AS moi_ancien_collaborateur_le), '-infinity'::timestamp with time zone)) OR (( SELECT get_user_role() AS get_user_role)) = 'collaborateur'::text AND (assigned_to = (( SELECT auth.uid() AS uid)) OR assigned_to IS NULL AND recycled_at IS NULL AND (status <> ALL (statuts_dm())) AND (EXISTS ( SELECT 1
           FROM profiles p
          WHERE p.id = (( SELECT auth.uid() AS uid)) AND p.collaborateur_level = 'confirme'::text))) OR (contact_id IN ( SELECT mes_contacts_setter_dm() AS mes_contacts_setter_dm));

-- 3. Réponses au questionnaire ------------------------------------------------
drop policy if exists lead_scoring_responses_collab_apporteur_select on public.lead_scoring_responses;

create or replace function public.questionnaire_contact(p_email text)
returns table (id uuid, funnel_slug text, score integer, score_100 integer, priorite text,
               flags text[], answers jsonb, completed_at timestamptz, created_at timestamptz)
language plpgsql stable security definer
set search_path to 'public'
as $$
declare
  v_role text := coalesce(get_user_role(), '');
  v_email text := lower(trim(coalesce(p_email, '')));
  v_voit boolean := public.moi_voit_scoring();
begin
  if v_email = '' then return; end if;
  -- Collaborateurs, CEO, agence : comme avant. Apporteurs : seulement leurs leads.
  if v_role not in ('ceo', 'agence', 'collaborateur') then
    if not (v_role = 'apporteur' and exists (
      select 1 from leads l left join contacts c on c.id = l.contact_id
      where (lower(c.email) = v_email or lower(l.raw_email) = v_email)
        and (l.apporteur_id = auth.uid() or l.assigned_to = auth.uid())
    )) then
      return;
    end if;
  end if;
  return query
    select r.id, r.funnel_slug,
           case when v_voit then r.score end,
           case when v_voit then r.score_100 end,
           case when v_voit then r.priorite end,
           r.flags, r.answers, r.completed_at, r.created_at
    from lead_scoring_responses r
    where lower(r.contact_email) = v_email
    order by r.completed_at desc nulls last, r.created_at desc
    limit 1;
end;
$$;
revoke all on function public.questionnaire_contact(text) from public, anon;
grant execute on function public.questionnaire_contact(text) to authenticated, service_role;

-- 4. Saisie du questionnaire par le setter -----------------------------------
CREATE OR REPLACE FUNCTION public.lead_scoring_saisir(p_lead_id uuid, p_answers jsonb)
 RETURNS TABLE(score integer, priorite text)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
#variable_conflict use_column
declare
  v_role text := coalesce(get_user_role(), '');
  v_lead record;
  v_calc record;
begin
  select l.id, l.assigned_to, l.raw_email, l.raw_phone, l.raw_full_name, c.email as contact_email
    into v_lead
  from leads l left join contacts c on c.id = l.contact_id
  where l.id = p_lead_id;
  if v_lead.id is null then raise exception 'lead_introuvable'; end if;

  if not (v_role = 'ceo' or (v_role = 'collaborateur' and (v_lead.assigned_to = auth.uid() or can_assign_leads_now()))) then
    raise exception 'acces_refuse' using errcode = '42501';
  end if;

  if exists (select 1 from leads_enriched e where e.id = p_lead_id and e.quiz_priorite is not null and e.quiz_saisi_par is null) then
    raise exception 'deja_rempli: le lead a déjà rempli le questionnaire';
  end if;

  select * into v_calc from scoring_calcul(p_answers);
  if v_calc.score is null then raise exception 'reponses_incompletes: les 7 réponses sont nécessaires'; end if;

  -- Une saisie remplace la précédente saisie du setter pour ce lead.
  delete from lead_scoring_responses where lead_id = p_lead_id and saisi_par is not null;

  insert into lead_scoring_responses (funnel_slug, lead_id, saisi_par, contact_email, contact_first_name, contact_phone, answers, flags)
  values ('saisie-setter', p_lead_id, auth.uid(), lower(coalesce(v_lead.contact_email, v_lead.raw_email)), v_lead.raw_full_name, v_lead.raw_phone,
          p_answers,
          array_remove(array[
            case when p_answers ->> 'q4' = 'moins_500' then 'investissement_faible' end,
            case when p_answers ->> 'q6' = 'pas_du_tout' then 'desalignement_humain' end,
            case when p_answers ->> 'q7' = 'pret_action' then 'appel_prioritaire' end
          ], null));

  -- La note n'est plus écrite dans l'historique, visible de tous (11/12/2026).
  insert into lead_activities (lead_id, user_id, action, new_value, note)
  values (p_lead_id, auth.uid(), 'questionnaire_saisi', null, 'Questionnaire saisi par le setter');

  -- Le setter ne voit pas la note ; le CEO, l'agence et voit_scoring, oui.
  if public.moi_voit_scoring() then
    return query select v_calc.score, v_calc.priorite;
  else
    return query select null::integer, null::text;
  end if;
end;
$function$;

update public.lead_activities set new_value = null where action = 'questionnaire_saisi';

-- 5. Discord : canal des RDV de l'équipe sans le score ------------------------
CREATE OR REPLACE FUNCTION public.discord_equipe_rdv_tick(p_envoyer boolean DEFAULT true, p_fenetre interval DEFAULT '03:00:00'::interval)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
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
             'title', '📅 Nouveau RDV' || case when c.calendly_event_id like 'manuel:%' then ' (ajouté à la main)' else '' end || ' — ' || public._dl_agenda(c.event_type),
             'url', 'https://plateforme.albarakaecosysteme.com/calls?call=' || c.id,
             'color', case when c.event_type = 'inscription_conference' then 13938487 else 15844367 end,
             'fields', jsonb_build_array(
               jsonb_build_object('name', 'Prospect', 'value', coalesce(nullif(c.raw_full_name, ''), l.contact_full_name, '—'), 'inline', true),
               jsonb_build_object('name', 'Closer', 'value', coalesce(p.full_name, 'Non affecté'), 'inline', true),
               jsonb_build_object('name', 'Créneau', 'value', public._dl_quand(c.scheduled_at), 'inline', true),
               jsonb_build_object('name', 'Téléphone', 'value', coalesce(nullif(c.raw_phone, ''), l.contact_phone, '—'), 'inline', true),
               jsonb_build_object('name', 'E-mail', 'value', coalesce(nullif(c.raw_email, ''), l.contact_email, '—'), 'inline', true),
               jsonb_build_object('name', 'Source', 'value', public._dl_canal(l.canal) || coalesce(' · ' || t.libelle, ''), 'inline', true),
               jsonb_build_object('name', 'Formulaire', 'value', public._dl_formulaire(coalesce(nullif(c.raw_email, ''), l.contact_email), c.created_at), 'inline', false)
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
       -- call ajouté à la main (07/12/2026) : annoncé seulement s'il est à venir
       and not (c.calendly_event_id like 'manuel:%' and c.scheduled_at <= c.created_at)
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
end $function$;
