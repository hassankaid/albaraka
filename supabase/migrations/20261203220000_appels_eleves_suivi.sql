-- ─────────────────────────────────────────────────────────────────────────
-- Appels des élèves : suivi et progression (cahier de Sidali du 07/11/2026,
-- sections 4 et 5).
--
--  1. Suivi des axes d'un appel à l'autre : à l'analyse suivante, l'IA reçoit les
--     priorités du dernier retour de l'élève et dit si elles sont corrigées.
--  2. Bibliothèque des meilleurs appels : le coach propose, l'élève accepte ou refuse ;
--     sans son accord rien n'est partagé. Par défaut, seuls les roleplays peuvent y
--     entrer (un vrai appel contient la voix et la situation d'un prospect).
--  3. Fiche de l'élève pour le coach : statistiques et défauts qui reviennent.
--  4. Grilles d'analyse modifiables par l'administrateur, sans redéveloppement :
--     chaque modification crée une nouvelle version, activée ensuite d'un clic.
--
-- Tout est en ajout. appel_job_contexte renvoie une clé de plus (axes_precedents).
-- ─────────────────────────────────────────────────────────────────────────

-- ---------------------------------------------------------------- colonnes
alter table public.appels_analyses
  add column if not exists biblio_statut text,
  add column if not exists biblio_propose_par uuid references public.profiles(id),
  add column if not exists biblio_propose_le timestamptz,
  add column if not exists biblio_repondu_le timestamptz;

alter table public.appels_analyses drop constraint if exists appels_analyses_biblio_check;
alter table public.appels_analyses add constraint appels_analyses_biblio_check
  check (biblio_statut in ('propose', 'accepte', 'refuse'));

create index if not exists appels_analyses_biblio_idx on public.appels_analyses (biblio_statut) where biblio_statut is not null;

alter table public.appels_reglages
  add column if not exists biblio_vrais_appels boolean not null default false;

-- ---------------------------------------------------------------- 1. axes d'un appel à l'autre
-- Le dernier retour validé de l'élève pour le même rôle (setting ou closing), et ses priorités.
create or replace function public._appel_axes_precedents(a public.appels_analyses)
returns jsonb
language sql stable security definer set search_path = public
as $$
  select jsonb_build_object('appel_id', x.id, 'du', coalesce(x.envoye_le, x.valide_le), 'priorites', x.priorites)
    from (
      select p.id, p.envoye_le, p.valide_le,
             coalesce(p.analyse_coach, p.analyse_ia) -> 'retour' -> 'priorites' as priorites
        from appels_analyses p
       where p.eleve_id = a.eleve_id and p.id <> a.id and p.statut = 'valide'
         and (p.type_appel like 'closing%') = (a.type_appel like 'closing%')
         and (p.essai_de is not distinct from a.essai_de)
         and coalesce(p.envoye_le, p.valide_le) < coalesce(a.soumis_le, a.cree_le)
       order by coalesce(p.envoye_le, p.valide_le) desc
       limit 1) x
   where jsonb_typeof(x.priorites) = 'array' and jsonb_array_length(x.priorites) > 0
$$;

create or replace function public.appel_job_contexte(p_id uuid, p_jeton text)
returns jsonb
language plpgsql security definer set search_path = public
as $$
declare
  a appels_analyses;
  r appels_referentiels;
  v_eleve text;
  v_exemples jsonb;
begin
  a := _appel_job(p_id, p_jeton);
  select * into r from appels_referentiels where type_appel = a.type_appel and actif
   order by cree_le desc limit 1;
  if not found then
    raise exception 'Aucun référentiel actif pour ce type d''appel';
  end if;
  select split_part(coalesce(full_name, ''), ' ', 1) into v_eleve from profiles where id = a.eleve_id;
  select coalesce(jsonb_agg(jsonb_build_object(
           'id', x.id, 'note_ia', x.note_ia, 'note_finale', x.note_finale, 'nb_corrections', x.nb_corrections,
           'duree_s', x.duree_s, 'analyse_ia', x.analyse_ia, 'analyse_coach', x.analyse_coach) order by x.valide_le desc), '[]'::jsonb)
    into v_exemples
    from (select * from appels_analyses
           where type_appel = a.type_appel and statut = 'valide' and exemple_reference
             and analyse_coach is not null and id <> p_id
           order by valide_le desc limit 4) x;
  return jsonb_build_object(
    'type_appel', a.type_appel, 'prospect_informe', a.prospect_informe, 'voix_inversees', a.voix_inversees,
    'eleve', initcap(lower(v_eleve)), 'transcription', a.transcription, 'mesures', a.mesures, 'duree_s', a.duree_s,
    'exemples', v_exemples,
    'nature', a.nature,
    'axes_precedents', _appel_axes_precedents(a),
    'referentiel', jsonb_build_object('version', r.version, 'contenu', r.contenu, 'grille', r.grille, 'format', r.format,
      'penalite_enregistrement', r.penalite_enregistrement, 'duree_min_s', r.duree_min_s, 'duree_max_s', r.duree_max_s));
end $$;

-- ---------------------------------------------------------------- 2. bibliothèque
-- Le coach propose un appel déjà renvoyé à l'élève. Rien n'est partagé à ce stade.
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
  update appels_analyses
     set biblio_statut = 'propose', biblio_propose_par = auth.uid(), biblio_propose_le = now(), biblio_repondu_le = null, maj_le = now()
   where id = p_id;
  select initcap(lower(split_part(coalesce(full_name, ''), ' ', 1))) into v_coach from profiles where id = auth.uid();
  insert into notifications (user_id, type, title, body, link, metadata)
  values (a.eleve_id, 'appel_biblio', coalesce(nullif(v_coach, ''), 'Ton coach') || ' propose ton appel comme exemple',
          'Il aimerait le partager aux autres élèves dans la bibliothèque des meilleurs appels. À toi de décider.',
          '/training/role-play/appels/' || p_id, jsonb_build_object('appel_id', p_id));
end $$;

-- L'élève accepte ou refuse (et peut retirer son accord plus tard).
create or replace function public.appel_biblio_repondre(p_id uuid, p_accord boolean)
returns void
language plpgsql security definer set search_path = public
as $$
declare
  a appels_analyses;
  r appels_reglages;
  v_eleve text;
begin
  select * into a from appels_analyses where id = p_id and eleve_id = auth.uid() for update;
  if not found or a.biblio_statut is null then
    raise exception 'Aucune demande de partage pour cet appel.';
  end if;
  select * into r from appels_reglages;
  update appels_analyses
     set biblio_statut = case when p_accord then 'accepte' else 'refuse' end,
         biblio_repondu_le = now(), maj_le = now(),
         -- un appel de la bibliothèque sert aussi d'exemple de référence à l'IA, et son audio est gardé
         exemple_reference = case when p_accord then true else exemple_reference end,
         audio_expire_le = case when p_accord then 'infinity'::timestamptz
                                else greatest(coalesce(soumis_le, cree_le) + make_interval(days => r.conservation_jours), now() + interval '1 day') end
   where id = p_id;
  if a.biblio_propose_par is not null and a.essai_de is null then
    select initcap(lower(split_part(coalesce(full_name, ''), ' ', 1))) into v_eleve from profiles where id = a.eleve_id;
    insert into notifications (user_id, type, title, body, link, metadata)
    values (a.biblio_propose_par, 'appel_biblio_reponse',
            coalesce(nullif(v_eleve, ''), 'L''élève') || case when p_accord then ' a accepté le partage de son appel' else ' a refusé le partage de son appel' end,
            case when p_accord then 'Son appel est maintenant dans la bibliothèque.' else 'Son appel ne sera pas partagé.' end,
            '/coaching/analyse-appels/' || p_id, jsonb_build_object('appel_id', p_id));
  end if;
end $$;

-- Le coach retire un appel de la bibliothèque (ou annule sa proposition).
create or replace function public.appel_biblio_retirer(p_id uuid)
returns void
language plpgsql security definer set search_path = public
as $$
begin
  if not appels_acces(auth.uid()) then
    raise exception 'Accès réservé aux coachs';
  end if;
  update appels_analyses a
     set biblio_statut = null, biblio_repondu_le = null, maj_le = now(),
         audio_expire_le = case when a.audio_expire_le = 'infinity'::timestamptz
           then greatest(coalesce(a.soumis_le, a.cree_le) + make_interval(days => (select conservation_jours from appels_reglages)), now() + interval '1 day')
           else a.audio_expire_le end
   where a.id = p_id;
end $$;

-- Ce que tout élève du parcours voit de la bibliothèque : jamais l'analyse de l'IA ni la note.
create or replace function public.bibliotheque_appels()
returns jsonb
language sql stable security definer set search_path = public
as $$
  select case when appels_eleve_acces(auth.uid()) then coalesce((
    select jsonb_agg(jsonb_build_object(
             'id', a.id, 'type_appel', a.type_appel, 'nature', a.nature, 'duree_s', a.duree_s,
             'date', coalesce(a.soumis_le, a.cree_le),
             'eleve', (select initcap(lower(split_part(coalesce(p.full_name, ''), ' ', 1))) from profiles p where p.id = a.eleve_id),
             'coach', (select initcap(lower(split_part(coalesce(p.full_name, ''), ' ', 1))) from profiles p where p.id = coalesce(a.envoye_par, a.coach_id)))
           order by a.biblio_repondu_le desc)
      from appels_analyses a
     where a.biblio_statut = 'accepte' and a.essai_de is null or (a.biblio_statut = 'accepte' and a.essai_de = auth.uid())), '[]'::jsonb)
  else '[]'::jsonb end
$$;

create or replace function public.bibliotheque_appel(p_id uuid)
returns jsonb
language plpgsql stable security definer set search_path = public
as $$
declare
  a appels_analyses;
begin
  if not appels_eleve_acces(auth.uid()) then
    raise exception 'La bibliothèque est réservée aux élèves du Parcours Setter/Closer.';
  end if;
  select * into a from appels_analyses
   where id = p_id and biblio_statut = 'accepte' and (essai_de is null or essai_de = auth.uid());
  if not found then
    raise exception 'Cet appel n''est pas dans la bibliothèque.';
  end if;
  return jsonb_build_object(
    'id', a.id, 'type_appel', a.type_appel, 'nature', a.nature, 'duree_s', a.duree_s,
    'date', coalesce(a.soumis_le, a.cree_le),
    'eleve', (select initcap(lower(split_part(coalesce(p.full_name, ''), ' ', 1))) from profiles p where p.id = a.eleve_id),
    'coach', (select initcap(lower(split_part(coalesce(p.full_name, ''), ' ', 1))) from profiles p where p.id = coalesce(a.envoye_par, a.coach_id)),
    'audio_path', coalesce(a.audio_path, a.fichier_path), 'audio_supprime_le', a.audio_supprime_le,
    'voix_inversees', a.voix_inversees,
    'transcription', case when a.transcription is null then null else jsonb_build_object('tours', a.transcription -> 'tours') end,
    'message', a.message);
end $$;

-- Les fichiers d'un appel de la bibliothèque sont lisibles par les élèves du parcours.
create or replace function public.appel_fichier_eleve(p_nom text, p_action text)
returns boolean
language sql stable security definer set search_path = public
as $$
  select exists (
    select 1 from appels_analyses a
     where a.id::text = split_part(p_nom, '/', 1)
       and case p_action
             when 'ecrire' then a.eleve_id = auth.uid() and a.origine = 'eleve' and a.statut in ('brouillon', 'depose', 'en_cours')
             when 'supprimer' then a.eleve_id = auth.uid() and a.origine = 'eleve' and a.statut in ('brouillon', 'refuse')
             else (a.eleve_id = auth.uid() and (a.origine = 'eleve' or a.envoye_le is not null))
               or (a.biblio_statut = 'accepte' and (a.essai_de is null or a.essai_de = auth.uid()) and appels_eleve_acces(auth.uid()))
           end)
$$;

-- La fiche de l'élève indique aussi où en est la demande de partage.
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
    'biblio', a.biblio_statut,
    'lead', (select coalesce(nullif(btrim(l.raw_full_name), ''), 'Lead') from leads l where l.id = a.lead_id),
    'coach', (select initcap(lower(split_part(coalesce(p.full_name, ''), ' ', 1))) from profiles p where p.id = coalesce(a.envoye_par, a.coach_id)));
  if p_detail then
    v := v || jsonb_build_object(
      'fichier_path', a.fichier_path, 'fichier_nom', a.fichier_nom,
      'audio_path', a.audio_path, 'audio_supprime_le', a.audio_supprime_le, 'audio_expire_le', a.audio_expire_le,
      'auto_bien', a.auto_bien, 'auto_bloque', a.auto_bloque,
      'voix_inversees', a.voix_inversees,
      'transcription', case when a.transcription is null then null else jsonb_build_object('tours', a.transcription -> 'tours') end,
      'message', case when a.envoye_le is not null then a.message end,
      'fichier_present', exists (select 1 from storage.objects o where o.bucket_id = 'appels' and o.name = a.fichier_path),
      'morceaux', (select count(*) from storage.objects o where o.bucket_id = 'appels' and o.name like a.id || '/morceaux/%'));
  end if;
  return v;
