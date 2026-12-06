-- ─────────────────────────────────────────────────────────────────────────
-- Appels des élèves : retours de Sidali (06/12/2026), en AJOUT sur le socle du 03/12.
--
-- 1. File partagée entre les coachs : coupée par défaut. Un coach responsable reçoit
--    seul les appels des élèves (Sabrina pour l'instant). Les autres coachs ne voient
--    plus ces appels, sauf ceux qu'ils ont déjà pris en main. L'administrateur voit tout
--    et active la file partagée depuis les réglages.
-- 2. Vrai appel : le lead devient facultatif.
-- 3. Vrai appel : l'élève confirme avoir prévenu son prospect de l'enregistrement et
--    obtenu son accord (obligatoire pour l'envoyer). Les vrais appels peuvent alors
--    entrer dans la bibliothèque, toujours avec l'accord de l'élève.
-- ─────────────────────────────────────────────────────────────────────────

-- ---------------------------------------------------------------- réglages
alter table public.appels_reglages
  add column if not exists file_partagee boolean not null default false,
  add column if not exists coach_responsable uuid references public.profiles(id) on delete set null;

-- le coach responsable de départ : Sabrina (choisie par Sidali), modifiable dans les réglages
update public.appels_reglages
   set coach_responsable = (select p.id from public.profiles p
                             where p.is_coach and p.role <> 'ceo' and coalesce(p.is_active, true)
                               and p.full_name ilike 'sabrina%'
                             order by p.created_at limit 1)
 where coach_responsable is null;

-- les vrais appels peuvent entrer dans la bibliothèque (accord du prospect + accord de l'élève)
update public.appels_reglages set biblio_vrais_appels = true;
alter table public.appels_reglages alter column biblio_vrais_appels set default true;

-- ---------------------------------------------------------------- qui voit les appels des élèves
-- Vrai si ce compte voit tous les appels envoyés par les élèves.
create or replace function public._appels_file_visible(p_uid uuid)
returns boolean
language sql stable security definer set search_path = public
as $$
  select exists (select 1 from profiles where id = p_uid and role = 'ceo')
      or coalesce((select r.file_partagee or r.coach_responsable is null or r.coach_responsable = p_uid from appels_reglages r), true)
$$;
revoke all on function public._appels_file_visible(uuid) from public, anon;
grant execute on function public._appels_file_visible(uuid) to authenticated;

-- Les appels déposés par un coach ne changent pas. Ceux des élèves : l'administrateur,
-- le coach responsable (ou tous les coachs si la file est partagée), et le coach qui l'a déjà pris.
drop policy if exists appels_analyses_lecture on public.appels_analyses;
create policy appels_analyses_lecture on public.appels_analyses
  for select to authenticated
  using ((select public.appels_acces(auth.uid()))
         and (essai_de is null or essai_de = (select auth.uid()))
         and (origine <> 'eleve' or (select public._appels_file_visible(auth.uid())) or coach_id = (select auth.uid())));

-- Les notifications de la file (nouvel appel, relance) : au coach responsable seulement
-- quand la file n'est pas partagée (et au coach qui a déjà pris l'appel). Les alertes
-- à l'administrateur ne changent pas.
create or replace function public._appel_prevenir_coachs(p_appel public.appels_analyses, p_type text, p_titre text, p_corps text, p_ceo_seul boolean default false)
returns void
language plpgsql security definer set search_path = public
as $$
declare
  r appels_reglages;
begin
  if p_appel.essai_de is not null then
    insert into notifications (user_id, type, title, body, link, metadata)
    values (p_appel.essai_de, p_type, p_titre, p_corps, '/coaching/analyse-appels/' || p_appel.id,
            jsonb_build_object('appel_id', p_appel.id, 'essai', true));
    return;
  end if;
  select * into r from appels_reglages;
  insert into notifications (user_id, type, title, body, link, metadata)
  select p.id, p_type, p_titre, p_corps, '/coaching/analyse-appels/' || p_appel.id, jsonb_build_object('appel_id', p_appel.id)
    from profiles p
   where case
           when p_ceo_seul then p.role = 'ceo'
           when r.file_partagee or r.coach_responsable is null then p.is_coach
           else p.is_coach and p.id in (r.coach_responsable, p_appel.coach_id)
         end
     and coalesce(p.is_active, true);
end $$;
revoke all on function public._appel_prevenir_coachs(public.appels_analyses, text, text, text, boolean) from public, anon, authenticated;

-- La fiche d'un élève côté coach : mêmes règles de visibilité que la liste.
create or replace function public.appels_fiche_eleve(p_eleve uuid)
returns jsonb
language plpgsql stable security definer set search_path = public
as $$
declare
  r appels_reglages;
  v jsonb;
  v_tout boolean := _appels_file_visible(auth.uid());
begin
  if not appels_acces(auth.uid()) then
    raise exception 'Accès réservé aux coachs';
  end if;
  select * into r from appels_reglages;
  with mes as (
    select a.*,
           (a.type_appel like 'closing%') as closing,
           case when a.type_appel like 'closing%' then r.duree_min_closing_s else r.duree_min_setting_s end as duree_min
      from appels_analyses a
     where a.eleve_id = p_eleve and a.statut not in ('brouillon', 'refuse')
       and (a.essai_de is null or a.essai_de = auth.uid())
       and (a.origine <> 'eleve' or v_tout or a.coach_id = auth.uid())),
  recurrents as (
    select s ->> 'axe' as axe, count(*) as fois, max(coalesce(m.envoye_le, m.valide_le, m.cree_le)) as dernier
      from mes m, lateral jsonb_array_elements(coalesce(coalesce(m.analyse_coach, m.analyse_ia) -> 'suivi_axes', '[]'::jsonb)) s
     where s ->> 'statut' = 'non_corrige' and coalesce(s ->> 'axe', '') <> ''
     group by 1)
  select jsonb_build_object(
    'eleve', (select jsonb_build_object('id', p.id, 'nom', p.full_name, 'email', p.email) from profiles p where p.id = p_eleve),
    'objectif_roleplays', r.objectif_roleplays,
    'stats', (select jsonb_build_object(
        'total', count(*),
        'roleplays', count(*) filter (where nature = 'roleplay'),
        'vrais', count(*) filter (where nature = 'vrai'),
        'non_precise', count(*) filter (where nature is null),
        'setting', count(*) filter (where not closing),
        'closing', count(*) filter (where closing),
        'par_type', (select coalesce(jsonb_object_agg(t, n), '{}'::jsonb) from (select type_appel t, count(*) n from mes group by 1) x),
        'duree_totale_s', coalesce(round(sum(duree_s)), 0),
        'roleplays_comptes', count(*) filter (where nature = 'roleplay' and coalesce(duree_s, 0) >= duree_min),
        'premier_vrai_le', min(coalesce(soumis_le, cree_le)) filter (where nature = 'vrai'),
        'delai_moyen_h', round((avg(extract(epoch from (envoye_le - soumis_le)) / 3600) filter (where envoye_le is not null and soumis_le is not null))::numeric, 1),
        'en_attente', count(*) filter (where origine = 'eleve' and envoye_le is null))
      from mes),
    'recurrents', (select coalesce(jsonb_agg(jsonb_build_object('axe', axe, 'fois', fois, 'dernier', dernier) order by fois desc, dernier desc), '[]'::jsonb) from recurrents),
    'appels', (select coalesce(jsonb_agg(jsonb_build_object(
        'id', id, 'date', coalesce(soumis_le, cree_le), 'nature', nature, 'type_appel', type_appel, 'duree_s', duree_s,
        'statut', statut, 'origine', origine, 'envoye_le', envoye_le, 'note', coalesce(note_finale, note_ia),
        'priorites', coalesce(analyse_coach, analyse_ia) -> 'retour' -> 'priorites',
        'suivi_axes', coalesce(analyse_coach, analyse_ia) -> 'suivi_axes',
        'biblio', biblio_statut) order by coalesce(soumis_le, cree_le) desc), '[]'::jsonb) from mes))
    into v;
  return v;
end $$;

-- ---------------------------------------------------------------- vrai appel : lead facultatif
create or replace function public.appel_eleve_creer(
  p_nature text, p_type text, p_ext text, p_fichier_nom text default null,
  p_lead_id uuid default null, p_hors_crm boolean default false,
  p_capture text default 'fichier', p_essai boolean default false)
returns jsonb
language plpgsql security definer set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  r appels_reglages;
  v_id uuid := gen_random_uuid();
  v_ext text := lower(regexp_replace(coalesce(p_ext, ''), '[^a-zA-Z0-9]', '', 'g'));
  v_essai boolean := coalesce(p_essai, false);
begin
  if v_uid is null or not appels_eleve_acces(v_uid) then
    raise exception 'L''envoi d''appels est réservé aux élèves du Parcours Setter/Closer.';
  end if;
  select * into r from appels_reglages;
  if v_essai and not exists (select 1 from profiles where id = v_uid and role = 'ceo') then
    raise exception 'Le mode essai est réservé à l''administrateur.';
  end if;
  if p_nature not in ('roleplay', 'vrai') then
    raise exception 'Indique s''il s''agit d''un roleplay ou d''un vrai appel.';
  end if;
  if not (p_type = any (r.types_ouverts)) then
    raise exception 'Ce type d''appel n''est pas encore ouvert.';
  end if;
  if v_ext not in ('mp3', 'm4a', 'wav', 'ogg', 'opus', 'aac', 'flac', 'webm', 'mp4', 'mov', 'avi', 'mkv') then
    raise exception 'Ce format n''est pas pris en charge. Formats acceptés : MP3, M4A, WAV, OGG, OPUS, AAC, FLAC, WEBM, MP4, MOV, AVI, MKV.';
  end if;
  -- le lead est facultatif ; s'il est donné, il doit être un des leads de l'élève
  if p_nature = 'vrai' and p_lead_id is not null
     and not exists (select 1 from leads l where l.id = p_lead_id and l.assigned_to = v_uid) then
    raise exception 'Ce lead ne fait pas partie de tes leads.';
  end if;
  if not v_essai and r.quota_semaine is not null and _appel_envois_semaine(v_uid) >= r.quota_semaine then
    raise exception 'Tu as déjà envoyé % appel(s) sur les 7 derniers jours : c''est le maximum. Tu pourras en envoyer un nouveau dès qu''un créneau se libère.', r.quota_semaine;
  end if;
  -- garde-fou : pas plus de 5 brouillons en attente
  if (select count(*) from appels_analyses where eleve_id = v_uid and origine = 'eleve' and statut = 'brouillon') >= 5 then
    raise exception 'Tu as déjà plusieurs appels en brouillon : envoie-les ou supprime-les avant d''en créer un autre.';
  end if;
  insert into appels_analyses (id, coach_id, eleve_id, origine, nature, type_appel, capture, statut, fichier_path, fichier_nom,
                               lead_id, hors_crm, audio_expire_le, essai_de)
  values (v_id, null, v_uid, 'eleve', p_nature, p_type, coalesce(p_capture, 'fichier'), 'brouillon',
          v_id || '/source.' || v_ext, left(p_fichier_nom, 200),
          case when p_nature = 'vrai' then p_lead_id end,
          p_nature = 'vrai' and p_lead_id is null,
          now() + make_interval(days => r.conservation_jours),
          case when v_essai then v_uid end);
  return jsonb_build_object('id', v_id, 'chemin', v_id || '/source.' || v_ext);
end $$;

-- ---------------------------------------------------------------- vrai appel : accord du prospect obligatoire
create or replace function public.appel_eleve_soumettre(
  p_id uuid, p_bien text, p_bloque text, p_resultat text default null, p_prospect_informe boolean default false)
returns void
language plpgsql security definer set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  a appels_analyses;
  r appels_reglages;
  v_eleve text;
begin
  select * into a from appels_analyses where id = p_id and eleve_id = v_uid and origine = 'eleve' for update;
  if not found then
    raise exception 'Appel introuvable';
  end if;
  if a.statut <> 'brouillon' then
    raise exception 'Cet appel a déjà été envoyé à ton coach.';
  end if;
  if not appels_eleve_acces(v_uid) then
    raise exception 'L''envoi d''appels est réservé aux élèves du Parcours Setter/Closer.';
  end if;
  if length(btrim(coalesce(p_bien, ''))) < 10 or length(btrim(coalesce(p_bloque, ''))) < 10 then
    raise exception 'Réponds aux deux questions de ton auto-analyse (une phrase au moins pour chacune).';
  end if;
  if a.nature = 'vrai' and p_resultat is null then
    raise exception 'Indique le résultat de ton appel.';
  end if;
  if a.nature = 'vrai' and not coalesce(p_prospect_informe, false) then
    raise exception 'Confirme que ton prospect a été prévenu de l''enregistrement et qu''il a donné son accord.';
  end if;
  if not exists (select 1 from storage.objects o where o.bucket_id = 'appels' and o.name = a.fichier_path) then
    raise exception 'L''enregistrement n''est pas encore arrivé sur la plateforme. Patiente quelques secondes et réessaie.';
  end if;
  select * into r from appels_reglages;
  if a.essai_de is null and r.quota_semaine is not null and _appel_envois_semaine(v_uid) >= r.quota_semaine then
    raise exception 'Tu as déjà envoyé % appel(s) sur les 7 derniers jours : c''est le maximum.', r.quota_semaine;
  end if;

  update appels_analyses
     set statut = 'depose', soumis_le = now(), maj_le = now(),
         auto_bien = left(btrim(p_bien), 2000), auto_bloque = left(btrim(p_bloque), 2000),
         resultat = case when nature = 'vrai' then p_resultat end,
         prospect_informe = coalesce(p_prospect_informe, false)
   where id = p_id
  returning * into a;

  -- vrai appel rattaché à un lead : le résultat est noté sur sa fiche (une note, le statut du lead ne change pas)
  if a.lead_id is not null and a.essai_de is null then
    insert into lead_activities (lead_id, user_id, action, new_value, note)
    values (a.lead_id, v_uid, 'appel_enregistre', a.resultat,
            'Appel enregistré sur la plateforme (' || _appel_type_nom(a.type_appel) || '). Résultat indiqué : ' ||
            case a.resultat when 'rdv_pris' then 'RDV pris' when 'vente' then 'vente' when 'pas_qualifie' then 'pas qualifié' else 'à rappeler' end || '.');
  end if;

  select full_name into v_eleve from profiles where id = v_uid;
  perform _appel_prevenir_coachs(a, 'appel_soumis', 'Nouvel appel à traiter',
    coalesce(v_eleve, 'Un élève') || ' · ' || case a.nature when 'vrai' then 'Vrai appel' else 'Roleplay' end || ' · ' || _appel_type_nom(a.type_appel));
end $$;

-- ---------------------------------------------------------------- bibliothèque : un vrai appel sans accord du prospect n'entre pas
create or replace function public.appel_biblio_proposer(p_id uuid)
returns void
language plpgsql security definer set search_path = public
as $$
declare
  a appels_analyses;
  v_coach text;
begin
  if not appels_acces(auth.uid()) then
    raise exception 'Accès réservé aux coachs';
  end if;
  select * into a from appels_analyses where id = p_id for update;
  if not found then
    raise exception 'Appel introuvable';
  end if;
  if a.envoye_le is null then
    raise exception 'Envoie d''abord ton retour à l''élève : il doit pouvoir donner son accord sur la plateforme.';
  end if;
  if a.biblio_statut = 'accepte' then
    raise exception 'Cet appel est déjà dans la bibliothèque.';
  end if;
  if a.nature = 'vrai' and not (select biblio_vrais_appels from appels_reglages) then
    raise exception 'Seuls les roleplays peuvent entrer dans la bibliothèque : un vrai appel contient la voix et la situation d''un prospect.';
  end if;
  if a.nature = 'vrai' and not a.prospect_informe then
    raise exception 'Ce vrai appel ne peut pas entrer dans la bibliothèque : l''élève n''a pas confirmé l''accord de son prospect pour l''enregistrement.';
  end if;
  update appels_analyses
     set biblio_statut = 'propose', biblio_propose_par = auth.uid(), biblio_propose_le = now(), biblio_repondu_le = null, maj_le = now()
   where id = p_id;
  select initcap(lower(split_part(coalesce(full_name, ''), ' ', 1))) into v_coach from profiles where id = auth.uid();
  insert into notifications (user_id, type, title, body, link, metadata)
  values (a.eleve_id, 'appel_biblio', coalesce(nullif(v_coach, ''), 'Ton coach') || ' propose ton appel comme exemple',
          'Il aimerait le partager aux autres élèves dans la bibliothèque des meilleurs appels. À toi de décider.',
          '/training/role-play/appels/' || p_id, jsonb_build_object('appel_id', p_id));
end $$;

-- ---------------------------------------------------------------- réglages (administrateur)
create or replace function public.appels_reglages_enregistrer(p jsonb)
returns void
language plpgsql security definer set search_path = public
as $$
begin
  perform _appels_admin();
  if p ? 'coach_responsable' and nullif(p ->> 'coach_responsable', '') is not null
     and not exists (select 1 from profiles where id = (p ->> 'coach_responsable')::uuid and is_coach) then
    raise exception 'Le coach responsable doit être un coach.';
  end if;
  update appels_reglages set
    quota_semaine = case when p ? 'quota_semaine' then nullif(p ->> 'quota_semaine', '')::integer else quota_semaine end,
    duree_min_setting_s = coalesce((p ->> 'duree_min_setting_s')::integer, duree_min_setting_s),
    duree_min_closing_s = coalesce((p ->> 'duree_min_closing_s')::integer, duree_min_closing_s),
    objectif_roleplays = coalesce((p ->> 'objectif_roleplays')::integer, objectif_roleplays),
    delai_relance_h = coalesce((p ->> 'delai_relance_h')::integer, delai_relance_h),
    delai_alerte_h = coalesce((p ->> 'delai_alerte_h')::integer, delai_alerte_h),
    conservation_jours = coalesce((p ->> 'conservation_jours')::integer, conservation_jours),
    biblio_vrais_appels = coalesce((p ->> 'biblio_vrais_appels')::boolean, biblio_vrais_appels),
    file_partagee = coalesce((p ->> 'file_partagee')::boolean, file_partagee),
    coach_responsable = case when p ? 'coach_responsable' then nullif(p ->> 'coach_responsable', '')::uuid else coach_responsable end,
    types_ouverts = case when p ? 'types_ouverts' then array(select jsonb_array_elements_text(p -> 'types_ouverts')) else types_ouverts end,
    maj_le = now(), maj_par = auth.uid();
end $$;
