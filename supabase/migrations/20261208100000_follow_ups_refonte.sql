-- ─────────────────────────────────────────────────────────────────────────
-- Refonte des follow-up (08/12/2026, demande de Hassan, recommandations validées).
--
-- Avant : 4 façons de faire un follow-up (lead d'un setter, call d'un closer,
-- « suivi sans RDV », rappel post-conférence), rangées à 3 endroits, avec une
-- date seule qu'on remplaçait à chaque report. L'issue écrasait le résultat du
-- call : 19 calls tenus étaient passés « No show » parce que le prospect ne
-- répondait pas au follow-up.
--
-- Maintenant : un follow-up = une ligne de public.follow_ups (date ET heure).
--   - À l'heure prévue, on fait le compte rendu : issue obligatoire. « Pas de
--     réponse » et « Nouveau follow-up » demandent la date et l'heure du suivant,
--     qui devient une nouvelle ligne (precedent_id, rang = 2ᵉ, 3ᵉ follow-up…).
--   - Le call d'origine garde son résultat « Follow up » ; seule une issue
--     définitive (Closé, Pas closé, Pas intéressé) le met à jour. Un call tenu ne
--     peut plus repasser « No show » ni « Planifié ».
--   - Un seul follow-up ouvert par personne.
--   - 3 « Pas de réponse » d'affilée : le CEO est prévenu.
--   - Rappels : notification le matin (8 h) et 15 minutes avant l'heure.
-- Les colonnes leads.follow_up_le / follow_up_motif et calls.follow_up_le restent
-- tenues à jour (copie du follow-up ouvert) pour les écrans et fonctions qui les
-- lisent. La table suivis_closer n'est plus écrite (reprise ci-dessous).
-- ─────────────────────────────────────────────────────────────────────────

-- 1. Table ──────────────────────────────────────────────────────────────────
create table if not exists public.follow_ups (
  id uuid primary key default gen_random_uuid(),
  contact_id uuid references public.contacts(id) on delete set null,
  lead_id uuid references public.leads(id) on delete set null,
  call_id uuid references public.calls(id) on delete set null,
  origine text not null check (origine in ('lead', 'call', 'suivi', 'postconf')),
  responsable_id uuid not null references public.profiles(id),
  prevu_le timestamptz,                               -- null : « à dater » (anciens calls)
  heure_precisee boolean not null default true,       -- false : reprise, heure inconnue (10 h)
  motif text,
  note text,
  statut text not null default 'a_faire' check (statut in ('a_faire', 'fait', 'annule')),
  issue text check (issue in ('close', 'non_close', 'pas_interesse', 'pas_de_reponse', 'nouveau_follow_up',
                              'rdv_pris', 'inscrit_conference', 'remplace', 'autre')),
  compte_rendu text,
  fait_le timestamptz,
  fait_par uuid references public.profiles(id),
  precedent_id uuid references public.follow_ups(id) on delete set null,
  rang integer not null default 1,
  nom text,
  telephone text,
  rappel_envoye_le timestamptz,
  cree_le timestamptz not null default now(),
  cree_par uuid references public.profiles(id),
  personne text generated always as (
    coalesce(contact_id::text, 'lead:' || lead_id::text, 'tel:' || telephone, 'fu:' || id::text)) stored,
  constraint follow_ups_issue_si_fini check ((statut = 'a_faire') = (fait_le is null))
);

create unique index if not exists follow_ups_un_ouvert_par_personne on public.follow_ups (personne) where statut = 'a_faire';
create index if not exists follow_ups_responsable_idx on public.follow_ups (responsable_id, prevu_le) where statut = 'a_faire';
create index if not exists follow_ups_prevu_idx on public.follow_ups (prevu_le) where statut = 'a_faire';
create index if not exists follow_ups_contact_idx on public.follow_ups (contact_id);
create index if not exists follow_ups_lead_idx on public.follow_ups (lead_id);
create index if not exists follow_ups_call_idx on public.follow_ups (call_id);

alter table public.follow_ups enable row level security;
drop policy if exists follow_ups_select on public.follow_ups;
create policy follow_ups_select on public.follow_ups for select using (
  responsable_id = (select auth.uid())
  or cree_par = (select auth.uid())
  or (select public.get_user_role()) = 'ceo'
  or call_id in (select c.id from public.calls c where c.assigned_to = (select auth.uid()))
  or lead_id in (select l.id from public.leads l where l.assigned_to = (select auth.uid()) or l.apporteur_id = (select auth.uid()))
);
-- Pas d'écriture directe : tout passe par les fonctions ci-dessous.

alter table public.rdv_postconf_rappels
  add column if not exists follow_up_id uuid references public.follow_ups(id) on delete set null;

-- 2. Outils internes ────────────────────────────────────────────────────────
create or replace function public._fu_quand(p_le date, p_heure time)
returns timestamptz language sql immutable set search_path to 'public' as $$
  select ((p_le + coalesce(p_heure, time '10:00'))::timestamp at time zone 'Europe/Paris')
$$;

create or replace function public._fu_texte_quand(p_prevu timestamptz, p_precise boolean)
returns text language sql stable set search_path to 'public' as $$
  select case when p_prevu is null then 'date à fixer'
              when p_precise then to_char(p_prevu at time zone 'Europe/Paris', 'DD/MM/YYYY "à" HH24"h"MI')
              else to_char(p_prevu at time zone 'Europe/Paris', 'DD/MM/YYYY') end
$$;

create or replace function public._fu_nom(f public.follow_ups)
returns text language sql stable security definer set search_path to 'public' as $$
  select coalesce(
    (select nullif(btrim(c.full_name), '') from public.contacts c where c.id = f.contact_id),
    (select nullif(btrim(l.raw_full_name), '') from public.leads l where l.id = f.lead_id),
    (select nullif(btrim(cl.raw_full_name), '') from public.calls cl where cl.id = f.call_id),
    nullif(btrim(f.nom), ''), 'un prospect')
$$;

