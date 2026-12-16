# Turning the Firebase side on

Project: hotel-system-8d90a (already created; web config in assets/js/fb-config.js)

The screens already talk to Firebase: every page loads `fb.js`, and `core.js`
sends all of its reads and writes through it, so no screen code changed. What is
left is data and permissions on the project itself, which is the steps
below. Until step 3 is done the database answers `permission-denied`, because
Firestore starts locked.

## 1. In the Firebase console

1. Build, Firestore Database, Create database, production mode, location eur3.
2. Build, Authentication, Get started, Sign-in method, Email/Password, Enable.
3. In the same Sign-in method list, enable *Google*: pick a support email and save.
   Google sign-in cannot work until this is on, because the provider is a project
   setting, not something the code can turn on.
4. Still in Authentication, open Settings, *Authorised domains*, and make sure
   `asiimwe3.github.io` is listed (it usually is by default), plus `localhost`
   while you test. A domain that is not listed answers `auth/unauthorized-domain`
   and the screen says so.
5. Build, Authentication, Templates, *Password reset*: check the sender name and
   reply-to. That is the email the "Forgot your password?" link sends.
6. Build, Authentication, Users: nothing to add by hand. The owner's address
   (`ownerEmail` in `assets/js/fb-config.js`, also written in `firestore.rules`)
   becomes the CEO the first time it signs in, because the rules allow exactly
   that one address to create its own CEO record.

   Every other member of staff is invited from the Staff tab in the directors
   console, then signs in with Google using the invited address.

## 2. Roles, without touching the console

The CEO opens the directors console, Staff tab, *Invite staff*, and gives an
email, a name and a role. That writes a document to `invites` named after the
address. When that person signs in with Google, the rules allow them to create
their own staff record with the invited role, and the app marks the invitation
accepted. Nobody types a UID anywhere.

The console is only needed for the two things below, and only once.

## 2b. If a role ever has to be changed by hand

Firestore, start collection `staff`, document ID = the user's UID, fields:

| field | type | value |
|---|---|---|
| email | string | the user's email |
| full_name | string | Reception desk / Hotel manager / CEO |
| role | string | receptionist / manager / ceo |
| active | boolean | true |
| user_id | string | the same UID as the document id |

`full_name` and `user_id` are the field names the screens read, so the staff
document must carry them.

Without a staff document the user signs in but every screen refuses them, which
is deliberate: the role is data, not a guess from the email.

## 2b. How staff join

1. A member of staff opens any console and taps "New staff? Create an account",
   then gives their name, email and a password of at least six characters.
2. That creates a Firebase Auth user plus a `staff/{uid}` document with
   `role: "none"` and `active: false`. The rules only allow that exact shape, so
   signing yourself up can never hand you a role.
3. The account lands on "waiting for a role" and can reach nothing else.
4. The CEO opens the staff list and picks a role in the picker. That one choice
   sets the role and activates the account, and the person can sign in and work.

The CEO keeps a Suspend/Activate button per person. Nobody can promote
themselves: only the CEO can write a role.

## 2c. Google sign-in and password reset

Every console's sign-in card now has two more ways in:

- *Continue with Google*: opens Google's account picker. If that Google account
  has no `staff` document yet, one is created with `role: "none"` and
  `active: false`, exactly like a self sign-up, so a Google account also waits
  for the CEO to give it a role. Google never grants access on its own.
- *Forgot your password?*: sends Firebase's reset email to whatever is typed in
  the email box, so the person types the address once. The link in that email
  opens Firebase's own reset page; after setting a password they sign in here as
  usual.

Two limits worth knowing:

1. A password reset only exists for accounts with an email and a password. A
   person who joined with Google has no password to reset, and Firebase sends
   nothing for that address; they should keep using Google.
2. Google sign-in needs the provider enabled and the site's domain authorised,
   which is steps 3 and 4 above.

## 3. Publish the rules

    firebase deploy --only firestore:rules

or paste firestore.rules into the console's Rules tab and press Publish.

## 3b. Publish the rules again after this change

The books add two collections, `nightAudits` and `auditLog`. Publish
`firestore.rules` again (step 3) or the night audit and the audit trail will be
refused, and the day close will fail.

## 4. Settings

Firestore, collection `settings`, one document per setting, document id = the
setting name, field `value`:

    hotel_name      -> value: "Derycode Hotel"
    currency        -> value: "UGX"
    hotel_address   -> value: "Fort Portal, Uganda"   (printed on receipts)
    hotel_phone     -> value: "+256 ..."              (printed on receipts)
    tin             -> value: "..."                   (tax number, on receipts)
    tax_label       -> value: "VAT"
    tax_rate        -> value: 18                      (a percentage, 0 turns tax off)
    tax_inclusive   -> value: "true" or "false"       (do rates already include tax?)
    receipt_footer  -> value: "Thank you for staying with us."

## What the rules enforce

- CEO: everything, including deleting a payment, a booking or a staff record.
- Manager: corrects payments, edits menus, rates and settings, cannot delete.
- Reception: takes bookings, payments, bills; cannot edit prices or delete.
- Anyone without a staff document: refused everywhere.
