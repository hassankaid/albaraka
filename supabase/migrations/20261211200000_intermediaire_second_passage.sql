-- Fiches procédures (11/12/2026, validé par Sidali) : un lead confié à un setter
-- intermédiaire compte toujours comme un 2e passage. Ses relances vont de 4 à 6
-- et la Relance 6 le classe en « Perdu » ; il ne repart jamais dans « À recycler »
-- par la Relance 3.

create or replace function public.tg_leads_relance()
 returns trigger
 language plpgsql
 set search_path to 'public'
as $function$
declare
  v_inter boolean := false;
begin
  -- un passage « sans réponse » est définitivement acquis
  if tg_op = 'UPDATE' then
    new.relance_passage_fait := new.relance_passage_fait or old.relance_passage_fait;
  end if;
  if new.status in ('pas_de_reponse', 'pas_de_reponse_post_conference') then
    new.relance_passage_fait := true;
  end if;

  -- chez un setter intermédiaire, c'est toujours le 2e passage
  if new.assigned_to is not null then
    select exists (select 1 from profiles p where p.id = new.assigned_to
                    and p.role = 'collaborateur' and p.collaborateur_level = 'intermediaire')
      into v_inter;
    if v_inter then
      new.relance_passage_fait := true;
    end if;
  end if;

  if new.status is distinct from 'a_relancer' then
    new.relance_etape := null;
    new.relance_derniere_le := null;
  elsif tg_op = 'INSERT' or old.status is distinct from 'a_relancer' then
    -- entrée dans le process : Relance 1, ou Relance 4 au 2e passage
    new.relance_etape := case when new.relance_passage_fait then 4 else 1 end;
    new.relance_derniere_le := null;
  elsif coalesce(current_setting('albaraka.relance', true), '') <> 'marquer' then
    -- seule marquer_relance_faite fait avancer le compteur
    new.relance_etape := coalesce(old.relance_etape, case when new.relance_passage_fait then 4 else 1 end);
    new.relance_derniere_le := old.relance_derniere_le;
    -- lead « À relancer » confié à un intermédiaire en cours de 1er passage : 1-3 → 4-6
    if v_inter and new.relance_etape <= 3 then
      new.relance_etape := new.relance_etape + 3;
    end if;
  end if;
  return new;
end;
$function$;

-- Rattrapage : leads déjà chez un intermédiaire actif
update public.leads l
   set relance_passage_fait = true
  from public.profiles p
 where p.id = l.assigned_to and p.role = 'collaborateur' and p.collaborateur_level = 'intermediaire'
   and not coalesce(l.relance_passage_fait, false);
