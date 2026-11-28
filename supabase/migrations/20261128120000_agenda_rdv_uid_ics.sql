-- ═══════════════════════════════════════════════════════════════════════════
-- Moteur de rendez-vous : identifiant stable de l'invitation agenda (28/11/2026)
--
-- Les e-mails joignent une invitation .ics. Pour qu'un rendez-vous DÉPLACÉ
-- mette à jour l'événement déjà présent dans l'agenda du prospect (au lieu d'en
-- créer un second), l'invitation garde le même UID d'un bout à l'autre de la
-- chaîne de décalages : le nouveau rendez-vous reprend l'uid_ics de l'ancien.
-- `sequence_ics` augmente à chaque envoi (exigé par les agendas pour appliquer
-- une mise à jour ou une annulation).
--
-- Appliqué en base le 28/11/2026 (testé d'abord dans une transaction annulée).
-- ═══════════════════════════════════════════════════════════════════════════
alter table public.agenda_rdv
  add column uid_ics text not null default (gen_random_uuid()::text || '@albarakaecosysteme.com'),
  add column sequence_ics int not null default 0;
