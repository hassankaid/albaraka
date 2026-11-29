-- Assistant équipe (29/11/2026) : dans la liste de l'équipe, distinguer les leads
-- « à traiter » par un setter (À qualifier, À relancer, Pas de réponse, Rappel
-- demandé) des leads ouverts : un closer comme Hedi a 230 « Call booké » qui ne
-- sont pas du travail en attente de setting. Constaté au premier essai.
drop function if exists public.ae_equipe();
create function public.ae_equipe()
returns table (user_id uuid, nom text, role text, setter_dm boolean, peut_attribuer boolean,
               leads_en_portefeuille integer, leads_a_traiter integer, calls_bookes integer, derniere_action timestamptz)
language plpgsql stable security definer set search_path = public as $$
begin
  perform public._ae_garde();
  return query
  select p.id, p.full_name, p.role, coalesce(p.is_setter_dm, false), coalesce(p.can_assign_leads, false) or p.role = 'ceo',
         (select count(*)::int from public.leads l
           where l.assigned_to = p.id
             and l.status not in ('close', 'perdu', 'pas_qualifie', 'faux_numero', 'perdu_definitif', 'converti')),
         (select count(*)::int from public.leads l
           where l.assigned_to = p.id
             and l.status in ('a_qualifier', 'a_relancer', 'pas_de_reponse', 'rappel_demande', 'dm_a_contacter', 'contact_dm1', 'relance_dm1', 'relance_dm2')),
         (select count(*)::int from public.leads l where l.assigned_to = p.id and l.status = 'call_booke'),
         (select max(a.created_at) from public.lead_activities a where a.user_id = p.id)
    from public.profiles p
   where p.id in (select m.user_id from public._ae_membres() m)
   order by p.full_name;
end $$;
revoke all on function public.ae_equipe() from public, anon;
grant execute on function public.ae_equipe() to authenticated;
