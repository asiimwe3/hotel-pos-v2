// Derycode Hotel SaaS · Cloud Functions
// Everything that must be trusted lives here: creating a hotel, accepting an
// invitation, writing claims, licences and billing. The browser never sets a
// role, a plan or a licence status itself.
const functions = require("firebase-functions");
const admin = require("firebase-admin");
const crypto = require("crypto");
const { PLANS, DEFAULT_PLAN, GRACE_DAYS, CYCLES, priceFor } = require("./lib/plans");
const { setClaims, refreshHotelUsers, claimShape } = require("./lib/claims");

admin.initializeApp();
const db = admin.firestore();
const REGION = "europe-west1";

const callable = (handler) => functions.region(REGION).https.onCall(async (data, context) => {
  if (!context.auth) throw new functions.https.HttpsError("unauthenticated", "Sign in first.");
  return handler(data || {}, context);
});

const isPlatform = async (uid) => {
  const snap = await db.doc(`users/${uid}`).get();
  return snap.exists && snap.data().platform === true;
};

function slugify(name) {
  return String(name).toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 40) || "hotel";
}

// ── create a hotel ───────────────────────────────────────────────────────────
// The only way a tenant comes into being. Runs in a transaction so a half-built
// hotel (no owner, no settings, no subscription) can never exist.
exports.createTenant = callable(async (data, context) => {
  const uid = context.auth.uid;
  const email = String(context.auth.token.email || "").toLowerCase();
  const name = String(data.name || "").trim();
  if (name.length < 2) throw new functions.https.HttpsError("invalid-argument", "Give the hotel a name.");
  const existing = await db.doc(`users/${uid}`).get();
  if (existing.exists && existing.data().hotelId) {
    throw new functions.https.HttpsError("failed-precondition", "This account already belongs to a hotel.");
  }
  const planId = PLANS[data.planId] ? data.planId : DEFAULT_PLAN;
  const plan = PLANS[planId];
  const hotelRef = db.collection("hotels").doc();
  const hotelId = hotelRef.id;
  const slug = slugify(name);
  const now = new Date();
  const trialEnd = new Date(now.getTime() + plan.trialDays * 864e5);

  await db.runTransaction(async (tx) => {
    tx.set(hotelRef, {
      name, slug, hotelId, ownerUid: uid, ownerEmail: email,
      currency: data.currency || "UGX",
      planId, status: "trialing",
      createdAt: now.toISOString(),
    });
    tx.set(db.doc(`hotels/${hotelId}/subscriptions/current`), {
      planId, status: "trialing", trialEndsAt: trialEnd.toISOString(),
      currentPeriodEnd: trialEnd.toISOString(), provider: null, updatedAt: now.toISOString(),
    });
    tx.set(db.doc(`hotels/${hotelId}/settings/hotel_name`), { key: "hotel_name", value: name });
    tx.set(db.doc(`hotels/${hotelId}/settings/currency`), { key: "currency", value: data.currency || "UGX" });
    tx.set(db.doc(`hotels/${hotelId}/settings/tax_label`), { key: "tax_label", value: "VAT" });
    tx.set(db.doc(`hotels/${hotelId}/settings/timezone`), { key: "timezone", value: data.timezone || "Africa/Kampala" });
    tx.set(db.doc(`hotels/${hotelId}/settings/tax_rate`), { key: "tax_rate", value: 0 });
    tx.set(db.doc(`hotels/${hotelId}/settings/tax_inclusive`), { key: "tax_inclusive", value: "false" });
    tx.set(db.doc(`hotels/${hotelId}/staff/${uid}`), {
      user_id: uid, email, full_name: data.ownerName || email, role: "owner", active: true,
      createdAt: now.toISOString(),
    });
    tx.set(db.doc(`users/${uid}`), {
      uid, email, hotelId, role: "owner", active: true, platform: false,
      displayName: data.ownerName || email, createdAt: now.toISOString(),
    });
  });
  await setClaims(uid);
  return { hotelId, slug, planId, status: "trialing", trialEndsAt: trialEnd.toISOString() };
});

