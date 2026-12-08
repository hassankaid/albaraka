-- Correctif du 08/12/2026 (refonte des follow-up) : un call encore « Planifié » doit
-- pouvoir passer en « Follow up » dès qu'il a eu lieu (cas courant : le closer traite
-- son call juste après l'appel). Seuls un call annulé ou un call encore à venir sont refusés.
do $$
declare d text;
begin
  select pg_get_functiondef('public.mettre_call_en_follow_up(uuid, date, time, text, text)'::regprocedure) into d;
  if position('if c.status in (''planifie'', ''annule'') then' in d) = 0 then
    raise exception 'mettre_call_en_follow_up : texte attendu introuvable';
  end if;
  d := replace(d, 'select id, status, assigned_to, contact_id, lead_id, raw_full_name, raw_phone into c',
                  'select id, status, assigned_to, contact_id, lead_id, raw_full_name, raw_phone, scheduled_at into c');
  d := replace(d, 'if c.status in (''planifie'', ''annule'') then',
                  'if c.status = ''annule'' or (c.status = ''planifie'' and c.scheduled_at > now() + interval ''15 minutes'') then');
  execute d;
end $$;