end $$;

-- ---------------------------------------------------------------- 3. fiche de l'élève (coach)
create or replace function public.appels_fiche_eleve(p_eleve uuid)
returns jsonb
language plpgsql stable security definer set search_path = public
as $$
declare
  r appels_reglages;
  v jsonb;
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
       and (a.essai_de is null or a.essai_de = auth.uid())),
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

-- ---------------------------------------------------------------- 4. grilles modifiables (administrateur)
create or replace function public._appels_admin()
returns void
language plpgsql stable security definer set search_path = public
as $$
begin
  if not exists (select 1 from profiles where id = auth.uid() and role = 'ceo') then
    raise exception 'Réservé à l''administrateur';
  end if;
end $$;

-- Une grille : des étapes (code, nom, poids) dont les poids font 100.
create or replace function public._appels_grille_valide(p_grille jsonb)
returns void
language plpgsql immutable
as $$
declare
  v_total numeric;
begin
  if jsonb_typeof(p_grille) <> 'array' or jsonb_array_length(p_grille) = 0 then
    raise exception 'La grille doit contenir au moins une étape.';
  end if;
  if exists (select 1 from jsonb_array_elements(p_grille) e
              where coalesce(btrim(e ->> 'code'), '') = '' or coalesce(btrim(e ->> 'nom'), '') = ''
                 or coalesce((e ->> 'poids')::numeric, 0) <= 0) then
    raise exception 'Chaque étape doit avoir un code, un nom et un poids supérieur à zéro.';
  end if;
  if (select count(distinct e ->> 'code') from jsonb_array_elements(p_grille) e) <> jsonb_array_length(p_grille) then
    raise exception 'Deux étapes portent le même code.';
  end if;
  select sum((e ->> 'poids')::numeric) into v_total from jsonb_array_elements(p_grille) e;
  if v_total <> 100 then
    raise exception 'Les poids des étapes doivent faire 100 (ils font %).', v_total;
  end if;
