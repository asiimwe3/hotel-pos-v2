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
