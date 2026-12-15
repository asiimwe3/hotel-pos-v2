# Collections added after the first build

Two collections and a few settings keys were added for the books. Both are
covered by `firestore.rules` and by `docs/FIREBASE-SETUP.md`.

## nightAudits/{id}

One document per closed day, written by the manager or the CEO.

| field | type | meaning |
|---|---|---|
| date | string | the day, `YYYY-MM-DD` |
| taken | number | money actually received that day |
| byMethod | map | method -> amount taken |
| byKind | map | Room / Deposit / Restaurant / Bar -> amount taken |
| chargedToRooms | number | till bills put on a guest folio that day |
| outstanding | number | money owed across open folios |
| rooms, occupied, occupancy | number | the room count and how full it was |
| arrivalsDue, departuresDue | number | arrivals and departures still open at close |
| closed_by, closed_at | string | who closed it, and when |

Write-once: no role may update or delete it.

## auditLog/{id}

One row per money or rights event. Written by any active member of staff,
readable by the manager and the CEO, never editable.

| field | type | meaning |
|---|---|---|
| action | string | e.g. "Bill voided", "Role changed", "Day closed" |
| detail | string | the specifics: bill reference, amount, staff id and new role |
| by | string | the email of whoever did it |
| role | string | their role at the time |
| at | string | ISO timestamp |

## Settings keys added

Stored in `settings`, one document per key, field `value`:

    tax_label        -> "VAT"
    tax_rate         -> 18        (a percentage; 0 turns tax off everywhere)
    tax_inclusive    -> "true"    (rates already include tax) or "false"
    receipt_footer   -> "Thank you for staying with us."
    hotel_address    -> printed at the top of receipts
    hotel_phone      -> printed at the top of receipts
    tin              -> the tax identification number, printed on receipts
