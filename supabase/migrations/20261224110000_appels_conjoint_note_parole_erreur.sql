-- ─────────────────────────────────────────────────────────────────────────
-- Analyse d'appels : les 4 demandes de Sabrina du 24/12/2026.
--   1. conjoint : la question du soutien ne concerne que les personnes mariées ; on n'invite l'époux
--      ou l'épouse que s'ils décident à deux (référentiel Setting ADS v0.8 et scripts des élèves) ;
--   2. le temps de parole et 3. la note, visibles par l'élève : ils sont dans le message que le
--      coach relit et envoie. Aucun ancien retour ne change ;
--   4. l'erreur qui revient : la machine reçoit les 4 derniers retours de l'élève.
-- La v0.7 reste en base, désactivée (retour arrière : appels_referentiel_activer).
-- ─────────────────────────────────────────────────────────────────────────

-- les derniers retours validés de l'élève (même famille d'appels), du plus récent au plus ancien
create or replace function public._appel_retours_precedents(a appels_analyses)
 returns jsonb
 language sql
 stable security definer
 set search_path to 'public'
as $function$
  select coalesce(jsonb_agg(jsonb_build_object('appel_id', x.id, 'du', x.du,
           'points', (select coalesce(jsonb_agg(p ->> 'titre'), '[]'::jsonb)
                        from jsonb_array_elements(
                          case when jsonb_typeof(x.an -> 'retour' -> 'points') = 'array' then x.an -> 'retour' -> 'points'
                               when jsonb_typeof(x.an -> 'axes') = 'array' then x.an -> 'axes' else '[]'::jsonb end) p
                       where coalesce(p ->> 'titre', '') <> '' and coalesce(p ->> 'retire', 'false') <> 'true'),
           'priorites', case when jsonb_typeof(x.an -> 'retour' -> 'priorites') = 'array' then x.an -> 'retour' -> 'priorites' else '[]'::jsonb end)
           order by x.du desc), '[]'::jsonb)
    from (
      select p.id, coalesce(p.envoye_le, p.valide_le) as du, coalesce(p.analyse_coach, p.analyse_ia) as an
        from appels_analyses p
       where p.eleve_id = a.eleve_id and p.id <> a.id and p.statut = 'valide'
         and (p.type_appel like 'closing%') = (a.type_appel like 'closing%')
         and (p.essai_de is not distinct from a.essai_de)
         and coalesce(p.analyse_coach, p.analyse_ia) is not null
         and coalesce(p.envoye_le, p.valide_le) < coalesce(a.soumis_le, a.cree_le)
       order by coalesce(p.envoye_le, p.valide_le) desc
       limit 4) x
$function$;
revoke all on function public._appel_retours_precedents(appels_analyses) from public, anon, authenticated;

-- bibliothèque des meilleurs appels : la note, le temps de parole et l'erreur qui revient restent
-- entre l'élève et son coach
create or replace function public._appel_message_sans_chiffres(p_message text)
 returns text
 language sql
 immutable
 set search_path to 'public'
as $function$
  select btrim(regexp_replace(regexp_replace(regexp_replace(p_message,
           '^(📊 Ta note|🗣️ Ton temps de parole) :.*\n?', '', 'gn'),
           '^🔁 L''erreur qui revient :.*(\n.+)*\n?', '', 'gn'),
           '\n{3,}', E'\n\n', 'g'))
$function$;
revoke all on function public._appel_message_sans_chiffres(text) from public, anon, authenticated;

CREATE OR REPLACE FUNCTION public.appel_job_contexte(p_id uuid, p_jeton text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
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
    'retours_precedents', _appel_retours_precedents(a),
    'referentiel', jsonb_build_object('version', r.version, 'contenu', r.contenu, 'grille', r.grille, 'format', r.format,
      'penalite_enregistrement', r.penalite_enregistrement, 'duree_min_s', r.duree_min_s, 'duree_max_s', r.duree_max_s));
end $function$;

