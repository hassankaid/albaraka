-- Limite d'appels envoyés par les élèves : par semaine du lundi au dimanche (heure de Paris),
-- au lieu de 7 jours glissants (accord de l'équipe du 22/12/2026).
-- La semaine en cours étant incluse dans les 7 derniers jours, personne n'est plus limité qu'avant.

-- Début de la semaine en cours : lundi 0 h, heure de Paris.
create or replace function public._appels_debut_semaine()
returns timestamptz
language sql stable set search_path = public
as $$
  select date_trunc('week', now() at time zone 'Europe/Paris') at time zone 'Europe/Paris'
$$;
revoke all on function public._appels_debut_semaine() from public, anon, authenticated;

-- Combien d'appels l'élève a envoyés depuis lundi (les appels refusés ne comptent pas).
create or replace function public._appel_envois_semaine(p_uid uuid)
returns integer
language sql stable security definer set search_path = public
as $$
  select count(*)::integer from appels_analyses
   where eleve_id = p_uid and origine = 'eleve' and statut not in ('brouillon', 'refuse')
     and soumis_le >= _appels_debut_semaine()
$$;

-- L'écran reçoit aussi la date de remise à zéro (lundi prochain, 0 h).
create or replace function public.mes_appels()
returns jsonb
language sql stable security definer set search_path = public
as $$
  select jsonb_build_object(
    'acces', appels_eleve_acces(auth.uid()),
    'envois_semaine', _appel_envois_semaine(auth.uid()),
    'remise_a_zero', (date_trunc('week', now() at time zone 'Europe/Paris') + interval '7 days') at time zone 'Europe/Paris',
    'reglages', (select to_jsonb(r) - 'maj_par' - 'maj_le' - 'id' from appels_reglages r),
    'appels', coalesce((
      select jsonb_agg(_appel_vue_eleve(a, false) order by coalesce(a.soumis_le, a.cree_le) desc)
        from appels_analyses a
       where a.eleve_id = auth.uid() and (a.origine = 'eleve' or a.envoye_le is not null)), '[]'::jsonb))
$$;

-- Mêmes fonctions qu'en production ; seul le message de la limite change.
CREATE OR REPLACE FUNCTION public.appel_eleve_creer(p_nature text, p_type text, p_ext text, p_fichier_nom text DEFAULT NULL::text, p_lead_id uuid DEFAULT NULL::uuid, p_hors_crm boolean DEFAULT false, p_capture text DEFAULT 'fichier'::text, p_essai boolean DEFAULT false)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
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
    raise exception 'Tu as déjà envoyé % appel(s) cette semaine : c''est le maximum. Tu pourras en envoyer un nouveau à partir de lundi.', r.quota_semaine;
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
end $function$;

CREATE OR REPLACE FUNCTION public.appel_eleve_soumettre(p_id uuid, p_bien text, p_bloque text, p_resultat text DEFAULT NULL::text, p_prospect_informe boolean DEFAULT false)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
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
    raise exception 'Tu as déjà envoyé % appel(s) cette semaine : c''est le maximum. Tu pourras en envoyer un nouveau à partir de lundi.', r.quota_semaine;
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
end $function$;