end $$;

-- Toutes les versions, sans le texte (lourd) : pour la liste de l'administrateur.
create or replace function public.appels_referentiels_liste()
returns jsonb
language plpgsql stable security definer set search_path = public
as $$
begin
  perform _appels_admin();
  return coalesce((
    select jsonb_agg(jsonb_build_object(
             'id', r.id, 'type_appel', r.type_appel, 'version', r.version, 'actif', r.actif, 'format', r.format,
             'cree_le', r.cree_le, 'caracteres', length(r.contenu), 'etapes', jsonb_array_length(r.grille),
             'appels', (select count(*) from appels_analyses a where a.type_appel = r.type_appel and a.referentiel_version = r.version))
           order by r.type_appel, r.cree_le desc)
      from appels_referentiels r), '[]'::jsonb);
end $$;

create or replace function public.appels_referentiel_lire(p_id uuid)
returns jsonb
language plpgsql stable security definer set search_path = public
as $$
begin
  perform _appels_admin();
  return (select to_jsonb(r) from appels_referentiels r where r.id = p_id);
end $$;

-- Enregistre une NOUVELLE version (inactive) : à partir d'une version existante, ou pour un type
-- qui n'a pas encore de grille. La version en service n'est jamais modifiée en place.
create or replace function public.appels_referentiel_enregistrer(
  p_type text, p_contenu text, p_grille jsonb,
  p_penalite numeric default 0, p_duree_min_s integer default null, p_duree_max_s integer default null,
  p_format text default 'coach', p_brouillon uuid default null)
