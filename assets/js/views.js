// Derycode Hotel v2 — screens for the three consoles.
const firstTab = document.querySelector(".tab.active") || document.querySelector(".tab");
let view = firstTab && firstTab.dataset && firstTab.dataset.view ? firstTab.dataset.view : "desk";

function show(name) {
  view = name;
  document.querySelectorAll(".tab").forEach((t) => t.classList.toggle("active", t.dataset.view === name));
  document.querySelectorAll(".view").forEach((v) => {
    const on = v.id === `view-${name}`;
    v.hidden = !on;
    // The attribute alone is not enough once a stylesheet sets a display value,
    // so the panel is hidden both ways.
    v.style.display = on ? "" : "none";
  });
  try {
    renderConsole();
  } catch (err) {
    console.error("render " + name, err);
  }
}

function renderConsole() {
  if (view === "stock") { if (window.STOCK) STOCK.render(); return; }
  if (view === "settings") { renderSettings(); return; }
  if (MODE === "pos") { if (window.POS) POS.render(); return; }
  if (MODE === "desk" || MODE === "rooms") {
    if (view === "desk") renderRack();
    if (view === "bookings") renderBookings();
    if (view === "guests") renderGuests();
    if (view === "payments") renderPayments();
  } else if (MODE === "manager") {
    if (view === "dashboard") renderDashboard();
    if (view === "bookings") renderBookings();
    if (view === "guests") renderGuests();
    if (view === "payments") renderPayments();
  } else {
    if (view === "dashboard") renderDashboard();
    if (view === "payments") renderPayments();
    if (view === "staff") renderStaff();
  }
  if (view === "pos" && window.POS && $("pos-body")) POS.render();
  if (window.BOOKS) BOOKS.wireExports();
}

// ── front desk ──────────────────────────────────────────────────────────────
const TILE_CLASS = (r) => {
  if (r.cleaning_status === "Dirty") return "dirty";
  if (r.status === "Occupied" || r.status === "Checked In") return "inhouse";
  if (r.status === "Under Maintenance" || r.status === "Out of Service") return "maint";
  return "ready";
};
const TILE_TAG = (r) => (r.status === "Occupied" || r.status === "Checked In" ? "In house" : r.status === "Under Maintenance" ? "Maintenance" : r.cleaning_status === "Dirty" ? "Dirty" : "Ready");

function renderRack() {
  const m = metrics();
  $("kpis").innerHTML = [
    ["Rooms", m.rooms], ["Occupied", `${m.occupied} (${m.occupancy}%)`], ["Arrivals today", m.arrivals],
    ["Departures today", m.departures], ["Cash today", money(m.cashToday)], ["Outstanding", money(m.outstanding)],
  ].map(([k, v]) => `<div class="kpi"><span>${k}</span><strong>${esc(v)}</strong></div>`).join("");

  $("rack").innerHTML = state.rooms.map((r) => {
    const stay = state.bookings.find((b) => b.room_id === r.id && b.status === "Checked In");
    const due = state.bookings.find((b) => b.room_id === r.id && b.status === "Confirmed" && b.arrival_date <= today());
    const actions = [];
    if (stay) {
      actions.push(`<button class="mini" data-act="checkout" data-id="${r.id}">Check out</button>`);
      actions.push(`<button class="mini ghost" data-act="pay" data-id="${r.id}">Payment</button>`);
    } else if (due) {
      actions.push(`<button class="mini" data-act="checkin" data-id="${r.id}">Check in</button>`);
    } else {
      actions.push(`<button class="mini ghost" data-act="book" data-id="${r.id}">Book</button>`);
    }
    actions.push(`<button class="mini ghost" data-act="house" data-id="${r.id}" data-clean="${r.cleaning_status}">${r.cleaning_status === "Dirty" ? "Mark clean" : "Mark dirty"}</button>`);
    if (state.role === "ceo") actions.push(`<button class="mini ghost" data-act="del-room" data-id="${r.id}">Remove</button>`);
    return `<div class="tile ${TILE_CLASS(r)}">
      <div class="tile-top"><strong>${esc(r.room_number)}</strong><span class="tag">${TILE_TAG(r)}</span></div>
      <p class="muted">${esc(r.room_types ? r.room_types.name : "Room")}${r.room_types ? " · " + money(r.room_types.base_rate) : ""}</p>
      ${stay ? `<p>${esc(stay.guests ? stay.guests.full_name : "Guest")}</p><p class="muted">out ${esc(stay.departure_date)} · due ${money(Math.max(0, balanceOf(stay)))}</p>` : due ? `<p class="muted">Arriving ${esc(due.arrival_date)} · ${esc(due.guests ? due.guests.full_name : "")}</p>` : `<p class="muted">No booking</p>`}
      <div class="tile-actions">${actions.join("")}</div>
    </div>`;
  }).join("") || `<div class="empty">
    <strong>No rooms yet</strong>
    <p>This hotel is empty. Rooms are not created for you: the office that runs the desk adds each room here, and it appears on the rack straight away.</p>
    <button class="primary" data-act="new-room">Add the first room</button>
  </div>`;
}

