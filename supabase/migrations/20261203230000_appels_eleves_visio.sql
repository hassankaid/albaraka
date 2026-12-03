-- ─────────────────────────────────────────────────────────────────────────
-- Appels des élèves : roleplay en visio (cahier de Sidali du 07/11/2026, section 2).
-- La visio enregistre une voix par canal. La machine doit donc savoir comment l'appel
-- a été enregistré : appel_transcrire renvoie aussi « capture ». Rien d'autre ne change.
-- ─────────────────────────────────────────────────────────────────────────
create or replace function public.appel_transcrire(p_id uuid)
returns jsonb
language plpgsql security definer set search_path = public, extensions
as $$
declare
  v_uid uuid := auth.uid();
  a appels_analyses;
  v_jeton text := encode(gen_random_bytes(24), 'hex');
begin
  select * into a from appels_analyses where id = p_id for update;
  if not found or not (a.eleve_id = v_uid and a.origine = 'eleve' or appels_acces(v_uid)) then
    raise exception 'Appel introuvable';
  end if;
  if a.statut = 'en_cours' and a.lance_le > now() - interval '30 minutes' then
    raise exception 'La transcription de cet appel est déjà en cours';
  end if;
  if a.statut not in ('depose', 'erreur', 'en_cours') or a.transcription is not null then
    raise exception 'Cet appel n''attend pas de transcription';
  end if;
  if a.fichier_path is null then
    raise exception 'Le fichier de l''appel n''est pas encore déposé';
  end if;
  update appels_analyses
     set statut = 'en_cours', etape = 'demarrage', erreur = null, lance_le = now(),
         jeton_hash = encode(digest(v_jeton, 'sha256'), 'hex'), maj_le = now()
   where id = p_id;
  return jsonb_build_object('jeton', v_jeton, 'fichier_path', a.fichier_path, 'capture', a.capture);
end $$;
