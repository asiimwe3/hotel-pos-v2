-- Derycode Hotel · v3, everything in one paste
--
-- Generated from sql/v3/010..060 for the Supabase SQL editor. Run it once
-- against the hotel project: it is idempotent, so running it twice is safe.
--
-- Do NOT add 070_lockdown.sql here. That one removes direct writes on the
-- money tables and must wait until the v3 console is the one taking money.
--
-- The live project already has a stray hotel.audit_log from an earlier
-- partial attempt. If the run below complains about its columns, uncomment
-- this line first (it holds no v3 history yet):
-- drop table if exists hotel.audit_log cascade;
--
-- Assumes sql/001_schema.sql, 002_rls.sql and 003_pos.sql are already applied
-- (they are, on the live project). Tested against Postgres 17: every file
-- re-applies cleanly twice in a row and sql/v3/tests/10_tests.sql passes.

-- ===== 010_foundation.sql =====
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


-- ===== 020_stays.sql =====
-- Derycode Hotel POS v3 · 020 stays and money tables
-- Adds to the v2 tables rather than replacing them, so the live data and the
-- v2 pages keep working while v3 screens are built.
begin;

-- ------------------------------------------------------------------- rooms
alter table hotel.room_types add column if not exists property_id uuid references hotel.properties(id);
alter table hotel.room_types add column if not exists max_adults int not null default 2;
alter table hotel.room_types add column if not exists max_children int not null default 0;
alter table hotel.room_types add column if not exists description text;

alter table hotel.rooms add column if not exists property_id uuid references hotel.properties(id);
alter table hotel.rooms add column if not exists floor text;
alter table hotel.rooms add column if not exists out_of_service_from date;
alter table hotel.rooms add column if not exists out_of_service_to date;
alter table hotel.rooms add column if not exists created_at timestamptz not null default now();

update hotel.rooms set property_id = (select id from hotel.properties order by created_at limit 1)
where property_id is null;

-- A room number is unique inside a property, not globally.
do $$
begin
  if exists (select 1 from pg_constraint where conname = 'rooms_room_number_key'
             and conrelid = 'hotel.rooms'::regclass) then
    alter table hotel.rooms drop constraint rooms_room_number_key;
  end if;
  if not exists (select 1 from pg_constraint where conname = 'rooms_property_number_key'
                 and conrelid = 'hotel.rooms'::regclass) then
    alter table hotel.rooms add constraint rooms_property_number_key unique (property_id, room_number);
  end if;
end $$;

create table if not exists hotel.rate_plans (
  id uuid primary key default gen_random_uuid(),
  property_id uuid references hotel.properties(id),
  room_type_id uuid references hotel.room_types(id),
  name text not null,
  kind text not null default 'standard' check (kind in ('standard','corporate','agent','promo','seasonal')),
  rate numeric(14,2) not null,
  valid_from date,
  valid_to date,
  min_nights int not null default 1,
  active boolean not null default true,
  created_at timestamptz not null default now()
);

create table if not exists hotel.rate_rules (
  id uuid primary key default gen_random_uuid(),
  rate_plan_id uuid not null references hotel.rate_plans(id) on delete cascade,
  weekday int check (weekday between 0 and 6),
  amount numeric(14,2),
  percent_adjust numeric(6,2),
  check (weekday is not null or amount is not null or percent_adjust is not null)
);

-- ------------------------------------------------------------------ guests
alter table hotel.guests add column if not exists property_id uuid references hotel.properties(id);
alter table hotel.guests add column if not exists id_type text;
alter table hotel.guests add column if not exists vip boolean not null default false;
alter table hotel.guests add column if not exists blacklist boolean not null default false;
alter table hotel.guests add column if not exists blacklist_reason text;
alter table hotel.guests add column if not exists preferences text;
alter table hotel.guests add column if not exists merged_into uuid references hotel.guests(id);

update hotel.guests set property_id = (select id from hotel.properties order by created_at limit 1)
where property_id is null;

create unique index if not exists guests_phone_key on hotel.guests (property_id, phone)
  where phone is not null and merged_into is null;

-- ---------------------------------------------------------------- bookings
alter table hotel.bookings add column if not exists property_id uuid references hotel.properties(id);
alter table hotel.bookings add column if not exists source text not null default 'walk-in';
alter table hotel.bookings add column if not exists adults int not null default 1;
alter table hotel.bookings add column if not exists children int not null default 0;
alter table hotel.bookings add column if not exists notes text;
alter table hotel.bookings add column if not exists request_id uuid;
alter table hotel.bookings add column if not exists created_by uuid;
alter table hotel.bookings add column if not exists cancelled_at timestamptz;
alter table hotel.bookings add column if not exists cancel_reason text;
alter table hotel.bookings add column if not exists checked_in_at timestamptz;
alter table hotel.bookings add column if not exists checked_out_at timestamptz;

update hotel.bookings set property_id = (select id from hotel.properties order by created_at limit 1)
where property_id is null;

create unique index if not exists bookings_request_id_key on hotel.bookings (request_id)
  where request_id is not null;

do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'bookings_status_check'
                 and conrelid = 'hotel.bookings'::regclass) then
    alter table hotel.bookings add constraint bookings_status_check
      check (status in ('Enquiry','Confirmed','Checked In','Checked Out','Cancelled','No Show','Waitlist'));
  end if;
  if not exists (select 1 from pg_constraint where conname = 'bookings_dates_check'
                 and conrelid = 'hotel.bookings'::regclass) then
    alter table hotel.bookings add constraint bookings_dates_check
      check (departure_date > arrival_date);
  end if;
