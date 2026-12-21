// ── the till, the desk and the store ────────────────────────────────────────
// Everything that moves money or stock goes through a transaction here.
//
// The browser used to write the payment and then close the bill as two separate
// calls. A failure in between left a paid-for bill still open, and a retry
// charged the guest twice. One transaction removes that whole class of bug, and
// the amount written is computed here from the hotel's settings rather than
// trusted from the till.
const { settingsMap, splitTax, num, nightsOf } = require("./lib/money");

// Registered from index.js, which owns the firebase-admin handles. This keeps
// one entry point for Cloud Functions while the code stays readable.
module.exports = function register({ callable, db, PLANS, DEFAULT_PLAN, functions }) {

function hotelSettings(hotelId) {
  return db.collection(`hotels/${hotelId}/settings`).get()
    .then((snap) => settingsMap(snap.docs.map((d) => d.data())));
}

// Every call below needs a live member of staff. The claims are written by the
// functions, so this is the same check the rules make, in the same place.
function requireHotel(context) {
  const hotelId = context.auth.token.hotelId;
  if (!hotelId) throw new functions.https.HttpsError("failed-precondition", "This account does not belong to a hotel.");
  if (context.auth.token.active !== true) throw new functions.https.HttpsError("permission-denied", "This account is not active.");
  const live = ["active", "trialing", "past_due"].includes(context.auth.token.status);
  if (!live) throw new functions.https.HttpsError("permission-denied", "This hotel's licence is not active.");
  return hotelId;
}

const byLine = (context) => context.auth.token.email || context.auth.uid;

function planLimits(planId) {
  const p = PLANS[planId] || PLANS[DEFAULT_PLAN];
  return { planId: PLANS[planId] ? planId : DEFAULT_PLAN, rooms: p.rooms, seats: p.seats, outlets: p.outlets };
}

async function limitsFor(hotelId) {
  const snap = await db.doc(`hotels/${hotelId}`).get();
  const planId = snap.exists ? snap.data().planId : DEFAULT_PLAN;
  return planLimits(planId);
}

// Settle a till bill, or charge it to a room. One transaction: the payment, the
// tax snapshot, the stock the recipe consumes, and the closed bill.
const settleTab = callable(async (data, context) => {
  const hotelId = requireHotel(context);
  const tabId = String(data.tabId || "");
  if (!tabId) throw new functions.https.HttpsError("invalid-argument", "Choose a bill first.");
  const bookingId = data.bookingId ? String(data.bookingId) : null;
  const method = String(data.method || "Cash");
  const settings = await hotelSettings(hotelId);
  const tabRef = db.doc(`hotels/${hotelId}/tabs/${tabId}`);

  return db.runTransaction(async (tx) => {
    const tabSnap = await tx.get(tabRef);
    if (!tabSnap.exists) throw new functions.https.HttpsError("not-found", "That bill no longer exists.");
    const tab = tabSnap.data();
    if (tab.status !== "Open") throw new functions.https.HttpsError("failed-precondition", "That bill is already closed.");

    const itemsSnap = await tx.get(db.collection(`hotels/${hotelId}/tabItems`).where("tab_id", "==", tabId));
    const lines = itemsSnap.docs.map((d) => ({ id: d.id, ...d.data() }));
    if (!lines.length) throw new functions.https.HttpsError("failed-precondition", "Nothing on this bill yet.");

    // The tax, the service charge and the rounding come from settings, the same
    // way the desk does it for a room. A till bill and a room bill now agree.
    const base = lines.reduce((a, l) => a + num(l.qty) * num(l.unit_price), 0);
    const t = splitTax(base, settings);

    let booking = null;
    if (bookingId) {
      const bSnap = await tx.get(db.doc(`hotels/${hotelId}/bookings/${bookingId}`));
      if (!bSnap.exists) throw new functions.https.HttpsError("not-found", "That booking no longer exists.");
      booking = { id: bSnap.id, ...bSnap.data() };
      if (booking.status !== "Checked In") throw new functions.https.HttpsError("failed-precondition", "Nobody is checked in to that room.");
    }

    // Recipe: a menu item can point at a stock item, so selling a plate takes
    // the ingredients off the shelf in the same breath as the money.
    const menuIds = [...new Set(lines.map((l) => l.item_id).filter(Boolean))];
    const takes = new Map();
    for (const id of menuIds) {
      const mSnap = await tx.get(db.doc(`hotels/${hotelId}/menuItems/${id}`));
      if (!mSnap.exists) continue;
      const m = mSnap.data();
      if (!m.stock_item_id) continue;
      const qty = lines.filter((l) => l.item_id === id).reduce((a, l) => a + num(l.qty), 0) * (num(m.stock_per_unit) || 1);
      takes.set(m.stock_item_id, (takes.get(m.stock_item_id) || 0) + qty);
    }
    const stockRows = [];
    for (const [itemId, qty] of takes) {
      const sSnap = await tx.get(db.doc(`hotels/${hotelId}/stockItems/${itemId}`));
      if (sSnap.exists) stockRows.push({ ref: sSnap.ref, item: sSnap.data(), qty });
    }

    const stamp = new Date().toISOString();
    const receipt = `${tab.outlet === "bar" ? "BAR" : "REST"}-${Date.now()}-${Math.random().toString(36).slice(2, 8).toUpperCase()}`;
    const paymentRef = db.collection(`hotels/${hotelId}/payments`).doc();

    tx.set(paymentRef, {
      receipt_number: receipt,
      tab_id: tabId,
      booking_id: bookingId || null,
      guest_id: (booking && booking.guest_id) || tab.guest_id || null,
      amount: t.gross,
      net: t.net,
      service: t.service,
      tax: t.tax,
      // The rate is written onto the payment, so an old receipt never changes
      // when the hotel changes its VAT rate.
      tax_rate: num(settings.tax_rate),
      service_charge: num(settings.service_charge),
      tax_inclusive: String(settings.tax_inclusive || "false"),
      method: bookingId ? "Room charge" : method,
      kind: tab.outlet === "bar" ? "Bar" : "Restaurant",
      status: bookingId ? "Charged" : "Completed",
      processed_by: byLine(context),
      created_at: stamp,
    });

    tx.update(tabRef, {
      status: "Closed",
      closed_at: stamp,
      subtotal: t.net,
      service: t.service,
      tax: t.tax,
      total: t.gross,
      payment_id: paymentRef.id,
    });

    stockRows.forEach(({ ref, item, qty }) => {
      tx.update(ref, { qty: num(item.qty) - qty });
      tx.set(db.collection(`hotels/${hotelId}/stockMoves`).doc(), {
        item_id: ref.id,
        kind: "Sale",
        qty: -qty,
        unit_cost: num(item.unit_cost),
        note: receipt,
        by: byLine(context),
        created_at: stamp,
      });
    });

    return {
      paymentId: paymentRef.id,
      receipt,
      amount: t.gross,
      net: t.net,
      service: t.service,
      tax: t.tax,
      chargedToRoom: Boolean(bookingId),
    };
  });
});

// A booking and its deposit are one thing. Both are written together, so a
// booking can never exist with money taken for it and no record of the money.
const createBooking = callable(async (data, context) => {
  const hotelId = requireHotel(context);
  const roomId = String(data.roomId || "");
  const guestId = String(data.guestId || "");
  const arrival = String(data.arrival_date || "").slice(0, 10);
  const departure = String(data.departure_date || "").slice(0, 10);
  const rate = num(data.rate);
  const deposit = num(data.deposit);
  const method = String(data.method || "Cash");

  if (!roomId || !guestId) throw new functions.https.HttpsError("invalid-argument", "Pick a guest and a room.");
  if (!arrival || !departure) throw new functions.https.HttpsError("invalid-argument", "Give an arrival and a departure date.");
  if (departure <= arrival) throw new functions.https.HttpsError("invalid-argument", "The departure must be after the arrival.");
  if (deposit < 0) throw new functions.https.HttpsError("invalid-argument", "A deposit cannot be negative.");

  return db.runTransaction(async (tx) => {
    const roomSnap = await tx.get(db.doc(`hotels/${hotelId}/rooms/${roomId}`));
    if (!roomSnap.exists) throw new functions.https.HttpsError("not-found", "That room no longer exists.");
    const room = roomSnap.data();
    if (["Under Maintenance", "Out of Service"].includes(room.status)) {
      throw new functions.https.HttpsError("failed-precondition", `Room ${room.room_number} is out of service.`);
    }
    const guestSnap = await tx.get(db.doc(`hotels/${hotelId}/guests/${guestId}`));
    if (!guestSnap.exists) throw new functions.https.HttpsError("not-found", "That guest no longer exists.");

    // A room cannot be in two places at once. A booking occupies the nights from
    // arrival up to, but not including, departure, so a guest leaving on the
    // 14th frees the room for someone arriving on the 14th.
    const existing = await tx.get(db.collection(`hotels/${hotelId}/bookings`).where("room_id", "==", roomId));
    const clash = existing.docs.find((d) => {
      const b = d.data();
      if (!["Confirmed", "Checked In"].includes(b.status)) return false;
      const a = String(b.arrival_date || "").slice(0, 10);
      const dep = String(b.departure_date || "").slice(0, 10);
      return a < departure && dep > arrival;
    });
    if (clash) {
      const c = clash.data();
      throw new functions.https.HttpsError(
        "already-exists",
        `Room ${room.room_number} is already booked ${c.arrival_date} to ${c.departure_date} (${c.booking_ref}).`
      );
    }

    const stamp = new Date().toISOString();
    const bookingRef = db.collection(`hotels/${hotelId}/bookings`).doc();
    tx.set(bookingRef, {
      booking_ref: `BK-${Date.now()}-${Math.random().toString(36).slice(2, 8).toUpperCase()}`,
      guest_id: guestId,
      room_id: roomId,
      arrival_date: arrival,
      departure_date: departure,
      status: "Confirmed",
      rate,
      deposit,
      nights: nightsOf({ arrival_date: arrival, departure_date: departure }),
      created_at: stamp,
      created_by: byLine(context),
    });

    if (deposit > 0) {
      const payRef = db.collection(`hotels/${hotelId}/payments`).doc();
      tx.set(payRef, {
        receipt_number: `RCPT-${Date.now()}-${Math.random().toString(36).slice(2, 8).toUpperCase()}`,
        booking_id: bookingRef.id,
        guest_id: guestId,
        amount: deposit,
        method,
        kind: "Deposit",
        status: "Completed",
        processed_by: byLine(context),
        created_at: stamp,
      });
    }

    return {
      bookingId: bookingRef.id,
      arrival_date: arrival,
      departure_date: departure,
      nights: nightsOf({ arrival_date: arrival, departure_date: departure }),
    };
  });
});

// Receiving a purchase order. Guarded on the status, so a second click or a
// second device cannot add the same delivery to stock twice.
const receivePurchaseOrder = callable(async (data, context) => {
  const hotelId = requireHotel(context);
  const poId = String(data.poId || "");
  if (!poId) throw new functions.https.HttpsError("invalid-argument", "Choose a purchase order.");
  const poRef = db.doc(`hotels/${hotelId}/purchaseOrders/${poId}`);

  return db.runTransaction(async (tx) => {
    const poSnap = await tx.get(poRef);
    if (!poSnap.exists) throw new functions.https.HttpsError("not-found", "That purchase order no longer exists.");
    const po = poSnap.data();
    if (po.status === "Received") throw new functions.https.HttpsError("already-exists", "This order was already received into stock.");
    if (!["Approved", "Sent"].includes(po.status)) throw new functions.https.HttpsError("failed-precondition", "Approve the order before receiving it.");

    const stamp = new Date().toISOString();
    const lines = po.lines || [];
    for (const line of lines) {
      const itemRef = db.doc(`hotels/${hotelId}/stockItems/${line.item_id}`);
      const itemSnap = await tx.get(itemRef);
      if (!itemSnap.exists) continue;
      const item = itemSnap.data();
      tx.update(itemRef, {
        qty: num(item.qty) + num(line.qty),
        unit_cost: num(line.unit_cost) || num(item.unit_cost),
      });
      tx.set(db.collection(`hotels/${hotelId}/stockMoves`).doc(), {
        item_id: line.item_id,
        kind: "Purchase",
        qty: num(line.qty),
        unit_cost: num(line.unit_cost),
        note: po.po_number || poId,
        by: byLine(context),
        created_at: stamp,
      });
    }

    tx.update(poRef, { status: "Received", received_by: byLine(context), received_at: stamp });
    return { poId, lines: lines.length };
  });
});

// Adding a room is where a plan limit is actually spent, so it is enforced here
// rather than on a screen the customer can ignore.
const saveRoom = callable(async (data, context) => {
  const hotelId = requireHotel(context);
  const limits = await limitsFor(hotelId);
  const roomId = data.roomId ? String(data.roomId) : null;
  const body = data.room || {};

  if (!roomId) {
    const snap = await db.collection(`hotels/${hotelId}/rooms`).limit(limits.rooms + 1).get();
    if (snap.size >= limits.rooms) {
      throw new functions.https.HttpsError(
        "resource-exhausted",
        `The ${limits.planId} plan covers ${limits.rooms} rooms. Upgrade the plan to add more.`
      );
    }
    const ref = db.collection(`hotels/${hotelId}/rooms`).doc();
    await ref.set({
      room_number: String(body.room_number || "").trim(),
      room_type_id: body.room_type_id || null,
      status: body.status || "Available",
      cleaning_status: body.cleaning_status || "Ready",
      notes: body.notes || "",
      created_at: new Date().toISOString(),
    });
    return { roomId: ref.id };
  }

  await db.doc(`hotels/${hotelId}/rooms/${roomId}`).set(body, { merge: true });
  return { roomId };
});

const planUsage = callable(async (data, context) => {
  const hotelId = requireHotel(context);
  const limits = await limitsFor(hotelId);
  const [rooms, staff, invites] = await Promise.all([
    db.collection(`hotels/${hotelId}/rooms`).get(),
    db.collection(`hotels/${hotelId}/staff`).get(),
    db.collection(`hotels/${hotelId}/invites`).where("status", "==", "pending").get(),
  ]);
  return {
    planId: limits.planId,
    rooms: { used: rooms.size, limit: limits.rooms },
    seats: { used: staff.size + invites.size, limit: limits.seats },
    outlets: { limit: limits.outlets },
  };
});


  // A stock movement. The quantity is applied inside the transaction, so two
  // tills counting at the same moment cannot overwrite each other's arithmetic.
  const moveStock = callable(async (data, context) => {
    const hotelId = requireHotel(context);
    const itemId = String(data.itemId || "");
    const kind = String(data.kind || "Issue");
    const qty = num(data.qty);
    const note = String(data.note || "");
    if (!itemId || !qty) throw new functions.https.HttpsError("invalid-argument", "Choose an item and a quantity.");
    const itemRef = db.doc(`hotels/${hotelId}/stockItems/${itemId}`);

    return db.runTransaction(async (tx) => {
      const snap = await tx.get(itemRef);
      if (!snap.exists) throw new functions.https.HttpsError("not-found", "That stock item no longer exists.");
      const item = snap.data();
      const next = num(item.qty) + qty;
      if (next < 0) {
        throw new functions.https.HttpsError("failed-precondition", `${item.name} only has ${num(item.qty)} ${item.unit || ""} in stock.`);
      }
      const patch = { qty: next };
      if (kind === "Purchase" && num(data.unit_cost) > 0) patch.unit_cost = num(data.unit_cost);
      tx.update(itemRef, patch);
      tx.set(db.collection(`hotels/${hotelId}/stockMoves`).doc(), {
        item_id: itemId,
        kind,
        qty,
        unit_cost: kind === "Purchase" ? num(data.unit_cost) : 0,
        note,
        by: byLine(context),
        created_at: new Date().toISOString(),
      });
      return { itemId, qty: next };
    });
  });

  return { settleTab, createBooking, receivePurchaseOrder, moveStock, saveRoom, planUsage };
};
