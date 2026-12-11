begin;
create table public.attachments (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations on delete cascade,
  transaction_id uuid not null references public.transactions on delete cascade,
  path text not null unique, file_name text not null,
  created_by uuid default auth.uid(), created_at timestamptz not null default now(),
  check (path like organization_id::text || '/%')
);
create table public.recurring_expenses (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations on delete cascade,
  source_id uuid not null unique references public.transactions on delete cascade,
  frequency text not null check (frequency in ('1 week','1 month','3 months','1 year')),
  made int not null default 0
);
create table public.tax_rates (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations on delete cascade,
  name text not null check (length(trim(name)) > 0),
  kind text not null check (kind in ('vat','ewt')),
  rate numeric(5,2) not null check (rate > 0 and rate < 100)
);
alter table public.attachments enable row level security;
alter table public.recurring_expenses enable row level security;
alter table public.tax_rates enable row level security;
revoke all on public.attachments, public.recurring_expenses, public.tax_rates from anon, authenticated;
grant select, insert, delete on public.attachments, public.recurring_expenses, public.tax_rates to authenticated;

create policy r on public.attachments for select to authenticated using (public.my_role(organization_id) is not null);
create policy i on public.attachments for insert to authenticated with check (public.my_role(organization_id) <> 'Viewer'
  and exists (select 1 from public.transactions t where t.id = transaction_id and t.organization_id = attachments.organization_id));
create policy d on public.attachments for delete to authenticated using (public.my_role(organization_id) <> 'Viewer'
  and exists (select 1 from public.transactions t where t.id = transaction_id and t.status = 'draft'));
create policy r on public.recurring_expenses for select to authenticated using (public.my_role(organization_id) is not null);
create policy i on public.recurring_expenses for insert to authenticated with check (public.my_role(organization_id) <> 'Viewer' and made = 0
  and exists (select 1 from public.transactions t where t.id = source_id and t.organization_id = recurring_expenses.organization_id and t.kind = 'expense'));
create policy d on public.recurring_expenses for delete to authenticated using (public.my_role(organization_id) <> 'Viewer');
create policy r on public.tax_rates for select to authenticated using (public.my_role(organization_id) is not null);
create policy i on public.tax_rates for insert to authenticated with check (public.my_role(organization_id) in ('Owner','Administrator','Accountant'));
create policy d on public.tax_rates for delete to authenticated using (public.my_role(organization_id) in ('Owner','Administrator','Accountant'));

create function public.generate_recurring(org uuid) returns int language plpgsql security definer set search_path = '' as $$
declare r public.recurring_expenses; t public.transactions; due date; today date; total int := 0;
begin
  if coalesce(public.my_role(org) = 'Viewer', true) then raise exception 'Not allowed'; end if;
  select (now() at time zone timezone)::date into today from public.organizations where id = org;
  for r in select * from public.recurring_expenses where organization_id = org for update loop
    select * into t from public.transactions where id = r.source_id;
    loop
      due := (t.txn_date + (r.made + 1) * r.frequency::interval)::date;
      exit when due > today or total >= 100;
      insert into public.transactions (organization_id,kind,txn_date,party,category_id,payment_account_id,description,method,notes,amount,vat,ewt)
      values (org,'expense',due,t.party,t.category_id,t.payment_account_id,t.description,t.method,t.notes,t.amount,t.vat,t.ewt);
      r.made := r.made + 1; total := total + 1;
    end loop;
    update public.recurring_expenses set made = r.made where id = r.id;
  end loop;
  return total;
end $$;
revoke execute on function public.generate_recurring(uuid) from public, anon;
grant execute on function public.generate_recurring(uuid) to authenticated;

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('receipts','receipts', false, 5242880, array['image/jpeg','image/png','application/pdf']);
create policy receipts_read on storage.objects for select to authenticated
  using (bucket_id = 'receipts' and public.my_role(((storage.foldername(name))[1])::uuid) is not null);
create policy receipts_add on storage.objects for insert to authenticated
  with check (bucket_id = 'receipts' and public.my_role(((storage.foldername(name))[1])::uuid) <> 'Viewer');
create policy receipts_remove on storage.objects for delete to authenticated
  using (bucket_id = 'receipts' and public.my_role(((storage.foldername(name))[1])::uuid) <> 'Viewer'
    and not exists (select 1 from public.attachments a where a.path = objects.name));
commit;
