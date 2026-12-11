begin;
create table public.contacts (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations on delete cascade,
  kind text not null check (kind in ('customer','supplier')),
  name text not null check (length(trim(name)) > 0), email text not null default '', tin text not null default '',
  unique (organization_id, id)
);
create table public.documents (
  id uuid primary key,
  organization_id uuid not null references public.organizations on delete cascade,
  kind text not null check (kind in ('invoice','bill')),
  number text not null check (length(trim(number)) > 0),
  contact_id uuid not null, doc_date date not null, due_date date not null check (due_date >= doc_date),
  items jsonb not null, total numeric(16,2) not null check (total > 0), vat numeric(16,2) not null check (vat >= 0 and vat < total),
  paid numeric(16,2) not null default 0 check (paid >= 0 and paid <= total),
  void boolean not null default false, entry_id uuid not null references public.journal_entries,
  created_by uuid default auth.uid(), created_at timestamptz not null default now(),
  foreign key (organization_id, contact_id) references public.contacts (organization_id, id)
);
create unique index on public.documents (organization_id, kind, contact_id, number) where not void;
create unique index on public.documents (organization_id, number) where kind = 'invoice' and not void;
create table public.payments (
  id uuid primary key,
  organization_id uuid not null references public.organizations on delete cascade,
  document_id uuid not null references public.documents,
  pay_date date not null, amount numeric(16,2) not null check (amount >= 0), ewt numeric(16,2) not null check (ewt >= 0),
  void boolean not null default false, entry_id uuid not null references public.journal_entries,
  created_by uuid default auth.uid(), check (amount + ewt > 0)
);
alter table public.contacts enable row level security;
alter table public.documents enable row level security;
alter table public.payments enable row level security;
revoke all on public.contacts, public.documents, public.payments from anon, authenticated;
grant select on public.contacts, public.documents, public.payments to authenticated;
grant insert (organization_id, kind, name, email, tin), update (name, email, tin) on public.contacts to authenticated;
create policy r on public.contacts for select to authenticated using (public.my_role(organization_id) is not null);
create policy i on public.contacts for insert to authenticated with check (public.my_role(organization_id) <> 'Viewer');
create policy u on public.contacts for update to authenticated using (public.my_role(organization_id) <> 'Viewer');
create policy r on public.documents for select to authenticated using (public.my_role(organization_id) is not null);
create policy r on public.payments for select to authenticated using (public.my_role(organization_id) is not null);

-- internal helper: posts lines given as [account code or id, debit, credit]
create function public.post_codes(org uuid, d date, memo text, ref text, lines jsonb) returns uuid
language plpgsql security definer set search_path = '' as $$
declare e uuid := gen_random_uuid();
begin
  perform public.post_journal(e, org, d, memo, ref, 'standard',
    (select jsonb_agg(jsonb_build_object('account', a.id, 'debit', (l->>1)::numeric, 'credit', (l->>2)::numeric))
     from jsonb_array_elements(lines) l join public.chart_of_accounts a
       on a.organization_id = org and (a.code = l->>0 or a.id::text = l->>0)
     where (l->>1)::numeric + (l->>2)::numeric > 0));
  return e;
end $$;

create function public.create_document(doc uuid, k text, num text, contact uuid, d date, due date, category uuid, tax numeric, lines jsonb)
returns void language plpgsql security definer set search_path = '' as $$
declare c public.contacts; t numeric; v numeric := round(coalesce(tax,0),2); e uuid;
begin
  select * into c from public.contacts where id = contact and kind = case k when 'invoice' then 'customer' else 'supplier' end;
  if c.id is null or coalesce(public.my_role(c.organization_id) not in ('Owner','Administrator','Accountant'), true) then raise exception 'Not allowed'; end if;
  if not exists (select 1 from public.chart_of_accounts where id = category and organization_id = c.organization_id
                 and type = case k when 'invoice' then 'income' else 'expense' end) then raise exception 'Invalid category'; end if;
  if exists (select 1 from jsonb_to_recordset(lines) x(qty numeric, price numeric) where coalesce(qty <= 0 or price < 0, true)) then raise exception 'Check quantities and prices'; end if;
  select sum(round(qty * price, 2)) into t from jsonb_to_recordset(lines) x(qty numeric, price numeric);
  e := public.post_codes(c.organization_id, d, initcap(k) || ' ' || num || ': ' || c.name, num, case k
    when 'invoice' then jsonb_build_array(jsonb_build_array('1100', t, 0), jsonb_build_array(category, 0, t - v), jsonb_build_array('2100', 0, v))
    else jsonb_build_array(jsonb_build_array(category, t - v, 0), jsonb_build_array('1300', v, 0), jsonb_build_array('2000', 0, t)) end);
  insert into public.documents (id, organization_id, kind, number, contact_id, doc_date, due_date, items, total, vat, entry_id)
  values (doc, c.organization_id, k, num, contact, d, due, lines, t, v, e);
