-- Quatre fonctions lancées par nos tâches automatiques répondaient à n'importe quel
-- appel. Elles exigent désormais un jeton tiré au hasard ici même (secrets_internes,
-- illisible pour les visiteurs et les comptes connectés). Les horaires ne changent pas.
insert into public.secrets_internes (cle, valeur)
select k, encode(extensions.gen_random_bytes(32), 'hex') from unnest(array['paiements', 'nettoyage']) k
on conflict (cle) do nothing;

select cron.schedule(t.nom, t.horaire, format($cmd$
  select net.http_post(
    url := 'https://ktvszjzryabjgxyobtyc.supabase.co/functions/v1/%s',
    headers := jsonb_build_object('Content-Type', 'application/json',
      'x-jeton-interne', (select valeur from public.secrets_internes where cle = %L)),
    body := %L::jsonb,
    timeout_milliseconds := %s) $cmd$, t.fonction, t.cle, t.corps, t.delai))
from (values
  ('controle_echeanciers',       '30 7 * * *', 'controle-echeanciers', 'paiements', '{}',                 120000),
  ('sync-stripe-payments-daily', '0 5 * * *',  'sync-stripe-payments', 'paiements', '{"dry_run": false}', 120000),
  ('studio_nettoyage',           '30 3 * * *', 'studio-nettoyage',     'nettoyage', '{}',                 60000),
  ('appels_nettoyage',           '45 3 * * *', 'appels-nettoyage',     'nettoyage', '{}',                 60000)
) as t(nom, horaire, fonction, cle, corps, delai);
