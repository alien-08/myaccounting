begin;
create table public.chart_of_accounts (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations on delete cascade,
  code text not null, name text not null,
  type text not null check (type in ('asset','liability','equity','income','expense')),
  kind text not null default 'other' check (kind in ('cash','bank','receivable','payable','other')),
  is_active boolean not null default true,
  unique (organization_id, code), unique (organization_id, id)
);
create table public.journal_entries (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations on delete cascade,
  entry_date date not null, description text not null, reference text,
  entry_type text not null default 'standard' check (entry_type in ('standard','adjusting','reversing','closing')),
  status text not null default 'draft' check (status in ('draft','posted')),
  created_by uuid default auth.uid(), created_at timestamptz not null default now(),
  unique (organization_id, id)
);
create index on public.journal_entries (organization_id, entry_date) where status = 'posted';
create table public.journal_entry_lines (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null, entry_id uuid not null, account_id uuid not null,
  debit numeric(16,2) not null default 0 check (debit >= 0),
  credit numeric(16,2) not null default 0 check (credit >= 0),
  check ((debit > 0) <> (credit > 0)),
  foreign key (organization_id, entry_id) references public.journal_entries (organization_id, id) on delete cascade,
  foreign key (organization_id, account_id) references public.chart_of_accounts (organization_id, id)
);
create index on public.journal_entry_lines (entry_id);

create function public.seed_accounts() returns trigger language plpgsql security definer set search_path = '' as $$
begin
  insert into public.chart_of_accounts (organization_id, code, name, type, kind)
  select new.id, v.* from (values
   ('1000','Cash on hand','asset','cash'), ('1010','Cash in bank','asset','bank'),
   ('1100','Accounts receivable','asset','receivable'), ('1200','Inventory','asset','other'),
   ('1500','Equipment','asset','other'), ('2000','Accounts payable','liability','payable'),
   ('2500','Loans payable','liability','other'), ('3000','Owner''s capital','equity','other'),
   ('3100','Retained earnings','equity','other'), ('4000','Sales revenue','income','other'),
   ('4100','Service revenue','income','other'), ('4900','Other income','income','other'),
   ('5000','Operating expenses','expense','other')) v
  on conflict do nothing;
  return new;
end $$;
create trigger organizations_seed after insert on public.organizations for each row execute function public.seed_accounts();
-- seed companies that already exist
insert into public.chart_of_accounts (organization_id, code, name, type, kind)
select o.id, v.* from public.organizations o cross join (values
   ('1000','Cash on hand','asset','cash'), ('1010','Cash in bank','asset','bank'),
   ('1100','Accounts receivable','asset','receivable'), ('1200','Inventory','asset','other'),
   ('1500','Equipment','asset','other'), ('2000','Accounts payable','liability','payable'),
   ('2500','Loans payable','liability','other'), ('3000','Owner''s capital','equity','other'),
   ('3100','Retained earnings','equity','other'), ('4000','Sales revenue','income','other'),
   ('4100','Service revenue','income','other'), ('4900','Other income','income','other'),
   ('5000','Operating expenses','expense','other')) v
on conflict do nothing;

create function public.dashboard(org uuid, d_from date, d_to date) returns jsonb
language sql stable security invoker set search_path = '' as $$
with l as (
  select e.id, e.entry_date d, e.entry_type, e.description, a.type, a.kind, a.name, x.debit, x.credit
  from public.journal_entries e
  join public.journal_entry_lines x on x.entry_id = e.id
  join public.chart_of_accounts a on a.id = x.account_id
  where e.organization_id = org and e.status = 'posted' and e.entry_date <= d_to
), p as (select * from l where entry_type <> 'closing' and type in ('income','expense'))
select jsonb_build_object(
  'income', (select coalesce(sum(credit-debit),0) from p where type='income' and d >= d_from),
  'expense', (select coalesce(sum(debit-credit),0) from p where type='expense' and d >= d_from),
  'prev_income', (select coalesce(sum(credit-debit),0) from p where type='income' and d >= d_from - (d_to-d_from+1) and d < d_from),
  'prev_expense', (select coalesce(sum(debit-credit),0) from p where type='expense' and d >= d_from - (d_to-d_from+1) and d < d_from),
  'cash', (select coalesce(sum(debit-credit),0) from l where kind='cash'),
  'bank', (select coalesce(sum(debit-credit),0) from l where kind='bank'),
  'receivable', (select coalesce(sum(debit-credit),0) from l where kind='receivable'),
  'payable', (select coalesce(sum(credit-debit),0) from l where kind='payable'),
  'monthly', (select jsonb_agg(jsonb_build_object('month', to_char(m,'Mon YY'), 'Income', i, 'Expenses', x, 'Profit', i-x) order by m)
     from (select m, coalesce(sum(credit-debit) filter (where type='income'),0) i,
                     coalesce(sum(debit-credit) filter (where type='expense'),0) x
           from generate_series(date_trunc('month', d_to::timestamp) - interval '11 months', date_trunc('month', d_to::timestamp), interval '1 month') m
           left join p on date_trunc('month', p.d::timestamp) = m group by m) t),
  'categories', (select coalesce(jsonb_agg(to_jsonb(t) order by t.amount desc),'[]') from
     (select name, sum(debit-credit) amount from p where type='expense' and d >= d_from group by name) t),
  'recent', (select coalesce(jsonb_agg(to_jsonb(t) order by t.d desc),'[]') from
     (select id, d, description, sum(debit) amount from l where d >= d_from group by id, d, description order by d desc limit 8) t)
) $$;

alter table public.chart_of_accounts enable row level security;
alter table public.journal_entries enable row level security;
alter table public.journal_entry_lines enable row level security;
create policy r on public.chart_of_accounts for select to authenticated using (public.my_role(organization_id) is not null);
create policy r on public.journal_entries for select to authenticated using (public.my_role(organization_id) is not null);
create policy r on public.journal_entry_lines for select to authenticated using (public.my_role(organization_id) is not null);
revoke all on public.chart_of_accounts, public.journal_entries, public.journal_entry_lines from anon, authenticated;
grant select on public.chart_of_accounts, public.journal_entries, public.journal_entry_lines to authenticated;
revoke execute on function public.seed_accounts(), public.dashboard(uuid,date,date) from public, anon;
grant execute on function public.dashboard(uuid,date,date) to authenticated;
commit;
