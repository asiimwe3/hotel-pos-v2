# Where v3 stands

The plan: `Derycode Hotel POS v3 plan` (11 Dec 2026). This page records what is
built, what is proven, and what is waiting on a decision or an account.

## The base repo is this one

`asiimwe3/hotel-pos-v2` is the base for v3. It is the repo the plan describes:
a static front end on GitHub Pages, Supabase as the only server, the `hotel`
schema, the three consoles, and the exact faults the plan lists.

`derycode50/hotel-pos` is a different product: a Windows desktop app in Python
with its own Firestore and its own `management/` console. That console points at
the same Supabase project (`hejyndudxtinigbvzolj`), which is the "both repos
write to one live database" risk in the plan. Until v3 takes over, that console
should be pointed at a staging project, not the live one.

## Phase 0, done in this commit

| Plan item | State |
|---|---|
| Choose the base repo and freeze the other | Base chosen and recorded above. Freezing the other repo is a decision only the owner can make. |
| Fix the `staff_admin` policy | Fixed in `sql/002_rls.sql` and replaced outright in `sql/v3/040_rls.sql`. Writing a staff row now needs the CEO on both `using` and `with check`. |
| Fix the `order=id.desc` queries | `assets/js/core.js` now pages by `created_at` with a cursor and no 500 row ceiling. |
| Permission matrix for the ten roles | `sql/v3/050_permissions.sql`, rendered in `docs/permissions.md`. One table, read by every policy. |
| Human references from sequences | `hotel.next_ref()`, three sequences, one per type. |
| Audit log | `hotel.audit_log`, written by a trigger on 19 tables, no write grant for any role. |
| Staging project with a copy of the live data | Blocked: the Supabase access token in this workspace is expired. Needs a fresh token from supabase.com/dashboard/account/tokens. |
| Mobile money, SMS and WhatsApp accounts | Blocked on the owner: these need the hotel's legal details and a provider choice. |

## Proven on a clean Postgres, 12 Dec 2026

`sql/v3/apply_on_live.sql` is the six migration files in one paste for the
Supabase SQL editor (070 lockdown deliberately left out). On Postgres 17 with
`btree_gist`:

1. `001`, `002`, `003`, then the bundle apply cleanly and build 25 tables in `hotel`.
2. Running the bundle a second time changes nothing and raises no error.
3. `sql/v3/tests/10_tests.sql` passes after both the first and the second pass.

The live project still has none of those tables (only a stray `hotel.audit_log`
from an earlier partial attempt), so v3 has not been applied there yet. Creating
the staging project and copying the live data still needs a fresh Supabase access
token.

## What the migration adds

```
sql/v3/010_foundation.sql   properties, staff_roles, permissions, can(), sequences, audit_log, approvals
sql/v3/020_stays.sql        rooms and rates, guests, bookings, booking_rooms with a no-overlap constraint,
                            folios, folio_lines, payments, refunds, housekeeping, maintenance
sql/v3/030_functions.sql    create_booking, record_payment, void_payment, request_refund, decide_approval,
                            check_in, check_out, cancel_booking, extend_stay, move_room, merge_guests
sql/v3/040_rls.sql          one policy per table per action, all asking hotel.can()
sql/v3/050_permissions.sql  the matrix, plus guards that stop a money table being opened
sql/v3/060_audit.sql        audit triggers
sql/v3/070_lockdown.sql     run on cutover day only: removes direct writes on money tables
```

Run 001, 002, 003, then v3/010 to v3/060, in that order. `070_lockdown.sql` is
deliberately separate: the v2 console still writes payments itself, so running it
early would stop the desk taking money.

## What is proven

`sql/v3/tests/10_tests.sql` runs against a real Postgres and stops at the first
failed rule. Every assertion passed on 11 Dec 2026:

1. A booking opens a folio and posts the room charge (2 nights at 120,000 = 240,000).
2. A second booking on the same room and dates is refused by the database, not by the page.
3. An overpayment is refused; a real payment leaves the right balance.
4. The same `request_id` replayed charges once, so an offline retry cannot double-charge.
5. A receptionist cannot void or refund.
6. A manager void writes a reversing row and restores the balance, with an approved record.
7. Only the CEO can write a staff row.
8. Checkout is refused while the bill is open; a paid checkout closes the folio, marks the room dirty and queues housekeeping.
9. A payment row cannot be edited or deleted by anyone, including the CEO.
10. Housekeeping sees the room board and no payments; the CEO sees payments and the audit log; a receptionist cannot read the audit log.
11. Two bookings never share a reference.
12. With `070_lockdown.sql` applied, a direct insert into `payments` or `folio_lines` is refused while the functions still work.

To run them locally:

```
createdb v3
psql -d v3 -f sql/v3/tests/00_stubs.sql      # local-only Supabase Auth stub
psql -d v3 -f sql/001_schema.sql
psql -d v3 -f sql/002_rls.sql
psql -d v3 -f sql/003_pos.sql
for f in sql/v3/010_foundation.sql sql/v3/020_stays.sql sql/v3/030_functions.sql \
         sql/v3/040_rls.sql sql/v3/050_permissions.sql sql/v3/060_audit.sql; do psql -d v3 -f $f; done
psql -d v3 -f sql/v3/tests/10_tests.sql
```

## Next phase

Phase 1 replaces the front desk: a calendar grid by room, availability search,
walk-ins and groups, cancellation with a policy, check-in with ID capture, room
moves, extend stay, express checkout, and the folio screen that takes split
payments and prints receipts. The functions behind all of that already exist and
are tested, so phase 1 is screens, not new database rules.

## Still open for the owner

1. A fresh Supabase access token, so the migrations can run on staging and then on the live project.
2. Mobile money, SMS and WhatsApp provider accounts (start now, approval takes weeks).
3. Which printers and devices are at the desk, kitchen and bar.
4. Whether the hotel needs URA EFRIS receipts and card payments.
5. Who approves voids and refunds when the manager is off shift.
6. A monthly budget for Supabase, SMS and WhatsApp.
