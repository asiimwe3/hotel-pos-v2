-- Derycode Hotel POS v3 · database tests
-- Run after 00_stubs.sql and the migrations. Any failed expectation raises and
-- stops the run, so a green run means every rule below actually holds.
begin;

create table if not exists hotel._test_state (k text primary key, v text);
truncate hotel._test_state;
grant all on hotel._test_state to authenticated;

-- ---------------------------------------------------------------- seed data
do $$
declare v_prop uuid; v_rt uuid;
begin
  select id into v_prop from hotel.properties order by created_at limit 1;

  insert into hotel.room_types (property_id, name, base_rate, max_adults)
  select v_prop, 'Test Standard Double', 120000, 2
  where not exists (select 1 from hotel.room_types where name = 'Test Standard Double')
  returning id into v_rt;

  if v_rt is null then
    select id into v_rt from hotel.room_types where name = 'Test Standard Double';
  end if;

  insert into hotel.rooms (property_id, room_number, room_type_id, status, cleaning_status)
  values (v_prop, 'T101', v_rt, 'Available', 'Ready')
  on conflict (property_id, room_number) do nothing;
  insert into hotel.rooms (property_id, room_number, room_type_id, status, cleaning_status)
  values (v_prop, 'T102', v_rt, 'Available', 'Ready')
  on conflict (property_id, room_number) do nothing;

  insert into hotel.staff (user_id, property_id, email, full_name, role, active)
  values
    ('11111111-1111-1111-1111-111111111111', v_prop, 'desk.test@derycode.online', 'Test Reception', 'receptionist', true),
    ('22222222-2222-2222-2222-222222222222', v_prop, 'manager.test@derycode.online', 'Test Manager', 'manager', true),
    ('33333333-3333-3333-3333-333333333333', v_prop, 'ceo.test@derycode.online', 'Test CEO', 'ceo', true),
    ('44444444-4444-4444-4444-444444444444', v_prop, 'house.test@derycode.online', 'Test Housekeeping', 'housekeeping', true)
  on conflict do nothing;

  insert into hotel.staff_roles (staff_id, role)
  select s.id, s.role from hotel.staff s
  where s.email like '%.test@derycode.online'
  on conflict do nothing;
end $$;

-- ------------------------------------------------- 1. booking creates a stay
do $$
declare v_prop uuid; v_room uuid; v_b hotel.bookings; v_folio uuid; v_bal numeric;
begin
  select id into v_prop from hotel.properties order by created_at limit 1;
  select id into v_room from hotel.rooms where room_number = 'T101';

  perform set_config('role','authenticated',false);
  perform set_config('request.jwt.claim.sub','11111111-1111-1111-1111-111111111111',false);

  v_b := hotel.create_booking(
    v_prop,
    '{"full_name":"Test Guest One","phone":"+256700000001"}'::jsonb,
    array[v_room], date '2027-02-01', date '2027-02-03', 120000, 'walk-in', gen_random_uuid());

  if v_b.booking_ref not like 'BK-%' then
    raise exception 'FAIL: booking reference should come from the sequence, got %', v_b.booking_ref;
  end if;

  select id into v_folio from hotel.folios where booking_id = v_b.id and status = 'open';
  if v_folio is null then raise exception 'FAIL: no folio opened for the booking'; end if;

  v_bal := hotel.folio_balance(v_folio);
  if v_bal <> 240000 then
    raise exception 'FAIL: room charge should be 240000 for 2 nights, got %', v_bal;
  end if;

  if not exists (select 1 from hotel.booking_rooms where booking_id = v_b.id and room_id = v_room) then
    raise exception 'FAIL: booking_rooms row missing';
  end if;

  insert into hotel._test_state values ('booking', v_b.id::text), ('folio', v_folio::text)
  on conflict (k) do update set v = excluded.v;

  execute 'reset role';
  raise notice 'PASS 1 booking, folio and 240000 room charge';
end $$;