end $$;

-- One row per room per booking, with the stay as a range so Postgres itself
-- refuses a double booking, even when two desks book offline at once.
create table if not exists hotel.booking_rooms (
  id uuid primary key default gen_random_uuid(),
  booking_id uuid not null references hotel.bookings(id) on delete cascade,
  room_id uuid not null references hotel.rooms(id),
  rate numeric(14,2) not null default 0,
  stay daterange not null,
  created_at timestamptz not null default now()
);

-- Existing double bookings are real and have to be seen, not silently dropped.
create table if not exists hotel.booking_conflicts (
  booking_id uuid,
  room_id uuid,
  stay daterange,
  reason text,
  found_at timestamptz not null default now()
);

do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'booking_rooms_no_overlap'
                 and conrelid = 'hotel.booking_rooms'::regclass) then
    alter table hotel.booking_rooms add constraint booking_rooms_no_overlap
      exclude using gist (room_id with =, stay with &&);
  end if;
end $$;

do $$
declare r record;
begin
  for r in
    select b.id, b.room_id, daterange(b.arrival_date, b.departure_date, '[)') as stay
    from hotel.bookings b
    where b.room_id is not null
      and b.status not in ('Cancelled')
      and not exists (select 1 from hotel.booking_rooms br where br.booking_id = b.id)
  loop
    begin
      insert into hotel.booking_rooms (booking_id, room_id, rate, stay)
      select b.id, r.room_id, coalesce(b.rate, 0), r.stay from hotel.bookings b where b.id = r.id;
    exception when exclusion_violation or unique_violation then
      insert into hotel.booking_conflicts (booking_id, room_id, stay, reason)
      values (r.id, r.room_id, r.stay, 'room already booked for part of these dates');
    end;
  end loop;
end $$;

create index if not exists booking_rooms_booking_idx on hotel.booking_rooms (booking_id);

-- ----------------------------------------------------------------- folios
create table if not exists hotel.folios (
  id uuid primary key default gen_random_uuid(),
  property_id uuid references hotel.properties(id),
  booking_id uuid references hotel.bookings(id),
  guest_id uuid references hotel.guests(id),
  status text not null default 'open' check (status in ('open','closed','void')),
  opened_at timestamptz not null default now(),
  closed_at timestamptz,
  closed_by uuid,
  notes text
);

create unique index if not exists folios_open_per_booking on hotel.folios (booking_id)
  where status = 'open' and booking_id is not null;

-- Append-only: a mistake is corrected by a reversing line, never by an update.
create table if not exists hotel.folio_lines (
  id uuid primary key default gen_random_uuid(),
  folio_id uuid not null references hotel.folios(id),
  department text not null default 'Rooms'
    check (department in ('Rooms','Restaurant','Bar','Stores','Laundry','Extras','Tax','Service')),
  description text not null,
  qty numeric(12,3) not null default 1,
  unit_price numeric(14,2) not null default 0,
  amount numeric(14,2) not null,
  reverses_line_id uuid references hotel.folio_lines(id),
  posted_by uuid,
  posted_at timestamptz not null default now(),
  request_id uuid
);

create unique index if not exists folio_lines_request_id_key on hotel.folio_lines (request_id)
  where request_id is not null;
create index if not exists folio_lines_folio_idx on hotel.folio_lines (folio_id);

-- --------------------------------------------------------------- payments
alter table hotel.payments add column if not exists property_id uuid references hotel.properties(id);
alter table hotel.payments add column if not exists folio_id uuid references hotel.folios(id);
alter table hotel.payments add column if not exists request_id uuid;
alter table hotel.payments add column if not exists reverses_payment_id uuid references hotel.payments(id);
alter table hotel.payments add column if not exists voided_at timestamptz;
alter table hotel.payments add column if not exists void_reason text;
alter table hotel.payments add column if not exists approved_by uuid;

update hotel.payments set property_id = (select id from hotel.properties order by created_at limit 1)
where property_id is null;

create unique index if not exists payments_request_id_key on hotel.payments (request_id)
  where request_id is not null;

do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'payments_method_check'
                 and conrelid = 'hotel.payments'::regclass) then
    alter table hotel.payments add constraint payments_method_check
      check (method in ('Cash','MTN MoMo','Airtel Money','Card','Bank Transfer','Deposit','Other'));
  end if;
  if not exists (select 1 from pg_constraint where conname = 'payments_amount_check'
                 and conrelid = 'hotel.payments'::regclass) then
    alter table hotel.payments add constraint payments_amount_check check (amount <> 0);
  end if;
end $$;

create table if not exists hotel.refunds (
  id uuid primary key default gen_random_uuid(),
  property_id uuid references hotel.properties(id),
  payment_id uuid not null references hotel.payments(id),
  amount numeric(14,2) not null check (amount > 0),
  method text,
  reason text not null,
  approval_id uuid references hotel.approvals(id),
  approved_by uuid,
  created_by uuid,
  created_at timestamptz not null default now(),
  request_id uuid
);

create unique index if not exists refunds_request_id_key on hotel.refunds (request_id)
  where request_id is not null;