function renderBookings() {
  const rows = state.bookings.map((b) => `<tr>
    <td><strong>${esc(b.booking_ref)}</strong></td>
    <td>${esc(b.guests ? b.guests.full_name : "")}</td>
    <td>${esc(b.rooms ? b.rooms.room_number : "-")}</td>
    <td>${esc(b.arrival_date)}</td><td>${esc(b.departure_date)}</td>
    <td><span class="tag">${esc(b.status)}</span></td>
    <td class="num">${money(b.rate)}</td><td class="num">${money(Math.max(0, balanceOf(b)))}</td>
    <td>${["Confirmed", "Checked In"].includes(b.status) && ["desk","rooms"].includes(MODE) ? `<button class="mini ghost" data-act="${b.status === "Confirmed" ? "checkin-b" : "checkout-b"}" data-id="${b.id}">${b.status === "Confirmed" ? "Check in" : "Check out"}</button>` : ""}
      <button class="mini ghost" data-act="folio" data-id="${b.id}">Folio</button></td>
  </tr>`);
  $("tbl-bookings").outerHTML = table([
    { label: "Booking" }, { label: "Guest" }, { label: "Room" }, { label: "Arrival" }, { label: "Departure" },
    { label: "Status" }, { label: "Rate", num: true }, { label: "Balance", num: true }, { label: "" },
  ], rows, "No bookings yet.").replace("<div class=\"table-wrap\">", "<div class=\"table-wrap\" id=\"tbl-bookings\">");
}

function renderGuests() {
  const rows = state.guests.map((g) => `<tr><td><strong>${esc(g.full_name)}</strong></td><td>${esc(g.phone || "")}</td><td>${esc(g.email || "")}</td><td>${esc(g.nationality || "")}</td><td class="muted">${esc(g.guest_ref || "")}</td></tr>`);
  $("tbl-guests").outerHTML = table([{ label: "Guest" }, { label: "Phone" }, { label: "Email" }, { label: "Nationality" }, { label: "Reference" }], rows, "No guests yet.")
    .replace('<div class="table-wrap">', '<div class="table-wrap" id="tbl-guests">');
}

function renderPayments() {
  const rows = state.payments.map((p) => `<tr>
    <td><strong>${esc(p.receipt_number)}</strong></td>
    <td>${esc(p.guests ? p.guests.full_name : p.bookings ? p.bookings.booking_ref : "")}</td>
    <td>${esc(p.method)}</td><td><span class="tag">${esc(p.kind)}</span></td>
    <td><span class="tag">${esc(p.status || "Completed")}</span></td>
    <td class="num">${money(p.amount)}</td><td class="muted">${esc(dayKey(p.created_at))}</td>
    <td><button class="mini ghost" data-act="print-payment" data-id="${p.id}">Print</button></td></tr>`);
  $("tbl-payments").outerHTML = table([{ label: "Receipt" }, { label: "Guest" }, { label: "Method" }, { label: "Type" }, { label: "Status" }, { label: "Amount", num: true }, { label: "Date" }, { label: "" }], rows, "No payments recorded yet.")
    .replace('<div class="table-wrap">', '<div class="table-wrap" id="tbl-payments">');
}