returns uuid
language plpgsql security definer set search_path = public
as $$
declare
  v_id uuid;
  v_majeur integer;
  v_mineur integer;
begin
  perform _appels_admin();
  if p_type not in ('setting_ads', 'setting_organique', 'closing_carte', 'closing_pass', 'closing_liberty') then
    raise exception 'Type d''appel inconnu';
  end if;
  if length(btrim(coalesce(p_contenu, ''))) < 200 then
    raise exception 'Le référentiel est trop court : décris le script, les exigences et le format du retour.';
  end if;
  perform _appels_grille_valide(p_grille);
  -- un brouillon jamais utilisé est modifié en place ; sinon on crée la version suivante
  if p_brouillon is not null then
    update appels_referentiels r
       set contenu = p_contenu, grille = p_grille, penalite_enregistrement = coalesce(p_penalite, 0),
           duree_min_s = p_duree_min_s, duree_max_s = p_duree_max_s, format = coalesce(p_format, 'coach')
     where r.id = p_brouillon and not r.actif and r.type_appel = p_type
       and not exists (select 1 from appels_analyses a where a.type_appel = r.type_appel and a.referentiel_version = r.version)
    returning r.id into v_id;
    if v_id is not null then
      return v_id;
    end if;
  end if;
  select coalesce(max(split_part(version, '.', 1)::integer), 0) into v_majeur
    from appels_referentiels where type_appel = p_type and version ~ '^\d+\.\d+$';
  select coalesce(max(split_part(version, '.', 2)::integer), 0) + 1 into v_mineur
    from appels_referentiels where type_appel = p_type and version ~ '^\d+\.\d+$' and split_part(version, '.', 1)::integer = v_majeur;
  insert into appels_referentiels (type_appel, version, contenu, grille, penalite_enregistrement, duree_min_s, duree_max_s, actif, format)
  values (p_type, v_majeur || '.' || v_mineur, p_contenu, p_grille, coalesce(p_penalite, 0), p_duree_min_s, p_duree_max_s, false, coalesce(p_format, 'coach'))
  returning id into v_id;
  return v_id;
