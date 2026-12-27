-- « À rappeler aujourd'hui » (demande de Sidali, 27/12/2026)
-- 1. Réaffecter : le closer concerné ou le CEO confie un rappel à un autre membre de l'équipe.
-- 2. Une personne qui a déjà acheté (Pass Al Baraka ou Liberty, vente non perdue) n'entre plus
--    dans la liste, et en sort dès que sa vente est enregistrée.

alter table public.rdv_funnel_leads drop constraint rdv_funnel_leads_a_rappeler_resultat_check;
alter table public.rdv_funnel_leads add constraint rdv_funnel_leads_a_rappeler_resultat_check
  check (a_rappeler_resultat is null or a_rappeler_resultat in ('fait', 'pas_de_reponse', 'reserve', 'expire', 'doublon', 'client'));

-- Même e-mail ou même téléphone qu'un acheteur. Les anciens clients « Business Developer »
-- restent dans la liste : ils peuvent encore acheter le Pass.
create or replace function public._rdv_postconf_deja_client(p_email text, p_telephone text)
returns boolean
language sql
stable security definer
set search_path to 'public'
as $function$
  select exists (
    select 1
      from public.sales s
      join public.contacts c on c.id = s.contact_id
     where coalesce(s.payment_status::text, '') <> 'lost'
       and (s.product ilike '%al baraka%' or s.product ilike '%liberty%')
       and ((nullif(lower(btrim(p_email)), '') is not null and lower(c.email) = lower(btrim(p_email)))
         or (nullif(btrim(p_telephone), '') is not null and c.phone_normalized = btrim(p_telephone))))
$function$;
revoke all on function public._rdv_postconf_deja_client(text, text) from public, anon, authenticated;
grant execute on function public._rdv_postconf_deja_client(text, text) to service_role;

CREATE OR REPLACE FUNCTION public.rdv_postconf_a_rappeler()
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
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

  -- Filet : une personne qui a déjà acheté sort de la liste (27/12/2026)
  update public.rdv_funnel_leads f
     set a_rappeler_resultat = 'client', a_rappeler_traite_at = now(), updated_at = now()
   where f.a_rappeler_at is not null and f.a_rappeler_traite_at is null
     and public._rdv_postconf_deja_client(f.email, f.phone);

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
    -- Déjà acheteur : rien à lui vendre, elle n'entre pas dans la liste
    continue when public._rdv_postconf_deja_client(r.email, r.phone);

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
$function$;

CREATE OR REPLACE FUNCTION public.rdv_postconf_a_rappeler_liste()
 RETURNS SETOF jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  select jsonb_build_object(
           'id', f.id, 'prenom', f.first_name, 'nom', f.last_name, 'telephone', f.phone, 'email', f.email,
           'parcours', f.parcours, 'created_at', f.created_at, 'derniere_activite_at', f.derniere_activite_at,
           'etape', f.etape, 'reponses', f.reponses, 'a_rappeler_at', f.a_rappeler_at,
           'closer_nom', p.full_name, 'closer_id', f.a_rappeler_closer_id, 'contact_id', ld.contact_id,
           'historique', public._rdv_postconf_historique(f.id))
    from public.rdv_funnel_leads f
    left join public.profiles p on p.id = f.a_rappeler_closer_id
    left join public.leads ld on ld.id = f.a_rappeler_crm_lead_id
   where f.a_rappeler_at is not null and f.a_rappeler_traite_at is null
     and (f.a_rappeler_closer_id = (select auth.uid()) or (select get_user_role()) = 'ceo')
   order by f.a_rappeler_at;
$function$;

