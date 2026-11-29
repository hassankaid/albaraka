-- ─────────────────────────────────────────────────────────────────────────
-- Formulaire post-conférence v2 : mise en ligne (29/11/2026).
-- Sidali (vocal du 29/11, 15:47) : « Les réponses des prospects avant de
-- prendre rendez-vous, on les voit où ? […] quel est son budget ». Hassan :
-- mettre la v2 en ligne avec nos recommandations (décisions du 28/11 : textes
-- proposés pour les fins Q3/Q4 et la rediffusion, abandon après 15 min,
-- rappel par les closers de l'agenda, à tour de rôle).
--
-- À appliquer APRÈS 20261128200000_formulaire_postconf_v2.sql.
--  1. rdv_postconf_fiche : aussi les formulaires v1 (5 questions oui/non, dans
--     rdv_funnel_answers), pour les calls réservés avant la v2.
--  2. _dl_formulaire (fil Discord des RDV) : lit la v2 (budget, motivations,
--     « Bismillah » / « J'hésite », fin de parcours).
--  3. Cron « À rappeler aujourd'hui » toutes les 5 minutes.
-- ─────────────────────────────────────────────────────────────────────────

-- 1. Réponses pour la fenêtre du call et la fiche du lead : v1 et v2
create or replace function public.rdv_postconf_fiche(p_email text, p_telephone text)
returns jsonb
language sql
stable
security definer
set search_path to 'public'
as $$
  select case when (select get_user_role()) in ('ceo', 'collaborateur') then (
    select jsonb_build_object(
             'version', f.formulaire_version,
             'statut', f.status,
             'parcours', f.parcours,
             'created_at', f.created_at,
             'derniere_activite_at', coalesce(f.derniere_activite_at, f.booked_at, f.qualified_at, f.updated_at),
             'etape', f.etape,
             'disqualifie_a', f.disqualified_at_question,
             'rappel_question', f.rappel_question,
             'reponses', case when f.formulaire_version = 2 then f.reponses else coalesce((
                 select jsonb_object_agg('q' || a.question_index, a.answer)
                   from (select distinct on (question_index) question_index, answer
                           from public.rdv_funnel_answers
                          where lead_id = f.id
                          order by question_index, answered_at desc) a), '{}'::jsonb) end)
      from public.rdv_funnel_leads f
     where (p_email is not null and btrim(p_email) <> '' and lower(f.email) = lower(btrim(p_email)))
        or (p_telephone is not null and btrim(p_telephone) <> '' and f.phone = btrim(p_telephone))
     order by f.created_at desc
     limit 1) end;
$$;

grant execute on function public.rdv_postconf_fiche(text, text) to authenticated;

-- 2. Fil Discord : résumé du formulaire (v1 ou v2) d'un e-mail
create or replace function public._dl_formulaire(p_email text, p_avant timestamptz)
returns text language sql stable set search_path to 'public' as $$
  with f as (
    select r.* from public.rdv_funnel_leads r
     where p_email is not null and lower(r.email) = lower(p_email)
       and r.created_at <= p_avant + interval '5 minutes'
       and r.created_at >= p_avant - interval '3 days'
     order by r.created_at desc limit 1
  ),
  v2 as (
    select f.*,
           (select string_agg(case m when 'complement_revenu' then 'complément de revenu' when 'quitter_salariat' then 'quitter le salariat'
                                     when 'hijra' then 'hijra' when 'valeurs' then 'valeurs' when 'famille' then 'famille'
                                     else coalesce('autre : ' || nullif(f.reponses->'q2'->>'autre', ''), 'autre') end, ', ')
              from jsonb_array_elements_text(coalesce(f.reponses->'q2'->'choix', '[]'::jsonb)) m) as motivations,
           case f.reponses->>'q3' when 'oui' then 'Bismillah' when 'hesite' then 'hésite encore' else null end as q3,
           'départ ' || public._dl_euros((f.reponses->'q6'->>'depart')::numeric) || ', '
             || public._dl_euros((f.reponses->'q6'->>'mensuel')::numeric) || '/mois' as budget
      from f where f.formulaire_version = 2
  )
  select case
    when not exists (select 1 from f) then 'Pas passé par le formulaire /rdv'
    -- v2 : 7 questions, budget en euros
    when exists (select 1 from v2) then (
      select case
        when etape in ('agenda', 'reserve', 'q7') or status in ('qualified', 'booked')
          then '✅ Qualifié · budget ' || coalesce(budget, '?') || coalesce(' · ' || q3, '') || coalesce(' · ' || motivations, '')
        when etape = 'fin_q3' then '⛔ Q3 « Non, ça ne m''intéresse pas »'
        when etape = 'fin_q4' then '⛔ Q4 « Non, pas vraiment » (faire les causes)'
        when etape = 'fin_budget' then '⛔ Budget sous le seuil (' || coalesce(budget, '?') || ')'
        when etape = 'q1_message' then '⚠️ Q1 « Non, pas en entier »'
        when etape = 'q5_message' then '⚠️ Q5 « Non » (investissement)'
        else 'Formulaire en cours (' || coalesce(etape, status) || ')' end
      from v2)
    -- v1 : 5 questions oui/non
    when (select status from f) in ('qualified', 'booked') then '✅ Qualifié (5 « oui »)'
    when (select disqualified_at_question from f) is not null
      then '⚠️ « Non » à ' || public._dl_question((select disqualified_at_question from f))
    when (select status from f) = 'coords_only' then 'Coordonnées laissées, questions non terminées'
    else 'Formulaire commencé (' || (select status from f) || ')' end
$$;

-- 3. « À rappeler aujourd'hui » : toutes les 5 minutes
select cron.schedule('rdv_postconf_a_rappeler', '*/5 * * * *', 'select public.rdv_postconf_a_rappeler()');
