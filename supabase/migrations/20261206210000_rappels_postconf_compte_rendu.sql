-- ─────────────────────────────────────────────────────────────────────────
-- « À rappeler aujourd'hui » : compte rendu et historique des rappels (06/12/2026).
--
-- Retour d'un closer : après « Rappel fait », la personne disparaissait de la
-- liste et, son lead appartenant à une setter, il ne pouvait plus y noter un
-- commentaire ni un statut. Sidali : « avoir une traçabilité là-dessus ainsi que
-- la possibilité de mettre les FU etc. tout comme les calls ».
--
--   1. rdv_postconf_rappels : chaque essai (« pas de réponse ») et chaque compte
--      rendu (statut des calls + « RDV pris », commentaire, date de follow-up),
--      avec son auteur et son heure. Lecture par les fonctions ci-dessous.
--   2. rdv_postconf_rappel_compte_rendu() : enregistre le compte rendu. La fiche
--      lead et sa setter ne changent pas (règle du cahier du 28/11) : une ligne
--      dans l'historique du lead, et la setter est prévenue. « Follow up » place
--      la personne dans « Mes follow-up » du closer (suivis_closer), comme
--      ajouter_suivi_closer().
--   3. Les rappels déjà faits restent consultables et complétables
--      (rdv_postconf_rappels_traites), l'historique s'affiche aussi dans
--      l'encadré « Formulaire post-conférence » (rdv_postconf_fiche).
--   4. suivis_closer.nom / telephone : nom affiché dans « Mes follow-up » quand
--      le closer ne peut pas lire le lead (lead d'une setter) ou sans fiche CRM.
-- ─────────────────────────────────────────────────────────────────────────

-- 1. Historique ─────────────────────────────────────────────────────────────
create table if not exists public.rdv_postconf_rappels (
  id uuid primary key default gen_random_uuid(),
  rdv_lead_id uuid not null references public.rdv_funnel_leads(id) on delete cascade,
  auteur_id uuid references public.profiles(id) on delete set null,
  statut text not null check (statut in (
    'pas_de_reponse', 'rdv_pris', 'follow_up', 'pas_interesse', 'disqualifie', 'non_close',
    'renvoye_pole_vente', 'renvoye_conference', 'rediffusion', 'close')),
  note text,
  follow_up_le date,
  suivi_id uuid references public.suivis_closer(id) on delete set null,
  cree_le timestamptz not null default now()
);
create index if not exists rdv_postconf_rappels_lead_idx on public.rdv_postconf_rappels (rdv_lead_id, cree_le);
alter table public.rdv_postconf_rappels enable row level security;
-- aucune politique : lecture et écriture par les fonctions security definer

alter table public.suivis_closer
  add column if not exists nom text,
  add column if not exists telephone text;

create or replace function public._rdv_postconf_libelle(p_statut text)
returns text language sql immutable set search_path to 'public' as $$
  select case p_statut
    when 'pas_de_reponse' then 'Pas de réponse'
    when 'rdv_pris' then 'RDV pris'
    when 'follow_up' then 'Follow up'
    when 'pas_interesse' then 'Pas intéressé'
    when 'disqualifie' then 'Disqualifié'
    when 'non_close' then 'Non close'
    when 'renvoye_pole_vente' then 'Renvoi Pôle Vente'
    when 'renvoye_conference' then 'Renvoi Conférence'
    when 'rediffusion' then 'Rediffusion'
    when 'close' then 'Close'
    else p_statut end
$$;

create or replace function public._rdv_postconf_historique(p_rdv_lead_id uuid)
returns jsonb language sql stable security definer set search_path to 'public' as $$
  select coalesce(jsonb_agg(jsonb_build_object(
           'statut', r.statut, 'note', r.note, 'follow_up_le', r.follow_up_le,
           'cree_le', r.cree_le, 'auteur', p.full_name) order by r.cree_le), '[]'::jsonb)
    from public.rdv_postconf_rappels r
    left join public.profiles p on p.id = r.auteur_id
   where r.rdv_lead_id = p_rdv_lead_id
$$;
revoke all on function public._rdv_postconf_historique(uuid) from public, anon, authenticated;

-- 2. Compte rendu ───────────────────────────────────────────────────────────
create or replace function public.rdv_postconf_rappel_compte_rendu(
  p_id uuid, p_statut text, p_note text default null, p_follow_up_le date default null, p_motif text default null)
returns uuid language plpgsql security definer set search_path to 'public' as $$
declare
  v_uid uuid := auth.uid();
  v_role text := coalesce(public.get_user_role(), '');
  f public.rdv_funnel_leads;
  l record;
  v_closer uuid;
  v_auteur text;
  v_nom text;
  v_note text := nullif(btrim(p_note), '');
  v_motif text := nullif(btrim(p_motif), '');
  v_suivi uuid;
  v_id uuid;
  v_texte text;
begin
  if v_uid is null then raise exception 'Connexion requise'; end if;
  if p_statut is null or p_statut = 'pas_de_reponse' or public._rdv_postconf_libelle(p_statut) = p_statut then
    raise exception 'Statut inconnu : %', p_statut;
  end if;

  select * into f from public.rdv_funnel_leads where id = p_id for update;
  if not found or f.a_rappeler_at is null then raise exception 'Rappel introuvable'; end if;
  if not (f.a_rappeler_closer_id = v_uid or v_role = 'ceo') then
    raise exception 'Ce rappel est attribué à un autre closer.' using errcode = '42501';
  end if;
  if p_statut = 'follow_up'
     and (p_follow_up_le is null or p_follow_up_le < (now() at time zone 'Europe/Paris')::date) then
    raise exception 'Choisis une date de relance à partir d''aujourd''hui.';
  end if;

  v_closer := coalesce(f.a_rappeler_closer_id, v_uid);
  v_nom := coalesce(nullif(btrim(coalesce(f.first_name, '') || ' ' || coalesce(f.last_name, '')), ''), 'un prospect');
  select full_name into v_auteur from public.profiles where id = v_uid;
  select ld.id, ld.contact_id, ld.assigned_to into l from public.leads ld where ld.id = f.a_rappeler_crm_lead_id;

  -- Follow up : dans « Mes follow-up » du closer (un seul suivi ouvert par personne : on le reporte)
  if p_statut = 'follow_up' then
    v_texte := 'Rappel post-conférence' || coalesce(' · ' || v_motif, '') || coalesce(' — ' || v_note, '');
    select s.id into v_suivi from public.suivis_closer s
     where s.statut = 'ouvert' and s.closer_id = v_closer
       and ((l.id is not null and s.lead_id = l.id) or (l.id is null and s.telephone = f.phone))
     order by s.cree_le desc limit 1;
    if v_suivi is not null then
      update public.suivis_closer set le = p_follow_up_le, note = v_texte,
             nom = coalesce(nom, v_nom), telephone = coalesce(telephone, f.phone)
       where id = v_suivi;
    else
      insert into public.suivis_closer (lead_id, contact_id, closer_id, le, note, cree_par, nom, telephone)
      values (l.id, l.contact_id, v_closer, p_follow_up_le, v_texte, v_uid, v_nom, f.phone)
      returning id into v_suivi;
    end if;
  end if;

  insert into public.rdv_postconf_rappels (rdv_lead_id, auteur_id, statut, note, follow_up_le, suivi_id)
  values (f.id, v_uid, p_statut, coalesce(v_note, case when p_statut = 'follow_up' then v_motif end),
          case when p_statut = 'follow_up' then p_follow_up_le end, v_suivi)
  returning id into v_id;

  update public.rdv_funnel_leads
     set a_rappeler_resultat = case when a_rappeler_resultat = 'reserve' then 'reserve' else 'fait' end,
         a_rappeler_traite_at = coalesce(a_rappeler_traite_at, now()),
         updated_at = now()
   where id = f.id;

  -- Historique de la fiche lead ; la setter qui la suit est prévenue
  if l.id is not null then
    v_texte := 'Rappel post-conférence par ' || coalesce(v_auteur, 'un closer') || ' : '
               || public._rdv_postconf_libelle(p_statut)
               || case when p_statut = 'follow_up' then ' le ' || to_char(p_follow_up_le, 'DD/MM/YYYY') || coalesce(' · ' || v_motif, '') else '' end
               || coalesce(' — ' || v_note, '');
    insert into public.lead_activities (lead_id, user_id, action, new_value, note)
    values (l.id, v_uid, 'rappel_postconf', p_statut, v_texte);

    if l.assigned_to is not null and l.assigned_to <> v_uid then
      insert into public.notifications (user_id, type, title, body, link, metadata)
      values (l.assigned_to, 'rappel_postconf', 'Rappel post-conférence : ' || v_nom, v_texte, null,
              jsonb_build_object('lead_id', l.id, 'rdv_lead_id', f.id, 'statut', p_statut));
    end if;
  end if;
  return v_id;
end $$;
revoke all on function public.rdv_postconf_rappel_compte_rendu(uuid, text, text, date, text) from public, anon;
grant execute on function public.rdv_postconf_rappel_compte_rendu(uuid, text, text, date, text) to authenticated;

-- « Pas de réponse » : chaque essai est tracé (la personne reste dans la liste jusqu'au soir)
create or replace function public.rdv_postconf_a_rappeler_traiter(p_id uuid, p_resultat text)
returns void language plpgsql security definer set search_path to 'public' as $$
declare
  v_uid uuid := auth.uid();
  v_lead uuid;
  v_auteur text;
begin
  if p_resultat not in ('fait', 'pas_de_reponse') then
    raise exception 'Résultat inconnu : %', p_resultat;
  end if;
  update public.rdv_funnel_leads
     set a_rappeler_resultat = p_resultat,
         a_rappeler_traite_at = case when p_resultat = 'fait' then now() else null end,
         updated_at = now()
   where id = p_id
     and (a_rappeler_closer_id = v_uid or (select get_user_role()) = 'ceo')
  returning a_rappeler_crm_lead_id into v_lead;
  if not found then
    raise exception 'Rappel introuvable ou attribué à un autre closer';
  end if;
  if p_resultat = 'pas_de_reponse' then
    insert into public.rdv_postconf_rappels (rdv_lead_id, auteur_id, statut) values (p_id, v_uid, 'pas_de_reponse');
    if v_lead is not null then
      select full_name into v_auteur from public.profiles where id = v_uid;
      insert into public.lead_activities (lead_id, user_id, action, new_value, note)
      values (v_lead, v_uid, 'rappel_postconf', 'pas_de_reponse',
              'Rappel post-conférence par ' || coalesce(v_auteur, 'un closer') || ' : Pas de réponse');
    end if;
  end if;
end $$;
grant execute on function public.rdv_postconf_a_rappeler_traiter(uuid, text) to authenticated;

-- 3. Listes ─────────────────────────────────────────────────────────────────
create or replace function public.rdv_postconf_a_rappeler_liste()
returns setof jsonb language sql stable security definer set search_path to 'public' as $$
  select jsonb_build_object(
           'id', f.id, 'prenom', f.first_name, 'nom', f.last_name, 'telephone', f.phone, 'email', f.email,
           'parcours', f.parcours, 'created_at', f.created_at, 'derniere_activite_at', f.derniere_activite_at,
           'etape', f.etape, 'reponses', f.reponses, 'a_rappeler_at', f.a_rappeler_at,
           'closer_nom', p.full_name, 'contact_id', ld.contact_id,
           'historique', public._rdv_postconf_historique(f.id))
    from public.rdv_funnel_leads f
    left join public.profiles p on p.id = f.a_rappeler_closer_id
    left join public.leads ld on ld.id = f.a_rappeler_crm_lead_id
   where f.a_rappeler_at is not null and f.a_rappeler_traite_at is null
     and (f.a_rappeler_closer_id = (select auth.uid()) or (select get_user_role()) = 'ceo')
   order by f.a_rappeler_at;
$$;
grant execute on function public.rdv_postconf_a_rappeler_liste() to authenticated;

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
     and f.a_rappeler_at >= now() - make_interval(days => least(greatest(coalesce(p_jours, 14), 1), 90))
     and (f.a_rappeler_closer_id = (select auth.uid()) or (select get_user_role()) = 'ceo')
   order by f.a_rappeler_at desc
   limit 300;
$$;
revoke all on function public.rdv_postconf_rappels_traites(int) from public, anon;
grant execute on function public.rdv_postconf_rappels_traites(int) to authenticated;

-- Encadré « Formulaire post-conférence » (fiche lead, call, fiche contact) : + les rappels
create or replace function public.rdv_postconf_fiche(p_email text, p_telephone text)
returns jsonb language sql stable security definer set search_path to 'public' as $$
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
                          order by question_index, answered_at desc) a), '{}'::jsonb) end,
             'historique', public._rdv_postconf_historique(f.id))
      from public.rdv_funnel_leads f
     where (p_email is not null and btrim(p_email) <> '' and lower(f.email) = lower(btrim(p_email)))
        or (p_telephone is not null and btrim(p_telephone) <> '' and f.phone = btrim(p_telephone))
     order by f.created_at desc
     limit 1) end;
$$;
grant execute on function public.rdv_postconf_fiche(text, text) to authenticated;
