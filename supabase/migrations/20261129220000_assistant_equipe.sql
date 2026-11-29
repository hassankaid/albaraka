-- ─────────────────────────────────────────────────────────────────────────
-- Assistant équipe (bulle en bas à droite) — demande de Sidali, vocal du
-- 29/11/2026 : « une sorte de bot […] pour Sabrina […] qui lui donne vraiment
-- la data sales sur les setters : qui a traité quoi, combien à qualifier,
-- combien d'inscrits à la conférence, combien de perdus […] pour qu'elle puisse
-- manager l'équipe des setters au quotidien ». Aujourd'hui elle filtre la page
-- Leads setter par setter.
--
-- L'assistant (edge function assistant-equipe) n'a AUCUN accès libre à la base :
-- il ne peut appeler que les fonctions ci-dessous, en lecture seule, avec le
-- jeton de la personne connectée. Réservées au CEO et à qui peut attribuer les
-- leads (can_assign_leads_now : Sabrina). Rien sur l'argent (ni montant, ni
-- commission, ni paiement) ; pas de téléphone ni d'e-mail des leads.
--
-- Règles de calcul (validées par Hassan le 29/11) :
--  · « traité » = même règle que les « appelés » du tableau Équipe du CEO
--    (equipe_qualification_plage) : changement de statut depuis À qualifier /
--    À relancer / Pas de réponse / statuts DM, ou relance faite ;
--  · les actions comptent pour la personne qui les a faites, le portefeuille
--    pour la personne qui a le lead aujourd'hui ;
--  · les jours sont en heure de Paris (bornes en dates, fin incluse).
-- ─────────────────────────────────────────────────────────────────────────

-- Garde commune
create or replace function public._ae_garde()
returns void
language plpgsql
stable
security definer
set search_path = public
as $$
begin
  if not public.can_assign_leads_now() then
    raise exception 'Assistant équipe réservé à Sidali et Sabrina.' using errcode = '42501';
  end if;
end $$;

-- Bornes d'une période en dates de Paris (du … au …, inclus)
create or replace function public._ae_debut(p_du date)
returns timestamptz language sql stable as $$
  select (coalesce(p_du, date '2025-01-01')::timestamp at time zone 'Europe/Paris')
$$;
create or replace function public._ae_fin(p_au date)
returns timestamptz language sql stable as $$
  select ((coalesce(p_au, date '2100-01-01') + 1)::timestamp at time zone 'Europe/Paris')
$$;

-- L'équipe : membres actifs qui travaillent des leads
create or replace function public._ae_membres()
returns table (user_id uuid)
language sql stable security definer set search_path = public as $$
  select p.id from public.profiles p
   where p.is_active and (p.role in ('ceo', 'collaborateur') or coalesce(p.is_setter_dm, false))
$$;

-- Nom affiché d'un lead
create or replace function public._ae_nom_lead(p_lead uuid)
returns text language sql stable security definer set search_path = public as $$
  select coalesce(nullif(btrim(c.full_name), ''), nullif(btrim(l.raw_full_name), ''), 'Sans nom')
    from public.leads l left join public.contacts c on c.id = l.contact_id
   where l.id = p_lead
$$;

-- ── 1. L'équipe ─────────────────────────────────────────────────────────────
create or replace function public.ae_equipe()
returns table (user_id uuid, nom text, role text, setter_dm boolean, peut_attribuer boolean,
               leads_en_portefeuille integer, derniere_action timestamptz)
language plpgsql stable security definer set search_path = public as $$
begin
  perform public._ae_garde();
  return query
  select p.id, p.full_name, p.role, coalesce(p.is_setter_dm, false), coalesce(p.can_assign_leads, false) or p.role = 'ceo',
         (select count(*)::int from public.leads l
           where l.assigned_to = p.id
             and l.status not in ('close', 'perdu', 'pas_qualifie', 'faux_numero', 'perdu_definitif', 'converti')),
         (select max(a.created_at) from public.lead_activities a where a.user_id = p.id)
    from public.profiles p
   where p.id in (select m.user_id from public._ae_membres() m)
   order by p.full_name;
end $$;

-- ── 2. Les chiffres par setter sur une période ──────────────────────────────
create or replace function public.ae_chiffres(p_du date, p_au date, p_user uuid default null)
returns table (
  user_id uuid, nom text,
  leads_traites integer, relances_faites integer,
  inscrits_conference integer, calls_bookes integer, taux_inscription numeric,
  passes_a_relancer integer, pas_de_reponse integer, follow_up integer, envois_rediffusion integer,
  perdus integer, pas_qualifies integer, faux_numeros integer, renvois_pole_vente integer,
  notes_ajoutees integer, leads_touches integer, actions integer,
  premiere_action timestamptz, derniere_action timestamptz)
