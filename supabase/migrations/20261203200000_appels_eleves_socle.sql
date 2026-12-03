-- ─────────────────────────────────────────────────────────────────────────
-- Appels des élèves, socle (cahier « Outil d'enregistrement et d'analyse d'appels »
-- de Sidali, 07/11/2026 ; développé sur la branche appels-eleves, 03/12/2026).
--
-- Jusqu'ici le coach déposait l'appel à la place de l'élève. Ici l'élève envoie son
-- appel lui-même (roleplay ou vrai appel), remplit son auto-analyse, et le coach
-- le traite dans sa file : transcription automatique, analyse IA lancée par le
-- coach seulement, puis retour envoyé sur la plateforme.
--
-- Tout est en AJOUT : l'outil du coach en ligne continue de fonctionner à
-- l'identique (dépôt par le coach, analyse automatique, validation).
--
-- L'élève ne lit jamais la table : l'analyse de l'IA et la note ne lui sont pas
-- destinées. Il passe par mes_appels() / mon_appel(), qui ne renvoient que ce
-- qu'il a le droit de voir.
--
-- « essai_de » : un appel d'essai n'est visible que par le compte qui l'a créé
-- (CEO seulement) et ne notifie personne d'autre. Il sert à essayer la branche
-- et à filmer les écrans sans polluer la file des coachs.
-- ─────────────────────────────────────────────────────────────────────────

-- ---------------------------------------------------------------- réglages
create table if not exists public.appels_reglages (
  id boolean primary key default true check (id),
  -- nombre d'appels qu'un élève peut envoyer par semaine glissante (null : pas de limite)
  quota_semaine integer default 2 check (quota_semaine is null or quota_semaine > 0),
  -- durée minimum pour qu'un roleplay compte dans le compteur
  duree_min_setting_s integer not null default 480,
  duree_min_closing_s integer not null default 1800,
  -- le compteur de roleplays affiché à l'élève (« 10 roleplays effectués »)
  objectif_roleplays integer not null default 10,
  -- délais de retour du coach
  delai_relance_h integer not null default 24,
  delai_alerte_h integer not null default 48,
  -- conservation de l'audio (les textes sont gardés)
  conservation_jours integer not null default 180,
  -- types d'appel que les élèves peuvent envoyer
  types_ouverts text[] not null default array['setting_ads'],
  -- formations qui donnent accès à l'envoi d'appels
  formations_acces text[] not null default array['parcours-setter-closer'],
  maj_le timestamptz not null default now(),
  maj_par uuid references public.profiles(id)
);
insert into public.appels_reglages (id) values (true) on conflict (id) do nothing;

alter table public.appels_reglages enable row level security;
drop policy if exists appels_reglages_lecture on public.appels_reglages;
create policy appels_reglages_lecture on public.appels_reglages
  for select to authenticated using (true);
revoke all on public.appels_reglages from anon;
revoke insert, update, delete on public.appels_reglages from authenticated;
grant select on public.appels_reglages to authenticated;

-- ---------------------------------------------------------------- colonnes
alter table public.appels_analyses
  add column if not exists origine text not null default 'coach',
  add column if not exists nature text,
  add column if not exists capture text not null default 'fichier',
  add column if not exists lead_id uuid references public.leads(id) on delete set null,
  add column if not exists hors_crm boolean not null default false,
  add column if not exists resultat text,
  add column if not exists auto_bien text,
  add column if not exists auto_bloque text,
  add column if not exists soumis_le timestamptz,
  add column if not exists message text,
  add column if not exists message_genere text,
  add column if not exists envoye_le timestamptz,
  add column if not exists envoye_par uuid references public.profiles(id),
  add column if not exists lu_le timestamptz,
  add column if not exists motif_refus text,
  add column if not exists relance_le timestamptz,
  add column if not exists alerte_le timestamptz,
  add column if not exists essai_de uuid references public.profiles(id);

-- un appel envoyé par un élève n'a pas de coach tant qu'aucun ne l'a pris
alter table public.appels_analyses alter column coach_id drop not null;

