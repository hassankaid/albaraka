-- Échéance récupérée par le recouvrement (demande de Sidali, 01/12/2026).
--
-- Une échéance impayée passe « perdue » : ses commissions sont annulées et une
-- facture REC part au cabinet d'avocats. Quand le cabinet récupère de l'argent,
-- il n'y avait aucun moyen de la repasser en payée : plus aucun bouton sur une
-- échéance perdue, et même forcée en « payée », ses commissions restaient
-- annulées (sync_commission_status_on_payment ne réactive que « pending »).
-- La vente, elle, restait « perdue » (compute_sale_payment_status la fige).
--
-- Décisions de Sidali (01/12/2026) :
--   1. Commissions calculées sur ce que la société garde réellement : montant
--      reçu du cabinet (frais du cabinet déjà déduits), moins un éventuel
--      remboursement au client.
--   2. Facture client créée, pas envoyée (géré par l'écran).
--   3. Récupération partielle possible : le montant reçu peut être inférieur
--      à l'échéance.
--   4. Accès à la formation rouvert dès que le paiement est récupéré.
--
-- Le montant de l'échéance devient ce montant gardé : c'est la base de toutes
-- les commissions (rebalance_commission_group recalcule toujours à partir de
-- payments.amount), donc un recalcul ultérieur reste juste. Le montant
-- d'origine reste sur la facture REC (factures_recouvrement.montant) et dans le
-- journal ; l'écart = frais de recouvrement.

DROP FUNCTION IF EXISTS public.marquer_echeance_recuperee(uuid, date);

CREATE OR REPLACE FUNCTION public.marquer_echeance_recuperee(
  p_payment_id   uuid,
  p_paye_le      date,
  p_montant_recu numeric,
  p_rembourse    numeric DEFAULT 0
)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER
SET search_path TO 'public'
AS $$
DECLARE
  v_p        public.payments%ROWTYPE;
  v_rec      text;
  v_base     numeric;
  v_rembourse numeric := round(coalesce(p_rembourse, 0), 2);
  v_recu     numeric := round(p_montant_recu, 2);
  v_nb       int := 0;
  v_vente    text;
  v_eleve    uuid;
  v_pass     public.pass_type;
  v_acces    boolean := false;
BEGIN
  IF auth.uid() IS NOT NULL AND coalesce(public.get_user_role(), '') <> 'ceo' THEN
    RAISE EXCEPTION 'Seul le CEO peut enregistrer une échéance récupérée.' USING errcode = '42501';
  END IF;

  SELECT * INTO v_p FROM public.payments WHERE id = p_payment_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Échéance introuvable.';
  END IF;
  IF v_p.status <> 'lost' THEN
    RAISE EXCEPTION 'Cette échéance n''est pas perdue : rien à récupérer.';
  END IF;

  SELECT numero INTO v_rec FROM public.factures_recouvrement WHERE payment_id = p_payment_id;
  IF v_rec IS NULL THEN
    RAISE EXCEPTION 'Cette échéance n''a pas de facture de recouvrement.';
  END IF;

  IF p_paye_le IS NULL OR p_paye_le > (now() AT TIME ZONE 'Europe/Paris')::date THEN
    RAISE EXCEPTION 'Date d''encaissement invalide.';
  END IF;
  IF v_recu IS NULL OR v_recu <= 0 OR v_recu > v_p.amount THEN
    RAISE EXCEPTION 'Le montant reçu doit être compris entre 0 et % €.', v_p.amount;
  END IF;
  IF v_rembourse < 0 OR v_rembourse >= v_recu THEN
    RAISE EXCEPTION 'Le remboursement doit être inférieur au montant reçu.';
  END IF;
  v_base := v_recu - v_rembourse;

  -- Le montant change d'abord : les commissions sont recalculées sur la base
  -- (trigger update_commission_on_payment_amount → rebalance_commission_group).
  UPDATE public.payments
     SET amount  = v_base,
         status  = 'paid',
         paid_at = p_paye_le,
         notes   = concat_ws(E'\n', nullif(notes, ''),
                     'Récupéré par le recouvrement (' || v_rec || ') le ' || to_char(p_paye_le, 'DD/MM/YYYY')
                     || ' : ' || replace(to_char(v_recu, 'FM999999990.00'), '.', ',') || ' € reçus du cabinet sur '
                     || replace(to_char(v_p.amount, 'FM999999990.00'), '.', ',') || ' €'
                     || CASE WHEN v_rembourse > 0 THEN ', dont ' || replace(to_char(v_rembourse, 'FM999999990.00'), '.', ',') || ' € remboursés au client' ELSE '' END
                     || '. Base des commissions : ' || replace(to_char(v_base, 'FM999999990.00'), '.', ',') || ' €.')
   WHERE id = p_payment_id;

  UPDATE public.commissions
     SET status = 'due', paid_at = NULL
   WHERE payment_id = p_payment_id AND status = 'cancelled';
  GET DIAGNOSTICS v_nb = ROW_COUNT;

  -- La vente était figée sur « perdue » : on la recalcule.
  UPDATE public.sales SET payment_status = NULL WHERE id = v_p.sale_id;
  UPDATE public.sales SET payment_status = public.compute_sale_payment_status(v_p.sale_id)
   WHERE id = v_p.sale_id
   RETURNING payment_status INTO v_vente;

  -- Accès à la formation : rouvert si l'élève n'a plus aucun pass actif.
  SELECT pr.id INTO v_eleve
    FROM public.payments p
    JOIN public.contacts c ON c.id = p.contact_id
    JOIN public.profiles pr ON lower(pr.email) = lower(c.email)
   WHERE p.id = p_payment_id
   LIMIT 1;
  IF v_eleve IS NOT NULL
     AND NOT EXISTS (SELECT 1 FROM public.user_passes WHERE user_id = v_eleve AND revoked_at IS NULL) THEN
    SELECT pass_type INTO v_pass FROM public.user_passes
     WHERE user_id = v_eleve ORDER BY revoked_at DESC NULLS LAST LIMIT 1;
    IF v_pass IS NOT NULL THEN
      INSERT INTO public.user_passes (user_id, pass_type, granted_by, notes)
      VALUES (v_eleve, v_pass, auth.uid(), 'Rouvert : échéance récupérée par le recouvrement (' || v_rec || ')');
      v_acces := true;
    END IF;
  END IF;

  INSERT INTO public.payment_audit_log (payment_id, sale_id, actor_id, action, old_values, new_values)
  VALUES (p_payment_id, v_p.sale_id, auth.uid(), 'update',
          jsonb_build_object('status', 'lost', 'amount', v_p.amount),
          jsonb_build_object('motif', 'recupere_recouvrement', 'status', 'paid', 'paid_at', p_paye_le,
                             'rec', v_rec, 'montant_recu', v_recu, 'rembourse_client', v_rembourse,
                             'base_commissions', v_base, 'commissions_reactivees', v_nb, 'acces_rouvert', v_acces));

  RETURN jsonb_build_object('rec', v_rec, 'base', v_base, 'montant_initial', v_p.amount,
                            'commissions_reactivees', v_nb, 'statut_vente', v_vente, 'acces_rouvert', v_acces);
END $$;

REVOKE ALL ON FUNCTION public.marquer_echeance_recuperee(uuid, date, numeric, numeric) FROM public, anon;
GRANT EXECUTE ON FUNCTION public.marquer_echeance_recuperee(uuid, date, numeric, numeric) TO authenticated;
