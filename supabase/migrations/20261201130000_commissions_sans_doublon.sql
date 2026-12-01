-- Commissions en double sur une échéance (remontée de Sidali, 01/12/2026).
--
-- Cause : quand une échéance est créée, la règle automatique
-- create_commission_on_payment_insert pose déjà la commission de l'apporteur.
-- Les écrans qui créent des échéances recopient ensuite TOUTES les commissions
-- d'une échéance modèle (apporteur compris) : « Replanifier »
-- (ReschedulePaymentsModal), add_payment_admin, recalculate_remaining_payments.
-- L'apporteur se retrouvait donc deux fois. Cas réel : Replanifier du 21/11 sur
-- la vente de Clarino Giovanni Brasse (échéances 9, 10, 11).
--
-- Protection : une échéance ne peut pas avoir deux commissions pour le même
-- bénéficiaire et le même rôle.
--   · même pourcentage → la seconde est ignorée en silence (vrai doublon) ;
--   · pourcentage différent → refus explicite (modifier le pourcentage de la
--     ligne existante plutôt que d'en ajouter une seconde).
-- Les commissions « globales » (sans échéance) ne sont pas concernées : elles
-- sont éclatées par échéance par split_commission_on_insert, et chaque ligne
-- éclatée passe à son tour par ce contrôle.

CREATE OR REPLACE FUNCTION public.tg_commission_sans_doublon()
RETURNS trigger
LANGUAGE plpgsql
SET search_path TO 'public'
AS $$
DECLARE
  v_existante public.commissions%ROWTYPE;
  v_benef text := coalesce(NEW.beneficiary_user_id::text, NEW.beneficiary_external, '');
BEGIN
  IF NEW.payment_id IS NULL THEN
    RETURN NEW;
  END IF;

  -- Deux créations simultanées passent l'une après l'autre.
  PERFORM pg_advisory_xact_lock(hashtext('commission:' || NEW.payment_id || ':' || v_benef || ':' || NEW.role));

  SELECT * INTO v_existante
    FROM public.commissions c
   WHERE c.payment_id = NEW.payment_id
     AND c.role = NEW.role
     AND coalesce(c.beneficiary_user_id::text, c.beneficiary_external, '') = v_benef
   LIMIT 1;

  IF NOT FOUND THEN
    RETURN NEW;
  END IF;

  IF v_existante.percentage IS NOT DISTINCT FROM NEW.percentage THEN
    RETURN NULL;  -- doublon exact : on garde la ligne existante
  END IF;

  RAISE EXCEPTION 'Ce bénéficiaire a déjà une commission « % » sur cette échéance (% %%). Modifie son pourcentage au lieu d''en ajouter une seconde.',
    NEW.role, v_existante.percentage
    USING errcode = '23505';
END $$;

DROP TRIGGER IF EXISTS trg_commission_sans_doublon ON public.commissions;
CREATE TRIGGER trg_commission_sans_doublon
  BEFORE INSERT ON public.commissions
  FOR EACH ROW EXECUTE FUNCTION public.tg_commission_sans_doublon();

-- Nettoyage des 3 doublons signalés (lignes créées en second, non facturées).
DELETE FROM public.commissions
 WHERE id IN ('58ead147-e5c7-441e-93be-5c995a07b652',
              'ff024c2a-5df6-447f-ba3e-a973d803818c',
              '4434d7e0-3f21-4ae8-b224-768fd49cc27f')
   AND status IN ('due', 'pending');