-- ------------------------------------------------------- housekeeping and
-- ----------------------------------------------------------- maintenance
create table if not exists hotel.housekeeping_tasks (
  id uuid primary key default gen_random_uuid(),
  property_id uuid references hotel.properties(id),
  room_id uuid references hotel.rooms(id),
  kind text not null default 'departure'
    check (kind in ('departure','stayover','deep','inspection','linen')),
  status text not null default 'todo' check (status in ('todo','doing','done','blocked')),
  assigned_to uuid references hotel.staff(id),
  due_at timestamptz,
  notes text,
  created_at timestamptz not null default now(),
  completed_at timestamptz,
  completed_by uuid
);

create table if not exists hotel.maintenance_tickets (
  id uuid primary key default gen_random_uuid(),
  property_id uuid references hotel.properties(id),
  room_id uuid references hotel.rooms(id),
  title text not null,
  detail text,
  priority text not null default 'normal' check (priority in ('low','normal','high','urgent')),
  status text not null default 'open' check (status in ('open','in_progress','fixed','closed')),
  photo_path text,
  assigned_to uuid references hotel.staff(id),
  opened_by uuid,
  opened_at timestamptz not null default now(),
  closed_at timestamptz,
  blocks_room boolean not null default false
);

commit;


-- ===== 030_functions.sql =====
-- Derycode Hotel POS v3 · 030 money and stay functions
-- The browser never computes money. Every function is security definer, checks
-- the caller's role, and is idempotent on request_id so an offline replay can
-- never double-charge a guest.
begin;

-- ------------------------------------------------------------ folio balance
create or replace function hotel.folio_balance(p_folio_id uuid) returns numeric
language sql stable security definer set search_path = hotel, pg_temp as $$
  select coalesce((select sum(l.amount) from hotel.folio_lines l where l.folio_id = p_folio_id), 0)
       - coalesce((select sum(p.amount) from hotel.payments p
                    where p.folio_id = p_folio_id and p.status = 'Completed'), 0)
$$;

create or replace function hotel.quote_stay(p_room_type_id uuid, p_arrival date, p_departure date)
returns numeric
language sql stable security definer set search_path = hotel, pg_temp as $$
  select coalesce(rt.base_rate, 0) * greatest(p_departure - p_arrival, 1)
  from hotel.room_types rt where rt.id = p_room_type_id
$$;

-- ------------------------------------------------------------- post a charge
create or replace function hotel.post_charge(
  p_folio_id uuid, p_department text, p_description text,
  p_qty numeric default 1, p_unit_price numeric default null, p_request_id uuid default null
) returns hotel.folio_lines
language plpgsql security definer set search_path = hotel, auth, pg_temp as $$
declare v_line hotel.folio_lines; v_amount numeric; v_price numeric;
begin
  if auth.uid() is not null and not hotel.can('folio_lines','insert') then
    raise exception 'You are not allowed to post charges' using errcode = '42501';
  end if;

  if p_request_id is not null then
    select * into v_line from hotel.folio_lines where request_id = p_request_id;
    if found then return v_line; end if;
  end if;

  if not exists (select 1 from hotel.folios f where f.id = p_folio_id and f.status = 'open') then
    raise exception 'That folio is not open' using errcode = '22023';
  end if;

  v_price := coalesce(p_unit_price, 0);
  v_amount := round(coalesce(p_qty, 1) * v_price, 2);

  insert into hotel.folio_lines (folio_id, department, description, qty, unit_price, amount, posted_by, request_id)
  values (p_folio_id, p_department, p_description, coalesce(p_qty, 1), v_price, v_amount, auth.uid(), p_request_id)
  returning * into v_line;

  return v_line;
end $$;

-- ---------------------------------------------------------- create a booking
create or replace function hotel.create_booking(
  p_property_id uuid,
  p_guest jsonb,
  p_room_ids uuid[],
  p_arrival date,
  p_departure date,
  p_rate numeric,
  p_source text default 'walk-in',
  p_request_id uuid default null,
  p_adults int default 1,
  p_children int default 0,
  p_deposit numeric default 0
) returns hotel.bookings
language plpgsql security definer set search_path = hotel, auth, pg_temp as $$
declare
  v_booking hotel.bookings;
  v_guest_id uuid;
  v_folio_id uuid;
  v_room uuid;
  v_nights int;
  v_ref text;