// ── manager and directors ───────────────────────────────────────────────────
function renderDashboard() {
  const m = metrics();
  const pairs = [
    ["Revenue this month", money(m.monthRevenue)], ["Cash today", money(m.cashToday)],
    ["Occupancy today", `${m.occupancy}%`], ["ADR", money(Math.round(m.adr))],
    ["RevPAR", money(Math.round(m.revpar))], ["Outstanding", money(m.outstanding)],
    ["Bookings on the books", m.openBookings], ["Guests registered", m.guests],
  ];
  if (m.byKind.Restaurant) pairs.push(["Restaurant today", money(m.byKind.Restaurant)]);
  if (m.byKind.Bar) pairs.push(["Bar today", money(m.byKind.Bar)]);
  if (window.POS) pairs.push(...POS.kpis());
  $("dir-kpis").innerHTML = pairs.map(([k, v]) => `<div class="kpi"><span>${esc(k)}</span><strong>${esc(v)}</strong></div>`).join("");

  // 14 day takings
  const days = [...Array(14)].map((_, i) => {
    const d = new Date(Date.now() - (13 - i) * 864e5).toISOString().slice(0, 10);
    return { d, v: sum(state.payments.filter((p) => p.status === "Completed" && dayKey(p.created_at) === d), (p) => p.amount) };
  });
  const peak = Math.max(1, ...days.map((x) => x.v));
  $("chart").innerHTML = days.map((x) => `<div title="${x.d}: ${money(x.v)}" style="flex:1;display:flex;flex-direction:column;justify-content:flex-end;gap:4px">
      <div style="background:var(--navy);border-radius:3px 3px 0 0;height:${Math.round((x.v / peak) * 96)}px;min-height:2px"></div>
      <span style="font-size:9px;color:var(--muted);text-align:center">${x.d.slice(8)}</span></div>`).join("");

  const methods = Object.entries(m.byMethod).sort((a, b) => b[1] - a[1]);
  $("tbl-methods").innerHTML = `<thead><tr><th>Method</th><th class="num">Taken</th><th class="num">Share</th></tr></thead><tbody>${methods.length ? methods.map(([k, v]) => `<tr><td>${esc(k)}</td><td class="num">${money(v)}</td><td class="num">${m.monthRevenue ? Math.round((v / m.monthRevenue) * 100) : 0}%</td></tr>`).join("") : `<tr><td colspan="3" class="empty">No money recorded this month yet.</td></tr>`}</tbody>`;

  const week = new Date(Date.now() + 7 * 864e5).toISOString().slice(0, 10);
  const arrivals = state.bookings.filter((b) => b.status === "Confirmed" && b.arrival_date >= today() && b.arrival_date <= week).sort((a, b) => a.arrival_date.localeCompare(b.arrival_date));
  $("tbl-arrivals").innerHTML = `<thead><tr><th>Date</th><th>Guest</th><th>Room</th><th class="num">Rate</th><th class="num">Balance</th></tr></thead><tbody>${arrivals.length ? arrivals.map((b) => `<tr><td>${esc(b.arrival_date)}</td><td>${esc(b.guests ? b.guests.full_name : "")}</td><td>${esc(b.rooms ? b.rooms.room_number : "-")}</td><td class="num">${money(b.rate)}</td><td class="num">${money(Math.max(0, balanceOf(b)))}</td></tr>`).join("") : `<tr><td colspan="5" class="empty">Nothing arriving in the next 7 days.</td></tr>`}</tbody>`;

  if ($("tbl-rates")) {
    const types = {};
    state.rooms.forEach((r) => {
      const k = r.room_type_id || "none";
      types[k] = types[k] || { id: k, name: r.room_types ? r.room_types.name : "Unassigned", rate: r.room_types ? Number(r.room_types.base_rate) : 0, count: 0 };
      types[k].count++;
    });
    const editable = canManage() && canDo("change_rates");
    $("tbl-rates").innerHTML = `<thead><tr><th>Type</th><th class="num">Rooms</th><th class="num">Rate</th></tr></thead><tbody>${Object.values(types).map((t) => `<tr><td>${esc(t.name)}</td><td class="num">${t.count}</td><td class="num">${editable ? `<input type="number" step="1000" value="${t.rate}" data-rate="${t.id}" style="width:130px;text-align:right">` : money(t.rate)}</td></tr>`).join("")}</tbody>`;
    document.querySelectorAll("input[data-rate]").forEach((el) => {
      el.onchange = async () => {
        try { await api(`room_types?id=eq.${el.dataset.rate}`, { method: "PATCH", body: { base_rate: Number(el.value) } }); await loadData(); renderDashboard(); }
        catch (err) { alert(err.message); }
      };
    });
  }

  if (window.BOOKS && $("audit-panel")) BOOKS.renderAuditPanel();

  if ($("settings-row")) {
    $("settings-row").innerHTML = isCeo() ? `<label>Hotel name<input id="set-name" value="${esc(state.settings.hotel_name || "")}" style="width:220px"></label>
      <label>Currency<input id="set-currency" value="${esc(state.settings.currency || "UGX")}" style="width:90px"></label>
      <label>Tax name<input id="set-tax-label" value="${esc(state.settings.tax_label || "VAT")}" style="width:90px"></label>
      <label>Tax rate %<input id="set-tax-rate" type="number" step="0.5" value="${esc(state.settings.tax_rate || 0)}" style="width:90px"></label>
      <label>Rates include tax<input id="set-tax-inclusive" type="checkbox" ${taxInclusive() ? "checked" : ""} style="width:auto;min-height:auto"></label>
      <label>Receipt footer<input id="set-receipt-footer" value="${esc(state.settings.receipt_footer || "")}" style="width:240px"></label>
      <button class="primary" id="save-settings">Save</button>` : "";
    const b = $("save-settings");
    if (b) b.onclick = async () => {
      try {
        const rows = [
          ["hotel_name", $("set-name").value],
          ["currency", $("set-currency").value],
          ["tax_label", $("set-tax-label").value],
          ["tax_rate", Number($("set-tax-rate").value) || 0],
          ["tax_inclusive", $("set-tax-inclusive").checked ? "true" : "false"],
          ["receipt_footer", $("set-receipt-footer").value],
        ];
        for (const [k, v] of rows) {
          await api("settings?on_conflict=key", { method: "POST", headers: { Prefer: "resolution=merge-duplicates" }, body: { key: k, value: v } });
        }
        await loadData();
        if (window.BOOKS) BOOKS.logEvent("Settings saved", rows.map((r) => r[0]).join(", "));
        renderDashboard(); alert("Saved.");
      } catch (err) { alert(err.message); }
    };
  }
}