language plpgsql stable security definer set search_path = public as $$
declare
  v_debut timestamptz := public._ae_debut(p_du);
  v_fin timestamptz := public._ae_fin(p_au);
begin
  perform public._ae_garde();
  return query
  with act as (
    select a.user_id u, a.lead_id, a.action, a.old_value, a.new_value, a.created_at
      from public.lead_activities a
     where a.created_at >= v_debut and a.created_at < v_fin
       and a.user_id is not null
       and (p_user is null or a.user_id = p_user)
  ),
  traite as (
    select a.u, a.lead_id from act a
     where (a.action = 'status_change'
            and a.old_value in ('a_qualifier', 'a_relancer', 'pas_de_reponse',
                                'dm_a_contacter', 'contact_dm1', 'relance_dm1', 'relance_dm2')
            and a.new_value not in ('a_qualifier', 'dm_a_contacter'))
        or a.action = 'relance_faite'
  ),
  st as (
    select a.u,
           count(distinct a.lead_id) filter (where a.new_value = 'inscrit_conference') inscrits,
           count(distinct a.lead_id) filter (where a.new_value = 'call_booke') calls,
           count(distinct a.lead_id) filter (where a.new_value = 'a_relancer') a_relancer,
           count(distinct a.lead_id) filter (where a.new_value = 'pas_de_reponse') pdr,
           count(distinct a.lead_id) filter (where a.new_value = 'follow_up') fu,
           count(distinct a.lead_id) filter (where a.new_value = 'envoi_rediffusion') redif,
           count(distinct a.lead_id) filter (where a.new_value in ('perdu', 'perdu_definitif')) perdus,
           count(distinct a.lead_id) filter (where a.new_value = 'pas_qualifie') pq,
           count(distinct a.lead_id) filter (where a.new_value = 'faux_numero') faux,
           count(distinct a.lead_id) filter (where a.new_value = 'renvoi_pole_vente') pole
      from act a where a.action = 'status_change'
     group by 1
  ),
  gen as (
    select a.u,
           count(*) filter (where a.action = 'relance_faite') relances,
           count(*) filter (where a.action = 'note_added') notes,
           count(distinct a.lead_id) filter (where a.action in ('status_change', 'relance_faite', 'note_added', 'tag_added', 'tag_removed')) touches,
           count(*) nb, min(a.created_at) premiere, max(a.created_at) derniere
      from act a group by 1
  ),
  tr as (select t.u, count(distinct t.lead_id) n from traite t group by 1),
  membres as (
    select m.user_id u from public._ae_membres() m where p_user is null or m.user_id = p_user
    union select g.u from gen g
  )
  select pr.id, pr.full_name,
         coalesce(tr.n, 0)::int, coalesce(gen.relances, 0)::int,
         coalesce(st.inscrits, 0)::int, coalesce(st.calls, 0)::int,
         case when coalesce(tr.n, 0) > 0 then round((coalesce(st.inscrits, 0) + coalesce(st.calls, 0))::numeric / tr.n, 3) else 0 end,
         coalesce(st.a_relancer, 0)::int, coalesce(st.pdr, 0)::int, coalesce(st.fu, 0)::int, coalesce(st.redif, 0)::int,
         coalesce(st.perdus, 0)::int, coalesce(st.pq, 0)::int, coalesce(st.faux, 0)::int, coalesce(st.pole, 0)::int,
         coalesce(gen.notes, 0)::int, coalesce(gen.touches, 0)::int, coalesce(gen.nb, 0)::int,
         gen.premiere, gen.derniere
    from membres m
    join public.profiles pr on pr.id = m.u
    left join tr on tr.u = m.u
    left join st on st.u = m.u
    left join gen on gen.u = m.u
   order by coalesce(tr.n, 0) desc, pr.full_name;
end $$;

-- ── 3. Le portefeuille de chacun, aujourd'hui ───────────────────────────────
create or replace function public.ae_portefeuille(p_user uuid default null)
returns table (
  user_id uuid, nom text, leads_ouverts integer, par_statut jsonb,
  a_qualifier integer, a_qualifier_sans_action_48h integer,
  a_relancer integer, a_relancer_sans_action_48h integer,
  rappels_demandes integer, follow_up_du_ou_depasse integer,
  plus_ancien_sans_action timestamptz)
