-- Moteur de rendez-vous (28/11/2026) : l'agenda « Pôle vente » garde le type
-- d'appel que Calendly écrivait déjà dans calls (« PÔLE VENTE », nom brut, non
-- traduit par calls_enriched_base). Les calls pris par le moteur s'affichent
-- et se comptent donc exactement comme ceux de Calendly.
-- Appliqué en base le 28/11/2026.
update public.agenda_evenements set event_type = 'PÔLE VENTE' where cle = 'pole-vente' and event_type = 'pole_vente';
