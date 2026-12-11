-- Roles for the three consoles, and the two settings the app needs.
-- Idempotent: safe to run repeatedly. Matches the existing Supabase Auth users
-- by email, so the accounts keep their passwords.
begin;

insert into hotel.staff (user_id, email, full_name, role, active)
select u.id, u.email, s.full_name, s.role, true
from (values
  ('desk@derycode.online',    'Reception desk',      'receptionist'),
  ('manager@derycode.online', 'Hotel manager',       'manager'),
  ('ceo@derycode.online',     'CEO and directors',   'ceo')
) as s(email, full_name, role)
join auth.users u on lower(u.email) = lower(s.email)
where not exists (select 1 from hotel.staff x where lower(x.email) = lower(s.email));

insert into hotel.settings (key, value)
select 'hotel_name', 'Derycode Hotel'
where not exists (select 1 from hotel.settings where key = 'hotel_name');

insert into hotel.settings (key, value)
select 'currency', 'UGX'
where not exists (select 1 from hotel.settings where key = 'currency');

commit;

-- With no data worth keeping, a full reset is also safe:
--   truncate hotel.payments, hotel.bookings, hotel.guests, hotel.rooms, hotel.room_types cascade;
-- Roles in hotel.staff and the auth users themselves are what make sign-in work.