// ── invitations ─────────────────────────────────────────────────────────────
exports.inviteStaff = callable(async (data, context) => {
  const uid = context.auth.uid;
  const hotelId = context.auth.token.hotelId;
  const role = context.auth.token.role;
  if (!hotelId || role !== "owner") throw new functions.https.HttpsError("permission-denied", "Only the hotel owner invites staff.");
  const email = String(data.email || "").trim().toLowerCase();
  if (!email.includes("@")) throw new functions.https.HttpsError("invalid-argument", "Give a valid email address.");
  const seatRole = ["manager", "receptionist"].includes(data.role) ? data.role : "receptionist";

  // Seats are part of the plan, so they are counted where they are spent: staff
  // who are already in, plus invitations that are still waiting to be accepted.
  const hotelSnap = await db.doc(`hotels/${hotelId}`).get();
  const plan = PLANS[(hotelSnap.exists && hotelSnap.data().planId) || DEFAULT_PLAN] || PLANS[DEFAULT_PLAN];
  const [staffSnap, inviteSnap] = await Promise.all([
    db.collection(`hotels/${hotelId}/staff`).get(),
    db.collection(`hotels/${hotelId}/invites`).where("status", "==", "pending").get(),
  ]);
  const seatsUsed = staffSnap.size + inviteSnap.size;
  if (seatsUsed >= plan.seats) {
    throw new functions.https.HttpsError(
      "resource-exhausted",
      `The ${plan.name} plan covers ${plan.seats} staff seats and ${seatsUsed} are in use. Upgrade the plan to invite more.`
    );
  }

  const token = crypto.randomBytes(24).toString("hex");
  const expiresAt = new Date(Date.now() + 7 * 864e5).toISOString();
  const ref = db.collection(`hotels/${hotelId}/invites`).doc();
  await ref.set({
    email, role: seatRole, full_name: String(data.full_name || ""),
    status: "pending", token, expiresAt, invitedBy: uid,
    invitedByEmail: context.auth.token.email || "", createdAt: new Date().toISOString(),
  });
  await db.doc(`inviteTokens/${token}`).set({ hotelId, inviteId: ref.id, email, expiresAt });
  return { inviteId: ref.id, email, role: seatRole, expiresAt };
});

// The invited person calls this after signing in with Google. The token in the
// link is what proves the address, so the email alone can never claim a seat.
exports.acceptInvite = callable(async (data, context) => {
  const uid = context.auth.uid;
  const email = String(context.auth.token.email || "").toLowerCase();
  const token = String(data.token || "");
  if (!token) throw new functions.https.HttpsError("invalid-argument", "This invitation link is incomplete.");
  const tokenSnap = await db.doc(`inviteTokens/${token}`).get();
  if (!tokenSnap.exists) throw new functions.https.HttpsError("not-found", "This invitation is not valid any more.");
  const t = tokenSnap.data();
  if (new Date(t.expiresAt).getTime() < Date.now()) throw new functions.https.HttpsError("failed-precondition", "This invitation has expired. Ask the owner for a new one.");
  if (String(t.email).toLowerCase() !== email) throw new functions.https.HttpsError("permission-denied", "This invitation is for a different email address.");
  const inviteRef = db.doc(`hotels/${t.hotelId}/invites/${t.inviteId}`);
  const inviteSnap = await inviteRef.get();
  if (!inviteSnap.exists) throw new functions.https.HttpsError("not-found", "This invitation was withdrawn.");
  const invite = inviteSnap.data();
  if (invite.status === "accepted") throw new functions.https.HttpsError("already-exists", "This invitation was already used.");
  await db.runTransaction(async (tx) => {
    tx.set(db.doc(`users/${uid}`), {
      uid, email, hotelId: t.hotelId, role: invite.role, active: true, platform: false,
      displayName: invite.full_name || email, createdAt: new Date().toISOString(),
    }, { merge: true });
    tx.set(db.doc(`hotels/${t.hotelId}/staff/${uid}`), {
      user_id: uid, email, full_name: invite.full_name || email, role: invite.role, active: true,
      createdAt: new Date().toISOString(),
    }, { merge: true });
    tx.update(inviteRef, { status: "accepted", acceptedBy: uid, acceptedAt: new Date().toISOString() });
  });
  await db.doc(`inviteTokens/${token}`).delete();
  await setClaims(uid);
  return { hotelId: t.hotelId, role: invite.role };
});

