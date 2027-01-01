-- Studio : recharge manuelle au mois, sans prélèvement automatique (Sidali, 30/12/2026).
-- L'élève paie 10 € une fois et garde la version complète un mois. Recharger en avance
-- ajoute un mois à la suite. Les abonnements encore en cours continuent de donner l'accès.

-- 1. Les recharges payées ---------------------------------------------------------------
create table if not exists public.studio_recharges (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  mode text not null check (mode in ('test', 'live')),
  stripe_session_id text not null unique,
  stripe_payment_intent_id text,
  montant numeric(10, 2) not null check (montant > 0),
  debut timestamptz not null,
  fin timestamptz not null,
  rappel_le timestamptz,
  created_at timestamptz not null default now(),
  check (fin > debut)
);
create index if not exists studio_recharges_user_fin on public.studio_recharges (user_id, fin desc);
alter table public.studio_recharges enable row level security;
revoke all on public.studio_recharges from anon, authenticated;
grant select on public.studio_recharges to authenticated;
drop policy if exists studio_recharges_select on public.studio_recharges;
create policy studio_recharges_select on public.studio_recharges
  for select to authenticated
  using (user_id = (select auth.uid()) or public.is_ceo((select auth.uid())));
comment on table public.studio_recharges is
  'Studio : une ligne par recharge d''un mois payée par un élève (10 €, sans prélèvement automatique). Écrite par les fonctions serveur seulement.';

-- 2. L'accès : un abonnement en règle OU une recharge en cours ----------------------------
create or replace function public.studio_recharge_fin(p_user_id uuid)
 returns timestamptz
 language sql
 stable security definer
 set search_path to 'public'
