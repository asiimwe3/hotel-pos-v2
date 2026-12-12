# Derycode Hotel POS v2

Rebuild of the hotel system: three consoles, one database, no framework, no build step.
Deployed from this repo to GitHub Pages.

Each console has its own link, for its own computer:

- Front desk: https://asiimwe3.github.io/hotel-pos-v2/desk.html
- Manager: https://asiimwe3.github.io/hotel-pos-v2/manager.html
- Directors: https://asiimwe3.github.io/hotel-pos-v2/directors.html

index.html and admin.html still work as aliases. Each console keeps its own
session, so three dashboards can be open and signed in on one machine without
knocking each other out.

## Structure

```
index.html manager.html admin.html   the three consoles
assets/css/app.css                   design system
assets/js/fb-config.js               Firebase project config (public)
assets/js/fb.js                      Firebase Auth + Firestore data layer
assets/js/core.js                    session, data access, metrics, boot
assets/js/views.js                   screens and actions
assets/js/pos.js                     restaurant and bar, shared by all three
firestore.rules                      the security boundary, per collection and role
```

## The five screens

| Page | Who it is for |
|---|---|
| `rooms.html` | Room management: the room board, arrivals, departures, check in and out, housekeeping state |
| `restaurant.html` | Restaurant till: menu, open bills, settle or charge to a room |
| `bar.html` | Bar till: same, pinned to the bar menu |
| `manager.html` | Manager dashboard: revenue, occupancy, ADR, RevPAR, method mix, arrivals |
| `admin.html` | Directors: everything the manager sees, plus staff roles and hotel settings |

Every page links to the other four from its header.

## Roles

Three roles exist today: `ceo`, `manager`, `receptionist`. A role lives on the
signed-in user's document in the `staff` collection. See `docs/permissions.md`.

## Database

Runs on Firebase project `hotel-system-8d90a`: Firebase Auth for sign-in and
Firestore for rooms, bookings, guests, payments, staff, settings and the tills.
Every page loads `assets/js/fb.js` before `core.js`, and `core.js` sends all of
its reads and writes through it, so the screens kept their calls.

`fb.js` maps the app's table names onto the Firestore collections in
`firestore.rules` (room_types to roomTypes, pos_tabs to tabs, and so on) and
resolves the embedded relations Firestore cannot join, such as
`bookings?select=...,guests(full_name)`.

Each console uses its own named Firebase app, so the desk, the tills and the
manager can stay signed in side by side on one machine, which is what the old
per-console session did.

Setup, roles and rules are in `docs/FIREBASE-SETUP.md`, and the collections are
described in `docs/DATA-MODEL.md`. Restaurant and bar orders need `menuCategories`
and `menuItems` in Firestore; until those exist that screen shows a setup notice
and the hotel side works normally.

## Rules the code follows

- No invented data. No seeded dishes, prices or figures.
- Role separation comes from the `staff` collection, enforced by `firestore.rules` as well as the page.
- The POS loader fails soft so a missing collection cannot take the consoles down.