language plpgsql stable security definer set search_path = public as $$
begin
  perform public._ae_garde();
  return query
  with l as (
    select x.id, x.assigned_to u, x.status, x.follow_up_le,
           greatest(x.assigned_at,
                    (select max(a.created_at) from public.lead_activities a
                      where a.lead_id = x.id and a.action in ('status_change', 'relance_faite', 'note_added'))) derniere
      from public.leads x
     where x.assigned_to is not null
       and (p_user is null or x.assigned_to = p_user)
       and x.status not in ('close', 'perdu', 'pas_qualifie', 'faux_numero', 'perdu_definitif', 'converti')
  ),
  s as (select l.u, l.status, count(*) n from l group by 1, 2)
  select pr.id, pr.full_name,
         (select count(*)::int from l where l.u = pr.id),
         coalesce((select jsonb_object_agg(s.status, s.n) from s where s.u = pr.id), '{}'::jsonb),
         (select count(*)::int from l where l.u = pr.id and l.status = 'a_qualifier'),
         (select count(*)::int from l where l.u = pr.id and l.status = 'a_qualifier' and coalesce(l.derniere, '-infinity') < now() - interval '48 hours'),
         (select count(*)::int from l where l.u = pr.id and l.status = 'a_relancer'),
         (select count(*)::int from l where l.u = pr.id and l.status = 'a_relancer' and coalesce(l.derniere, '-infinity') < now() - interval '48 hours'),
         (select count(*)::int from l where l.u = pr.id and l.status = 'rappel_demande'),
         (select count(*)::int from l where l.u = pr.id and l.status = 'follow_up' and l.follow_up_le <= (now() at time zone 'Europe/Paris')::date),
         (select min(l.derniere) from l where l.u = pr.id and l.status in ('a_qualifier', 'a_relancer', 'rappel_demande'))
    from public.profiles pr
   where pr.id in (select distinct l.u from l)
   order by 3 desc;
end $$;

-- ── 4. Liste de leads d'un setter (ou de tous) ──────────────────────────────
create or replace function public.ae_leads(p_user uuid default null, p_statut text default null,
                                           p_sans_action_depuis_heures integer default null, p_limite integer default 30)
returns table (nom text, statut text, attribue_a text, attribue_le timestamptz, derniere_action timestamptz,
               etape_relance smallint, follow_up_le date, conference date, tags text[], derniere_note text)
language plpgsql stable security definer set search_path = public as $$
begin
  perform public._ae_garde();
  return query
  with l as (
    select x.*, greatest(x.assigned_at,
                (select max(a.created_at) from public.lead_activities a
                  where a.lead_id = x.id and a.action in ('status_change', 'relance_faite', 'note_added'))) derniere
      from public.leads x
     where (p_user is null or x.assigned_to = p_user)
       and (p_statut is null or x.status = p_statut)
       and (p_statut is not null or x.status not in ('close', 'perdu', 'pas_qualifie', 'faux_numero', 'perdu_definitif', 'converti'))
       and (p_user is not null or x.assigned_to is not null)
  )
  select public._ae_nom_lead(l.id), l.status, pr.full_name, l.assigned_at, l.derniere,
         l.relance_etape, l.follow_up_le, l.conference_date,
         (select array_agg(t.tag_key order by t.created_at) from public.lead_tags t where t.lead_id = l.id),
         (select left(a.note, 160) from public.lead_activities a
           where a.lead_id = l.id and a.note is not null and btrim(a.note) <> ''
           order by a.created_at desc limit 1)
    from l left join public.profiles pr on pr.id = l.assigned_to
   where p_sans_action_depuis_heures is null
      or coalesce(l.derniere, '-infinity') < now() - make_interval(hours => p_sans_action_depuis_heures)
   order by l.derniere nulls first
   limit least(greatest(coalesce(p_limite, 30), 1), 100);
end $$;

-- ── 5. Journal des actions d'une personne ───────────────────────────────────
create or replace function public.ae_journal(p_user uuid, p_du date, p_au date, p_limite integer default 60)
returns table (le timestamptz, action text, ancien_statut text, nouveau_statut text, lead text, note text)
language plpgsql stable security definer set search_path = public as $$
begin
  perform public._ae_garde();
  return query
  select a.created_at, a.action, a.old_value, a.new_value,
         public._ae_nom_lead(a.lead_id), left(a.note, 160)
    from public.lead_activities a
   where a.user_id = p_user
     and a.created_at >= public._ae_debut(p_du) and a.created_at < public._ae_fin(p_au)
     and a.action not in ('assigned', 'reassigned', 'unassigned', 'recycled', 'dm_bascule')
   order by a.created_at desc
   limit least(greatest(coalesce(p_limite, 60), 1), 200);
end $$;

