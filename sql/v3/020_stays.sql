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
