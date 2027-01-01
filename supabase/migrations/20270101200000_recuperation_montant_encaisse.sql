-- « Récupération du cabinet » simplifiée (demande du 01/01/2027).
-- On saisit le montant récupéré auprès du client (facture client, reste dû) et le
-- montant réellement encaissé sur le compte de la société, qui devient la base des
-- commissions. Plus de taux 10 / 15 % : la part du cabinet et les frais bancaires
-- sont l'écart entre les deux (colonne frais).
-- Le 4e paramètre change de sens et de nom : un ancien onglet qui enverrait encore
-- p_taux reçoit une erreur au lieu d'enregistrer un taux comme un montant.
alter table public.recouvrement_recuperations alter column taux drop not null;
drop function if exists public.enregistrer_recuperation_cabinet(uuid, numeric, date, numeric);

create or replace function public.enregistrer_recuperation_cabinet(
  p_sale_id uuid, p_montant numeric, p_encaisse_le date, p_encaisse numeric)
returns jsonb language plpgsql security definer set search_path to 'public' as $$
declare
  v_brut numeric := round(p_montant, 2);
  v_net numeric := round(p_encaisse, 2);  -- arrivé sur le compte = base des commissions
  v_frais numeric;
  k public.payments;
  v_rec public.factures_recouvrement;
  v_restant numeric;
  v_solde boolean;
  v_paiement uuid;
  v_texte text;
  v_nb int := 0;
  v_vente text;
  v_eleve uuid;
  v_pass public.pass_type;
  v_acces boolean := false;
  g record;
  e text := 'FM999999990.00';