-- --------------------------------------------- 2. no double booking, ever
do $$
declare v_prop uuid; v_room uuid; v_state text;
begin
  select id into v_prop from hotel.properties order by created_at limit 1;
  select id into v_room from hotel.rooms where room_number = 'T101';
  select v into v_state from hotel._test_state where k = 'booking';

  perform set_config('role','authenticated',false);
  perform set_config('request.jwt.claim.sub','11111111-1111-1111-1111-111111111111',false);

  begin
    perform hotel.create_booking(
      v_prop,
      '{"full_name":"Test Guest Two","phone":"+256700000002"}'::jsonb,
      array[v_room], date '2027-02-02', date '2027-02-04', 120000, 'walk-in', gen_random_uuid());
    raise exception 'FAIL: a second booking on the same room and dates was allowed';
  exception when exclusion_violation then
    raise notice 'PASS 2 overlapping booking refused by the database';
  end;

  execute 'reset role';
end $$;

-- --------------------------------- 3. a payment cannot exceed the balance
do $$
declare v_folio uuid; v_pay hotel.payments; v_bal numeric;
begin
  select v::uuid into v_folio from hotel._test_state where k = 'folio';

  perform set_config('role','authenticated',false);
  perform set_config('request.jwt.claim.sub','11111111-1111-1111-1111-111111111111',false);

  begin
    perform hotel.record_payment(v_folio, 999999, 'Cash', gen_random_uuid());
    raise exception 'FAIL: an overpayment was accepted';
  exception when invalid_parameter_value then
    raise notice 'PASS 3a overpayment refused';
  end;

  v_pay := hotel.record_payment(v_folio, 100000, 'Cash', gen_random_uuid());
  if v_pay.receipt_number not like 'R%' then raise exception 'FAIL: receipt number %', v_pay.receipt_number; end if;

  v_bal := hotel.folio_balance(v_folio);
  if v_bal <> 140000 then raise exception 'FAIL: balance after 100000 should be 140000, got %', v_bal; end if;

  insert into hotel._test_state values ('payment', v_pay.id::text)
  on conflict (k) do update set v = excluded.v;

  execute 'reset role';
  raise notice 'PASS 3b payment taken, balance 140000';
end $$;

-- --------------------------------------- 4. an offline retry never doubles
do $$
declare v_folio uuid; v_a hotel.payments; v_b hotel.payments; v_n int; v_req uuid := gen_random_uuid();
begin
  select v::uuid into v_folio from hotel._test_state where k = 'folio';

  perform set_config('role','authenticated',false);
  perform set_config('request.jwt.claim.sub','11111111-1111-1111-1111-111111111111',false);

  v_a := hotel.record_payment(v_folio, 10000, 'MTN MoMo', v_req);
  v_b := hotel.record_payment(v_folio, 10000, 'MTN MoMo', v_req);

  if v_a.id <> v_b.id then raise exception 'FAIL: the same request_id created two payments'; end if;

  select count(*) into v_n from hotel.payments where request_id = v_req;
  if v_n <> 1 then raise exception 'FAIL: % rows for one request_id', v_n; end if;

  execute 'reset role';
  raise notice 'PASS 4 replayed request_id charged once';
end $$;

-- ------------------------- 5. a receptionist cannot void or refund money
do $$
declare v_pay uuid;
begin
  select v::uuid into v_pay from hotel._test_state where k = 'payment';

  perform set_config('role','authenticated',false);
  perform set_config('request.jwt.claim.sub','11111111-1111-1111-1111-111111111111',false);

  begin
    perform hotel.void_payment(v_pay, 'test void');
    raise exception 'FAIL: a receptionist voided a payment';
  exception when insufficient_privilege then
    raise notice 'PASS 5a receptionist cannot void';
  end;

  begin
    perform hotel.request_refund(v_pay, 1000, 'test refund');
    raise exception 'FAIL: a receptionist raised a refund';
  exception when insufficient_privilege then
    raise notice 'PASS 5b receptionist cannot refund';
  end;

  execute 'reset role';
