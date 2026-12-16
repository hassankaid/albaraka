-- Setting DM : suivi du prospect après la conférence (16/12/2026, fiche procédure
-- Setting DM de Sabrina). Un prospect recontacté par un Setter DM reste à lui « pour
-- tout le suivi » : on lui ouvre, sur un lead DM, les statuts Envoi rediffusion,
-- Pas de réponse post-conférence et Renvoi pôle vente (refusés jusqu'ici).
-- « Pas de réponse post-conférence » ne recycle pas un lead DM : il reste au Setter DM.
-- Corps identiques à la production du 16/12, seules les lignes commentées changent.

CREATE OR REPLACE FUNCTION public.tg_leads_dm()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'public'
AS $function$
declare
  v_uid uuid := auth.uid();
  v_systeme boolean := coalesce(current_setting('albaraka.systeme', true), '') = '1';
  v_dm_auto boolean := coalesce(current_setting('albaraka.dm_auto', true), '') = '1';
  p record;
  v_dm text[] := public.statuts_dm();
begin
  select role, collaborateur_level, coalesce(is_setter_dm, false) as dm into p from profiles where id = v_uid;

  -- a) Droits sur les statuts (une personne qui agit, hors passage automatique)
  if new.status is distinct from old.status and v_uid is not null and not v_systeme
     and coalesce(p.role, '') <> 'ceo' then
    if old.status = 'perdu_definitif' then
      raise exception 'Ce lead est « Perdu définitivement » : seul le CEO peut le rouvrir.' using errcode = '42501';
    end if;
    if new.status = 'perdu' and (p.dm or (p.role = 'collaborateur' and p.collaborateur_level = 'confirme')) then
      raise exception 'Le statut « Perdu » est réservé aux setters intermédiaires.' using errcode = '42501';
    end if;
    if new.status = any (v_dm) and not p.dm then
      raise exception 'Les statuts DM sont réservés aux Setters DM.' using errcode = '42501';
    end if;
    if p.dm and old.dm_depuis is not null and new.status <> all (v_dm || array['inscrit_conference','pas_qualifie','faux_numero','follow_up',
                                         'envoi_rediffusion','pas_de_reponse_post_conference','renvoi_pole_vente']) then
      raise exception 'Statut non prévu pour un lead DM.' using errcode = '42501';
    end if;
  end if;

  -- b) Un lead DM ne s'attribue qu'à un Setter DM (le CEO peut tout)
  if new.assigned_to is distinct from old.assigned_to and new.assigned_to is not null
     and new.status = any (v_dm) and coalesce(p.role, '') <> 'ceo' and not v_systeme
     and not exists (select 1 from profiles s where s.id = new.assigned_to and s.is_setter_dm) then
    raise exception 'Un lead de Lead Setting DM ne peut être attribué qu''à un Setter DM.' using errcode = '42501';
  end if;

  -- c) Bascule : « Perdu » d'un intermédiaire (ou fin de Relance 6) sur un lead de pub
  if new.status = 'perdu' and old.status is distinct from 'perdu' and new.dm_depuis is null
     and (v_dm_auto or (p.role = 'collaborateur' and p.collaborateur_level = 'intermediaire'))
     and public.lead_est_pub(new.source, new.source_detail, new.utm_source, new.app_origine, new.clic_pub)
     and not exists (select 1 from sales s where s.contact_id = new.contact_id) then
    new.dm_perdu_par := coalesce(old.assigned_to, v_uid);
    new.dm_depuis := now();
    new.status := 'dm_a_contacter';
    new.assigned_to := null;
    new.assigned_at := null;
    new.recycled_at := null;  -- pas dans « À recycler » : dans Lead Setting DM
    insert into lead_activities (lead_id, user_id, action, old_value, new_value, note)
    values (new.id, coalesce(v_uid, old.assigned_to, (select id from profiles where role = 'ceo' order by created_at limit 1)),
            'dm_bascule', 'perdu', 'dm_a_contacter',
            'Envoyé dans Lead Setting DM (relance par message)');
  end if;

  -- d) Contact obtenu par le Setter DM : il touchera 5 % si la personne achète
  if new.dm_depuis is not null and new.dm_contact_reussi_par is null
     and old.status in ('contact_dm1', 'relance_dm1', 'relance_dm2', 'follow_up')
     and new.status in ('inscrit_conference', 'envoi_rediffusion', 'call_booke', 'renvoi_pole_vente', 'close')
     and exists (select 1 from profiles s where s.id = old.assigned_to and s.is_setter_dm) then
    new.dm_contact_reussi_par := old.assigned_to;
    new.dm_contact_reussi_le := now();
  end if;
  return new;
end $function$
;