alter table public.appels_analyses drop constraint if exists appels_analyses_statut_check;
alter table public.appels_analyses add constraint appels_analyses_statut_check
  check (statut in ('brouillon', 'depose', 'en_cours', 'transcrit', 'a_valider', 'valide', 'refuse', 'erreur'));

alter table public.appels_analyses drop constraint if exists appels_analyses_type_appel_check;
alter table public.appels_analyses add constraint appels_analyses_type_appel_check
  check (type_appel in ('setting_ads', 'setting_organique', 'closing_carte', 'closing_pass', 'closing_liberty'));

alter table public.appels_analyses drop constraint if exists appels_analyses_origine_check;
alter table public.appels_analyses add constraint appels_analyses_origine_check check (origine in ('coach', 'eleve'));
alter table public.appels_analyses drop constraint if exists appels_analyses_nature_check;
alter table public.appels_analyses add constraint appels_analyses_nature_check check (nature in ('roleplay', 'vrai'));
alter table public.appels_analyses drop constraint if exists appels_analyses_capture_check;
alter table public.appels_analyses add constraint appels_analyses_capture_check check (capture in ('fichier', 'micro', 'visio'));
alter table public.appels_analyses drop constraint if exists appels_analyses_resultat_check;
alter table public.appels_analyses add constraint appels_analyses_resultat_check
  check (resultat in ('rdv_pris', 'vente', 'pas_qualifie', 'a_rappeler'));
alter table public.appels_analyses drop constraint if exists appels_analyses_coach_check;
alter table public.appels_analyses add constraint appels_analyses_coach_check check (coach_id is not null or origine = 'eleve');

create index if not exists appels_analyses_eleve_soumis_idx on public.appels_analyses (eleve_id, soumis_le desc);

-- Un appel d'essai n'est vu que par son auteur.
drop policy if exists appels_analyses_lecture on public.appels_analyses;
create policy appels_analyses_lecture on public.appels_analyses
  for select to authenticated
  using ((select public.appels_acces(auth.uid())) and (essai_de is null or essai_de = (select auth.uid())));

-- ---------------------------------------------------------------- accès de l'élève
create or replace function public.appels_eleve_acces(p_uid uuid)
returns boolean
language sql stable security definer set search_path = public
as $$
  select coalesce((select p.is_coach or p.role = 'ceo' from profiles p where p.id = p_uid), false)
      or exists (select 1
                   from formation_enrollments e
                   join formations f on f.id = e.formation_id
                  where e.user_id = p_uid and e.revoked_at is null
                    and f.slug = any ((select formations_acces from appels_reglages)::text[]))
$$;

-- Les fichiers d'un élève dans le stockage : <id de l'appel>/…
-- p_action : 'ecrire' (tant que l'appel n'est pas chez le coach), 'lire', 'supprimer'.
create or replace function public.appel_fichier_eleve(p_nom text, p_action text)
returns boolean
language sql stable security definer set search_path = public
as $$
  select exists (
    select 1 from appels_analyses a
     where a.id::text = split_part(p_nom, '/', 1)
       and a.eleve_id = auth.uid()
       and case p_action
             when 'ecrire' then a.origine = 'eleve' and a.statut in ('brouillon', 'depose', 'en_cours')
             when 'supprimer' then a.origine = 'eleve' and a.statut in ('brouillon', 'refuse')
             else a.origine = 'eleve' or a.envoye_le is not null
           end)
$$;

drop policy if exists appels_fichiers_eleve_lecture on storage.objects;
create policy appels_fichiers_eleve_lecture on storage.objects
  for select to authenticated
  using (bucket_id = 'appels' and public.appel_fichier_eleve(name, 'lire'));

drop policy if exists appels_fichiers_eleve_depot on storage.objects;
create policy appels_fichiers_eleve_depot on storage.objects
  for insert to authenticated
  with check (bucket_id = 'appels' and public.appel_fichier_eleve(name, 'ecrire'));

drop policy if exists appels_fichiers_eleve_maj on storage.objects;
create policy appels_fichiers_eleve_maj on storage.objects
  for update to authenticated
  using (bucket_id = 'appels' and public.appel_fichier_eleve(name, 'ecrire'));

