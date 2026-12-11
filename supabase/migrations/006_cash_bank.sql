begin;
alter table public.journal_entries add column opening_account uuid references public.chart_of_accounts;
create table public.transfers (
  id uuid primary key,
  organization_id uuid not null references public.organizations on delete cascade,
  entry_id uuid not null unique references public.journal_entries
);
create table public.bank_reconciliations (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations on delete cascade,
  account_id uuid not null references public.chart_of_accounts,
  statement_date date not null, statement_balance numeric(16,2) not null,
  created_by uuid default auth.uid(), created_at timestamptz not null default now(),
  unique (account_id, statement_date)
);
create table public.cleared_lines (
  line_id uuid primary key references public.journal_entry_lines,
  organization_id uuid not null references public.organizations on delete cascade,
  reconciliation_id uuid not null references public.bank_reconciliations on delete cascade
);
alter table public.transfers enable row level security;
alter table public.bank_reconciliations enable row level security;
alter table public.cleared_lines enable row level security;
create policy r on public.transfers for select to authenticated using (public.my_role(organization_id) is not null);
create policy r on public.bank_reconciliations for select to authenticated using (public.my_role(organization_id) is not null);
create policy r on public.cleared_lines for select to authenticated using (public.my_role(organization_id) is not null);
revoke all on public.transfers, public.bank_reconciliations, public.cleared_lines from anon, authenticated;
grant select on public.transfers, public.bank_reconciliations, public.cleared_lines to authenticated;

-- moves money between cash/bank accounts; never touches income or expense
create function public.make_transfer(request uuid, src uuid, dst uuid, d date, amt numeric, ref text) returns void
language plpgsql security definer set search_path = '' as $$
declare org uuid; e uuid := gen_random_uuid();
begin
  select organization_id into org from public.chart_of_accounts where id = src and kind in ('cash','bank') and is_active;
  if coalesce(public.my_role(org) not in ('Owner','Administrator','Accountant'), true) then raise exception 'Not allowed'; end if;
  if src = dst or coalesce(round(amt,2) <= 0, true) or not exists (select 1 from public.chart_of_accounts where id = dst and organization_id = org and kind in ('cash','bank') and is_active)
  then raise exception 'Choose two different cash or bank accounts and a positive amount'; end if;
  perform public.post_journal(e, org, d, 'Transfer between accounts', ref, 'standard', jsonb_build_array(
    jsonb_build_object('account', dst, 'debit', round(amt,2), 'credit', 0),
    jsonb_build_object('account', src, 'debit', 0, 'credit', round(amt,2))));
  insert into public.transfers values (request, org, e); -- a repeated request fails and rolls back
end $$;

create function public.set_opening(acct uuid, d date, amt numeric) returns void language plpgsql security definer set search_path = '' as $$
declare a public.chart_of_accounts; eq uuid; e uuid := gen_random_uuid();
begin
  select * into a from public.chart_of_accounts where id = acct and kind in ('cash','bank') for update;
  if a.id is null or coalesce(public.my_role(a.organization_id) not in ('Owner','Administrator','Accountant'), true) then raise exception 'Not allowed'; end if;
  if coalesce(round(amt,2) <= 0, true) then raise exception 'Enter a positive amount'; end if;
  if exists (select 1 from public.journal_entries j where j.opening_account = acct
             and not exists (select 1 from public.journal_entries r where r.reverses = j.id))
  then raise exception 'Opening balance already set. Reverse it in the Journal first.'; end if;
  insert into public.chart_of_accounts (organization_id, code, name, type) values (a.organization_id, '3900', 'Opening balance equity', 'equity') on conflict do nothing;
  select id into eq from public.chart_of_accounts where organization_id = a.organization_id and code = '3900' and type = 'equity';
  perform public.post_journal(e, a.organization_id, d, 'Opening balance: ' || a.name, '', 'standard', jsonb_build_array(
    jsonb_build_object('account', acct, 'debit', round(amt,2), 'credit', 0),
    jsonb_build_object('account', eq, 'debit', 0, 'credit', round(amt,2))));
  update public.journal_entries set opening_account = acct where id = e;
end $$;

create function public.reconcile(acct uuid, d date, balance numeric, ids uuid[]) returns void language plpgsql security definer set search_path = '' as $$
declare a public.chart_of_accounts; rec uuid; total numeric;
begin
  select * into a from public.chart_of_accounts where id = acct and kind = 'bank' for update;
  if a.id is null or coalesce(public.my_role(a.organization_id) not in ('Owner','Administrator','Accountant'), true) then raise exception 'Not allowed'; end if;
  if exists (select 1 from public.bank_reconciliations where account_id = acct and statement_date >= d)
  then raise exception 'Statement date must be after the last reconciliation'; end if;
  insert into public.bank_reconciliations (organization_id, account_id, statement_date, statement_balance)
  values (a.organization_id, acct, d, balance) returning id into rec;
  insert into public.cleared_lines (line_id, organization_id, reconciliation_id)
  select l.id, a.organization_id, rec from public.journal_entry_lines l join public.journal_entries j on j.id = l.entry_id
  where l.id = any(ids) and l.account_id = acct and j.status = 'posted' and j.entry_date <= d;
  select coalesce(sum(l.debit - l.credit),0) into total from public.cleared_lines c
  join public.journal_entry_lines l on l.id = c.line_id where l.account_id = acct;
  if total <> balance then raise exception 'Cleared items do not match the statement balance'; end if;
end $$;

create function public.undo_reconciliation(rec uuid) returns void language plpgsql security definer set search_path = '' as $$
declare r public.bank_reconciliations;
begin
  select * into r from public.bank_reconciliations where id = rec for update;
  if r.id is null or coalesce(public.my_role(r.organization_id) not in ('Owner','Administrator'), true) then raise exception 'Only an Owner or Administrator can undo'; end if;
  if exists (select 1 from public.bank_reconciliations where account_id = r.account_id and statement_date > r.statement_date)
  then raise exception 'Undo the latest reconciliation first'; end if;
  insert into public.audit_logs (organization_id, actor, action, table_name, old_data) values (r.organization_id, auth.uid(), 'UNDO', 'bank_reconciliations', to_jsonb(r));
  delete from public.bank_reconciliations where id = rec;
end $$;
revoke execute on function public.make_transfer(uuid,uuid,uuid,date,numeric,text), public.set_opening(uuid,date,numeric), public.reconcile(uuid,date,numeric,uuid[]), public.undo_reconciliation(uuid) from public, anon;
grant execute on function public.make_transfer(uuid,uuid,uuid,date,numeric,text), public.set_opening(uuid,date,numeric), public.reconcile(uuid,date,numeric,uuid[]), public.undo_reconciliation(uuid) to authenticated;
commit;
