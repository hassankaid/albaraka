-- ─────────────────────────────────────────────────────────────────────────
-- Lead Setting DM : réaffecter à n'importe qui (demande de Sidali, 25/11/2026,
-- décisions prises par Hassan le 29/11/2026).
--
-- Jusqu'ici, un lead du Setting DM ne pouvait aller qu'à un Setter DM
-- (attribuer_leads_dm). Sidali voulait rendre le lead de SMAIN à Adil, son
-- setter de base : impossible.
--
-- sortir_leads_dm(p_lead_ids, p_vers) : le CEO ou Sabrina (can_assign_leads)
-- confie des leads DM à quelqu'un qui n'est PAS Setter DM. Le lead sort du
-- Setting DM : statut « À qualifier » (décision A), plus dans « À recycler »,
-- dm_depuis effacé (s'il est de nouveau perdu par un intermédiaire, il
-- retournera dans le Setting DM). dm_perdu_par reste pour l'historique.
-- « Perdu définitivement » : le CEO seul peut le rouvrir (règle du 16/11).
-- Vers un Setter DM, on garde attribuer_leads_dm (le lead reste en DM).
-- ─────────────────────────────────────────────────────────────────────────

create or replace function public.sortir_leads_dm(p_lead_ids uuid[], p_vers uuid)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_ceo boolean := exists (select 1 from profiles where id = auth.uid() and role = 'ceo');
  v_par text := (select full_name from profiles where id = auth.uid());
  c record;
  r record;
  v_n int := 0;
  v_ignores int := 0;
begin
  if not public.can_assign_leads_now() then
    raise exception 'Seuls Sidali et Sabrina réaffectent les leads du Setting DM.' using errcode = '42501';
  end if;
  select id, full_name, role, is_active, coalesce(is_setter_dm, false) as dm into c from profiles where id = p_vers;
  if not found or not c.is_active or c.role not in ('ceo', 'collaborateur', 'apporteur') then
    raise exception 'Cette personne ne peut pas recevoir de lead.';
  end if;
  if c.dm then
    raise exception '% est Setter DM : utilise « Attribuer à un Setter DM », le lead reste dans le Setting DM.', c.full_name;
  end if;

  for r in select id, status, assigned_to from leads
            where id = any (p_lead_ids) and status = any (public.statuts_dm())
            for update loop
    if r.status = 'perdu_definitif' and not v_ceo then
      v_ignores := v_ignores + 1;
      continue;
    end if;
    update leads
       set status = 'a_qualifier', assigned_to = p_vers, assigned_at = now(),
           recycled_at = null, dm_depuis = null, updated_at = now()
     where id = r.id;
    insert into lead_activities (lead_id, user_id, action, old_value, new_value, note) values
      (r.id, v_uid, 'dm_sortie', r.status, 'a_qualifier',
       'Sorti du Setting DM : réaffecté à ' || c.full_name || coalesce(' par ' || v_par, '')),
      (r.id, v_uid, case when r.assigned_to is null then 'assigned' else 'reassigned' end,
       r.assigned_to::text, p_vers::text, 'Sortie du Setting DM'),
      (r.id, v_uid, 'status_change', r.status, 'a_qualifier', 'Sortie du Setting DM');
    v_n := v_n + 1;
  end loop;
  return jsonb_build_object('ok', true, 'reaffectes', v_n, 'ignores', v_ignores);
end $$;

revoke all on function public.sortir_leads_dm(uuid[], uuid) from public, anon;
grant execute on function public.sortir_leads_dm(uuid[], uuid) to authenticated;

comment on function public.sortir_leads_dm(uuid[], uuid) is
  'Réaffecte des leads du Setting DM à quelqu''un qui n''est pas Setter DM : statut À qualifier, sortie du Setting DM (29/11/2026).';

-- Recyclage manuel : les leads du Setting DM ne se recyclent plus (29/11/2026).
-- Le 25/11, le lead de SMAIN (statut DM) a été « recyclé » trois fois : il prenait
-- recycled_at mais gardait son statut DM, donc il n'apparaissait nulle part
-- (« À recycler » exclut les statuts DM). On le réaffecte avec sortir_leads_dm.
CREATE OR REPLACE FUNCTION public.manual_recycle_leads(p_lead_ids uuid[], p_reason text DEFAULT NULL::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_caller uuid := auth.uid();
  v_role text;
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

  SELECT get_user_role() INTO v_role;
  IF v_role <> 'ceo' THEN
    RAISE EXCEPTION 'Seul le CEO peut recycler manuellement des leads';
  END IF;

  IF p_lead_ids IS NULL OR array_length(p_lead_ids, 1) IS NULL THEN
    RETURN jsonb_build_object('recycled_count', 0, 'skipped', '[]'::jsonb, 'ignores_dm', 0);
  END IF;

  v_note := COALESCE(
    'Recyclage manuel par le CEO' || CASE WHEN p_reason IS NOT NULL AND p_reason <> '' THEN ' — ' || p_reason ELSE '' END,
    'Recyclage manuel par le CEO'
  );

  SELECT count(*) INTO v_dm FROM public.leads WHERE id = ANY(p_lead_ids) AND status = ANY (public.statuts_dm());

  FOR r IN
    SELECT id, assigned_to, status FROM public.leads
    WHERE id = ANY(p_lead_ids) AND status <> ALL (public.statuts_dm())
    FOR UPDATE
  LOOP
    IF r.assigned_to IS NOT NULL THEN
      INSERT INTO public.lead_activities(lead_id, user_id, action, old_value, new_value, note)
      VALUES (r.id, v_caller, 'unassigned', r.assigned_to::text, NULL, 'Désaffecté lors du recyclage manuel par le CEO');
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