create or replace function public._fu_lien(f public.follow_ups)
returns text language sql stable security definer set search_path to 'public' as $$
  select case when f.origine = 'lead' then
           case when (select role from public.profiles where id = f.responsable_id) = 'apporteur' then '/my-space/leads' else '/leads' end
           || '?q=' || replace(coalesce(
                (select l.raw_phone from public.leads l where l.id = f.lead_id),
                (select c.phone_normalized from public.contacts c where c.id = f.contact_id), f.telephone, ''), '+', '%2B')
         else '/calls?onglet=mes_follow_up' end
$$;

-- Copie du follow-up ouvert dans leads / calls (écrans et fonctions existants).
create or replace function public._fu_miroirs(p_lead uuid, p_call uuid)
returns void language plpgsql security definer set search_path to 'public' as $$
declare
  o public.follow_ups;
  v_personne text;
begin
  if p_call is not null then
    select * into o from public.follow_ups where call_id = p_call and statut = 'a_faire' limit 1;
    update public.calls
       set follow_up_le = case when o.id is null then follow_up_le else (o.prevu_le at time zone 'Europe/Paris')::date end
     where id = p_call and status = 'follow_up'
       and follow_up_le is distinct from case when o.id is null then follow_up_le else (o.prevu_le at time zone 'Europe/Paris')::date end;
  end if;
  if p_lead is not null then
    select coalesce(l.contact_id::text, 'lead:' || l.id::text) into v_personne from public.leads l where l.id = p_lead;
    select * into o from public.follow_ups where personne = v_personne and statut = 'a_faire' limit 1;
    if o.id is not null and o.prevu_le is not null then
      update public.leads
         set follow_up_le = (o.prevu_le at time zone 'Europe/Paris')::date,
             follow_up_motif = coalesce(o.motif, follow_up_motif)
       where id = p_lead and status = 'follow_up'
         and (follow_up_le is distinct from (o.prevu_le at time zone 'Europe/Paris')::date
              or follow_up_motif is distinct from coalesce(o.motif, follow_up_motif));
    end if;
  end if;
end $$;

-- Crée un follow-up (un seul ouvert par personne).
--   S'il en existe déjà un : on le remplace s'il est à la même personne de l'équipe,
--   s'il vient d'un lead de setter, ou si c'est le CEO qui agit (l'ancien responsable
--   est prévenu) ; sinon on refuse avec le nom de celui qui le suit.
create or replace function public._fu_planifier(
  p_origine text, p_responsable uuid, p_lead uuid, p_contact uuid, p_call uuid,
  p_prevu timestamptz, p_precise boolean, p_motif text, p_note text,
  p_nom text, p_telephone text, p_auteur uuid, p_precedent uuid default null)
returns uuid language plpgsql security definer set search_path to 'public' as $$
declare
  v_contact uuid := p_contact;
  v_lead uuid := p_lead;
  v_personne text;
  o public.follow_ups;
  v_id uuid := gen_random_uuid();
  v_rang integer;
  v_precedent uuid := p_precedent;
  v_auteur_ceo boolean := coalesce((select role = 'ceo' from public.profiles where id = p_auteur), false);
  v_qui text;
  v_nouveau text;
  v_nom text;
begin
  if p_call is not null then
    select coalesce(v_contact, c.contact_id), coalesce(v_lead, c.lead_id) into v_contact, v_lead from public.calls c where c.id = p_call;
  end if;
  if v_lead is not null and v_contact is null then
    select l.contact_id into v_contact from public.leads l where l.id = v_lead;
  end if;
  v_personne := coalesce(v_contact::text, 'lead:' || v_lead::text, 'tel:' || nullif(btrim(p_telephone), ''), 'fu:' || v_id::text);

  select * into o from public.follow_ups where personne = v_personne and statut = 'a_faire' for update;
  if o.id is not null then
    if not (o.responsable_id = p_responsable or o.origine = 'lead' or v_auteur_ceo) then
      select full_name into v_qui from public.profiles where id = o.responsable_id;
      raise exception '% suit déjà cette personne en follow-up (prévu le %) : c''est à cette personne de faire son compte rendu.',
        coalesce(v_qui, 'Quelqu''un'), public._fu_texte_quand(o.prevu_le, o.heure_precisee) using errcode = 'P0001';
    end if;
    select full_name into v_nouveau from public.profiles where id = p_responsable;
    update public.follow_ups
       set statut = 'annule', issue = 'remplace', fait_le = now(), fait_par = p_auteur,
           compte_rendu = 'Remplacé par un nouveau follow-up' ||
             case when o.responsable_id <> p_responsable then ' de ' || coalesce(v_nouveau, 'un autre membre') else '' end
     where id = o.id;
    v_precedent := coalesce(v_precedent, o.id);
    if o.responsable_id <> p_responsable and o.responsable_id <> p_auteur then
      v_nom := public._fu_nom(o);
      insert into public.notifications (user_id, type, title, body, link, metadata)
      values (o.responsable_id, 'follow_up_repris', 'Follow-up repris : ' || v_nom,
              coalesce(v_nouveau, 'Un membre de l''équipe') || ' reprend le follow-up de ' || v_nom
              || ' (le tien était prévu le ' || public._fu_texte_quand(o.prevu_le, o.heure_precisee) || ').',
              null, jsonb_build_object('follow_up_id', o.id));
    end if;
  end if;

  select 1 + count(*) into v_rang from public.follow_ups where personne = v_personne and statut = 'fait';

  insert into public.follow_ups (id, contact_id, lead_id, call_id, origine, responsable_id, prevu_le, heure_precisee,
                                 motif, note, precedent_id, rang, nom, telephone, cree_par)
  values (v_id, v_contact, v_lead, p_call, p_origine, p_responsable, p_prevu, coalesce(p_precise, true),
          nullif(btrim(p_motif), ''), nullif(btrim(p_note), ''), v_precedent, v_rang,
          nullif(btrim(p_nom), ''), nullif(btrim(p_telephone), ''), p_auteur);

  perform public._fu_miroirs(v_lead, p_call);
  return v_id;