end $$;

-- Met une version en service (les autres versions du même type sont désactivées) ou la retire.
create or replace function public.appels_referentiel_activer(p_id uuid, p_actif boolean default true)
returns void
language plpgsql security definer set search_path = public
as $$
declare
  r appels_referentiels;
begin
  perform _appels_admin();
  select * into r from appels_referentiels where id = p_id for update;
  if not found then
    raise exception 'Version introuvable';
  end if;
  if p_actif then
    perform _appels_grille_valide(r.grille);
    update appels_referentiels set actif = false where type_appel = r.type_appel and id <> p_id and actif;
  end if;
  update appels_referentiels set actif = p_actif where id = p_id;
end $$;

create or replace function public.appels_referentiel_supprimer(p_id uuid)
returns void
language plpgsql security definer set search_path = public
as $$
begin
  perform _appels_admin();
  delete from appels_referentiels r
   where r.id = p_id and not r.actif
     and not exists (select 1 from appels_analyses a where a.type_appel = r.type_appel and a.referentiel_version = r.version);
  if not found then
    raise exception 'Seule une version inactive et jamais utilisée peut être supprimée.';
  end if;
end $$;

-- Les réglages acceptent aussi l'ouverture de la bibliothèque aux vrais appels.
create or replace function public.appels_reglages_enregistrer(p jsonb)
returns void
language plpgsql security definer set search_path = public
as $$
begin
  perform _appels_admin();
  update appels_reglages set
    quota_semaine = case when p ? 'quota_semaine' then nullif(p ->> 'quota_semaine', '')::integer else quota_semaine end,
    duree_min_setting_s = coalesce((p ->> 'duree_min_setting_s')::integer, duree_min_setting_s),
    duree_min_closing_s = coalesce((p ->> 'duree_min_closing_s')::integer, duree_min_closing_s),
    objectif_roleplays = coalesce((p ->> 'objectif_roleplays')::integer, objectif_roleplays),
    delai_relance_h = coalesce((p ->> 'delai_relance_h')::integer, delai_relance_h),
    delai_alerte_h = coalesce((p ->> 'delai_alerte_h')::integer, delai_alerte_h),
    conservation_jours = coalesce((p ->> 'conservation_jours')::integer, conservation_jours),
    biblio_vrais_appels = coalesce((p ->> 'biblio_vrais_appels')::boolean, biblio_vrais_appels),
    types_ouverts = case when p ? 'types_ouverts' then array(select jsonb_array_elements_text(p -> 'types_ouverts')) else types_ouverts end,
    maj_le = now(), maj_par = auth.uid();