begin
  if auth.uid() is not null and not hotel.can('bookings','insert') then
    raise exception 'You are not allowed to take bookings' using errcode = '42501';
  end if;

  if p_request_id is not null then
    select * into v_booking from hotel.bookings where request_id = p_request_id;
    if found then return v_booking; end if;
  end if;

  if p_departure <= p_arrival then
    raise exception 'Departure must be after arrival' using errcode = '22023';
  end if;
  if p_room_ids is null or array_length(p_room_ids, 1) is null then
    raise exception 'Choose at least one room' using errcode = '22023';
  end if;

  -- guest: an existing id, or a new profile from the supplied details
  if p_guest ? 'id' and nullif(p_guest ->> 'id', '') is not null then
    v_guest_id := (p_guest ->> 'id')::uuid;
  else
    insert into hotel.guests (property_id, full_name, phone, email, nationality, id_number)
    values (p_property_id,
            p_guest ->> 'full_name', p_guest ->> 'phone', p_guest ->> 'email',
            p_guest ->> 'nationality', p_guest ->> 'id_number')
    returning id into v_guest_id;
  end if;

  v_ref := hotel.next_ref('booking');
  v_nights := p_departure - p_arrival;

  insert into hotel.bookings (property_id, booking_ref, guest_id, room_id, arrival_date, departure_date,
                              status, rate, deposit, source, adults, children, request_id, created_by, notes)
  values (p_property_id, v_ref, v_guest_id, p_room_ids[1], p_arrival, p_departure,
          'Confirmed', coalesce(p_rate, 0), coalesce(p_deposit, 0), coalesce(p_source, 'walk-in'),
          coalesce(p_adults, 1), coalesce(p_children, 0), p_request_id, auth.uid(), p_guest ->> 'notes')
  returning * into v_booking;

  foreach v_room in array p_room_ids loop
    begin
      insert into hotel.booking_rooms (booking_id, room_id, rate, stay)
      values (v_booking.id, v_room, coalesce(p_rate, 0), daterange(p_arrival, p_departure, '[)'));
    exception when exclusion_violation then
      raise exception 'That room is already booked for % to %', p_arrival, p_departure
        using errcode = '23P01';
    end;
  end loop;

  insert into hotel.folios (property_id, booking_id, guest_id)
  values (p_property_id, v_booking.id, v_guest_id)
  returning id into v_folio_id;

  -- room charge posted once, at booking, from the rate the desk agreed
  insert into hotel.folio_lines (folio_id, department, description, qty, unit_price, amount, posted_by)
  values (v_folio_id, 'Rooms',
          v_nights || ' night' || case when v_nights = 1 then '' else 's' end || ' accommodation',
          array_length(p_room_ids, 1) * v_nights, coalesce(p_rate, 0),
          round(array_length(p_room_ids, 1) * v_nights * coalesce(p_rate, 0), 2), auth.uid());

  if coalesce(p_deposit, 0) > 0 then
    perform hotel.record_payment(v_folio_id, p_deposit, 'Deposit', null, 'Deposit');
  end if;

  return v_booking;
end $$;

-- -------------------------------------------------------------- take money
create or replace function hotel.record_payment(
  p_folio_id uuid,
  p_amount numeric,
  p_method text,
  p_request_id uuid default null,
  p_kind text default 'Payment'
) returns hotel.payments
language plpgsql security definer set search_path = hotel, auth, pg_temp as $$
declare v_pay hotel.payments; v_balance numeric; v_ref text; v_try int := 0; v_folio hotel.folios;
begin
  if auth.uid() is not null and not hotel.can('payments','insert') then
    raise exception 'You are not allowed to take payments' using errcode = '42501';
  end if;

  if p_request_id is not null then
    select * into v_pay from hotel.payments where request_id = p_request_id;
    if found then return v_pay; end if;
  end if;

  select * into v_folio from hotel.folios where id = p_folio_id;
  if not found or v_folio.status <> 'open' then
    raise exception 'That folio is not open' using errcode = '22023';
  end if;
  if coalesce(p_amount, 0) <= 0 then
    raise exception 'A payment must be more than zero' using errcode = '22023';
  end if;

  v_balance := hotel.folio_balance(p_folio_id);
  if p_kind <> 'Deposit' and p_amount > v_balance + 0.005 then
    raise exception 'That is more than the folio balance. Balance is %', v_balance
      using errcode = '22023';
  end if;

  loop
    v_try := v_try + 1;
    v_ref := hotel.next_ref('receipt');
    begin
      insert into hotel.payments (property_id, receipt_number, folio_id, booking_id, guest_id,
                                  amount, method, kind, status, processed_by, request_id)
      values (v_folio.property_id, v_ref, p_folio_id, v_folio.booking_id, v_folio.guest_id,
              p_amount, p_method, coalesce(p_kind, 'Payment'), 'Completed', auth.uid(), p_request_id)
      returning * into v_pay;
      return v_pay;
    exception when unique_violation then
      if v_try >= 25 then raise; end if;
    end;
  end loop;
end $$;

-- ------------------------------------------------------- void a payment
create or replace function hotel.void_payment(p_payment_id uuid, p_reason text, p_request_id uuid default null)
returns hotel.payments
language plpgsql security definer set search_path = hotel, auth, pg_temp as $$
declare v_orig hotel.payments; v_rev hotel.payments; v_role text;
begin
  v_role := hotel.current_staff_role();
  if v_role not in ('manager','ceo') then
    raise exception 'Only a manager or the CEO can void a payment' using errcode = '42501';
  end if;
  if coalesce(btrim(p_reason), '') = '' then
    raise exception 'A void needs a reason' using errcode = '22023';
  end if;

  if p_request_id is not null then
    select * into v_rev from hotel.payments where request_id = p_request_id;
    if found then return v_rev; end if;
  end if;

  select * into v_orig from hotel.payments where id = p_payment_id;
  if not found then raise exception 'No such payment' using errcode = '22023'; end if;
  if v_orig.reverses_payment_id is not null then
    raise exception 'That row is already a reversal' using errcode = '22023';
  end if;
  if exists (select 1 from hotel.payments p where p.reverses_payment_id = p_payment_id) then
    raise exception 'That payment is already voided' using errcode = '22023';
  end if;

  insert into hotel.payments (property_id, receipt_number, folio_id, booking_id, guest_id, amount, method,
                              kind, status, processed_by, request_id, reverses_payment_id, void_reason, approved_by)
  values (v_orig.property_id, hotel.next_ref('receipt'), v_orig.folio_id, v_orig.booking_id, v_orig.guest_id,
          -v_orig.amount, v_orig.method, 'Reversal', 'Completed', auth.uid(), p_request_id,
          v_orig.id, p_reason, auth.uid())
  returning * into v_rev;

  update hotel.payments set voided_at = now(), void_reason = p_reason, approved_by = auth.uid()
  where id = p_payment_id;

  insert into hotel.approvals (kind, subject_table, subject_id, amount, reason, requested_by, status, decided_by, decided_at)
  values ('void', 'payments', p_payment_id, v_orig.amount, p_reason, auth.uid(), 'approved', auth.uid(), now());

  return v_rev;
