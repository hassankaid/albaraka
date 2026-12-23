-- Studio : l'accès payant suit le paiement sans action de l'élève (23/12/2026).
-- stripe-webhook met studio_abonnements à jour à chaque paiement passé ou refusé.
-- 1. Au renouvellement, Stripe prélève environ une heure après la fin de période : 3 h de
--    marge évitent de couper un abonné en règle pendant ce délai. Un refus passe le statut
--    à past_due et coupe aussitôt ; une résiliation prévue s'arrête à la date exacte.
-- 2. studio_quota signale un paiement refusé à régler (a_regler).

create or replace function public.studio_est_abonne(p_user_id uuid)
 returns boolean
 language sql
 stable security definer
 set search_path to 'public'
as $function$
  select exists (
    select 1 from public.studio_abonnements a
     where a.user_id = p_user_id
       and a.mode = (public.studio_config_valeur('stripe_mode') #>> '{}')
       and a.statut in ('active', 'trialing')
       and a.fin_periode > now() - case when a.resiliation_prevue then interval '0' else interval '3 hours' end);
$function$;

create or replace function public.studio_quota(p_user_id uuid)
 returns jsonb
 language sql
 stable security definer
 set search_path to 'public'
as $function$
  with lim as (
    select case
             when public.is_ceo(p_user_id) then null
             when public.studio_est_abonne(p_user_id) then (public.studio_config_valeur('quota_abonne') #>> '{}')::int
             else (public.studio_config_valeur('quota_gratuit') #>> '{}')::int
           end as limite,
           public.is_ceo(p_user_id) or public.studio_est_abonne(p_user_id) as complet
  ), util as (
    select count(*)::int as n from public.studio_montages
     where user_id = p_user_id and compte_le is not null
       and (compte_le at time zone 'Europe/Paris')::date = (now() at time zone 'Europe/Paris')::date
  )
  select jsonb_build_object(
    'ouvert', public.studio_ouvert(p_user_id),
    'abonne', public.studio_est_abonne(p_user_id),
    'limite', lim.limite,
    'utilisees', util.n,
    'restantes', case when lim.limite is null then null else greatest(lim.limite - util.n, 0) end,
    'formule', case when lim.complet then 'complet' else 'gratuit' end,
    -- null : les durées habituelles (5 min face caméra, 3 min voix off)
    'duree_max_s', case when lim.complet then null else (public.studio_config_valeur('duree_max_gratuit') #>> '{}')::int end,
    'a_regler', exists (
      select 1 from public.studio_abonnements a
       where a.user_id = p_user_id
         and a.mode = (public.studio_config_valeur('stripe_mode') #>> '{}')
         and a.statut in ('past_due', 'unpaid')))
  from lim, util;
$function$;
