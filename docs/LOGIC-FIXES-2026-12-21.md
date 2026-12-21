# Logic fixes · 21 December 2026

Eight faults found in a read of the whole codebase, and what was done about each.
The theme is the same throughout: anything that moves money or stock is now
written in one transaction on the server, and the amount is computed from the
hotel's own settings rather than trusted from the browser.

## 1. Restaurant and bar bills skipped tax

`settle()` charged `qty × price` and stopped there. `splitTax()` existed and was
used for room charges, so a room bill carried VAT and a meal did not, while the
books still derived VAT from the till payments.

**Fixed.** `settleTab` in `functions/ops.js` computes the bill with
`splitTax()` from `functions/lib/money.js`, which is a line-for-line copy of the
browser's version. Service charge, tax and rounding now apply to food and drink
exactly as they do to a room. The payment stores `net`, `service`, `tax`,
`tax_rate`, `service_charge` and `tax_inclusive`, so an old receipt never changes
when the rate does. The till shows the service line and the tax line above the
total.

A parity test compares the browser and server maths across 72 combinations of
rate, service charge, inclusive pricing and rounding: they agree exactly.

## 2. Money writes were not atomic

The till posted a payment, then closed the bill as a second call. A failure in
between left a paid bill open and a retry charged the guest again. The same shape
existed for booking + deposit, and for receiving a purchase order.

**Fixed.** Three callable functions, each a single Firestore transaction:

- `settleTab({ tabId, method })` — payment, tax snapshot, stock consumed by the
  recipe, and the closed bill.
- `settleTab({ tabId, bookingId })` — the same, written as a `Charged` row so it
  sits on the folio as money owed rather than cash taken.
- `createBooking({...})` — the booking and its deposit together.
- `receivePurchaseOrder({ poId })` — stock increase, journal lines and the status.

The client now calls these instead of writing the documents itself.

## 3. Checkout never checked the balance

A guest could leave owing money and the room flipped straight to Available.

**Fixed.** Checkout reads the folio first. If there is a balance it names the
exact amount and asks the desk to confirm deliberately; a confirmed departure
with money owing is written to the audit trail as "Checked out with a balance".

## 4. Purchase orders could be received twice

No status guard, and quantities were read then written.

**Fixed.** `receivePurchaseOrder` refuses anything that is not `Approved` or
`Sent`, refuses `Received` outright, and applies each line inside the
transaction. The Receive button now only appears where receiving is allowed.
Manual movements and item edits go through `moveStock`, which does the
arithmetic on the server and refuses to take stock below zero.

## 5. `today()` was UTC

Uganda is UTC+3, so between midnight and 3am the system called it yesterday:
arrivals, departures, the audit date and the day's takings all landed on the
wrong day, and the night audit runs in exactly that window.

**Fixed.** `localDate()` formats the date in the hotel's zone. The zone is a
setting (`timezone`, default `Africa/Kampala`), new hotels get it at creation,
and it is selectable in the settings centre. The till uses the same helper.

## 6. Double bookings were possible

The booking form only skipped rooms that were currently checked in, and nothing
checked dates.

**Fixed.** `createBooking` refuses a departure that is not after the arrival,
refuses a room that is out of service, and refuses a room whose existing
`Confirmed` or `Checked In` booking overlaps the new dates. A guest leaving on
the 24th frees the room for someone arriving on the 24th. The form no longer
hides rooms; the server is the authority, and its message names the booking that
is in the way.

## 7. Plan limits were never enforced

Starter was sold as 15 rooms and 5 seats, and nothing counted.

**Fixed.** `saveRoom` counts rooms against the plan and refuses the room after
the limit; rooms can now only be created through it (`firestore.rules` denies
direct creation). `inviteStaff` counts staff plus pending invitations against
the plan's seats. `planUsage()` reports rooms and seats used against the limit so
a screen can show it.

## 8. Selling food did not touch stock

Stock value and food cost drifted away from what the kitchen actually used.

**Fixed.** A menu item can carry a recipe: `stock_item_id` and `stock_per_unit`
(the quantity taken per plate or bottle). When the bill is settled, the
transaction decrements the stock item and writes a `Sale` movement, so the
journal and the shelf always agree. The menu form has the two fields.

## Notes for deploying

- Deploy the functions: `firebase deploy --only functions,firestore:rules`.
- No new Firestore composite indexes are needed; the overlap check reads a
  room's bookings with a single equality filter and compares dates in code.
- Existing payments written before this change have no `net`/`tax` fields. The
  receipt falls back to `splitGross` on the amount, so old receipts still print
  sensibly.