end $$;

-- ------------------------------------------------------------- refund
create or replace function hotel.request_refund(
  p_payment_id uuid, p_amount numeric, p_reason text, p_request_id uuid default null
) returns hotel.refunds
language plpgsql security definer set search_path = hotel, auth, pg_temp as $$
declare v_pay hotel.payments; v_refund hotel.refunds; v_appr uuid;
begin
  if auth.uid() is not null and not hotel.can('refunds','insert') then
    raise exception 'You are not allowed to refund' using errcode = '42501';
  end if;

  if p_request_id is not null then
    select * into v_refund from hotel.refunds where request_id = p_request_id;
    if found then return v_refund; end if;
  end if;

  select * into v_pay from hotel.payments where id = p_payment_id;
  if not found then raise exception 'No such payment' using errcode = '22023'; end if;
  if v_pay.amount <= 0 then raise exception 'A reversal cannot be refunded' using errcode = '22023'; end if;
  if coalesce(p_amount, 0) <= 0 or p_amount > v_pay.amount then
    raise exception 'A refund must be between zero and the payment amount' using errcode = '22023';
  end if;
  if coalesce(btrim(p_reason), '') = '' then
    raise exception 'A refund needs a reason' using errcode = '22023';
  end if;

  -- A manager or the CEO refunds on their own device; anyone else needs an approval.
  insert into hotel.approvals (kind, subject_table, subject_id, amount, reason, requested_by, status, decided_by, decided_at)
  values ('refund', 'payments', p_payment_id, p_amount, p_reason, auth.uid(),
          case when hotel.current_staff_role() in ('manager','ceo') then 'approved' else 'pending' end,
          case when hotel.current_staff_role() in ('manager','ceo') then auth.uid() end,
          case when hotel.current_staff_role() in ('manager','ceo') then now() end)
  returning id into v_appr;

  insert into hotel.refunds (property_id, payment_id, amount, method, reason, approval_id,
                             approved_by, created_by, request_id)
  values (v_pay.property_id, p_payment_id, p_amount, v_pay.method, p_reason, v_appr,
          case when hotel.current_staff_role() in ('manager','ceo') then auth.uid() end,
          auth.uid(), p_request_id)
  returning * into v_refund;

  return v_refund;
end $$;

create or replace function hotel.decide_approval(p_approval_id uuid, p_approve boolean, p_note text default null)
returns hotel.approvals
language plpgsql security definer set search_path = hotel, auth, pg_temp as $$
declare v hotel.approvals; v_refund hotel.refunds;
begin
  if hotel.current_staff_role() not in ('manager','ceo') then
    raise exception 'Only a manager or the CEO can approve' using errcode = '42501';
  end if;

  select * into v from hotel.approvals where id = p_approval_id for update;
  if not found then raise exception 'No such approval' using errcode = '22023'; end if;
  if v.status <> 'pending' then raise exception 'That approval is already decided' using errcode = '22023'; end if;

  update hotel.approvals
     set status = case when p_approve then 'approved' else 'rejected' end,
         decided_by = auth.uid(), decided_at = now(),
         reason = coalesce(reason, '') || coalesce(' · ' || nullif(p_note, ''), '')
   where id = p_approval_id
  returning * into v;

  if v.kind = 'refund' then
    update hotel.refunds set approved_by = case when p_approve then auth.uid() end
    where approval_id = p_approval_id;
  end if;

  return v;
end $$;

-- --------------------------------------------------------- check in and out
create or replace function hotel.check_in(p_booking_id uuid) returns hotel.bookings
language plpgsql security definer set search_path = hotel, auth, pg_temp as $$
declare v hotel.bookings;
begin
  if auth.uid() is not null and not hotel.can('bookings','update') then
    raise exception 'You are not allowed to check guests in' using errcode = '42501';
  end if;
  select * into v from hotel.bookings where id = p_booking_id for update;
  if not found then raise exception 'No such booking' using errcode = '22023'; end if;
  if v.status <> 'Confirmed' then
    raise exception 'Only a confirmed booking can be checked in (this one is %)', v.status using errcode = '22023';
  end if;

  update hotel.bookings set status = 'Checked In', checked_in_at = now() where id = p_booking_id
  returning * into v;

  update hotel.rooms set status = 'Occupied', cleaning_status = 'Occupied'
  where id in (select room_id from hotel.booking_rooms where booking_id = p_booking_id);

  return v;
end $$;

