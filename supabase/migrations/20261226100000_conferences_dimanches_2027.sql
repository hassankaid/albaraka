-- Les 52 dimanches de 2027 (demande du 26/12/2026) : la dernière fiche était celle du 27/12/2026, or les inscrits
-- basculent sur le dimanche suivant dès 11 h. Heure, Zoom et vidéos repris de la fiche du 27/12/2026.
-- Le groupe WhatsApp reste vide : il change chaque semaine et se renseigne dans Admin > Conférences.
insert into public.conferences (conference_date, token, status, starts_at_local, video_duration_min, calendly_url, zoom_url, zoom_passcode, video1_url, video2_url, video3_url, envois_auto)
select j::date, 'ALB-CF-' || upper(substr(replace(gen_random_uuid()::text, '-', ''), 1, 8)), 'scheduled',
       m.starts_at_local, m.video_duration_min, m.calendly_url, m.zoom_url, m.zoom_passcode, m.video1_url, m.video2_url, m.video3_url, true
from generate_series(date '2027-01-03', date '2027-12-26', interval '7 days') j
cross join (select * from public.conferences where conference_date = date '2026-12-27') m
on conflict (conference_date) do nothing;
