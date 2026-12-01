-- Échéance récupérée par le recouvrement (demande de Sidali, 01/12/2026).
--
-- Une échéance impayée passe « perdue » : ses commissions sont annulées et une
-- facture REC part au cabinet d'avocats. Quand le cabinet récupère la somme, il
-- n'y avait aucun moyen de la repasser en payée : plus aucun bouton sur une
-- échéance perdue, et même forcée en « payée », ses commissions restaient
-- annulées (sync_commission_status_on_payment ne réactive que « pending »).
-- La vente, elle, restait « perdue » (compute_sale_payment_status la fige).
--
-- marquer_echeance_recuperee (CEO seul) :
--   · seulement une échéance perdue qui a sa facture REC ;
--   · l'échéance passe payée à la date d'encaissement réelle ;
--   · ses commissions annulées redeviennent « à payer » (mêmes personnes,
--     mêmes montants) ;
--   · la REC reste ; mention dans les notes de l'échéance ;
--   · le statut de la vente est recalculé ;
--   · trace dans payment_audit_log.
-- La facture client (FAC) est produite ensuite par generate-client-invoice,
-- avec ou sans envoi au client selon le choix fait dans l'écran.

CREATE OR REPLACE FUNCTION public.marquer_echeance_recuperee(p_payment_id uuid, p_paye_le date)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER
SET search_path TO 'public'
AS $$
DECLARE
  v_p   public.payments%ROWTYPE;
  v_rec text;
  v_nb  int := 0;
  v_vente text;
BEGIN
  IF coalesce(public.get_user_role(), '') <> 'ceo' THEN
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

  UPDATE public.payments
     SET status  = 'paid',
         paid_at = p_paye_le,
         notes   = concat_ws(E'\n', nullif(notes, ''),
                     'Récupéré par le recouvrement (' || v_rec || '), encaissé le ' || to_char(p_paye_le, 'DD/MM/YYYY'))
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

  INSERT INTO public.payment_audit_log (payment_id, sale_id, actor_id, action, old_values, new_values)
  VALUES (p_payment_id, v_p.sale_id, auth.uid(), 'update',
          jsonb_build_object('status', 'lost'),
          jsonb_build_object('motif', 'recupere_recouvrement', 'status', 'paid', 'paid_at', p_paye_le, 'rec', v_rec, 'commissions_reactivees', v_nb));

  RETURN jsonb_build_object('rec', v_rec, 'commissions_reactivees', v_nb, 'statut_vente', v_vente);
END $$;

REVOKE ALL ON FUNCTION public.marquer_echeance_recuperee(uuid, date) FROM public, anon;
GRANT EXECUTE ON FUNCTION public.marquer_echeance_recuperee(uuid, date) TO authenticated;
