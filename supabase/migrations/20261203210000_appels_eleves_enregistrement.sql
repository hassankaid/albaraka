-- ─────────────────────────────────────────────────────────────────────────
-- Appels des élèves : enregistrement sur la plateforme (cahier de Sidali du
-- 07/11/2026, section 6 « Enregistrement sur la plateforme »).
--
-- Pendant l'enregistrement, le navigateur envoie le son par morceaux de 10 s dans
-- <id de l'appel>/morceaux/. Si l'onglet se ferme ou que la connexion coupe, l'élève
-- retrouve son appel jusqu'à l'instant de la coupure. Il faut donc que sa fiche dise
-- si le fichier complet est arrivé, et combien de morceaux sont sauvegardés.
-- ─────────────────────────────────────────────────────────────────────────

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
      'message', case when a.envoye_le is not null then a.message end,
      -- le fichier complet est-il arrivé ? sinon, combien de morceaux de l'enregistrement sont sauvegardés
      'fichier_present', exists (select 1 from storage.objects o where o.bucket_id = 'appels' and o.name = a.fichier_path),
      'morceaux', (select count(*) from storage.objects o where o.bucket_id = 'appels' and o.name like a.id || '/morceaux/%'));
  end if;
  return v;
end $$;

revoke all on function public._appel_vue_eleve(public.appels_analyses, boolean) from public, anon, authenticated;