// ── claims ──────────────────────────────────────────────────────────────────
// One trigger keeps the token in step with the documents, so a role change or a
// suspension takes effect on the next token refresh without any client trust.
exports.syncUserClaims = functions.region(REGION).firestore
  .document("users/{uid}")
  .onWrite(async (change) => {
    if (!change.after.exists) return null;
    await setClaims(change.after.id);
    return null;
  });

exports.syncHotelClaims = functions.region(REGION).firestore
  .document("hotels/{hotelId}/subscriptions/current")
  .onWrite(async (change, context) => {
    if (!change.after.exists) return null;
    await refreshHotelUsers(context.params.hotelId);
    return null;
  });

// ── licences ────────────────────────────────────────────────────────────────
// Runs once a day. A trial or a paid period that has passed moves to past_due
// (still readable), then to suspended after the grace days. Data is never touched.
exports.expireSubscriptions = functions.region(REGION).pubsub
  .schedule("every day 01:00")
  .timeZone("Africa/Kampala")
  .onRun(async () => {
    const now = Date.now();
    const subs = await db.collectionGroup("subscriptions").get();
    for (const doc of subs.docs) {
      const sub = doc.data();
      const hotelId = doc.ref.parent.parent.id;
      const end = new Date(sub.currentPeriodEnd || sub.trialEndsAt || 0).getTime();
      if (!end || end > now) continue;
      const graceEnd = end + GRACE_DAYS * 864e5;
      let status = sub.status;
      if (sub.status === "cancelled" || sub.status === "suspended") continue;
      status = now > graceEnd ? "suspended" : "past_due";
      if (status !== sub.status) {
        await doc.ref.update({ status, updatedAt: new Date().toISOString() });
        await db.doc(`hotels/${hotelId}`).set({ status }, { merge: true });
        await db.collection(`hotels/${hotelId}/auditLog`).add({
          action: "Licence changed", detail: `${sub.status} -> ${status}`, by: "system", role: "system",
          at: new Date().toISOString(),
        });
      }
    }
    return null;
  });

// ── billing ─────────────────────────────────────────────────────────────────
function stripeClient() {
  const key = process.env.STRIPE_SECRET_KEY;
  if (!key) throw new functions.https.HttpsError("failed-precondition", "Card payments are not configured yet.");
  return require("stripe")(key);
}

exports.createCheckout = callable(async (data, context) => {
  const hotelId = context.auth.token.hotelId;
  if (!hotelId || context.auth.token.role !== "owner") {
    throw new functions.https.HttpsError("permission-denied", "Only the owner can pay for the hotel.");
  }
  const planId = PLANS[data.planId] ? data.planId : DEFAULT_PLAN;
  const cycle = CYCLES.includes(data.cycle) ? data.cycle : "yearly";
  // A licence is bought once and owned; monthly and yearly are subscriptions.
  const oneOff = cycle === "licence";
  const priceKey = `STRIPE_PRICE_${planId.toUpperCase()}_${cycle.toUpperCase()}`;
  // Older installs only had STRIPE_PRICE_<PLAN>, which was the yearly price.
  const price = process.env[priceKey] || (cycle === "yearly" ? process.env[`STRIPE_PRICE_${planId.toUpperCase()}`] : null);
  if (!price) {
    throw new functions.https.HttpsError("failed-precondition", `No price is configured for ${planId} ${cycle}.`);
  }
  const stripe = stripeClient();
  const metadata = { hotelId, planId, cycle, amountUGX: String(priceFor(planId, cycle) || "") };
  const session = await stripe.checkout.sessions.create({
    mode: oneOff ? "payment" : "subscription",
    customer_email: context.auth.token.email || undefined,
    line_items: [{ price, quantity: 1 }],
    success_url: `${data.origin}/billing.html?paid=1`,
    cancel_url: `${data.origin}/billing.html?cancelled=1`,
    metadata,
    ...(oneOff ? {} : { subscription_data: { metadata } }),
  });
  return { url: session.url, cycle, amount: priceFor(planId, cycle) };
});