drop policy if exists appels_fichiers_eleve_suppression on storage.objects;
create policy appels_fichiers_eleve_suppression on storage.objects
  for delete to authenticated
  using (bucket_id = 'appels' and public.appel_fichier_eleve(name, 'supprimer'));

-- ---------------------------------------------------------------- outils internes
create or replace function public._appel_type_nom(p_type text)
returns text
language sql immutable
as $$
  select case p_type
    when 'setting_ads' then 'Setting ADS'
    when 'setting_organique' then 'Setting Organique'
    when 'closing_carte' then 'Closing À la carte'
    when 'closing_pass' then 'Closing Pass'
    when 'closing_liberty' then 'Closing Liberty'
    else p_type end
$$;

-- Prévenir les coachs (ou seulement l'auteur d'un appel d'essai).
create or replace function public._appel_prevenir_coachs(p_appel public.appels_analyses, p_type text, p_titre text, p_corps text, p_ceo_seul boolean default false)
returns void
language plpgsql security definer set search_path = public
as $$
begin
  if p_appel.essai_de is not null then
    insert into notifications (user_id, type, title, body, link, metadata)
    values (p_appel.essai_de, p_type, p_titre, p_corps, '/coaching/analyse-appels/' || p_appel.id,
            jsonb_build_object('appel_id', p_appel.id, 'essai', true));
    return;
  end if;
  insert into notifications (user_id, type, title, body, link, metadata)
  select p.id, p_type, p_titre, p_corps, '/coaching/analyse-appels/' || p_appel.id, jsonb_build_object('appel_id', p_appel.id)
    from profiles p
   where case when p_ceo_seul then p.role = 'ceo' else p.is_coach end
     and coalesce(p.is_active, true);
end $$;

-- Combien d'appels l'élève a envoyés sur les 7 derniers jours (les appels refusés ne comptent pas).
create or replace function public._appel_envois_semaine(p_uid uuid)
returns integer
language sql stable security definer set search_path = public
as $$
  select count(*)::integer from appels_analyses
   where eleve_id = p_uid and origine = 'eleve' and statut not in ('brouillon', 'refuse')
     and soumis_le > now() - interval '7 days'
$$;

-- ---------------------------------------------------------------- élève : créer, envoyer, lire
-- Crée le brouillon et renvoie où déposer le fichier. Rien ne part au coach ici.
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
  if p_nature = 'vrai' then
    if p_lead_id is not null then
      if not exists (select 1 from leads l where l.id = p_lead_id and l.assigned_to = v_uid) then
        raise exception 'Ce lead ne fait pas partie de tes leads.';
      end if;
    elsif not coalesce(p_hors_crm, false) then
      raise exception 'Choisis le lead concerné, ou indique que le prospect n''est pas dans le CRM.';
    end if;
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

-- L'élève valide son envoi : auto-analyse obligatoire, puis l'appel part au coach.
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
  v_lead text;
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

-- Lance la transcription (jamais l'analyse) : par l'élève juste après son envoi, ou par un coach.
create or replace function public.appel_transcrire(p_id uuid)
returns jsonb
language plpgsql security definer set search_path = public, extensions
as $$
declare
  v_uid uuid := auth.uid();
  a appels_analyses;
  v_jeton text := encode(gen_random_bytes(24), 'hex');
begin
  select * into a from appels_analyses where id = p_id for update;
  if not found or not (a.eleve_id = v_uid and a.origine = 'eleve' or appels_acces(v_uid)) then
    raise exception 'Appel introuvable';
  end if;
  if a.statut = 'en_cours' and a.lance_le > now() - interval '30 minutes' then
    raise exception 'La transcription de cet appel est déjà en cours';
  end if;
  if a.statut not in ('depose', 'erreur', 'en_cours') or a.transcription is not null then
    raise exception 'Cet appel n''attend pas de transcription';
  end if;
  if a.fichier_path is null then
    raise exception 'Le fichier de l''appel n''est pas encore déposé';
  end if;
  update appels_analyses
     set statut = 'en_cours', etape = 'demarrage', erreur = null, lance_le = now(),
         jeton_hash = encode(digest(v_jeton, 'sha256'), 'hex'), maj_le = now()
   where id = p_id;
  return jsonb_build_object('jeton', v_jeton, 'fichier_path', a.fichier_path);
end $$;

-- La machine a fini la transcription : l'appel attend que le coach lance l'analyse.
create or replace function public.appel_job_transcrit(p_id uuid, p_jeton text)
returns void
language plpgsql security definer set search_path = public
as $$
begin
  perform _appel_job(p_id, p_jeton);
  update appels_analyses set statut = 'transcrit', etape = null, jeton_hash = null, maj_le = now() where id = p_id;
end $$;

-- Ce que l'élève voit de ses appels. Jamais l'analyse de l'IA ni la note.
create or replace function public._appel_vue_eleve(a public.appels_analyses, p_detail boolean)
returns jsonb
language plpgsql stable security definer set search_path = public
as $$
declare
  r appels_reglages;
  v jsonb;
  v_min integer;
begin
  select * into r from appels_reglages;
  v_min := case when a.type_appel like 'closing%' then r.duree_min_closing_s else r.duree_min_setting_s end;
  v := jsonb_build_object(
    'id', a.id, 'cree_le', a.cree_le, 'soumis_le', a.soumis_le, 'nature', a.nature, 'type_appel', a.type_appel,
    'capture', a.capture, 'duree_s', a.duree_s, 'origine', a.origine,
    'etat', case
      when a.envoye_le is not null then 'retour_recu'
      when a.statut = 'brouillon' then 'brouillon'
      when a.statut = 'refuse' then 'a_refaire'
      else 'chez_le_coach' end,
    'envoye_le', a.envoye_le, 'lu_le', a.lu_le, 'motif_refus', a.motif_refus, 'resultat', a.resultat,
    'hors_crm', a.hors_crm, 'essai', a.essai_de is not null,
    'duree_min_s', v_min,
    'compte', a.nature = 'roleplay' and a.statut not in ('brouillon', 'refuse') and coalesce(a.duree_s, 0) >= v_min,
    'trop_court', a.nature = 'roleplay' and a.duree_s is not null and a.duree_s < v_min,
    'lead', (select coalesce(nullif(btrim(l.raw_full_name), ''), 'Lead') from leads l where l.id = a.lead_id),
    'coach', (select initcap(lower(split_part(coalesce(p.full_name, ''), ' ', 1))) from profiles p where p.id = coalesce(a.envoye_par, a.coach_id)));
  if p_detail then
    v := v || jsonb_build_object(
      'fichier_path', a.fichier_path, 'fichier_nom', a.fichier_nom,
      'audio_path', a.audio_path, 'audio_supprime_le', a.audio_supprime_le, 'audio_expire_le', a.audio_expire_le,
      'auto_bien', a.auto_bien, 'auto_bloque', a.auto_bloque,
      'voix_inversees', a.voix_inversees,
      'transcription', case when a.transcription is null then null else jsonb_build_object('tours', a.transcription -> 'tours') end,
      'message', case when a.envoye_le is not null then a.message end);
  end if;
  return v;
end $$;

create or replace function public.mes_appels()
returns jsonb
language sql stable security definer set search_path = public
as $$
  select jsonb_build_object(
    'acces', appels_eleve_acces(auth.uid()),
    'envois_semaine', _appel_envois_semaine(auth.uid()),
    'reglages', (select to_jsonb(r) - 'maj_par' - 'maj_le' - 'id' from appels_reglages r),
    'appels', coalesce((
      select jsonb_agg(_appel_vue_eleve(a, false) order by coalesce(a.soumis_le, a.cree_le) desc)
        from appels_analyses a
       where a.eleve_id = auth.uid() and (a.origine = 'eleve' or a.envoye_le is not null)), '[]'::jsonb))
$$;

create or replace function public.mon_appel(p_id uuid)
returns jsonb
language plpgsql stable security definer set search_path = public
as $$
declare
  a appels_analyses;
begin
  select * into a from appels_analyses
   where id = p_id and eleve_id = auth.uid() and (origine = 'eleve' or envoye_le is not null);
  if not found then
    raise exception 'Appel introuvable';
  end if;
  return _appel_vue_eleve(a, true);
end $$;

create or replace function public.appel_eleve_lu(p_id uuid)
returns void
language sql security definer set search_path = public
as $$
  update appels_analyses set lu_le = now()
   where id = p_id and eleve_id = auth.uid() and envoye_le is not null and lu_le is null
$$;

-- L'élève supprime un brouillon (ou un appel que le coach lui a demandé de refaire).
create or replace function public.appel_eleve_supprimer(p_id uuid)
returns void
language plpgsql security definer set search_path = public
as $$
begin
  delete from appels_analyses
   where id = p_id and eleve_id = auth.uid() and origine = 'eleve' and statut in ('brouillon', 'refuse');
  if not found then
    raise exception 'Un appel déjà envoyé à ton coach ne peut plus être supprimé.';
  end if;
end $$;

-- Les leads de l'élève, pour rattacher un vrai appel.
create or replace function public.appel_eleve_leads(p_q text default '')
returns table (id uuid, nom text, statut text)
language sql stable security definer set search_path = public
as $$
  select l.id, coalesce(nullif(btrim(l.raw_full_name), ''), nullif(btrim(l.raw_phone), ''), 'Lead sans nom'), l.status::text
    from leads l
   where l.assigned_to = auth.uid()
     and (coalesce(p_q, '') = '' or l.raw_full_name ilike '%' || p_q || '%' or l.raw_phone ilike '%' || p_q || '%')
   order by l.updated_at desc nulls last
   limit 20
$$;

-- ---------------------------------------------------------------- coach
-- Inchangée pour le coach, à deux ajouts près : le premier coach qui lance l'analyse prend
-- l'appel d'un élève, et on refuse tout de suite s'il n'existe pas de grille pour ce type.
create or replace function public.appel_lancer(p_id uuid, p_mode text default 'complet')
returns text
language plpgsql security definer set search_path = public, extensions
as $$
declare
  a appels_analyses;
  v_jeton text := encode(gen_random_bytes(24), 'hex');
begin
  if not appels_acces(auth.uid()) then
    raise exception 'Accès réservé aux coachs';
  end if;
  select * into a from appels_analyses where id = p_id for update;
  if not found then
    raise exception 'Appel introuvable';
  end if;
  if a.statut = 'en_cours' and a.lance_le > now() - interval '30 minutes' then
    raise exception 'L''analyse de cet appel est déjà en cours';
  end if;
  if a.statut in ('brouillon', 'refuse') then
    raise exception 'Cet appel n''a pas été envoyé au coach';
  end if;
  if not exists (select 1 from appels_referentiels where type_appel = a.type_appel and actif) then
    raise exception 'L''analyse par l''IA n''est pas encore disponible pour ce type d''appel (%).', _appel_type_nom(a.type_appel);
  end if;
  if p_mode = 'analyse' then
    if a.transcription is null then
      raise exception 'Pas encore de transcription pour cet appel';
    end if;
    if a.statut = 'valide' then
      raise exception 'Cet appel est déjà validé : rouvre-le d''abord';
    end if;
  elsif a.fichier_path is null then
    raise exception 'Le fichier de l''appel n''est pas encore déposé';
  end if;
  update appels_analyses
     set statut = 'en_cours', etape = 'demarrage', erreur = null, lance_le = now(),
         coach_id = coalesce(coach_id, auth.uid()),
         jeton_hash = encode(digest(v_jeton, 'sha256'), 'hex'), maj_le = now()
   where id = p_id;
  return v_jeton;
end $$;

-- Inchangée, sauf qu'un appel d'élève sans coach (transcription seule) ne notifie personne.
create or replace function public.appel_job_erreur(p_id uuid, p_jeton text, p_message text)
returns void
language plpgsql security definer set search_path = public
as $$
declare
  a appels_analyses;
begin
  a := _appel_job(p_id, p_jeton);
  update appels_analyses
     set statut = 'erreur', etape = null, erreur = left(p_message, 1000), jeton_hash = null, maj_le = now()
   where id = p_id;
  if a.coach_id is not null then
    insert into notifications (user_id, type, title, body, link, metadata)
    values (a.coach_id, 'appel_erreur', 'L''analyse d''appel n''a pas abouti', left(p_message, 300),
            '/coaching/analyse-appels/' || p_id, jsonb_build_object('appel_id', p_id));
  end if;
end $$;

-- Le coach envoie son retour à l'élève : le message relu, et la version corrigée de l'analyse
-- quand il y en a une. L'analyse d'origine de l'IA (analyse_ia) n'est jamais touchée.
create or replace function public.appel_envoyer(
  p_id uuid, p_message text, p_message_genere text default null,
  p_analyse jsonb default null, p_note numeric default null, p_nb_corrections integer default null,
  p_exemple boolean default null)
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
  if length(btrim(coalesce(p_message, ''))) < 20 then
    raise exception 'Le message pour l''élève est vide.';
  end if;
  select * into a from appels_analyses where id = p_id for update;
  if not found then
    raise exception 'Appel introuvable';
  end if;
  if a.statut not in ('transcrit', 'a_valider', 'valide') then
    raise exception 'Cet appel n''est pas prêt : la transcription n''est pas terminée.';
  end if;
  update appels_analyses
     set statut = 'valide',
         analyse_coach = coalesce(p_analyse, analyse_coach),
         note_finale = coalesce(round(p_note, 1), note_finale),
         nb_corrections = coalesce(greatest(0, p_nb_corrections), nb_corrections),
         exemple_reference = coalesce(p_exemple, exemple_reference),
         valide_par = coalesce(valide_par, auth.uid()), valide_le = coalesce(valide_le, now()),
         coach_id = coalesce(coach_id, auth.uid()),
         message = btrim(p_message), message_genere = coalesce(p_message_genere, message_genere),
         envoye_le = now(), envoye_par = auth.uid(), lu_le = null, maj_le = now()
   where id = p_id;
  select initcap(lower(split_part(coalesce(full_name, ''), ' ', 1))) into v_coach from profiles where id = auth.uid();
  insert into notifications (user_id, type, title, body, link, metadata)
  values (a.eleve_id, 'appel_retour',
          coalesce(nullif(v_coach, ''), 'Ton coach') || ' t''a envoyé son retour',
          case a.nature when 'vrai' then 'Vrai appel' when 'roleplay' then 'Roleplay' else 'Appel' end || ' ' ||
            _appel_type_nom(a.type_appel) || ' du ' || to_char(coalesce(a.soumis_le, a.cree_le) at time zone 'Europe/Paris', 'DD/MM') || ' · voir le retour',
          '/training/role-play/appels/' || p_id, jsonb_build_object('appel_id', p_id));
end $$;

-- Le coach renvoie l'appel à l'élève sans le traiter (inaudible, mauvais fichier…).
create or replace function public.appel_refuser(p_id uuid, p_motif text)
returns void
language plpgsql security definer set search_path = public
as $$
declare
  a appels_analyses;
begin
  if not appels_acces(auth.uid()) then
    raise exception 'Accès réservé aux coachs';
  end if;
  if length(btrim(coalesce(p_motif, ''))) < 5 then
    raise exception 'Explique à l''élève pourquoi il doit refaire son appel.';
  end if;
  update appels_analyses
     set statut = 'refuse', motif_refus = left(btrim(p_motif), 1000), coach_id = coalesce(coach_id, auth.uid()),
         etape = null, jeton_hash = null, maj_le = now()
   where id = p_id and origine = 'eleve' and statut in ('depose', 'transcrit', 'a_valider', 'erreur') and envoye_le is null
  returning * into a;
  if not found then
    raise exception 'Cet appel ne peut pas être renvoyé à l''élève.';
  end if;
  insert into notifications (user_id, type, title, body, link, metadata)
  values (a.eleve_id, 'appel_a_refaire', 'Ton appel est à refaire', left(a.motif_refus, 300),
          '/training/role-play/appels/' || p_id, jsonb_build_object('appel_id', p_id));
end $$;

-- Le type choisi par l'élève n'est pas le bon : le coach le corrige avant d'analyser.
create or replace function public.appel_changer_type(p_id uuid, p_type text)
returns void
language plpgsql security definer set search_path = public
as $$
begin
  if not appels_acces(auth.uid()) then
    raise exception 'Accès réservé aux coachs';
  end if;
  update appels_analyses set type_appel = p_type, maj_le = now()
   where id = p_id and statut in ('depose', 'transcrit', 'a_valider', 'erreur');
  if not found then
    raise exception 'Le type de cet appel ne peut plus être changé.';
  end if;
end $$;

-- La fiche du lead d'un vrai appel, telle que le coach la voit à côté de l'appel.
create or replace function public.appel_fiche_lead(p_id uuid)
returns jsonb
language sql stable security definer set search_path = public
as $$
  select case when appels_acces(auth.uid()) then (
    select jsonb_build_object('id', l.id, 'nom', coalesce(nullif(btrim(l.raw_full_name), ''), 'Lead sans nom'),
                              'statut', l.status::text, 'source', l.source, 'cree_le', l.created_at, 'notes', l.notes)
      from appels_analyses a join leads l on l.id = a.lead_id
     where a.id = p_id) end
$$;

-- ---------------------------------------------------------------- délais 24 h / 48 h
-- Une relance aux coachs quand le délai de retour est dépassé, puis une alerte à l'administrateur.
create or replace function public.appels_relances()
returns integer
language plpgsql security definer set search_path = public
as $$
declare
  r appels_reglages;
  a appels_analyses;
  v_eleve text;
  n integer := 0;
begin
  select * into r from appels_reglages;
  for a in
    select * from appels_analyses
     where origine = 'eleve' and envoye_le is null and soumis_le is not null
       and statut in ('depose', 'en_cours', 'transcrit', 'a_valider', 'erreur')
       and ((relance_le is null and soumis_le < now() - make_interval(hours => r.delai_relance_h))
         or (alerte_le is null and soumis_le < now() - make_interval(hours => r.delai_alerte_h)))
     for update
  loop
    select full_name into v_eleve from profiles where id = a.eleve_id;
    if a.relance_le is null then
      update appels_analyses set relance_le = now() where id = a.id;
      perform _appel_prevenir_coachs(a, 'appel_relance', 'Un appel attend depuis plus de ' || r.delai_relance_h || ' h',
        coalesce(v_eleve, 'Un élève') || ' attend son retour · ' || _appel_type_nom(a.type_appel));
      n := n + 1;
    end if;
    if a.alerte_le is null and a.soumis_le < now() - make_interval(hours => r.delai_alerte_h) then
      update appels_analyses set alerte_le = now() where id = a.id;
      perform _appel_prevenir_coachs(a, 'appel_alerte', 'Un appel sans retour depuis plus de ' || r.delai_alerte_h || ' h',
        coalesce(v_eleve, 'Un élève') || ' attend toujours le retour de son coach · ' || _appel_type_nom(a.type_appel), true);
      n := n + 1;
    end if;
  end loop;
  return n;
end $$;

-- ---------------------------------------------------------------- réglages (administrateur)
create or replace function public.appels_reglages_enregistrer(p jsonb)
returns void
language plpgsql security definer set search_path = public
as $$
begin
  if not exists (select 1 from profiles where id = auth.uid() and role = 'ceo') then
    raise exception 'Réservé à l''administrateur';
  end if;
  update appels_reglages set
    quota_semaine = case when p ? 'quota_semaine' then nullif(p ->> 'quota_semaine', '')::integer else quota_semaine end,
    duree_min_setting_s = coalesce((p ->> 'duree_min_setting_s')::integer, duree_min_setting_s),
    duree_min_closing_s = coalesce((p ->> 'duree_min_closing_s')::integer, duree_min_closing_s),
    objectif_roleplays = coalesce((p ->> 'objectif_roleplays')::integer, objectif_roleplays),
    delai_relance_h = coalesce((p ->> 'delai_relance_h')::integer, delai_relance_h),
    delai_alerte_h = coalesce((p ->> 'delai_alerte_h')::integer, delai_alerte_h),
    conservation_jours = coalesce((p ->> 'conservation_jours')::integer, conservation_jours),
    types_ouverts = case when p ? 'types_ouverts' then array(select jsonb_array_elements_text(p -> 'types_ouverts')) else types_ouverts end,
    maj_le = now(), maj_par = auth.uid();
end $$;

-- ---------------------------------------------------------------- droits
revoke all on function public.appels_eleve_acces(uuid) from public, anon;
revoke all on function public.appel_fichier_eleve(text, text) from public, anon;
revoke all on function public._appel_type_nom(text) from public, anon;
revoke all on function public._appel_prevenir_coachs(public.appels_analyses, text, text, text, boolean) from public, anon, authenticated;
revoke all on function public._appel_envois_semaine(uuid) from public, anon, authenticated;
revoke all on function public._appel_vue_eleve(public.appels_analyses, boolean) from public, anon, authenticated;
revoke all on function public.appel_eleve_creer(text, text, text, text, uuid, boolean, text, boolean) from public, anon;
revoke all on function public.appel_eleve_soumettre(uuid, text, text, text, boolean) from public, anon;
revoke all on function public.appel_transcrire(uuid) from public, anon;
revoke all on function public.mes_appels() from public, anon;
revoke all on function public.mon_appel(uuid) from public, anon;
revoke all on function public.appel_eleve_lu(uuid) from public, anon;
revoke all on function public.appel_eleve_supprimer(uuid) from public, anon;
revoke all on function public.appel_eleve_leads(text) from public, anon;
revoke all on function public.appel_envoyer(uuid, text, text, jsonb, numeric, integer, boolean) from public, anon;
revoke all on function public.appel_refuser(uuid, text) from public, anon;
revoke all on function public.appel_changer_type(uuid, text) from public, anon;
revoke all on function public.appel_fiche_lead(uuid) from public, anon;
revoke all on function public.appels_relances() from public, anon, authenticated;
revoke all on function public.appels_reglages_enregistrer(jsonb) from public, anon;
grant execute on function public.appels_eleve_acces(uuid) to authenticated;
grant execute on function public.appel_fichier_eleve(text, text) to authenticated;
grant execute on function public._appel_type_nom(text) to authenticated;
grant execute on function public.appel_eleve_creer(text, text, text, text, uuid, boolean, text, boolean) to authenticated;
grant execute on function public.appel_eleve_soumettre(uuid, text, text, text, boolean) to authenticated;
grant execute on function public.appel_transcrire(uuid) to authenticated;
grant execute on function public.mes_appels() to authenticated;
grant execute on function public.mon_appel(uuid) to authenticated;
grant execute on function public.appel_eleve_lu(uuid) to authenticated;
grant execute on function public.appel_eleve_supprimer(uuid) to authenticated;
grant execute on function public.appel_eleve_leads(text) to authenticated;
grant execute on function public.appel_envoyer(uuid, text, text, jsonb, numeric, integer, boolean) to authenticated;
grant execute on function public.appel_refuser(uuid, text) to authenticated;
grant execute on function public.appel_changer_type(uuid, text) to authenticated;
grant execute on function public.appel_fiche_lead(uuid) to authenticated;
grant execute on function public.appels_reglages_enregistrer(jsonb) to authenticated;
-- la machine n'a que la clé publique et son jeton à usage unique
grant execute on function public.appel_job_transcrit(uuid, text) to anon, authenticated;

-- ---------------------------------------------------------------- tâche planifiée
do $$
begin
  if exists (select 1 from pg_extension where extname = 'pg_cron') then
    perform cron.unschedule(jobid) from cron.job where jobname = 'appels_relances';
    perform cron.schedule('appels_relances', '*/15 * * * *', 'select public.appels_relances()');
  end if;
end $$;
