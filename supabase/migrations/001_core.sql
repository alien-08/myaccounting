create table public.roles (name text primary key);
insert into public.roles values ('Owner'),('Administrator'),('Accountant'),('Staff'),('Viewer');

create table public.profiles (
  id uuid primary key references auth.users on delete cascade,
  full_name text not null default '' check (length(full_name) <= 120)
);
create table public.organizations (
  id uuid primary key default gen_random_uuid(),
  name text not null check (length(trim(name)) between 1 and 160),
  address text not null default '',
  tin text not null default '',
  currency text not null default 'PHP' check (currency ~ '^[A-Z]{3}$'),
  timezone text not null default 'Asia/Manila',
  fiscal_year_start_month int not null default 1 check (fiscal_year_start_month between 1 and 12),
  created_by uuid, created_at timestamptz not null default now(),
  updated_by uuid, updated_at timestamptz
);
create table public.organization_members (
  organization_id uuid not null references public.organizations on delete cascade,
  user_id uuid not null references auth.users on delete cascade,
  role text not null references public.roles,
  primary key (organization_id, user_id)
);
create index on public.organization_members (user_id);
create table public.audit_logs (
  id bigint generated always as identity primary key,
  organization_id uuid not null references public.organizations on delete cascade,
  actor uuid, action text not null, table_name text not null,
  old_data jsonb, new_data jsonb, created_at timestamptz not null default now()
);
create index on public.audit_logs (organization_id, created_at desc);

create function public.my_role(org uuid) returns text
language sql stable security definer set search_path = '' as
$$ select role from public.organization_members where organization_id = org and user_id = auth.uid() $$;

create function public.handle_new_user() returns trigger
language plpgsql security definer set search_path = '' as $$
declare org uuid;
begin
  insert into public.profiles values (new.id, left(coalesce(new.raw_user_meta_data->>'full_name',''),120));
  insert into public.organizations (name, created_by) values ('My company', new.id) returning id into org;
  insert into public.organization_members values (org, new.id, 'Owner');
  return new;
end $$;
create trigger on_auth_user_created after insert on auth.users
  for each row execute function public.handle_new_user();

create function public.track_organization() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  perform now() at time zone new.timezone; -- rejects unknown timezones
  new.updated_by := auth.uid(); new.updated_at := now();
  insert into public.audit_logs (organization_id, actor, action, table_name, old_data, new_data)
  values (new.id, auth.uid(), 'UPDATE', 'organizations', to_jsonb(old), to_jsonb(new));
  return new;
end $$;
create trigger organizations_track before update on public.organizations
  for each row execute function public.track_organization();

alter table public.roles enable row level security;
alter table public.profiles enable row level security;
alter table public.organizations enable row level security;
alter table public.organization_members enable row level security;
alter table public.audit_logs enable row level security;

create policy read_roles on public.roles for select to authenticated using (true);
create policy read_profile on public.profiles for select to authenticated using (id = auth.uid());
create policy edit_profile on public.profiles for update to authenticated using (id = auth.uid()) with check (id = auth.uid());
create policy read_org on public.organizations for select to authenticated using (public.my_role(id) is not null);
create policy edit_org on public.organizations for update to authenticated
  using (public.my_role(id) in ('Owner','Administrator')) with check (public.my_role(id) in ('Owner','Administrator'));
create policy read_members on public.organization_members for select to authenticated using (public.my_role(organization_id) is not null);
create policy read_audit on public.audit_logs for select to authenticated using (public.my_role(organization_id) in ('Owner','Administrator','Accountant'));

revoke all on public.roles, public.profiles, public.organizations, public.organization_members, public.audit_logs from anon, authenticated;
grant select on public.roles, public.profiles, public.organizations, public.organization_members, public.audit_logs to authenticated;
grant update (full_name) on public.profiles to authenticated;
grant update (name, address, tin, currency, timezone, fiscal_year_start_month) on public.organizations to authenticated;
revoke execute on function public.handle_new_user(), public.track_organization() from public, anon, authenticated;