end $$;

-- Issue → statut du call / du lead
create or replace function public._fu_statut_call(p_issue text)
returns text language sql immutable as $$
  select case p_issue when 'close' then 'close' when 'non_close' then 'non_close' when 'pas_interesse' then 'pas_interesse' end
$$;
create or replace function public._fu_statut_lead(p_issue text)
returns text language sql immutable as $$
  select case p_issue when 'close' then 'close' when 'non_close' then 'pas_qualifie' when 'pas_interesse' then 'pas_qualifie'
                      when 'rdv_pris' then 'call_booke' when 'inscrit_conference' then 'inscrit_conference' end
$$;
-- Statut posé à la main → issue du follow-up refermé
create or replace function public._fu_issue_depuis_statut(p_statut text)
returns text language sql immutable as $$
  select case
    when p_statut = 'close' then 'close'
    when p_statut = 'non_close' then 'non_close'
    when p_statut in ('pas_interesse', 'pas_qualifie', 'perdu', 'perdu_definitif', 'faux_numero') then 'pas_interesse'
    when p_statut = 'call_booke' then 'rdv_pris'
    when p_statut = 'inscrit_conference' then 'inscrit_conference'
    when p_statut in ('pas_de_reponse', 'pas_de_reponse_post_conference', 'a_relancer', 'rappel_demande') then 'pas_de_reponse'
    else 'autre' end
$$;

create or replace function public._fu_issues_permises(p_origine text)
returns text[] language sql immutable as $$
  select case p_origine
    when 'call' then array['close', 'non_close', 'pas_interesse', 'pas_de_reponse', 'nouveau_follow_up']
    when 'lead' then array['rdv_pris', 'inscrit_conference', 'pas_interesse', 'pas_de_reponse', 'nouveau_follow_up']
    else array['close', 'non_close', 'pas_interesse', 'rdv_pris', 'pas_de_reponse', 'nouveau_follow_up'] end
$$;

create or replace function public._fu_libelle_issue(p_issue text)
returns text language sql immutable as $$
  select case p_issue
    when 'close' then 'Closé' when 'non_close' then 'Pas closé' when 'pas_interesse' then 'Pas intéressé'
    when 'pas_de_reponse' then 'Pas de réponse' when 'nouveau_follow_up' then 'Nouveau follow-up'
    when 'rdv_pris' then 'RDV pris' when 'inscrit_conference' then 'Inscrit à la conférence'
    when 'remplace' then 'Remplacé' else 'Autre' end
$$;

-- 3. Compte rendu ───────────────────────────────────────────────────────────
create or replace function public.compte_rendu_follow_up(
  p_id uuid, p_issue text, p_note text default null,
  p_le date default null, p_heure time default null, p_motif text default null)
returns uuid language plpgsql security definer set search_path to 'public' as $$
declare
  v_uid uuid := auth.uid();
  v_role text := coalesce(public.get_user_role(), '');
  f public.follow_ups;
  v_suite boolean := p_issue in ('pas_de_reponse', 'nouveau_follow_up');
  v_prevu timestamptz;
  v_nouveau uuid;
  v_statut text;
  v_ancien text;
  v_nb integer;
  v_daffilee integer := 0;
  r record;
  v_texte text;
  v_nom text;
begin
  if v_uid is null then raise exception 'Connexion requise'; end if;
  select * into f from public.follow_ups where id = p_id for update;
  if not found then raise exception 'Follow-up introuvable'; end if;
  if f.statut <> 'a_faire' then raise exception 'Ce follow-up a déjà son compte rendu.'; end if;
  if not (f.responsable_id = v_uid or v_role = 'ceo') then
    raise exception 'Seule la personne qui suit ce follow-up peut faire son compte rendu.' using errcode = '42501';
  end if;
  if p_issue is null or not (p_issue = any (public._fu_issues_permises(f.origine))) then
    raise exception 'Issue non prévue pour ce follow-up.';
  end if;
  if v_suite then
    if p_le is null then raise exception 'Choisis la date et l''heure du prochain follow-up.'; end if;
    v_prevu := public._fu_quand(p_le, p_heure);
    if v_prevu < now() - interval '5 minutes' then raise exception 'Choisis une date et une heure à venir.'; end if;
  end if;

  update public.follow_ups
     set statut = 'fait', issue = p_issue, compte_rendu = nullif(btrim(p_note), ''), fait_le = now(), fait_par = v_uid
   where id = f.id;

  if v_suite then
    v_nouveau := public._fu_planifier(f.origine, f.responsable_id, f.lead_id, f.contact_id, f.call_id,
                                      v_prevu, p_heure is not null, coalesce(nullif(btrim(p_motif), ''), f.motif), null,
                                      f.nom, f.telephone, v_uid, f.id);

    -- 3 « Pas de réponse » d'affilée : le CEO est prévenu (une fois par série)
    if p_issue = 'pas_de_reponse' then
      for r in select issue from public.follow_ups where personne = f.personne and statut = 'fait' order by fait_le desc loop
        exit when r.issue is distinct from 'pas_de_reponse';
        v_daffilee := v_daffilee + 1;
      end loop;
      if v_daffilee = 3 then
        v_nom := public._fu_nom(f);
        insert into public.notifications (user_id, type, title, body, link, metadata)
        select p.id, 'follow_up_sans_reponse', '3 follow-up sans réponse : ' || v_nom,
               coalesce((select full_name from public.profiles where id = f.responsable_id), 'Le responsable')
               || ' a relancé 3 fois sans réponse. Prochain essai le ' || public._fu_texte_quand(v_prevu, p_heure is not null) || '.',
               public._fu_lien(f), jsonb_build_object('follow_up_id', v_nouveau)
          from public.profiles p
         where p.role = 'ceo' and coalesce(p.is_active, true) and p.id <> v_uid;
      end if;
    end if;
    return v_nouveau;
  end if;

  -- Issue définitive : le call d'origine prend son résultat, le lead aussi
  select count(*) into v_nb from public.follow_ups where personne = f.personne and statut = 'fait' and issue <> 'remplace';
  v_texte := 'Après ' || v_nb || ' follow-up' || coalesce(' — ' || nullif(btrim(p_note), ''), '');

  if f.call_id is not null then
    v_statut := public._fu_statut_call(p_issue);
    select status into v_ancien from public.calls where id = f.call_id;
    if v_statut is not null and v_ancien = 'follow_up' then
      update public.calls set status = v_statut, follow_up_le = null, updated_at = now() where id = f.call_id;
      insert into public.call_activities (call_id, user_id, action, old_value, new_value, note)
      values (f.call_id, v_uid, 'status_change', 'follow_up', v_statut, v_texte);
    end if;
  end if;

  if f.lead_id is not null then
    v_statut := public._fu_statut_lead(p_issue);
    select status into v_ancien from public.leads where id = f.lead_id;
    if v_statut is not null and v_ancien = 'follow_up' then
      begin
        update public.leads set status = v_statut, updated_at = now() where id = f.lead_id;
        insert into public.lead_activities (lead_id, user_id, action, old_value, new_value, note)
        values (f.lead_id, v_uid, 'status_change', 'follow_up', v_statut,
                'Compte rendu du follow-up : ' || public._fu_libelle_issue(p_issue) || ' · ' || v_texte);
      exception when others then
        null; -- statut refusé pour ce rôle (ex. setter DM) : le compte rendu reste enregistré
      end;
    end if;
  end if;
  return null;