end $$;

create function public.pay_document(payment uuid, doc uuid, d date, account uuid, amt numeric, tax numeric)
returns void language plpgsql security definer set search_path = '' as $$
declare x public.documents; a numeric := round(coalesce(amt,0),2); w numeric := round(coalesce(tax,0),2); e uuid;
begin
  select * into x from public.documents where id = doc for update;
  if x.id is null or coalesce(public.my_role(x.organization_id) not in ('Owner','Administrator','Accountant'), true) then raise exception 'Not allowed'; end if;
  if x.void or a + w > x.total - x.paid or d < x.doc_date then raise exception 'Payment exceeds the balance, predates the document, or the document is void'; end if;
  if not exists (select 1 from public.chart_of_accounts where id = account and organization_id = x.organization_id and kind in ('cash','bank')) then raise exception 'Invalid account'; end if;
  e := public.post_codes(x.organization_id, d, 'Payment for ' || x.kind || ' ' || x.number, x.number, case x.kind
    when 'invoice' then jsonb_build_array(jsonb_build_array(account, a, 0), jsonb_build_array('1310', w, 0), jsonb_build_array('1100', 0, a + w))
    else jsonb_build_array(jsonb_build_array('2000', a + w, 0), jsonb_build_array(account, 0, a), jsonb_build_array('2110', 0, w)) end);
  insert into public.payments (id, organization_id, document_id, pay_date, amount, ewt, entry_id) values (payment, x.organization_id, doc, d, a, w, e);
  update public.documents set paid = paid + a + w where id = doc;
end $$;

-- what: 'document' or 'payment'
create function public.void_trade(what text, item uuid) returns void language plpgsql security definer set search_path = '' as $$
declare x public.documents; p public.payments; old uuid; e uuid; today date;
begin
  if what = 'payment' then select * into p from public.payments where id = item; end if;
  select * into x from public.documents where id = coalesce(p.document_id, item) for update;
  if what = 'payment' then select * into p from public.payments where id = item for update; end if;
  if x.id is null or coalesce(public.my_role(x.organization_id) not in ('Owner','Administrator','Accountant'), true) then raise exception 'Not allowed'; end if;
  if what = 'payment' then
    if p.void then raise exception 'Already void'; end if;
    old := p.entry_id;
    update public.payments set void = true where id = item;
    update public.documents set paid = paid - p.amount - p.ewt where id = x.id;
  else
    if x.void or x.paid > 0 then raise exception 'Void its payments first, or it is already void'; end if;
    old := x.entry_id;
    update public.documents set void = true where id = x.id;
  end if;
  select (now() at time zone timezone)::date into today from public.organizations where id = x.organization_id;
  insert into public.journal_entries (organization_id, entry_date, description, reference, entry_type, status)
  select organization_id, greatest(today, entry_date), 'Void: ' || description, reference, 'reversing', 'posted' from public.journal_entries where id = old returning id into e;
  insert into public.journal_entry_lines (organization_id, entry_id, account_id, debit, credit)
  select organization_id, e, account_id, credit, debit from public.journal_entry_lines where entry_id = old;
  insert into public.audit_logs (organization_id, actor, action, table_name, new_data)
  values (x.organization_id, auth.uid(), 'VOID', what, jsonb_build_object('id', item));
end $$;

create function public.guard_trade_entries() returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if exists (select 1 from public.documents where entry_id = new.reverses) or exists (select 1 from public.payments where entry_id = new.reverses)
  then raise exception 'Void this from the Receivables or Payables page'; end if;
  return new;
end $$;
create trigger guard_trade before insert on public.journal_entries for each row execute function public.guard_trade_entries();

revoke execute on function public.post_codes(uuid,date,text,text,jsonb), public.guard_trade_entries(), public.create_document(uuid,text,text,uuid,date,date,uuid,numeric,jsonb), public.pay_document(uuid,uuid,date,uuid,numeric,numeric), public.void_trade(text,uuid) from public, anon, authenticated;
grant execute on function public.create_document(uuid,text,text,uuid,date,date,uuid,numeric,jsonb), public.pay_document(uuid,uuid,date,uuid,numeric,numeric), public.void_trade(text,uuid) to authenticated;
commit;
