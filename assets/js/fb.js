// Derycode Hotel · Firebase data layer
// Loaded as a module. Exposes window.FB with the same shape the screens need,
// so views.js can move off Supabase without changing how it thinks.
const SDK = "https://www.gstatic.com/firebasejs/10.12.2";

let app, auth, db, api;
const state = { uid: null, email: null, role: "none", staff: null };

async function init() {
  const cfg = window.HOTEL_FB || {};
  if (!cfg.apiKey) throw new Error("No Firebase config found.");
  const [appMod, authMod, fsMod] = await Promise.all([
    import(`${SDK}/firebase-app.js`),
    import(`${SDK}/firebase-auth.js`),
    import(`${SDK}/firebase-firestore.js`),
  ]);
  app = appMod.initializeApp(cfg);
  auth = authMod.getAuth(app);
  db = fsMod.getFirestore(app);
  api = { authMod, fsMod };
  window.FB = { init, signIn, signOut, onChange, loadRole, list, get, create, update, remove, state, db, auth };
  return window.FB;
}

function onChange(fn) { return api.authMod.onAuthStateChanged(auth, fn); }

async function signIn(email, password) {
  const cred = await api.authMod.signInWithEmailAndPassword(auth, email, password);
  await loadRole();
  return cred.user;
}

async function signOut() { await api.authMod.signOut(auth); state.role = "none"; state.staff = null; }

// The role lives in staff/{uid}. Rules read the same document, so the page and
// the database always agree.
async function loadRole() {
  const user = auth.currentUser;
  state.uid = user ? user.uid : null;
  state.email = user ? user.email : null;
  if (!user) { state.role = "none"; state.staff = null; return state; }
  const snap = await api.fsMod.getDoc(api.fsMod.doc(db, "staff", user.uid));
  state.staff = snap.exists() ? { id: snap.id, ...snap.data() } : null;
  state.role = state.staff && state.staff.active !== false ? (state.staff.role || "none") : "none";
  return state;
}

const canManage = () => state.role === "ceo" || state.role === "manager";
const canDeleteTx = () => state.role === "ceo";

async function list(col, { where = [], order = null, limit = 500 } = {}) {
  const q = [];
  where.forEach(([field, op, value]) => q.push(api.fsMod.where(field, op, value)));
  if (order) q.push(api.fsMod.orderBy(order[0], order[1] || "asc"));
  q.push(api.fsMod.limit(limit));
  const snap = await api.fsMod.getDocs(api.fsMod.query(api.fsMod.collection(db, col), ...q));
  return snap.docs.map((d) => ({ id: d.id, ...d.data() }));
}

async function get(col, id) {
  const snap = await api.fsMod.getDoc(api.fsMod.doc(db, col, id));
  return snap.exists() ? { id: snap.id, ...snap.data() } : null;
}

async function create(col, data) {
  const ref = await api.fsMod.addDoc(api.fsMod.collection(db, col), { ...data, createdAt: api.fsMod.serverTimestamp() });
  return ref.id;
}

async function update(col, id, patch) {
  await api.fsMod.updateDoc(api.fsMod.doc(db, col, id), { ...patch, updatedAt: api.fsMod.serverTimestamp() });
}

async function remove(col, id) {
  if (!canDeleteTx()) throw new Error("Only the CEO can delete a record.");
  await api.fsMod.deleteDoc(api.fsMod.doc(db, col, id));
}

window.FB = { init, signIn, signOut, onChange, loadRole, list, get, create, update, remove, state, canManage, canDeleteTx };
export { init, signIn, signOut, onChange, loadRole, list, get, create, update, remove, state, canManage, canDeleteTx };
