#!/usr/bin/env node
// Copy the single-hotel database into the tenant shape, without deleting or
// rewriting anything in the old collections.
//
//   GOOGLE_APPLICATION_CREDENTIALS=key.json node scripts/migrate-to-saas.js \
//     --hotel-name "Derycode Hotel" --owner-email owner@hotel.com [--dry-run]
//
// Idempotent: every write is a set with merge and document ids are preserved, so
// a second run changes nothing. The old root collections stay untouched as the
// rollback copy.
const admin = require("firebase-admin");
const args = process.argv.slice(2);
const flag = (name, fallback) => {
  const i = args.indexOf(`--${name}`);
  return i >= 0 && args[i + 1] && !args[i + 1].startsWith("--") ? args[i + 1] : fallback;
};
const dryRun = args.includes("--dry-run");
const hotelName = flag("hotel-name", "Derycode Hotel");
const ownerEmail = String(flag("owner-email", "")).toLowerCase();
const hotelIdArg = flag("hotel-id", null);

const COLLECTIONS = [
  "rooms", "roomTypes", "guests", "bookings", "payments", "tabs", "tabItems",
  "menuCategories", "menuItems", "nightAudits", "auditLog", "staff", "invites", "settings",
];

admin.initializeApp({ credential: admin.credential.applicationDefault() });
const db = admin.firestore();

const slug = (s) => String(s).toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 40) || "hotel";

async function copyCollection(hotelId, name, report) {
  const src = await db.collection(name).get();
  report[name] = { source: src.size, written: 0 };
  if (dryRun) return;
  let batch = db.batch();
  let pending = 0;
  for (const doc of src.docs) {
    const target = db.doc(`hotels/${hotelId}/${name}/${doc.id}`);
    // hotelId is denormalised so the platform console can use collection groups.
    batch.set(target, { ...doc.data(), hotelId, migratedFrom: name }, { merge: true });
    pending += 1;
    if (pending === 400) { await batch.commit(); batch = db.batch(); pending = 0; }
  }
  if (pending) await batch.commit();
  report[name].written = src.size;
}

async function main() {
  console.log(`\nDerycode Hotel · single hotel to SaaS ${dryRun ? "(dry run)" : ""}\n`);

  // An existing migration is reused, so re-running cannot create a second hotel.
  let hotelId = hotelIdArg;
  if (!hotelId) {
    const existing = await db.collection("hotels").where("slug", "==", slug(hotelName)).limit(1).get();
    hotelId = existing.empty ? (dryRun ? "DRY-RUN-HOTEL" : db.collection("hotels").doc().id) : existing.docs[0].id;
  }
  console.log(`hotel: ${hotelName}  slug: ${slug(hotelName)}  id: ${hotelId}`);

  const report = {};
  for (const name of COLLECTIONS) await copyCollection(hotelId, name, report);

  const staff = await db.collection("staff").get();
  const users = staff.docs.map((d) => {
    const s = d.data();
    return {
      uid: d.id,
      email: String(s.email || "").toLowerCase(),
      full_name: s.full_name || s.email || "",
      role: s.role === "ceo" ? "owner" : (s.role || "receptionist"),
      active: s.active !== false,
    };
  });

  if (!dryRun) {
    const now = new Date().toISOString();
    await db.doc(`hotels/${hotelId}`).set({
      hotelId, name: hotelName, slug: slug(hotelName), currency: "UGX",
      planId: "starter", status: "active",
      ownerUid: (users.find((u) => u.email === ownerEmail) || {}).uid || null,
      ownerEmail: ownerEmail || null, createdAt: now, migratedFromSingleHotel: true,
    }, { merge: true });
    await db.doc(`hotels/${hotelId}/subscriptions/current`).set({
      planId: "starter", status: "active", provider: "migration",
      currentPeriodEnd: null, updatedAt: now,
    }, { merge: true });

    for (const u of users) {
      await db.doc(`users/${u.uid}`).set({
        uid: u.uid, email: u.email, hotelId, role: u.role, active: u.active,
        platform: false, displayName: u.full_name, createdAt: now,
      }, { merge: true });
      await db.doc(`hotels/${hotelId}/staff/${u.uid}`).set({
        user_id: u.uid, email: u.email, full_name: u.full_name, role: u.role,
        active: u.active, createdAt: now,
      }, { merge: true });
      try {
        await admin.auth().setCustomUserClaims(u.uid, {
          hotelId, role: u.role, active: u.active, status: "active", plan: "starter", platform: false,
        });
        console.log(`  claims set for ${u.email} (${u.role})`);
      } catch (err) {
        console.warn(`  claims FAILED for ${u.email}: ${err.message}`);
      }
    }
  }

  // ── verification ──────────────────────────────────────────────────────────
  console.log("\nCollection            source   copied");
  let ok = true;
  for (const name of COLLECTIONS) {
    const r = report[name];
    const copied = dryRun ? r.source : (await db.collection(`hotels/${hotelId}/${name}`).count().get()).data().count;
    const same = dryRun || copied === r.source;
    if (!same) ok = false;
    console.log(`${name.padEnd(20)} ${String(r.source).padStart(6)} ${String(copied).padStart(8)} ${same ? "" : "  MISMATCH"}`);
  }

  if (!dryRun) {
    const sum = (rows) => rows.reduce((a, d) => a + Number(d.data().amount || 0), 0);
    const [oldPay, newPay] = await Promise.all([db.collection("payments").get(), db.collection(`hotels/${hotelId}/payments`).get()]);
    const a = sum(oldPay.docs), b = sum(newPay.docs);
    console.log(`\npayments total: old ${a}  new ${b}  ${a === b ? "match" : "MISMATCH"}`);
    if (a !== b) ok = false;
  }

  console.log(ok ? "\nMigration verified. The old collections are untouched.\n" : "\nMIGRATION NOT VERIFIED. Do not switch the app over.\n");
  process.exit(ok ? 0 : 1);
}

main().catch((err) => { console.error(err); process.exit(1); });
