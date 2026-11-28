-- ═══════════════════════════════════════════════════════════════════════════
-- Moteur de rendez-vous : synchronisation agenda → plateforme toutes les 5 min (28/11/2026)
--
-- Demande de Hassan : synchronisation dans les deux sens. La plateforme écrit
-- déjà dans l'agenda perso des hôtes ; cette tâche fait le chemin inverse
-- (événement supprimé ou déplacé dans Google / Outlook, call annulé dans
-- Mes Calls) via l'edge function agenda-synchro, protégée par un jeton interne
-- généré ici (jamais écrit dans le dépôt).
--
-- Appliqué en base le 28/11/2026 (testé d'abord dans une transaction annulée).
-- ═══════════════════════════════════════════════════════════════════════════

insert into public.secrets_internes (cle, valeur)
values ('agenda_synchro', encode(extensions.gen_random_bytes(32), 'hex'))
on conflict (cle) do nothing;

create or replace function public.tick_agenda_synchro()
returns bigint
language plpgsql
security definer
set search_path to 'public', 'extensions'
as $$
begin
  -- Rien à faire tant qu'aucun rendez-vous à venir n'existe (agendas pas encore ouverts).
  if not exists (select 1 from public.agenda_rdv where statut = 'confirme' and fin > now() - interval '2 hours') then
    return null;
  end if;
  return net.http_post(
    url := 'https://ktvszjzryabjgxyobtyc.supabase.co/functions/v1/agenda-synchro',
    body := '{}'::jsonb,
    headers := jsonb_build_object(
      'Content-Type', 'application/json',
      'x-jeton-interne', (select valeur from public.secrets_internes where cle = 'agenda_synchro')
    ),
    timeout_milliseconds := 120000
  );
end;
$$;
revoke all on function public.tick_agenda_synchro() from public, anon, authenticated;

do $$
begin
  if exists (select 1 from cron.job where jobname = 'agenda_synchro') then
    perform cron.unschedule('agenda_synchro');
  end if;
  perform cron.schedule('agenda_synchro', '*/5 * * * *', $cmd$ select public.tick_agenda_synchro() $cmd$);
end $$;
