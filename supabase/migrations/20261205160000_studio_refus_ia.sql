-- Studio : quand le service d'IA refuse les demandes, l'alerte au CEO donne la raison exacte
-- d'OpenRouter (p_detail), comme pour l'analyse d'appels (20261205150000). Un refus 401/403
-- n'est plus forcément une clé refusée (refus passager du 05/12/2026) : titre plus juste.
-- Le reste est inchangé (crédit, journal ia_consommations, alerte crédit bas sous le seuil).

drop function if exists public.studio_job_cout(uuid, text, numeric, numeric, text);

create or replace function public.studio_job_cout(p_id uuid, p_jeton text, p_cout numeric,
  p_credit numeric default null, p_panne text default null, p_detail text default null)
returns void
language plpgsql security definer set search_path = public
as $$
declare
  m studio_montages;
  cout numeric := greatest(0, least(coalesce(p_cout, 0), 5));
  seuil numeric := coalesce((studio_config_valeur('credit_alerte_seuil'))::text::numeric, 10);
  derniere timestamptz := (studio_config_valeur('credit_alerte_le') #>> '{}')::timestamptz;
  titre text;
  corps text;
begin
  m := _studio_job(p_id, p_jeton);
  insert into studio_montages_couts (montage_id, cout_ia_usd)
  values (p_id, cout)
  on conflict (montage_id) do update
    set cout_ia_usd = studio_montages_couts.cout_ia_usd + excluded.cout_ia_usd, updated_at = now();
  if cout > 0 then
    insert into ia_consommations (user_id, fonctionnalite, modele, cout_usd, reference, statut)
    values (m.user_id, case when m.outil = 'voix_off' then 'studio_voix_off' else 'studio_face_camera' end,
            'anthropic/claude-sonnet-5.5', cout, 'montage:' || p_id,
            case when p_panne is null then 'ok' else 'erreur' end);
  end if;

  if p_credit is not null then
    insert into studio_config (cle, valeur)
    values ('credit_ia', jsonb_build_object('reste', round(p_credit, 2), 'mesure_le', now()))
    on conflict (cle) do update set valeur = excluded.valeur;
  end if;

  if p_panne is null and (p_credit is null or p_credit >= seuil) then
    return;
  end if;
  if derniere is not null
     and derniere > now() - (case when p_panne is not null then interval '1 hour' else interval '12 hours' end) then
    return;
  end if;

  if p_panne = 'cle' then
    titre := 'Studio en panne : le service d''IA refuse les demandes';
    corps := 'OpenRouter refuse les demandes du Studio, même après deux nouvelles tentatives : les montages échouent. '
             || 'Vérifiez la clé OPENROUTER_API_KEY et l''état du compte OpenRouter.';
  elsif p_panne is not null or coalesce(p_credit, 0) <= 0 then
    titre := 'Studio en panne : crédit IA épuisé';
    corps := 'Les montages échouent tant que le crédit OpenRouter n''est pas rechargé (openrouter.ai, page Credits).';
  else
    titre := 'Crédit IA du Studio bas';
    corps := 'Il reste ' || replace(to_char(p_credit, 'FM999990.00'), '.', ',') || ' $ de crédit OpenRouter (alerte sous '
             || to_char(seuil, 'FM9990') || ' $). Rechargez sur openrouter.ai, page Credits, avant la panne.';
  end if;
  if nullif(trim(p_detail), '') is not null then
    corps := corps || ' Réponse du service : ' || left(p_detail, 300);
  end if;

  insert into notifications (user_id, type, title, body, link, metadata)
  select p.id, 'studio_credit', titre, corps, '/admin/ia', jsonb_build_object('credit', p_credit, 'panne', p_panne)
    from profiles p where p.role = 'ceo';

  insert into studio_config (cle, valeur) values ('credit_alerte_le', to_jsonb(now()))
  on conflict (cle) do update set valeur = excluded.valeur;
end $$;

revoke all on function public.studio_job_cout(uuid, text, numeric, numeric, text, text) from public;
grant execute on function public.studio_job_cout(uuid, text, numeric, numeric, text, text) to anon, authenticated;
