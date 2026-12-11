-- ─────────────────────────────────────────────────────────────────────────
-- Recouvrement par dossier (demande de Sidali, Fathom du 03/12 + vocaux des
-- 08/12 et 10/12/2026 ; ses 4 réponses du 11/12 : « je suis toutes tes
-- recommandations »).
--
-- Le cabinet réclame au client TOUT le restant dû, alors qu'une facture REC ne
-- couvrait qu'une échéance. Désormais :
--
-- 1. « Envoyer au recouvrement » (bouton, CEO) : toutes les échéances non réglées
--    de la vente sont regroupées en UNE échéance perdue, datée de la première
--    impayée (= date de départ des intérêts pour le cabinet), puis UNE facture REC
--    du total est créée (generer-facture-recouvrement, inchangée) et l'Excel du
--    cabinet est téléchargé. Décision A : le regroupement se fait au clic, jamais
--    quand une vente passe en perdu toute seule.
--    Décision B : les dossiers déjà chez le cabinet gardent leur REC ; on ne refait
--    pas de facture, on suit seulement leur vrai restant dû.
--
-- 2. « Récupération du cabinet » (CEO) : le cabinet a récupéré X € auprès du client.
--    Sa part : 10 % en France, 15 % ailleurs (décision C, taux choisi à l'écran).
--      - facture client du montant brut X (generate-client-invoice lit
--        recouvrement_recuperations.montant_brut) ;
--      - commissions calculées sur le net (X − part du cabinet) ;
--      - partiel : une échéance payée du net est créée, le reste demeure perdu ;
--      - soldé : l'échéance perdue passe payée (montant = net).
--    Décision D : l'accès à la formation n'est rouvert que si tout est récupéré.
-- ─────────────────────────────────────────────────────────────────────────

-- 1. Historique des récupérations du cabinet ────────────────────────────────
create table if not exists public.recouvrement_recuperations (
  id uuid primary key default gen_random_uuid(),
  sale_id uuid not null references public.sales(id) on delete cascade,
  facture_rec_id uuid references public.factures_recouvrement(id),
  payment_id uuid not null references public.payments(id) on delete restrict,
  montant_brut numeric(12,2) not null check (montant_brut > 0),
  taux numeric(5,2) not null check (taux >= 0 and taux < 100),
  frais numeric(12,2) not null check (frais >= 0),
  montant_net numeric(12,2) not null check (montant_net > 0),
  restant_avant numeric(12,2) not null,
  restant_apres numeric(12,2) not null,
  encaisse_le date not null,
  solde boolean not null default false,
  cree_par uuid references public.profiles(id),
  cree_le timestamptz not null default now()
);
create index if not exists recouvrement_recuperations_sale_idx on public.recouvrement_recuperations (sale_id);
create index if not exists recouvrement_recuperations_payment_idx on public.recouvrement_recuperations (payment_id);

alter table public.recouvrement_recuperations enable row level security;
drop policy if exists recouvrement_recuperations_select on public.recouvrement_recuperations;
create policy recouvrement_recuperations_select on public.recouvrement_recuperations
  for select using ((select public.get_user_role()) = 'ceo');
-- Pas d'écriture directe : tout passe par enregistrer_recuperation_cabinet.

-- 2. Regroupement du restant dû (outil interne) ─────────────────────────────
-- Garde l'échéance qui porte déjà une REC s'il y en a une, sinon la première
-- non réglée ; y verse le montant des autres échéances non réglées (sans REC ni
-- facture), qui sont supprimées. L'échéance gardée passe « perdue ».
create or replace function public._recouvrement_regrouper(p_sale_id uuid)
returns uuid language plpgsql security definer set search_path to 'public' as $$
declare
  k public.payments;
  v_total numeric;
  v_ids uuid[];
  v_nums text;
begin
  select p.* into k
    from public.payments p
    left join public.factures_recouvrement fr on fr.payment_id = p.id
   where p.sale_id = p_sale_id and p.status <> 'paid'
   order by (fr.id is null), p.payment_number, p.due_date
   limit 1
   for update of p;
  if not found then
    raise exception 'Cette vente n''a plus rien à recouvrer : toutes ses échéances sont réglées.';
  end if;

  select array_agg(p.id order by p.payment_number, p.due_date),
         string_agg(p.payment_number::text, ', ' order by p.payment_number, p.due_date),
         coalesce(sum(p.amount), 0)
    into v_ids, v_nums, v_total
    from public.payments p
   where p.sale_id = p_sale_id and p.status <> 'paid' and p.id <> k.id
     and not exists (select 1 from public.factures_recouvrement fr where fr.payment_id = p.id)
     and not exists (select 1 from public.client_invoices ci where ci.payment_id = p.id)
     and not exists (select 1 from public.invoice_lines il where il.payment_id = p.id);

  if v_ids is not null then
    insert into public.payment_audit_log (payment_id, sale_id, actor_id, action, old_values, new_values)
    select p.id, p.sale_id, auth.uid(), 'delete',
           jsonb_build_object('payment_number', p.payment_number, 'amount', p.amount, 'due_date', p.due_date, 'status', p.status),
           jsonb_build_object('motif', 'regroupee_recouvrement', 'dans', k.id)
      from public.payments p where p.id = any (v_ids);
    delete from public.payments where id = any (v_ids);
  end if;

  update public.payments
     set amount = k.amount + v_total,
         status = 'lost',
         notes = case when v_ids is null then notes else
                   concat_ws(E'\n', nullif(notes, ''),
                     'Restant dû regroupé pour le recouvrement le ' || to_char((now() at time zone 'Europe/Paris')::date, 'DD/MM/YYYY')
                     || ' : échéances ' || k.payment_number || ', ' || v_nums || ' → '
                     || replace(to_char(k.amount + v_total, 'FM999999990.00'), '.', ',') || ' €.') end
   where id = k.id;

  if v_ids is not null then
    insert into public.payment_audit_log (payment_id, sale_id, actor_id, action, old_values, new_values)
    values (k.id, p_sale_id, auth.uid(), 'update',
            jsonb_build_object('amount', k.amount, 'status', k.status),
            jsonb_build_object('motif', 'regroupement_recouvrement', 'amount', k.amount + v_total, 'status', 'lost',
                               'echeances_regroupees', to_jsonb(v_ids)));
  end if;

  -- La vente reste (ou passe) « perdue » : l'accès est coupé par sales_couper_acces_si_perdu.
  update public.sales set payment_status = 'lost' where id = p_sale_id and payment_status is distinct from 'lost';
  return k.id;
end $$;
revoke all on function public._recouvrement_regrouper(uuid) from public, anon, authenticated;

-- 3. « Envoyer au recouvrement » : regroupement (la REC et l'Excel suivent côté écran)
create or replace function public.preparer_envoi_recouvrement(p_sale_id uuid)
returns jsonb language plpgsql security definer set search_path to 'public' as $$
declare
  v_id uuid;
  v_p public.payments;
  v_rec text;
begin
  if coalesce(public.get_user_role(), '') <> 'ceo' then
    raise exception 'Seul le CEO peut envoyer un dossier au recouvrement.' using errcode = '42501';
  end if;
  perform 1 from public.sales where id = p_sale_id for update;
  if not found then raise exception 'Vente introuvable.'; end if;
  if exists (select 1 from public.payments where sale_id = p_sale_id and status in ('pending', 'late')
               and stripe_subscription_id is not null) then
    raise exception 'Un abonnement Stripe prélève encore cette vente : arrête d''abord les prélèvements.';
  end if;

  v_id := public._recouvrement_regrouper(p_sale_id);
  select * into v_p from public.payments where id = v_id;
  select numero into v_rec from public.factures_recouvrement where payment_id = v_id;
  return jsonb_build_object('payment_id', v_id, 'montant', v_p.amount, 'date', v_p.due_date,
                            'payment_number', v_p.payment_number, 'total_payments', v_p.total_payments,
                            'rec_existante', v_rec);
end $$;
revoke all on function public.preparer_envoi_recouvrement(uuid) from public, anon;
grant execute on function public.preparer_envoi_recouvrement(uuid) to authenticated;

-- 4. « Récupération du cabinet » ─────────────────────────────────────────────
create or replace function public.enregistrer_recuperation_cabinet(
  p_sale_id uuid, p_montant numeric, p_encaisse_le date, p_taux numeric)
returns jsonb language plpgsql security definer set search_path to 'public' as $$
declare
  v_brut numeric := round(p_montant, 2);
  v_taux numeric := round(p_taux, 2);
  v_frais numeric;
  v_net numeric;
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
  if v_taux is null or v_taux < 0 or v_taux >= 100 then raise exception 'Taux du cabinet invalide.'; end if;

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
  v_frais := round(v_brut * v_taux / 100, 2);
  v_net := v_brut - v_frais;
  if v_net <= 0 then raise exception 'Le montant net est nul.'; end if;
  v_solde := v_brut = v_restant;
  v_texte := 'Récupéré par le cabinet (' || v_rec.numero || ') le ' || to_char(p_encaisse_le, 'DD/MM/YYYY') || ' : '
             || replace(to_char(v_brut, e), '.', ',') || ' € bruts, part du cabinet ' || replace(to_char(v_taux, 'FM990.##'), '.', ',')
             || ' % = ' || replace(to_char(v_frais, e), '.', ',') || ' €, base des commissions '
             || replace(to_char(v_net, e), '.', ',') || ' €.';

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
  values (p_sale_id, v_rec.id, v_paiement, v_brut, v_taux, v_frais, v_net, v_restant, v_restant - v_brut,
          p_encaisse_le, v_solde, auth.uid());

  insert into public.payment_audit_log (payment_id, sale_id, actor_id, action, old_values, new_values)
  values (v_paiement, p_sale_id, auth.uid(), case when v_solde then 'update' else 'create' end,
          jsonb_build_object('restant_du', v_restant),
          jsonb_build_object('motif', 'recuperation_cabinet', 'rec', v_rec.numero, 'brut', v_brut, 'taux', v_taux,
                             'frais', v_frais, 'net', v_net, 'restant_apres', v_restant - v_brut, 'solde', v_solde,
                             'commissions', v_nb, 'acces_rouvert', v_acces));

  return jsonb_build_object('rec', v_rec.numero, 'payment_id', v_paiement, 'brut', v_brut, 'frais', v_frais, 'net', v_net,
                            'restant_apres', v_restant - v_brut, 'solde', v_solde, 'commissions', v_nb,
                            'statut_vente', v_vente, 'acces_rouvert', v_acces);
end $$;
revoke all on function public.enregistrer_recuperation_cabinet(uuid, numeric, date, numeric) from public, anon;
grant execute on function public.enregistrer_recuperation_cabinet(uuid, numeric, date, numeric) to authenticated;

-- 5. Liste des dossiers (écran « Recouvrement ») ─────────────────────────────
-- Ventes perdues ou ayant une REC : à envoyer, chez le cabinet, ou soldées.
create or replace function public.dossiers_recouvrement()
returns table(
  sale_id uuid, contact_id uuid, client_nom text, produit text, montant_vente numeric,
  rec_id uuid, rec_numero text, rec_montant numeric, rec_payment_id uuid, rec_origine text, pays text, transmise_le date,
  restant_du numeric, nb_echeances_dues int, premiere_impayee date,
  recupere_brut numeric, recupere_net numeric, derniere_recuperation date,
  abonnement_stripe boolean, statut text)
language sql stable security definer set search_path to 'public' as $$
  with ventes as (
    select s.id from public.sales s
     where coalesce(public.get_user_role(), '') = 'ceo'
       and (s.payment_status = 'lost'
            or exists (select 1 from public.factures_recouvrement fr where fr.sale_id = s.id))
  )
  select s.id, s.contact_id,
         coalesce(fr.client_nom, nullif(btrim(c.full_name), ''), 'CLIENT'),
         s.product, s.amount_ht,
         fr.id, fr.numero, fr.montant, fr.payment_id, fr.origine, fr.client_pays, fr.transmise_le,
         coalesce(d.restant, 0), coalesce(d.nb, 0)::int, d.premiere,
         coalesce(r.brut, 0), coalesce(r.net, 0), r.derniere,
         exists (select 1 from public.payments p where p.sale_id = s.id and p.status in ('pending', 'late')
                   and p.stripe_subscription_id is not null),
         case when fr.id is null then 'a_envoyer'
              when coalesce(d.restant, 0) = 0 then 'solde'
              else 'chez_cabinet' end
    from ventes v
    join public.sales s on s.id = v.id
    left join public.contacts c on c.id = s.contact_id
    left join lateral (select f.* from public.factures_recouvrement f join public.payments pf on pf.id = f.payment_id
                  where f.sale_id = s.id order by (pf.status = 'lost') desc, f.numero limit 1) fr on true
    left join lateral (select sum(p.amount) restant, count(*) nb, min(p.due_date) premiere
                         from public.payments p where p.sale_id = s.id and p.status <> 'paid') d on true
    left join lateral (select sum(x.montant_brut) brut, sum(x.montant_net) net, max(x.encaisse_le) derniere
                         from public.recouvrement_recuperations x where x.sale_id = s.id) r on true
   order by (fr.id is null) desc, d.premiere nulls last
$$;
revoke all on function public.dossiers_recouvrement() from public, anon;
grant execute on function public.dossiers_recouvrement() to authenticated;
