begin;
alter table public.journal_entries add column closes date;

-- locks closed years; a closing can only be reversed on its own date, latest first
create function public.lock_closed() returns trigger language plpgsql security definer set search_path = '' as $$
declare target date; latest date;
begin
  select closes into target from public.journal_entries where id = new.reverses;
  select max(c.closes) into latest from public.journal_entries c where c.organization_id = new.organization_id
    and c.closes is not null and not exists (select 1 from public.journal_entries r where r.reverses = c.id);
  if target is not null then
    if new.entry_date <> target or target <> latest then raise exception 'Use Reopen year in Settings, latest year first'; end if;
  elsif new.entry_date <= latest then raise exception 'The books are closed up to %', latest;
  end if;
  return new;
end $$;
create trigger lock_closed before insert on public.journal_entries for each row execute function public.lock_closed();

create function public.close_year(org uuid, year_end date) returns void language plpgsql security definer set search_path = '' as $$
declare o public.organizations; e uuid; re uuid; diff numeric;
begin
  select * into o from public.organizations where id = org for update;
  if coalesce(public.my_role(org) not in ('Owner','Administrator','Accountant'), true) then raise exception 'Not allowed'; end if;
  if extract(day from year_end + 1) <> 1 or extract(month from year_end + 1) <> o.fiscal_year_start_month or year_end >= (now() at time zone o.timezone)::date
  then raise exception 'Choose the last day of a financial year that has already ended'; end if;
  select id into re from public.chart_of_accounts where organization_id = org and code = '3100' and type = 'equity';
  if re is null then raise exception 'Account 3100 Retained earnings is required'; end if;
  insert into public.journal_entries (organization_id, entry_date, description, entry_type, status, closes)
  values (org, year_end, 'Year-end closing ' || year_end, 'closing', 'posted', year_end) returning id into e;
  insert into public.journal_entry_lines (organization_id, entry_id, account_id, debit, credit)
  select org, e, a.id, greatest(-sum(l.debit - l.credit), 0), greatest(sum(l.debit - l.credit), 0)
  from public.journal_entry_lines l join public.journal_entries j on j.id = l.entry_id join public.chart_of_accounts a on a.id = l.account_id
  where j.organization_id = org and j.status = 'posted' and j.entry_date <= year_end and a.type in ('income','expense')
  group by a.id having sum(l.debit - l.credit) <> 0;
  if not found then raise exception 'There is nothing to close for that year'; end if;
  select sum(debit - credit) into diff from public.journal_entry_lines where entry_id = e;
  if diff <> 0 then
    insert into public.journal_entry_lines (organization_id, entry_id, account_id, debit, credit)
    values (org, e, re, greatest(-diff, 0), greatest(diff, 0));
  end if;
  insert into public.audit_logs (organization_id, actor, action, table_name, new_data)
  values (org, auth.uid(), 'CLOSE', 'journal_entries', jsonb_build_object('year_end', year_end));
end $$;
revoke execute on function public.lock_closed(), public.close_year(uuid,date) from public, anon;
grant execute on function public.close_year(uuid,date) to authenticated;
commit;