end $$;

-- ------------------------ 6. a manager void adds a reversing row instead
do $$
declare v_pay uuid; v_orig hotel.payments; v_folio uuid; v_bal numeric; v_rev int;
begin
  select v::uuid into v_pay from hotel._test_state where k = 'payment';
  select v::uuid into v_folio from hotel._test_state where k = 'folio';

  perform set_config('role','authenticated',false);
  perform set_config('request.jwt.claim.sub','22222222-2222-2222-2222-222222222222',false);

  perform hotel.void_payment(v_pay, 'guest paid twice');

  select * into v_orig from hotel.payments where id = v_pay;
  if v_orig.voided_at is null then raise exception 'FAIL: the original row was not marked voided'; end if;

  select count(*) into v_rev from hotel.payments where reverses_payment_id = v_pay;
  if v_rev <> 1 then raise exception 'FAIL: expected one reversing row, got %', v_rev; end if;

  if not exists (select 1 from hotel.payments where reverses_payment_id = v_pay and amount = -100000) then
    raise exception 'FAIL: the reversing row should carry -100000';
  end if;

  v_bal := hotel.folio_balance(v_folio);
  if v_bal <> 230000 then raise exception 'FAIL: balance after void should be 230000, got %', v_bal; end if;

  if not exists (select 1 from hotel.approvals where subject_id = v_pay and kind = 'void' and status = 'approved') then
    raise exception 'FAIL: no approved void record';
  end if;

  execute 'reset role';
  raise notice 'PASS 6 void reverses the ledger and restores the balance';
end $$;

-- --------------------- 7. only the CEO may write a staff row
do $$
declare v_id uuid; v_n int; v_prop uuid;
begin
  select id into v_prop from hotel.properties order by created_at limit 1;
  insert into hotel.staff (property_id, email, full_name, role, active)
  values (v_prop, 'temp.staff@derycode.online', 'Temp', 'waiter', true)
  returning id into v_id;

  perform set_config('role','authenticated',false);
  perform set_config('request.jwt.claim.sub','11111111-1111-1111-1111-111111111111',false);
  delete from hotel.staff where id = v_id;
  get diagnostics v_n = row_count;
  if v_n <> 0 then raise exception 'FAIL: a receptionist deleted a staff row'; end if;

  perform set_config('request.jwt.claim.sub','33333333-3333-3333-3333-333333333333',false);
  delete from hotel.staff where id = v_id;
  get diagnostics v_n = row_count;
  if v_n <> 1 then raise exception 'FAIL: the CEO could not delete a staff row (%)', v_n; end if;

  execute 'reset role';
  raise notice 'PASS 7 staff writes are CEO-only';
end $$;

-- ---------------------------- 8. check in, then out only with a zero bill
do $$
declare v_b uuid; v_folio uuid; v_room uuid; v_bal numeric;
begin
  select v::uuid into v_b from hotel._test_state where k = 'booking';
  select v::uuid into v_folio from hotel._test_state where k = 'folio';
  select id into v_room from hotel.rooms where room_number = 'T101';

  perform set_config('role','authenticated',false);
  perform set_config('request.jwt.claim.sub','11111111-1111-1111-1111-111111111111',false);

  perform hotel.check_in(v_b);
  if (select status from hotel.bookings where id = v_b) <> 'Checked In' then
    raise exception 'FAIL: check in did not change the status';
  end if;
  if (select status from hotel.rooms where id = v_room) <> 'Occupied' then
    raise exception 'FAIL: room was not set to Occupied';
  end if;

  begin
    perform hotel.check_out(v_b);
    raise exception 'FAIL: checked out with an unpaid bill';
  exception when invalid_parameter_value then
    raise notice 'PASS 8a checkout refused while the bill is open';
  end;

  perform hotel.record_payment(v_folio, hotel.folio_balance(v_folio), 'Airtel Money', gen_random_uuid());
  perform hotel.check_out(v_b);

  if (select status from hotel.bookings where id = v_b) <> 'Checked Out' then
    raise exception 'FAIL: checkout did not change the status';
  end if;
  if (select cleaning_status from hotel.rooms where id = v_room) <> 'Dirty' then
    raise exception 'FAIL: room should be Dirty after checkout';
  end if;
  if not exists (select 1 from hotel.housekeeping_tasks where room_id = v_room and kind = 'departure') then
    raise exception 'FAIL: no housekeeping task created at checkout';
  end if;

  execute 'reset role';
  raise notice 'PASS 8b checkout closes the folio and queues housekeeping';
