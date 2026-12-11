-- PERMANENT. Download a backup first. Change the email on the next line.
do $$
declare org uuid; t text;
begin
  select m.organization_id into org from public.organization_members m join auth.users u on u.id = m.user_id
  where lower(u.email) = lower('YOUR-EMAIL@example.com') and m.role = 'Owner';
  if org is null then raise exception 'No owner found for that email. Nothing was deleted.'; end if;
  foreach t in array array['cleared_lines','bank_reconciliations','payments','documents','transfers','recurring_expenses','attachments',
    'transactions','journal_entry_lines','journal_entries','budgets','contacts','audit_logs'] loop
    execute format('delete from public.%I where organization_id = $1', t) using org;
  end loop;
end $$;
