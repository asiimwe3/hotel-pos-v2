-- Derycode Hotel POS v3 · 010 foundation
-- Properties, the ten roles, the permission matrix, sequences and the audit log.
-- Safe to run on the live project: it only adds tables, columns and functions.
begin;

create schema if not exists hotel;
create extension if not exists btree_gist;

-- ---------------------------------------------------------------- properties
create table if not exists hotel.properties (
  id uuid primary key default gen_random_uuid(),
  code text not null unique,
  name text not null,
  address text,
  phone text,
  email text,
  currency text not null default 'UGX',
  timezone text not null default 'Africa/Kampala',
  vat_percent numeric(5,2) not null default 0,
  service_charge_percent numeric(5,2) not null default 0,
  created_at timestamptz not null default now()
);

do $$
begin
  if not exists (select 1 from hotel.properties) then
    insert into hotel.properties (code, name)
    values ('relie', coalesce((select value from hotel.settings where key = 'hotel_name'), 'Relie Motel'));
  end if;
end $$;

-- --------------------------------------------------------------------- roles
-- A person may hold several roles. staff.role stays as the home role so the
-- v2 pages keep working during the changeover.
create table if not exists hotel.staff_roles (
  staff_id uuid not null references hotel.staff(id) on delete cascade,
  role text not null check (role in ('receptionist','housekeeping','waiter','bartender',
                                     'kitchen','storekeeper','accountant','manager','ceo')),
  created_at timestamptz not null default now(),
  primary key (staff_id, role)
);

alter table hotel.staff add column if not exists property_id uuid references hotel.properties(id);
alter table hotel.staff add column if not exists phone text;
alter table hotel.staff add column if not exists pin_hash text;
alter table hotel.staff add column if not exists last_login_at timestamptz;

insert into hotel.staff_roles (staff_id, role)
select s.id, s.role from hotel.staff s
where s.role in ('receptionist','housekeeping','waiter','bartender','kitchen',
                 'storekeeper','accountant','manager','ceo')
on conflict do nothing;

update hotel.staff s
set property_id = (select id from hotel.properties order by created_at limit 1)
where s.property_id is null;

-- The written permission matrix lives in a table so the policies, the tests and
-- the documentation all read the same source.
create table if not exists hotel.permissions (
  role text not null,
  resource text not null,
  can_select boolean not null default false,
  can_insert boolean not null default false,
  can_update boolean not null default false,
  can_delete boolean not null default false,
  primary key (role, resource)
);

create or replace function hotel.my_roles() returns text[]
language sql stable security definer set search_path = hotel, auth, pg_temp as $$
  select coalesce(array_agg(distinct r.role), '{}')
  from hotel.staff s
  join hotel.staff_roles r on r.staff_id = s.id
  where s.user_id = auth.uid() and coalesce(s.active, true)
$$;

create or replace function hotel.is_staff() returns boolean
language sql stable security definer set search_path = hotel, auth, pg_temp as $$
  select exists (select 1 from hotel.staff s
                 where s.user_id = auth.uid() and coalesce(s.active, true))
$$;

-- Highest role first, so a manager who also waits tables is treated as a manager.
create or replace function hotel.current_staff_role() returns text
language sql stable security definer set search_path = hotel, auth, pg_temp as $$
  select coalesce(
    (select r.role from hotel.staff s
       join hotel.staff_roles r on r.staff_id = s.id
      where s.user_id = auth.uid() and coalesce(s.active, true)
      order by case r.role when 'ceo' then 1 when 'manager' then 2 when 'accountant' then 3
                            when 'receptionist' then 4 else 5 end
      limit 1),
    (select s.role from hotel.staff s
      where s.user_id = auth.uid() and coalesce(s.active, true) limit 1)
  )
$$;

