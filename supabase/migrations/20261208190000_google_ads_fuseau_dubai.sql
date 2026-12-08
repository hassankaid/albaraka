-- Le compte Google Ads (5343750139) est réglé sur (UTC+04:00) heure du Golfe,
-- comme Snap : ses journées de dépense vont de 21 h à 21 h, heure de Paris (en hiver).
-- Constaté le 08/12/2026 dans les paramètres du compte Google Ads.
update public.ads_comptes set fuseau = 'Asia/Dubai'
 where plateforme = 'google' and compte_id = '5343750139';
