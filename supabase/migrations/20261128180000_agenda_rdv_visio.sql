-- Moteur de rendez-vous (28/11/2026) : réunion Zoom propre à chaque rendez-vous
-- des agendas en visio (coaching), comme Calendly. Créée, déplacée et supprimée
-- par le moteur (application Zoom « Al Baraka Agenda », serveur à serveur).
-- Appliqué en base le 28/11/2026.
alter table public.agenda_rdv
  add column visio_id text,
  add column visio_url text;
