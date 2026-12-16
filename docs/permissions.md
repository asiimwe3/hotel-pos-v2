# Who may do what

This file describes the system as it is built today. Three roles exist, and
`firestore.rules` enforces every line of it: the page hides what you cannot use,
and the database refuses it even if you edit the page.

| | receptionist | manager | ceo |
|---|---|---|---|
| Rooms, housekeeping state | create, edit | create, edit | create, edit, delete |
| Guests | create, edit | create, edit | create, edit, delete |
| Bookings, folios | create, edit | create, edit | create, edit, delete |
| Payments: take money | create | create, edit | create, edit, delete |
| Till bills (restaurant, bar) | create, edit | create, edit | create, edit, delete |
| Prices, menus, room types | read | read, edit | read, edit |
| Hotel settings, tax | read | read, edit | read, edit |
| Staff roles, suspend | read | read | read, edit |
| Night audit: close a day | read | read, close | read, close |
| Audit trail | none | read | read |
| Exports (CSV) | yes | yes | yes |

## The rules that matter most

- **A role is data, not a guess.** It lives on `staff/{uid}`. A self sign-up can
  only create that record with `role: "none"` and `active: false`, so nobody can
  promote themselves. Only the CEO writes a role.
- **Three ways a staff record may be born.** A self sign-up, waiting for a role;
  the owner's address in the rules, which becomes the CEO; or an invited address
  that signs in with Google, which takes the role on its invitation and nothing
  else. The invitation is the authorisation, so it cannot be used to gain a role
  nobody granted.
- **Money cannot be destroyed quietly.** A manager may correct a payment, but only
  the CEO may delete one. A till bill charged to a room is stored as `Charged`,
  not `Completed`, so it can never look like cash already received.
- **The day close is final.** A `nightAudits` record cannot be edited or deleted
  by anyone once written, which is what makes it worth something in an argument.
- **The audit trail is write-once.** `auditLog` rows record voids, role changes,
  settings changes and day closes. Staff can add one; only the manager and CEO can
  read them; nobody, not even the CEO, can change or remove one.

## What is deliberately not here yet

- No offline mode: the consoles need a connection.
- No multi-hotel tenancy: one Firebase project per hotel.
- No licence enforcement: nothing stops a hotel using a copy without paying.
- No refunds as their own document; a refund is recorded as a negative payment.
