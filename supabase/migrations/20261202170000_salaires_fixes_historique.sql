-- Salaires fixes : un changement ne réécrit plus les mois passés (02/12/2026).
--
-- Constat : une seule ligne salary_periods par personne, modifiée sur place
-- (montant et mois de début) depuis « Charges » ou depuis la page Factures.
-- Changer le fixe pour décembre en repoussant le début de la ligne à décembre
-- a laissé novembre sans fixe : la facture de novembre, générée ensuite, est
-- sortie sans sa ligne « Salaire fixe mensuel ».
--
-- 1. changer_salaire_fixe(période, montant, à partir de) : le changement
--    s'applique à partir d'un mois ; si ce mois est après le début de la
--    période, l'ancienne période est fermée la veille et une nouvelle commence
--    (les mois d'avant gardent leur montant). Renvoie les mois concernés déjà
--    facturés (leur facture ne change pas toute seule).
-- 2. Garde-fou tg_salary_periods_historique : un mois déjà facturé avec un
--    fixe, ou le mois précédent (celui qu'on s'apprête à facturer), ne peut
--    plus perdre son fixe ni en changer le montant par une modification
--    directe (dates, montant, suppression). Le passage par la fonction reste
--    possible pour une correction voulue.
--
-- Une période couvre le mois M si start_date <= 1er M et (end_date vide ou
-- end_date >= 1er M) : la même règle que generate-apporteur-invoice.

CREATE OR REPLACE FUNCTION public.tg_salary_periods_historique()
RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER
SET search_path TO 'public'
AS $$
DECLARE
  v_mois_courant   date := date_trunc('month', now() AT TIME ZONE 'Europe/Paris')::date;
  v_mois_precedent date := (date_trunc('month', now() AT TIME ZONE 'Europe/Paris') - interval '1 month')::date;
  v_premier        date;
  v_dernier        date;
  m                date;
  v_facture        boolean;
  v_libelle        text;
BEGIN
  IF TG_OP = 'UPDATE'
     AND NEW.profile_id = OLD.profile_id
     AND NEW.start_date = OLD.start_date
     AND NEW.end_date IS NOT DISTINCT FROM OLD.end_date
     AND NEW.amount = OLD.amount THEN
    RETURN NEW;
  END IF;

  -- Premier mois couvert par l'ancienne période (un début en cours de mois ne
  -- couvre que le mois suivant), dernier mois passé couvert.
  v_premier := CASE WHEN OLD.start_date = date_trunc('month', OLD.start_date)::date
                    THEN OLD.start_date
                    ELSE (date_trunc('month', OLD.start_date) + interval '1 month')::date END;
  v_dernier := CASE WHEN OLD.end_date IS NULL THEN v_mois_precedent
                    ELSE least(v_mois_precedent, date_trunc('month', OLD.end_date)::date) END;

  IF v_premier <= v_dernier THEN
    FOR m IN SELECT g::date FROM generate_series(v_premier, v_dernier, interval '1 month') g LOOP
      v_facture := EXISTS (
        SELECT 1 FROM public.apporteur_invoices i
          JOIN public.invoice_lines l ON l.invoice_id = i.id
         WHERE i.apporteur_id = OLD.profile_id
           AND make_date(i.period_year, i.period_month, 1) = m
           AND l.sale_id IS NULL AND l.client_name = 'Salaire fixe mensuel');
      CONTINUE WHEN NOT (v_facture OR m = v_mois_precedent);

      v_libelle := lower((ARRAY['janvier','février','mars','avril','mai','juin','juillet','août',
                                'septembre','octobre','novembre','décembre'])[extract(month FROM m)::int])
                   || ' ' || extract(year FROM m)::int;

      -- Montant changé sur ce mois sans passer par changer_salaire_fixe.
      IF TG_OP = 'UPDATE' AND NEW.amount <> OLD.amount
         AND NEW.profile_id = OLD.profile_id
         AND NEW.start_date <= m AND (NEW.end_date IS NULL OR NEW.end_date >= m)
         AND coalesce(current_setting('albaraka.salaire_fixe', true), '') <> 'on' THEN
        RAISE EXCEPTION 'Le fixe % % : utilise « Changer le montant » et choisis à partir de quel mois.',
          CASE WHEN left(v_libelle, 1) IN ('a', 'o') THEN 'd''' ELSE 'de ' END || v_libelle, CASE WHEN v_facture THEN 'est déjà facturé' ELSE 'n''est pas encore facturé' END
          USING errcode = '23514';
      END IF;

      -- Le mois reste-t-il couvert (par cette période ou une autre) ?
      CONTINUE WHEN TG_OP = 'UPDATE' AND NEW.profile_id = OLD.profile_id
                    AND NEW.start_date <= m AND (NEW.end_date IS NULL OR NEW.end_date >= m);
      CONTINUE WHEN EXISTS (
        SELECT 1 FROM public.salary_periods sp
         WHERE sp.profile_id = OLD.profile_id AND sp.id <> OLD.id
           AND sp.start_date <= m AND (sp.end_date IS NULL OR sp.end_date >= m));

      RAISE EXCEPTION 'Impossible : % perdrait son fixe (%). Pour un nouveau montant, utilise « Changer le montant » et choisis à partir de quel mois.',
        v_libelle, CASE WHEN v_facture THEN 'mois déjà facturé' ELSE 'mois pas encore facturé' END
        USING errcode = '23514';
    END LOOP;
  END IF;

  RETURN CASE WHEN TG_OP = 'DELETE' THEN OLD ELSE NEW END;
