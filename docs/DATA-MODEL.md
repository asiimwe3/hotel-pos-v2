# Derycode Hotel on Firebase

Firestore plus Firebase Auth. No SQL, so the data is shaped for the screens that
read it, and the dashboards aggregate on the client.

## Collections

| Collection | Fields | Written by |
|---|---|---|
| staff | email, name, role (ceo/manager/receptionist), active | CEO only |
| settings | hotelName, currency | manager, CEO |
| roomTypes | name, rate | manager, CEO |
| rooms | number, typeId, status, cleaning, notes | any staff |
| guests | name, phone, email, nationality, idNumber, createdAt | any staff |
| bookings | guestId, roomId, arrival, departure, status, rate, deposit, createdAt | any staff |
| payments | receiptNo, bookingId, guestId, amount, method, kind (Room/Restaurant/Bar), status, createdAt, by | any staff creates, manager corrects, CEO deletes |
| tabs | ref, outlet (restaurant/bar), table, status, openedAt, closedAt, by | any staff |
| tabItems | tabId, itemId, name, qty, price | any staff |
| menuCategories | name, outlet, sort | manager, CEO |
| menuItems | categoryId, name, price, outlet, active | manager, CEO |

## Why it looks like this

Firestore has no joins, so each screen reads the collections it needs and joins
in the browser. At ten rooms the volumes are tiny: a month of payments is a few
hundred documents, well inside the free tier of 50k reads a day.

Money is never computed twice. A tab's total is the sum of its tabItems at the
moment it settles, and the settled figure is written to payments once. Reports
read payments only, so a later price change cannot rewrite history.

## Roles

The role lives on `staff/{uid}`, never in the client. Security rules read it with
a `get()` on every write, so a receptionist calling Firestore directly is still
refused. The manager may correct a payment but may not delete one; only the CEO
deletes.

## What is needed to go live

1. A Firebase project, region eur3 (Europe) unless a closer one is offered.
2. Email/Password auth enabled.
3. The web config pasted into `assets/js/config.js` as `window.HOTEL_FB`.
4. Three auth users created, then a `staff/{uid}` document for each with its role.
5. `firebase deploy --only firestore:rules`.
