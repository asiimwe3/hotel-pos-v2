// Derycode Hotel · Restaurant and bar, shared by the front desk, manager and
// directors consoles. Loaded after system.js and uses its api(), state,
// money(), esc(), ref(), session, canManage() and isCeo().
(function () {
  const st = () => window.__pos || (window.__pos = {
    cats: [], menu: [], tabs: [], lines: [],
    ready: false, sel: { outlet: document.body.dataset.outlet || "restaurant", tab: null }, notice: "",
  });

  const M = (n) => (typeof money === "function" ? money(n) : "UGX " + Number(n || 0).toLocaleString());
  const day = (d) => (typeof localDate === "function" ? localDate(d) : new Date(d).toISOString().slice(0, 10));
  const today = () => day(Date.now());
  const lineTotal = (l) => Number(l.qty || 0) * Number(l.unit_price || 0);
  const linesOf = (id) => st().lines.filter((l) => l.tab_id === id);
  const tabBase = (id) => linesOf(id).reduce((a, l) => a + lineTotal(l), 0);
  // The till charges what the desk charges: service charge, tax and rounding all
  // come from the settings centre, through the same splitTax() the folio uses.
  const split = (amount) => (typeof splitTax === "function" ? splitTax(amount) : { net: amount, service: 0, tax: 0, gross: amount });
  const tabTotals = (id) => split(tabBase(id));
  const tabTotal = (id) => tabTotals(id).gross;
  const openTabs = () => st().tabs.filter((t) => t.status === "Open");
  const isManager = () => (typeof canManage === "function" ? canManage() : false);

  async function load() {
    const s = st();
    const [cats, menu, tabs, lines] = await Promise.all([
      api("menu_categories?select=*&order=sort_order").catch(() => null),
      api("menu_items?select=*&order=name").catch(() => null),
      api("pos_tabs?select=*&order=opened_at.desc&limit=300").catch(() => null),
      api("pos_tab_items?select=*&order=created_at").catch(() => null),
    ]);
    s.cats = cats || [];
    s.menu = menu || [];
    s.tabs = tabs || [];
    s.lines = lines || [];
    s.ready = Boolean(cats && menu && tabs && lines);
    s.notice = s.ready
      ? ""
      : "The restaurant and bar collections are not set up in this Firestore project yet. Ask the CEO to add menu items in the Manager console, then reload. The hotel side keeps working meanwhile.";
    if (s.sel.tab && !s.tabs.some((t) => t.id === s.sel.tab && t.status === "Open")) s.sel.tab = null;
  }

  // Money taken today by outlet, read from the one payments ledger.
  function todayBy(kind) {
    const t = today();
    return (state.payments || [])
      .filter((p) => p.status === "Completed" && p.kind === kind && (p.created_at || "").slice(0, 10) === t)
      .reduce((a, p) => a + Number(p.amount || 0), 0);
  }

  // Two tiles for the manager and directors dashboards.
  function kpis() {
    const s = st();
    if (!s.ready) return [];
    return [
      ["Restaurant today", M(todayBy("Restaurant"))],
      ["Bar today", M(todayBy("Bar"))],
      ["Open bills", M(openTabs().reduce((a, t) => a + tabTotal(t.id), 0))],
    ];
  }

  async function openTab() {
    const s = st();
    const table = (document.getElementById("pos-table") || {}).value || "";
    const outlet = s.sel.outlet;
    const me = (state.me && state.me.id) || null;
    const [row] = await api("pos_tabs?select=*", {
      method: "POST",
      headers: { Prefer: "return=representation" },
      body: {
        tab_ref: (typeof ref === "function" ? ref(outlet === "bar" ? "BAR" : "REST") : String(Date.now())),
        outlet, table_no: table || null, opened_by: me, status: "Open",
      },
    });
    s.sel.tab = row.id;
    await load();
    renderConsole();
  }

  async function addItem(itemId) {
    const s = st();
    if (!s.sel.tab) throw new Error("Open a bill first, or tap one from the list.");
    const item = s.menu.find((m) => m.id === itemId);
    if (!item) return;
    const existing = s.lines.find((l) => l.tab_id === s.sel.tab && l.item_id === itemId);
    if (existing) {
      await api(`pos_tab_items?id=eq.${existing.id}`, { method: "PATCH", body: { qty: Number(existing.qty) + 1 } });
    } else {
      await api("pos_tab_items", {
        method: "POST",
        body: { tab_id: s.sel.tab, item_id: item.id, name: item.name, qty: 1, unit_price: Number(item.price) },
      });
    }
    await load();
    renderConsole();
  }

  async function removeLine(id) {
    await api(`pos_tab_items?id=eq.${id}`, { method: "DELETE" });
    await load();
    renderConsole();
  }

  async function settle() {
    const s = st();
    const tab = s.tabs.find((t) => t.id === s.sel.tab);
    if (!tab) throw new Error("Pick a bill to settle.");
    if (!linesOf(tab.id).length) throw new Error("Nothing on this bill yet.");
    const method = (document.getElementById("pos-method") || {}).value || "Cash";
    const t = tabTotals(tab.id);
    if (!confirm(`Take ${M(t.gross)} for ${tab.tab_ref || "this bill"}?` + (t.tax ? ` Includes ${M(t.tax)} tax.` : ""))) return;
    // One call: the payment, the closed bill and any stock the menu consumes are
    // written together, so a dropped connection can never leave a paid bill open.
    // The fallback keeps a demo working before the functions are deployed; it
    // still records the tax, it just cannot promise the same atomicity.
    const printed = await callFn("settleTab", { tabId: tab.id, method }, async () => {
      const pay = tabTotals(tab.id);
      const [row] = await api("payments", {
        method: "POST",
        headers: { Prefer: "return=representation" },
        body: {
          receipt_number: (typeof ref === "function" ? ref(tab.outlet === "bar" ? "BAR" : "REST") : String(Date.now())),
          guest_id: tab.guest_id || null,
          amount: pay.gross, net: pay.net, service: pay.service, tax: pay.tax,
          tax_rate: Number(state.settings.tax_rate || 0),
          method,
          kind: tab.outlet === "bar" ? "Bar" : "Restaurant",
          status: "Completed",
          processed_by: (session && session.user ? session.user.email : null),
          tab_id: tab.id,
          created_at: new Date().toISOString(),
        },
      });
      await api(`pos_tabs?id=eq.${tab.id}`, { method: "PATCH", body: { status: "Closed", closed_at: new Date().toISOString(), subtotal: pay.net, service: pay.service, tax: pay.tax, total: pay.gross } });
      return { paymentId: row && row.id, amount: pay.gross };
    });
    s.sel.tab = null;
    await load();
    if (typeof loadData === "function") { try { await loadData(); } catch (e) { /* the till still works */ } }
    renderConsole();
    if (printed && printed.paymentId && window.BOOKS) BOOKS.printPayment(printed.paymentId);
  }

  async function chargeToRoom() {
    const s = st();
    const tab = s.tabs.find((t) => t.id === s.sel.tab);
    if (!tab) throw new Error("Pick a bill first.");
    const roomId = (document.getElementById("pos-room") || {}).value;
    if (!roomId) throw new Error("Choose the room to charge.");
    const b = (state.bookings || []).find((x) => x.id === roomId && x.status === "Checked In");
    if (!b) throw new Error("Nobody is checked in to that room.");
    if (!linesOf(tab.id).length) throw new Error("Nothing on this bill yet.");
    const t = tabTotals(tab.id);
    if (!confirm(`Charge ${M(t.gross)} to room ${b.rooms ? b.rooms.room_number : ""}?`)) return;
    // Charged, not Completed: the bill sits on the guest's folio as money owed
    // until the desk takes payment for it. Written in the same transaction.
    await callFn("settleTab", { tabId: tab.id, bookingId: b.id }, async () => {
      const pay = tabTotals(tab.id);
      await api("payments", {
        method: "POST",
        body: {
          receipt_number: (typeof ref === "function" ? ref(tab.outlet === "bar" ? "BAR" : "REST") : String(Date.now())),
          booking_id: b.id,
          guest_id: b.guest_id || null,
          amount: pay.gross, net: pay.net, service: pay.service, tax: pay.tax,
          tax_rate: Number(state.settings.tax_rate || 0),
          method: "Room charge",
          kind: tab.outlet === "bar" ? "Bar" : "Restaurant",
          status: "Charged",
          processed_by: (session && session.user ? session.user.email : null),
          tab_id: tab.id,
          created_at: new Date().toISOString(),
        },
      });
      await api(`pos_tabs?id=eq.${tab.id}`, { method: "PATCH", body: { status: "Closed", closed_at: new Date().toISOString(), subtotal: pay.net, service: pay.service, tax: pay.tax, total: pay.gross } });
      return { chargedToRoom: true };
    });
    s.sel.tab = null;
    await load();
    if (typeof loadData === "function") { try { await loadData(); } catch (e) { /* the till still works */ } }
    renderConsole();
    alert(`Charged ${M(t.gross)} to room ${b.rooms ? b.rooms.room_number : ""}.`);
  }

  async function voidTab() {
    const s = st();
    const tab = s.tabs.find((t) => t.id === s.sel.tab);
    if (!tab) return;
    if (!confirm(`Void ${tab.tab_ref}? No money is recorded and the bill disappears from the open list.`)) return;
    await api(`pos_tabs?id=eq.${tab.id}`, { method: "PATCH", body: { status: "Void", closed_at: new Date().toISOString() } });
    if (window.BOOKS) BOOKS.logEvent("Bill voided", `${tab.tab_ref} · ${M(tabTotal(tab.id))}`);
    s.sel.tab = null;
    await load();
    renderConsole();
  }

  function menuModal() {
    if (typeof openModal !== "function") return;
    openModal("Add a menu item", [
      { name: "name", label: "Item", required: true },
      { name: "price", label: "Price", type: "number", step: "500", required: true, value: 0 },
      { name: "outlet", label: "Sold in", type: "select", options: [{ value: "restaurant", label: "Restaurant" }, { value: "bar", label: "Bar" }] },
      { name: "category", label: "Category" },
      // The recipe: what this dish takes off the shelf when it is sold. Without
      // it, food cost and stock value drift apart from what the kitchen actually
      // used.
      { name: "stock_item_id", label: "Takes stock item (optional)", type: "select", options: [{ value: "", label: "Nothing" }].concat((state.stockItems || []).map((it) => ({ value: it.id, label: it.name }))) },
      { name: "stock_per_unit", label: "How much per plate or bottle", type: "number", step: "0.01", value: 1 },
    ], async () => {
      const f = fieldValues();
      if (!f.name) throw new Error("Give the item a name.");
      let categoryId = null;
      if (f.category) {
        const found = st().cats.find((c) => c.name.toLowerCase() === String(f.category).toLowerCase());
        if (found) categoryId = found.id;
        else {
          const [c] = await api("menu_categories?select=*", { method: "POST", headers: { Prefer: "return=representation" }, body: { name: f.category, outlet: f.outlet } });
          categoryId = c.id;
        }
      }
      await api("menu_items", {
        method: "POST",
        body: {
          name: f.name,
          price: Number(f.price),
          outlet: f.outlet,
          category_id: categoryId,
          active: true,
          stock_item_id: f.stock_item_id || null,
          stock_per_unit: f.stock_item_id ? Number(f.stock_per_unit || 1) : null,
        },
      });
      closeModal();
      await load();
      renderConsole();
    });
  }

  function render() {
    const body = document.getElementById("pos-body");
    if (!body) return;
    const s = st();
    const tools = document.getElementById("pos-tools");

    if (!s.ready) {
      if (tools) tools.innerHTML = "";
      body.innerHTML = `<div class="notice">
        <strong>Restaurant and bar are not switched on yet</strong>
        <p style="margin:0 0 6px">${esc(s.notice)}</p>
        <p style="margin:0" class="sub">The room rack, bookings, payments and reports are unaffected.</p>
      </div>`;
      return;
    }

    const outlet = s.sel.outlet;
    const menu = s.menu.filter((m) => m.outlet === outlet && m.active !== false);
    const tabs = openTabs().filter((t) => t.outlet === outlet);
    const sel = s.tabs.find((t) => t.id === s.sel.tab && t.status === "Open") || null;
    const lines = sel ? s.lines.filter((l) => l.tab_id === sel.id) : [];
    const bill = sel ? tabTotals(sel.id) : { net: 0, service: 0, tax: 0, gross: 0 };
    const total = bill.gross;
    const label = outlet === "bar" ? "Bar" : "Restaurant";
    const inHouse = (state.bookings || []).filter((b) => b.status === "Checked In");

    if (tools) {
      const pinned = Boolean(document.body.dataset.outlet);
      tools.innerHTML = `
        ${pinned ? `<span class="tag">${label}</span>` : `<div class="seg">
          <button data-pos="outlet" data-v="restaurant" class="${outlet === "restaurant" ? "on" : ""}">Restaurant</button>
          <button data-pos="outlet" data-v="bar" class="${outlet === "bar" ? "on" : ""}">Bar</button>
        </div>`}
        <label class="sub" style="display:flex;align-items:center;gap:8px">Table or room
          <input id="pos-table" placeholder="e.g. 4" style="width:104px">
        </label>
        <button class="primary" data-pos="open">Open a ${label.toLowerCase()} bill</button>
        ${isManager() ? `<button class="ghost" data-pos="menu">Add menu item</button>` : ""}`;
    }

    const kpi = [
      ["Open bills", String(tabs.length)],
      ["Open value", M(tabs.reduce((a, t) => a + tabTotal(t.id), 0))],
      ["Restaurant today", M(todayBy("Restaurant"))],
      ["Bar today", M(todayBy("Bar"))],
    ].map(([k, v]) => `<div class="kpi"><span>${k}</span><strong>${esc(v)}</strong></div>`).join("");

    const tabChips = tabs.length
      ? tabs.map((t) => `<button class="tab-chip ${sel && sel.id === t.id ? "on" : ""}" data-pos="select" data-id="${t.id}">
          <span><span class="ref">${esc(t.tab_ref)}</span><br><span class="meta">${esc(t.table_no ? "Table " + t.table_no : "No table")} · ${new Date(t.opened_at).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" })}</span></span>
          <span class="val">${M(tabTotal(t.id))}</span>
        </button>`).join("")
      : `<div class="empty"><strong>No open bills</strong>Open one to start selling.</div>`;

    const billLines = lines.length
      ? lines.map((l) => `<div class="bill-line">
          <span><span class="nm">${esc(l.name)}</span><br><span class="qt">${Number(l.qty)} × ${M(l.unit_price)}</span></span>
          <span class="am">${M(lineTotal(l))}</span>
          <button data-pos="del" data-id="${l.id}" title="Remove line">Remove</button>
        </div>`).join("")
      : `<div class="empty"><strong>${sel ? "Nothing on this bill yet" : "No bill selected"}</strong>${sel ? "Tap a menu item to add it." : "Pick a bill on the left, or open a new one."}</div>`;

    const menuCards = menu.length
      ? menu.map((m) => `<button class="menu-item ${m.outlet === "bar" ? "bar" : ""}" data-pos="add" data-id="${m.id}">
          <strong>${esc(m.name)}</strong><span>${M(m.price)}</span>
        </button>`).join("")
      : `<div class="empty"><strong>No items yet</strong>${isManager() ? "Use Add menu item to build this menu." : "Ask the manager to add items."}</div>`;

    body.innerHTML = `
      <div class="kpis">${kpi}</div>
      <div class="pos-grid" style="margin-top:14px">
        <div class="pos-panel">
          <header><h3>${label} menu</h3><span class="sub">${menu.length} item${menu.length === 1 ? "" : "s"}</span></header>
          <div class="body"><div class="menu-grid">${menuCards}</div></div>
        </div>
        <div class="pos-panel">
          <header><h3>${sel ? esc(sel.tab_ref) : "Open bills"}</h3>
            <span class="sub">${tabs.length} open</span></header>
          <div class="body">
            ${sel ? `
              <div style="margin-bottom:6px"><span class="tag">${esc(sel.table_no ? "Table " + sel.table_no : "No table")}</span></div>
              ${billLines}
              ${bill.service ? `<div class="bill-total" style="font-size:13px;opacity:.75"><span>Service</span><span>${M(bill.service)}</span></div>` : ""}
              ${bill.tax ? `<div class="bill-total" style="font-size:13px;opacity:.75"><span>${esc((state.settings && state.settings.tax_label) || "VAT")}</span><span>${M(bill.tax)}</span></div>` : ""}
              <div class="bill-total"><span>Total</span><strong>${M(total)}</strong></div>
              <div style="display:grid;gap:8px;margin-top:12px">
                <select id="pos-method">${["Cash", "MTN Mobile Money", "Airtel Money", "Bank transfer", "Debit card", "Credit card"].map((m) => `<option>${m}</option>`).join("")}</select>
                <button class="primary" data-pos="settle" ${lines.length ? "" : "disabled"}>Settle ${M(total)}</button>
                ${inHouse.length && String(state.settings.allow_room_charge || "true") !== "false" ? `<select id="pos-room">
                  <option value="">Charge to room…</option>
                  ${inHouse.map((b) => `<option value="${b.id}">Room ${esc(b.rooms ? b.rooms.room_number : "?")} · ${esc(b.guests ? b.guests.full_name : "Guest")}</option>`).join("")}
                </select>
                <button class="ghost" data-pos="room" ${lines.length ? "" : "disabled"}>Charge ${M(total)} to the room</button>` : ""}
                <div class="row" style="gap:8px">
                  <button class="ghost" data-pos="back" style="flex:1">Back to bills</button>
                  ${(typeof canDeleteTx === "function" ? canDeleteTx() : false) ? `<button class="ghost" data-pos="void" style="flex:1">Void bill</button>` : ""}
                </div>
              </div>` : `
              ${tabChips}`}
          </div>
        </div>
      </div>`;
  }

  document.addEventListener("click", async (e) => {
    const btn = e.target.closest("[data-pos]");
    if (!btn) return;
    const act = btn.dataset.pos;
    try {
      if (act === "outlet" && !document.body.dataset.outlet) { st().sel.outlet = btn.dataset.v; st().sel.tab = null; render(); }
      if (act === "room") await chargeToRoom();
      if (act === "open") await openTab();
      if (act === "select") { st().sel.tab = btn.dataset.id; render(); }
      if (act === "add") await addItem(btn.dataset.id);
      if (act === "del") await removeLine(btn.dataset.id);
      if (act === "settle") await settle();
      if (act === "void") await voidTab();
      if (act === "menu") menuModal();
      if (act === "back") { st().sel.tab = null; render(); }
    } catch (err) { alert(err.message); }
  });

  window.POS = { load, render, kpis };
})();
