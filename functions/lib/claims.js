const admin = require("firebase-admin");

// One place that decides what a signed-in user is allowed to be, so the client,
// the rules and the functions can never drift apart.
function claimShape({ hotelId, role, active, status, plan, platform }) {
  return {
    hotelId: hotelId || null,
    role: role || "none",
    active: active === true,
    status: status || "none",
    plan: plan || "none",
    platform: platform === true,
  };
}

async function claimsForUid(uid) {
  const db = admin.firestore();
  const userSnap = await db.doc(`users/${uid}`).get();
  if (!userSnap.exists) return claimShape({});
  const user = userSnap.data();
  if (user.platform === true) return claimShape({ platform: true, role: "platform", active: true, status: "active" });
  if (!user.hotelId) return claimShape({});
  const [hotelSnap, subSnap, staffSnap] = await Promise.all([
    db.doc(`hotels/${user.hotelId}`).get(),
    db.doc(`hotels/${user.hotelId}/subscriptions/current`).get(),
    db.doc(`hotels/${user.hotelId}/staff/${uid}`).get(),
  ]);
  const hotel = hotelSnap.exists ? hotelSnap.data() : {};
  const sub = subSnap.exists ? subSnap.data() : {};
  const staff = staffSnap.exists ? staffSnap.data() : {};
  return claimShape({
    hotelId: user.hotelId,
    role: staff.role || user.role || "none",
    active: staff.active === true,
    status: sub.status || hotel.status || "trialing",
    plan: sub.planId || hotel.planId || "none",
  });
}

async function setClaims(uid, extra = {}) {
  const claims = { ...(await claimsForUid(uid)), ...extra };
  await admin.auth().setCustomUserClaims(uid, claims);
  return claims;
}

async function refreshHotelUsers(hotelId) {
  const db = admin.firestore();
  const users = await db.collection("users").where("hotelId", "==", hotelId).get();
  const results = [];
  for (const doc of users.docs) {
    try { results.push({ uid: doc.id, claims: await setClaims(doc.id) }); }
    catch (err) { results.push({ uid: doc.id, error: String(err.message || err) }); }
  }
  return results;
}

module.exports = { claimShape, claimsForUid, setClaims, refreshHotelUsers };
