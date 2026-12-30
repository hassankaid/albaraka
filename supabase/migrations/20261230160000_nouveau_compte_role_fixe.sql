-- Un nouveau compte est toujours créé « apporteur ». Les autres rôles se donnent
-- ensuite, depuis la page Équipe, par l'administrateur.
create or replace function public.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path to 'public'
as $function$
begin
  insert into public.profiles (id, email, full_name, role)
  values (
    new.id,
    new.email,
    coalesce(new.raw_user_meta_data->>'full_name', split_part(new.email, '@', 1)),
    'apporteur'
  );
  return new;
end;
$function$;