end $$;

-- Date d'un follow-up « à dater » (anciens calls) ou heure d'une reprise.
create or replace function public.dater_follow_up(p_id uuid, p_le date, p_heure time)
returns void language plpgsql security definer set search_path to 'public' as $$
declare
  v_uid uuid := auth.uid();
  f public.follow_ups;
  v_prevu timestamptz;
begin
  if v_uid is null then raise exception 'Connexion requise'; end if;
  select * into f from public.follow_ups where id = p_id for update;
  if not found or f.statut <> 'a_faire' then raise exception 'Follow-up introuvable'; end if;
  if not (f.responsable_id = v_uid or f.cree_par = v_uid or public.get_user_role() = 'ceo') then
    raise exception 'Seule la personne qui suit ce follow-up peut le dater.' using errcode = '42501';
  end if;
  if f.prevu_le is not null and f.heure_precisee then
    raise exception 'Ce follow-up a déjà sa date : pour le déplacer, fais son compte rendu (« Nouveau follow-up »).';
  end if;
  if p_le is null or p_heure is null then raise exception 'Choisis la date et l''heure.'; end if;
  v_prevu := public._fu_quand(p_le, p_heure);
  if v_prevu < now() - interval '5 minutes' then raise exception 'Choisis une date et une heure à venir.'; end if;
  update public.follow_ups set prevu_le = v_prevu, heure_precisee = true, rappel_envoye_le = null where id = f.id;
  perform public._fu_miroirs(f.lead_id, f.call_id);
end $$;

-- 4. Entrées : lead (setter), call (closer), suivi sans RDV ────────────────
drop function if exists public.mettre_en_follow_up(uuid, date, text, text);
create or replace function public.mettre_en_follow_up(p_lead_id uuid, p_le date, p_motif text, p_note text default null, p_heure time default null)
returns void language plpgsql security definer set search_path to 'public' as $$
declare
  v_uid uuid := auth.uid();
  v_role text := coalesce(public.get_user_role(), '');
  l record;
  v_prevu timestamptz;
  o public.follow_ups;
  v_texte text;
begin
  if v_uid is null then raise exception 'Connexion requise'; end if;
  if p_le is null then raise exception 'Choisis la date et l''heure du follow-up.'; end if;
  v_prevu := public._fu_quand(p_le, p_heure);
  if v_prevu < now() - interval '5 minutes' and p_le < (now() at time zone 'Europe/Paris')::date then
    raise exception 'Choisis une date de relance à partir d''aujourd''hui.';
  end if;
  select id, status, assigned_to, apporteur_id, contact_id, follow_up_le into l from public.leads where id = p_lead_id for update;
  if not found then raise exception 'Lead introuvable'; end if;
  if not (v_role = 'ceo' or l.assigned_to = v_uid or (l.apporteur_id = v_uid and l.assigned_to is null)) then
    raise exception 'Seule la personne qui suit ce lead peut le mettre en follow-up.' using errcode = '42501';
  end if;

  -- Un follow-up est déjà en cours : c'est un nouveau rendez-vous de relance (compte rendu)
  select * into o from public.follow_ups
   where personne = coalesce(l.contact_id::text, 'lead:' || l.id::text) and statut = 'a_faire';
  if o.id is not null and o.origine = 'lead' and (o.responsable_id = v_uid or v_role = 'ceo') then
    perform public.compte_rendu_follow_up(o.id, 'nouveau_follow_up', p_note, p_le, p_heure, p_motif);
    return;
  end if;

  perform public._fu_planifier('lead', coalesce(l.assigned_to, v_uid), l.id, l.contact_id, null,
                               v_prevu, p_heure is not null, p_motif, p_note, null, null, v_uid);

  update public.leads
     set status = 'follow_up', follow_up_le = p_le, follow_up_motif = nullif(btrim(p_motif), ''), updated_at = now()
   where id = p_lead_id;

  if l.status is distinct from 'follow_up' then
    v_texte := 'Follow-up le ' || public._fu_texte_quand(v_prevu, p_heure is not null)
               || coalesce(' · ' || nullif(btrim(p_motif), ''), '') || coalesce(' — ' || nullif(btrim(p_note), ''), '');
    insert into public.lead_activities (lead_id, user_id, action, old_value, new_value, note)
    values (p_lead_id, v_uid, 'status_change', l.status, 'follow_up', v_texte);
  end if;
end $$;

