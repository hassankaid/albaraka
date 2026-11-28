-- Moteur de rendez-vous (28/11/2026) : un call du moteur supprimé dans la
-- plateforme annule son rendez-vous partout (agenda de l'hôte, prospect).
-- Le déclencheur marque le rendez-vous ; la synchronisation (agenda-synchro,
-- toutes les 5 min) fait l'annulation avec les e-mails.
-- Appliqué en base le 28/11/2026 (testé d'abord dans une transaction annulée).
alter table public.agenda_rdv add column call_supprime_le timestamptz;

create or replace function public.agenda_call_supprime()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if old.calendly_event_id like 'agenda:%' then
    update public.agenda_rdv set call_supprime_le = now() where call_id = old.id and statut = 'confirme';
  end if;
  return old;
end $$;

create trigger agenda_call_supprime before delete on public.calls
  for each row execute function public.agenda_call_supprime();
