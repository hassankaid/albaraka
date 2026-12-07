-- Ajout manuel d'un call (07/12/2026, demande de Hassan) : pour les ventes issues de calls organisés
-- hors de la prise de RDV (WhatsApp, appel direct…), un closer ou le CEO ajoute le call lui-même.
--
--   - le call est identifié par calendly_event_id = « manuel:<id du call> » (comme « agenda:<id> » pour
--     notre moteur) : badge « Ajouté à la main » à l'écran, et le moteur d'agenda sait l'écarter de la
--     répartition à tour de rôle ;
--   - l'origine est un agenda de notre outil de RDV : le call prend son event_type, donc il est compté
--     exactement comme un call réservé sur cet agenda (date de conférence, onglet Équipe, dashboards) ;
--   - le closer peut être un autre membre de l'équipe (notifié) ;
--   - prospect introuvable : fiche contact (sans doublon) + lead « Call ajouté à la main », CEO notifié ;
--   - doublon : un call du même prospect à ±3 jours est signalé avant de créer quoi que ce soit ;
--   - Discord : seul un call à venir est annoncé, avec la mention « ajouté à la main ».
-- Au passage : la règle d'accès « calls_insert_all » laissait n'importe qui (même sans compte) créer
-- un call ; l'insertion directe est réservée au CEO et aux collaborateurs (les webhooks et l'agenda
-- passent par la clé service, non concernée).

-- 1) Source du lead créé depuis un call ajouté à la main
alter table public.leads drop constraint leads_source_check;
alter table public.leads add constraint leads_source_check CHECK ((source = ANY (ARRAY['vsl_a'::text, 'vsl_b'::text, 'webi'::text, 'instagram_ads'::text, 'whatsapp_ads'::text, 'instagram_organic'::text, 'meta_ads'::text, 'autre'::text, 'apporteur_facebook'::text, 'apporteur_whatsapp'::text, 'apporteur_instagram'::text, 'apporteur_linkedin'::text, 'apporteur_recommandation'::text, 'apporteur_telegram'::text, 'apporteur_tiktok'::text, 'apporteur_autre'::text, 'apporteur_quiz'::text, 'webi_wa_ads'::text, 'webi_wa_instagram_organic'::text, 'webi_wa_tiktok_organic'::text, 'webi_wa_youtube_organic'::text, 'webi_wa_direct'::text, 'webi_wa_tiktok_ads'::text, 'webi_wa_snap_ads'::text, 'webi_wa_google_ads'::text, 'webi_vsl_ads'::text, 'webi_vsl_instagram_organic'::text, 'webi_vsl_tiktok_organic'::text, 'webi_vsl_youtube_organic'::text, 'webi_vsl_direct'::text, 'webi_vsl_tiktok_ads'::text, 'webi_vsl_snap_ads'::text, 'webi_vsl_google_ads'::text, 'liberty_ads'::text, 'liberty_instagram_organic'::text, 'liberty_tiktok_organic'::text, 'liberty_youtube_organic'::text, 'liberty_direct'::text, 'liberty_tiktok_ads'::text, 'liberty_snap_ads'::text, 'liberty_google_ads'::text, 'site_vitrine'::text, 'call_manuel'::text])));

insert into public.lead_sources_map (source, canal, tunnel, canal_precision)
values ('call_manuel', 'autre', 'saisie_manuelle', 'Call ajouté à la main')
on conflict do nothing;

-- 2) Insertion directe des calls : équipe seulement
drop policy if exists calls_insert_all on public.calls;
create policy calls_insert_equipe on public.calls for insert to authenticated
  with check ((select public.get_user_role()) = any (array['ceo'::text, 'collaborateur'::text]));