CREATE OR REPLACE FUNCTION public._appel_vue_eleve(a appels_analyses, p_detail boolean)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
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
    'note', case when a.envoye_le is not null then substring(a.message from '📊 Ta note : *([0-9]{1,3}) */ *100')::integer end,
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
end $function$;

CREATE OR REPLACE FUNCTION public.bibliotheque_appel(p_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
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
    'message', _appel_message_sans_chiffres(a.message));
end $function$;

-- ── référentiel v0.8
insert into public.appels_referentiels (type_appel, version, contenu, grille, penalite_enregistrement, duree_min_s, duree_max_s, actif, format)
select type_appel, '0.8', contenu, grille, penalite_enregistrement, duree_min_s, duree_max_s, false, format
  from public.appels_referentiels where type_appel = 'setting_ads' and version = '0.7'
on conflict (type_appel, version) do nothing;

do $maj$
declare
  p text[];
  c text;
begin
  select contenu into c from public.appels_referentiels where type_appel = 'setting_ads' and version = '0.8';
  if c is null then return; end if;
  foreach p slice 1 in array array[
    ['version 0.7 (23/12/2026)',
     'version 0.8 (24/12/2026)'],
    ['Temps disponible, aisance, réseaux sociaux, conjoint informé |',
     'Temps disponible, aisance, réseaux sociaux et, SEULEMENT si la personne est mariée, le soutien de son époux ou de son épouse (sinon ce critère ne compte pas et ne baisse pas la note) |'],
    ['- Conjoint : « Est-ce qu''aujourd''hui ton époux / ton épouse te soutient dans ce projet ? » plutôt que « est-il au courant ? ».',
     '- Conjoint (règle de Sabrina du 24/12/2026) : la question du soutien ne concerne QUE les personnes mariées. Elle sert à savoir si le prospect décide avec son époux ou son épouse, ou s''il décide seul.
  - Marié(e) : « Est-ce qu''aujourd''hui ton époux / ton épouse te soutient dans ce projet ? » plutôt que « est-il au courant ? ». S''ils décident à deux, ou si le prospect veut lui en parler avant de décider, on les invite tous les deux : « Connectez-vous à la conférence tous les deux, comme ça vous décidez ensemble. »
  - Marié(e) mais seul(e) à décider (« c''est moi qui décide », « je ne consulte personne ») : on n''invite PAS le conjoint et on passe à la suite, même si le conjoint n''est pas au courant ou ne soutient pas le projet. Ne reproche jamais de ne pas l''avoir invité, et ne le conseille pas.
  - Pas marié(e), ou rien dans l''appel ne dit que la personne est mariée : ne reproche jamais l''absence de cette question, ne dis pas qu''il fallait demander si sa famille, ses parents ou son entourage la soutiennent, et ne conseille jamais d''inviter la famille à la conférence.
  - Le setter demande le soutien de la famille à une personne qui n''est pas mariée, ou propose d''inviter sa famille : point « moins grave », la question ne sert qu''avec les personnes mariées.
  - Le prospect parle de son époux ou de son épouse et le setter ne pose pas la question : point « moins grave ».
- Temps de parole (24/12/2026) : l''élève voit automatiquement son pourcentage et l''objectif (60 % maximum), ne les recopie pas. Au-delà de 75 %, fais-en un point à travailler. Entre 60 et 75 %, un point « moins grave » seulement si tu peux montrer un passage précis où il parle trop longtemps. Dis chaque fois quelle explication raccourcir et quelle question poser pour rendre la parole au prospect. À 60 % ou moins, n''en parle pas.'],
    ['contrainte d''horaire pour la conférence, conjoint pas au courant.',
     'contrainte d''horaire pour la conférence, conjoint à consulter avant de décider.'],
    ['Pas de note, pas de détail par étape, pas de règles R1-R7 dans le retour : la note par étape reste pour le coach.',
     'N''écris ni note, ni pourcentage, ni détail par étape, ni règles R1-R7 dans le retour : la note sur 100 et le temps de parole s''affichent automatiquement au-dessus, et la note par étape reste pour le coach.'],
    ['Les règles du 23/12/2026 (ordre des questions, pas de budget) PRIMENT sur tout le reste',
     'Les règles du 23/12/2026 (ordre des questions, pas de budget) et du 24/12/2026 (conjoint) PRIMENT sur tout le reste'],
    ['  ### Cas − : Si conjoint pas au courant
  - « Parles-en avant dimanche. Et si tu veux, connectez-vous à la conférence tous les deux comme ça vous décidez ensemble. »',
     '  ### Cas + : Si marié(e) et ils décident à deux
  - « Connectez-vous à la conférence tous les deux, comme ça vous décidez ensemble. »
  ### Cas + : Si marié(e) mais seul(e) à décider
  - → N’invite pas le conjoint : passe à la suite.'],
    ['- C) CONJOINT / FAMILLE
- « Et dis-moi, ta famille — ton/ta conjoint(e) — il/elle sait que tu t’intéresses à ça ? »',
     '- C) CONJOINT (seulement si la personne est mariée)
- « Est-ce qu’aujourd’hui ton époux / ton épouse te soutient dans ce projet ? »
- « Et cette décision, tu la prends seul(e) ou vous décidez à deux ? »'],
    ['- → Motivations principales + Conjoint au courant ?',
     '- → Motivations principales + Si marié(e) : décide seul(e) ou à deux ?']
  ] loop
    if position(p[1] in c) = 0 then raise exception 'Passage introuvable : %', left(p[1], 80); end if;
    c := replace(c, p[1], p[2]);
  end loop;
  update public.appels_referentiels set contenu = c where type_appel = 'setting_ads' and version = '0.8';
end $maj$;

-- ── scripts « Appel Découverte Ads » et « Appel Découverte Organique »
update public.script_phases set updated_at = now(),
   lines2 = replace(replace(lines2::text, 'C) CONJOINT / FAMILLE', 'C) CONJOINT (seulement si la personne est mariée)'), '« Ta famille — ton/ta conjoint(e) — il/elle sait que tu t''intéresses à ça ? »', '« Est-ce qu''aujourd''hui ton époux / ton épouse te soutient dans ce projet ? Et cette décision, tu la prends seul(e) ou vous décidez à deux ? »')::jsonb,
   cases2 = '[{"type": "pos", "label": "S''ils décident à deux", "lines": ["« Connectez-vous à la conférence tous les deux, comme ça vous décidez ensemble. »"]}, {"type": "pos", "label": "Si la personne décide seule", "lines": ["→ N''invite pas le conjoint : passe à la suite."]}]'::jsonb
 where id = '8b8dacb8-0209-4882-8731-f540cdb64905';

update public.script_phases set updated_at = now(),
   lines = replace(lines::text, '→ Motivations principales + Conjoint au courant ?', '→ Motivations principales + Si marié(e) : décide seul(e) ou à deux ?')::jsonb
 where id = 'db2db954-c644-42b2-9fca-b4f3dba4f7e3';

update public.script_phases set updated_at = now(),
   lines = replace(lines::text, '« Et ton conjoint / ta conjointe — il/elle est au courant de ta démarche ? »', 'Si la personne est mariée : « Est-ce qu''aujourd''hui ton époux / ton épouse te soutient dans ce projet ? Tu décides seul(e) ou vous décidez à deux ? »')::jsonb
 where id = '979db30a-b462-4a67-be2d-8bf06a937c34';

update public.script_phases set updated_at = now(),
   lines = replace(replace(lines::text, '« Et si tu veux, invite ton/ta conjoint(e). Vous découvrez ensemble. »', 'Seulement si marié(e) et qu''ils décident à deux : « Connectez-vous tous les deux, comme ça vous décidez ensemble. »'), '→ Conjoint au courant ? + Notes pour le closer', '→ Si marié(e) : décide seul(e) ou à deux ? + Notes pour le closer')::jsonb
 where id = '7f13d346-6cef-4d75-83a9-e4f174f0998c';

-- activation : la v0.8 remplace la v0.7
update public.appels_referentiels set actif = (version = '0.8')
 where type_appel = 'setting_ads'
   and exists (select 1 from public.appels_referentiels where type_appel = 'setting_ads' and version = '0.8');
