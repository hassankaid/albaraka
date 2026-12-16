-- Follow-up : issue « Injoignable » (16/12/2026, remontée d'un closer).
-- « Pas de réponse » planifie toujours un nouvel essai ; il manquait une issue pour
-- ARRÊTER le suivi quand la personne ne répond plus, sans la classer à tort en
-- « Pas closé » ou « Pas intéressé ».
--   - proposée sur tous les follow-up (call, lead, suivi, post-conférence) ;
--   - pas de date : le suivi se ferme ;
--   - le call d'origine encore en « follow_up » passe en « non_close » ;
--   - le lead encore en « follow_up » passe en « pas_de_reponse » (circuit habituel
--     des injoignables : relances puis recyclage).

alter table public.follow_ups drop constraint if exists follow_ups_issue_check;
alter table public.follow_ups add constraint follow_ups_issue_check
  check (issue in ('close', 'non_close', 'pas_interesse', 'pas_de_reponse', 'nouveau_follow_up',
                   'rdv_pris', 'inscrit_conference', 'injoignable', 'remplace', 'autre'));

create or replace function public._fu_issues_permises(p_origine text)
returns text[] language sql immutable as $$
  select case p_origine
    when 'call' then array['close', 'non_close', 'pas_interesse', 'pas_de_reponse', 'nouveau_follow_up', 'injoignable']
    when 'lead' then array['rdv_pris', 'inscrit_conference', 'pas_interesse', 'pas_de_reponse', 'nouveau_follow_up', 'injoignable']
    else array['close', 'non_close', 'pas_interesse', 'rdv_pris', 'pas_de_reponse', 'nouveau_follow_up', 'injoignable'] end
$$;

create or replace function public._fu_libelle_issue(p_issue text)
returns text language sql immutable as $$
  select case p_issue
    when 'close' then 'Closé' when 'non_close' then 'Pas closé' when 'pas_interesse' then 'Pas intéressé'
    when 'pas_de_reponse' then 'Pas de réponse' when 'nouveau_follow_up' then 'Nouveau follow-up'
    when 'rdv_pris' then 'RDV pris' when 'inscrit_conference' then 'Inscrit à la conférence'
    when 'injoignable' then 'Injoignable'
    when 'remplace' then 'Remplacé' else 'Autre' end
$$;

create or replace function public._fu_statut_call(p_issue text)
returns text language sql immutable as $$
  select case p_issue when 'close' then 'close' when 'non_close' then 'non_close' when 'pas_interesse' then 'pas_interesse'
                      when 'injoignable' then 'non_close' end
$$;

create or replace function public._fu_statut_lead(p_issue text)
returns text language sql immutable as $$
  select case p_issue when 'close' then 'close' when 'non_close' then 'pas_qualifie' when 'pas_interesse' then 'pas_qualifie'
                      when 'rdv_pris' then 'call_booke' when 'inscrit_conference' then 'inscrit_conference'
                      when 'injoignable' then 'pas_de_reponse' end
$$;

-- Trace du call : on précise « Injoignable » (sinon on ne lirait que « Pas closé »).
-- Corps identique à la production du 16/12, seule la note de call_activities change.
CREATE OR REPLACE FUNCTION public.compte_rendu_follow_up(p_id uuid, p_issue text, p_note text DEFAULT NULL::text, p_le date DEFAULT NULL::date, p_heure time without time zone DEFAULT NULL::time without time zone, p_motif text DEFAULT NULL::text)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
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
      values (f.call_id, v_uid, 'status_change', 'follow_up', v_statut,
              case when p_issue = 'injoignable' then 'Injoignable · ' else '' end || v_texte);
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
end $function$
;