-- 3) Agendas proposés comme origine (actifs, hors essai et hors coaching, qui ne crée jamais de call)
create or replace function public.agendas_call_manuel()
returns table (cle text, nom text, event_type text, duree_min int, closers uuid[])
language sql stable security definer set search_path to 'public'
as $$
  select e.cle, e.nom, e.event_type, e.duree_min,
         coalesce(array(select h.hote_id from public.agenda_evenement_hotes h
                         where h.evenement_id = e.id and h.actif order by h.priorite desc, h.hote_id), '{}')
    from public.agenda_evenements e
   where coalesce(public.get_user_role(), '') in ('ceo', 'collaborateur')
     and e.actif
     and e.event_type is not null
     and e.event_type not in ('test_agenda', 'coaching_individuel')
   order by case e.cle when 'inscription-conference' then 1 when 'rediffusion-conference' then 2
                       when 'pole-vente' then 3 else 4 end, e.nom
$$;
revoke all on function public.agendas_call_manuel() from public, anon;
grant execute on function public.agendas_call_manuel() to authenticated;

-- 4) Création
create or replace function public.creer_call_manuel(
  p_agenda text,
  p_quand timestamptz,
  p_closer uuid,
  p_statut text,
  p_contact_id uuid default null,
  p_nom text default null,
  p_email text default null,
  p_telephone text default null,
  p_follow_up_le date default null,
  p_note text default null,
  p_forcer boolean default false
) returns jsonb
language plpgsql security definer set search_path to 'public'
as $$
declare
  v_moi uuid := auth.uid();
  v_role text := coalesce(public.get_user_role(), '');
  v_moi_nom text;
  v_closer_nom text;
  v_ag record;
  v_contact uuid;
  v_ct record;
  v_contact_cree boolean := false;
  v_lead uuid;
  v_lead_cree boolean := false;
  v_doublons jsonb;
  v_call uuid := gen_random_uuid();
  v_note text := nullif(btrim(coalesce(p_note, '')), '');
  v_quand text;
  v_nom text;
