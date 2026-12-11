begin;
alter table public.chart_of_accounts
  add constraint name_code_required check (length(trim(code)) > 0 and length(trim(name)) > 0),
  add constraint kind_matches_type check (kind = 'other' or (kind = 'payable' and type = 'liability') or (kind in ('cash','bank','receivable') and type = 'asset'));
alter table public.journal_entries add column reverses uuid unique references public.journal_entries;

create function public.protect_tax_accounts() returns trigger language plpgsql set search_path = '' as $$
begin
  if old.code in ('1300','1310','2100','2110') and (new.code <> old.code or not new.is_active)
  then raise exception 'Tax accounts used for posting cannot be recoded or deactivated'; end if;
  return new;
end $$;
create trigger protect_tax before update on public.chart_of_accounts for each row execute function public.protect_tax_accounts();

create policy i on public.chart_of_accounts for insert to authenticated with check (public.my_role(organization_id) in ('Owner','Administrator','Accountant'));
create policy u on public.chart_of_accounts for update to authenticated using (public.my_role(organization_id) in ('Owner','Administrator','Accountant'));
grant insert (organization_id, code, name, type, kind), update (code, name, is_active) on public.chart_of_accounts to authenticated;

create function public.check_balanced() returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if (select sum(debit) <> sum(credit) from public.journal_entry_lines where entry_id = new.entry_id)
  then raise exception 'Debits and credits must be equal'; end if;
  return null;
end $$;
create constraint trigger balanced after insert or update on public.journal_entry_lines
  deferrable initially deferred for each row execute function public.check_balanced();

-- the client supplies the entry id, so a repeated submit cannot post twice
create function public.post_journal(entry uuid, org uuid, d date, memo text, ref text, kind text, lines jsonb)
returns void language plpgsql security definer set search_path = '' as $$
begin
  if coalesce(public.my_role(org) not in ('Owner','Administrator','Accountant'), true) then raise exception 'Not allowed'; end if;
  if length(trim(memo)) = 0 or jsonb_array_length(lines) < 2 then raise exception 'Add a description and at least two lines'; end if;
  if kind not in ('standard','adjusting','closing') then raise exception 'Invalid entry type'; end if;
  if exists (select 1 from jsonb_to_recordset(lines) l(account uuid) left join public.chart_of_accounts a
             on a.id = l.account and a.organization_id = org and a.is_active where a.id is null)
  then raise exception 'Choose an active account on every line'; end if;
  insert into public.journal_entries (id, organization_id, entry_date, description, reference, entry_type, status)
  values (entry, org, d, memo, ref, kind, 'posted');
  insert into public.journal_entry_lines (organization_id, entry_id, account_id, debit, credit)
  select org, entry, l.account, l.debit, l.credit from jsonb_to_recordset(lines) l(account uuid, debit numeric, credit numeric);
  insert into public.audit_logs (organization_id, actor, action, table_name, new_data)
  values (org, auth.uid(), 'POST', 'journal_entries', jsonb_build_object('id', entry, 'lines', lines));
end $$;

create function public.reverse_journal(entry uuid, d date) returns void language plpgsql security definer set search_path = '' as $$
declare j public.journal_entries; n uuid;
begin
  select * into j from public.journal_entries where id = entry for update;
  if j.id is null or coalesce(public.my_role(j.organization_id) not in ('Owner','Administrator','Accountant'), true) then raise exception 'Not allowed'; end if;
  if j.reverses is not null or j.entry_type = 'reversing' then raise exception 'A reversal cannot be reversed'; end if;
  if exists (select 1 from public.transactions where entry_id = entry) then raise exception 'Void this from the Income or Expenses page'; end if;
  if exists (select 1 from public.journal_entries where reverses = entry) then raise exception 'Already reversed'; end if;
  if d < j.entry_date then raise exception 'Reversal date is before the original entry'; end if;
  insert into public.journal_entries (organization_id, entry_date, description, reference, entry_type, status, reverses)
  values (j.organization_id, d, 'Reversal: ' || j.description, j.reference, case j.entry_type when 'closing' then 'closing' else 'reversing' end, 'posted', entry)
  returning id into n;
  insert into public.journal_entry_lines (organization_id, entry_id, account_id, debit, credit)
  select organization_id, n, account_id, credit, debit from public.journal_entry_lines where entry_id = entry;
  insert into public.audit_logs (organization_id, actor, action, table_name, new_data)
  values (j.organization_id, auth.uid(), 'REVERSE', 'journal_entries', jsonb_build_object('original', entry, 'reversal', n));
end $$;
revoke execute on function public.protect_tax_accounts(), public.check_balanced(), public.post_journal(uuid,uuid,date,text,text,text,jsonb), public.reverse_journal(uuid,date) from public, anon;
grant execute on function public.post_journal(uuid,uuid,date,text,text,text,jsonb), public.reverse_journal(uuid,date), public.protect_tax_accounts() to authenticated;
commit;
