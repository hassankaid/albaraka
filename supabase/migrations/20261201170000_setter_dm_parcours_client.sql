-- Setters DM : parcours client en lecture seule (demande de Sidali, 01/12/2026).
--
-- « Donne aux setters DM la même visu que les collaborateurs mais sans la
-- possibilité de s'affecter les leads, juste la visu sur le parcours clients
-- et les notes des précédents setters. » Option A validée par Hassan le 01/12 :
-- seulement pour les personnes dont ils ont un lead (pas toute la base).
--
-- Avant : un Setter DM (rôle apporteur, is_setter_dm) ne lisait que la ligne de
-- son lead. Le contact, les anciennes fiches de la même personne, ses calls et
-- ses ventes lui étaient fermés, donc la fiche contact (« Contact introuvable »).
-- Les notes (lead_activities, call_activities) étaient déjà lisibles en base.
--
-- Après : lecture seule du contact, de toutes ses fiches, calls et ventes, tant
-- qu'un lead de cette personne lui est attribué (accès retiré avec le lead ou
-- quand la case Setter DM est décochée). Aucun droit d'écriture ajouté : les
-- règles UPDATE/INSERT restent celles d'avant, il ne peut pas s'affecter de lead.
-- Sa liste « Mes leads » filtre déjà sur assigned_to/apporteur_id = lui : les
-- anciennes fiches n'y apparaissent pas.
-- Appliqué en base le 01/12/2026.

CREATE OR REPLACE FUNCTION public.mes_contacts_setter_dm()
RETURNS SETOF uuid
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path TO 'public'
AS $$
  SELECT DISTINCT l.contact_id
    FROM public.leads l
    JOIN public.profiles p ON p.id = auth.uid()
   WHERE p.is_setter_dm
     AND coalesce(p.is_active, true)
     AND l.assigned_to = auth.uid()
     AND l.contact_id IS NOT NULL
$$;
REVOKE ALL ON FUNCTION public.mes_contacts_setter_dm() FROM public, anon;
GRANT EXECUTE ON FUNCTION public.mes_contacts_setter_dm() TO authenticated;

DROP POLICY IF EXISTS contacts_select_setter_dm ON public.contacts;
CREATE POLICY contacts_select_setter_dm ON public.contacts FOR SELECT TO authenticated
  USING (id IN (SELECT public.mes_contacts_setter_dm()));

DROP POLICY IF EXISTS leads_select_setter_dm_parcours ON public.leads;
CREATE POLICY leads_select_setter_dm_parcours ON public.leads FOR SELECT TO authenticated
  USING (contact_id IN (SELECT public.mes_contacts_setter_dm()));

DROP POLICY IF EXISTS calls_select_setter_dm ON public.calls;
CREATE POLICY calls_select_setter_dm ON public.calls FOR SELECT TO authenticated
  USING (contact_id IN (SELECT public.mes_contacts_setter_dm()));

DROP POLICY IF EXISTS sales_select_setter_dm ON public.sales;
CREATE POLICY sales_select_setter_dm ON public.sales FOR SELECT TO authenticated
  USING (contact_id IN (SELECT public.mes_contacts_setter_dm()));

-- Les vues enrichies reprennent leur filtre dans le WHERE (pas de security_invoker)
CREATE OR REPLACE VIEW public.leads_enriched AS
 SELECT id,
    contact_id,
    source,
    source_detail,
    apporteur_id,
    assigned_to,
    assigned_at,
    status,
    call_type,
    systeme_io_id,
    created_at,
    updated_at,
    raw_full_name,
    raw_email,
    raw_phone,
    notes,
    contact_email,
    contact_phone,
    contact_full_name,
    apporteur_name,
    assigned_to_name,
    contact_call_id,
    contact_call_scheduled_at,
    contact_call_status,
    contact_call_event_type,
    contact_call_assigned_to,
    contact_call_assigned_to_name,
    has_active_call,
    source_label,
    status_label,
    recycled_at,
    quiz_score,
    quiz_category,
    quiz_flags,
    quiz_completed_at,
    quiz_answers,
    quiz_filled,
    any_call_id,
    any_call_scheduled_at,
    any_call_status,
    has_any_call,
    auto_released_at,
    relance_etape,
    relance_derniere_le,
    premiere_action_le,
    canal,
    tunnel,
    canal_precision,
    quiz_score_100,
    quiz_priorite,
    quiz_grille_version,
    quiz_saisi_par,
    reinscrit_de,
    signal_jeu_ven,
    dm_depuis,
    dm_perdu_par,
    dm_perdu_par_name,
    dm_contact_reussi_par,
    contact_deja_perdu_dm
   FROM leads_enriched_base b
  WHERE (CURRENT_USER = ANY (ARRAY['postgres'::name, 'service_role'::name, 'supabase_admin'::name])) OR ((( SELECT get_user_role() AS get_user_role)) = ANY (ARRAY['ceo'::text, 'agence'::text])) OR ( SELECT can_assign_leads_now() AS can_assign_leads_now) OR apporteur_id = (( SELECT auth.uid() AS uid)) OR (( SELECT get_user_role() AS get_user_role)) = 'apporteur'::text AND (apporteur_id = (( SELECT auth.uid() AS uid)) OR assigned_to = (( SELECT auth.uid() AS uid)) AND COALESCE(assigned_at, 'infinity'::timestamp with time zone) > COALESCE(( SELECT moi_ancien_collaborateur_le() AS moi_ancien_collaborateur_le), '-infinity'::timestamp with time zone)) OR (( SELECT get_user_role() AS get_user_role)) = 'collaborateur'::text AND (assigned_to = (( SELECT auth.uid() AS uid)) OR assigned_to IS NULL AND recycled_at IS NULL AND (status <> ALL (statuts_dm())) AND (EXISTS ( SELECT 1
           FROM profiles p
          WHERE p.id = (( SELECT auth.uid() AS uid)) AND p.collaborateur_level = 'confirme'::text)))
  OR (contact_id IN ( SELECT public.mes_contacts_setter_dm() AS mes_contacts_setter_dm));

CREATE OR REPLACE VIEW public.calls_enriched AS
 SELECT id,
    contact_id,
    lead_id,
    calendly_event_id,
    event_type,
    scheduled_at,
    duration_minutes,
    assigned_to,
    status,
    outcome,
    notes,
    closer_notes,
    created_at,
    updated_at,
    canceled_at,
    canceled_by,
    cancellation_reason,
    rescheduled_from,
    raw_full_name,
    raw_email,
    raw_phone,
    contact_email,
    contact_phone,
    contact_full_name,
    assigned_to_name,
    event_type_label,
    status_label,
    canceled_by_name
   FROM calls_enriched_base b
  WHERE (CURRENT_USER = ANY (ARRAY['postgres'::name, 'service_role'::name, 'supabase_admin'::name])) OR ((( SELECT get_user_role() AS get_user_role)) = ANY (ARRAY['ceo'::text, 'collaborateur'::text, 'agence'::text])) OR (( SELECT get_user_role() AS get_user_role)) = 'apporteur'::text AND (lead_id IN ( SELECT l.id
           FROM leads l
          WHERE l.apporteur_id = (( SELECT auth.uid() AS uid))))
  OR (contact_id IN ( SELECT public.mes_contacts_setter_dm() AS mes_contacts_setter_dm));
