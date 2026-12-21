// Derycode Hotel · the settings centre.
// One schema drives the whole screen: sections, fields, types and validation.
// Values are stored as one document per key in the hotel's own settings
// collection, which is the shape the rest of the app already reads, so nothing
// here breaks a module that predates it. Every field below is read by a real
// module; nothing is stored that nothing uses.
(function () {
  const ROLES = ["owner", "manager", "receptionist", "accountant", "restaurant_manager", "bar_manager", "waiter", "cashier", "housekeeper", "storekeeper"];
  const CAPS = [
    ["view_financials", "See financial reports"],
    ["manage_bookings", "Create and edit bookings"],
    ["checkin_checkout", "Check guests in and out"],
    ["change_rates", "Change room rates"],
    ["process_refunds", "Process refunds"],
    ["manage_payments", "Record and correct payments"],
    ["edit_menu", "Edit menu items"],
    ["view_guests", "See guest information"],
    ["manage_staff", "Manage staff and rights"],
    ["change_settings", "Change hotel settings"],
    ["view_audit", "Read the audit trail"],
  ];
  const DEFAULT_PERMS = {
    view_financials: "owner,manager,accountant",
    manage_bookings: "owner,manager,receptionist",
    checkin_checkout: "owner,manager,receptionist",
    change_rates: "owner,manager",
    process_refunds: "owner,manager",
    manage_payments: "owner,manager,receptionist,cashier",
    edit_menu: "owner,manager,restaurant_manager,bar_manager",
    view_guests: "owner,manager,receptionist,accountant",
    manage_staff: "owner",
    change_settings: "owner",
    view_audit: "owner,manager",
  };

  const SECTIONS = [
    {
      id: "profile", title: "Hotel profile", icon: "1",
      desc: "Identity and contact details. These print on receipts, folios and invoices.",
      fields: [
        { key: "hotel_name", label: "Hotel name", type: "text", required: true, help: "The name guests see." },
        { key: "trading_name", label: "Trading name", type: "text", help: "Only if it differs from the hotel name." },
        { key: "logo_url", label: "Logo web address", type: "url", help: "Paste a link to the image. Printed on receipts when Show logo is on." },
        { key: "hotel_address", label: "Street address", type: "text" },
        { key: "city", label: "City or town", type: "text" },
        { key: "district", label: "District", type: "text" },
        { key: "country", label: "Country", type: "text", value: "Uganda" },
        { key: "hotel_phone", label: "Telephone", type: "text" },
        { key: "hotel_phone2", label: "Second telephone", type: "text" },
        { key: "hotel_email", label: "Email address", type: "email" },
        { key: "website", label: "Website", type: "url" },
        { key: "social_facebook", label: "Facebook page", type: "url" },
        { key: "social_instagram", label: "Instagram", type: "url" },
        { key: "maps_url", label: "Google Maps link", type: "url" },
        { key: "reg_number", label: "Company registration number", type: "text" },
        { key: "tin", label: "Tax identification number", type: "text", help: "Printed on every receipt." },
        { key: "hotel_category", label: "Category", type: "select", options: ["Hotel", "Lodge", "Guest house", "Motel", "Resort", "Hostel", "Apartments"] },
        { key: "star_rating", label: "Star rating", type: "select", options: ["", "1", "2", "3", "4", "5"] },
        { key: "room_count", label: "Number of rooms", type: "number", min: 0, help: "For your records and reports. The rack uses the actual rooms." },
        { key: "outlet_count", label: "Number of outlets", type: "number", min: 0 },
        { key: "gm_name", label: "General manager", type: "text" },
        { key: "gm_phone", label: "General manager telephone", type: "text" },
        { key: "description", label: "Description", type: "textarea", help: "A short paragraph used on guest documents." },
      ],
    },
    {
      id: "finance", title: "Finance and tax", icon: "2",
      desc: "Money formatting and tax. New transactions use these; completed ones keep the figures they were recorded with.",
      fields: [
        { key: "currency", label: "Currency code", type: "text", value: "UGX", required: true },
        { key: "currency_symbol", label: "Currency symbol", type: "text", help: "What appears before amounts. Blank uses the code." },
        { key: "currency_decimals", label: "Decimal places", type: "select", options: ["0", "2"], value: "0" },
        { key: "thousands_separator", label: "Thousands separator", type: "select", options: [",", ".", " "], value: "," },
        { key: "tax_label", label: "Tax name", type: "text", value: "VAT" },
        { key: "tax_number", label: "Tax registration number", type: "text" },
        { key: "tax_rate", label: "Tax percentage", type: "number", min: 0, max: 100, value: "18", help: "0 turns tax off everywhere." },
        { key: "tax_inclusive", label: "Prices already include tax", type: "bool" },
        { key: "service_charge", label: "Service charge percentage", type: "number", min: 0, max: 100, value: "0" },
        { key: "rounding", label: "Round totals", type: "select", options: ["none", "nearest100", "nearest1000"], value: "none" },
        // The hotel's own clock. Arrivals, the night audit and "today's takings"
        // all follow this zone, so a 2am close-out belongs to the day that just
        // ended rather than to yesterday in UTC.
        { key: "timezone", label: "Time zone", type: "select", options: ["Africa/Kampala", "Africa/Nairobi", "Africa/Dar_es_Salaam", "Africa/Kigali", "Africa/Juba", "UTC"], value: "Africa/Kampala", help: "Sets what counts as today for arrivals, departures and the night audit." },
        { key: "invoice_prefix", label: "Invoice prefix", type: "text", value: "INV" },
        { key: "receipt_prefix", label: "Receipt prefix", type: "text", value: "RCPT" },
        { key: "fy_start", label: "Financial year starts", type: "select", options: ["January", "April", "July", "October"], value: "January" },
        { key: "payment_terms_days", label: "Default payment terms (days)", type: "number", min: 0, value: "0" },
      ],
    },
    {
      id: "rooms", title: "Rooms and rates", icon: "3",
      desc: "Front desk defaults and the policy text quoted to guests.",
      fields: [
        { key: "checkin_time", label: "Check-in time", type: "time", value: "14:00" },
        { key: "checkout_time", label: "Check-out time", type: "time", value: "10:00" },
        { key: "late_checkout_fee", label: "Late check-out fee", type: "number", min: 0, value: "0" },
        { key: "early_checkin_note", label: "Early check-in policy", type: "text", help: "Shown at the desk when a booking is made." },
        { key: "extra_person_charge", label: "Extra person charge", type: "number", min: 0, value: "0" },
        { key: "max_occupancy", label: "Maximum occupancy per room", type: "number", min: 1, value: "2" },
        { key: "deposit_percent", label: "Booking deposit percentage", type: "number", min: 0, max: 100, value: "0", help: "Prefills the deposit when a booking is taken." },
        { key: "room_prefix", label: "Room numbering prefix", type: "text", help: "For example R, so R101. Blank uses the number alone." },
        { key: "cancellation_policy", label: "Cancellation policy", type: "textarea" },
        { key: "no_show_policy", label: "No-show policy", type: "textarea" },
      ],
    },
    {
      id: "outlets", title: "Restaurant and bar", icon: "4",
      desc: "Outlet names and how the tills behave.",
      fields: [
        { key: "restaurant_name", label: "Restaurant name", type: "text", value: "Restaurant" },
        { key: "bar_name", label: "Bar name", type: "text", value: "Bar" },
        { key: "restaurant_hours", label: "Restaurant hours", type: "text", help: "For example 07:00 to 22:00." },
        { key: "bar_hours", label: "Bar hours", type: "text" },
        { key: "table_count", label: "Number of tables", type: "number", min: 0 },
        { key: "order_prefix", label: "Order prefix", type: "text", value: "ORD" },
        { key: "allow_room_charge", label: "Allow charging a bill to a guest room", type: "bool", value: "true" },
        { key: "outlet_service_note", label: "Service note on bills", type: "text" },
      ],
    },
    {
      id: "payments", title: "Payments", icon: "5",
      desc: "Which methods the desk and tills may take, and what they must capture.",
      fields: [
        { key: "payment_methods", label: "Accepted methods", type: "multi", options: ["Cash", "MTN Mobile Money", "Airtel Money", "Bank transfer", "Debit card", "Credit card"], value: "Cash,MTN Mobile Money,Airtel Money,Bank transfer,Debit card,Credit card" },
        { key: "default_payment_method", label: "Default method", type: "text", value: "Cash" },
        { key: "require_reference", label: "Require a reference for electronic payments", type: "bool", help: "Mobile money, bank and card payments must carry a reference before they are recorded." },
        { key: "deposit_policy", label: "Deposit policy", type: "textarea" },
        { key: "refund_policy", label: "Refund policy", type: "textarea", help: "A refund is recorded as a negative payment. Only the owner deletes a transaction." },
      ],
    },
    {
      id: "documents", title: "Receipts and invoices", icon: "6",
      desc: "What prints, and on what paper. Preview before you save.",
      fields: [
        { key: "show_logo", label: "Print the logo", type: "bool" },
        { key: "receipt_header", label: "Receipt header line", type: "text", help: "One line above the hotel details." },
        { key: "receipt_footer", label: "Receipt footer", type: "text", value: "Thank you for staying with us." },
        { key: "invoice_footer", label: "Invoice footer", type: "text" },
        { key: "paper_size", label: "Receipt paper", type: "select", options: ["58mm", "80mm", "A4"], value: "80mm" },
        { key: "terms", label: "Terms and conditions", type: "textarea", help: "Printed under invoices and folios." },
        { key: "confirmation_note", label: "Booking confirmation note", type: "textarea" },
      ],
    },
    {
      id: "inventory", title: "Inventory", icon: "7",
      desc: "How stock is valued, numbered and approved. The stock screen reads all of it.",
      fields: [
        { key: "stock_valuation", label: "Stock valuation", type: "select", options: [
          { value: "cost", label: "Item cost" }, { value: "last", label: "Last purchase cost" }],
          help: "Item cost uses the cost saved on the item. Last purchase cost uses the newest purchase movement." },
        { key: "po_prefix", label: "Purchase order prefix", type: "text", placeholder: "PO" },
        { key: "default_reorder_level", label: "Default reorder level", type: "number", min: 0, help: "Prefilled when a new item is added." },
        { key: "purchase_approval_over", label: "Owner approval above", type: "number", min: 0,
          help: "Orders above this total wait for the owner. Zero means no approval limit." },
      ],
    },
    {
      id: "reports", title: "Reports and audit", icon: "8",
      desc: "When the business day turns over, and what an export looks like.",
      fields: [
        { key: "business_day_close", label: "Business day closes at", type: "time", value: "00:00" },
        { key: "night_audit_time", label: "Night audit time", type: "time", value: "01:00", help: "Shown on the manager dashboard as the reminder." },
        { key: "export_format", label: "Default export", type: "select", options: ["csv", "pdf"], value: "csv", help: "CSV is written directly. PDF goes through the browser print dialog." },
        { key: "report_email", label: "Send the daily summary to", type: "email" },
      ],
    },
    {
      id: "permissions", title: "Staff and permissions", icon: "9",
      desc: "What each role may do. The database enforces roles; these permissions drive the screens and the buttons.",
      fields: [],
      permissions: true,
    },
    {
      id: "system", title: "System", icon: "10",
      desc: "Version, data export and what this screen can and cannot enforce.",
      fields: [],
      system: true,
    },
  ];

  const $ = (id) => document.getElementById(id);
  let current = SECTIONS[0].id;
  let dirty = false;
  let search = "";

  const valueOf = (f) => {
    const raw = state.settings[f.key];
    if (raw === undefined || raw === null || raw === "") return f.value !== undefined ? f.value : "";
    return raw;
  };
  const isOn = (v) => v === true || String(v).toLowerCase() === "true";

  // ── rendering ─────────────────────────────────────────────────────────────
  function fieldHTML(f, val) {
    const id = `set-${f.key}`;
    const common = `id="${id}" data-key="${f.key}"`;
    let input;
    if (f.type === "bool") {
      input = `<label class="check"><input type="checkbox" ${common} ${isOn(val) ? "checked" : ""}> ${esc(f.label)}</label>`;
      return `<div class="field">${input}${f.help ? `<p class="help">${esc(f.help)}</p>` : ""}</div>`;
    }
    if (f.type === "select") {
      input = `<select ${common}>${f.options.map((o) => `<option value="${esc(o)}" ${String(val) === String(o) ? "selected" : ""}>${esc(o === "" ? "Not set" : o)}</option>`).join("")}</select>`;
    } else if (f.type === "multi") {
      const picked = String(val || "").split(",").map((x) => x.trim());
      input = `<div class="chips">${f.options.map((o) => `<label class="check"><input type="checkbox" data-multi="${f.key}" value="${esc(o)}" ${picked.includes(o) ? "checked" : ""}> ${esc(o)}</label>`).join("")}</div>`;
    } else if (f.type === "textarea") {
      input = `<textarea ${common} rows="3">${esc(val)}</textarea>`;
    } else {
      input = `<input ${common} type="${f.type === "number" ? "number" : f.type === "email" ? "email" : f.type === "url" ? "url" : f.type === "time" ? "time" : "text"}"
        ${f.type === "number" ? `min="${f.min ?? ""}" ${f.max !== undefined ? `max="${f.max}"` : ""} step="any"` : ""} value="${esc(val)}">`;
    }
    return `<div class="field"><label for="${id}">${esc(f.label)}${f.required ? " *" : ""}</label>${input}${f.help ? `<p class="help">${esc(f.help)}</p>` : ""}</div>`;
  }

  function sectionFields(sec) {
    if (!search) return sec.fields;
    const q = search.toLowerCase();
    return sec.fields.filter((f) => (f.label + " " + (f.help || "") + " " + f.key).toLowerCase().includes(q));
  }

  function renderBody() {
    const body = $("settings-body");
    if (!body) return;
    if (search) {
      const hits = SECTIONS.map((s) => ({ s, fields: sectionFields(s) })).filter((x) => x.fields.length);
      body.innerHTML = hits.length
        ? hits.map(({ s, fields }) => `<div class="card" style="padding:18px;margin-bottom:14px">
            <h3 style="margin:0 0 4px">${esc(s.title)}</h3>
            <p class="sub" style="margin:0 0 14px">${esc(s.desc)}</p>
            <div class="grid2">${fields.map((f) => fieldHTML(f, valueOf(f))).join("")}</div>
            <div class="row end" style="margin-top:12px"><button class="ghost" data-goto="${s.id}">Open ${esc(s.title)}</button></div>
          </div>`).join("")
        : `<div class="empty"><strong>Nothing matches "${esc(search)}"</strong><p>Try a word like tax, receipt, deposit or room.</p></div>`;
      return;
    }
    const sec = SECTIONS.find((x) => x.id === current) || SECTIONS[0];
    const updated = updatedFor(sec.id);
    body.innerHTML = `<div class="card" style="padding:18px">
      <div class="section-head" style="margin:0 0 6px"><h3 style="margin:0">${esc(sec.title)}</h3>
        ${updated ? `<span class="tag">Saved ${esc(updated.at)} by ${esc(updated.by || "?")}</span>` : `<span class="tag">Not saved yet</span>`}</div>
      <p class="sub" style="margin:0 0 16px">${esc(sec.desc)}</p>
      ${sec.permissions ? permissionsHTML() : sec.system ? systemHTML() : `<div class="grid2">${sec.fields.map((f) => fieldHTML(f, valueOf(f))).join("")}</div>`}
      <div class="row end" style="margin-top:16px;gap:8px">
        ${sec.id === "documents" ? `<button class="ghost" id="preview-receipt">Preview receipt</button>` : ""}
        ${sec.id === "system" ? "" : `<button class="ghost" id="reset-section">Reset</button><button class="primary" id="save-section">Save ${esc(sec.title)}</button>`}
      </div>
      <p class="sub" id="settings-msg" style="margin:10px 0 0"></p>
    </div>`;
    wireSection(sec);
  }

  function permissionsHTML() {
    const rows = CAPS.map(([cap, label]) => {
      const allowed = String(state.settings["perm_" + cap] || DEFAULT_PERMS[cap] || "").split(",").map((x) => x.trim());
      return `<tr><td>${esc(label)}</td>${ROLES.map((r) => `<td style="text-align:center"><input type="checkbox" data-perm="${cap}" data-role="${r}" ${allowed.includes(r) ? "checked" : ""}></td>`).join("")}</tr>`;
    }).join("");
    return `<div class="table-wrap"><table>
      <thead><tr><th>Permission</th>${ROLES.map((r) => `<th style="text-align:center">${esc(r.replace(/_/g, " "))}</th>`).join("")}</tr></thead>
      <tbody>${rows}</tbody></table></div>
      <p class="help" style="margin-top:10px">Roles are enforced by the database rules. These switches decide which screens and buttons a role gets. A role the database refuses is still refused, whatever is ticked here.</p>`;
  }

  function systemHTML() {
    const set = state.settings || {};
    const version = (document.querySelector('script[src*="core.js"]') || {}).src || "";
    const v = (version.match(/v=([0-9a-z]+)/) || [])[1] || "unknown";
    return `<div class="grid2">
      <div class="field"><label>App build</label><input value="${esc(v)}" readonly></div>
      <div class="field"><label>Hotel</label><input value="${esc((window.FB && FB.tenantId && FB.tenantId()) || state.hotelId || "not set")}" readonly></div>
      <div class="field"><label>Your role</label><input value="${esc(state.role || "none")}" readonly></div>
      <div class="field"><label>Signed in as</label><input value="${esc(session && session.user ? session.user.email : "")}" readonly></div>
      <div class="field"><label>Settings stored</label><input value="${esc(String(Object.keys(set).length))} keys" readonly></div>
      <div class="field"><label>Currency in use</label><input value="${esc(typeof money === "function" ? money(1234567) : "")}" readonly></div>
    </div>
    <div class="row" style="margin-top:14px;gap:8px">
      <button class="ghost" id="export-settings">Export settings (CSV)</button>
      ${window.BOOKS ? `<button class="ghost" id="export-payments-now">Export payments (CSV)</button>` : ""}
    </div>
    <p class="help" style="margin-top:10px">Not built, and not pretended here: two-factor authentication, SMS and WhatsApp sending, scheduled backups, inventory and procurement, and per-role database rules. Those need a backend and provider accounts, so they are not shown as switches.</p>`;
  }

  function updatedFor(section) {
    try {
      const all = JSON.parse(state.settings.sections_updated || "{}");
      return all[section] || null;
    } catch (e) { return null; }
  }

  // ── saving ────────────────────────────────────────────────────────────────
  function readFields(sec) {
    const out = {};
    sec.fields.forEach((f) => {
      if (f.type === "multi") {
        const picked = [...document.querySelectorAll(`[data-multi="${f.key}"]:checked`)].map((e) => e.value);
        out[f.key] = picked.join(",");
        return;
      }
      const el = document.querySelector(`[data-key="${f.key}"]`);
      if (!el) return;
      if (f.type === "bool") out[f.key] = el.checked ? "true" : "false";
      else out[f.key] = el.value;
    });
    return out;
  }

  function validate(sec, values) {
    for (const f of sec.fields) {
      const v = values[f.key];
      if (f.required && String(v).trim() === "") return `${f.label} cannot be empty.`;
      if (f.type === "number" && String(v).trim() !== "") {
        const n = Number(v);
        if (!isFinite(n)) return `${f.label} must be a number.`;
        if (f.min !== undefined && n < f.min) return `${f.label} cannot be below ${f.min}.`;
        if (f.max !== undefined && n > f.max) return `${f.label} cannot be above ${f.max}.`;
      }
      if (f.type === "email" && String(v).trim() && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(v)) return `${f.label} is not a valid email address.`;
      if (f.type === "url" && String(v).trim() && !/^https?:\/\/.+/i.test(v)) return `${f.label} must start with http:// or https://`;
      if (f.type === "time" && String(v).trim() && !/^([01]\d|2[0-3]):[0-5]\d$/.test(v)) return `${f.label} must look like 14:00.`;
    }
    return null;
  }

  async function saveSection(sec) {
    const msg = $("settings-msg");
    const btn = $("save-section");
    let values;
    if (sec.permissions) {
      values = {};
      CAPS.forEach(([cap]) => {
        values["perm_" + cap] = ROLES.filter((r) => {
          const box = document.querySelector(`[data-perm="${cap}"][data-role="${r}"]`);
          return box && box.checked;
        }).join(",");
      });
    } else {
      values = readFields(sec);
      const bad = validate(sec, values);
      if (bad) { if (msg) { msg.textContent = bad; msg.style.color = "var(--bad)"; } return; }
    }
    btn.disabled = true;
    if (msg) { msg.textContent = "Saving..."; msg.style.color = "var(--muted)"; }
    try {
      const updates = Object.assign({}, values);
      let all = {};
      try { all = JSON.parse(state.settings.sections_updated || "{}"); } catch (e) { all = {}; }
      all[sec.id] = { at: new Date().toISOString().slice(0, 16).replace("T", " "), by: session && session.user ? session.user.email : "" };
      updates.sections_updated = JSON.stringify(all);
      for (const [k, v] of Object.entries(updates)) {
        await api("settings?on_conflict=key", { method: "POST", body: { key: k, value: v } });
      }
      await loadData();
      dirty = false;
      if (window.BOOKS) BOOKS.logEvent("Settings saved", `${sec.id}: ${Object.keys(values).join(", ")}`);
      renderBody();
      const done = $("settings-msg");
      if (done) { done.textContent = `${sec.title} saved. The screens use these values now.`; done.style.color = "var(--ok)"; }
    } catch (err) {
      if (msg) { msg.textContent = err.message; msg.style.color = "var(--bad)"; }
    } finally {
      if (btn) btn.disabled = false;
    }
  }

  function wireSection(sec) {
    const save = $("save-section");
    if (save) save.addEventListener("click", () => saveSection(sec));
    const reset = $("reset-section");
    if (reset) reset.addEventListener("click", () => {
      if (!confirm("Reset this section to the last saved values? Nothing is saved until you press Save.")) return;
      renderBody();
      dirty = false;
    });
    const preview = $("preview-receipt");
    if (preview) preview.addEventListener("click", previewReceipt);
    const exp = $("export-settings");
    if (exp) exp.addEventListener("click", exportSettings);
    const expP = $("export-payments-now");
    if (expP && window.BOOKS) expP.addEventListener("click", () => BOOKS.exportCSV("payments"));
    document.querySelectorAll("#settings-body input, #settings-body select, #settings-body textarea").forEach((el) => {
      el.addEventListener("change", () => { dirty = true; });
    });
  }

  // A receipt drawn with what is typed right now, before it is saved.
  function previewReceipt() {
    if (!window.BOOKS) return;
    const keep = Object.assign({}, state.settings);
    const sec = SECTIONS.find((x) => x.id === "documents");
    const typed = readFields(sec);
    Object.assign(state.settings, typed);
    const sample = { receipt_number: "RCPT-0001", created_at: new Date().toISOString(), amount: 118000, method: "Cash", kind: "Payment", status: "Completed", processed_by: (session && session.user ? session.user.email : ""), guests: { full_name: "Sample Guest" }, tax_rate: Number(state.settings.tax_rate || 0), service_charge: Number(state.settings.service_charge || 0) };
    BOOKS.printHTML(BOOKS.receiptHTML(sample));
    state.settings = keep;
  }

  function exportSettings() {
    const rows = [["Key", "Value"]].concat(Object.keys(state.settings).sort().map((k) => [k, state.settings[k]]));
    if (window.BOOKS) BOOKS.downloadCSV(`hotel-settings-${today()}.csv`, rows);
  }

  // ── shell ─────────────────────────────────────────────────────────────────
  function renderNav() {
    const nav = $("settings-nav");
    if (!nav) return;
    nav.innerHTML = `<input id="settings-search" type="search" placeholder="Search settings" value="${esc(search)}" style="margin-bottom:10px">
      ${SECTIONS.map((s) => `<button class="tab ${s.id === current && !search ? "active" : ""}" data-section="${s.id}">${esc(s.title)}</button>`).join("")}`;
    const box = $("settings-search");
    if (box) box.addEventListener("input", (e) => { search = e.target.value.trim(); renderBody(); });
    nav.querySelectorAll("[data-section]").forEach((b) => b.addEventListener("click", () => {
      if (dirty && !confirm("You have unsaved changes in this section. Leave without saving?")) return;
      dirty = false; search = ""; current = b.dataset.section; renderNav(); renderBody();
    }));
  }

  function render() {
    renderNav();
    renderBody();
    document.querySelectorAll("[data-goto]").forEach((b) => b.addEventListener("click", () => {
      search = ""; current = b.dataset.goto; renderNav(); renderBody();
    }));
  }

  window.addEventListener("beforeunload", (e) => { if (dirty) { e.preventDefault(); e.returnValue = ""; } });

  window.SETTINGS = { render, sections: SECTIONS, caps: CAPS, roles: ROLES, defaultPerms: DEFAULT_PERMS };
})();
