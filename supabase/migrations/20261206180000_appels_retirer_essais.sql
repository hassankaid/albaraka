-- Appels des élèves : retrait des 3 appels d'essai faits pendant le chantier (accord de Hassan, 06/12/2026).
-- Seuls les appels marqués essai_de (créés en mode essai depuis le compte CEO) sont visés, avec leurs notifications.
-- Les fichiers audio du bucket « appels » sont supprimés à part, par l'API de stockage (suppression directe interdite en SQL).
with ids(id) as (values
  ('6adc68fc-697e-4ac2-af1e-b2ed3280374d'::uuid),
  ('8dc7fd13-afe1-456d-995d-9a321bf13c70'::uuid),
  ('7db5b86b-039c-439f-9bef-475a28a65fba'::uuid))
delete from public.notifications n
 using ids
 where coalesce(n.link, '') || coalesce(n.metadata::text, '') like '%' || ids.id::text || '%'
   and n.type like 'appel_%';

delete from public.appels_analyses
 where essai_de is not null
   and id in ('6adc68fc-697e-4ac2-af1e-b2ed3280374d',
              '8dc7fd13-afe1-456d-995d-9a321bf13c70',
              '7db5b86b-039c-439f-9bef-475a28a65fba');