// Every role the platform recognises. ceo stays for accounts made before the
// SaaS split; owner is the hotel's own top role.
const ROLES = ["none", "owner", "manager", "receptionist", "housekeeping", "accountant", "ceo"];
const ROLE_LABEL = {
  none: "No role yet",
  owner: "Hotel owner",
  manager: "Manager",
  receptionist: "Reception desk",
  housekeeping: "Housekeeping",
  accountant: "Accounts",
  ceo: "CEO and directors",
};

function renderStaff() {
  const rows = state.staff.map((s) => `<tr><td><strong>${esc(s.full_name || s.email)}</strong></td><td>${esc(s.email)}</td>
    <td>${isCeo() && canDo("manage_staff")
      ? `<select class="mini" data-act="set-role" data-id="${s.id}">${ROLES.map((r) => `<option value="${r}"${(s.role || "none") === r ? " selected" : ""}>${esc(ROLE_LABEL[r])}</option>`).join("")}</select>`
      : `<span class="tag">${esc(ROLE_LABEL[s.role] || s.role)}</span>`}</td>
    <td>${s.active ? "Active" : (s.role && s.role !== "none" ? "Suspended" : "Waiting for a role")}</td>
    <td>${isCeo() ? `<button class="mini ghost" data-act="toggle-staff" data-id="${s.id}" data-active="${s.active}">${s.active ? "Suspend" : "Activate"}</button>
      <button class="mini ghost" data-act="remove-staff" data-id="${s.id}" data-email="${esc(s.email || "")}">Remove</button>` : ""}</td></tr>`);
  $("tbl-staff").innerHTML = `<thead><tr><th>Name</th><th>Email</th><th>Role</th><th>Status</th><th></th></tr></thead><tbody>${rows.length ? rows.join("") : `<tr><td colspan="5" class="empty">No staff yet. Invite somebody and they appear here the moment they sign in.</td></tr>`}</tbody>`;
  renderInvites();
}

// The CEO invites by email address. The person signs in with Google using that
// address and the role is applied for them, so no document is ever made by hand.
function renderInvites() {
  const table = $("tbl-staff");
  if (!table) return;
  const section = table.closest("section");
  if (!section) return;
  const head = section.querySelector(".section-head");
  if (head && isCeo() && !head.querySelector("#btn-invite")) {
    const btn = document.createElement("button");
    btn.className = "primary";
    btn.id = "btn-invite";
    btn.textContent = "Invite staff";
    btn.addEventListener("click", inviteModal);
    head.appendChild(btn);
  }
  let box = $("tbl-invites");
  if (!box) {
    box = document.createElement("div");
    box.id = "tbl-invites";
    box.className = "table-wrap";
    section.appendChild(box);
  }
  const invites = state.invites || [];
  box.innerHTML = `<table><thead><tr><th>Invited</th><th>Name</th><th>Role</th><th>Status</th></tr></thead>
    <tbody>${invites.length
      ? invites.map((i) => `<tr><td><strong>${esc(i.email)}</strong></td><td>${esc(i.full_name || "")}</td><td>${esc(ROLE_LABEL[i.role] || i.role)}</td><td><span class="tag">${esc(i.status || "pending")}</span></td></tr>`).join("")
      : `<tr><td colspan="4" class="empty">No invitations yet.</td></tr>`}</tbody></table>`;
}

