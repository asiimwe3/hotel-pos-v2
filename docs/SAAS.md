# Derycode Hotel SaaS · how the multi-tenant build works

One Firebase project, many hotels. The tenant is a path segment, the role and the
licence are custom claims, and every privileged action goes through a Cloud
Function. The browser never decides who it is.

## The shape

```
platform/{doc}                         DeryCode's own settings
plans/{planId}                         catalogue, read by every signed-in user
users/{uid}                            one identity: hotelId, role, active, platform
hotels/{hotelId}                       name, slug, currency, planId, status, ownerUid
hotels/{hotelId}/subscriptions/current licence state, written by functions only
hotels/{hotelId}/invoices/{id}         receipts, written by the Stripe webhook
hotels/{hotelId}/settings/{key}
hotels/{hotelId}/staff/{uid}
hotels/{hotelId}/invites/{id}
hotels/{hotelId}/rooms, roomTypes, guests, bookings, payments,
                 tabs, tabItems, menuCategories, menuItems,
                 nightAudits, auditLog, folios, counters
```

Every tenant document also carries `hotelId`, so the platform console can use
collection-group queries without loosening any rule.

## Roles

| Claim role | Who | Can |
|---|---|---|
| platform | DeryCode staff | everything, through callables only |
| owner | the person who pays | everything in the hotel, including staff, roles, deletions and billing |
| manager | runs the hotel | money corrections, prices, menus, settings, night audit; no deletion of records, no staff roles |
| receptionist | desk and tills | bookings, guests, payments, bills; no prices, no settings, no deletions |

Claims are written by `syncUserClaims` (on `users/{uid}`) and `syncHotelClaims`
(on the subscription document), so a role change or a suspension takes effect on
the next token refresh. The client calls `getIdToken(true)` after any change that
matters.

## Licence states

`trialing`, `active`, `past_due` keep the hotel working. `suspended` and
`cancelled` block writes and show a renewal screen, and never delete a record.
`expireSubscriptions` runs daily at 01:00 Africa/Kampala: a period that has ended
becomes `past_due`, then `suspended` after 7 days of grace.

## What was added to the repo

```
firestore.rules                 tenant-scoped, claim-driven
storage.rules                   logos and guest ID scans, per hotel
firebase.json, .firebaserc      hosting, functions, storage, emulators
functions/index.js              tenants, invites, claims, licences, billing, platform
functions/lib/claims.js         the one place claims are computed
functions/lib/plans.js          plan catalogue and grace period
assets/js/fb.js                 tenant paths, claims, callables, logo upload
assets/js/core.js               owner and platform roles, licence gate
signup.html, assets/js/signup.js     hotel registration
billing.html, assets/js/billing.js   licence and plans
platform.html, assets/js/platform.js DeryCode console
scripts/migrate-to-saas.js      the data migration, idempotent and verified
```

Nothing in `views.js`, `pos.js` or `books.js` changed: they still call
`api("bookings?select=…")`, and `fb.js` puts the tenant in front of the path.

## Deploying

```
npm --prefix functions install
firebase deploy --only functions        # needs a service account or firebase login
firebase deploy --only firestore:rules,storage
firebase deploy --only hosting          # or keep GitHub Pages
```

Environment for the functions:

```
firebase functions:config:set ...        # legacy, or use .env for v2
STRIPE_SECRET_KEY, STRIPE_WEBHOOK_SECRET
STRIPE_PRICE_STARTER, STRIPE_PRICE_GROWTH, STRIPE_PRICE_GROUP
PLATFORM_BOOTSTRAP_SECRET
```

Then, once:

1. Deploy the functions.
2. Sign in once with the DeryCode address, then call
   `claimPlatformAdmin?secret=…&email=…` to make it a platform account.
3. Open `platform.html`, press *Seed plans*.
4. New hotels register themselves at `signup.html`.

## Migrating the existing hotel

```
GOOGLE_APPLICATION_CREDENTIALS=key.json node scripts/migrate-to-saas.js \
  --hotel-name "Derycode Hotel" --owner-email owner@hotel.com --dry-run
```

Then the same command without `--dry-run`. It copies, never moves: document ids
are preserved so `room_id`, `guest_id`, `booking_id`, `tab_id`, `item_id` and
`category_id` keep pointing at the right documents. It writes `users`, the
tenant `staff` records and the custom claims, then verifies every collection
count and the payments total, and exits non-zero if anything does not match.

`ceo` becomes `owner`; `manager` and `receptionist` keep their names.

## Cutover without downtime

1. Build and test on the same project with the new pages, old consoles untouched.
2. Run the migration twice: the second run must change nothing and still verify.
3. Announce a short window, then freeze writes on the old consoles (the old pages
   stay loaded and readable).
4. Run the migration once more to pick up anything written during the window.
5. Deploy the new `firestore.rules`. This is the moment the old flat paths stop
   being writable; the new tenant paths are already populated.
6. Unfreeze. Staff reload and land in their tenant.

Rollback at any point before step 5 is: keep using the old consoles, nothing was
deleted. After step 5 the old collections are still intact, so rolling back means
re-deploying the previous `firestore.rules` from git and re-pointing the app.

## What is still needed from the owner

1. A Firebase service account (or `firebase login`) to deploy functions and rules.
2. Stripe keys and three price ids, or a decision to use Flutterwave or Pesapal.
3. The domain for the app, added to Firebase Auth authorised domains, otherwise
   Google sign-in fails on it.
4. Firebase App Check with reCAPTCHA v3, once the domain exists.
