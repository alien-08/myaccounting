begin;
alter table public.transactions add column department text not null default '';
grant insert (department), update (department) on public.transactions to authenticated;
create table public.budgets (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations on delete cascade,
  account_id uuid, department text not null default '',
  months int not null check (months in (1,12)),
  start_date date not null check (extract(day from start_date) = 1),
  amount numeric(16,2) not null check (amount > 0),
  check ((account_id is null) <> (department = '')),
  foreign key (organization_id, account_id) references public.chart_of_accounts (organization_id, id)
);
create unique index on public.budgets (organization_id, coalesce(account_id::text, department), months, start_date);
alter table public.budgets enable row level security;
revoke all on public.budgets from anon, authenticated;
grant select, insert, delete on public.budgets to authenticated;
create policy r on public.budgets for select to authenticated using (public.my_role(organization_id) is not null);
create policy i on public.budgets for insert to authenticated with check (public.my_role(organization_id) in ('Owner','Administrator','Accountant'));
create policy d on public.budgets for delete to authenticated using (public.my_role(organization_id) in ('Owner','Administrator','Accountant'));
commit;
