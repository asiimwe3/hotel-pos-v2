const { ops, store, ctx } = require('./fake-firestore');
const assert = (cond, msg) => { if (!cond) { console.error('FAIL:', msg); process.exitCode = 1; } else console.log('ok  -', msg); };

async function main() {
  // ── fixtures ───────────────────────────────────────────────────────────────
  const H = 'h1';
  store.set(`hotels/${H}/settings/tax_rate`, { key: 'tax_rate', value: 18 });
  store.set(`hotels/${H}/settings/service_charge`, { key: 'service_charge', value: 10 });
  store.set(`hotels/${H}/settings/tax_inclusive`, { key: 'tax_inclusive', value: 'false' });
  store.set(`hotels/${H}/settings/rounding`, { key: 'rounding', value: 'none' });
  store.set(`hotels/${H}`, { planId: 'starter', name: 'Test Hotel' });
  store.set(`hotels/${H}/rooms/r1`, { room_number: '101', status: 'Available' });
  store.set(`hotels/${H}/rooms/r2`, { room_number: '102', status: 'Under Maintenance' });
  store.set(`hotels/${H}/guests/g1`, { full_name: 'Guest One' });
  store.set(`hotels/${H}/menuItems/m1`, { name: 'Chicken', price: 20000, stock_item_id: 's1', stock_per_unit: 0.25 });
  store.set(`hotels/${H}/stockItems/s1`, { name: 'Chicken kg', qty: 10, unit_cost: 12000 });
  store.set(`hotels/${H}/tabs/t1`, { tab_ref: 'TAB-1', outlet: 'restaurant', status: 'Open' });
  store.set(`hotels/${H}/tabItems/l1`, { tab_id: 't1', item_id: 'm1', qty: 2, unit_price: 20000 });

  // ── 1. a till bill carries tax and service, and consumes stock ─────────────
  const pay = await ops.settleTab({ tabId: 't1', method: 'Cash' }, ctx);
  assert(pay.amount === 40000 + 4000 + 7920, `bill gross is 51,920 with tax and service (got ${pay.amount})`);
  assert(pay.tax === 7920, `tax recorded on the payment is 7,920 (got ${pay.tax})`);
  const paymentDoc = [...store.entries()].find(([p]) => p.includes('/payments/'))[1];
  assert(paymentDoc.status === 'Completed', 'payment is Completed');
  assert(store.get(`hotels/${H}/tabs/t1`).status === 'Closed', 'bill closed in the same transaction');
  assert(store.get(`hotels/${H}/stockItems/s1`).qty === 9.5, `recipe took 0.5kg of chicken (got ${store.get(`hotels/${H}/stockItems/s1`).qty})`);
  const saleMove = [...store.entries()].find(([p, d]) => p.includes('/stockMoves/') && d.kind === 'Sale');
  assert(Boolean(saleMove), 'a Sale movement was journalled');

  // settling twice must be refused
  let refused = false;
  try { await ops.settleTab({ tabId: 't1', method: 'Cash' }, ctx); } catch (e) { refused = true; }
  assert(refused, 'a closed bill cannot be settled twice');

  // ── 2. bookings: dates, overlap, out-of-service rooms ─────────────────────
  const b1 = await ops.createBooking({ guestId: 'g1', roomId: 'r1', arrival_date: '2026-12-20', departure_date: '2026-12-24', rate: 100000, deposit: 50000, method: 'Cash' }, ctx);
  assert(b1.nights === 4, `four nights counted (got ${b1.nights})`);
  const deposit = [...store.entries()].find(([p, d]) => p.includes('/payments/') && d.kind === 'Deposit');
  assert(Boolean(deposit), 'the deposit was recorded with the booking');

  let clash = false;
  try { await ops.createBooking({ guestId: 'g1', roomId: 'r1', arrival_date: '2026-12-22', departure_date: '2026-12-26', rate: 100000, deposit: 0 }, ctx); }
  catch (e) { clash = /already booked/i.test(e.message); }
  assert(clash, 'an overlapping booking is refused');

  const backToBack = await ops.createBooking({ guestId: 'g1', roomId: 'r1', arrival_date: '2026-12-24', departure_date: '2026-12-26', rate: 100000, deposit: 0 }, ctx);
  assert(Boolean(backToBack.bookingId), 'a guest leaving on the 24th frees the room for the 24th');

  let badDates = false;
  try { await ops.createBooking({ guestId: 'g1', roomId: 'r1', arrival_date: '2026-12-26', departure_date: '2026-12-24', rate: 0, deposit: 0 }, ctx); }
  catch (e) { badDates = /after the arrival/i.test(e.message); }
  assert(badDates, 'departure before arrival is refused');

  let maintenance = false;
  try { await ops.createBooking({ guestId: 'g1', roomId: 'r2', arrival_date: '2027-01-01', departure_date: '2027-01-02', rate: 0, deposit: 0 }, ctx); }
  catch (e) { maintenance = /out of service/i.test(e.message); }
  assert(maintenance, 'a room under maintenance cannot be booked');

  // ── 3. charging a bill to a room ──────────────────────────────────────────
  store.set(`hotels/${H}/tabs/t2`, { tab_ref: 'TAB-2', outlet: 'bar', status: 'Open' });
  store.set(`hotels/${H}/tabItems/l2`, { tab_id: 't2', item_id: null, qty: 3, unit_price: 5000 });
  store.set(`hotels/${H}/bookings/${b1.bookingId}`, { ...store.get(`hotels/${H}/bookings/${b1.bookingId}`), status: 'Checked In' });
  const charged = await ops.settleTab({ tabId: 't2', bookingId: b1.bookingId }, ctx);
  assert(charged.chargedToRoom === true, 'the bar bill was charged to the room');
  const chargedDoc = [...store.entries()].find(([p, d]) => p.includes('/payments/') && d.status === 'Charged')[1];
  assert(chargedDoc.method === 'Room charge' && chargedDoc.booking_id === b1.bookingId, 'it is recorded as a charge, not cash');

  // ── 4. receiving a purchase order twice ──────────────────────────────────
  store.set(`hotels/${H}/purchaseOrders/po1`, { po_number: 'PO-1', status: 'Approved', lines: [{ item_id: 's1', qty: 5, unit_cost: 12000 }] });
  await ops.receivePurchaseOrder({ poId: 'po1' }, ctx);
  const afterFirst = store.get(`hotels/${H}/stockItems/s1`).qty;
  let twice = false;
  try { await ops.receivePurchaseOrder({ poId: 'po1' }, ctx); } catch (e) { twice = /already received/i.test(e.message); }
  assert(twice, 'receiving the same order twice is refused');
  assert(store.get(`hotels/${H}/stockItems/s1`).qty === afterFirst, 'stock did not move on the second attempt');

  let unapproved = false;
  store.set(`hotels/${H}/purchaseOrders/po2`, { po_number: 'PO-2', status: 'Draft', lines: [] });
  try { await ops.receivePurchaseOrder({ poId: 'po2' }, ctx); } catch (e) { unapproved = /Approve the order/i.test(e.message); }
  assert(unapproved, 'a draft order cannot be received');

  // ── 5. plan limits ───────────────────────────────────────────────────────
  store.set(`hotels/${H}/rooms/r3`, { room_number: '103', status: 'Available' });
  let limited = false;
  try {
    for (let i = 0; i < 20; i++) await ops.saveRoom({ room: { room_number: '2' + i } }, ctx);
  } catch (e) { limited = /covers 15 rooms/i.test(e.message); }
  assert(limited, 'the Starter plan stops at 15 rooms');

  const usage = await ops.planUsage({}, ctx);
  assert(usage.rooms.used <= 15 && usage.rooms.limit === 15, `usage reports ${usage.rooms.used}/${usage.rooms.limit} rooms`);

  // ── 6. stock movements are arithmetic on the server ──────────────────────
  const before = store.get(`hotels/${H}/stockItems/s1`).qty;
  await ops.moveStock({ itemId: 's1', kind: 'Issue', qty: -2 }, ctx);
  assert(store.get(`hotels/${H}/stockItems/s1`).qty === before - 2, 'an issue came off the shelf');
  let negative = false;
  try { await ops.moveStock({ itemId: 's1', kind: 'Issue', qty: -9999 }, ctx); } catch (e) { negative = /only has/i.test(e.message); }
  assert(negative, 'stock cannot go negative');
}

main().catch((e) => { console.error('CRASH', e); process.exitCode = 1; });
