-- Parcours Liberty : les scripts closing des modules 12 et 13 pointaient vers des fichiers effacés
-- lors de leur remplacement dans Setting/Closing (fichier partagé). On pointe vers les versions 2.
do $$
declare n int;
begin
  update chapitre_ressources r set url=v.url
    from (values ('25259166-5fa3-40fd-87da-2a071ade9d87'::uuid,'stockage:82856ebc-a2b1-4721-9fab-60ef63095125/0ba64206-SCRIPT-CLOSING-PASS-AL-BARAKA.docx','stockage:82856ebc-a2b1-4721-9fab-60ef63095125/72ea5dff-SCRIPT-CLOSING-PASS-AL-BARAKA-v2.pdf'),
                 ('3a17a53e-4163-4c22-a93f-6278841d1881'::uuid,'stockage:8ad1b35c-0fae-4715-8696-437c1a120f16/23c7aa52-SCRIPT-CLOSING-LIBERTY.docx','stockage:8ad1b35c-0fae-4715-8696-437c1a120f16/5979bb97-SCRIPT-CLOSING-LIBERTY-v2.pdf')) v(id,ancien,url)
   where r.id=v.id and r.url=v.ancien
     and exists (select 1 from storage.objects o where o.bucket_id='formation-resources' and 'stockage:'||o.name=v.url);
  get diagnostics n = row_count;
  if n<>2 then raise exception 'attendu 2, obtenu %',n; end if;
end $$;