create or replace function public.mettre_call_en_follow_up(p_call_id uuid, p_le date, p_heure time, p_motif text default null, p_note text default null)
returns uuid language plpgsql security definer set search_path to 'public' as $$
declare
  v_uid uuid := auth.uid();
  v_role text := coalesce(public.get_user_role(), '');
  c record;
  v_prevu timestamptz;
  o public.follow_ups;
  v_id uuid;
begin
  if v_uid is null then raise exception 'Connexion requise'; end if;
  select id, status, assigned_to, contact_id, lead_id, raw_full_name, raw_phone into c from public.calls where id = p_call_id for update;
  if not found then raise exception 'Call introuvable'; end if;
  if not (c.assigned_to = v_uid or v_role = 'ceo') then
    raise exception 'Seul le closer du call peut le mettre en follow-up.' using errcode = '42501';
  end if;
  if c.status in ('planifie', 'annule') then
    raise exception 'Le call doit avoir eu lieu pour passer en follow-up.';
  end if;
  if p_le is null or p_heure is null then raise exception 'Choisis la date et l''heure du follow-up.'; end if;
  v_prevu := public._fu_quand(p_le, p_heure);
  if v_prevu < now() - interval '5 minutes' then raise exception 'Choisis une date et une heure à venir.'; end if;

  select * into o from public.follow_ups where call_id = p_call_id and statut = 'a_faire';
  if o.id is not null then
    if o.prevu_le is null or not o.heure_precisee then
      perform public.dater_follow_up(o.id, p_le, p_heure);
      return o.id;
    end if;
    return public.compte_rendu_follow_up(o.id, 'nouveau_follow_up', p_note, p_le, p_heure, p_motif);
  end if;

  v_id := public._fu_planifier('call', coalesce(c.assigned_to, v_uid), c.lead_id, c.contact_id, c.id,
                               v_prevu, true, p_motif, p_note, c.raw_full_name, c.raw_phone, v_uid);
  if c.status <> 'follow_up' then
    update public.calls set status = 'follow_up', follow_up_le = p_le, updated_at = now() where id = p_call_id;
    insert into public.call_activities (call_id, user_id, action, old_value, new_value, note)
    values (p_call_id, v_uid, 'status_change', c.status, 'follow_up',
            'Follow-up le ' || public._fu_texte_quand(v_prevu, true) || coalesce(' · ' || nullif(btrim(p_motif), ''), ''));
  end if;
  return v_id;
end $$;

drop function if exists public.ajouter_suivi_closer(uuid, date, text);
create or replace function public.ajouter_suivi_closer(p_lead_id uuid, p_le date, p_note text default null, p_heure time default null)
returns uuid language plpgsql security definer set search_path to 'public' as $$
declare
  v_uid uuid := auth.uid();
  v_role text := coalesce(public.get_user_role(), '');
  l record;
  v_id uuid;
  v_nom text;
  v_closer text;
  v_prevu timestamptz;
  v_avait boolean;
begin
  if v_uid is null then raise exception 'Connexion requise'; end if;
  if v_role not in ('ceo', 'collaborateur') then
    raise exception 'Réservé à l''équipe.' using errcode = '42501';
  end if;
  if p_le is null then raise exception 'Choisis la date et l''heure du follow-up.'; end if;
  v_prevu := public._fu_quand(p_le, p_heure);
  if v_prevu < now() - interval '5 minutes' and p_le < (now() at time zone 'Europe/Paris')::date then
    raise exception 'Choisis une date de relance à partir d''aujourd''hui.';
  end if;
  select ld.id, ld.contact_id, ld.assigned_to, ld.raw_full_name, ld.raw_phone into l from public.leads ld where ld.id = p_lead_id;
  if not found then raise exception 'Lead introuvable'; end if;

  select exists (select 1 from public.follow_ups where personne = coalesce(l.contact_id::text, 'lead:' || l.id::text)
                  and statut = 'a_faire' and responsable_id = l.assigned_to) into v_avait;

  v_id := public._fu_planifier('suivi', v_uid, l.id, l.contact_id, null, v_prevu, p_heure is not null,
                               null, p_note, l.raw_full_name, l.raw_phone, v_uid);

  select full_name into v_closer from public.profiles where id = v_uid;
  insert into public.lead_activities (lead_id, user_id, action, new_value, note)
  values (l.id, v_uid, 'suivi_closer', to_char(p_le, 'YYYY-MM-DD'),
          'Ajouté aux follow-up de ' || coalesce(v_closer, 'un closer') || ' pour le ' || public._fu_texte_quand(v_prevu, p_heure is not null)
          || coalesce(' — ' || nullif(btrim(p_note), ''), ''));

  -- le setter qui suivait le lead est prévenu (s'il n'a pas déjà reçu « Follow-up repris »)
  if l.assigned_to is not null and l.assigned_to <> v_uid and not v_avait then
    select coalesce(nullif(btrim(c.full_name), ''), l.raw_full_name, 'un lead') into v_nom
      from (select 1) x left join public.contacts c on c.id = l.contact_id;
    insert into public.notifications (user_id, type, title, body, link, metadata)
    values (l.assigned_to, 'suivi_closer', 'Lead suivi par un closer : ' || v_nom,
            coalesce(v_closer, 'Un closer') || ' le recontacte le ' || public._fu_texte_quand(v_prevu, p_heure is not null) || '.',
            null, jsonb_build_object('lead_id', l.id, 'follow_up_id', v_id));
  end if;
  return v_id;
end $$;