end $$;

-- ---------------------------------------------------------------- droits
revoke all on function public._appel_axes_precedents(public.appels_analyses) from public, anon, authenticated;
revoke all on function public._appel_vue_eleve(public.appels_analyses, boolean) from public, anon, authenticated;
revoke all on function public._appels_admin() from public, anon, authenticated;
revoke all on function public._appels_grille_valide(jsonb) from public, anon, authenticated;
revoke all on function public.appel_biblio_proposer(uuid) from public, anon;
revoke all on function public.appel_biblio_repondre(uuid, boolean) from public, anon;
revoke all on function public.appel_biblio_retirer(uuid) from public, anon;
revoke all on function public.bibliotheque_appels() from public, anon;
revoke all on function public.bibliotheque_appel(uuid) from public, anon;
revoke all on function public.appels_fiche_eleve(uuid) from public, anon;
revoke all on function public.appels_referentiels_liste() from public, anon;
revoke all on function public.appels_referentiel_lire(uuid) from public, anon;
revoke all on function public.appels_referentiel_enregistrer(text, text, jsonb, numeric, integer, integer, text, uuid) from public, anon;
revoke all on function public.appels_referentiel_activer(uuid, boolean) from public, anon;
revoke all on function public.appels_referentiel_supprimer(uuid) from public, anon;
grant execute on function public.appel_biblio_proposer(uuid) to authenticated;
grant execute on function public.appel_biblio_repondre(uuid, boolean) to authenticated;
grant execute on function public.appel_biblio_retirer(uuid) to authenticated;
grant execute on function public.bibliotheque_appels() to authenticated;
grant execute on function public.bibliotheque_appel(uuid) to authenticated;
grant execute on function public.appels_fiche_eleve(uuid) to authenticated;
grant execute on function public.appels_referentiels_liste() to authenticated;
grant execute on function public.appels_referentiel_lire(uuid) to authenticated;
grant execute on function public.appels_referentiel_enregistrer(text, text, jsonb, numeric, integer, integer, text, uuid) to authenticated;
grant execute on function public.appels_referentiel_activer(uuid, boolean) to authenticated;
grant execute on function public.appels_referentiel_supprimer(uuid) to authenticated;
