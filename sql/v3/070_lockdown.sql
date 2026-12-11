-- Derycode Hotel POS v3 · 070 lockdown (run only when the v3 screens are live)
-- Removes the browser's ability to write money rows directly, so the only way
-- money moves is through hotel.record_payment, hotel.void_payment and
-- hotel.request_refund. The v2 console still inserts payments itself, so this
-- file is deliberately kept out of the main migration order: run it on the day
-- the v3 front desk takes over.
begin;

revoke insert, update, delete on hotel.payments from authenticated;
revoke insert, update, delete on hotel.folio_lines from authenticated;
revoke insert, update, delete on hotel.refunds from authenticated;
revoke insert, update, delete on hotel.folios from authenticated;
revoke insert, update, delete on hotel.booking_rooms from authenticated;

-- Reversals and voids are only ever written by the functions, which run as the
-- schema owner, so these revokes do not block them.
commit;
