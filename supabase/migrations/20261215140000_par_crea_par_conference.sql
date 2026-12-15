-- ─────────────────────────────────────────────────────────────────────────
-- « Par créa » : choix « Conférence du … » (15/12/2026).
--
-- L'onglet « Par créa » lit par COHORTE : les ventes des leads arrivés pendant
-- la période. Une vente faite à une conférence par un lead arrivé avant (inscrit
-- à une conférence précédente, ou il y a des mois) n'y apparaît donc pas, alors
-- que la vue « Par conférence » la compte. D'où l'écart constaté sur la
-- conférence du 13/12 : 2 ventes Snap et 2 ventes Meta, absentes du tableau des
-- créas sur 7 jours.
--
-- Pour une conférence, mêmes règles que `marketing_perf(mode 'conference')` :
--   • leads   = leads de cette conférence (leads.conference_date) ;
--   • ventes  = ventes rattachées à cette conférence (marketing_ventes_attribuees),
--               quelle que soit la date d'arrivée du lead, sur la pub de ce lead ;
--   • dépense = part de chaque jour de diffusion qui revient à la conférence
--               (_depense_parts), appliquée pub par pub (ads_pubs) ;
--   • Google n'a pas de détail par pub : une seule ligne, dépense par campagne (ads).
-- ─────────────────────────────────────────────────────────────────────────

-- Leads Meta, Snap et Google d'une conférence, plus les leads de ses acheteurs
-- arrivés pour une autre conférence (de_la_conference = false).
create or replace function public.marketing_crea_conference_leads(p_conference date)
returns table(lead_id uuid, contact_id uuid, plateforme text, pub_id text, cree_le timestamptz,
              statut text, nom text, de_la_conference boolean)
language sql
stable
security definer
set search_path = public
as $$
  with ids as (
    select x.id from public.leads x where x.conference_date = p_conference
    union
    select va.lead_id from public.marketing_ventes_attribuees va
     where va.conference_date = p_conference and va.lead_id is not null
  )
  select l.id, l.contact_id,
         case a.canal when 'snap_ads' then 'snap' when 'google_ads' then 'google' else 'meta' end,
         case when a.canal = 'google_ads' then null
              else coalesce(nullif(btrim(l.utm_content), ''),
                            case when a.canal = 'meta_ads' then public.meta_pub_par_adid(l.clic_pub->>'meta_adid') end)
         end,
         l.created_at, l.status, l.raw_full_name,
         l.conference_date is not distinct from p_conference
  from ids
  join public.leads l on l.id = ids.id
  cross join lateral public.lead_attribution(l.source, l.source_detail, l.utm_source, l.app_origine, l.clic_pub) a
  where a.canal in ('meta_ads', 'snap_ads', 'google_ads')
$$;

revoke all on function public.marketing_crea_conference_leads(date) from public, anon, authenticated;

create or replace function public.marketing_par_crea_conference(p_conference date)
returns table(plateforme text, pub_id text, pub_nom text, groupe_nom text, campagne_nom text,
              depense numeric, impressions bigint, clics bigint, leads bigint, inscrits bigint,
              rdv bigint, ventes bigint, ca numeric, premier_jour date, dernier_jour date)
