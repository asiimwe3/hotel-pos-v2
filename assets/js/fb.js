// Derycode Hotel · Firebase data layer
// Loaded as a plain script before core.js, so the screens keep the same calls
// the screens already use. Everything the app reads or writes goes to
// Firestore, and every read is gated by firestore.rules, not by this file.
const FB_SDK = "https://www.gstatic.com/firebasejs/10.12.2";

// App table name -> Firestore collection name. The rules file uses the
// camelCase names, so the app's snake_case names are mapped here and the
// screens stay untouched.
const FB_TABLES = {
  rooms: "rooms",
  room_types: "roomTypes",
  guests: "guests",
  bookings: "bookings",
  payments: "payments",
  staff: "staff",
  settings: "settings",
  menu_categories: "menuCategories",
  menu_items: "menuItems",
  pos_tabs: "tabs",
  pos_tab_items: "tabItems",
};

// Relation name used in a select -> the field holding the foreign key.
const FB_REL_FK = {
  rooms: "room_id",
  room_types: "room_type_id",
  guests: "guest_id",
  bookings: "booking_id",
  staff: "staff_id",
};

const FB_NUMERIC = new Set(["amount", "rate", "deposit", "price", "qty", "base_rate", "sort_order", "total"]);

window.FB = (function () {
  const cfg = window.HOTEL_FB || {};
  const state = { uid: null, email: null, role: "none", staff: null };
  const cache = new Map(); // collection -> Map(id -> doc)
  let app = null;
  let auth = null;
  let db = null;
  let bucket = null;
  let functions = null;
  let mods = null;
  let booting = null;
  // Custom claims are what firestore.rules reads: hotelId, role, active, plan,
  // status and platform. They are written by Cloud Functions, never here.
  let claims = null;

  function collection(name) {
    return FB_TABLES[name] || name;
  }

  // A signed-in member of a tenant gets every path scoped to that tenant. An
  // account with no hotelId claim keeps the old flat paths, which is what lets
  // the current single-hotel consoles keep working until they are migrated.
  function tenantId() {
    return claims && claims.hotelId ? claims.hotelId : null;
  }
  function pathOf(name) {
    const t = tenantId();
    return t ? `hotels/${t}/${collection(name)}` : collection(name);
  }
  async function refreshClaims(force) {
    if (!auth || !auth.currentUser) { claims = null; return null; }
    try {
      const tok = await auth.currentUser.getIdTokenResult(force === true);
      claims = tok.claims || null;
    } catch (e) { claims = null; }
    state.claims = claims || {};
    return claims;
  }
  async function call(name, data) {
    if (!functions) throw new Error("Firebase is not ready yet.");
    try {
      const res = await mods.fn.httpsCallable(functions, name)(data || {});
      return res.data;
    } catch (err) {
      throw friendly(err);
    }
  }
  async function uploadLogo(file) {
    const t = tenantId();
    if (!t) throw new Error("Sign in to a hotel first.");
    if (!file) throw new Error("Choose an image.");
    const ext = (file.name.split(".").pop() || "png").toLowerCase();
    const ref = mods.st.ref(bucket, `hotels/${t}/logo/logo.${ext}`);
    await mods.st.uploadBytes(ref, file, { contentType: file.type || "image/png" });
    return await mods.st.getDownloadURL(ref);
  }

  async function init(name) {
    if (app) return window.FB;
    if (!cfg.apiKey) throw new Error("No Firebase config found in fb-config.js.");
    booting = booting || (async () => {
      const [appMod, authMod, fsMod, stMod, fnMod] = await Promise.all([
        import(`${FB_SDK}/firebase-app.js`),
        import(`${FB_SDK}/firebase-auth.js`),
        import(`${FB_SDK}/firebase-firestore.js`),
        import(`${FB_SDK}/firebase-storage.js`),
        import(`${FB_SDK}/firebase-functions.js`),
      ]);
      mods = { appMod, authMod, fsMod, fs: fsMod, auth: authMod, st: stMod, fn: fnMod };
      // A named app per console keeps one signed-in user per screen, so the
      // desk, the tills and the manager can stay open side by side.
      app = appMod.initializeApp(cfg, name || "hotel");
      auth = authMod.getAuth(app);
      db = fsMod.getFirestore(app);
      bucket = stMod.getStorage(app);
      functions = fnMod.getFunctions(app, "europe-west1");
      return window.FB;
    })();
    return booting;
  }

  // Resolves with the signed-in user (or null) once Firebase has restored the
  // saved session, so boot() never races the first auth callback.
  function ready() {
    return new Promise((resolve) => {
      const stop = mods.authMod.onAuthStateChanged(auth, (user) => {
        stop();
        resolve(user);
      });
    });
  }

  function onChange(fn) {
    return mods.authMod.onAuthStateChanged(auth, fn);
  }

  function sessionUser() {
    const u = auth && auth.currentUser;
    return u ? { id: u.uid, email: u.email } : null;
  }

  function friendly(err) {
    const code = (err && (err.code || err.message)) || "";
    if (String(code).includes("permission-denied")) return new Error("Your role does not allow that.");
    if (String(code).includes("unauthenticated")) return new Error("Session expired. Sign in again.");
    // Firestore says "client is offline" when it cannot reach the backend at all:
    // no data, a dropped connection, or a phone that suspended the tab.
    if (String(code).includes("client is offline") || String(code).includes("unavailable") || String(code).includes("network-request-failed")) {
      return new Error("Cannot reach the database. Check the internet connection, then try again.");
    }
    if (String(code).includes("failed-precondition")) return new Error("This list needs a Firestore index. Check the browser console.");
    if (String(code).includes("auth/invalid-credential") || String(code).includes("auth/wrong-password") || String(code).includes("auth/user-not-found")) return new Error("Email or password is wrong.");
    if (String(code).includes("auth/weak-password")) return new Error("Use a password of at least 6 characters.");
    if (String(code).includes("auth/email-already-in-use")) return new Error("That email already has an account. Sign in instead.");
    if (String(code).includes("auth/invalid-email")) return new Error("That email address does not look right.");
    if (String(code).includes("auth/operation-not-allowed")) return new Error("That sign-in method is turned off in the Firebase console.");
    if (String(code).includes("auth/too-many-requests")) return new Error("Too many attempts. Wait a minute and try again.");
    if (String(code).includes("auth/popup-closed-by-user") || String(code).includes("auth/cancelled-popup-request")) return new Error("Google sign-in was closed before it finished.");
    if (String(code).includes("auth/popup-blocked")) return new Error("The browser blocked the Google window. Allow pop-ups for this site and try again.");
    if (String(code).includes("auth/operation-not-supported-in-this-environment")) return new Error("Google sign-in needs a normal browser tab, not this embedded view.");
    if (String(code).includes("auth/unauthorized-domain")) return new Error("This web address is not on the Firebase authorised list. Add it in Firebase Authentication, Settings, Authorised domains.");
    if (String(code).includes("auth/account-exists-with-different-credential")) return new Error("That email already has an email-and-password account. Sign in with your password, or use Forgot your password.");
    if (String(code).includes("auth/missing-email")) return new Error("Type your email address first, then tap Forgot your password.");
    if (String(code).includes("auth/network-request-failed")) return new Error("Cannot reach Firebase. Check the connection.");
    return err instanceof Error ? err : new Error(String(code || "Firebase request failed."));
  }

  async function signIn(email, password) {
    try {
      const cred = await mods.authMod.signInWithEmailAndPassword(auth, email, password);
      await refreshClaims(true);
      await ensureStaff(cred.user);
      await loadRole();
      return cred.user;
    } catch (err) {
      throw friendly(err);
    }
  }

  // Staff create their own sign-in. The account is created in Firebase Auth and
  // gets a staff document with no role and active false, so it can sign in but
  // reach nothing until a manager or the CEO gives it a role.
  async function signUp(email, password, fullName) {
    try {
      const cred = await mods.authMod.createUserWithEmailAndPassword(auth, email, password);
      const name = (fullName || "").trim();
      if (name) { try { await mods.authMod.updateProfile(cred.user, { displayName: name }); } catch (e) { /* cosmetic */ } }
      await refreshClaims(true);
      await ensureStaff(cred.user);
      await loadRole();
      return cred.user;
    } catch (err) {
      throw friendly(err);
    }
  }

  async function writeStaffDoc(user, fields) {
    await mods.fs.setDoc(mods.fs.doc(db, pathOf("staff"), user.uid), {
      user_id: user.uid,
      email: user.email,
      full_name: (fields.full_name || user.displayName || user.email || "").trim(),
      role: fields.role || "none",
      active: fields.active === true,
      created_at: new Date().toISOString(),
    });
  }

  async function readInvite(email) {
    if (!email) return null;
    try {
      const snap = await mods.fs.getDoc(mods.fs.doc(db, pathOf("invites"), String(email).toLowerCase()));
      return snap.exists() ? { id: snap.id, ...snap.data() } : null;
    } catch (e) { return null; }
  }

  // One sign-in path for everybody. An existing staff record is used as it is;
  // the owner's address bootstraps itself as the CEO; an invited address gets
  // the role it was invited with; anything else waits for a role. Nobody has to
  // create a document in the Firebase console.
  async function ensureStaff(user) {
    const snap = await mods.fs.getDoc(mods.fs.doc(db, pathOf("staff"), user.uid));
    if (snap.exists()) return { created: false, role: (snap.data() || {}).role || "none" };
    const email = String(user.email || "").toLowerCase();
    const owner = String(cfg.ownerEmail || "").toLowerCase();
    if (owner && email === owner) {
      await writeStaffDoc(user, { role: "ceo", active: true });
      return { created: true, role: "ceo" };
    }
    const invite = await readInvite(email);
    if (invite && invite.status === "pending") {
      await writeStaffDoc(user, { role: invite.role || "receptionist", active: true, full_name: invite.full_name });
      try {
        await mods.fs.updateDoc(mods.fs.doc(db, pathOf("invites"), email), {
          status: "accepted", accepted_by: user.uid, accepted_at: new Date().toISOString(),
        });
      } catch (e) { /* the record is what matters, the invite can stay pending */ }
      return { created: true, role: invite.role || "receptionist" };
    }
    // No invitation: the account exists but waits for a role.
    try { await writeStaffDoc(user, { role: "none", active: false }); } catch (e) { /* rules decide */ }
    return { created: true, role: "none" };
  }

  // A brand new account starts with no role and active false, so it can sign in
  // but reach nothing until the CEO gives it a role. The rules allow exactly
  // this shape, and only for the person signing up.
  async function pendingStaffDoc(user, fullName) {
    const name = (fullName || "").trim() || (user.displayName || "").trim() || user.email || "";
    try {
      await mods.fs.setDoc(mods.fs.doc(db, pathOf("staff"), user.uid), {
        user_id: user.uid,
        email: user.email,
        full_name: name,
        role: "none",
        active: false,
        created_at: new Date().toISOString(),
      });
    } catch (err) {
      // Publishing the rules is what lets this write through. The account
      // still exists, so a denied write is not a failed sign-in.
      if (!String(err && (err.code || err.message)).includes("permission-denied")) throw err;
    }
  }

  // Everything that has to happen once Google hands us a user, whether that came
  // from a popup or from coming back after a full-page redirect.
  async function afterGoogle(user) {
    await refreshClaims(true);
      await ensureStaff(user);
    await loadRole();
    return user;
  }

  // Google sign-in. Works for staff who already have a record, and drops a new
  // Google account into the same waiting list as a self sign-up.
  async function googleSignIn() {
    try {
      const provider = new mods.authMod.GoogleAuthProvider();
      provider.setCustomParameters({ prompt: "select_account" });
      const cred = await mods.authMod.signInWithPopup(auth, provider);
      return await afterGoogle(cred.user);
    } catch (err) {
      const code = String((err && (err.code || err.message)) || "");
      // Phone browsers and in-app webviews often have no popup at all, so hand
      // the whole page to Google and finish in finishRedirect() when we return.
      if (code.includes("popup-blocked") || code.includes("operation-not-supported-in-this-environment")) {
        const provider = new mods.authMod.GoogleAuthProvider();
        provider.setCustomParameters({ prompt: "select_account" });
        await mods.authMod.signInWithRedirect(auth, provider);
        return null;
      }
      throw friendly(err);
    }
  }

  // Called on every boot. Returns the user only when this page load is the
  // return leg of a Google redirect, and null the rest of the time.
  async function finishRedirect() {
    let cred;
    try {
      cred = await mods.authMod.getRedirectResult(auth);
    } catch (err) {
      throw friendly(err);
    }
    if (!cred || !cred.user) return null;
    return await afterGoogle(cred.user);
  }

  // Firebase mails the reset link. It works for every account that has an email
  // and a password; a Google-only account has no password to reset, so Firebase
  // sends nothing and we say so plainly instead of pretending it worked.
  async function resetPassword(email) {
    const address = String(email || "").trim();
    if (!address) throw new Error("Type your email address first, then tap Forgot your password.");
    try {
      await mods.authMod.sendPasswordResetEmail(auth, address);
      return address;
    } catch (err) {
      throw friendly(err);
    }
  }

  async function signOut() {
    try { if (auth) await mods.authMod.signOut(auth); } catch (e) { /* already out */ }
    state.uid = null; state.email = null; state.role = "none"; state.staff = null;
    cache.clear();
  }

  // The role lives in staff/{uid}. The rules read the same document, so the
  // page and the database can never disagree about who may do what.
  async function loadRole() {
    const user = auth.currentUser;
    state.uid = user ? user.uid : null;
    state.email = user ? user.email : null;
    if (!user) { state.role = "none"; state.staff = null; return state; }
    // A phone that just woke up often fails the first read. Try again before
    // telling the person at the desk that the system is unreachable.
    let snap = null, last = null;
    for (let attempt = 0; attempt < 3 && !snap; attempt++) {
      try {
        snap = await mods.fs.getDoc(mods.fs.doc(db, pathOf("staff"), user.uid));
      } catch (err) {
        last = err;
        const text = String((err && (err.code || err.message)) || "");
        // The rules always allow a person to read their own staff record. If that
        // is refused, the published rules are not the hotel rules, which is what
        // a freshly recreated database looks like.
        if (/permission-denied|insufficient/i.test(text)) {
          throw new Error("Firestore refused to read your own staff record, so the rules in the Security tab are not the hotel rules yet. Publish firestore.rules, then sign in again.");
        }
        if (!/offline|unavailable|network/i.test(text)) throw friendly(err);
        await new Promise((r) => setTimeout(r, 600 * (attempt + 1)));
      }
    }
    if (!snap) throw friendly(last);
    state.staff = snap.exists() ? { id: snap.id, ...snap.data() } : null;
    if (state.staff && !state.staff.user_id) state.staff.user_id = user.uid;
    await refreshClaims(false);
    // The claim is the authority; the staff document is only the human copy.
    if (claims && claims.role) state.role = claims.active === true ? claims.role : "none";
    else state.role = state.staff && state.staff.active !== false ? (state.staff.role || "none") : "none";
    return state;
  }

  function num(field, value) {
    return FB_NUMERIC.has(field) && value !== "" && !isNaN(Number(value)) ? Number(value) : value;
  }

  function parseSelect(select) {
    const rels = [];
    const re = /([a-z_]+)\s*\(([^)]*)\)/gi;
    let m;
    while ((m = re.exec(select || ""))) rels.push({ rel: m[1], fields: m[2].split(",").map((s) => s.trim()).filter(Boolean) });
    return rels;
  }

  async function docById(name, id) {
    const col = pathOf(name);
    if (!cache.has(col)) cache.set(col, new Map());
    const box = cache.get(col);
    if (box.has(id)) return box.get(id);
    const snap = await mods.fs.getDoc(mods.fs.doc(db, col, id));
    const row = snap.exists() ? { id: snap.id, ...snap.data() } : null;
    box.set(id, row);
    return row;
  }

  // Firestore has no joins, so the embedded relations the screens ask for
  // (bookings?select=...,guests(full_name)) are resolved here by foreign key.
  async function expand(rows, select) {
    const rels = parseSelect(select);
    if (!rels.length) return rows;
    for (const { rel, fields } of rels) {
      const fk = FB_REL_FK[rel] || `${rel.replace(/s$/, "")}_id`;
      const ids = [...new Set(rows.map((r) => r[fk]).filter(Boolean))];
      const found = new Map();
      for (const id of ids) {
        try { found.set(id, await docById(rel, id)); } catch (e) { found.set(id, null); }
      }
      rows.forEach((r) => {
        const doc = r[fk] ? found.get(r[fk]) : null;
        if (!doc) { r[rel] = null; return; }
        const slim = {};
        fields.forEach((f) => { slim[f] = doc[f]; });
        r[rel] = slim;
      });
    }
    return rows;
  }

  // A small query-shaped front over Firestore, so the screens keep writing
  // api("bookings?select=...&order=created_at.desc&limit=200") and api("rooms?id=eq.7", {method:"PATCH"}).
  async function api(path, opts = {}) {
    // A restored session must know its hotel before the first read, otherwise the
    // path would be the old flat one and the rules would refuse it.
    if (!claims && auth && auth.currentUser) await refreshClaims();

    if (!db) throw new Error("Firebase is not ready yet.");
    const method = (opts.method || "GET").toUpperCase();
    const [table, qs] = String(path).split("?");
    const params = new URLSearchParams(qs || "");
    const col = pathOf(table);
    const body = opts.body || null;

    try {
      if (method === "GET") {
        const select = params.get("select") || "*";
        const limit = Number(params.get("limit") || 0) || 1000;
        const order = params.get("order");
        const filters = [];
        for (const [field, raw] of params.entries()) {
          if (["select", "order", "limit", "on_conflict", "offset"].includes(field)) continue;
          const m = /^(eq|neq|lt|lte|gt|gte)\.(.*)$/.exec(raw);
          if (m) filters.push({ field, op: m[1], value: m[2] });
        }
        const byId = filters.find((f) => f.field === "id" && f.op === "eq");
        if (byId) {
          const snap = await mods.fs.getDoc(mods.fs.doc(db, col, byId.value));
          if (!snap.exists()) return [];
          const row = { id: snap.id, ...snap.data() };
          if (table === "staff" && !row.user_id) row.user_id = row.id;
          return expand([row], select);
        }
        const ops = { eq: "==", neq: "!=", lt: "<", lte: "<=", gt: ">", gte: ">=" };
        const clauses = filters.map((f) => mods.fs.where(f.field, ops[f.op], num(f.field, f.value)));
        if (order) {
          const [field, dir] = order.split(".");
          clauses.push(mods.fs.orderBy(field, dir === "desc" ? "desc" : "asc"));
        }
        clauses.push(mods.fs.limit(limit));
        const snap = await mods.fs.getDocs(mods.fs.query(mods.fs.collection(db, col), ...clauses));
        let rows = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
        if (table === "staff") rows.forEach((r) => { if (!r.user_id) r.user_id = r.id; });
        // A setting can be stored as {key, value} or as a document named after the
        // setting itself ({value}), so the key falls back to the document id.
        if (table === "settings") rows.forEach((r) => { if (!r.key) r.key = r.id; });
        return await expand(rows, select);
      }

      if (method === "POST") {
        if (table === "invites" && body && body.email) {
          const id = String(body.email).trim().toLowerCase();
          await mods.fs.setDoc(mods.fs.doc(db, col, id), { ...body, email: id, created_at: new Date().toISOString() }, { merge: true });
          return [{ id, ...body }];
        }
        if (table === "settings" && body && body.key) {
          // Settings are keyed by their name, which is what on_conflict=key meant.
          await mods.fs.setDoc(mods.fs.doc(db, col, String(body.key)), { ...body, updated_at: new Date().toISOString() }, { merge: true });
          return [{ ...body }];
        }
        const now = new Date().toISOString();
        const payload = { created_at: now, ...body };
        const ref = await mods.fs.addDoc(mods.fs.collection(db, col), payload);
        return [{ id: ref.id, ...payload }];
      }

      if (method === "PATCH") {
        const byId = [...params.entries()].find(([f, v]) => f === "id" && /^eq\./.test(v));
        if (!byId) throw new Error("Updates need id=eq.<id>.");
        const id = byId[1].slice(3);
        const payload = { ...body, updated_at: new Date().toISOString() };
        await mods.fs.updateDoc(mods.fs.doc(db, col, id), payload);
        return null;
      }

      if (method === "DELETE") {
        const byId = [...params.entries()].find(([f, v]) => f === "id" && /^eq\./.test(v));
        if (!byId) throw new Error("Deletes need id=eq.<id>.");
        await mods.fs.deleteDoc(mods.fs.doc(db, col, byId[1].slice(3)));
        return null;
      }
      throw new Error(`Unsupported method ${method}.`);
    } catch (err) {
      throw friendly(err);
    }
  }

  return {
    init, ready, onChange, signIn, signUp, googleSignIn, finishRedirect, resetPassword, signOut, loadRole, ensureStaff, sessionUser, api,
    call, uploadLogo, refreshClaims, tenantId, pathOf,
    state,
    get auth() { return auth; },
    get db() { return db; },
    get claims() { return claims || {}; },
    tables: FB_TABLES,
  };
})();