CREATE OR REPLACE FUNCTION public.apporteur_update_lead_status(p_lead_id uuid, p_new_status text, p_note text DEFAULT NULL::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_caller uuid := auth.uid();
  v_caller_role text;
  v_lead_apporteur uuid;
  v_lead_assignee uuid;
  v_old_status text;
  v_now timestamptz := now();
  v_allowed_statuses text[] := ARRAY[
    'a_qualifier',
    'inscrit_conference',
    'envoi_rediffusion',
    'faux_numero',
    'pas_qualifie',
    'a_relancer',
    'perdu',
    'call_booke',
    'close',
    'pas_de_reponse',
    'pas_de_reponse_post_conference',
    'rappel_demande',
    'follow_up',
    'renvoi_pole_vente',  -- Setter DM, suivi après la conférence (16/12/2026)
    -- Setter DM (16/11/2026) : les droits fins (qui peut quoi) sont vérifiés par tg_leads_dm
    'dm_a_contacter',
    'contact_dm1',
    'relance_dm1',
    'relance_dm2',
    'perdu_definitif'
  ];
  v_instant_recycle_statuses text[] := ARRAY[
    'pas_de_reponse',
    'pas_de_reponse_post_conference'
  ];
  v_should_recycle boolean;
  v_lead_dm boolean;
BEGIN
  IF v_caller IS NULL THEN
    RAISE EXCEPTION 'Non authentifié';
  END IF;

  SELECT role INTO v_caller_role FROM profiles WHERE id = v_caller;
  IF v_caller_role NOT IN ('apporteur', 'collaborateur') THEN
    RAISE EXCEPTION 'Cette fonction est réservée aux apporteurs et collaborateurs (rôle actuel: %)', v_caller_role;
  END IF;

  IF NOT (p_new_status = ANY(v_allowed_statuses)) THEN
    RAISE EXCEPTION 'Statut "%" non autorisé. Statuts permis: %',
      p_new_status, array_to_string(v_allowed_statuses, ', ');
  END IF;

  SELECT apporteur_id, status, assigned_to, dm_depuis IS NOT NULL INTO v_lead_apporteur, v_old_status, v_lead_assignee, v_lead_dm
  FROM leads
  WHERE id = p_lead_id;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Lead introuvable';
  END IF;

  -- Règle d'autorisation durcie (anti double-saisie) :
  --   - Caller assigné au lead → OK (il est en charge du traitement)
  --   - Caller apporteur ET lead non assigné → OK (personne ne traite encore)
  --   - Sinon (apporteur d'un lead assigné ailleurs) → bloqué
  IF NOT (
    v_lead_assignee = v_caller
    OR (v_lead_assignee IS NULL AND v_lead_apporteur = v_caller)
  ) THEN
    IF v_lead_apporteur = v_caller AND v_lead_assignee IS NOT NULL THEN
      RAISE EXCEPTION 'Ce lead est en cours de traitement par un autre collaborateur. Tu ne peux pas modifier son statut pour éviter d''écraser son travail.';
    ELSE
      RAISE EXCEPTION 'Vous ne pouvez modifier que les leads qui vous sont affectés (ou que vous avez apportés et qui ne sont pas encore assignés).';
    END IF;
  END IF;

  IF v_old_status = p_new_status AND (p_note IS NULL OR length(trim(p_note)) = 0) THEN
    RETURN jsonb_build_object('ok', true, 'changed', false, 'lead_id', p_lead_id, 'status', p_new_status);
  END IF;

  -- Un lead DM reste à son Setter DM (décision du 16/11) : jamais de recyclage instantané
  v_should_recycle := p_new_status = ANY(v_instant_recycle_statuses) AND NOT coalesce(v_lead_dm, false);

  IF v_should_recycle THEN
    UPDATE leads SET status = p_new_status, assigned_to = NULL, assigned_at = NULL, recycled_at = v_now, updated_at = v_now WHERE id = p_lead_id;
  ELSE
    UPDATE leads SET status = p_new_status, updated_at = v_now WHERE id = p_lead_id;
  END IF;

  IF v_old_status IS DISTINCT FROM p_new_status THEN
    INSERT INTO lead_activities (lead_id, user_id, action, old_value, new_value, note)
    VALUES (
      p_lead_id, v_caller, 'status_change', v_old_status, p_new_status,
      CASE WHEN p_note IS NOT NULL AND length(trim(p_note)) > 0
        THEN 'Modification — ' || trim(p_note)
        ELSE 'Modification'
      END
    );
  ELSIF p_note IS NOT NULL AND length(trim(p_note)) > 0 THEN
    INSERT INTO lead_activities (lead_id, user_id, action, note)
    VALUES (p_lead_id, v_caller, 'note_added', 'Note — ' || trim(p_note));
  END IF;

  IF v_should_recycle THEN
    IF v_lead_assignee IS NOT NULL THEN
      INSERT INTO lead_activities (lead_id, user_id, action, old_value, note)
      VALUES (p_lead_id, v_caller, 'unassigned', v_lead_assignee::text, 'Désaffecté automatiquement suite au statut "' || p_new_status || '"');
    END IF;
    INSERT INTO lead_activities (lead_id, user_id, action, note)
    VALUES (p_lead_id, v_caller, 'recycled', 'Recyclage instantané — statut "' || p_new_status || '"');
  END IF;

  RETURN jsonb_build_object('ok', true, 'changed', true, 'recycled', v_should_recycle, 'lead_id', p_lead_id, 'old_status', v_old_status, 'new_status', p_new_status);
END;
$function$
;
