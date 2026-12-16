# Derycode Hotel POS

A hotel front desk, restaurant till, bar till, manager console and directors
console over one database. Plain HTML, plain JavaScript, no framework, no build
step. Deployed from this repo to GitHub Pages; the data lives in Firebase
(project `hotel-system-8d90a`, Auth plus Firestore).

## The links, one per device

| Page | Who it is for |
|---|---|
| `rooms.html` | Front desk: the room board, arrivals, departures, check in and out, housekeeping state |
| `desk.html` | The same desk with the guest, payment and till screens attached |
| `restaurant.html` | Restaurant till: menu, open bills, settle or charge to a room |
| `bar.html` | Bar till: the same, pinned to the bar menu |
| `manager.html` | Manager: revenue, occupancy, ADR, RevPAR, method mix, arrivals, rates, night audit |
| `ceo.html` | Directors: everything the manager sees, plus staff roles and hotel settings |
| `directors.html`, `admin.html` | The same directors console under other names, kept because links to them exist |
| `index.html` | A launcher that lists the five screens |

Every console keeps its own Firebase session, so the desk, the tills and the
manager can stay signed in side by side on one machine.

## Setting up a hotel, with no console work

1. Publish `firestore.rules` once. That is the only Firebase console step.
2. Sign in at the CEO link with the owner's Google account. The address in
   `assets/js/fb-config.js` (`ownerEmail`) and in the rules creates its own CEO
   staff record on first sign-in.
3. In the Staff tab, *Invite staff*: type their email, name and role.
4. They open any console, tap *Continue with Google* using that address, and the
   invited role is applied to them automatically. The invitation is marked
   accepted.

No document is ever created by hand. An address that was never invited can still
sign in, but it lands on the "waiting for a role" screen until the CEO gives it
one, which is the safe direction to fail.

Changing the owner's email means editing it in `fb-config.js` and in
`firestore.rules`, then publishing the rules again.

## Signing in

Email and password, *Continue with Google*, or *New staff? Create an account*.
"Forgot your password?" sits under the password box and sends Firebase's reset
email to the address typed there.

A Google account that has never signed in gets the same pending staff record a
self sign-up gets (no role, not active), so it reaches nothing until the CEO
gives it a role. Password reset applies to email-and-password accounts only.

Google sign-in needs the provider enabled in Firebase Authentication and the
site domain on the authorised list. See `docs/FIREBASE-SETUP.md`.

## The books

- **Tax.** One rate and one name in settings (`tax_rate`, `tax_label`,
  `tax_inclusive`), applied the same way by the rack, the folio, the receipts and
  the exports. A rate is quoted with tax included or with tax added, and the
  screens say which.
- **Deposits.** A deposit taken at booking is written into the payments ledger as
  a `Deposit`, so it counts as money received instead of hiding on the booking.
- **Charges are not payments.** A till bill charged to a room is stored as
  `Charged`. It sits on the guest's folio as money owed and never appears as cash
  taken.
- **Folio.** Each booking has one: the room charge, every till bill charged to
  it, everything paid, and the balance. Printable.
- **Receipts.** Taking a payment prints a receipt: hotel name, tax number, the
  subtotal, the tax inside the amount, the total, the method and who served. A
  till bill does the same when it is settled. Browser print, or save as PDF.
- **Night audit.** The manager or the CEO closes the day on the dashboard: money
  taken by method and by outlet, money charged to rooms, outstanding balances,
  occupancy, arrivals and departures still open, rooms still dirty. The figures
  are saved as they stood and cannot be edited afterwards.
- **Audit trail.** Voids, role changes, settings changes and day closes are
  written to `auditLog` with who did it. Write-once: nobody can edit or delete a
  row, not even the CEO.
- **Exports.** CSV for payments, bookings and guests, straight from the list
  screens, for the accountant.

## Roles

Three roles: `ceo`, `manager`, `receptionist`. A role lives on the signed-in
user's document in `staff`, and `firestore.rules` enforces it in the database, not
just in the page. `docs/permissions.md` has the full matrix.

## Database

Firestore collections: `rooms`, `roomTypes`, `guests`, `bookings`, `payments`,
`staff`, `settings`, `menuCategories`, `menuItems`, `tabs`, `tabItems`,
`nightAudits`, `auditLog`. `docs/DATA-MODEL.md` describes the original set and
`docs/DATA-MODEL-ADDENDUM.md` the collections added with the books.

`assets/js/fb.js` maps the app's snake_case table names onto the camelCase
collections and resolves the embedded relations Firestore cannot join, so the
screens keep calling `api("bookings?select=...,guests(full_name)")`.

## Files

```
assets/js/fb-config.js   Firebase project config (public)
assets/js/fb.js          Firebase Auth + Firestore data layer
assets/js/core.js        session, tax and money rules, metrics, boot
assets/js/books.js       receipts, folio, night audit, exports, audit trail
assets/js/views.js       screens and actions
assets/js/pos.js         restaurant and bar, shared by every console
assets/css/app.css       design system, and the print rules
firestore.rules          the security boundary, per collection and role
```

## Rules the code follows

- No invented data. No seeded dishes, prices or figures.
- Role separation comes from the `staff` collection, enforced by
  `firestore.rules` as well as the page.
- Money is written once. A mistake is corrected by a reversing row, not by an
  edit that leaves no trace.
- The POS loader fails soft, so a missing collection cannot take the consoles
  down.

## Not built yet, and not pretended otherwise

1. **No offline mode.** Firestore's local cache is not enabled, so the tills need
   a connection.
2. **One hotel per project.** There is no multi-tenant scoping and no licence
   lock; each hotel gets its own Firebase project, set up by hand.
3. **No refund document.** A refund is a negative payment.
4. **No tests and no CI.** Verification is manual, on the live site.

## Multi-tenant build

`docs/SAAS.md` describes the SaaS branch: tenant subcollections, custom claims,
Cloud Functions, invitations with tokens, licences, billing and the migration
script. The consoles in this folder work unchanged on both shapes because
`assets/js/fb.js` puts the tenant in front of every path.

## Pricing and terms

`PRICING.md`, `TERMS.md` and `PRIVACY.md`. The terms and the privacy notice are
drafts and need a lawyer's eye before a customer sees them.