-- 5. Triggers : statuts posés ailleurs (fenêtres, moteur d'agenda, recyclage…) ──
create or replace function public.tg_calls_follow_up_avant()
returns trigger language plpgsql set search_path to 'public' as $$
begin
  if old.status = 'follow_up' and new.status in ('no_show', 'planifie') then
    raise exception 'Ce call a eu lieu : il ne peut pas repasser en « %». Fais le compte rendu du follow-up.',
      case new.status when 'no_show' then 'No show ' else 'Planifié ' end using errcode = 'P0001';
  end if;
  return new;
end $$;

create or replace function public.tg_calls_follow_up_apres()
returns trigger language plpgsql security definer set search_path to 'public' as $$
declare
  v_personne text;
  v_uid uuid := auth.uid();
begin
  -- Le call passe « Follow up » sans passer par la fenêtre : un follow-up est créé
  if new.status = 'follow_up' and (tg_op = 'INSERT' or old.status is distinct from 'follow_up')
     and not exists (select 1 from public.follow_ups where call_id = new.id and statut = 'a_faire') then
    v_personne := coalesce(new.contact_id::text, 'lead:' || new.lead_id::text);
    if v_personne is null or not exists (select 1 from public.follow_ups where personne = v_personne and statut = 'a_faire' and origine <> 'lead') then
      perform public._fu_planifier('call', coalesce(new.assigned_to, v_uid, (select id from public.profiles where role = 'ceo' order by created_at limit 1)),
                                   new.lead_id, new.contact_id, new.id,
                                   case when new.follow_up_le is not null then public._fu_quand(new.follow_up_le, null) end,
                                   false, null, null, new.raw_full_name, new.raw_phone, coalesce(v_uid, new.assigned_to));
    end if;
  end if;

  -- Le call quitte « Follow up » : son follow-up ouvert se referme
  if tg_op = 'UPDATE' and old.status = 'follow_up' and new.status is distinct from 'follow_up' then
    update public.follow_ups
       set statut = 'fait', issue = public._fu_issue_depuis_statut(new.status), fait_le = now(), fait_par = v_uid,
           compte_rendu = 'Call passé en « ' || new.status || ' »'
     where call_id = new.id and statut = 'a_faire';
  end if;
  return null;
end $$;

drop trigger if exists trg_calls_follow_up_avant on public.calls;
create trigger trg_calls_follow_up_avant before update of status on public.calls
  for each row execute function public.tg_calls_follow_up_avant();
drop trigger if exists trg_calls_follow_up_apres on public.calls;
create trigger trg_calls_follow_up_apres after insert or update of status on public.calls
  for each row execute function public.tg_calls_follow_up_apres();

create or replace function public.tg_leads_follow_up_apres()
returns trigger language plpgsql security definer set search_path to 'public' as $$
declare
  v_uid uuid := auth.uid();
  v_personne text := coalesce(new.contact_id::text, 'lead:' || new.id::text);
begin
  if new.status = 'follow_up' and old.status is distinct from 'follow_up'
     and not exists (select 1 from public.follow_ups where personne = v_personne and statut = 'a_faire') then
    perform public._fu_planifier('lead',
      coalesce(new.assigned_to, new.apporteur_id, v_uid, (select id from public.profiles where role = 'ceo' order by created_at limit 1)),
      new.id, new.contact_id, null, public._fu_quand(new.follow_up_le, null), false,
      new.follow_up_motif, null, new.raw_full_name, new.raw_phone, coalesce(v_uid, new.assigned_to));
  end if;

  if old.status = 'follow_up' and new.status is distinct from 'follow_up' then
    update public.follow_ups
       set statut = 'fait', issue = public._fu_issue_depuis_statut(new.status), fait_le = now(), fait_par = v_uid,
           compte_rendu = 'Lead passé en « ' || new.status || ' »'
     where lead_id = new.id and origine = 'lead' and statut = 'a_faire';
  end if;
  return null;
end $$;

drop trigger if exists trg_leads_follow_up_apres on public.leads;
create trigger trg_leads_follow_up_apres after update of status on public.leads
  for each row execute function public.tg_leads_follow_up_apres();

-- 6. Rappels ────────────────────────────────────────────────────────────────
create or replace function public.notifier_follow_ups()
returns integer language plpgsql security definer set search_path to 'public' as $$
declare
  v_jour date := (now() at time zone 'Europe/Paris')::date;
  v_n integer := 0;
  v_k integer;
begin
  -- Le matin : les follow-up du jour
  insert into public.notifications (user_id, type, title, body, link, metadata)
  select f.responsable_id, 'follow_up_jour',
         'Follow-up aujourd''hui : ' || public._fu_nom(f),
         case when f.heure_precisee then 'À ' || to_char(f.prevu_le at time zone 'Europe/Paris', 'HH24"h"MI') else 'Heure à préciser' end
         || coalesce(' · ' || f.motif, '') || '.',
         public._fu_lien(f), jsonb_build_object('follow_up_id', f.id, 'lead_id', f.lead_id, 'call_id', f.call_id, 'jour', v_jour)
    from public.follow_ups f
   where f.statut = 'a_faire' and (f.prevu_le at time zone 'Europe/Paris')::date = v_jour
     and not exists (select 1 from public.notifications n where n.type = 'follow_up_jour'
                      and n.metadata->>'follow_up_id' = f.id::text and n.metadata->>'jour' = v_jour::text);
  get diagnostics v_k = row_count; v_n := v_n + v_k;

  -- 7 jours de retard : le CEO est prévenu (une fois)
  insert into public.notifications (user_id, type, title, body, link, metadata)
  select p.id, 'follow_up_retard',
         'Follow-up en retard de 7 jours : ' || public._fu_nom(f),
         'Prévu le ' || public._fu_texte_quand(f.prevu_le, f.heure_precisee) || ' chez '
         || coalesce((select full_name from public.profiles where id = f.responsable_id), '?') || ', sans compte rendu.',
         public._fu_lien(f), jsonb_build_object('follow_up_id', f.id)
    from public.follow_ups f cross join public.profiles p
   where p.role = 'ceo' and coalesce(p.is_active, true) and f.statut = 'a_faire'
     and (f.prevu_le at time zone 'Europe/Paris')::date <= v_jour - 7
     and not exists (select 1 from public.notifications n where n.type = 'follow_up_retard'
                      and n.metadata->>'follow_up_id' = f.id::text and n.user_id = p.id);
  get diagnostics v_k = row_count; v_n := v_n + v_k;
  return v_n;
end $$;
revoke all on function public.notifier_follow_ups() from public, anon, authenticated;

-- 15 minutes avant l'heure (tâche toutes les 5 minutes)
create or replace function public.notifier_follow_ups_imminents()
returns integer language plpgsql security definer set search_path to 'public' as $$
declare
  v_n integer;
begin
  with a as (
    update public.follow_ups f set rappel_envoye_le = now()
     where f.statut = 'a_faire' and f.heure_precisee and f.rappel_envoye_le is null
       and f.prevu_le <= now() + interval '15 minutes' and f.prevu_le > now() - interval '10 minutes'
    returning f.*
  )
  insert into public.notifications (user_id, type, title, body, link, metadata)
  select f.responsable_id, 'follow_up_imminent',
         'Follow-up à ' || to_char(f.prevu_le at time zone 'Europe/Paris', 'HH24"h"MI') || ' : ' || public._fu_nom(f),
         coalesce(f.motif || '. ', '') || 'Pense à faire le compte rendu après l''appel.',
         public._fu_lien(f), jsonb_build_object('follow_up_id', f.id)
    from a join public.follow_ups f on f.id = a.id;
  get diagnostics v_n = row_count;
  return v_n;
end $$;
revoke all on function public.notifier_follow_ups_imminents() from public, anon, authenticated;

-- 7. Rappel post-conférence passé en « Follow up » ───────────────────────────
drop function if exists public.rdv_postconf_rappel_compte_rendu(uuid, text, text, date, text);
create or replace function public.rdv_postconf_rappel_compte_rendu(
  p_id uuid, p_statut text, p_note text default null, p_follow_up_le date default null,
  p_motif text default null, p_heure time default null)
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
  v_fu uuid;
  v_id uuid;
  v_texte text;
  v_prevu timestamptz;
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
  if p_statut = 'follow_up' then
    if p_follow_up_le is null then raise exception 'Choisis la date et l''heure du follow-up.'; end if;
    v_prevu := public._fu_quand(p_follow_up_le, p_heure);
    if v_prevu < now() - interval '5 minutes' and p_follow_up_le < (now() at time zone 'Europe/Paris')::date then
      raise exception 'Choisis une date de relance à partir d''aujourd''hui.';
    end if;
  end if;

  v_closer := coalesce(f.a_rappeler_closer_id, v_uid);
  v_nom := coalesce(nullif(btrim(coalesce(f.first_name, '') || ' ' || coalesce(f.last_name, '')), ''), 'un prospect');
  select full_name into v_auteur from public.profiles where id = v_uid;
  select ld.id, ld.contact_id, ld.assigned_to into l from public.leads ld where ld.id = f.a_rappeler_crm_lead_id;

  -- Follow up : un follow-up dans « Mes follow-up » du closer (un seul ouvert par personne)
  if p_statut = 'follow_up' then
    v_fu := public._fu_planifier('postconf', v_closer, l.id, l.contact_id, null, v_prevu, p_heure is not null,
                                 v_motif, coalesce('Rappel post-conférence — ' || v_note, 'Rappel post-conférence'),
                                 v_nom, f.phone, v_uid);
  end if;

  insert into public.rdv_postconf_rappels (rdv_lead_id, auteur_id, statut, note, follow_up_le, follow_up_id)
  values (f.id, v_uid, p_statut, coalesce(v_note, case when p_statut = 'follow_up' then v_motif end),
          case when p_statut = 'follow_up' then p_follow_up_le end, v_fu)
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
               || case when p_statut = 'follow_up' then ' le ' || public._fu_texte_quand(v_prevu, p_heure is not null) || coalesce(' · ' || v_motif, '') else '' end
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

-- Droits ────────────────────────────────────────────────────────────────────
do $$
declare s text;
begin
  foreach s in array array[
    'public._fu_quand(date, time)', 'public._fu_texte_quand(timestamptz, boolean)', 'public._fu_nom(public.follow_ups)',
    'public._fu_lien(public.follow_ups)', 'public._fu_miroirs(uuid, uuid)',
    'public._fu_planifier(text, uuid, uuid, uuid, uuid, timestamptz, boolean, text, text, text, text, uuid, uuid)',
    'public._fu_statut_call(text)', 'public._fu_statut_lead(text)', 'public._fu_issue_depuis_statut(text)',
    'public._fu_issues_permises(text)', 'public._fu_libelle_issue(text)',
    'public.tg_calls_follow_up_apres()', 'public.tg_leads_follow_up_apres()']
  loop
    execute 'revoke all on function ' || s || ' from public, anon, authenticated';
  end loop;
  foreach s in array array[
    'public.compte_rendu_follow_up(uuid, text, text, date, time, text)', 'public.dater_follow_up(uuid, date, time)',
    'public.mettre_en_follow_up(uuid, date, text, text, time)', 'public.mettre_call_en_follow_up(uuid, date, time, text, text)',
    'public.ajouter_suivi_closer(uuid, date, text, time)',
    'public.rdv_postconf_rappel_compte_rendu(uuid, text, text, date, text, time)']
  loop
    execute 'revoke all on function ' || s || ' from public, anon';
    execute 'grant execute on function ' || s || ' to authenticated';
  end loop;
end $$;

-- 8. Reprise des follow-up en cours ─────────────────────────────────────────
-- Un seul ouvert par personne : celui du call d'abord, puis celui du lead, puis le
-- plus récent ; les autres sont refermés « Remplacé » (doublons regroupés).
with ceo as (select id from public.profiles where role = 'ceo' order by created_at limit 1),
src as (
  select gen_random_uuid() as id_cible, 'call'::text origine, 1 prio, coalesce(c.assigned_to, (select id from ceo)) resp,
         c.contact_id, c.lead_id, c.id call_id,
         case when c.follow_up_le is not null then public._fu_quand(c.follow_up_le, null) end prevu,
         null::text motif, null::text note, c.raw_full_name nom, c.raw_phone tel,
         coalesce((select max(a.created_at) from public.call_activities a where a.call_id = c.id and a.new_value = 'follow_up'), c.updated_at, c.created_at) cree,
         (select a.user_id from public.call_activities a where a.call_id = c.id and a.new_value = 'follow_up' order by a.created_at desc limit 1) par
    from public.calls c where c.status = 'follow_up'
  union all
  select gen_random_uuid(), 'lead', 2, coalesce(l.assigned_to, l.apporteur_id, (select id from ceo)),
         l.contact_id, l.id, null, public._fu_quand(l.follow_up_le, null),
         l.follow_up_motif, null, l.raw_full_name, l.raw_phone,
         coalesce((select max(a.created_at) from public.lead_activities a where a.lead_id = l.id and (a.new_value = 'follow_up' or a.action = 'follow_up_reporte')), l.updated_at),
         (select a.user_id from public.lead_activities a where a.lead_id = l.id and (a.new_value = 'follow_up' or a.action = 'follow_up_reporte') order by a.created_at desc limit 1)
    from public.leads l where l.status = 'follow_up'
  union all
  select s.id, case when exists (select 1 from public.rdv_postconf_rappels r where r.suivi_id = s.id) then 'postconf' else 'suivi' end, 3,
         s.closer_id, coalesce(s.contact_id, l.contact_id), s.lead_id, null, public._fu_quand(s.le, null),
         null, s.note, coalesce(s.nom, l.raw_full_name), coalesce(s.telephone, l.raw_phone), s.cree_le, s.cree_par
    from public.suivis_closer s left join public.leads l on l.id = s.lead_id where s.statut = 'ouvert'
),
classe as (
  select src.*, row_number() over (
           partition by coalesce(contact_id::text, 'lead:' || lead_id::text, 'tel:' || tel, 'fu:' || id_cible::text)
           order by prio, cree desc) n
    from src
)
insert into public.follow_ups (id, contact_id, lead_id, call_id, origine, responsable_id, prevu_le, heure_precisee,
                               motif, note, statut, issue, compte_rendu, fait_le, rang, nom, telephone, cree_le, cree_par)
select id_cible, contact_id, lead_id, call_id, origine, resp, prevu, false, motif, note,
       case when n = 1 then 'a_faire' else 'annule' end,
       case when n = 1 then null else 'remplace' end,
       case when n = 1 then null else 'Doublon regroupé le 08/12/2026 : un seul follow-up par personne.' end,
       case when n = 1 then null else now() end,
       1, nom, tel, cree, par
  from classe
on conflict (id) do nothing;

-- Suivis déjà faits (issue non renseignée à l'époque)
insert into public.follow_ups (id, contact_id, lead_id, origine, responsable_id, prevu_le, heure_precisee, note,
                               statut, compte_rendu, fait_le, fait_par, rang, nom, telephone, cree_le, cree_par)
select s.id, coalesce(s.contact_id, l.contact_id), s.lead_id,
       case when exists (select 1 from public.rdv_postconf_rappels r where r.suivi_id = s.id) then 'postconf' else 'suivi' end,
       s.closer_id, public._fu_quand(s.le, null), false, s.note,
       'fait', 'Fait (issue non renseignée avant le 08/12/2026)', coalesce(s.fait_le, s.cree_le), s.closer_id, 1,
       coalesce(s.nom, l.raw_full_name), coalesce(s.telephone, l.raw_phone), s.cree_le, s.cree_par
  from public.suivis_closer s left join public.leads l on l.id = s.lead_id
 where s.statut <> 'ouvert'
on conflict (id) do nothing;

update public.rdv_postconf_rappels r set follow_up_id = r.suivi_id
 where r.suivi_id is not null and r.follow_up_id is null
   and exists (select 1 from public.follow_ups f where f.id = r.suivi_id);

-- Copies (lead dont le follow-up gardé est celui d'un closer, etc.)
select public._fu_miroirs(f.lead_id, f.call_id) from public.follow_ups f where f.statut = 'a_faire';

-- Personnes dont le follow-up a été regroupé avec celui d'un autre membre : prévenues
insert into public.notifications (user_id, type, title, body, link, metadata)
select d.responsable_id, 'follow_up_repris', 'Follow-up regroupé : ' || public._fu_nom(d),
       public._fu_nom(d) || ' avait deux follow-up ouverts. On garde celui de '
       || coalesce((select full_name from public.profiles where id = k.responsable_id), '?')
       || ' (' || public._fu_texte_quand(k.prevu_le, k.heure_precisee) || ') : un seul follow-up par personne désormais.',
       null, jsonb_build_object('follow_up_id', d.id, 'garde', k.id)
  from public.follow_ups d
  join public.follow_ups k on k.personne = d.personne and k.statut = 'a_faire'
 where d.issue = 'remplace' and d.compte_rendu like 'Doublon regroupé le 08/12/2026%' and d.responsable_id <> k.responsable_id;

-- 9. Calls tenus passés « No show » à cause d'un follow-up sans réponse ─────
-- (décision du 08/12/2026 : ils passent « Non close », avec une trace)
with cibles as (
  select c.id from public.calls c
   where c.status = 'no_show'
     and exists (select 1 from public.call_activities a where a.call_id = c.id and a.action = 'status_change'
                  and a.old_value = 'follow_up' and a.new_value = 'no_show')
), maj as (
  update public.calls c set status = 'non_close', updated_at = now() from cibles where c.id = cibles.id returning c.id
)
insert into public.call_activities (call_id, user_id, action, old_value, new_value, note)
select maj.id, null, 'status_change', 'no_show', 'non_close',
       'Correction du 08/12/2026 : le call a bien eu lieu (passé en Follow up) ; le « No show » venait du follow-up sans réponse.'
  from maj;

-- 10. Tâche planifiée : rappel 15 minutes avant ───────────────────────────
select cron.schedule('notifier-follow-ups-imminents', '*/5 * * * *', 'select public.notifier_follow_ups_imminents();');
