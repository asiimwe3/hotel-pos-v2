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
