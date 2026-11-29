-- Rôle de commission « Setter/Closer » (demande de Sidali, 29/11/2026) :
-- « Tu peux me rajouter à cet endroit le rôle Setter/Closer et mettre une
-- automatisation de 15 % de com ? » (fenêtre « Commissions » d'une vente).
--
-- Une seule personne a fait le setting ET le closing : une seule ligne de
-- commission, 15 % proposés automatiquement (modifiables), comme le Coach.
-- Dans les classements, la vente compte pour elle dans les deux podiums
-- (setter et closer). Les commissions par échéance copient déjà le rôle tel
-- quel (split_commission_on_insert), rien à changer de ce côté.

alter table public.commissions drop constraint if exists commissions_role_check;
alter table public.commissions add constraint commissions_role_check
  check (role = any (array['apporteur'::text, 'setter'::text, 'closer'::text, 'setter_closer'::text, 'agence_marketing'::text, 'coach'::text]));

-- Classement de l'équipe sur une période : setter_closer compte comme setter et comme closer
CREATE OR REPLACE FUNCTION public.team_sales_rankings(p_from timestamp with time zone, p_to timestamp with time zone)
 RETURNS TABLE(role text, user_id uuid, full_name text, nb_ventes integer, montant_total_ht numeric, montant_commissions numeric)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
BEGIN
  IF NOT is_ceo(auth.uid()) THEN
    RAISE EXCEPTION 'Reserve au CEO';
  END IF;
  RETURN QUERY
    WITH c AS (
      SELECT r.role_compte AS r_role, cm.beneficiary_user_id AS r_user, cm.sale_id, cm.amount, s.amount_ht
        FROM public.commissions cm
        JOIN public.sales s ON s.id = cm.sale_id
        CROSS JOIN LATERAL unnest(CASE WHEN cm.role = 'setter_closer' THEN array['setter', 'closer'] ELSE array[cm.role] END) AS r(role_compte)
       WHERE cm.role IN ('setter', 'closer', 'setter_closer', 'apporteur')
         AND cm.beneficiary_user_id IS NOT NULL
         AND s.sold_at IS NOT NULL
         AND s.sold_at >= p_from
         AND s.sold_at < p_to
    ),
    sales_totals AS (
      SELECT x.r_role, x.r_user, count(*)::int AS n_ventes, sum(x.amount_ht)::numeric AS m_ht
        FROM (SELECT DISTINCT c.r_role, c.r_user, c.sale_id, c.amount_ht FROM c) x
       GROUP BY 1, 2
    ),
    commissions_totals AS (
      SELECT c.r_role, c.r_user, sum(c.amount)::numeric AS m_comm FROM c GROUP BY 1, 2
    )
    SELECT st.r_role, st.r_user, pr.full_name, st.n_ventes, st.m_ht, ct.m_comm
      FROM sales_totals st
      JOIN commissions_totals ct ON ct.r_role = st.r_role AND ct.r_user = st.r_user
      JOIN public.profiles pr ON pr.id = st.r_user
     ORDER BY st.r_role, st.n_ventes DESC, st.m_ht DESC;
END;
$function$;

-- Classement de l'équipe pour une conférence : même règle
CREATE OR REPLACE FUNCTION public.equipe_classement_conference(p_conference date)
 RETURNS TABLE(role text, user_id uuid, full_name text, nb_ventes integer, montant_total_ht numeric, montant_commissions numeric)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
BEGIN
  IF NOT is_ceo(auth.uid()) THEN
    RAISE EXCEPTION 'Reserve au CEO';
  END IF;
  RETURN QUERY
  WITH c AS (
    SELECT r.role_compte AS r_role, cm.beneficiary_user_id AS r_user, cm.sale_id, cm.amount, s.amount_ht
      FROM public.commissions cm
      JOIN public.sales s ON s.id = cm.sale_id
      CROSS JOIN LATERAL unnest(CASE WHEN cm.role = 'setter_closer' THEN array['setter', 'closer'] ELSE array[cm.role] END) AS r(role_compte)
     WHERE cm.role IN ('setter', 'closer', 'setter_closer', 'apporteur')
       AND cm.beneficiary_user_id IS NOT NULL
       AND s.conference_date = p_conference
       AND s.sale_type IS DISTINCT FROM 'studio'
  ),
  ventes AS (
    SELECT x.r_role, x.r_user, count(*)::int AS n, sum(x.amount_ht)::numeric AS ht
      FROM (SELECT DISTINCT c.r_role, c.r_user, c.sale_id, c.amount_ht FROM c) x
     GROUP BY 1, 2
  ),
  comm AS (
    SELECT c.r_role, c.r_user, sum(c.amount)::numeric AS m FROM c GROUP BY 1, 2
  )
  SELECT v.r_role, v.r_user, pr.full_name, v.n, v.ht, coalesce(cm.m, 0)
    FROM ventes v
    JOIN public.profiles pr ON pr.id = v.r_user
    LEFT JOIN comm cm ON cm.r_role = v.r_role AND cm.r_user = v.r_user
   ORDER BY v.r_role, v.n DESC, v.ht DESC;
END;
$function$;