-- ── 6. Pourquoi les leads sont perdus ───────────────────────────────────────
create or replace function public.ae_raisons_perdus(p_du date, p_au date, p_user uuid default null)
returns table (statut text, leads integer, etiquettes jsonb, motifs jsonb)
language plpgsql stable security definer set search_path = public as $$
begin
  perform public._ae_garde();
  return query
  with p as (
    select distinct on (a.lead_id, a.new_value) a.lead_id, a.new_value st, a.note
      from public.lead_activities a
     where a.action = 'status_change'
       and a.new_value in ('perdu', 'perdu_definitif', 'pas_qualifie', 'faux_numero')
       and a.created_at >= public._ae_debut(p_du) and a.created_at < public._ae_fin(p_au)
       and (p_user is null or a.user_id = p_user)
     order by a.lead_id, a.new_value, a.created_at desc
  ),
  m as (
    select p.st, nullif(btrim(regexp_replace(coalesce(p.note, ''), '^(Modification|Perdu)\s*—?\s*', '')), '') motif from p
  ),
  mt as (
    select m.st, m.motif, count(*) n from m where m.motif is not null group by 1, 2
  ),
  tg as (
    select p.st, t.tag_key, count(*) n from p join public.lead_tags t on t.lead_id = p.lead_id group by 1, 2
  )
  select s.st, s.n::int,
         coalesce((select jsonb_object_agg(tg.tag_key, tg.n) from tg where tg.st = s.st), '{}'::jsonb),
         coalesce((select jsonb_agg(jsonb_build_object('motif', x.motif, 'n', x.n))
                     from (select mt.motif, mt.n from mt where mt.st = s.st order by mt.n desc limit 12) x), '[]'::jsonb)
    from (select p.st, count(*) n from p group by 1) s
   order by s.n desc;
end $$;

-- ── 7. Évolution jour par jour ──────────────────────────────────────────────
create or replace function public.ae_par_jour(p_du date, p_au date, p_user uuid default null)
returns table (jour date, user_id uuid, nom text, leads_traites integer, inscrits_conference integer,
               calls_bookes integer, perdus_ou_pas_qualifies integer, relances_faites integer)
language plpgsql stable security definer set search_path = public as $$
begin
  perform public._ae_garde();
  return query
  with act as (
    select (a.created_at at time zone 'Europe/Paris')::date j, a.user_id u, a.lead_id, a.action, a.old_value, a.new_value
      from public.lead_activities a
     where a.created_at >= public._ae_debut(p_du) and a.created_at < public._ae_fin(p_au)
       and a.user_id is not null and (p_user is null or a.user_id = p_user)
  )
  select a.j, a.u, pr.full_name,
         count(distinct a.lead_id) filter (where (a.action = 'status_change'
            and a.old_value in ('a_qualifier', 'a_relancer', 'pas_de_reponse', 'dm_a_contacter', 'contact_dm1', 'relance_dm1', 'relance_dm2')
            and a.new_value not in ('a_qualifier', 'dm_a_contacter')) or a.action = 'relance_faite')::int,
         count(distinct a.lead_id) filter (where a.action = 'status_change' and a.new_value = 'inscrit_conference')::int,
         count(distinct a.lead_id) filter (where a.action = 'status_change' and a.new_value = 'call_booke')::int,
         count(distinct a.lead_id) filter (where a.action = 'status_change' and a.new_value in ('perdu', 'perdu_definitif', 'pas_qualifie'))::int,
         count(*) filter (where a.action = 'relance_faite')::int
    from act a join public.profiles pr on pr.id = a.u
   group by 1, 2, 3
  having count(*) filter (where a.action not in ('assigned', 'reassigned', 'unassigned', 'recycled', 'dm_bascule')) > 0
   order by 1, 4 desc;
end $$;

-- Droits : personne d'autre que les utilisateurs connectés (la garde fait le reste)
do $$
declare f text;
begin
  foreach f in array array[
    'public._ae_garde()', 'public._ae_membres()', 'public._ae_nom_lead(uuid)',
    'public.ae_equipe()', 'public.ae_chiffres(date, date, uuid)', 'public.ae_portefeuille(uuid)',
    'public.ae_leads(uuid, text, integer, integer)', 'public.ae_journal(uuid, date, date, integer)',
    'public.ae_raisons_perdus(date, date, uuid)', 'public.ae_par_jour(date, date, uuid)']
  loop
    execute format('revoke all on function %s from public, anon', f);
    execute format('grant execute on function %s to authenticated', f);
  end loop;
end $$;

comment on function public.ae_chiffres(date, date, uuid) is
  'Assistant équipe : chiffres par setter sur une période (dates de Paris, fin incluse). Réservé CEO + can_assign_leads (29/11/2026).';