end $$;

-- ------------------------------------ 9. money rows cannot be edited
do $$
declare v_pay uuid; v_n int;
begin
  select v::uuid into v_pay from hotel._test_state where k = 'payment';

  perform set_config('role','authenticated',false);
  perform set_config('request.jwt.claim.sub','33333333-3333-3333-3333-333333333333',false);

  update hotel.payments set amount = 1 where id = v_pay;
  get diagnostics v_n = row_count;
  if v_n <> 0 then raise exception 'FAIL: the CEO edited a payment row'; end if;

  delete from hotel.payments where id = v_pay;
  get diagnostics v_n = row_count;
  if v_n <> 0 then raise exception 'FAIL: the CEO deleted a payment row'; end if;

  execute 'reset role';
  raise notice 'PASS 9 money rows are append-only for every role';
end $$;

-- -------------------------------------- 10. roles see only their own work
do $$
declare v_n int;
begin
  perform set_config('role','authenticated',false);

  perform set_config('request.jwt.claim.sub','44444444-4444-4444-4444-444444444444',false);
  select count(*) into v_n from hotel.payments;
  if v_n <> 0 then raise exception 'FAIL: housekeeping can see % payments', v_n; end if;

  select count(*) into v_n from hotel.rooms;
  if v_n = 0 then raise exception 'FAIL: housekeeping cannot see the room board'; end if;

  perform set_config('request.jwt.claim.sub','33333333-3333-3333-3333-333333333333',false);
  select count(*) into v_n from hotel.payments;
  if v_n = 0 then raise exception 'FAIL: the CEO cannot see payments'; end if;

  select count(*) into v_n from hotel.audit_log;
  if v_n = 0 then raise exception 'FAIL: the audit log is empty'; end if;

  perform set_config('request.jwt.claim.sub','11111111-1111-1111-1111-111111111111',false);
  select count(*) into v_n from hotel.audit_log;
  if v_n <> 0 then raise exception 'FAIL: a receptionist can read the audit log'; end if;

  execute 'reset role';
  raise notice 'PASS 10 role separation holds at the database';
end $$;

-- ----------------------------------------- 11. references never collide
do $$
declare v_prop uuid; v_room uuid; a hotel.bookings; b hotel.bookings;
begin
  select id into v_prop from hotel.properties order by created_at limit 1;
  select id into v_room from hotel.rooms where room_number = 'T102';

  perform set_config('role','authenticated',false);
  perform set_config('request.jwt.claim.sub','11111111-1111-1111-1111-111111111111',false);

  a := hotel.create_booking(v_prop, '{"full_name":"Ref A","phone":"+256700000011"}'::jsonb,
        array[v_room], date '2027-03-01', date '2027-03-02', 120000, 'walk-in', gen_random_uuid());
  b := hotel.create_booking(v_prop, '{"full_name":"Ref B","phone":"+256700000012"}'::jsonb,
        array[v_room], date '2027-03-05', date '2027-03-06', 120000, 'walk-in', gen_random_uuid());

  if a.booking_ref = b.booking_ref then raise exception 'FAIL: two bookings share a reference'; end if;

  execute 'reset role';
  raise notice 'PASS 11 booking references come from a sequence';
end $$;

rollback;