create or replace function hotel.check_out(p_booking_id uuid) returns hotel.bookings
language plpgsql security definer set search_path = hotel, auth, pg_temp as $$
declare v hotel.bookings; v_folio uuid; v_balance numeric; v_room uuid;
begin
  if auth.uid() is not null and not hotel.can('bookings','update') then
    raise exception 'You are not allowed to check guests out' using errcode = '42501';
  end if;
  select * into v from hotel.bookings where id = p_booking_id for update;
  if not found then raise exception 'No such booking' using errcode = '22023'; end if;
  if v.status <> 'Checked In' then
    raise exception 'Only a guest in house can check out' using errcode = '22023';
  end if;

  select id into v_folio from hotel.folios where booking_id = p_booking_id and status = 'open' limit 1;
  if v_folio is not null then
    v_balance := hotel.folio_balance(v_folio);
    if v_balance > 0.005 then
      raise exception 'The folio still owes %', v_balance using errcode = '22023';
    end if;
    update hotel.folios set status = 'closed', closed_at = now(), closed_by = auth.uid() where id = v_folio;
  end if;

  update hotel.bookings set status = 'Checked Out', checked_out_at = now() where id = p_booking_id
  returning * into v;

  for v_room in select room_id from hotel.booking_rooms where booking_id = p_booking_id loop
    update hotel.rooms set status = 'Available', cleaning_status = 'Dirty' where id = v_room;
    insert into hotel.housekeeping_tasks (property_id, room_id, kind, status)
    values (v.property_id, v_room, 'departure', 'todo');
  end loop;

  return v;
end $$;

create or replace function hotel.cancel_booking(p_booking_id uuid, p_reason text)
returns hotel.bookings
language plpgsql security definer set search_path = hotel, auth, pg_temp as $$
declare v hotel.bookings;
begin
  if auth.uid() is not null and not hotel.can('bookings','update') then
    raise exception 'You are not allowed to cancel a booking' using errcode = '42501';
  end if;
  if coalesce(btrim(p_reason), '') = '' then
    raise exception 'A cancellation needs a reason' using errcode = '22023';
  end if;

  select * into v from hotel.bookings where id = p_booking_id for update;
  if not found then raise exception 'No such booking' using errcode = '22023'; end if;
  if v.status in ('Checked Out','Cancelled') then
    raise exception 'That booking is already %', v.status using errcode = '22023';
  end if;

  delete from hotel.booking_rooms where booking_id = p_booking_id;
  update hotel.bookings
     set status = 'Cancelled', cancelled_at = now(), cancel_reason = p_reason
   where id = p_booking_id
  returning * into v;

  return v;
end $$;

-- Extend a stay or move a room; the exclusion constraint protects both.
create or replace function hotel.extend_stay(p_booking_id uuid, p_new_departure date)
returns hotel.bookings
language plpgsql security definer set search_path = hotel, auth, pg_temp as $$
declare v hotel.bookings;
begin
  if auth.uid() is not null and not hotel.can('bookings','update') then
    raise exception 'You are not allowed to change a stay' using errcode = '42501';
  end if;
  select * into v from hotel.bookings where id = p_booking_id for update;
  if not found then raise exception 'No such booking' using errcode = '22023'; end if;
  if p_new_departure <= v.arrival_date then
    raise exception 'The new departure must be after arrival' using errcode = '22023';
  end if;

  begin
    update hotel.booking_rooms
       set stay = daterange(lower(stay), p_new_departure, '[)')
     where booking_id = p_booking_id;
  exception when exclusion_violation then
    raise exception 'The room is taken for part of that extension' using errcode = '23P01';
  end;

  update hotel.bookings set departure_date = p_new_departure where id = p_booking_id returning * into v;
  return v;
end $$;

create or replace function hotel.move_room(p_booking_id uuid, p_new_room uuid)
returns hotel.bookings
language plpgsql security definer set search_path = hotel, auth, pg_temp as $$
declare v hotel.bookings;
begin
  if auth.uid() is not null and not hotel.can('bookings','update') then
    raise exception 'You are not allowed to move a guest' using errcode = '42501';
  end if;
  select * into v from hotel.bookings where id = p_booking_id for update;
  if not found then raise exception 'No such booking' using errcode = '22023'; end if;

  begin
    update hotel.booking_rooms set room_id = p_new_room where booking_id = p_booking_id;
  exception when exclusion_violation then
    raise exception 'That room is taken for those dates' using errcode = '23P01';
  end;

  update hotel.bookings set room_id = p_new_room where id = p_booking_id returning * into v;
  return v;
end $$;

-- --------------------------------------------------------- merge guests
create or replace function hotel.merge_guests(p_from uuid, p_into uuid)
returns hotel.guests
language plpgsql security definer set search_path = hotel, auth, pg_temp as $$
declare v hotel.guests;
begin
  if hotel.current_staff_role() not in ('receptionist','manager','ceo') then
    raise exception 'You are not allowed to merge guest records' using errcode = '42501';
  end if;
  if p_from = p_into then raise exception 'Pick two different guests' using errcode = '22023'; end if;

  update hotel.bookings set guest_id = p_into where guest_id = p_from;
  update hotel.payments set guest_id = p_into where guest_id = p_from;
  update hotel.folios set guest_id = p_into where guest_id = p_from;
  update hotel.guests set merged_into = p_into, phone = null where id = p_from;

  select * into v from hotel.guests where id = p_into;
  return v;
end $$;

commit;


-- ===== 040_rls.sql =====
-- Derycode Hotel POS v3 · 040 row level security
-- Every table asks hotel.can(resource, action). The matrix in
-- hotel.permissions is the only place a permission is written down.
begin;