exports.stripeWebhook = functions.region(REGION).https.onRequest(async (req, res) => {
  const secret = process.env.STRIPE_WEBHOOK_SECRET;
  const stripe = stripeClient();
  let event;
  try {
    event = stripe.webhooks.constructEvent(req.rawBody, req.headers["stripe-signature"], secret);
  } catch (err) {
    res.status(400).send(`Webhook signature failed: ${err.message}`);
    return;
  }
  const obj = event.data.object;
  const hotelId = (obj.metadata && obj.metadata.hotelId) || null;
  const map = {
    "checkout.session.completed": "active",
    "invoice.paid": "active",
    "invoice.payment_failed": "past_due",
    "customer.subscription.deleted": "cancelled",
  };
  const status = map[event.type];
  if (hotelId && status) {
    const subRef = db.doc(`hotels/${hotelId}/subscriptions/current`);
    const periodEnd = obj.current_period_end ? new Date(obj.current_period_end * 1000).toISOString() : null;
    const cycle = (obj.metadata && obj.metadata.cycle) || "yearly";
    const bought = cycle === "licence";
    await subRef.set({
      status, provider: "stripe", providerRef: obj.id,
      planId: (obj.metadata && obj.metadata.planId) || undefined,
      cycle,
      // A licence never expires, so it carries no period end.
      currentPeriodEnd: bought ? null : (periodEnd || undefined),
      licence: bought ? true : undefined,
      amountUGX: Number((obj.metadata && obj.metadata.amountUGX) || 0) || undefined,
      updatedAt: new Date().toISOString(),
    }, { merge: true });
    await db.doc(`hotels/${hotelId}`).set({ status }, { merge: true });
    if (event.type === "checkout.session.completed" && bought) {
      await db.collection(`hotels/${hotelId}/invoices`).add({
        amount: Number((obj.metadata && obj.metadata.amountUGX) || 0) || (obj.amount_total || 0) / 100,
        currency: String(obj.currency || "ugx").toUpperCase(),
        period: null, status: "paid", kind: "licence", provider: "stripe", providerRef: obj.id,
        receiptUrl: null, createdAt: new Date().toISOString(),
      });
    }
    if (event.type === "invoice.paid") {
      await db.collection(`hotels/${hotelId}/invoices`).add({
        amount: (obj.amount_paid || 0) / 100, currency: String(obj.currency || "").toUpperCase(),
        period: periodEnd, status: "paid", provider: "stripe", providerRef: obj.id,
        receiptUrl: obj.hosted_invoice_url || null, createdAt: new Date().toISOString(),
      });
    }
    await refreshHotelUsers(hotelId);
  }
  res.json({ received: true });
});

// ── till, desk and store (transactions) ─────────────────────────────────────
// Registered here because index.js owns the admin handles.
Object.assign(exports, require("./ops")({ callable, db, PLANS, DEFAULT_PLAN, functions }));

