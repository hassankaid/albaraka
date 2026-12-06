-- ─────────────────────────────────────────────────────────────────────────
-- « À rappeler aujourd'hui » : une seule fiche par personne, et jamais quand un
-- call est réservé (06/12/2026).
--
-- Constats du 06/12 :
--  • une prospecte a rempli le formulaire deux fois en 8 minutes : deux fiches,
--    une chez chaque closer (la liste travaillait formulaire par formulaire) ;
--  • une prospecte qui avait déjà réservé est arrivée dans la liste par son
--    second formulaire (sans réservation, lui).
-- Sidali : « à chaque fois qu'un call est réservé, la demande de rappel doit
-- disparaître, pour éviter que les prospects soient appelés deux fois ».
--
--   1. Une personne = même e-mail ou même téléphone. Si elle a déjà une fiche
--      aujourd'hui, son nouveau formulaire n'en crée pas d'autre : il remplace la
--      fiche encore ouverte (même closer, même heure d'arrivée, historique gardé)
--      ou se range derrière la fiche déjà traitée. Résultat « doublon » +
--      a_rappeler_fusion_id vers la fiche gardée.
--   2. Call réservé (aujourd'hui ou plus tard, non annulé) : la personne n'entre
--      pas dans la liste, et toutes ses fiches ouvertes en sortent — à la
--      réservation (déclencheur des calls) et à chaque passage du cron (filet).
--   3. L'historique d'une fiche regroupe les rappels de toutes les fiches de la
--      personne ; « Déjà rappelés » ne montre plus les doublons.
--   4. Doublons déjà ouverts aujourd'hui : fusionnés (la fiche la plus récente
--      est gardée), et fiches de personnes ayant un call : sorties.
-- ─────────────────────────────────────────────────────────────────────────

alter table public.rdv_funnel_leads drop constraint if exists rdv_funnel_leads_a_rappeler_resultat_check;
alter table public.rdv_funnel_leads add constraint rdv_funnel_leads_a_rappeler_resultat_check
  check (a_rappeler_resultat is null or a_rappeler_resultat in ('fait', 'pas_de_reponse', 'reserve', 'expire', 'doublon'));
alter table public.rdv_funnel_leads
  add column if not exists a_rappeler_fusion_id uuid references public.rdv_funnel_leads(id) on delete set null;

-- Call réservé pour cette personne, aujourd'hui (heure de Paris) ou plus tard, non annulé
create or replace function public._rdv_postconf_a_un_call(p_email text, p_telephone text)
returns boolean language sql stable security definer set search_path to 'public' as $$
  with p as (
    select nullif(lower(btrim(p_email)), '') as e, nullif(btrim(p_telephone), '') as t,
           (date_trunc('day', now() at time zone 'Europe/Paris') at time zone 'Europe/Paris') as debut_jour
  )
  select exists (
    select 1 from public.calls c, p
     where c.canceled_at is null and coalesce(c.status, '') <> 'annule'
       and c.scheduled_at >= p.debut_jour
       and ((p.e is not null and lower(c.raw_email) = p.e)
         or (p.t is not null and c.raw_phone = p.t)
         or c.contact_id in (select ct.id from public.contacts ct
                              where (p.e is not null and lower(ct.email) = p.e)
                                 or (p.t is not null and ct.phone_normalized = p.t))))
  or exists (
    select 1 from public.agenda_rdv r, p
     where r.statut = 'confirme' and r.debut >= p.debut_jour
       and ((p.e is not null and lower(r.email) = p.e) or (p.t is not null and r.telephone = p.t)))
$$;
revoke all on function public._rdv_postconf_a_un_call(text, text) from public, anon, authenticated;

-- 1 + 2. Passage en « À rappeler aujourd'hui » (cron toutes les 5 minutes)
create or replace function public.rdv_postconf_a_rappeler()
returns int
language plpgsql
security definer
set search_path to 'public'
as $$
declare
  r public.rdv_funnel_leads;
  x public.rdv_funnel_leads;
  v_closers uuid[];
  v_closer uuid;
  v_lead uuid;
  v_n int := 0;
  v_jour date := (now() at time zone 'Europe/Paris')::date;
begin
  -- Filet : une personne qui a réservé un call sort de la liste
  update public.rdv_funnel_leads f
     set a_rappeler_resultat = 'reserve', a_rappeler_traite_at = now(), updated_at = now()
   where f.a_rappeler_at is not null and f.a_rappeler_traite_at is null
     and public._rdv_postconf_a_un_call(f.email, f.phone);

  for r in
    select * from public.rdv_funnel_leads f
     where f.formulaire_version = 2
       and f.a_rappeler_at is null
       and f.booked_at is null
       and coalesce(f.etape, 'coordonnees') not in ('fin_q3', 'fin_q4', 'fin_budget', 'reserve')
       and coalesce(f.derniere_activite_at, f.created_at) < now() - interval '15 minutes'
       and (f.created_at at time zone 'Europe/Paris')::date = v_jour
     order by f.created_at
     for update skip locked
  loop
    -- Un call est déjà réservé : personne ne la rappelle
    continue when public._rdv_postconf_a_un_call(r.email, r.phone);

    -- Déjà une fiche aujourd'hui pour cette personne ?
    select * into x from public.rdv_funnel_leads y
     where y.id <> r.id and y.a_rappeler_at is not null and y.a_rappeler_fusion_id is null
       and (y.a_rappeler_at at time zone 'Europe/Paris')::date = v_jour
       and ((r.email is not null and lower(y.email) = lower(r.email)) or (r.phone is not null and y.phone = r.phone))
     order by (y.a_rappeler_traite_at is null) desc, y.a_rappeler_at desc
     limit 1;

    if found then
      if x.a_rappeler_traite_at is null then
        -- Fiche encore ouverte : le nouveau formulaire la remplace (même closer, même heure)
        update public.rdv_funnel_leads
           set a_rappeler_at = x.a_rappeler_at, a_rappeler_closer_id = x.a_rappeler_closer_id,
               a_rappeler_crm_lead_id = coalesce(x.a_rappeler_crm_lead_id, a_rappeler_crm_lead_id),
               a_rappeler_resultat = x.a_rappeler_resultat, updated_at = now()
         where id = r.id;
        update public.rdv_funnel_leads set a_rappeler_fusion_id = r.id where a_rappeler_fusion_id = x.id;
        update public.rdv_funnel_leads
           set a_rappeler_resultat = 'doublon', a_rappeler_traite_at = now(), a_rappeler_fusion_id = r.id, updated_at = now()
         where id = x.id;
      else
        -- Fiche déjà traitée aujourd'hui : pas de nouvel appel, le formulaire s'y range
        update public.rdv_funnel_leads
           set a_rappeler_at = now(), a_rappeler_closer_id = x.a_rappeler_closer_id,
               a_rappeler_crm_lead_id = x.a_rappeler_crm_lead_id,
               a_rappeler_resultat = 'doublon', a_rappeler_traite_at = now(), a_rappeler_fusion_id = x.id, updated_at = now()
         where id = r.id;
      end if;
      continue;
    end if;

    -- Closers de l'agenda du parcours (conférence ou rediffusion), actifs
    select array_agg(eh.hote_id order by eh.priorite desc, eh.hote_id) into v_closers
      from public.agenda_evenement_hotes eh
      join public.agenda_evenements e on e.id = eh.evenement_id
     where e.cle = case r.parcours when 'rediffusion' then 'rediffusion-conference' else 'inscription-conference' end
       and eh.actif;

    -- À tour de rôle : celui qui a le moins de rappels aujourd'hui (doublons non comptés)
    v_closer := null;
    if v_closers is not null then
      select c into v_closer
        from unnest(v_closers) c
        left join public.rdv_funnel_leads x2
          on x2.a_rappeler_closer_id = c and (x2.a_rappeler_at at time zone 'Europe/Paris')::date = v_jour
         and x2.a_rappeler_fusion_id is null
       group by c
       order by count(x2.id), c
       limit 1;
    end if;

    -- Fiche CRM : même e-mail ou même téléphone (comme rdv_demande_rappel)
    select ld.id into v_lead
      from public.leads ld
      left join public.contacts c on c.id = ld.contact_id
     where lower(ld.raw_email) = lower(r.email) or lower(c.email) = lower(r.email)
        or ld.raw_phone = r.phone or c.phone_normalized = r.phone
     order by (ld.fiche_principale_id is null) desc, ld.created_at desc
     limit 1;

    update public.rdv_funnel_leads
       set a_rappeler_at = now(), a_rappeler_closer_id = v_closer, a_rappeler_crm_lead_id = v_lead, updated_at = now()
     where id = r.id;

    if v_lead is not null then
      insert into public.lead_activities (lead_id, user_id, action, note)
      values (v_lead, coalesce(v_closer, (select id from public.profiles where role = 'ceo' order by created_at limit 1)),
              'a_rappeler_aujourdhui',
              'Formulaire post-conférence sans créneau réservé : à rappeler aujourd''hui par '
                || coalesce((select full_name from public.profiles where id = v_closer), 'un closer') || '.');
    end if;

    insert into public.notifications (user_id, type, title, body, link, metadata)
    select d, 'a_rappeler_aujourdhui',
           'À rappeler aujourd''hui : ' || btrim(coalesce(r.first_name, '') || ' ' || coalesce(r.last_name, '')),
           'Formulaire post-conférence rempli sans réserver de créneau. À appeler entre deux calls.',
           '/calls', jsonb_build_object('rdv_lead_id', r.id, 'lead_id', v_lead)
      from unnest(case when v_closer is not null then array[v_closer]
                       else array(select id from public.profiles where role = 'ceo') end) d;
    v_n := v_n + 1;
  end loop;

  -- Fin de journée : ce qui n'a pas été traité sort de la liste le lendemain
  update public.rdv_funnel_leads
     set a_rappeler_resultat = 'expire', a_rappeler_traite_at = now()
   where a_rappeler_at is not null and a_rappeler_traite_at is null
     and (a_rappeler_at at time zone 'Europe/Paris')::date < v_jour;

  return v_n;
end;
$$;
revoke all on function public.rdv_postconf_a_rappeler() from public, anon, authenticated;

-- 2. Réservation d'un call : toutes les fiches ouvertes de la personne sortent de la liste
create or replace function public.rdv_funnel_reconcile_with_calls()
returns trigger
language plpgsql
security definer
set search_path to 'public'
as $func$
declare
  v_lead_id uuid;
  v_email text := nullif(trim(lower(coalesce(new.raw_email, ''))), '');
  v_tel text := nullif(trim(coalesce(new.raw_phone, '')), '');
  v_c_email text;
  v_c_tel text;
begin
  if v_email is not null then
    select id into v_lead_id from public.rdv_funnel_leads
     where (status = 'qualified' or (formulaire_version = 2 and etape in ('agenda', 'q7')))
       and lower(email) = v_email
     order by qualified_at desc nulls last, created_at desc limit 1;
  end if;
  if v_lead_id is null and v_tel is not null then
    select id into v_lead_id from public.rdv_funnel_leads
     where (status = 'qualified' or (formulaire_version = 2 and etape in ('agenda', 'q7')))
       and phone = v_tel
     order by qualified_at desc nulls last, created_at desc limit 1;
  end if;

  if v_lead_id is not null then
    update public.rdv_funnel_leads
       set status = 'booked', booked_at = coalesce(booked_at, now()), calendly_call_id = new.id,
           etape = case when formulaire_version = 2 then 'reserve' else etape end,
           a_rappeler_resultat = case when a_rappeler_at is not null and a_rappeler_traite_at is null then 'reserve' else a_rappeler_resultat end,
           a_rappeler_traite_at = case when a_rappeler_at is not null and a_rappeler_traite_at is null then now() else a_rappeler_traite_at end
     where id = v_lead_id;
  end if;

  -- Les autres fiches « À rappeler » ouvertes de la même personne (e-mail, téléphone ou contact)
  if new.canceled_at is null then
    if new.contact_id is not null then
      select nullif(lower(btrim(email)), ''), nullif(btrim(phone_normalized), '') into v_c_email, v_c_tel
        from public.contacts where id = new.contact_id;
    end if;
    update public.rdv_funnel_leads
       set a_rappeler_resultat = 'reserve', a_rappeler_traite_at = now(), updated_at = now()
     where a_rappeler_at is not null and a_rappeler_traite_at is null
       and ((v_email is not null and lower(email) = v_email) or (v_tel is not null and phone = v_tel)
         or (v_c_email is not null and lower(email) = v_c_email) or (v_c_tel is not null and phone = v_c_tel));
  end if;
  return new;
end;
$func$;

-- 3. Historique : les rappels de toutes les fiches de la personne
create or replace function public._rdv_postconf_historique(p_rdv_lead_id uuid)
returns jsonb language sql stable security definer set search_path to 'public' as $$
  with moi as (select email, phone from public.rdv_funnel_leads where id = p_rdv_lead_id),
  fiches as (
    select y.id from public.rdv_funnel_leads y, moi
     where y.id = p_rdv_lead_id
        or (y.a_rappeler_at is not null
            and ((moi.email is not null and lower(y.email) = lower(moi.email)) or (moi.phone is not null and y.phone = moi.phone)))
  )
  select coalesce(jsonb_agg(jsonb_build_object(
           'statut', r.statut, 'note', r.note, 'follow_up_le', r.follow_up_le,
           'cree_le', r.cree_le, 'auteur', p.full_name) order by r.cree_le), '[]'::jsonb)
    from public.rdv_postconf_rappels r
    left join public.profiles p on p.id = r.auteur_id
   where r.rdv_lead_id in (select id from fiches)
$$;
revoke all on function public._rdv_postconf_historique(uuid) from public, anon, authenticated;

create or replace function public.rdv_postconf_rappels_traites(p_jours int default 14)
returns setof jsonb language sql stable security definer set search_path to 'public' as $$
  select jsonb_build_object(
           'id', f.id, 'prenom', f.first_name, 'nom', f.last_name, 'telephone', f.phone, 'email', f.email,
           'parcours', f.parcours, 'created_at', f.created_at, 'derniere_activite_at', f.derniere_activite_at,
           'etape', f.etape, 'reponses', f.reponses, 'a_rappeler_at', f.a_rappeler_at,
           'closer_nom', p.full_name, 'contact_id', ld.contact_id,
           'resultat', f.a_rappeler_resultat, 'traite_at', f.a_rappeler_traite_at,
           'historique', public._rdv_postconf_historique(f.id))
    from public.rdv_funnel_leads f
    left join public.profiles p on p.id = f.a_rappeler_closer_id
    left join public.leads ld on ld.id = f.a_rappeler_crm_lead_id
   where f.a_rappeler_at is not null and f.a_rappeler_traite_at is not null
     and f.a_rappeler_resultat is distinct from 'doublon'
     and f.a_rappeler_at >= now() - make_interval(days => least(greatest(coalesce(p_jours, 14), 1), 90))
     and (f.a_rappeler_closer_id = (select auth.uid()) or (select get_user_role()) = 'ceo')
   order by f.a_rappeler_at desc
   limit 300;
$$;
revoke all on function public.rdv_postconf_rappels_traites(int) from public, anon;
grant execute on function public.rdv_postconf_rappels_traites(int) to authenticated;

-- 4. Rattrapage du jour ─────────────────────────────────────────────────────
-- 4a. Fiches ouvertes de personnes qui ont un call réservé : sorties
update public.rdv_funnel_leads f
   set a_rappeler_resultat = 'reserve', a_rappeler_traite_at = now(), updated_at = now()
 where f.a_rappeler_at is not null and f.a_rappeler_traite_at is null
   and public._rdv_postconf_a_un_call(f.email, f.phone);

-- 4b. Plusieurs fiches ouvertes pour une même personne : la plus récente est gardée
with ouvertes as (
  select f.id, f.created_at,
         first_value(f.id) over (partition by coalesce(lower(f.email), f.phone) order by f.created_at desc) as garde
    from public.rdv_funnel_leads f
   where f.a_rappeler_at is not null and f.a_rappeler_traite_at is null and f.a_rappeler_fusion_id is null
)
update public.rdv_funnel_leads f
   set a_rappeler_resultat = 'doublon', a_rappeler_traite_at = now(), a_rappeler_fusion_id = o.garde, updated_at = now()
  from ouvertes o
 where f.id = o.id and o.id <> o.garde;
