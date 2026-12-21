# Derycode Hotel POS · privacy notice (draft)

The version customers see in the app is [privacy.html](privacy.html). Draft for a lawyer to review. It describes what the software actually stores.

## Who holds the data

The hotel does. Each hotel runs on its own Firebase project, created in the
hotel's name, so guest and staff data never sits in a shared database with
another hotel's data. Derycode Technologies sets the system up and supports it;
it does not keep a copy of the books.

## What is stored

- Guests: name, phone, email, nationality, ID or passport number.
- Bookings, folios, room charges, till bills and payments.
- Staff: name, email, role, active or suspended.
- An audit trail of money and rights events, with the email of whoever did them.

## Why

To run the hotel: take bookings, charge rooms and tills, print receipts, report
takings, and know who changed what.

## Who can see it

Signed-in staff see what their role allows. The reception desk sees guests and
bookings; the manager and the CEO see takings and the audit trail. Nobody outside
the hotel's own staff list can read the database: `firestore.rules` refuses every
request that is not from an active member of staff.

## How long

For as long as the hotel keeps it. The hotel can delete a guest, a booking or a
payment; audit trail rows are write-once by design and cannot be deleted, which
the hotel should mention in its own guest notice if required.

## Guest rights

A guest who wants their record corrected or removed asks the hotel, who can do it
in the software. Derycode cannot act on a guest's request, because it does not
hold the data.

## Security

Passwords are handled by Firebase Authentication, never stored by the software.
Google sign-in is optional. The web address is HTTPS. Access is decided in the
database rules, not only in the page.
