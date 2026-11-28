-- ═══════════════════════════════════════════════════════════════════════════
-- Moteur de rendez-vous : connexion de l'agenda personnel (28/11/2026)
--
-- Chaque « Connecter mon agenda » crée un état OAuth à usage unique, valable
-- 10 minutes, avec le vérificateur PKCE. Au retour de Google (ou Microsoft),
-- l'edge function `agenda-connexion` retrouve la personne par cet état, puis le
-- supprime. Personne d'autre que la clé service n'y accède (RLS sans policy).
--
-- Appliqué en base le 28/11/2026 (testé d'abord dans une transaction annulée).
-- ═══════════════════════════════════════════════════════════════════════════

create table public.agenda_oauth_etats (
  etat         text primary key check (length(etat) >= 32),
  hote_id      uuid not null references public.agenda_hotes(hote_id) on delete cascade,
  fournisseur  text not null check (fournisseur in ('google', 'microsoft')),
  verificateur text not null check (length(verificateur) >= 43),
  expire_le    timestamptz not null default now() + interval '10 minutes',
  created_at   timestamptz not null default now()
);
create index agenda_oauth_etats_expire on public.agenda_oauth_etats (expire_le);

alter table public.agenda_oauth_etats enable row level security;
revoke all on public.agenda_oauth_etats from anon, authenticated;

comment on table public.agenda_oauth_etats is
  'États OAuth à usage unique (10 min) pour « Connecter mon agenda ». Clé service uniquement.';