function inviteModal() {
  openModal("Invite staff", [
    { name: "email", label: "Their email (they sign in with Google using this)", type: "email", required: true },
    { name: "full_name", label: "Full name" },
    { name: "role", label: "Role", type: "select", options: [
      { value: "receptionist", label: "Reception desk" },
      { value: "manager", label: "Manager" },
      { value: "ceo", label: "CEO and directors" },
    ] },
  ], async () => {
    const f = fieldValues();
    const email = String(f.email || "").trim().toLowerCase();
    if (!email || !email.includes("@")) throw new Error("Give the address they will sign in with.");
    await api("invites?on_conflict=email", { method: "POST", body: { email, full_name: f.full_name, role: f.role, status: "pending", invited_by: session.user.email } });
    if (window.BOOKS) BOOKS.logEvent("Staff invited", `${email} as ${f.role}`);
    closeModal(); await loadData(); renderConsole();
  });
}

// ── modal and actions ───────────────────────────────────────────────────────
let modalSave = null;
function openModal(title, fields, onSave) {
  $("modal-title").textContent = title;
  $("modal-body").innerHTML = fields.map((f) => {
    const common = `id="f-${f.name}" name="${f.name}" ${f.required ? "required" : ""}`;
    if (f.type === "select") return `<label>${esc(f.label)}<select ${common}>${f.options.map((o) => `<option value="${esc(o.value)}">${esc(o.label)}</option>`).join("")}</select></label>`;
    return `<label>${esc(f.label)}<input ${common} type="${f.type || "text"}" value="${esc(f.value ?? "")}" ${f.step ? `step="${f.step}"` : ""}></label>`;
  }).join("");
  modalSave = onSave;
  $("modal").classList.add("on");
}
function closeModal() { $("modal").classList.remove("on"); modalSave = null; }
const fieldValues = () => Object.fromEntries([...document.querySelectorAll("#modal-body [name]")].map((e) => [e.name, e.value]));

async function act(name, id, el) {
  try {
    if (name === "checkin" || name === "checkin-b") {
      const b = name === "checkin-b" ? state.bookings.find((x) => x.id === id) : state.bookings.find((x) => x.room_id === id && x.status === "Confirmed");
      if (!b) return alert("No confirmed booking for that room.");
      await api(`bookings?id=eq.${b.id}`, { method: "PATCH", body: { status: "Checked In" } });
      await api(`rooms?id=eq.${b.room_id}`, { method: "PATCH", body: { status: "Occupied" } });
    }
    if (name === "checkout" || name === "checkout-b") {
      const b = name === "checkout-b" ? state.bookings.find((x) => x.id === id) : state.bookings.find((x) => x.room_id === id && x.status === "Checked In");
      if (!b) return alert("Nobody is checked in there.");
      // Nobody leaves owing money without somebody saying so out loud. The desk
      // is told the exact balance and has to confirm it deliberately.
      const folio = window.BOOKS && BOOKS.folioOf ? BOOKS.folioOf(b.id) : null;
      const owed = folio ? Number(folio.balance || 0) : 0;
      if (owed > 0) {
        if (!confirm(`This guest still owes ${money(owed)}.\n\nCheck out anyway and leave the balance on the folio?`)) return;
        if (window.BOOKS) BOOKS.logEvent("Checked out with a balance", `${b.booking_ref || b.id} · ${money(owed)} owed`);
      }
      await api(`bookings?id=eq.${b.id}`, { method: "PATCH", body: { status: "Checked Out" } });
      await api(`rooms?id=eq.${b.room_id}`, { method: "PATCH", body: { status: "Available", cleaning_status: "Dirty" } });
    }
    if (name === "house") {
      const clean = el.dataset.clean === "Dirty" ? "Ready" : "Dirty";
      await api(`rooms?id=eq.${id}`, { method: "PATCH", body: { cleaning_status: clean } });
    }
    if (name === "toggle-staff") {
      const next = el.dataset.active !== "true";
      await api(`staff?id=eq.${id}`, { method: "PATCH", body: { active: next } });
      if (window.BOOKS) BOOKS.logEvent(next ? "Staff activated" : "Staff suspended", id);
    }
    if (name === "remove-staff") {
      const who = el && el.dataset.email ? el.dataset.email : "this person";
      if (!confirm(`Remove ${who} from this hotel? Their sign-in still exists, but they lose access here.`)) return;
      await api(`staff?id=eq.${id}`, { method: "DELETE" });
      if (typeof logEvent === "function") await logEvent("staff-removed", who);
      await loadData(); renderConsole();
      return;
    }
    if (name === "set-role") {
      // Giving someone a role is the approval step: they can work straight away.
      const role = el.value;
      await api(`staff?id=eq.${id}`, { method: "PATCH", body: { role, active: role !== "none" } });
      if (window.BOOKS) BOOKS.logEvent("Role changed", `${id} -> ${role}`);
    }
    if (name === "new-room") return roomModal();
    if (name === "del-room") {
      if (state.role !== "ceo") return alert("Only the CEO can remove a room.");
      if (!confirm("Remove this room from the rack? Past bookings and payments stay in the history.")) return;
      await api(`rooms?id=eq.${id}`, { method: "DELETE" });
    }
    if (name === "pay") return paymentModal(id);
    if (name === "book") return bookingModal(id);
    if (name === "print-payment") return window.BOOKS ? BOOKS.printPayment(id) : null;
    if (name === "folio") return window.BOOKS ? BOOKS.showFolio(id) : null;
    await loadData(); renderConsole();
  } catch (err) { alert(err.message); }
}

