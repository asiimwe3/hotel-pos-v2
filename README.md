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
assets/js/config.js                  Supabase URL + publishable key
assets/js/core.js                    session, REST access, metrics, boot
assets/js/views.js                   screens and actions
assets/js/pos.js                     restaurant and bar, shared by all three
sql/001_schema.sql                   base tables, reproducible
sql/002_rls.sql                      row level security reference
sql/003_pos.sql                      restaurant and bar tables + policies
sql/004_seed_staff.sql               roles for the three logins, hotel name and currency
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

## v3

The rebuild described in the v3 plan lives in `sql/v3/`. Start with
`docs/v3-status.md` for what is built, what is tested and what is still open, and
`docs/permissions.md` for the ten roles.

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

Setup, roles and rules are in `docs/FIREBASE-SETUP.md`. The Postgres work under
`sql/` is the earlier Supabase plan and no longer describes the deployed stack.

Run `sql/001_schema.sql`, `sql/002_rls.sql`, `sql/003_pos.sql` and `sql/004_seed_staff.sql` once, in that order, on a fresh project. On the current project only `003` and `004` are needed. `003` must be run once in the Supabase SQL editor before the
restaurant and bar screen can take orders. Until then that screen shows a
setup notice and the hotel side works normally.

## Rules the code follows

- No invented data. No seeded dishes, prices or figures.
- Role separation comes from the `staff` table, enforced by RLS as well as the page.
- The POS loader fails soft so a missing table cannot take the consoles down.