begin
  if v_moi is null then
    raise exception 'Connexion requise';
  end if;
  if v_role not in ('ceo', 'collaborateur') then
    raise exception 'Seuls les closers et le CEO peuvent ajouter un call';
  end if;

  select e.cle, e.nom, e.event_type, e.duree_min into v_ag
    from public.agenda_evenements e
   where e.cle = p_agenda and e.actif and e.event_type not in ('test_agenda', 'coaching_individuel');
  if not found then
    raise exception 'Agenda inconnu ou inactif';
  end if;

  if p_quand is null then
    raise exception 'La date du call est obligatoire';
  end if;
  if p_quand > now() + interval '1 year' or p_quand < now() - interval '1 year' then
    raise exception 'La date du call doit être à moins d''un an d''aujourd''hui';
  end if;

  if p_statut is null or p_statut not in ('planifie', 'no_show', 'pas_interesse', 'disqualifie', 'non_close',
       'renvoye_pole_vente', 'renvoye_conference', 'rediffusion', 'follow_up', 'close') then
    raise exception 'Statut inconnu';
  end if;
  if p_statut <> 'planifie' and p_quand > now() + interval '15 minutes' then
    raise exception 'Un call à venir ne peut pas encore avoir de résultat : laisse-le « Planifié »';
  end if;
  if p_statut = 'follow_up' and (p_follow_up_le is null or p_follow_up_le < (now() at time zone 'Europe/Paris')::date) then
    raise exception 'Choisis une date de relance (aujourd''hui ou plus tard)';
  end if;

  select full_name into v_closer_nom
    from public.profiles
   where id = p_closer and role in ('ceo', 'collaborateur') and coalesce(is_active, true);
  if v_closer_nom is null then
    raise exception 'Ce membre ne peut pas recevoir de call';
  end if;
  select full_name into v_moi_nom from public.profiles where id = v_moi;

  -- Prospect : fiche existante, sinon trouvée ou créée par e-mail / téléphone (sans doublon)
  if p_contact_id is not null then
    select id into v_contact from public.contacts where id = p_contact_id;
    if v_contact is null then
      raise exception 'Fiche contact introuvable';
    end if;
  else
    if nullif(btrim(coalesce(p_nom, '')), '') is null then
      raise exception 'Le nom du prospect est obligatoire';
    end if;
    if nullif(btrim(coalesce(p_email, '')), '') is null and nullif(btrim(coalesce(p_telephone, '')), '') is null then
      raise exception 'Indique au moins le téléphone ou l''e-mail du prospect';
    end if;
    v_contact := public.find_or_create_contact(nullif(btrim(p_email), ''), nullif(btrim(p_telephone), ''), btrim(p_nom));
    if v_contact is null then
      raise exception 'Impossible de créer la fiche contact';
    end if;
    -- une fiche créée dans cette transaction porte created_at = now()
    select (created_at = now()) into v_contact_cree from public.contacts where id = v_contact;
  end if;

  select id, full_name, email, coalesce(phone_original, phone_normalized) as tel into v_ct
    from public.contacts where id = v_contact;

  -- Doublon : un call non annulé du même prospect à ±3 jours
  if not p_forcer then
    select jsonb_agg(jsonb_build_object(
             'id', c.id, 'scheduled_at', c.scheduled_at, 'status', c.status,
             'closer', p.full_name, 'agenda', c.event_type) order by c.scheduled_at)
      into v_doublons
      from public.calls c
      left join public.profiles p on p.id = c.assigned_to
     where c.contact_id = v_contact
       and c.status <> 'annule'
       and c.scheduled_at between p_quand - interval '3 days' and p_quand + interval '3 days';
    if v_doublons is not null then
      return jsonb_build_object('cree', false, 'doublons', v_doublons, 'contact_id', v_contact);
    end if;
  end if;

  -- Lead : le plus récent non converti du contact (comme le moteur d'agenda), sinon un nouveau
  select ld.id into v_lead
    from public.leads ld
   where ld.contact_id = v_contact and ld.status <> 'converti'
   order by (ld.fiche_principale_id is null) desc, ld.created_at desc
   limit 1;
  if v_lead is null then
    insert into public.leads (contact_id, source, source_detail, status, assigned_to, assigned_at,
                              raw_full_name, raw_email, raw_phone, notes)
    values (v_contact, 'call_manuel', v_ag.nom, 'a_qualifier', p_closer, now(),
            v_ct.full_name, v_ct.email, v_ct.tel,
            format('Fiche créée le %s par %s en ajoutant un call à la main (agenda « %s »).',
                   to_char(now() at time zone 'Europe/Paris', 'DD/MM/YYYY'), coalesce(v_moi_nom, '?'), v_ag.nom))
    returning id into v_lead;
    v_lead_cree := true;
  end if;

  -- Le call naît « planifié » (comme une réservation : lead passé « call booké », demande de rappel
  -- refermée, date de conférence), puis reçoit son résultat.
  insert into public.calls (id, contact_id, lead_id, calendly_event_id, event_type, scheduled_at,
                            duration_minutes, assigned_to, status, raw_full_name, raw_email, raw_phone, closer_notes)
  values (v_call, v_contact, v_lead, 'manuel:' || v_call, v_ag.event_type, p_quand,
          coalesce(v_ag.duree_min, 30), p_closer, 'planifie', v_ct.full_name, v_ct.email, v_ct.tel, v_note);

  insert into public.call_activities (call_id, user_id, action, new_value, note)
  values (v_call, v_moi, 'cree_manuellement', v_ag.cle,
          format('Call ajouté à la main par %s (agenda « %s »)%s.', coalesce(v_moi_nom, '?'), v_ag.nom,
                 case when p_closer <> v_moi then ', confié à ' || v_closer_nom else '' end));

  if p_statut <> 'planifie' then
    update public.calls
       set status = p_statut,
           follow_up_le = case when p_statut = 'follow_up' then p_follow_up_le else null end
     where id = v_call;
    insert into public.call_activities (call_id, user_id, action, old_value, new_value)
    values (v_call, v_moi, 'status_change', 'planifie', p_statut);
  end if;

  if v_note is not null then
    insert into public.call_activities (call_id, user_id, action, note)
    values (v_call, v_moi, 'note_added', v_note);
  end if;

  v_nom := coalesce(nullif(btrim(v_ct.full_name), ''), 'un prospect');
  v_quand := to_char(p_quand at time zone 'Europe/Paris', 'DD/MM à HH24"h"MI');

  if p_closer <> v_moi then
    insert into public.notifications (user_id, type, title, body, link, metadata)
    values (p_closer, 'call_confie', 'Un call t''a été confié',
            format('%s a ajouté à la main le call de %s du %s (%s) et te l''a confié.',
                   coalesce(v_moi_nom, 'Quelqu''un'), v_nom, v_quand, v_ag.nom),
            '/calls', jsonb_build_object('call_id', v_call, 'par', v_moi, 'manuel', true));
  end if;

  if v_lead_cree then
    insert into public.notifications (user_id, type, title, body, link, metadata)
    select pr.id, 'call_manuel_nouveau_prospect', 'Nouveau prospect créé depuis un call ajouté à la main',
           format('%s a ajouté un call pour %s, introuvable jusqu''ici (%s, agenda « %s »). %s',
                  coalesce(v_moi_nom, 'Quelqu''un'), v_nom, v_quand, v_ag.nom,
                  case when v_contact_cree then 'Fiche contact et lead créés.' else 'Lead créé (la fiche contact existait déjà).' end),
           '/calls', jsonb_build_object('call_id', v_call, 'lead_id', v_lead, 'contact_id', v_contact, 'par', v_moi)
      from public.profiles pr
     where pr.role = 'ceo' and coalesce(pr.is_active, true) and pr.id <> v_moi;
  end if;

  return jsonb_build_object('cree', true, 'call_id', v_call, 'contact_id', v_contact, 'lead_id', v_lead,
                            'lead_cree', v_lead_cree, 'contact_cree', v_contact_cree);
end
$$;
revoke all on function public.creer_call_manuel(text, timestamptz, uuid, text, uuid, text, text, text, date, text, boolean) from public, anon;
grant execute on function public.creer_call_manuel(text, timestamptz, uuid, text, uuid, text, text, text, date, text, boolean) to authenticated;

-- 5) Discord : un call ajouté à la main n'est annoncé que s'il est à venir, avec la mention « ajouté à la main »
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
        left join public.agenda_rdv ar on ar.call_id = c.id
        left join public.profiles pc on pc.id = ar.cree_par
       where c.created_at >= now() - p_fenetre
         and coalesce(c.event_type, '') <> 'test_agenda'
         -- call ajouté à la main (07/12/2026) : annoncé seulement s'il est à venir
         and not (c.calendly_event_id like 'manuel:%' and c.scheduled_at <= c.created_at)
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