function paymentModal(roomId) {
  const open = state.bookings.filter((b) => !["Cancelled", "Checked Out"].includes(b.status) && (!roomId || b.room_id === roomId));
  if (!open.length) return alert("No open booking to take money against.");
  openModal("Record payment", [
    { name: "booking_id", label: "Booking", type: "select", required: true, options: open.map((b) => ({ value: b.id, label: `${b.booking_ref} · ${b.guests ? b.guests.full_name : ""} · balance ${money(Math.max(0, balanceOf(b)))}` })) },
    { name: "amount", label: "Amount", type: "number", step: "1000", required: true, value: Math.max(0, balanceOf(open[0])) },
    { name: "method", label: "Method", type: "select", options: paymentMethods().map((m) => ({ value: m, label: m })) },
    { name: "reference", label: "Reference (mobile money, bank or card)", help: state.settings.require_reference === "true" ? "Required for electronic payments." : "Optional." },
    { name: "kind", label: "Type", type: "select", options: [{ value: "Payment", label: "Payment" }, { value: "Deposit", label: "Deposit" }, { value: "Checkout", label: "Checkout" }] },
  ], async () => {
    const f = fieldValues();
    const b = state.bookings.find((x) => x.id === f.booking_id);
    if (Number(f.amount) <= 0) throw new Error("Enter an amount.");
    const electronic = String(f.method || "") !== "Cash";
    if (String(state.settings.require_reference) === "true" && electronic && !String(f.reference || "").trim()) {
      throw new Error("This hotel requires a reference for " + f.method + " payments.");
    }
    // The tax and service charge of the moment are stamped on the payment, so a
    // later change of rate cannot rewrite what this guest was charged.
    const [p] = await api("payments", { method: "POST", body: { receipt_number: ref(state.settings.receipt_prefix || "RCPT"), booking_id: b.id, guest_id: b.guest_id, amount: Number(f.amount), method: f.method, reference: f.reference || "", kind: f.kind, status: "Completed", processed_by: session.user.email, tax_rate: Number(state.settings.tax_rate || 0), tax_inclusive: taxInclusive(), service_charge: Number(state.settings.service_charge || 0), currency: state.settings.currency || "UGX" } });
    closeModal(); await loadData(); renderConsole();
    if (window.BOOKS && p && p.id) BOOKS.printPayment(p.id);
  });
}

