-- Recyclage manuel ouvert à Sabrina (30/11/2026). Sabrina : « Tu peux me donner
-- la main sur les leads à pouvoir mettre en À recycler stp, c'est vu avec Sidali ».
-- L'écran Leads lui montrait déjà « Envoyer dans À recycler » (droit d'attribuer
-- les leads), mais manual_recycle_leads refusait tout autre que le CEO. Même garde
-- que l'attribution : can_assign_leads_now() (CEO + can_assign_leads). La note de
-- l'historique nomme désormais la personne qui recycle.
CREATE OR REPLACE FUNCTION public.manual_recycle_leads(p_lead_ids uuid[], p_reason text DEFAULT NULL::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_caller uuid := auth.uid();
  v_par text := (SELECT full_name FROM public.profiles WHERE id = auth.uid());
  v_now timestamptz := now();
  v_note text;
  v_recycled_count int := 0;
  v_skipped uuid[] := ARRAY[]::uuid[];
  v_dm int := 0;
  r RECORD;
BEGIN
  IF v_caller IS NULL THEN
    RAISE EXCEPTION 'Non authentifié';
  END IF;

  IF NOT public.can_assign_leads_now() THEN
    RAISE EXCEPTION 'Seuls Sidali et Sabrina peuvent envoyer des leads dans À recycler.' USING errcode = '42501';
  END IF;

  IF p_lead_ids IS NULL OR array_length(p_lead_ids, 1) IS NULL THEN
    RETURN jsonb_build_object('recycled_count', 0, 'skipped', '[]'::jsonb, 'ignores_dm', 0);
  END IF;

  v_note := 'Recyclage manuel par ' || coalesce(v_par, 'le CEO')
            || CASE WHEN p_reason IS NOT NULL AND p_reason <> '' THEN ' — ' || p_reason ELSE '' END;

  SELECT count(*) INTO v_dm FROM public.leads WHERE id = ANY(p_lead_ids) AND status = ANY (public.statuts_dm());

  FOR r IN
    SELECT id, assigned_to, status FROM public.leads
    WHERE id = ANY(p_lead_ids) AND status <> ALL (public.statuts_dm())
    FOR UPDATE
  LOOP
    IF r.assigned_to IS NOT NULL THEN
      INSERT INTO public.lead_activities(lead_id, user_id, action, old_value, new_value, note)
      VALUES (r.id, v_caller, 'unassigned', r.assigned_to::text, NULL, 'Désaffecté lors du recyclage manuel par ' || coalesce(v_par, 'le CEO'));
    END IF;

    INSERT INTO public.lead_activities(lead_id, user_id, action, note)
    VALUES (r.id, v_caller, 'recycled', v_note);

    UPDATE public.leads
    SET recycled_at = v_now,
        assigned_to = NULL,
        assigned_at = NULL,
        updated_at  = v_now
    WHERE id = r.id;

    v_recycled_count := v_recycled_count + 1;
  END LOOP;

  v_skipped := ARRAY(
    SELECT x FROM unnest(p_lead_ids) AS x
    WHERE NOT EXISTS (SELECT 1 FROM public.leads l WHERE l.id = x)
  );

  RETURN jsonb_build_object(
    'recycled_count', v_recycled_count,
    'skipped', to_jsonb(v_skipped),
    'ignores_dm', v_dm
  );
END $function$;
