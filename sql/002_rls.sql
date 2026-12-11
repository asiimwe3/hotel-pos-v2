-- Row level security for the hotel schema.
-- The live database already carries its own policies; this file is the
-- reference set for a fresh install. Staff are matched on auth.uid().
begin;
create or replace function hotel.current_staff_role() returns text
language sql stable security definer set search_path = hotel, auth as $$
  select s.role from hotel.staff s
  where s.user_id = auth.uid() and coalesce(s.active, true) limit 1
$$;

do $$
declare t text;
begin
  foreach t in array array['room_types','rooms','guests','bookings','payments','staff','settings'] loop
    execute format('alter table hotel.%I enable row level security', t);
    execute format('drop policy if exists %I on hotel.%I', t || '_staff_read', t);
    execute format('create policy %I on hotel.%I for select to authenticated using (hotel.current_staff_role() is not null)', t || '_staff_read', t);
  end loop;
end $$;

-- Operations write; only the CEO may change staff.
do $$
declare t text;
begin
  foreach t in array array['room_types','rooms','guests','bookings','payments'] loop
    execute format('drop policy if exists %I on hotel.%I', t || '_staff_write', t);
    execute format('create policy %I on hotel.%I for all to authenticated using (hotel.current_staff_role() is not null) with check (hotel.current_staff_role() is not null)', t || '_staff_write', t);
  end loop;
end $$;

-- Writing staff rows needs the CEO on both sides. The earlier version allowed
-- any staff member to delete a staff row through the using clause.
drop policy if exists staff_admin on hotel.staff;
create policy staff_admin on hotel.staff for all to authenticated
  using (hotel.current_staff_role() = 'ceo')
  with check (hotel.current_staff_role() = 'ceo');

drop policy if exists settings_admin on hotel.settings;
create policy settings_admin on hotel.settings for all to authenticated
  using (hotel.current_staff_role() is not null)
  with check (hotel.current_staff_role() in ('manager','ceo'));

grant usage on schema hotel to authenticated;
grant select, insert, update, delete on all tables in schema hotel to authenticated;
commit;
