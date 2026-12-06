-- Échéance du 05/12/2026 : Stripe a prélevé 96,77 € au lieu de 100 € (fin d'abonnement réglée un jour trop tôt,
-- dernière période au prorata). Complément de 3,23 € prélevé le 06/12/2026 par une facture ponctuelle (accord de Hassan) :
-- l'échéance passe à 100 € ; les commissions encore dues sur cette échéance sont recalculées par le déclencheur existant.
update public.payments
   set amount = 100.00,
       notes = coalesce(notes, '') || E'\n[06/12/2026] 96,77 € prélevés le 05/12 (prorata) + 3,23 € prélevés le 06/12 par facture ponctuelle = 100 €.'
 where id = '54b6d131-9f7a-4b9f-a2e2-4f3ea23e0394'
   and amount = 96.77;
