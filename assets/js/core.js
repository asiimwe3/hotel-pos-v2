// Derycode Hotel v2 — core: session, data access, formatting, boot.
// Talks to Firebase (Auth + Firestore) through assets/js/fb.js. No build step, no framework.
const MODE = document.body.dataset.mode || "desk";
// One session per console, so three dashboards can stay signed in side by side
// on the same machine, and a manager signing in never disturbs the front desk.
const OUTLET = document.body.dataset.outlet || "";
const SESSION_KEY = `dery.hotel.v2.${MODE}${OUTLET ? "." + OUTLET : ""}`;
// Each console gets its own Firebase app instance, and therefore its own saved
// sign-in, which is what the per-console session used to do by hand.
const FB_APP = `hotel-${MODE}${OUTLET ? "-" + OUTLET : ""}`;

let session = null;
const state = { rooms: [], bookings: [], guests: [], payments: [], staff: [], invites: [], settings: {}, role: "none", me: null };

const $ = (id) => document.getElementById(id);
// Money follows the hotel's own formatting, set in the settings centre.
const money = (n) => {
  const st = state.settings || {};
  const sym = st.currency_symbol || st.currency || "UGX";
  const dec = Number(st.currency_decimals || 0) === 2 ? 2 : 0;
  const sep = st.thousands_separator === "." ? "." : st.thousands_separator === " " ? " " : ",";
  const v = Number(n || 0);
  const fixed = Math.abs(v).toFixed(dec);
  const [whole, frac] = fixed.split(".");
  const grouped = whole.replace(/\B(?=(\d{3})+(?!\d))/g, sep);
  return `${v < 0 ? "-" : ""}${sym} ${grouped}${frac ? "." + frac : ""}`;
};
// A hotel's day is the hotel's own day. Uganda runs on UTC+3, so a UTC "today"
// is still yesterday for the first three hours after midnight, which is exactly
// when the night audit and the late check-outs happen. The zone comes from the
// settings centre and falls back to Kampala.
const hotelTz = () => (state.settings && state.settings.timezone) || "Africa/Kampala";
const localDate = (when) => {
  const d = when ? new Date(when) : new Date();
  try {
    return new Intl.DateTimeFormat("en-CA", { timeZone: hotelTz(), year: "numeric", month: "2-digit", day: "2-digit" }).format(d);
  } catch (e) {
    return d.toISOString().slice(0, 10);
  }
};
const today = () => localDate();
const esc = (s) => String(s == null ? "" : s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const ref = (p) => `${p}-${Date.now()}-${Math.random().toString(36).slice(2, 8).toUpperCase()}`;
const dayKey = (v) => (v || "").slice(0, 10);
const sum = (rows, fn) => rows.reduce((a, r) => a + Number(fn(r) || 0), 0);

// Every read and write goes through the Firebase layer in fb.js, which the
// page loads first. The call shape is unchanged, so the screens did not move.
const api = (path, opts) => FB.api(path, opts);

async function signIn(email, password) {
  await FB.init(FB_APP);
  await FB.signIn(email, password);
  session = { user: FB.sessionUser() };
  localStorage.removeItem(SESSION_KEY);
}

async function signUp(fullName, email, password) {
  await FB.init(FB_APP);
  await FB.signUp(email, password, fullName);
  session = { user: FB.sessionUser() };
}

async function signInWithGoogle() {
  await FB.init(FB_APP);
  const user = await FB.googleSignIn();
  // null means the browser sent the whole page to Google instead of a popup,
  // so there is nothing to boot yet: we land back here signed in.
  if (!user) return null;
  session = { user: FB.sessionUser() };
  return user;
}

async function sendResetLink(email) {
  await FB.init(FB_APP);
  return FB.resetPassword(email);
}

function signOut() {
  session = null;
  localStorage.removeItem(SESSION_KEY);
  if (window.FB) FB.signOut();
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

// A member of staff with no role yet is refused every read by the rules. That
// is correct, but it must not surface as a crash: the console needs to load far
// enough to say "you are waiting for a role" and name the reason.
const permitted = (call, fallback) => call.catch((err) => {
  if (/role does not allow|permission|insufficient/i.test(String(err && err.message))) return fallback;
  throw err;
});

async function loadData() {
  const [rooms, bookings, guests, payments, settings, staff, invites, stockItems, stockCategories, suppliers, stockMoves, purchaseOrders] = await Promise.all([
    permitted(api("rooms?select=id,room_number,status,cleaning_status,notes,room_type_id,room_types(name,base_rate)&order=room_number"), []),
    permitted(apiByTime("bookings?select=id,booking_ref,guest_id,room_id,arrival_date,departure_date,status,rate,deposit,created_at,guests(full_name,phone),rooms(room_number)"), []),
    permitted(apiByTime("guests?select=id,guest_ref,full_name,phone,email,nationality,id_number,created_at"), []),
    permitted(apiByTime("payments?select=id,receipt_number,booking_id,guest_id,amount,method,kind,status,created_at,bookings(booking_ref),guests(full_name)"), []),
    permitted(api("settings?select=key,value"), []),
    permitted(api("staff?select=id,user_id,email,full_name,role,active&order=role"), []),
    permitted(api("invites?select=*"), []),
    permitted(api("stockItems?select=*&order=name"), []),
    permitted(api("stockCategories?select=*&order=sort_order"), []),
    permitted(api("suppliers?select=*&order=name"), []),
    permitted(apiByTime("stockMoves?select=*"), []),
    permitted(apiByTime("purchaseOrders?select=*"), []),
  ]);
  Object.assign(state, { rooms: rooms || [], bookings: bookings || [], guests: guests || [], payments: payments || [], staff: staff || [], invites: invites || [], stockItems: stockItems || [], stockCategories: stockCategories || [], suppliers: suppliers || [], stockMoves: stockMoves || [], purchaseOrders: purchaseOrders || [], settings: {} });
  (settings || []).forEach((r) => { state.settings[r.key] = r.value; });
  state.me = state.staff.find((s) => s.user_id && session.user && s.user_id === session.user.id) || null;
  state.role = state.me && state.me.active ? state.me.role : "none";
  if ($("hotel-name")) $("hotel-name").textContent = state.settings.hotel_name || "Derycode Hotel";
  if ($("sync-pill")) { $("sync-pill").textContent = "live"; $("sync-pill").classList.add("live"); }
  if (window.POS) { try { await POS.load(); } catch (e) { console.error(e); } }
}

// A console must still work while the newest server functions are on their way
// to Firebase. callFn() prefers the transactional function and falls back to the
// older write path only when that function is genuinely not deployed, saying so
// on screen. A permission or validation error is never swallowed.
async function callFn(name, data, fallback) {
  try {
    return await FB.call(name, data);
  } catch (err) {
    const msg = String((err && err.message) || "");
    const missing = /internal|unavailable|not-?found|not deployed|unknown function|does not exist/i.test(msg);
    if (missing && typeof fallback === "function") {
      if (window.SHELL && SHELL.showCompatNotice) SHELL.showCompatNotice();
      return fallback();
    }
    throw err;
  }
}

// Tax lives in settings, so one hotel's rate can never leak into another's books.
const taxRate = () => Number(state.settings.tax_rate || 0) / 100;
const serviceRate = () => Number(state.settings.service_charge || 0) / 100;
// Totals can be rounded to the nearest hundred or thousand, per settings.
function roundMoney(v) {
  const mode = state.settings.rounding || "none";
  if (mode === "nearest100") return Math.round(v / 100) * 100;
  if (mode === "nearest1000") return Math.round(v / 1000) * 1000;
  return v;
}
// Which roles may do a thing, from the permission matrix in settings.
const canDo = (cap) => {
  const role = state.role === "ceo" ? "owner" : state.role;
  const raw = state.settings["perm_" + cap];
  const list = String(raw || "").split(",").map((x) => x.trim()).filter(Boolean);
  if (!list.length) return canManage();
  return list.includes(role);
};
// Methods the desk may take, in the order the hotel listed them.
const paymentMethods = () => String(state.settings.payment_methods || "Cash,MTN Mobile Money,Airtel Money,Bank transfer,Debit card,Credit card")
  .split(",").map((x) => x.trim()).filter(Boolean);
const taxInclusive = () => String(state.settings.tax_inclusive).toLowerCase() === "true";
const taxLabel = () => state.settings.tax_label || "VAT";
// A quoted charge either has the tax inside it or has the tax added. One
// function does it, so the rack, the folio, the receipts and the exports agree.
// A charge is a room rate or a bill, plus the service charge, plus tax. One
// function does it so the rack, the folio, receipts and exports cannot disagree.
function splitTax(amount) {
  const base = Number(amount || 0), r = taxRate(), svc = serviceRate();
  const service = base * svc;
  if (!r) return { net: base, service, tax: 0, gross: roundMoney(base + service) };
  if (taxInclusive()) {
    const withService = base + service;
    const netOfAll = withService / (1 + r);
    return { net: netOfAll - service, service, tax: withService - netOfAll, gross: roundMoney(withService) };
  }
  const tax = (base + service) * r;
  return { net: base, service, tax, gross: roundMoney(base + service + tax) };
}
// The other direction: the tax sitting inside money that was handed over.
// The tax inside money that was handed over. A completed payment carries the
// rate it was recorded with, so an old receipt never changes when the rate does.
function splitGross(gross, snapshot) {
  const g = Number(gross || 0);
  const snap = snapshot || {};
  const r = snap.tax_rate !== undefined && snap.tax_rate !== null && snap.tax_rate !== ""
    ? Number(snap.tax_rate) / 100
    : taxRate();
  if (!r) return { net: g, service: 0, tax: 0, gross: g };
  const net = g / (1 + r);
  return { net, service: 0, tax: g - net, gross: g };
}
const paidFor = (id) => sum(state.payments.filter((p) => p.booking_id === id && p.status === "Completed"), (p) => p.amount);
// A till bill charged to a room is a charge, not a payment. Keeping the two
// apart is what stops the books showing cash nobody handed over.
const chargedFor = (id) => sum(state.payments.filter((p) => p.booking_id === id && p.status === "Charged"), (p) => p.amount);
const totalFor = (b) => splitTax(b.rate).gross + chargedFor(b.id);
const balanceOf = (b) => totalFor(b) - paidFor(b.id);
const inHouse = () => state.bookings.filter((b) => b.status === "Checked In");
// ceo and manager are the old names kept for the single-hotel consoles; owner
// is the SaaS name for the person who pays for the hotel; platform is DeryCode.
const canManage = () => ["owner", "ceo", "manager"].includes(state.role);
const isCeo = () => state.role === "ceo" || state.role === "owner";
const isPlatform = () => state.role === "platform" || (window.FB && FB.claims && FB.claims.platform === true);
const licenceStatus = () => (window.FB && FB.claims && FB.claims.status) || "active";
const licenceLive = () => ["active", "trialing", "past_due", "none"].includes(licenceStatus());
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
  const label = { owner: "Hotel owner", ceo: "CEO and directors", manager: "Manager", receptionist: "Reception desk", platform: "Platform" }[state.role];
  const who = state.me && state.me.full_name ? state.me.full_name + " · " : "";
  if ($("who")) $("who").textContent = state.role === "none" ? `${session && session.user ? session.user.email : ""} · no hotel role assigned` : `${who}${label}`;
  const allowed = MODE === "admin" ? (isCeo() || isPlatform())
    : MODE === "manager" ? (canManage() || isPlatform())
    : state.role !== "none";
  if (!allowed) {
    $("app").hidden = true;
    if ($("denied")) {
      $("denied").hidden = false;
      // Say which of the three things is actually wrong. A blank refusal leaves
      // whoever is setting the hotel up with nothing to check.
      const who = session && session.user ? session.user.email : "unknown";
      const uid = session && session.user ? session.user.id : "unknown";
      $("denied-msg").textContent = state.role === "none"
        ? (!state.me
            ? `No staff record and no invitation for ${who}. Ask the CEO to invite this exact address, then sign in again.`
            : state.me.active === false
              ? `The staff record for ${who} exists, but active is not true. Open it and set active to boolean true.`
              : `The staff record for ${who} has role "${state.me.role}". Set role to ceo, manager or receptionist.`)
        : MODE === "admin" ? `The directors console is for the CEO and directors only. You are signed in as ${label}.`
        : `The manager console is for the manager and the CEO. You are signed in as ${label}.`;
    }
    return false;
  }
  return true;
}

// Everything a console shows belongs to the hotel this account is attached to.
// The name and the licence come from the tenant, not from the page.
function paintTenant() {
  const claims = (window.FB && FB.state && FB.state.claims) || {};
  const name = state.settings.hotel_name || "Derycode Hotel";
  if (document.title.indexOf("Derycode Hotel") === 0) document.title = name + document.title.slice("Derycode Hotel".length);
  const brand = document.querySelector("[data-hotel-name]");
  if (brand) brand.textContent = name;
  const status = claims.status || "active";
  if (["active", "trialing", "past_due"].indexOf(status) === -1) {
    const bar = document.createElement("div");
    bar.id = "licence-banner";
    bar.style.cssText = "background:#fdecea;color:#8a1c1c;padding:10px 16px;font:600 13px system-ui;text-align:center";
    bar.textContent = "This hotel's subscription is " + status + ". Changes are blocked until it is renewed.";
    document.body.prepend(bar);
  }
}

async function boot() {
  await FB.init(FB_APP);
  try { await FB.finishRedirect(); } catch (err) { if ($("login-error")) $("login-error").textContent = err.message; }
  const user = await FB.ready();
  if (!user) { $("login").hidden = false; return; }
  session = { user: FB.sessionUser() };
  $("login").hidden = true;
  if (!licenceLive()) {
    $("app").hidden = true;
    if ($("denied")) {
      $("denied").hidden = false;
      $("denied-msg").textContent = licenceStatus() === "cancelled"
        ? "This hotel's licence was cancelled. The owner can renew it on the billing screen; nothing has been deleted."
        : "This hotel's licence has lapsed, so the books are locked for now. The owner can renew it on the billing screen; nothing has been deleted.";
    }
    return;
  }
  try {
    await loadData();
    paintTenant();
    if (!applyRole()) return;
    $("app").hidden = false;
    if (window.show && typeof view !== "undefined") show(view);
    else if (window.renderConsole) renderConsole();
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

  // Google sign-in, from the sign-in card and from the sign-up card. boot()
  // decides which console the account may open.
  ["google-signin", "google-signup"].forEach((id) => {
    const googleBtn = $(id);
    if (!googleBtn) return;
    googleBtn.addEventListener("click", async () => {
      const onSignup = $("signup") && !$("signup").hidden;
      const errBox = onSignup ? $("signup-error") : $("login-error");
      if (errBox) errBox.textContent = "";
      if ($("login-note")) $("login-note").textContent = "";
      googleBtn.disabled = true;
      try {
        const user = await signInWithGoogle();
        if (user) await boot();
      } catch (err) {
        if (errBox) errBox.textContent = err.message;
      } finally {
        googleBtn.disabled = false;
      }
    });
  });

  // Password reset. The email box is the address to send to, so nobody has to
  // type it twice.
  const forgot = $("forgot-password");
  if (forgot) forgot.addEventListener("click", async () => {
    $("login-error").textContent = "";
    if ($("login-note")) $("login-note").textContent = "";
    forgot.disabled = true;
    try {
      const email = $("email").value.trim();
      const sent = await sendResetLink(email);
      if ($("login-note")) $("login-note").textContent = `Reset link sent to ${sent}. Check that inbox, and the spam folder.`;
    } catch (err) {
      $("login-error").textContent = err.message;
    } finally {
      forgot.disabled = false;
    }
  });

  // Staff create their own sign-in here; the role comes later, from the staff list.
  const showSignup = $("show-signup"), showLogin = $("show-login");
  if (showSignup) showSignup.addEventListener("click", () => { $("login").hidden = true; $("signup").hidden = false; });
  if (showLogin) showLogin.addEventListener("click", () => { $("signup").hidden = true; $("login").hidden = false; $("signup-error").textContent = ""; });

  const signupForm = $("signup-form");
  if (signupForm) signupForm.addEventListener("submit", async (e) => {
    e.preventDefault();
    $("signup-error").textContent = "";
    const btn = signupForm.querySelector("button[type=submit]");
    btn.disabled = true;
    try {
      await signUp($("su-name").value.trim(), $("su-email").value.trim(), $("su-password").value);
      $("signup").hidden = true;
      $("app").hidden = true;
      $("denied").hidden = false;
      $("denied-msg").textContent = "Account created. A manager or the CEO gives you a role in the staff list, then sign in again.";
    } catch (err) {
      $("signup-error").textContent = err.message;
    } finally {
      btn.disabled = false;
    }
  });
  boot();
});
