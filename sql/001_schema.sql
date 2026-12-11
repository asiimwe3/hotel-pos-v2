-- Derycode Hotel · base schema (documentation of the live `hotel` schema)
-- The production database already has these tables. This file makes the
-- structure reproducible on a fresh Supabase project.
begin;
create schema if not exists hotel;

create table if not exists hotel.room_types (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  base_rate numeric(14,2) not null default 0
);

create table if not exists hotel.rooms (
  id uuid primary key default gen_random_uuid(),
  room_number text not null unique,
  room_type_id uuid references hotel.room_types(id),
  status text not null default 'Available',
  cleaning_status text not null default 'Ready',
  notes text
);

create table if not exists hotel.guests (
  id uuid primary key default gen_random_uuid(),
  guest_ref text unique,
  full_name text not null,
  phone text, email text, nationality text, id_number text,
  created_at timestamptz not null default now()
);

create table if not exists hotel.bookings (
  id uuid primary key default gen_random_uuid(),
  booking_ref text not null unique,
  guest_id uuid references hotel.guests(id),
  room_id uuid references hotel.rooms(id),
  arrival_date date not null,
  departure_date date not null,
  status text not null default 'Confirmed',
  rate numeric(14,2) not null default 0,
  deposit numeric(14,2) not null default 0,
  created_at timestamptz not null default now()
);

create table if not exists hotel.payments (
  id uuid primary key default gen_random_uuid(),
  receipt_number text not null unique,
  booking_id uuid references hotel.bookings(id),
  guest_id uuid references hotel.guests(id),
  amount numeric(14,2) not null,
  method text not null,
  kind text not null default 'Payment',
  status text not null default 'Completed',
  processed_by text,
  created_at timestamptz not null default now()
);

create table if not exists hotel.staff (
  id uuid primary key default gen_random_uuid(),
  user_id uuid,
  email text not null,
  full_name text,
  role text not null default 'receptionist',
  active boolean not null default true,
  created_at timestamptz not null default now()
);

create table if not exists hotel.settings (
  key text primary key,
  value text
);
commit;