-- 6) Recherche du prospect (nom, e-mail ou téléphone), avec son dernier call
create or replace function public.chercher_prospect_call_manuel(p_q text)
returns table (id uuid, full_name text, email text, telephone text,
               dernier_call_le timestamptz, dernier_call_statut text, dernier_call_closer text)
language plpgsql stable security definer set search_path to 'public'
as $$
declare
  v_q text := btrim(coalesce(p_q, ''));
  v_chiffres text := regexp_replace(coalesce(p_q, ''), '[^0-9]', '', 'g');
begin
  if coalesce(public.get_user_role(), '') not in ('ceo', 'collaborateur') then
    raise exception 'Réservé à l''équipe';
  end if;
  if length(v_q) < 3 then
    return;
  end if;
  return query
  select c.id, c.full_name, c.email, coalesce(c.phone_original, c.phone_normalized),
         k.scheduled_at, k.status, p.full_name
    from public.contacts c
    left join lateral (select x.scheduled_at, x.status, x.assigned_to from public.calls x
                        where x.contact_id = c.id order by x.scheduled_at desc nulls last limit 1) k on true
    left join public.profiles p on p.id = k.assigned_to
   where c.full_name ilike '%' || v_q || '%'
      or c.email ilike '%' || v_q || '%'
      or (length(v_chiffres) >= 6 and right(regexp_replace(coalesce(c.phone_normalized, ''), '[^0-9]', '', 'g'), 9)
                                         like '%' || right(v_chiffres, 9) || '%')
   order by (c.full_name ilike v_q || '%') desc, k.scheduled_at desc nulls last, c.created_at desc
   limit 8;
end
$$;
revoke all on function public.chercher_prospect_call_manuel(text) from public, anon;
grant execute on function public.chercher_prospect_call_manuel(text) to authenticated;