-- Remove the v2 policy set first: those policies allowed any staff member to
-- write any table, which is exactly what v3 closes.
drop policy if exists room_types_staff_read on hotel.room_types;
drop policy if exists room_types_staff_write on hotel.room_types;
drop policy if exists rooms_staff_read on hotel.rooms;
drop policy if exists rooms_staff_write on hotel.rooms;
drop policy if exists guests_staff_read on hotel.guests;
drop policy if exists guests_staff_write on hotel.guests;
drop policy if exists bookings_staff_read on hotel.bookings;
drop policy if exists bookings_staff_write on hotel.bookings;
drop policy if exists payments_staff_read on hotel.payments;
drop policy if exists payments_staff_write on hotel.payments;
drop policy if exists staff_staff_read on hotel.staff;
drop policy if exists staff_staff_write on hotel.staff;
drop policy if exists settings_staff_read on hotel.settings;
drop policy if exists settings_staff_write on hotel.settings;
drop policy if exists settings_admin on hotel.settings;

do $$
declare
  m record;
begin
  for m in select * from (values
      ('room_types','room_types'),
      ('rooms','rooms'),
      ('rate_plans','rate_plans'),
      ('rate_rules','rate_plans'),
      ('guests','guests'),
      ('bookings','bookings'),
      ('booking_rooms','bookings'),
      ('folios','folios'),
      ('folio_lines','folio_lines'),
      ('payments','payments'),
      ('refunds','refunds'),
      ('housekeeping_tasks','housekeeping'),
      ('maintenance_tickets','maintenance'),
      ('staff','staff'),
      ('staff_roles','staff'),
      ('settings','settings'),
      ('properties','properties'),
      ('approvals','approvals'),
      ('permissions','permissions')
  ) as t(tbl, resource)
  loop
    execute format('alter table hotel.%I enable row level security', m.tbl);
    execute format('drop policy if exists %I on hotel.%I', m.tbl || '_select', m.tbl);
    execute format('drop policy if exists %I on hotel.%I', m.tbl || '_insert', m.tbl);
    execute format('drop policy if exists %I on hotel.%I', m.tbl || '_update', m.tbl);
    execute format('drop policy if exists %I on hotel.%I', m.tbl || '_delete', m.tbl);
    execute format('create policy %I on hotel.%I for select to authenticated using (hotel.can(%L, %L))',
                   m.tbl || '_select', m.tbl, m.resource, 'select');
    execute format('create policy %I on hotel.%I for insert to authenticated with check (hotel.can(%L, %L))',
                   m.tbl || '_insert', m.tbl, m.resource, 'insert');
    execute format('create policy %I on hotel.%I for update to authenticated using (hotel.can(%L, %L)) with check (hotel.can(%L, %L))',
                   m.tbl || '_update', m.tbl, m.resource, 'update', m.resource, 'update');
    execute format('create policy %I on hotel.%I for delete to authenticated using (hotel.can(%L, %L))',
                   m.tbl || '_delete', m.tbl, m.resource, 'delete');
  end loop;
end $$;

-- The v2 hole: any signed-in staff member could delete a staff row.
-- Writing staff now needs the CEO, on both the row and the new row.
drop policy if exists staff_admin on hotel.staff;
drop policy if exists staff_write on hotel.staff;
create policy staff_write on hotel.staff for all to authenticated
  using (hotel.current_staff_role() = 'ceo')
  with check (hotel.current_staff_role() = 'ceo');

-- Audit history: readable by the people who are trusted with it, writable by
-- nobody. There is no insert, update or delete grant, so only the trigger writes.
alter table hotel.audit_log enable row level security;
drop policy if exists audit_log_select on hotel.audit_log;
create policy audit_log_select on hotel.audit_log for select to authenticated
  using (hotel.current_staff_role() in ('manager','ceo','accountant'));

-- Grants decide what is possible at all; policies decide who. Money tables keep
-- their insert grant until the v3 screens call the functions (see 060_lockdown).
grant usage on schema hotel to authenticated;
grant select, insert, update, delete on all tables in schema hotel to authenticated;
grant usage, select on all sequences in schema hotel to authenticated;
grant select on hotel.audit_log to authenticated;
revoke insert, update, delete on hotel.audit_log from authenticated;
revoke insert, update, delete on hotel.approvals from authenticated;
grant insert on hotel.approvals to authenticated;

commit;


-- ===== 050_permissions.sql =====
-- Derycode Hotel POS v3 · 050 the permission matrix
-- r = read, c = create, u = update, d = delete.
-- Money tables are append-only for every role: no u, no d, ever. A mistake is
-- corrected with a reversing row so the books still add up.
begin;

delete from hotel.permissions;

insert into hotel.permissions (role, resource, can_select, can_insert, can_update, can_delete)
select role, resource,
       position('r' in rights) > 0,
       position('c' in rights) > 0,
       position('u' in rights) > 0,
       position('d' in rights) > 0
