# Turning the Firebase side on

Project: hotel-system-8d90a (already created; web config in assets/js/fb-config.js)

## 1. In the Firebase console

1. Build, Firestore Database, Create database, production mode, location eur3.
2. Build, Authentication, Get started, Sign-in method, Email/Password, Enable.
3. Build, Authentication, Users, Add user, three times:
   - desk@derycode.online
   - manager@derycode.online
   - ceo@derycode.online
   Use the same passwords you already use. Copy each user's UID.

## 2. Give each user a role

Firestore, start collection `staff`, document ID = the user's UID, fields:

| field | type | value |
|---|---|---|
| email | string | the user's email |
| name | string | Reception desk / Hotel manager / CEO |
| role | string | receptionist / manager / ceo |
| active | boolean | true |

Without a staff document the user signs in but every screen refuses them, which
is deliberate: the role is data, not a guess from the email.

## 3. Publish the rules

    firebase deploy --only firestore:rules

or paste firestore.rules into the console's Rules tab and press Publish.

## 4. Settings

Firestore, collection `settings`, document `main`:

    hotelName: "Derycode Hotel"
    currency:  "UGX"

## What the rules enforce

- CEO: everything, including deleting a payment, a booking or a staff record.
- Manager: corrects payments, edits menus, rates and settings, cannot delete.
- Reception: takes bookings, payments, bills; cannot edit prices or delete.
- Anyone without a staff document: refused everywhere.
