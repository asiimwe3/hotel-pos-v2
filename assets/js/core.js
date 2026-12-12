// Derycode Hotel v2 — core: session, data access, formatting, boot.
// Talks to Supabase REST in the `hotel` schema. No build step, no framework.
const CFG = window.HOTEL_SB || {};
const SCHEMA = "hotel";
const MODE = document.body.dataset.mode || "desk";
// One session per console, so three dashboards can stay signed in side by side
// on the same machine, and a manager signing in never disturbs the front desk.
const OUTLET = document.body.dataset.outlet || "";
const SESSION_KEY = `dery.hotel.v2.${MODE}${OUTLET ? "." + OUTLET : ""}`;

let session = JSON.parse(localStorage.getItem(SESSION_KEY) || "null");
const state = { rooms: [], bookings: [], guests: [], payments: [], staff: [], settings: {}, role: "none", me: null };

const $ = (id) => document.getElementById(id);
const money = (n) => `${state.settings.currency || "UGX"} ${Number(n || 0).toLocaleString()}`;
const today = () => new Date().toISOString().slice(0, 10);
const esc = (s) => String(s == null ? "" : s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const ref = (p) => `${p}-${Date.now()}-${Math.random().toString(36).slice(2, 8).toUpperCase()}`;
const dayKey = (v) => (v || "").slice(0, 10);
const sum = (rows, fn) => rows.reduce((a, r) => a + Number(fn(r) || 0), 0);

function headers(extra = {}) {
  const h = { apikey: CFG.key, "Accept-Profile": SCHEMA, "Content-Profile": SCHEMA, "Content-Type": "application/json", ...extra };
  if (session && session.access_token) h.Authorization = `Bearer ${session.access_token}`;
  return h;
}

async function refreshSession() {
  if (!session || !session.refresh_token) return false;
  const res = await fetch(`${CFG.url}/auth/v1/token?grant_type=refresh_token`, {
    method: "POST", headers: { apikey: CFG.key, "Content-Type": "application/json" },
    body: JSON.stringify({ refresh_token: session.refresh_token }),
  });
  if (!res.ok) return false;
  session = await res.json();
  localStorage.setItem(SESSION_KEY, JSON.stringify(session));
  return true;
}

async function api(path, opts = {}, retried = false) {
  const res = await fetch(`${CFG.url}/rest/v1/${path}`, {
    method: opts.method || "GET", headers: headers(opts.headers),
    body: opts.body ? JSON.stringify(opts.body) : undefined,
  });
  if (res.status === 401 && !retried) {
    if (await refreshSession()) return api(path, opts, true);
    signOut();
    throw new Error("Session expired. Sign in again.");
  }
  if (!res.ok) {
    const text = await res.text();
    let msg = text;
    try { const j = JSON.parse(text); msg = j.message || j.hint || text; } catch (e) {}
    throw new Error(msg || `Request failed (${res.status})`);
  }
  const text = await res.text();
  return text ? JSON.parse(text) : null;
}

async function signIn(email, password) {
  const res = await fetch(`${CFG.url}/auth/v1/token?grant_type=password`, {
    method: "POST", headers: { apikey: CFG.key, "Content-Type": "application/json" },
    body: JSON.stringify({ email, password }),
  });
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(body.error_description || body.msg || "Sign in failed.");
  session = body;
  localStorage.setItem(SESSION_KEY, JSON.stringify(session));
}

function signOut() {
  session = null;
  localStorage.removeItem(SESSION_KEY);
  if ($("app")) $("app").hidden = true;
  if ($("login")) $("login").hidden = false;
  if ($("denied")) $("denied").hidden = true;
}

// Lists used to be ordered by random UUID with a hard 500 row limit, so past
// 500 rows the console showed old records. These page by created_at instead.
async function apiByTime(path, pageSize = 1000, max = 5000) {
  const sep = path.includes("?") ? "&" : "?";
  const out = [];
  let cursor = null;
  while (out.length < max) {
    const q = `${path}${sep}order=created_at.desc.nullslast&limit=${pageSize}` +
      (cursor ? `&created_at=lt.${encodeURIComponent(cursor)}` : "");
    const rows = await api(q);
    if (!Array.isArray(rows) || !rows.length) break;
    out.push(...rows);
    if (rows.length < pageSize) break;
    cursor = rows[rows.length - 1].created_at;
    if (!cursor) break;
  }
  return out;
}

async function loadData() {
  const [rooms, bookings, guests, payments, settings, staff] = await Promise.all([
    api("rooms?select=id,room_number,status,cleaning_status,notes,room_type_id,room_types(name,base_rate)&order=room_number"),
    apiByTime("bookings?select=id,booking_ref,guest_id,room_id,arrival_date,departure_date,status,rate,deposit,created_at,guests(full_name,phone),rooms(room_number)"),
    apiByTime("guests?select=id,guest_ref,full_name,phone,email,nationality,id_number,created_at"),
    apiByTime("payments?select=id,receipt_number,booking_id,guest_id,amount,method,kind,status,created_at,bookings(booking_ref),guests(full_name)"),
    api("settings?select=key,value"),
    api("staff?select=id,user_id,email,full_name,role,active&order=role"),
  ]);
  Object.assign(state, { rooms: rooms || [], bookings: bookings || [], guests: guests || [], payments: payments || [], staff: staff || [], settings: {} });
  (settings || []).forEach((r) => { state.settings[r.key] = r.value; });
  state.me = state.staff.find((s) => s.user_id && session.user && s.user_id === session.user.id) || null;
  state.role = state.me && state.me.active ? state.me.role : "none";
  if ($("hotel-name")) $("hotel-name").textContent = state.settings.hotel_name || "Derycode Hotel";
  if ($("sync-pill")) { $("sync-pill").textContent = "live"; $("sync-pill").classList.add("live"); }
  if (window.POS) { try { await POS.load(); } catch (e) { console.error(e); } }
}

const paidFor = (id) => sum(state.payments.filter((p) => p.booking_id === id && p.status === "Completed"), (p) => p.amount);
const balanceOf = (b) => Number(b.rate || 0) - paidFor(b.id);
const inHouse = () => state.bookings.filter((b) => b.status === "Checked In");
const canManage = () => state.role === "ceo" || state.role === "manager";
const isCeo = () => state.role === "ceo";
// Deleting or voiding a transaction is the CEO's right alone. The manager
// runs the hotel and its settings but cannot destroy the books.
const canDeleteTx = () => state.role === "ceo";

function metrics() {
  const t = today(), m = t.slice(0, 7);
  const done = state.payments.filter((p) => p.status === "Completed");
  const month = done.filter((p) => dayKey(p.created_at).slice(0, 7) === m);
  const open = state.bookings.filter((b) => !["Cancelled", "Checked Out"].includes(b.status));
  const occupied = inHouse();
  const adr = occupied.length ? sum(occupied, (b) => b.rate) / occupied.length : 0;
  const byMethod = {};
  month.forEach((p) => { byMethod[p.method] = (byMethod[p.method] || 0) + Number(p.amount || 0); });
  const byKind = {};
  done.filter((p) => dayKey(p.created_at) === t).forEach((p) => { byKind[p.kind] = (byKind[p.kind] || 0) + Number(p.amount || 0); });
  return {
    rooms: state.rooms.length, occupied: occupied.length,
    occupancy: state.rooms.length ? Math.round((occupied.length / state.rooms.length) * 100) : 0,
    arrivals: state.bookings.filter((b) => b.status === "Confirmed" && b.arrival_date === t).length,
    departures: state.bookings.filter((b) => b.status === "Checked In" && b.departure_date === t).length,
    cashToday: sum(done.filter((p) => dayKey(p.created_at) === t), (p) => p.amount),
    monthRevenue: sum(month, (p) => p.amount),
    outstanding: sum(open, (b) => Math.max(0, balanceOf(b))),
    adr, revpar: state.rooms.length ? (adr * occupied.length) / state.rooms.length : 0,
    guests: state.guests.length, dirty: state.rooms.filter((r) => r.cleaning_status === "Dirty").length,
    byMethod, byKind, openBookings: open.length, monthPayments: month,
  };
}

const kpiGrid = (pairs) => `<div class="kpis">${pairs.map(([k, v]) => `<div class="kpi"><span>${esc(k)}</span><strong>${esc(v)}</strong></div>`).join("")}</div>`;
const table = (cols, rows, empty) => `<div class="table-wrap"><table><thead><tr>${cols.map((c) => `<th class="${c.num ? "num" : ""}">${esc(c.label)}</th>`).join("")}</tr></thead><tbody>${rows.length ? rows.join("") : `<tr><td colspan="${cols.length}" class="empty">${esc(empty)}</td></tr>`}</tbody></table></div>`;

function applyRole() {
  const label = { ceo: "CEO and directors", manager: "Manager", receptionist: "Reception desk" }[state.role];
  const who = state.me && state.me.full_name ? state.me.full_name + " · " : "";
  if ($("who")) $("who").textContent = state.role === "none" ? `${session && session.user ? session.user.email : ""} · no hotel role assigned` : `${who}${label}`;
  const allowed = MODE === "admin" ? isCeo() : MODE === "manager" ? canManage() : state.role !== "none";
  if (!allowed) {
    $("app").hidden = true;
    if ($("denied")) {
      $("denied").hidden = false;
      $("denied-msg").textContent = state.role === "none"
        ? "This account has no hotel role yet. Ask the CEO to give it one."
        : MODE === "admin" ? `The directors console is for the CEO and directors only. You are signed in as ${label}.`
        : `The manager console is for the manager and the CEO. You are signed in as ${label}.`;
    }
    return false;
  }
  return true;
}

async function boot() {
  if (!session) { $("login").hidden = false; return; }
  $("login").hidden = true;
  try {
    await loadData();
    if (!applyRole()) return;
    $("app").hidden = false;
    if (window.renderConsole) renderConsole();
  } catch (err) {
    $("app").hidden = true; $("login").hidden = false;
    if ($("login-error")) $("login-error").textContent = err.message;
  }
}

document.addEventListener("DOMContentLoaded", () => {
  const form = $("login-form");
  if (form) form.addEventListener("submit", async (e) => {
    e.preventDefault();
    $("login-error").textContent = "";
    try { await signIn($("email").value.trim(), $("password").value); await boot(); }
    catch (err) { $("login-error").textContent = err.message; }
  });
  ["signout", "denied-out"].forEach((id) => { const el = $(id); if (el) el.addEventListener("click", signOut); });
  boot();
});