function bookingModal(roomId) {
  // Rooms that are out of service are never offered. Overlapping dates are
  // checked by the server, which is the only place that can see every booking.
  const free = state.rooms.filter((r) => !["Under Maintenance", "Out of Service"].includes(r.status));
  openModal("New booking", [
    { name: "guest_id", label: "Guest", type: "select", required: true, options: state.guests.map((g) => ({ value: g.id, label: `${g.full_name}${g.phone ? " · " + g.phone : ""}` })) },
    { name: "room_id", label: "Room", type: "select", required: true, options: free.map((r) => ({ value: r.id, label: `${r.room_number}${r.room_types ? " · " + r.room_types.name : ""}` })) },
    { name: "arrival_date", label: "Arrival", type: "date", required: true, value: today() },
    { name: "departure_date", label: "Departure", type: "date", required: true, value: new Date(Date.now() + 864e5).toISOString().slice(0, 10) },
    { name: "rate", label: `Rate${taxRate() ? ` (${taxLabel()} ${taxInclusive() ? "included" : "added"})` : ""}`, type: "number", step: "1000", value: 0 },
    { name: "deposit", label: `Deposit taken now${Number(state.settings.deposit_percent || 0) ? ` (${state.settings.deposit_percent}% of the rate)` : ""}`, type: "number", step: "1000", value: 0 },
    { name: "method", label: "Deposit method", type: "select", options: paymentMethods().map((m) => ({ value: m, label: m })) },
  ], async () => {
    const f = fieldValues();
    if (!state.guests.length) throw new Error("Add a guest first.");
    const deposit = Number(f.deposit || 0);
    if (deposit < 0) throw new Error("A deposit cannot be negative.");
    // The booking, the deposit and the overlap check happen together in one
    // transaction, so a room can never be sold twice and a deposit can never be
    // taken without the booking it belongs to.
    if (f.departure_date <= f.arrival_date) throw new Error("The departure must be after the arrival.");
    await callFn("createBooking", {
      guestId: f.guest_id,
      roomId: f.room_id,
      arrival_date: f.arrival_date,
      departure_date: f.departure_date,
      rate: Number(f.rate || 0),
      deposit,
      method: f.method,
    }, async () => {
      // Before the function is deployed: the old two-write path, with the same
      // overlap check done here so a demo cannot double-book a room either.
      const clash = state.bookings.find((b) => b.room_id === f.room_id
        && ["Confirmed", "Checked In"].includes(b.status)
        && String(b.arrival_date || "").slice(0, 10) < f.departure_date
        && String(b.departure_date || "").slice(0, 10) > f.arrival_date);
      if (clash) throw new Error(`That room is already booked ${clash.arrival_date} to ${clash.departure_date} (${clash.booking_ref}).`);
      const [b] = await api("bookings", { method: "POST", headers: { Prefer: "return=representation" }, body: { booking_ref: ref("BK"), guest_id: f.guest_id, room_id: f.room_id, arrival_date: f.arrival_date, departure_date: f.departure_date, status: "Confirmed", rate: Number(f.rate || 0), deposit, created_at: new Date().toISOString() } });
      if (deposit > 0) {
        await api("payments", { method: "POST", body: { receipt_number: ref("RCPT"), booking_id: b.id, guest_id: f.guest_id, amount: deposit, method: f.method, kind: "Deposit", status: "Completed", processed_by: session.user.email, created_at: new Date().toISOString() } });
      }
      return { bookingId: b && b.id };
    });
    closeModal(); await loadData(); renderConsole();
  });
  // Typing the rate fills the deposit from the percentage in settings.
  const pct = Number(state.settings.deposit_percent || 0);
  const rateEl = $("f-rate"), depEl = $("f-deposit");
  if (pct > 0 && rateEl && depEl) {
    rateEl.addEventListener("input", () => {
      const r = Number(rateEl.value || 0);
      if (r > 0) depEl.value = Math.round(r * pct / 100);
    });
  }
}

function guestModal() {
  openModal("Add guest", [
    { name: "full_name", label: "Full name", required: true },
    { name: "phone", label: "Phone" }, { name: "email", label: "Email", type: "email" },
    { name: "nationality", label: "Nationality", value: "Ugandan" }, { name: "id_number", label: "ID or passport" },
  ], async () => {
    const f = fieldValues();
    await api("guests", { method: "POST", body: { guest_ref: ref("G"), ...f } });
    closeModal(); await loadData(); renderConsole();
  });
}

function roomModal() {
  const types = [];
  state.rooms.forEach((r) => {
    if (r.room_types && !types.find((t) => t.id === r.room_type_id)) {
      types.push({ id: r.room_type_id, name: r.room_types.name, rate: Number(r.room_types.base_rate) || 0 });
    }
  });
  const opts = types.map((t) => ({ value: t.id, label: `${t.name} · ${money(t.rate)}` }));
  opts.push({ value: "__new", label: "New room type" });
  openModal("Add room", [
    { name: "room_number", label: "Room number", required: true },
    { name: "room_type_id", label: "Room type", type: "select", options: opts },
    { name: "type_name", label: "New type name (only if adding a type)" },
    { name: "rate", label: "Rate for the new type", type: "number", step: "1000", value: 180000 },
  ], async () => {
    const f = fieldValues();
    let typeId = f.room_type_id;
    if (!typeId || typeId === "__new") {
      const name = (f.type_name || "").trim();
      if (!name) return alert("Give the new room type a name, or pick an existing type.");
      const [t] = await api("room_types?select=*", { method: "POST", headers: { Prefer: "return=representation" }, body: { name, base_rate: Number(f.rate) || 0 } });
      typeId = t.id;
    }
    // The room limit belongs to the plan, so the room is created by the function
    // that knows the plan rather than written straight to the database.
    await callFn("saveRoom", { room: { room_number: f.room_number.trim(), room_type_id: typeId, status: "Available", cleaning_status: "Ready" } },
      () => api("rooms", { method: "POST", body: { room_number: f.room_number.trim(), room_type_id: typeId, status: "Available", cleaning_status: "Ready", created_at: new Date().toISOString() } }));
    closeModal(); await loadData(); renderConsole();
  });
}

