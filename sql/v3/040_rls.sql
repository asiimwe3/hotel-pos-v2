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
