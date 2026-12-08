-- Coût par lead par conférence, calé sur les jours dont la dépense est connue (08/12/2026).
--
-- Trois défauts corrigés :
--  1. Le coût par lead divisait la dépense connue (jusqu'à la veille) par TOUS les leads,
--     y compris ceux du jour, dont la dépense n'arrive que le lendemain matin.
--     → marketing_perf renvoie leads_cpl : les leads des seuls jours dont la dépense est connue.
--  2. La dépense du dimanche partait en entier sur la conférence du jour, alors que les
--     leads de l'après-midi sont déjà inscrits pour la suivante.
--     → la dépense d'un jour est partagée entre conférences au prorata des leads de ce
--       jour sur cette plateforme (_depense_parts). Un jour sans lead va à la conférence
--       suivante.
--  3. Snap découpe ses jours à l'heure de Dubaï, Meta et Google à l'heure de Paris.
--     → ads_comptes.fuseau ; les leads d'une plateforme sont comptés sur les jours de
--       cette plateforme (un lead Snap de 22 h à Paris tombe le lendemain côté Snap).
--
-- Ajout : marketing_cpl_jours(conférence), coût par lead jour par jour et par plateforme.

alter table public.ads_comptes add column if not exists fuseau text not null default 'Europe/Paris';
update public.ads_comptes set fuseau = 'Asia/Dubai' where plateforme = 'snap' and compte_id = 'fdb77467-5518-4aa5-9799-72bab663af59';

-- ── Fuseau de chaque plateforme (celui de son compte actif) ────────────────
create or replace function public._pub_fuseaux()
returns table(plateforme text, fuseau text)
language sql stable security definer set search_path = public as $$
  select p.plateforme,
         coalesce((select c.fuseau from public.ads_comptes c
                    where c.plateforme = p.plateforme and c.actif
                    order by c.compte_id limit 1), 'Europe/Paris')
    from (values ('snap'), ('meta'), ('google')) p(plateforme)
$$;

-- ── Dernier jour dont la dépense est connue, par plateforme ────────────────
-- Make envoie le matin les dépenses de la veille : dernier envoi réussi − 1 jour.
create or replace function public._pub_connu_jusqu_au()
returns table(plateforme text, jour date)
language sql stable security definer set search_path = public as $$
  select c.plateforme,
         min((select max(i.recu_le at time zone 'Europe/Paris')::date - 1
                from public.ads_imports i
               where i.plateforme = c.plateforme and i.compte_id = c.compte_id and i.erreur is null
                 and i.niveau = 'campagne'))
    from public.ads_comptes c
   where c.actif
   group by c.plateforme
$$;

-- ── Plateforme payante d'un canal de lead ──────────────────────────────────
create or replace function public._pub_plateforme_canal(p_canal text)
returns text language sql immutable as $$
  select case p_canal when 'snap_ads' then 'snap' when 'meta_ads' then 'meta' when 'google_ads' then 'google' end
$$;

-- ── Part de la dépense d'un jour qui revient à chaque conférence ───────────
-- Pour chaque plateforme et chaque jour (au fuseau de la plateforme) : les leads de ce
-- jour venus de cette plateforme, répartis par conférence visée. Un jour sans lead
-- part en entier à la conférence suivante (le dimanche après 11 h compris).
create or replace function public._depense_parts(p_jour_min date, p_jour_max date)
returns table(plateforme text, jour date, conference_date date, part numeric)
language sql stable security definer set search_path = public as $$
  with fz as (select * from public._pub_fuseaux()),
  l as (
    select fz.plateforme, (x.created_at at time zone fz.fuseau)::date as jour, x.conference_date, count(*)::numeric as n
      from public.leads x
      cross join lateral public.lead_attribution(x.source, x.source_detail, x.utm_source, x.app_origine, x.clic_pub) a
      join fz on fz.plateforme = public._pub_plateforme_canal(a.canal)
     where x.created_at >= (p_jour_min - 1)::timestamp at time zone 'Europe/Paris'
       and x.created_at <  (p_jour_max + 2)::timestamp at time zone 'Europe/Paris'
       and x.conference_date is not null
     group by 1, 2, 3
  ),
  l2 as (select * from l where l.jour between p_jour_min and p_jour_max),
  jours as (
    select fz.plateforme, j::date as jour
      from fz cross join generate_series(p_jour_min, p_jour_max, interval '1 day') j
  )
  select j.plateforme, j.jour, l2.conference_date,
         l2.n / sum(l2.n) over (partition by j.plateforme, j.jour)
    from jours j join l2 on l2.plateforme = j.plateforme and l2.jour = j.jour
  union all
  select j.plateforme, j.jour,
         public.next_sunday_noon_paris_after((j.jour + time '12:00') at time zone 'Europe/Paris'), 1::numeric
    from jours j
   where not exists (select 1 from l2 where l2.plateforme = j.plateforme and l2.jour = j.jour)
$$;

revoke all on function public._pub_fuseaux() from public, anon, authenticated;
revoke all on function public._pub_connu_jusqu_au() from public, anon, authenticated;
revoke all on function public._depense_parts(date, date) from public, anon, authenticated;

-- ── marketing_perf : dépense partagée + leads_cpl ──────────────────────────
drop function if exists public.marketing_perf(text, date, date);
create function public.marketing_perf(p_mode text, p_from date, p_to date)
returns table(canal text, tunnel text, leads bigint, ventes bigint, ca numeric, depense numeric, leads_cpl bigint)
language plpgsql stable security definer set search_path = public as $function$
declare
  v_role text := coalesce(public.get_user_role(), '');
  v_connu_global date;
begin
  -- coalesce indispensable : sans lui, un appelant sans profil (anonyme) passe.
  if v_role not in ('ceo', 'agence') then
    raise exception 'acces_refuse' using errcode = '42501';
  end if;

  if p_mode not in ('conference', 'calendrier') then
    raise exception 'mode_inconnu: %', p_mode;
  end if;

  select min(k.jour) into v_connu_global from public._pub_connu_jusqu_au() k;

  return query
  with fz as (select * from public._pub_fuseaux()),
  k as (select * from public._pub_connu_jusqu_au()),
  l as (
    select case when a.canal = 'apporteur' and a.tunnel = 'quiz_apporteur' then 'tunnel_quiz_apporteurs' else a.canal end as canal,
           coalesce(a.tunnel, 'autre') as tunnel,
           count(*)::bigint as n,
           -- leads des seuls jours dont la dépense est connue (au fuseau de la plateforme ;
           -- heure de Paris et dépense de toutes les plateformes pour les autres canaux)
           count(*) filter (
             where v_connu_global is null
                or (x.created_at at time zone coalesce(fz.fuseau, 'Europe/Paris'))::date
                   <= coalesce(k.jour, v_connu_global)
           )::bigint as n_cpl
    from public.leads x
    cross join lateral public.lead_attribution(x.source, x.source_detail, x.utm_source, x.app_origine, x.clic_pub) a
    left join fz on fz.plateforme = public._pub_plateforme_canal(a.canal)
    left join k on k.plateforme = public._pub_plateforme_canal(a.canal)
    where case p_mode
            when 'conference' then x.conference_date between p_from and p_to
            else (x.created_at at time zone 'Europe/Paris')::date between p_from and p_to
          end
    group by 1, 2
  ),
  v as (
    select case when x.id is null then 'non_attribue'
                when a.canal = 'apporteur' and a.tunnel = 'quiz_apporteur' then 'tunnel_quiz_apporteurs'
                else a.canal end as canal,
           case when x.id is null then 'non_attribue' else coalesce(a.tunnel, 'autre') end as tunnel,
           count(*)::bigint as n,
           sum(va.amount_ht)::numeric as ca
    from public.marketing_ventes_attribuees va
    left join public.leads x on x.id = va.lead_id
    left join lateral public.lead_attribution(x.source, x.source_detail, x.utm_source, x.app_origine, x.clic_pub) a on x.id is not null
    where case p_mode
            when 'conference' then va.conference_date between p_from and p_to
            else (va.sold_at at time zone 'Europe/Paris')::date between p_from and p_to
          end
    group by 1, 2
  ),
  -- Le tunnel d'une campagne, d'après les leads qu'elle a amenés : utm_campaign porte son
  -- identifiant. Les noms des campagnes actuelles ne citent plus leur tunnel.
  c as (
    select x.utm_campaign as campagne_id,
           mode() within group (order by coalesce(a.tunnel, 'autre')) as tunnel
    from public.leads x
    cross join lateral public.lead_attribution(x.source, x.source_detail, x.utm_source, x.app_origine, x.clic_pub) a
    where x.utm_campaign in (select ad.campaign_id from public.ads ad)
    group by 1
  ),
  -- Dépense retenue : par conférence, la part de chaque jour qui lui revient ; par mois,
  -- les jours du mois. Dans les deux cas, seulement les jours dont la dépense est connue.
  a_retenu as (
    select ad.plateforme, ad.campaign_id, ad.campaign_name, ad.channel, ad.amount_spent * pt.part as montant
      from public.ads ad
      join public._depense_parts(p_from - 7, p_to) pt
        on pt.plateforme = coalesce(ad.plateforme, 'meta') and pt.jour = ad.date
     where p_mode = 'conference'
       and pt.conference_date between p_from and p_to
    union all
    select ad.plateforme, ad.campaign_id, ad.campaign_name, ad.channel, ad.amount_spent
      from public.ads ad
     where p_mode = 'calendrier'
       and ad.date between p_from and p_to
  ),
  d as (
    select case a.plateforme when 'snap' then 'snap_ads' when 'google' then 'google_ads' else 'meta_ads' end as canal,
           case
             -- Le tunnel écrit dans le nom de la campagne reste prioritaire.
             when public.marketing_tunnel_depense(a.campaign_name, a.channel) in ('whatsapp', 'vsl')
               then public.marketing_tunnel_depense(a.campaign_name, a.channel)
             when c.tunnel is not null then c.tunnel
             -- Google ne transmet pas d'UTM : ses leads n'ont aucun lien avec sa campagne,
             -- et ils viennent tous du tunnel WhatsApp.
             when a.plateforme <> 'meta' then 'whatsapp'
             else public.marketing_tunnel_depense(a.campaign_name, a.channel)
           end as tunnel,
           sum(a.montant)::numeric as depense
    from a_retenu a
    left join c on c.campagne_id = a.campaign_id
    group by 1, 2
  ),
  tout as (
    select l.canal, l.tunnel, l.n as leads, 0::bigint as ventes, 0::numeric as ca, 0::numeric as depense, l.n_cpl as leads_cpl from l
    union all
    select v.canal, v.tunnel, 0::bigint, v.n, v.ca, 0::numeric, 0::bigint from v
    union all
    select d.canal, d.tunnel, 0::bigint, 0::bigint, 0::numeric, d.depense, 0::bigint from d
  )
  select t.canal, t.tunnel,
         sum(t.leads)::bigint,
         sum(t.ventes)::bigint,
         round(sum(t.ca), 2),
         round(sum(t.depense), 2),
         sum(t.leads_cpl)::bigint
  from tout t
  group by t.canal, t.tunnel
  order by sum(t.leads) desc, t.canal, t.tunnel;
end;
$function$;

revoke all on function public.marketing_perf(text, date, date) from public, anon;
grant execute on function public.marketing_perf(text, date, date) to authenticated, service_role;

-- ── Coût par lead jour par jour et par plateforme, pour une conférence ─────
-- Une ligne par jour × plateforme (snap, meta, google, autres). « autres » = leads
-- hors publicité payante, comptés à l'heure de Paris. connu = la dépense de ce jour
-- est arrivée (pour « autres » : celle de toutes les plateformes).
create or replace function public.marketing_cpl_jours(p_conference date)
returns table(jour date, plateforme text, depense numeric, leads bigint, connu boolean)
language plpgsql stable security definer set search_path = public as $function$
declare
  v_connu_global date;
begin
  if coalesce(public.get_user_role(), '') not in ('ceo', 'agence') then
    raise exception 'acces_refuse' using errcode = '42501';
  end if;

  select min(k.jour) into v_connu_global from public._pub_connu_jusqu_au() k;

  return query
  with fz as (select * from public._pub_fuseaux()),
  k as (select * from public._pub_connu_jusqu_au()),
  jours as (
    select j::date as jour from generate_series(p_conference - 7, p_conference, interval '1 day') j
  ),
  plats as (select unnest(array['snap', 'meta', 'google', 'autres']) as plateforme),
  l as (
    select coalesce(public._pub_plateforme_canal(a.canal), 'autres') as plateforme,
           (x.created_at at time zone coalesce(fz.fuseau, 'Europe/Paris'))::date as jour,
           count(*)::bigint as n
      from public.leads x
      cross join lateral public.lead_attribution(x.source, x.source_detail, x.utm_source, x.app_origine, x.clic_pub) a
      left join fz on fz.plateforme = public._pub_plateforme_canal(a.canal)
     where x.conference_date = p_conference
     group by 1, 2
  ),
  d as (
    select coalesce(ad.plateforme, 'meta') as plateforme, ad.date as jour, sum(ad.amount_spent * pt.part) as montant
      from public.ads ad
      join public._depense_parts(p_conference - 7, p_conference) pt
        on pt.plateforme = coalesce(ad.plateforme, 'meta') and pt.jour = ad.date
     where pt.conference_date = p_conference
     group by 1, 2
  )
  select j.jour, p.plateforme,
         round(coalesce(d.montant, 0), 2),
         coalesce(l.n, 0)::bigint,
         case when p.plateforme = 'autres' then v_connu_global is not null and j.jour <= v_connu_global
              else k.jour is not null and j.jour <= k.jour end
    from jours j
    cross join plats p
    left join l on l.plateforme = p.plateforme and l.jour = j.jour
    left join d on d.plateforme = p.plateforme and d.jour = j.jour
    left join k on k.plateforme = p.plateforme
   where coalesce(l.n, 0) > 0 or coalesce(d.montant, 0) > 0
   order by j.jour, p.plateforme;
end;
$function$;

revoke all on function public.marketing_cpl_jours(date) from public, anon;
grant execute on function public.marketing_cpl_jours(date) to authenticated, service_role;

-- ── Dashboard Sales « par source » : même partage de la dépense par conférence ──
do $do$
declare
  v_def text := pg_get_functiondef('public.sales_sources_entonnoir'::regproc);
  v_old_dc text := $o$     where (p_from is null or public.next_sunday_noon_paris_after(a.date::timestamp at time zone 'Europe/Paris') >= p_from)
       and (p_to is null or public.next_sunday_noon_paris_after(a.date::timestamp at time zone 'Europe/Paris') <= p_to)
     group by 1, 2, 3$o$;
  v_new_dc text := $n$      join public._depense_parts(coalesce(p_from - 7, (select min(z.date) from public.ads z)), coalesce(p_to, current_date)) pt
        on pt.plateforme = coalesce(a.plateforme, 'meta') and pt.jour = a.date
     where (p_from is null or pt.conference_date >= p_from)
       and (p_to is null or pt.conference_date <= p_to)
     group by 1, 2, 3$n$;
  v_old_dp text := $o$     where (p_from is null or public.next_sunday_noon_paris_after(a.date::timestamp at time zone 'Europe/Paris') >= p_from)
       and (p_to is null or public.next_sunday_noon_paris_after(a.date::timestamp at time zone 'Europe/Paris') <= p_to)
     group by 1, 2, 3, 4, 5$o$;
  v_new_dp text := $n$      join public._depense_parts(coalesce(p_from - 7, (select min(z.date) from public.ads_pubs z)), coalesce(p_to, current_date)) pt
        on pt.plateforme = a.plateforme and pt.jour = a.date
     where (p_from is null or pt.conference_date >= p_from)
       and (p_to is null or pt.conference_date <= p_to)
     group by 1, 2, 3, 4, 5$n$;
begin
  if position(v_old_dc in v_def) = 0 or position(v_old_dp in v_def) = 0 then
    raise exception 'sales_sources_entonnoir : texte attendu introuvable';
  end if;
  v_def := replace(v_def, v_old_dc, v_new_dc);
  v_def := replace(v_def, v_old_dp, v_new_dp);
  v_def := replace(v_def, 'sum(a.amount_spent)::numeric as depense', 'sum(a.amount_spent * pt.part)::numeric as depense');
  v_def := replace(v_def, 'sum(a.depense)::numeric as depense', 'sum(a.depense * pt.part)::numeric as depense');
  execute v_def;
end;
$do$;