-- One question asked by every policy: may the signed-in person do this?
create or replace function hotel.can(p_resource text, p_action text) returns boolean
language sql stable security definer set search_path = hotel, auth, pg_temp as $$
  select exists (
    select 1
    from hotel.permissions p
    join hotel.staff s on s.user_id = auth.uid() and coalesce(s.active, true)
    join hotel.staff_roles r on r.staff_id = s.id and r.role = p.role
    where p.resource = p_resource
      and case lower(p_action)
            when 'select' then p.can_select
            when 'insert' then p.can_insert
            when 'update' then p.can_update
            when 'delete' then p.can_delete
            else false
          end
  )
$$;

-- ---------------------------------------------------------------- sequences
-- Human references come from sequences, never from a timestamp plus random digits.
create sequence if not exists hotel.seq_booking_ref start 1001;
create sequence if not exists hotel.seq_receipt start 1001;
create sequence if not exists hotel.seq_invoice start 1001;

create or replace function hotel.next_ref(p_kind text) returns text
language plpgsql volatile security definer set search_path = hotel, pg_temp as $$
declare v text;
begin
  case lower(p_kind)
    when 'booking' then v := 'BK-' || lpad(nextval('hotel.seq_booking_ref')::text, 6, '0');
    when 'receipt' then v := 'R' || lpad(nextval('hotel.seq_receipt')::text, 6, '0');
    when 'invoice' then v := 'INV-' || lpad(nextval('hotel.seq_invoice')::text, 6, '0');
    else raise exception 'unknown reference kind: %', p_kind;
  end case;
  return v;
end $$;

-- ------------------------------------------------------------------- audit
create table if not exists hotel.audit_log (
  id bigserial primary key,
  at timestamptz not null default now(),
  actor uuid,
  actor_email text,
  actor_role text,
  table_name text not null,
  op text not null,
  row_id text,
  old_data jsonb,
  new_data jsonb,
  device text
);

create index if not exists audit_log_at_idx on hotel.audit_log (at desc);
create index if not exists audit_log_table_idx on hotel.audit_log (table_name, at desc);

create or replace function hotel.audit_row() returns trigger
language plpgsql security definer set search_path = hotel, auth, pg_temp as $$
declare
  v_actor uuid := auth.uid();
  v_email text;
  v_role text;
  v_device text;
  v_old jsonb;
  v_new jsonb;
  v_row text;
begin
  begin
    select s.email into v_email from hotel.staff s where s.user_id = v_actor limit 1;
    v_role := hotel.current_staff_role();
    v_device := nullif(current_setting('request.headers', true)::json ->> 'user-agent', '');
  exception when others then
    v_email := null; v_role := null; v_device := null;
  end;

  v_old := case when tg_op in ('UPDATE','DELETE') then to_jsonb(old) end;
  v_new := case when tg_op in ('INSERT','UPDATE') then to_jsonb(new) end;

  -- not every table has an id column, so find the row key generically
  v_row := coalesce(v_new ->> 'id', v_old ->> 'id',
                    v_new ->> 'key', v_old ->> 'key',
                    v_new ->> 'staff_id', v_old ->> 'staff_id',
                    v_new ->> 'role', v_old ->> 'role',
                    v_new ->> 'room_id', v_old ->> 'room_id');

  insert into hotel.audit_log (actor, actor_email, actor_role, table_name, op, row_id, old_data, new_data, device)
  values (v_actor, v_email, v_role, tg_table_name, tg_op, v_row, v_old, v_new, v_device);

  return case when tg_op = 'DELETE' then old else new end;
end $$;

-- ---------------------------------------------------------------- approvals
create table if not exists hotel.approvals (
  id uuid primary key default gen_random_uuid(),
  kind text not null check (kind in ('void','refund','discount','rate_change','stock_adjustment')),
  subject_table text,
  subject_id uuid,
  amount numeric(14,2),
  reason text,
  requested_by uuid,
  requested_at timestamptz not null default now(),
  status text not null default 'pending' check (status in ('pending','approved','rejected')),
  decided_by uuid,
  decided_at timestamptz
);

commit;
