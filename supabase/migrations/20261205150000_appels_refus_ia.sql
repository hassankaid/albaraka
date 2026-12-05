-- Analyse d'appels : quand le service d'IA refuse les demandes (crédit épuisé, clé refusée),
-- le CEO est prévenu avec la raison exacte d'OpenRouter. Le message affiché au coach disait
-- « L'équipe est prévenue » sans que personne ne le soit (panne du 05/12/2026).
-- p_detail : la raison technique ; elle ne va qu'aux CEO, jamais au coach ni à l'élève.
-- Une seule alerte par CEO toutes les 30 minutes, même si plusieurs analyses échouent.

drop function if exists public.appel_job_erreur(uuid, text, text);

create or replace function public.appel_job_erreur(p_id uuid, p_jeton text, p_message text, p_detail text default null)
returns void
language plpgsql security definer set search_path = public
as $$
declare
  a appels_analyses;
begin
  a := _appel_job(p_id, p_jeton);
  update appels_analyses
     set statut = 'erreur', etape = null, erreur = left(p_message, 1000), jeton_hash = null, maj_le = now()
   where id = p_id;
  if a.coach_id is not null then
    insert into notifications (user_id, type, title, body, link, metadata)
    values (a.coach_id, 'appel_erreur', 'L''analyse d''appel n''a pas abouti', left(p_message, 300),
            '/coaching/analyse-appels/' || p_id, jsonb_build_object('appel_id', p_id));
  end if;
  if nullif(trim(p_detail), '') is not null then
    insert into notifications (user_id, type, title, body, link, metadata)
    select p.id, 'appel_erreur_ia', 'Analyse d''appels : le service d''IA refuse les demandes',
           left('Vérifie le crédit OpenRouter. Réponse du service : ' || p_detail, 500),
           '/coaching/analyse-appels/' || p_id, jsonb_build_object('appel_id', p_id)
      from profiles p
     where p.role = 'ceo'
       and not exists (select 1 from notifications n
                        where n.user_id = p.id and n.type = 'appel_erreur_ia'
                          and n.created_at > now() - interval '30 minutes');
  end if;
end $$;

revoke all on function public.appel_job_erreur(uuid, text, text, text) from public;
grant execute on function public.appel_job_erreur(uuid, text, text, text) to anon, authenticated;
