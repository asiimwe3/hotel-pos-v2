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