from (values
  -- receptionist: takes bookings, checks guests in and out, takes room money
  ('receptionist','properties','r'),
  ('receptionist','rooms','rcu'),
  ('receptionist','room_types','r'),
  ('receptionist','rate_plans','r'),
  ('receptionist','guests','rcu'),
  ('receptionist','bookings','rcu'),
  ('receptionist','folios','rc'),
  ('receptionist','folio_lines','rc'),
  ('receptionist','payments','rc'),
  ('receptionist','refunds','r'),
  ('receptionist','housekeeping','rcu'),
  ('receptionist','maintenance','rc'),
  ('receptionist','staff','r'),
  ('receptionist','settings','r'),
  ('receptionist','approvals','rc'),
  ('receptionist','permissions','r'),

  -- housekeeping: rooms only, no money
  ('housekeeping','properties','r'),
  ('housekeeping','rooms','rcu'),
  ('housekeeping','room_types','r'),
  ('housekeeping','housekeeping','rcud'),
  ('housekeeping','maintenance','rc'),
  ('housekeeping','bookings','r'),
  ('housekeeping','staff','r'),
  ('housekeeping','settings','r'),
  ('housekeeping','permissions','r'),

  -- waiter: tables and bills, no price changes
  ('waiter','properties','r'),
  ('waiter','rooms','r'),
  ('waiter','guests','r'),
  ('waiter','bookings','r'),
  ('waiter','folios','rc'),
  ('waiter','folio_lines','rc'),
  ('waiter','payments','rc'),
  ('waiter','staff','r'),
  ('waiter','settings','r'),
  ('waiter','permissions','r'),

  -- bartender: the same as a waiter, plus the bar stock count in a later phase
  ('bartender','properties','r'),
  ('bartender','rooms','r'),
  ('bartender','guests','r'),
  ('bartender','bookings','r'),
  ('bartender','folios','rc'),
  ('bartender','folio_lines','rc'),
  ('bartender','payments','rc'),
  ('bartender','staff','r'),
  ('bartender','settings','r'),
  ('bartender','permissions','r'),

  -- kitchen: sees orders and bumps them, never a price or a payment
  ('kitchen','properties','r'),
  ('kitchen','rooms','r'),
  ('kitchen','staff','r'),
  ('kitchen','settings','r'),
  ('kitchen','permissions','r'),

  -- storekeeper: stock only, no room revenue
  ('storekeeper','properties','r'),
  ('storekeeper','rooms','r'),
  ('storekeeper','staff','r'),
  ('storekeeper','settings','r'),
  ('storekeeper','permissions','r'),

  -- accountant: reads every money table, cannot take a payment or edit a booking
  ('accountant','properties','r'),
  ('accountant','rooms','r'),
  ('accountant','room_types','r'),
  ('accountant','rate_plans','r'),
  ('accountant','guests','r'),
  ('accountant','bookings','r'),
  ('accountant','folios','r'),
  ('accountant','folio_lines','r'),
  ('accountant','payments','r'),
  ('accountant','refunds','r'),
  ('accountant','housekeeping','r'),
  ('accountant','maintenance','r'),
  ('accountant','staff','r'),
  ('accountant','settings','r'),
  ('accountant','approvals','r'),
  ('accountant','permissions','r'),

  -- manager: approves voids, refunds and discounts, sets rates and rotas,
  -- cannot change a role or touch the audit history
  ('manager','properties','r'),
  ('manager','rooms','rcud'),
  ('manager','room_types','rc'),
  ('manager','rate_plans','rcud'),
  ('manager','guests','rcu'),
  ('manager','bookings','rcud'),
  ('manager','folios','rc'),
  ('manager','folio_lines','rc'),
  ('manager','payments','rc'),
  ('manager','refunds','rc'),
  ('manager','housekeeping','rcud'),
  ('manager','maintenance','rcud'),
  ('manager','staff','r'),
  ('manager','settings','rcu'),
  ('manager','approvals','rcu'),
  ('manager','permissions','r'),

  -- CEO and directors: everything except deleting a guest record and any
  -- change to money rows or the audit log
  ('ceo','properties','rcud'),
  ('ceo','rooms','rcud'),
  ('ceo','room_types','rcud'),
  ('ceo','rate_plans','rcud'),
  ('ceo','guests','rcu'),
  ('ceo','bookings','rcud'),
  ('ceo','folios','rc'),
  ('ceo','folio_lines','rc'),
  ('ceo','payments','rc'),
  ('ceo','refunds','rc'),
  ('ceo','housekeeping','rcud'),
  ('ceo','maintenance','rcud'),
  ('ceo','staff','rcud'),
  ('ceo','settings','rcud'),
  ('ceo','approvals','rcu'),
  ('ceo','permissions','rcud')
) as v(role, resource, rights);

-- A guard so a later migration cannot quietly open a money table.
do $$
begin
  if exists (select 1 from hotel.permissions
             where resource in ('payments','folio_lines','refunds')
               and (can_update or can_delete)) then
    raise exception 'Money tables must stay append-only';
  end if;
  if exists (select 1 from hotel.permissions where role <> 'ceo' and resource = 'staff' and (can_insert or can_update or can_delete)) then
    raise exception 'Only the CEO may write staff rows';
  end if;
end $$;

commit;


-- ===== 060_audit.sql =====
-- Derycode Hotel POS v3 · 060 audit triggers
-- Every create, edit and delete on these tables is written to hotel.audit_log
-- with who, when, what changed and from which device.
begin;

do $$
declare t text;
begin
  foreach t in array array[
    'properties','staff','staff_roles','permissions','room_types','rooms',
    'rate_plans','rate_rules','guests','bookings','booking_rooms','folios',
    'folio_lines','payments','refunds','housekeeping_tasks','maintenance_tickets',
    'settings','approvals'
  ] loop
    execute format('drop trigger if exists audit_%1$s on hotel.%1$I', t);
    execute format('create trigger audit_%1$s after insert or update or delete on hotel.%1$I
                    for each row execute function hotel.audit_row()', t);
  end loop;
end $$;

commit;