document.addEventListener("click", (e) => {
  const tab = e.target.closest(".tab");
  if (tab) return show(tab.dataset.view);
  const btn = e.target.closest("[data-act]");
  if (btn) return act(btn.dataset.act, btn.dataset.id, btn);
  if (e.target.id === "btn-invite") return inviteModal();
  if (e.target.id === "btn-new-guest") return guestModal();
  if (e.target.id === "btn-new-room") return roomModal();
  if (e.target.id === "btn-new-booking") return bookingModal(null);
  if (e.target.id === "btn-new-payment") return paymentModal(null);
  if (e.target.id === "modal-cancel") return closeModal();
});

// The role picker is a select, so it reports on change rather than on click.
document.addEventListener("change", (e) => {
  const picker = e.target.closest("select[data-act]");
  if (picker) act(picker.dataset.act, picker.dataset.id, picker);
});

document.addEventListener("submit", (e) => {
  if (e.target.id !== "modal-form") return;
  e.preventDefault();
  if (!modalSave) return;
  Promise.resolve(modalSave()).catch((err) => alert(err.message));
});

// ── settings (manager and CEO only) ─────────────────────────────────────────
function renderSettings() {
  // The full settings centre, when the page has the shell for it.
  if (window.SETTINGS && $("settings-nav")) return SETTINGS.render();
  const el = $("settings-body");
  if (!el) return;
  const types = state.rooms.filter((r) => r.room_types).reduce((acc, r) => {
    if (!acc.find((t) => t.id === r.room_type_id)) acc.push({ id: r.room_type_id, name: r.room_types.name, rate: r.room_types.base_rate });
    return acc;
  }, []);
  el.innerHTML = `
    <div class="table-wrap" style="padding:16px;max-width:620px">
      <h3 style="margin-top:0">Hotel</h3>
      <label>Hotel name<input id="set-name" value="${esc(state.settings.hotel_name || "Derycode Hotel")}"></label>
      <label>Currency<input id="set-currency" value="${esc(state.settings.currency || "UGX")}"></label>
      <div class="row" style="margin-top:14px"><button class="primary" data-set="hotel">Save settings</button></div>
      <p class="sub" style="margin-top:10px">Managers and the CEO can change these. The front desk cannot.</p>
    </div>
    <div class="table-wrap" style="margin-top:16px">
      <h3 style="margin:0;padding:14px 14px 0">Room rates</h3>
      <table><thead><tr><th>Room type</th><th class="num">Rate per night</th><th></th></tr></thead><tbody>
        ${types.map((t) => `<tr><td>${esc(t.name)}</td>
          <td class="num"><input id="rate-${t.id}" type="number" step="1000" value="${Number(t.rate || 0)}" style="width:150px"></td>
          <td><button class="mini" data-set="rate" data-id="${t.id}">Save</button></td></tr>`).join("")}
      </tbody></table>
    </div>`;
}

document.addEventListener("click", async (e) => {
  const b = e.target.closest("[data-set]");
  if (!b) return;
  try {
    if (b.dataset.set === "hotel") {
      const name = $("set-name").value.trim();
      const currency = $("set-currency").value.trim().toUpperCase();
      await Promise.all([
        api("settings", { method: "POST", headers: { Prefer: "resolution=merge-duplicates,return=minimal" }, body: { key: "hotel_name", value: name } }),
        api("settings", { method: "POST", headers: { Prefer: "resolution=merge-duplicates,return=minimal" }, body: { key: "currency", value: currency } }),
      ]);
      await boot();
    } else if (b.dataset.set === "rate") {
      await api(`room_types?id=eq.${b.dataset.id}`, { method: "PATCH", body: { base_rate: Number($("rate-" + b.dataset.id).value) } });
      await boot();
    }
  } catch (err) { alert(err.message); }
});
