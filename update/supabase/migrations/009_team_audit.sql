begin;
create unique index one_company_per_user on public.organization_members (user_id);
create table public.invitations (
  organization_id uuid not null references public.organizations on delete cascade,
  email text not null check (email = lower(trim(email))),
  role text not null references public.roles check (role <> 'Owner'),
  primary key (organization_id, email)
);
alter table public.invitations enable row level security;
revoke all on public.invitations from anon, authenticated;
grant select, insert, delete on public.invitations to authenticated;
create policy r on public.invitations for select to authenticated using (public.my_role(organization_id) = 'Owner' or email = lower(auth.jwt()->>'email'));
create policy i on public.invitations for insert to authenticated with check (public.my_role(organization_id) = 'Owner');
create policy d on public.invitations for delete to authenticated using (public.my_role(organization_id) = 'Owner' or email = lower(auth.jwt()->>'email'));

create function public.accept_invitation(org uuid) returns void language plpgsql security definer set search_path = '' as $$
declare i public.invitations; mine uuid; mail text;
begin
  select lower(email) into mail from auth.users where id = auth.uid() and email_confirmed_at is not null;
  select * into i from public.invitations where organization_id = org and email = mail;
  if i.email is null then raise exception 'No invitation found for your confirmed email'; end if;
  select organization_id into mine from public.organization_members where user_id = auth.uid();
  if exists (select 1 from public.journal_entries where organization_id = mine) or exists (select 1 from public.transactions where organization_id = mine)
     or exists (select 1 from public.organization_members where organization_id = mine and user_id <> auth.uid())
  then raise exception 'Your own company already has records or members. Use a different email.'; end if;
  update public.organization_members set organization_id = org, role = i.role where user_id = auth.uid();
  delete from public.invitations where organization_id = org and email = mail;
end $$;

-- change a member's role; null removes them and gives them a new empty company
create function public.set_member(member uuid, new_role text) returns void language plpgsql security definer set search_path = '' as $$
declare m public.organization_members; org uuid;
begin
  select * into m from public.organization_members where user_id = member for update;
  if coalesce(public.my_role(m.organization_id) <> 'Owner', true) or m.role = 'Owner' or new_role = 'Owner' then raise exception 'Not allowed'; end if;
  if new_role is not null then
    update public.organization_members set role = new_role where user_id = member;
  else
    insert into public.organizations (name, created_by) values ('My company', member) returning id into org;
    delete from public.organization_members where user_id = member;
    insert into public.organization_members values (org, member, 'Owner');
  end if;
  insert into public.audit_logs (organization_id, actor, action, table_name, new_data)
  values (m.organization_id, auth.uid(), 'MEMBER', 'organization_members', jsonb_build_object('user', member, 'role', new_role));
end $$;

create function public.team() returns table (user_id uuid, email text, role text) language sql stable security definer set search_path = '' as $$
  select m.user_id, u.email::text, m.role from public.organization_members m join auth.users u on u.id = m.user_id
  where public.my_role(m.organization_id) is not null $$;

create function public.audit_row() returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if auth.uid() is not null then
    insert into public.audit_logs (organization_id, actor, action, table_name, old_data, new_data)
    values ((coalesce(to_jsonb(new), to_jsonb(old))->>'organization_id')::uuid, auth.uid(), tg_op, tg_table_name, to_jsonb(old), to_jsonb(new));
  end if;
  return null;
end $$;
create trigger audit_changes after insert or update or delete on public.chart_of_accounts for each row execute function public.audit_row();
create trigger audit_changes after insert or update or delete on public.contacts for each row execute function public.audit_row();
create trigger audit_changes after insert or update or delete on public.budgets for each row execute function public.audit_row();
create trigger audit_changes after insert or update or delete on public.tax_rates for each row execute function public.audit_row();
revoke execute on function public.accept_invitation(uuid), public.set_member(uuid,text), public.team(), public.audit_row() from public, anon;
grant execute on function public.accept_invitation(uuid), public.set_member(uuid,text), public.team() to authenticated;
commit;
