-- Désactiver un collaborateur qui est aussi apporteur = il redevient apporteur
-- à part entière (demande de Sidali, 01/12/2026).
--
-- Avant : « Désactiver » ne mettait que is_active = false. Le rôle restait
-- « collaborateur » : la personne perdait tout ce qui est réservé aux apporteurs
-- (calls, ventes et paiements de ses leads, annonces élèves, onglet Apporteurs)
-- et gardait, côté base, ses droits de collaborateur (l'écran seul les cachait).
--
-- Désormais : rôle apporteur, plus de niveau, plus d'accès CRM. Ses fiches en
-- cours repartent dans les leads à traiter (règle existante
-- liberer_fiches_a_traiter). Ses anciens leads de collaborateur gardent son nom
-- pour l'historique mais ne sont plus visibles dans son espace apporteur : un
-- apporteur ne voit un lead qui lui est attribué que si l'attribution est
-- postérieure à la fin de sa collaboration (profiles.ancien_collaborateur_le).
-- Les leads qu'il a apportés restent visibles comme pour tout apporteur.

-- 1. Date de fin de collaboration
ALTER TABLE public.profiles ADD COLUMN IF NOT EXISTS ancien_collaborateur_le timestamptz;
COMMENT ON COLUMN public.profiles.ancien_collaborateur_le IS
  'Date du passage collaborateur → apporteur. Les leads attribués avant cette date restent à son nom (historique) mais ne sont plus visibles dans son espace apporteur.';

CREATE OR REPLACE FUNCTION public.moi_ancien_collaborateur_le()
RETURNS timestamptz
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path TO 'public'
AS $$
  SELECT ancien_collaborateur_le FROM public.profiles WHERE id = auth.uid();
$$;
REVOKE ALL ON FUNCTION public.moi_ancien_collaborateur_le() FROM public, anon;
GRANT EXECUTE ON FUNCTION public.moi_ancien_collaborateur_le() TO authenticated;

-- 2. Règles d'accès des apporteurs sur les leads attribués
DROP POLICY IF EXISTS leads_select_apporteur ON public.leads;
CREATE POLICY leads_select_apporteur ON public.leads FOR SELECT USING (
  (( SELECT get_user_role()) = 'apporteur'::text)
  AND (
    (apporteur_id = ( SELECT auth.uid()))
    OR ((assigned_to = ( SELECT auth.uid()))
        AND COALESCE(assigned_at, 'infinity'::timestamptz) > COALESCE(( SELECT moi_ancien_collaborateur_le()), '-infinity'::timestamptz))
  )
);

DROP POLICY IF EXISTS leads_update_team ON public.leads;
CREATE POLICY leads_update_team ON public.leads FOR UPDATE
USING (
  ( SELECT can_assign_leads_now())
  OR ((( SELECT get_user_role()) = 'collaborateur'::text) AND ((assigned_to = ( SELECT auth.uid())) OR ((assigned_to IS NULL) AND (recycled_at IS NULL) AND (status <> ALL (statuts_dm())) AND (EXISTS ( SELECT 1 FROM profiles WHERE ((profiles.id = ( SELECT auth.uid())) AND (profiles.collaborateur_level = 'confirme'::text)))))))
  OR ((( SELECT get_user_role()) = 'apporteur'::text) AND ((apporteur_id = ( SELECT auth.uid()))
      OR ((assigned_to = ( SELECT auth.uid()))
          AND COALESCE(assigned_at, 'infinity'::timestamptz) > COALESCE(( SELECT moi_ancien_collaborateur_le()), '-infinity'::timestamptz))))
)
WITH CHECK (
  ( SELECT can_assign_leads_now())
  OR ((( SELECT get_user_role()) = 'collaborateur'::text) AND ((assigned_to = ( SELECT auth.uid())) OR (assigned_to IS NULL)))
  OR ((( SELECT get_user_role()) = 'apporteur'::text) AND ((apporteur_id = ( SELECT auth.uid())) OR (assigned_to = ( SELECT auth.uid()))))
);

-- 3. La vue leads_enriched reprend la même règle dans son WHERE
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
  WHERE ((CURRENT_USER = ANY (ARRAY['postgres'::name, 'service_role'::name, 'supabase_admin'::name])) OR (( SELECT get_user_role() AS get_user_role) = ANY (ARRAY['ceo'::text, 'agence'::text])) OR ( SELECT can_assign_leads_now() AS can_assign_leads_now) OR (apporteur_id = ( SELECT auth.uid() AS uid)) OR ((( SELECT get_user_role() AS get_user_role) = 'apporteur'::text) AND ((apporteur_id = ( SELECT auth.uid() AS uid)) OR ((assigned_to = ( SELECT auth.uid() AS uid)) AND (COALESCE(assigned_at, 'infinity'::timestamptz) > COALESCE(( SELECT moi_ancien_collaborateur_le()), '-infinity'::timestamptz))))) OR ((( SELECT get_user_role() AS get_user_role) = 'collaborateur'::text) AND ((assigned_to = ( SELECT auth.uid() AS uid)) OR ((assigned_to IS NULL) AND (recycled_at IS NULL) AND (status <> ALL (statuts_dm())) AND (EXISTS ( SELECT 1
           FROM profiles p
          WHERE ((p.id = ( SELECT auth.uid() AS uid)) AND (p.collaborateur_level = 'confirme'::text))))))));

-- 4. Passage en apporteur (bouton « Désactiver » de la page Équipe, CEO seul)
CREATE OR REPLACE FUNCTION public.basculer_en_apporteur(p_user uuid)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER
SET search_path TO 'public'
AS $$
DECLARE
  v_p public.profiles%ROWTYPE;
  v_fiches int := 0;
BEGIN
  IF auth.uid() IS NOT NULL AND coalesce(public.get_user_role(), '') <> 'ceo' THEN
    RAISE EXCEPTION 'Seul le CEO peut désactiver un collaborateur.' USING errcode = '42501';
  END IF;

  SELECT * INTO v_p FROM public.profiles WHERE id = p_user FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Profil introuvable';
  END IF;
  IF v_p.role <> 'collaborateur' OR NOT coalesce(v_p.is_also_apporteur, false) THEN
    RAISE EXCEPTION '% n''est pas un collaborateur avec un espace apporteur.', v_p.full_name;
  END IF;

  v_fiches := public.liberer_fiches_a_traiter(
    p_user,
    'Passage en apporteur de ' || coalesce(v_p.full_name, 'ce collaborateur') || ' : fiche remise dans les leads à traiter'
  );

  UPDATE public.profiles
     SET role = 'apporteur',
         collaborateur_level = NULL,
         is_also_apporteur = false,
         is_active = true,
         can_assign_leads = false,
         ancien_collaborateur_le = now()
   WHERE id = p_user;

  RETURN jsonb_build_object('fiches_remises', v_fiches);
END $$;
REVOKE ALL ON FUNCTION public.basculer_en_apporteur(uuid) FROM public, anon;
GRANT EXECUTE ON FUNCTION public.basculer_en_apporteur(uuid) TO authenticated;

-- 5. Rattrapage : les collaborateurs déjà désactivés qui ont un espace apporteur
SELECT public.basculer_en_apporteur(id)
  FROM public.profiles
 WHERE role = 'collaborateur' AND is_active = false AND is_also_apporteur;
