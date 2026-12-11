-- ─────────────────────────────────────────────────────────────────────────
-- « Réaffecter » un follow-up (demande de Sidali, 11/12/2026).
--
-- Un follow-up ouvert reste chez la personne qui l'a créé : rien ne permettait
-- de le confier à un autre membre de l'équipe.
--
-- Règles (même modèle que « Changer le closer » d'un call) :
--   - peuvent réaffecter : la personne qui suit le follow-up, ou le CEO ;
--   - on peut le confier au CEO ou à un collaborateur actif (closers_possibles) ;
--   - la date, l'heure, le motif et l'historique ne bougent pas ;
--   - la nouvelle personne est notifiée (avec le message facultatif) ; l'ancienne
--     aussi quand c'est le CEO qui réaffecte à sa place ;
--   - trace : colonnes confie_* sur le follow-up + une ligne dans l'historique
--     du call ou du lead d'origine ;
--   - le closer du call et le setter du lead ne changent pas (commissions intactes).
-- ─────────────────────────────────────────────────────────────────────────

alter table public.follow_ups
  add column if not exists confie_de uuid references public.profiles(id),
  add column if not exists confie_par uuid references public.profiles(id),
  add column if not exists confie_le timestamptz;

-- La personne qui reçoit un follow-up doit pouvoir lire le call d'origine :
-- c'est déjà le cas (CEO / collaborateurs lisent les calls). Rien à changer côté RLS
-- de follow_ups : la nouvelle personne devient responsable_id.

create or replace function public.reaffecter_follow_up(p_id uuid, p_nouveau uuid, p_message text default null)
returns void language plpgsql security definer set search_path to 'public' as $$
declare
  v_uid uuid := auth.uid();
  v_role text := coalesce(public.get_user_role(), '');
  f public.follow_ups;
  v_ancien uuid;
  v_nouveau_nom text;
  v_ancien_nom text;
  v_moi_nom text;
  v_nom text;
  v_message text := nullif(btrim(coalesce(p_message, '')), '');
  v_texte text;
begin
  if v_uid is null then raise exception 'Connexion requise'; end if;
  select * into f from public.follow_ups where id = p_id for update;
  if not found or f.statut <> 'a_faire' then raise exception 'Follow-up introuvable ou déjà traité.'; end if;
  if not (f.responsable_id = v_uid or v_role = 'ceo') then
    raise exception 'Seule la personne qui suit ce follow-up, ou le CEO, peut le confier à quelqu''un d''autre.' using errcode = '42501';
  end if;

  select full_name into v_nouveau_nom from public.profiles
   where id = p_nouveau and role in ('ceo', 'collaborateur') and coalesce(is_active, true);
  if v_nouveau_nom is null then raise exception 'Ce membre ne peut pas recevoir de follow-up.'; end if;
  if f.responsable_id = p_nouveau then return; end if;

  v_ancien := f.responsable_id;
  select full_name into v_ancien_nom from public.profiles where id = v_ancien;
  select full_name into v_moi_nom from public.profiles where id = v_uid;

  update public.follow_ups
     set responsable_id = p_nouveau, confie_de = v_ancien, confie_par = v_uid, confie_le = now(),
         -- le rappel « 15 minutes avant » repart pour la nouvelle personne
         rappel_envoye_le = case when prevu_le > now() then null else rappel_envoye_le end
   where id = f.id
   returning * into f;

  v_nom := public._fu_nom(f);
  v_texte := 'Follow-up confié par ' || coalesce(v_moi_nom, '?') || ' : '
             || coalesce(v_ancien_nom, '?') || ' → ' || v_nouveau_nom
             || coalesce(' — « ' || v_message || ' »', '');

  if f.call_id is not null then
    insert into public.call_activities (call_id, user_id, action, old_value, new_value, note)
    values (f.call_id, v_uid, 'follow_up_reaffecte', coalesce(v_ancien_nom, v_ancien::text), v_nouveau_nom, v_texte);
  elsif f.lead_id is not null then
    insert into public.lead_activities (lead_id, user_id, action, old_value, new_value, note)
    values (f.lead_id, v_uid, 'follow_up_reaffecte', coalesce(v_ancien_nom, v_ancien::text), v_nouveau_nom, v_texte);
  end if;

  if p_nouveau <> v_uid then
    insert into public.notifications (user_id, type, title, body, link, metadata)
    values (p_nouveau, 'follow_up_confie', 'Follow-up confié : ' || v_nom,
            coalesce(v_moi_nom, 'Un membre de l''équipe') || ' te confie ce follow-up ('
            || public._fu_texte_quand(f.prevu_le, f.heure_precisee) || ').'
            || coalesce(' Message : « ' || v_message || ' »', ''),
            '/calls?onglet=mes_follow_up', jsonb_build_object('follow_up_id', f.id, 'de', v_ancien));
  end if;

  if v_ancien <> v_uid and v_ancien <> p_nouveau then
    insert into public.notifications (user_id, type, title, body, link, metadata)
    values (v_ancien, 'follow_up_repris', 'Follow-up confié à ' || v_nouveau_nom || ' : ' || v_nom,
            coalesce(v_moi_nom, 'Le CEO') || ' l''a confié à ' || v_nouveau_nom || '. Tu n''as plus à le traiter.',
            '/calls?onglet=mes_follow_up', jsonb_build_object('follow_up_id', f.id, 'a', p_nouveau));
  end if;
end $$;

revoke all on function public.reaffecter_follow_up(uuid, uuid, text) from public, anon;
grant execute on function public.reaffecter_follow_up(uuid, uuid, text) to authenticated;