language plpgsql
stable
security definer
set search_path = public
as $$
begin
  if coalesce(public.get_user_role(), '') not in ('ceo', 'agence') then
    raise exception 'acces_refuse' using errcode = '42501';
  end if;

  return query
  with l as (select * from public.marketing_crea_conference_leads(p_conference)),
  -- Leads, inscrits et RDV : les leads DE la conférence seulement.
  suivi as (
    select l.plateforme, l.pub_id, l.lead_id,
           (l.statut in ('inscrit_conference', 'call_booke', 'close', 'envoi_rediffusion', 'pas_de_reponse_post_conference')
            or exists (select 1 from public.lead_activities h
                        where h.lead_id = l.lead_id and h.action = 'status_change' and h.new_value = 'inscrit_conference')) as inscrit,
           exists (select 1 from public.calls c
                    where c.status <> 'annule'
                      and (c.lead_id = l.lead_id or (c.contact_id = l.contact_id and c.created_at >= l.cree_le))) as rdv
    from l
    where l.de_la_conference
  ),
  -- Ventes : celles de la conférence, quel que soit le lead.
  v as (
    select l.plateforme, l.pub_id, count(va.vente_id)::bigint as n, coalesce(sum(va.amount_ht), 0)::numeric as ca
    from l
    join public.marketing_ventes_attribuees va on va.lead_id = l.lead_id and va.conference_date = p_conference
    group by 1, 2
  ),
  parts as (
    select pt.plateforme, pt.jour, pt.part
    from public._depense_parts(p_conference - 7, p_conference) pt
    where pt.conference_date = p_conference
  ),
  d as (
    select a.plateforme, a.pub_id,
           sum(a.depense * pt.part)::numeric as depense,
           round(sum(coalesce(a.impressions, 0) * pt.part))::bigint as impressions,
           round(sum(coalesce(a.clics, 0) * pt.part))::bigint as clics,
           min(a.date) as premier, max(a.date) as dernier
    from public.ads_pubs a
    join parts pt on pt.plateforme = a.plateforme and pt.jour = a.date
    group by 1, 2
    union all
    select 'google', null::text,
           sum(ad.amount_spent * pt.part)::numeric,
           round(sum(coalesce(ad.impressions, 0) * pt.part))::bigint,
           round(sum(coalesce(ad.clicks, 0) * pt.part))::bigint,
           min(ad.date), max(ad.date)
    from public.ads ad
    join parts pt on pt.plateforme = 'google' and pt.jour = ad.date
    where ad.plateforme = 'google'
    having count(*) > 0
  ),
  noms as (
    select distinct on (a.plateforme, a.pub_id) a.plateforme, a.pub_id, a.pub_nom, a.groupe_nom, a.campagne_nom
    from public.ads_pubs a
    order by a.plateforme, a.pub_id, a.date desc
  ),
  cles as (
    select s.plateforme, s.pub_id from suivi s
    union
    select v.plateforme, v.pub_id from v
    union
    select d.plateforme, d.pub_id from d
  )
  select k.plateforme, k.pub_id,
         case when k.plateforme = 'google' then 'Google Ads (sans détail par pub)' else n.pub_nom end,
         n.groupe_nom, n.campagne_nom,
         round(coalesce(d.depense, 0), 2), coalesce(d.impressions, 0), coalesce(d.clics, 0),
         (select count(*) from suivi s where s.plateforme = k.plateforme and s.pub_id is not distinct from k.pub_id)::bigint,
         (select count(*) from suivi s where s.plateforme = k.plateforme and s.pub_id is not distinct from k.pub_id and s.inscrit)::bigint,
         (select count(*) from suivi s where s.plateforme = k.plateforme and s.pub_id is not distinct from k.pub_id and s.rdv)::bigint,
         coalesce(v.n, 0), coalesce(v.ca, 0),
         d.premier, d.dernier
  from cles k
  left join d on d.plateforme = k.plateforme and d.pub_id is not distinct from k.pub_id
  left join v on v.plateforme = k.plateforme and v.pub_id is not distinct from k.pub_id
  left join noms n on n.plateforme = k.plateforme and n.pub_id = k.pub_id
  order by coalesce(v.ca, 0) desc, coalesce(d.depense, 0) desc;
end;
$$;

-- Le détail d'une créa pour une conférence : ses leads de la conférence et ses
-- acheteurs arrivés avant. Ventes = celles de cette conférence seulement.
create or replace function public.marketing_crea_detail_conference(p_plateforme text, p_pub_id text, p_conference date)
returns table(lead_id uuid, nom text, cree_le timestamptz, statut text, inscrit boolean, rdv boolean,
              ventes bigint, ca numeric, vendu_le timestamptz, de_la_conference boolean)
language plpgsql
stable
security definer
set search_path = public
as $$
begin
  if coalesce(public.get_user_role(), '') not in ('ceo', 'agence') then
    raise exception 'acces_refuse' using errcode = '42501';
  end if;

  return query
  select l.lead_id, l.nom, l.cree_le, l.statut,
         (l.statut in ('inscrit_conference', 'call_booke', 'close', 'envoi_rediffusion', 'pas_de_reponse_post_conference')
          or exists (select 1 from public.lead_activities h
                      where h.lead_id = l.lead_id and h.action = 'status_change' and h.new_value = 'inscrit_conference')),
         exists (select 1 from public.calls c
                  where c.status <> 'annule'
                    and (c.lead_id = l.lead_id or (c.contact_id = l.contact_id and c.created_at >= l.cree_le))),
         (select count(*) from public.marketing_ventes_attribuees va
           where va.lead_id = l.lead_id and va.conference_date = p_conference)::bigint,
         (select coalesce(sum(va.amount_ht), 0) from public.marketing_ventes_attribuees va
           where va.lead_id = l.lead_id and va.conference_date = p_conference)::numeric,
         (select min(va.sold_at) from public.marketing_ventes_attribuees va
           where va.lead_id = l.lead_id and va.conference_date = p_conference),
         l.de_la_conference
  from public.marketing_crea_conference_leads(p_conference) l
  where l.plateforme = p_plateforme and l.pub_id is not distinct from nullif(p_pub_id, '')
    -- un lead d'une autre conférence n'apparaît que s'il a acheté à celle-ci
    and (l.de_la_conference or exists (select 1 from public.marketing_ventes_attribuees va
                                        where va.lead_id = l.lead_id and va.conference_date = p_conference))
  order by l.cree_le desc;
end;
$$;

revoke all on function public.marketing_par_crea_conference(date) from public, anon;
revoke all on function public.marketing_crea_detail_conference(text, text, date) from public, anon;
grant execute on function public.marketing_par_crea_conference(date) to authenticated;
grant execute on function public.marketing_crea_detail_conference(text, text, date) to authenticated;