begin
  if coalesce(public.get_user_role(), '') <> 'ceo' then
    raise exception 'Seul le CEO peut enregistrer une récupération du cabinet.' using errcode = '42501';
  end if;
  perform 1 from public.sales where id = p_sale_id for update;
  if not found then raise exception 'Vente introuvable.'; end if;
  if p_encaisse_le is null or p_encaisse_le > (now() at time zone 'Europe/Paris')::date then
    raise exception 'Date d''encaissement invalide.';
  end if;

  -- Le dossier doit être chez le cabinet (une REC sur une échéance perdue).
  select fr.* into v_rec
    from public.factures_recouvrement fr join public.payments p on p.id = fr.payment_id
   where fr.sale_id = p_sale_id and p.status = 'lost'
   order by fr.numero limit 1;
  if v_rec.id is null then
    raise exception 'Ce dossier n''est pas chez le cabinet (aucune facture REC sur une échéance perdue).';
  end if;

  -- Un seul restant dû : les autres échéances perdues rejoignent celle de la REC.
  perform public._recouvrement_regrouper(p_sale_id);
  select * into k from public.payments where id = v_rec.payment_id for update;
  v_restant := k.amount;

  if v_brut is null or v_brut <= 0 or v_brut > v_restant then
    raise exception 'Le montant récupéré doit être compris entre 0 et % €.', replace(to_char(v_restant, e), '.', ',');
  end if;
  if v_net is null or v_net <= 0 or v_net > v_brut then
    raise exception 'Le montant encaissé doit être compris entre 0 et le montant récupéré (% €).', replace(to_char(v_brut, e), '.', ',');
  end if;
  v_frais := v_brut - v_net;  -- cabinet et banque confondus, jamais saisis
  v_solde := v_brut = v_restant;
  v_texte := 'Récupéré par le cabinet (' || v_rec.numero || ') le ' || to_char(p_encaisse_le, 'DD/MM/YYYY') || ' : '
             || replace(to_char(v_brut, e), '.', ',') || ' € auprès du client, encaissé sur le compte '
             || replace(to_char(v_net, e), '.', ',') || ' € (base des commissions).';

  if v_solde then
    -- Tout est récupéré : l'échéance perdue passe payée, au montant net.
    update public.payments
       set amount = v_net, status = 'paid', paid_at = p_encaisse_le,
           notes = concat_ws(E'\n', nullif(notes, ''), v_texte || ' Dossier soldé.')
     where id = k.id;
    update public.commissions set status = 'due', paid_at = null where payment_id = k.id and status = 'cancelled';
    get diagnostics v_nb = row_count;
    v_paiement := k.id;

    update public.sales set payment_status = null where id = p_sale_id;
    update public.sales set payment_status = public.compute_sale_payment_status(p_sale_id)
     where id = p_sale_id returning payment_status into v_vente;

    -- Décision D : accès rouvert seulement quand tout est récupéré.
    select pr.id into v_eleve
      from public.sales s
      left join public.contacts c on c.id = s.contact_id
      join public.profiles pr on pr.id = s.buyer_profile_id or lower(pr.email) = lower(c.email)
     where s.id = p_sale_id
     order by (pr.id = s.buyer_profile_id) desc
     limit 1;
    if v_eleve is not null and not public.is_ceo(v_eleve)
       and not exists (select 1 from public.user_passes where user_id = v_eleve and revoked_at is null) then
      select pass_type into v_pass from public.user_passes
       where user_id = v_eleve order by revoked_at desc nulls last limit 1;
      if v_pass is not null then
        insert into public.user_passes (user_id, pass_type, granted_by, notes)
        values (v_eleve, v_pass, auth.uid(), 'Rouvert : dossier soldé par le recouvrement (' || v_rec.numero || ')');
        v_acces := true;
      end if;
    end if;
  else
    -- Récupération partielle : une échéance payée du net, le reste demeure perdu.
    update public.payments
       set amount = v_restant - v_brut,
           notes = concat_ws(E'\n', nullif(notes, ''), v_texte || ' Reste dû : '
                     || replace(to_char(v_restant - v_brut, e), '.', ',') || ' €.')
     where id = k.id;

    insert into public.payments (sale_id, contact_id, payment_number, total_payments, amount, due_date, paid_at,
                                 status, payment_method, notes)
    values (p_sale_id, k.contact_id, k.payment_number, k.total_payments, v_net, p_encaisse_le, p_encaisse_le,
            'paid', 'recouvrement', v_texte || ' Récupération partielle.')
    returning id into v_paiement;

    -- Les bénéficiaires de la vente touchent leur part sur le net (même % que sur l'échéance).
    for g in
      select distinct on (c.beneficiary_user_id, c.beneficiary_external, c.role)
             c.beneficiary_user_id, c.beneficiary_external, c.role, c.percentage
        from public.commissions c
       where c.payment_id = k.id and c.percentage is not null
         -- déjà posée à l'insertion de l'échéance (apporteur, setter DM) : on n'y touche pas
         and not exists (select 1 from public.commissions x
                          where x.payment_id = v_paiement and x.role = c.role
                            and coalesce(x.beneficiary_user_id::text, x.beneficiary_external, '')
                              = coalesce(c.beneficiary_user_id::text, c.beneficiary_external, ''))
       order by c.beneficiary_user_id, c.beneficiary_external, c.role
    loop
      insert into public.commissions (sale_id, payment_id, beneficiary_user_id, beneficiary_external, role, percentage, amount, status)
      values (p_sale_id, v_paiement, g.beneficiary_user_id, g.beneficiary_external, g.role, g.percentage,
              round(v_net * g.percentage / 100, 2), 'due');
      v_nb := v_nb + 1;
    end loop;
    v_vente := 'lost';
  end if;

  insert into public.recouvrement_recuperations (sale_id, facture_rec_id, payment_id, montant_brut, taux, frais, montant_net,
                                                 restant_avant, restant_apres, encaisse_le, solde, cree_par)
  values (p_sale_id, v_rec.id, v_paiement, v_brut, null, v_frais, v_net, v_restant, v_restant - v_brut,
          p_encaisse_le, v_solde, auth.uid());

  insert into public.payment_audit_log (payment_id, sale_id, actor_id, action, old_values, new_values)
  values (v_paiement, p_sale_id, auth.uid(), case when v_solde then 'update' else 'create' end,
          jsonb_build_object('restant_du', v_restant),
          jsonb_build_object('motif', 'recuperation_cabinet', 'rec', v_rec.numero, 'brut', v_brut,
                             'frais', v_frais, 'net', v_net, 'restant_apres', v_restant - v_brut, 'solde', v_solde,
                             'commissions', v_nb, 'acces_rouvert', v_acces));

  return jsonb_build_object('rec', v_rec.numero, 'payment_id', v_paiement, 'brut', v_brut, 'frais', v_frais, 'net', v_net,
                            'restant_apres', v_restant - v_brut, 'solde', v_solde, 'commissions', v_nb,
                            'statut_vente', v_vente, 'acces_rouvert', v_acces);
end $$;
revoke all on function public.enregistrer_recuperation_cabinet(uuid, numeric, date, numeric) from public, anon;
grant execute on function public.enregistrer_recuperation_cabinet(uuid, numeric, date, numeric) to authenticated;
notify pgrst, 'reload schema';
