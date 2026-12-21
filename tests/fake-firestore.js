// Minimal in-memory Firestore stand-in, enough to run the transactional
// functions end to end and prove they behave.
const store = new Map(); // path -> data
let seq = 0;
const mkId = () => 'id' + (++seq);

function docRef(path) {
  return {
    id: path.split('/').pop(), path,
    get: () => Promise.resolve(snap(path)),
    set: (data, opts) => { store.set(path, opts && opts.merge ? { ...(store.get(path) || {}), ...data } : data); return Promise.resolve(); },
    update: (data) => { store.set(path, { ...(store.get(path) || {}), ...data }); return Promise.resolve(); },
    delete: () => { store.delete(path); return Promise.resolve(); },
  };
}

function snap(path) {
  return {
    id: path.split('/').pop(),
    ref: docRef(path),
    exists: store.has(path),
    data: () => (store.has(path) ? { ...store.get(path) } : undefined),
  };
}

function query(path, filters) {
  return {
    _kind: 'query', path, filters,
    where(f, op, v) { return query(path, filters.concat([[f, op, v]])); },
    limit() { return this; },
    get() { return Promise.resolve(runQuery(this)); },
  };
}

function runQuery(q) {
  const rows = [...store.entries()]
    .filter(([p]) => p.startsWith(q.path + '/') && p.split('/').length === q.path.split('/').length + 1)
    .map(([p, d]) => ({ ...snap(p), data: () => ({ ...d }) }));
  const hit = rows.filter((r) => q.filters.every(([f, op, v]) => {
    const val = r.data()[f];
    if (op === '==') return val === v;
    if (op === '<') return String(val) < String(v);
    if (op === 'in') return v.includes(val);
    return true;
  }));
  return { size: hit.length, docs: hit, forEach: (fn) => hit.forEach(fn) };
}

const db = {
  doc: (path) => docRef(path),
  collection: (path) => ({
    doc: (id) => db.doc(`${path}/${id || mkId()}`),
    where: (f, op, v) => query(path, [[f, op, v]]),
    limit: () => query(path, []),
    get: () => Promise.resolve(runQuery(query(path, []))),
    add: (data) => { const id = mkId(); store.set(`${path}/${id}`, data); return Promise.resolve({ id }); },
  }),
  runTransaction: async (fn) => {
    const writes = [];
    const tx = {
      get: (target) => (target && target._kind === 'query' ? Promise.resolve(runQuery(target)) : Promise.resolve(snap(target.path))),
      set: (ref, data, opts) => writes.push(() => ref.set(data, opts)),
      update: (ref, data) => writes.push(() => ref.update(data)),
      delete: (ref) => writes.push(() => ref.delete()),
    };
    const out = await fn(tx);
    writes.forEach((w) => w());
    return out;
  },
};

const callable = (handler) => async (data, context) => handler(data, context);
const PLANS = require('../functions/lib/plans').PLANS;
const ops = require('../functions/ops')({ callable, db, PLANS, DEFAULT_PLAN: 'starter', functions: { https: { HttpsError: class HttpsError extends Error { constructor(code, message) { super(message); this.code = code; } } } } });
module.exports = { ops, store, db, ctx: { auth: { uid: 'u1', token: { hotelId: 'h1', active: true, status: 'active', email: 'desk@hotel.ug' } } } };
