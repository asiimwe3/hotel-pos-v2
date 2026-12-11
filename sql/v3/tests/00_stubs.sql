-- Local-only stubs so the v3 migrations can be tested on plain Postgres
-- (Neon) without Supabase Auth. Never run this on the hotel project.
create schema if not exists auth;

create table if not exists auth.users (
  id uuid primary key default gen_random_uuid(),
  email text
);

create or replace function auth.uid() returns uuid
language sql stable as $$
  select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid
$$;

do $$
begin
  if not exists (select 1 from pg_roles where rolname = 'anon') then
    execute 'create role anon nologin';
  end if;
  if not exists (select 1 from pg_roles where rolname = 'authenticated') then
    execute 'create role authenticated nologin';
  end if;
  if not exists (select 1 from pg_roles where rolname = 'service_role') then
    execute 'create role service_role nologin';
  end if;
end $$;

grant usage on schema auth to authenticated, anon;
grant select on auth.users to authenticated;

do $$
begin
  execute format('grant authenticated to %I', current_user);
exception when others then null;
end $$;