CREATE OR REPLACE FUNCTION public.rdv_postconf_rappels_traites(p_jours integer DEFAULT 14)
 RETURNS SETOF jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  select jsonb_build_object(
           'id', f.id, 'prenom', f.first_name, 'nom', f.last_name, 'telephone', f.phone, 'email', f.email,
           'parcours', f.parcours, 'created_at', f.created_at, 'derniere_activite_at', f.derniere_activite_at,
           'etape', f.etape, 'reponses', f.reponses, 'a_rappeler_at', f.a_rappeler_at,
           'closer_nom', p.full_name, 'closer_id', f.a_rappeler_closer_id, 'contact_id', ld.contact_id,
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
$function$;

-- À l'achat : la personne sort de la liste tout de suite. Une erreur ici ne doit jamais
-- empêcher l'enregistrement de la vente (le passage toutes les 5 minutes rattrape).
create or replace function public.tg_sales_sortir_a_rappeler()
returns trigger
language plpgsql
security definer
set search_path to 'public'
as $function$
begin
  if new.contact_id is not null then
    update public.rdv_funnel_leads f
       set a_rappeler_resultat = 'client', a_rappeler_traite_at = now(), updated_at = now()
      from public.contacts c
     where c.id = new.contact_id
       and f.a_rappeler_at is not null and f.a_rappeler_traite_at is null
       and (lower(f.email) = lower(c.email) or f.phone = c.phone_normalized)
       and public._rdv_postconf_deja_client(f.email, f.phone);
  end if;
  return null;
exception when others then
  raise warning 'Sortie de la liste « À rappeler » impossible pour la vente % : %', new.id, sqlerrm;
  return null;
end
$function$;
revoke all on function public.tg_sales_sortir_a_rappeler() from public, anon, authenticated;
create trigger trg_sales_sortir_a_rappeler
  after insert or update of contact_id, payment_status, product on public.sales
  for each row execute function public.tg_sales_sortir_a_rappeler();

create or replace function public.rdv_postconf_reaffecter(p_id uuid, p_nouveau uuid, p_message text default null)
returns void
language plpgsql
security definer
set search_path to 'public'
as $function$
declare
  v_uid uuid := auth.uid();
  v_role text := coalesce(public.get_user_role(), '');
  f public.rdv_funnel_leads;
  v_ancien uuid;
  v_ancien_nom text;
  v_nouveau_nom text;
  v_moi_nom text;
  v_nom text;
  v_message text := nullif(btrim(coalesce(p_message, '')), '');
begin
  if v_uid is null then raise exception 'Connexion requise'; end if;
  select * into f from public.rdv_funnel_leads where id = p_id for update;
  if not found or f.a_rappeler_at is null or f.a_rappeler_fusion_id is not null then
    raise exception 'Rappel introuvable.';
  end if;
  if not (f.a_rappeler_closer_id is not distinct from v_uid or v_role = 'ceo') then
    raise exception 'Seule la personne chargée de ce rappel, ou le CEO, peut le confier à quelqu''un d''autre.' using errcode = '42501';
  end if;
  select full_name into v_nouveau_nom from public.profiles
   where id = p_nouveau and role in ('ceo', 'collaborateur') and coalesce(is_active, true);
  if v_nouveau_nom is null then raise exception 'Ce membre ne peut pas recevoir de rappel.'; end if;
  v_ancien := f.a_rappeler_closer_id;
  if v_ancien = p_nouveau then return; end if;

  select full_name into v_ancien_nom from public.profiles where id = v_ancien;
  select full_name into v_moi_nom from public.profiles where id = v_uid;
  v_nom := coalesce(nullif(btrim(coalesce(f.first_name, '') || ' ' || coalesce(f.last_name, '')), ''), 'un prospect');

  update public.rdv_funnel_leads set a_rappeler_closer_id = p_nouveau, updated_at = now() where id = f.id;

  if f.a_rappeler_crm_lead_id is not null then
    insert into public.lead_activities (lead_id, user_id, action, old_value, new_value, note)
    values (f.a_rappeler_crm_lead_id, v_uid, 'a_rappeler_aujourdhui', v_ancien_nom, v_nouveau_nom,
            'Rappel post-conférence confié par ' || coalesce(v_moi_nom, '?') || ' : '
              || coalesce(v_ancien_nom, 'personne') || ' → ' || v_nouveau_nom || coalesce(' — ' || v_message, ''));
  end if;

  if p_nouveau <> v_uid then
    insert into public.notifications (user_id, type, title, body, link, metadata)
    values (p_nouveau, 'rappel_confie', 'Rappel confié : ' || v_nom,
            coalesce(v_moi_nom, 'Un membre de l''équipe') || ' te confie ce rappel post-conférence.'
              || coalesce(' Message : « ' || v_message || ' »', ''),
            '/calls?onglet=a_rappeler', jsonb_build_object('rdv_lead_id', f.id, 'de', v_ancien));
  end if;
  if v_ancien is not null and v_ancien <> v_uid then
    insert into public.notifications (user_id, type, title, body, link, metadata)
    values (v_ancien, 'rappel_repris', 'Rappel confié à ' || v_nouveau_nom || ' : ' || v_nom,
            coalesce(v_moi_nom, 'Le CEO') || ' l''a confié à ' || v_nouveau_nom || '. Tu n''as plus à le traiter.',
            '/calls?onglet=a_rappeler', jsonb_build_object('rdv_lead_id', f.id, 'a', p_nouveau));
  end if;
end
$function$;
revoke all on function public.rdv_postconf_reaffecter(uuid, uuid, text) from public, anon;
grant execute on function public.rdv_postconf_reaffecter(uuid, uuid, text) to authenticated, service_role;
