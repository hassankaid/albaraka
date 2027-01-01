-- Facturer une société (demande du 31/12/2026).
--
-- Le compte et le contrat restent au nom de la personne qui suit la formation ; les
-- factures de la vente, elles, peuvent être établies au nom de sa société. Une facture
-- déjà émise n'est jamais réécrite : elle est remplacée par une nouvelle, qui la cite.

alter table public.sales
  add column if not exists facturation_societe text,
  add column if not exists facturation_siret text,
  add column if not exists facturation_tva text;
comment on column public.sales.facturation_societe is 'Société à facturer à la place de l''acheteur (toutes les factures à venir de la vente).';

alter table public.client_invoices
  add column if not exists client_siret text,
  add column if not exists client_tva text,
  add column if not exists remplace_id uuid references public.client_invoices(id),
  add column if not exists remplacee_le timestamptz;
comment on column public.client_invoices.remplacee_le is 'Facture annulée et remplacée par une autre : gardée en archive, ignorée partout ailleurs.';

-- Une seule facture valable par paiement (remplace l'index qui en interdisait deux, même archivées).
create unique index if not exists client_invoices_une_valable_par_paiement
  on public.client_invoices (payment_id) where remplacee_le is null;
drop index if exists public.idx_client_invoices_payment_unique;
