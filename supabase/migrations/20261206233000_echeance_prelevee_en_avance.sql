-- Échéance 2/8 d'un Pass (prévue le 16/12/2026) prélevée en avance le 06/12/2026, à la demande de la cliente
-- (accord de Hassan) : facture ponctuelle Stripe « Débiter immédiatement » de 250 €, puis prélèvements de
-- l'abonnement suspendus jusqu'au 17/12 avec annulation des factures (celle du 16/12 est annulée).
-- Les échéances suivantes (16/01 → 16/06/2027) restent inchangées.
update public.payments
   set status = 'paid',
       paid_at = '2026-12-06T16:47:10Z',
       stripe_payment_intent_id = 'pi_3UjiaeJX0OcQy7IO1UfEkTAQ',
       stripe_invoice_id = 'in_1UjiZ1JX0OcQy7IO7BfwKclM',
       notes = coalesce(notes || E'\n', '') || '[06/12/2026] Prélevée en avance le 06/12 (facture ponctuelle Stripe) au lieu du 16/12 ; facture du 16/12 annulée par la suspension des prélèvements.'
 where id = '3c3b951c-8f14-4efa-b854-ab77236345cb'
   and status = 'pending';
