begin;
create function public.seed_more() returns trigger language plpgsql security definer set search_path = '' as $$
begin
  insert into public.chart_of_accounts (organization_id, code, name, type)
  select new.id, v.* from (values
   ('1300','Input VAT','asset'), ('1310','Creditable withholding tax','asset'),
   ('2100','Output VAT','liability'), ('2110','Withholding tax payable','liability'),
   ('5100','Rent','expense'), ('5200','Utilities','expense'), ('5300','Salaries and wages','expense'),
   ('5400','Office supplies','expense'), ('5500','Transportation','expense')) v
  on conflict do nothing;
  return new;
end $$;
create trigger organizations_seed_more after insert on public.organizations for each row execute function public.seed_more();
insert into public.chart_of_accounts (organization_id, code, name, type)
select o.id, v.* from public.organizations o cross join (values
   ('1300','Input VAT','asset'), ('1310','Creditable withholding tax','asset'),
   ('2100','Output VAT','liability'), ('2110','Withholding tax payable','liability'),
   ('5100','Rent','expense'), ('5200','Utilities','expense'), ('5300','Salaries and wages','expense'),
   ('5400','Office supplies','expense'), ('5500','Transportation','expense')) v
on conflict do nothing;

create table public.transactions (
  id uuid primary key default gen_random_uuid(),
  txn_no bigint generated always as identity,
  organization_id uuid not null references public.organizations on delete cascade,
  kind text not null check (kind in ('income','expense')),
  txn_date date not null,
  party text not null check (length(trim(party)) > 0),
  category_id uuid not null, payment_account_id uuid not null,
  description text not null check (length(trim(description)) > 0),
  reference text not null default '', method text not null default 'Cash', notes text not null default '',
  amount numeric(16,2) not null check (amount > 0),
  vat numeric(16,2) not null default 0 check (vat >= 0),
  ewt numeric(16,2) not null default 0 check (ewt >= 0),
  status text not null default 'draft' check (status in ('draft','approved','void')),
  entry_id uuid references public.journal_entries,
  created_by uuid default auth.uid(), created_at timestamptz not null default now(),
  updated_by uuid, updated_at timestamptz, approved_by uuid, approved_at timestamptz,
  check (vat < amount and ewt <= amount - vat),
  foreign key (organization_id, category_id) references public.chart_of_accounts (organization_id, id),
  foreign key (organization_id, payment_account_id) references public.chart_of_accounts (organization_id, id)
);
create index on public.transactions (organization_id, kind, txn_date desc);

create function public.check_txn() returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if not exists (select 1 from public.chart_of_accounts where id = new.category_id and type = new.kind and is_active)
     or not exists (select 1 from public.chart_of_accounts where id = new.payment_account_id and kind in ('cash','bank') and is_active)
  then raise exception 'Invalid category or payment account'; end if;
  if tg_op = 'UPDATE' then new.updated_by := auth.uid(); new.updated_at := now(); end if;
  return new;
end $$;
create trigger txn_check before insert or update on public.transactions for each row execute function public.check_txn();

create function public.audit_txn() returns trigger language plpgsql security definer set search_path = '' as $$
begin
  insert into public.audit_logs (organization_id, actor, action, table_name, old_data, new_data)
  values (coalesce(new.organization_id, old.organization_id), auth.uid(), tg_op, 'transactions', to_jsonb(old), to_jsonb(new));
  return null;
end $$;
create trigger txn_audit after insert or update or delete on public.transactions for each row execute function public.audit_txn();

-- action: 'approve' posts a draft; 'void' reverses an approved record
create function public.post_txn(txn uuid, action text) returns void language plpgsql security definer set search_path = '' as $$
declare t public.transactions; e uuid; today date;
begin
  select * into t from public.transactions where id = txn for update;
  if t.id is null or coalesce(public.my_role(t.organization_id) not in ('Owner','Administrator','Accountant'), true)
  then raise exception 'Not allowed'; end if;
  if action = 'approve' and t.status = 'draft' then
    insert into public.journal_entries (organization_id, entry_date, description, reference, status)
    values (t.organization_id, t.txn_date, t.description, t.reference, 'posted') returning id into e;
    insert into public.journal_entry_lines (organization_id, entry_id, account_id, debit, credit)
    select t.organization_id, e, a.id,
      case when v.dr = (t.kind = 'income') then v.amt else 0 end,
      case when v.dr = (t.kind = 'income') then 0 else v.amt end
    from (values
      -- dr=true marks the side that is debited for income and credited for expense
      (true,  null, t.payment_account_id, t.amount - t.ewt),
      (true,  case t.kind when 'income' then '1310' else '2110' end, null, t.ewt),
      (false, null, t.category_id, t.amount - t.vat),
      (false, case t.kind when 'income' then '2100' else '1300' end, null, t.vat)
    ) v(dr, code, account, amt)
    join public.chart_of_accounts a on a.organization_id = t.organization_id and (a.id = v.account or a.code = v.code)
    where v.amt > 0;
    update public.transactions set status='approved', entry_id=e, approved_by=auth.uid(), approved_at=now() where id=txn;
  elsif action = 'void' and t.status = 'approved' then
    select (now() at time zone timezone)::date into today from public.organizations where id = t.organization_id;
    insert into public.journal_entries (organization_id, entry_date, description, reference, entry_type, status)
    values (t.organization_id, greatest(today, t.txn_date), 'Reversal: ' || t.description, t.reference, 'reversing', 'posted') returning id into e;
    insert into public.journal_entry_lines (organization_id, entry_id, account_id, debit, credit)
    select organization_id, e, account_id, credit, debit from public.journal_entry_lines where entry_id = t.entry_id;
    update public.transactions set status='void' where id=txn;
  else raise exception 'This record was already processed. Refresh the page.';
  end if;
end $$;

alter table public.transactions enable row level security;
create policy r on public.transactions for select to authenticated using (public.my_role(organization_id) is not null);
create policy i on public.transactions for insert to authenticated with check (status='draft' and public.my_role(organization_id) <> 'Viewer');
create policy u on public.transactions for update to authenticated using (status='draft' and public.my_role(organization_id) <> 'Viewer');
create policy d on public.transactions for delete to authenticated using (status='draft' and public.my_role(organization_id) <> 'Viewer');
revoke all on public.transactions from anon, authenticated;
grant select, delete on public.transactions to authenticated;
grant insert (organization_id,kind,txn_date,party,category_id,payment_account_id,description,reference,method,notes,amount,vat,ewt),
      update (txn_date,party,category_id,payment_account_id,description,reference,method,notes,amount,vat,ewt) on public.transactions to authenticated;
revoke execute on function public.seed_more(), public.check_txn(), public.audit_txn(), public.post_txn(uuid,text) from public, anon;
grant execute on function public.post_txn(uuid,text) to authenticated;
commit;