// ── platform console ────────────────────────────────────────────────────────
exports.platformStats = callable(async (data, context) => {
  if (!(await isPlatform(context.auth.uid))) throw new functions.https.HttpsError("permission-denied", "Platform staff only.");
  const hotels = await db.collection("hotels").get();
  const subs = await db.collectionGroup("subscriptions").get();
  const byHotel = new Map(subs.docs.map((d) => [d.ref.parent.parent.id, d.data()]));
  const rows = hotels.docs.map((d) => {
    const h = d.data();
    const s = byHotel.get(d.id) || {};
    return {
      hotelId: d.id, name: h.name, slug: h.slug, status: s.status || h.status,
      planId: s.planId || h.planId, ownerEmail: h.ownerEmail,
      currentPeriodEnd: s.currentPeriodEnd || s.trialEndsAt || null, createdAt: h.createdAt,
    };
  });
  const mrr = rows.filter((r) => r.status === "active").reduce((a, r) => a + (PLANS[r.planId] ? PLANS[r.planId].priceUGX : 0), 0);
  return { hotels: rows, counts: { hotels: rows.length, active: rows.filter((r) => r.status === "active").length, trialing: rows.filter((r) => r.status === "trialing").length, suspended: rows.filter((r) => r.status === "suspended").length }, mrr };
});

exports.setTenantStatus = callable(async (data, context) => {
  if (!(await isPlatform(context.auth.uid))) throw new functions.https.HttpsError("permission-denied", "Platform staff only.");
  const status = ["active", "trialing", "past_due", "suspended", "cancelled"].includes(data.status) ? data.status : null;
  if (!status) throw new functions.https.HttpsError("invalid-argument", "Unknown status.");
  await db.doc(`hotels/${data.hotelId}/subscriptions/current`).set({ status, updatedAt: new Date().toISOString() }, { merge: true });
  await db.doc(`hotels/${data.hotelId}`).set({ status }, { merge: true });
  await db.collection(`hotels/${data.hotelId}/auditLog`).add({
    action: "Licence changed", detail: `set to ${status} by platform`, by: context.auth.token.email || context.auth.uid,
    role: "platform", at: new Date().toISOString(),
  });
  await refreshHotelUsers(data.hotelId);
  return { hotelId: data.hotelId, status };
});

// The first platform administrator. Callable once with a shared secret so no
// document has to be created by hand in the console.
exports.claimPlatformAdmin = functions.region(REGION).https.onRequest(async (req, res) => {
  const secret = process.env.PLATFORM_BOOTSTRAP_SECRET;
  if (!secret || req.query.secret !== secret) { res.status(403).send("Forbidden"); return; }
  const email = String(req.query.email || "").toLowerCase();
  if (!email.includes("@")) { res.status(400).send("Give ?email="); return; }
  const user = await admin.auth().getUserByEmail(email).catch(() => null);
  if (!user) { res.status(404).send("No such Firebase user. Sign in once first."); return; }
  await db.doc(`users/${user.uid}`).set({ uid: user.uid, email, platform: true, role: "platform", active: true, createdAt: new Date().toISOString() }, { merge: true });
  await setClaims(user.uid, { platform: true, role: "platform", active: true, status: "active" });
  res.json({ ok: true, uid: user.uid, email });
});

// Seed the plan catalogue the client reads.
exports.seedPlans = callable(async (data, context) => {
  if (!(await isPlatform(context.auth.uid))) throw new functions.https.HttpsError("permission-denied", "Platform staff only.");
  const batch = db.batch();
  Object.entries(PLANS).forEach(([id, p]) => batch.set(db.doc(`plans/${id}`), { id, ...p }, { merge: true }));
  await batch.commit();
  return { plans: Object.keys(PLANS) };
});

exports.claimsFor = callable(async (data, context) => {
  const uid = data.uid && (await isPlatform(context.auth.uid)) ? data.uid : context.auth.uid;
  const { claimsForUid } = require("./lib/claims");
  return claimsForUid(uid);
});

exports.health = functions.region(REGION).https.onRequest((req, res) => res.json({ ok: true, service: "hotel-pos-saas", claimShape: claimShape({}) }));