END $$;

DROP TRIGGER IF EXISTS trg_salary_periods_historique ON public.salary_periods;
CREATE TRIGGER trg_salary_periods_historique
  BEFORE UPDATE OR DELETE ON public.salary_periods
  FOR EACH ROW EXECUTE FUNCTION public.tg_salary_periods_historique();


CREATE OR REPLACE FUNCTION public.changer_salaire_fixe(
  p_period_id   uuid,
  p_montant     numeric,
  p_a_partir_de date
)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER
SET search_path TO 'public'
AS $$
DECLARE
  v_p      public.salary_periods%ROWTYPE;
  v_a      date := date_trunc('month', p_a_partir_de)::date;
  v_id     uuid;
  v_mode   text;
  v_deja   jsonb;
BEGIN
  IF auth.uid() IS NOT NULL AND coalesce(public.get_user_role(), '') <> 'ceo' THEN
    RAISE EXCEPTION 'Seul le CEO peut changer un salaire fixe.' USING errcode = '42501';
  END IF;
  IF p_montant IS NULL OR p_montant <= 0 THEN
    RAISE EXCEPTION 'Le montant doit être supérieur à 0 €.';
  END IF;
  IF v_a IS NULL THEN
    RAISE EXCEPTION 'Choisis le mois à partir duquel le montant change.';
  END IF;

  SELECT * INTO v_p FROM public.salary_periods WHERE id = p_period_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Salaire introuvable.';
  END IF;
  IF v_p.end_date IS NOT NULL AND v_a > v_p.end_date THEN
    RAISE EXCEPTION 'Ce salaire s''arrête avant ce mois : ajoute plutôt un nouveau salaire.';
  END IF;

  PERFORM set_config('albaraka.salaire_fixe', 'on', true);

  IF v_a <= v_p.start_date THEN
    -- Le changement couvre toute la période : correction sur place.
    UPDATE public.salary_periods SET amount = round(p_montant, 2) WHERE id = v_p.id;
    v_id := v_p.id;
    v_mode := 'remplace';
  ELSE
    -- Nouvelle période d'abord (le garde-fou vérifie que chaque mois reste couvert).
    INSERT INTO public.salary_periods (profile_id, amount, start_date, end_date)
    VALUES (v_p.profile_id, round(p_montant, 2), v_a, v_p.end_date)
    RETURNING id INTO v_id;
    UPDATE public.salary_periods SET end_date = (v_a - 1) WHERE id = v_p.id;
    v_mode := 'nouvelle';
  END IF;

  PERFORM set_config('albaraka.salaire_fixe', '', true);

  -- Mois concernés déjà facturés : leur facture ne change pas toute seule.
  SELECT coalesce(jsonb_agg(DISTINCT make_date(i.period_year, i.period_month, 1)), '[]'::jsonb)
    INTO v_deja
    FROM public.apporteur_invoices i
   WHERE i.apporteur_id = v_p.profile_id
     AND make_date(i.period_year, i.period_month, 1) >= greatest(v_a, date_trunc('month', v_p.start_date)::date)
     AND (v_p.end_date IS NULL OR make_date(i.period_year, i.period_month, 1) <= v_p.end_date);

  RETURN jsonb_build_object('periode_id', v_id, 'mode', v_mode, 'a_partir_de', v_a, 'deja_factures', v_deja);
END $$;

REVOKE ALL ON FUNCTION public.changer_salaire_fixe(uuid, numeric, date) FROM public, anon;
GRANT EXECUTE ON FUNCTION public.changer_salaire_fixe(uuid, numeric, date) TO authenticated;
