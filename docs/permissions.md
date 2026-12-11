# Permissions: the ten roles

Generated from `sql/v3/050_permissions.sql`. The same table is what `hotel.can()` reads, so this page and the database cannot drift apart. `R` read, `C` create, `U` update, `D` delete, `·` not allowed.

A person can hold more than one role; the database takes the highest one they hold. Money tables (folios, folio lines, payments, refunds) are append-only for every role including the CEO: a mistake is corrected with a reversing row, never an edit.

| Resource | Rece | Hous | Wait | Bart | Kitc | Stor | Acco | Mana | Ceo |
|---|---|---|---|---|---|---|---|---|---|
| properties | R··· | R··· | R··· | R··· | R··· | R··· | R··· | R··· | RCUD |
| rooms | RCU· | RCU· | R··· | R··· | R··· | R··· | R··· | RCUD | RCUD |
| room_types | R··· | R··· | · | · | · | · | R··· | RC·· | RCUD |
| rate_plans | R··· | · | · | · | · | · | R··· | RCUD | RCUD |
| guests | RCU· | · | R··· | R··· | · | · | R··· | RCU· | RCU· |
| bookings | RCU· | R··· | R··· | R··· | · | · | R··· | RCUD | RCUD |
| folios | RC·· | · | RC·· | RC·· | · | · | R··· | RC·· | RC·· |
| folio_lines | RC·· | · | RC·· | RC·· | · | · | R··· | RC·· | RC·· |
| payments | RC·· | · | RC·· | RC·· | · | · | R··· | RC·· | RC·· |
| refunds | R··· | · | · | · | · | · | R··· | RC·· | RC·· |
| housekeeping | RCU· | RCUD | · | · | · | · | R··· | RCUD | RCUD |
| maintenance | RC·· | RC·· | · | · | · | · | R··· | RCUD | RCUD |
| staff | R··· | R··· | R··· | R··· | R··· | R··· | R··· | R··· | RCUD |
| settings | R··· | R··· | R··· | R··· | R··· | R··· | R··· | RCU· | RCUD |
| approvals | RC·· | · | · | · | · | · | R··· | RCU· | RCU· |
| permissions | R··· | R··· | R··· | R··· | R··· | R··· | R··· | R··· | RCUD |

## What each role can do, in words

**Receptionist** — Takes bookings, checks guests in and out, edits guest records, takes room payments. Cannot void, refund, change rates or see profit.

**Housekeeping** — Marks rooms clean, dirty or out of service, raises maintenance tickets. Sees rooms and who is in them, never money.

**Waiter** — Opens tables, posts food and drink to a bill or a room, settles bills. Cannot change a price or a discount.

**Bartender** — Bar tabs, drinks to a room, shift stock count. Cannot edit past sales.

**Kitchen** — Sees orders and bumps them. No prices, no payments, no guest records.

**Storekeeper** — Stock and stores only. No room revenue.

**Accountant** — Reads every money table and the audit log. Cannot take a payment or edit a booking.

**Manager** — Approves voids, refunds and discounts, sets rates and rotas, runs reports. Cannot change a role or touch the audit log.

**Ceo** — Everything, including staff roles and settings. Cannot delete a guest record (merge instead), edit a money row or erase the audit log.
