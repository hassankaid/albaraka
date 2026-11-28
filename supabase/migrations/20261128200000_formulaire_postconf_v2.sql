-- ─────────────────────────────────────────────────────────────────────────
-- Formulaire post-conférence v2 (cahier des charges de Sidali, 28/11/2026).
--
-- Un seul formulaire en 7 questions pour la conférence (/rdv) et la
-- rediffusion (/rdv-rediffusion). Chaque réponse est enregistrée au clic
-- (rdv-funnel-submit, action « reponse ») dans rdv_funnel_leads.reponses, avec
-- l'étape atteinte et l'heure de la dernière activité.
--
-- « À rappeler aujourd'hui » : toutes les 5 minutes, rdv_postconf_a_rappeler()
-- reprend les formulaires v2 du jour restés sans activité depuis 15 minutes
-- (qualifiés sans créneau, ou partis en cours de route après leurs
-- coordonnées, y compris Q1 / Q5 « Non » sans retour) et les confie aux
-- closers de l'agenda de la conférence, à tour de rôle. Ils apparaissent dans
-- Mes Calls (onglet « À rappeler aujourd'hui »). Jamais pour Q3 « Non »,
-- Q4 « Non » ni un refus sur le budget. La fiche lead et son setter ne
-- changent pas : une note est seulement ajoutée à l'historique.
--
-- Réservation après coup : le déclencheur des calls retire la personne de la
-- liste (et la passe « booked »).
-- ─────────────────────────────────────────────────────────────────────────

-- 1. Colonnes du formulaire v2
alter table public.rdv_funnel_leads
  add column if not exists formulaire_version smallint not null default 1,
  add column if not exists parcours text check (parcours is null or parcours in ('standard', 'rediffusion')),
  add column if not exists reponses jsonb not null default '{}'::jsonb,
  add column if not exists etape text,
  add column if not exists derniere_activite_at timestamptz,
  add column if not exists a_rappeler_at timestamptz,
  add column if not exists a_rappeler_closer_id uuid references public.profiles(id) on delete set null,
  add column if not exists a_rappeler_crm_lead_id uuid references public.leads(id) on delete set null,
  add column if not exists a_rappeler_resultat text check (a_rappeler_resultat is null or a_rappeler_resultat in ('fait', 'pas_de_reponse', 'reserve', 'expire')),
  add column if not exists a_rappeler_traite_at timestamptz;

comment on column public.rdv_funnel_leads.reponses is
  'Formulaire v2 : {q1:"oui"|"non", q2:{choix:[...],autre}, q3:"oui"|"hesite"|"non", q4, q5, q6:{depart,mensuel}, q7:true}.';
comment on column public.rdv_funnel_leads.etape is
  'Formulaire v2 : où la personne en est (coordonnees, q1..q7, q1_message, q5_message, agenda, reserve, fin_q3, fin_q4, fin_budget).';

create index if not exists rdv_funnel_leads_a_rappeler_idx
  on public.rdv_funnel_leads (a_rappeler_closer_id)
  where a_rappeler_at is not null and a_rappeler_traite_at is null;

-- 2. Passage en « À rappeler aujourd'hui » (cron toutes les 5 minutes)
create or replace function public.rdv_postconf_a_rappeler()
returns int
language plpgsql
security definer
set search_path to 'public'
as $$
declare
  r public.rdv_funnel_leads;
  v_closers uuid[];
  v_closer uuid;
  v_lead uuid;
  v_n int := 0;
  v_jour date := (now() at time zone 'Europe/Paris')::date;
begin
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
    -- Closers de l'agenda du parcours (conférence ou rediffusion), actifs
    select array_agg(eh.hote_id order by eh.priorite desc, eh.hote_id) into v_closers
      from public.agenda_evenement_hotes eh
      join public.agenda_evenements e on e.id = eh.evenement_id
     where e.cle = case r.parcours when 'rediffusion' then 'rediffusion-conference' else 'inscription-conference' end
       and eh.actif;

    -- À tour de rôle : celui qui a le moins de rappels aujourd'hui
    v_closer := null;
    if v_closers is not null then
      select c into v_closer
        from unnest(v_closers) c
        left join public.rdv_funnel_leads x
          on x.a_rappeler_closer_id = c and (x.a_rappeler_at at time zone 'Europe/Paris')::date = v_jour
       group by c
       order by count(x.id), c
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

-- 3. Liste du closer connecté (CEO : toute la liste)
create or replace function public.rdv_postconf_a_rappeler_liste()
returns setof jsonb
language sql
stable
security definer
set search_path to 'public'
as $$
  select jsonb_build_object(
           'id', f.id, 'prenom', f.first_name, 'nom', f.last_name, 'telephone', f.phone, 'email', f.email,
           'parcours', f.parcours, 'created_at', f.created_at, 'derniere_activite_at', f.derniere_activite_at,
           'etape', f.etape, 'reponses', f.reponses, 'a_rappeler_at', f.a_rappeler_at,
           'closer_nom', p.full_name)
    from public.rdv_funnel_leads f
    left join public.profiles p on p.id = f.a_rappeler_closer_id
   where f.a_rappeler_at is not null and f.a_rappeler_traite_at is null
     and (f.a_rappeler_closer_id = (select auth.uid()) or (select get_user_role()) = 'ceo')
   order by f.a_rappeler_at;
$$;

grant execute on function public.rdv_postconf_a_rappeler_liste() to authenticated;

-- 4. Résultat du rappel
create or replace function public.rdv_postconf_a_rappeler_traiter(p_id uuid, p_resultat text)
returns void
language plpgsql
security definer
set search_path to 'public'
as $$
begin
  if p_resultat not in ('fait', 'pas_de_reponse') then
    raise exception 'Résultat inconnu : %', p_resultat;
  end if;
  update public.rdv_funnel_leads
     set a_rappeler_resultat = p_resultat,
         -- « Pas de réponse » : reste dans la liste jusqu'au soir
         a_rappeler_traite_at = case when p_resultat = 'fait' then now() else null end,
         updated_at = now()
   where id = p_id
     and (a_rappeler_closer_id = (select auth.uid()) or (select get_user_role()) = 'ceo');
  if not found then
    raise exception 'Rappel introuvable ou attribué à un autre closer';
  end if;
end;
$$;

grant execute on function public.rdv_postconf_a_rappeler_traiter(uuid, text) to authenticated;

-- 5. Réponses pour la fiche (lead ou call) : dernier formulaire v2 du contact
create or replace function public.rdv_postconf_fiche(p_email text, p_telephone text)
returns jsonb
language sql
stable
security definer
set search_path to 'public'
as $$
  select case when (select get_user_role()) in ('ceo', 'collaborateur') then (
    select jsonb_build_object('parcours', f.parcours, 'created_at', f.created_at,
                              'derniere_activite_at', f.derniere_activite_at, 'etape', f.etape, 'reponses', f.reponses)
      from public.rdv_funnel_leads f
     where f.formulaire_version = 2
       and ((p_email is not null and lower(f.email) = lower(btrim(p_email)))
         or (p_telephone is not null and f.phone = btrim(p_telephone)))
     order by f.created_at desc
     limit 1) end;
$$;

grant execute on function public.rdv_postconf_fiche(text, text) to authenticated;

-- 6. Réservation : le déclencheur existant accepte aussi un formulaire v2 en
--    cours (pas seulement « qualified ») et retire la personne de la liste.
create or replace function public.rdv_funnel_reconcile_with_calls()
returns trigger
language plpgsql
security definer
set search_path to 'public'
as $func$
declare
  v_lead_id uuid;
  v_email text := nullif(trim(lower(coalesce(new.raw_email, ''))), '');
begin
  if v_email is not null then
    select id into v_lead_id from public.rdv_funnel_leads
     where (status = 'qualified' or (formulaire_version = 2 and etape in ('agenda', 'q7')))
       and lower(email) = v_email
     order by qualified_at desc nulls last, created_at desc limit 1;
  end if;
  if v_lead_id is null and new.raw_phone is not null and trim(new.raw_phone) <> '' then
    select id into v_lead_id from public.rdv_funnel_leads
     where (status = 'qualified' or (formulaire_version = 2 and etape in ('agenda', 'q7')))
       and phone = trim(new.raw_phone)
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
  return new;
end;
$func$;

-- 7. Cron (activé à la mise en production, après validation) :
--   select cron.schedule('rdv_postconf_a_rappeler', '*/5 * * * *', 'select public.rdv_postconf_a_rappeler()');