as $function$
  select max(r.fin) from public.studio_recharges r
   where r.user_id = p_user_id
     and r.mode = (public.studio_config_valeur('stripe_mode') #>> '{}')
     and r.fin > now();
$function$;
revoke all on function public.studio_recharge_fin(uuid) from public, anon, authenticated;
grant execute on function public.studio_recharge_fin(uuid) to service_role;

create or replace function public.studio_est_abonne(p_user_id uuid)
 returns boolean
 language sql
 stable security definer
 set search_path to 'public'
as $function$
  select public.studio_recharge_fin(p_user_id) is not null or exists (
    select 1 from public.studio_abonnements a
     where a.user_id = p_user_id
       and a.mode = (public.studio_config_valeur('stripe_mode') #>> '{}')
       and a.statut in ('active', 'trialing')
       and a.fin_periode > now() - case when a.resiliation_prevue then interval '0' else interval '3 hours' end);
$function$;

-- studio_quota : « a_regler » disparaît dès qu'une recharge court ; « fin_acces » est la
-- date de fin quand l'accès ne se renouvelle pas tout seul (null sinon).
create or replace function public.studio_quota(p_user_id uuid)
 returns jsonb
 language sql
 stable security definer
 set search_path to 'public'
as $function$
  with etat as (
    select public.is_ceo(p_user_id) as ceo,
           public.studio_est_abonne(p_user_id) as abonne,
           public.studio_recharge_fin(p_user_id) as fin_recharge,
           (select a from public.studio_abonnements a
             where a.user_id = p_user_id
               and a.mode = (public.studio_config_valeur('stripe_mode') #>> '{}')) as abo
  ), lim as (
    select case
             when ceo then null
             when abonne then (public.studio_config_valeur('quota_abonne') #>> '{}')::int
             else (public.studio_config_valeur('quota_gratuit') #>> '{}')::int
           end as limite,
           ceo or abonne as complet
      from etat
  ), util as (
    select count(*)::int as n from public.studio_montages
     where user_id = p_user_id and compte_le is not null
       and (compte_le at time zone 'Europe/Paris')::date = (now() at time zone 'Europe/Paris')::date
  )
  select jsonb_build_object(
    'ouvert', public.studio_ouvert(p_user_id),
    'abonne', etat.abonne,
    'limite', lim.limite,
    'utilisees', util.n,
    'restantes', case when lim.limite is null then null else greatest(lim.limite - util.n, 0) end,
    'formule', case when lim.complet then 'complet' else 'gratuit' end,
    -- null : les durées habituelles (5 min face caméra, 3 min voix off)
    'duree_max_s', case when lim.complet then null else (public.studio_config_valeur('duree_max_gratuit') #>> '{}')::int end,
    'a_regler', etat.fin_recharge is null and coalesce((etat.abo).statut in ('past_due', 'unpaid'), false),
    'renouvellement_auto', coalesce((etat.abo).statut in ('active', 'trialing') and not (etat.abo).resiliation_prevue, false),
    'fin_acces', case
       when not etat.abonne then null
       when coalesce((etat.abo).statut in ('active', 'trialing') and not (etat.abo).resiliation_prevue, false) then null
       else greatest(etat.fin_recharge,
                     case when (etat.abo).statut in ('active', 'trialing') then (etat.abo).fin_periode end) end)
  from etat, lim, util;
$function$;

-- 3. Enregistrer une recharge : accès + vente + échéance payée ------------------------------
-- Appelée au retour de la page Stripe ET par stripe-webhook : le premier arrivé fait tout,
-- le second ne change rien (`cree` = false, donc pas de deuxième facture).
-- En mode test : l'accès de test seulement, jamais de vente ni de facture.
create or replace function public.enregistrer_recharge_studio(
  p_user_id uuid,
  p_mode text,
  p_session text,
  p_payment_intent text,
  p_montant numeric,
  p_email text default null,
  p_nom text default null,
  p_paye_le timestamptz default now()
) returns jsonb
language plpgsql
security definer
set search_path to 'public'
as $$
declare
  v_debut timestamptz;
  v_fin timestamptz;
  v_email text;
  v_nom text;
  v_contact uuid;
  v_sale uuid;
  v_payment uuid;
  v_jour date := (p_paye_le at time zone 'Europe/Paris')::date;
begin
  if p_user_id is null or p_session is null or coalesce(p_montant, 0) <= 0 or p_mode not in ('test', 'live') then
    raise exception 'enregistrer_recharge_studio : élève, session, mode et montant requis';
  end if;
  perform pg_advisory_xact_lock(hashtext('studio-recharge:' || p_user_id));

  select fin into v_fin from public.studio_recharges where stripe_session_id = p_session;
  if v_fin is not null then
    return jsonb_build_object('cree', false, 'fin', v_fin);
  end if;

  -- Un mois à la suite de l'accès déjà payé, sinon à partir du paiement.
  select greatest(
           p_paye_le,
           (select max(r.fin) from public.studio_recharges r where r.user_id = p_user_id and r.mode = p_mode),
           (select a.fin_periode from public.studio_abonnements a
             where a.user_id = p_user_id and a.mode = p_mode and a.statut in ('active', 'trialing')))
    into v_debut;
  v_fin := v_debut + interval '1 month';

  insert into public.studio_recharges (user_id, mode, stripe_session_id, stripe_payment_intent_id, montant, debut, fin)
  values (p_user_id, p_mode, p_session, p_payment_intent, p_montant, v_debut, v_fin);

  if p_mode = 'live' then
    -- L'adresse du compte d'abord : c'est elle qui relie la vente à la fiche de l'élève.
    select coalesce(nullif(trim(p.email), ''), p_email), coalesce(nullif(trim(p.full_name), ''), p_nom)
      into v_email, v_nom
      from (select 1) x left join public.profiles p on p.id = p_user_id;
    v_email := lower(nullif(trim(v_email), ''));
    select id into v_contact from public.contacts where lower(email) = v_email order by created_at limit 1;
    if v_contact is null then
      if v_email is null then
        raise exception 'enregistrer_recharge_studio : ni e-mail ni contact pour %', p_session;
      end if;
      insert into public.contacts (email, full_name) values (v_email, v_nom) returning id into v_contact;
    end if;

    insert into public.sales (contact_id, product, amount_ht, sale_type, buyer_profile_id, sold_at,
                              mensualites, payment_status, lead_origine_mode, stripe_session_id)
    values (v_contact, 'STUDIO 1 MOIS', p_montant, 'studio', p_user_id, p_paye_le, 1, 'paid', 'manuel', p_session)
    returning id into v_sale;

    insert into public.payments (sale_id, contact_id, payment_number, total_payments, amount, due_date, paid_at,
                                 status, payment_method, stripe_payment_intent_id)
    values (v_sale, v_contact, 1, 1, p_montant, v_jour, v_jour, 'paid', 'stripe', p_payment_intent)
    returning id into v_payment;
  end if;

  return jsonb_build_object('cree', true, 'debut', v_debut, 'fin', v_fin, 'payment_id', v_payment);
end;
$$;
revoke all on function public.enregistrer_recharge_studio(uuid, text, text, text, numeric, text, text, timestamptz) from public, anon, authenticated;
grant execute on function public.enregistrer_recharge_studio(uuid, text, text, text, numeric, text, text, timestamptz) to service_role;

-- 4. Rappel par e-mail 3 jours avant la fin --------------------------------------------------
-- Deux cas : la dernière recharge de l'élève, et les abonnés automatiques que NOUS passons à la
-- recharge (passage_recharge) : sans rappel, leur Studio s'arrêterait sans prévenir. Un élève
-- qui a résilié de lui-même n'est pas relancé.
-- Une fenêtre (et non un jour précis) : un passage manqué est rattrapé le lendemain.
alter table public.studio_abonnements
  add column if not exists passage_recharge boolean not null default false,
  add column if not exists rappel_le timestamptz;

create or replace function public.studio_recharges_a_rappeler()
 returns table (origine text, id uuid, user_id uuid, email text, nom text, fin timestamptz)
 language sql
 stable security definer
 set search_path to 'public'
as $$
  with c as (
    select 'recharge'::text as origine, r.id, r.user_id, r.fin
      from public.studio_recharges r
     where r.mode = 'live' and r.rappel_le is null
       and not exists (select 1 from public.studio_abonnements a
                        where a.user_id = r.user_id and a.mode = 'live' and a.statut in ('active', 'trialing')
                          and (not a.resiliation_prevue or a.fin_periode > r.fin))
    union all
    select 'abonnement', a.user_id, a.user_id, a.fin_periode
      from public.studio_abonnements a
     where a.mode = 'live' and a.rappel_le is null and a.passage_recharge
       and a.statut in ('active', 'trialing') and a.resiliation_prevue
  )
  select c.origine, c.id, c.user_id, p.email, p.full_name, c.fin
    from c join public.profiles p on p.id = c.user_id
   where c.fin > now()
     and (c.fin at time zone 'Europe/Paris')::date <= (now() at time zone 'Europe/Paris')::date + 3
     and not exists (select 1 from public.studio_recharges s where s.user_id = c.user_id and s.mode = 'live' and s.fin > c.fin)
   order by c.fin;
$$;
revoke all on function public.studio_recharges_a_rappeler() from public, anon, authenticated;
grant execute on function public.studio_recharges_a_rappeler() to service_role;

insert into public.secrets_internes (cle, valeur)
values ('studio_rappel', encode(extensions.gen_random_bytes(32), 'hex'))
on conflict (cle) do nothing;

create or replace function public.tick_studio_rappel()
 returns bigint
 language plpgsql
 security definer
 set search_path to 'public', 'extensions'
as $$
begin
  -- Deux créneaux UTC pour tomber sur 10 h à Paris été comme hiver.
  if extract(hour from (now() at time zone 'Europe/Paris')) <> 10 then return null; end if;
  if not exists (select 1 from public.studio_recharges_a_rappeler()) then return null; end if;
  return net.http_post(
    url := 'https://ktvszjzryabjgxyobtyc.supabase.co/functions/v1/studio-rappel-recharge',
    headers := jsonb_build_object('Content-Type', 'application/json',
      'x-jeton-interne', (select valeur from public.secrets_internes where cle = 'studio_rappel')),
    body := '{"mode":"envoi"}'::jsonb,
    timeout_milliseconds := 60000);
end;
$$;
revoke all on function public.tick_studio_rappel() from public, anon, authenticated;
select cron.schedule('studio_rappel_recharge', '5 8,9 * * *', $cmd$ select public.tick_studio_rappel() $cmd$);

-- 5. Les phrases qui parlaient d'abonnement ---------------------------------------------------
do $$
declare
  v record;
  v_def text;
begin
  for v in select * from (values
      ('studio_lancer(uuid,jsonb)',  'réservé à l''''abonnement Studio.', 'réservé à la version complète du Studio (10 € le mois).'),
      ('studio_preparer(uuid)',      'réservé à l''''abonnement Studio.', 'réservé à la version complète du Studio (10 € le mois).'),
      ('studio_compter_video(uuid)', 'Passe à l''''abonnement Studio pour en faire 5 par jour.', 'Recharge ton Studio pour en faire 5 par jour pendant un mois.'),
      ('discord_ventes_tick(boolean,interval)', '''🎬 Abonnement Studio''', '''🎬 Studio — 1 mois''')
    ) as t(fonction, avant, apres)
  loop
    v_def := pg_get_functiondef(('public.' || v.fonction)::regprocedure);
    if position(v.avant in v_def) = 0 then
      raise exception 'Texte introuvable dans %', v.fonction;
    end if;
    execute replace(v_def, v.avant, v.apres);
  end loop;
end $$;
