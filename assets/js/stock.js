// Derycode Hotel · stock and purchasing.
// Every quantity that changes writes a movement, so a count always has a trail
// behind it. Value comes from the cost the item carries, or from the last
// purchase when the hotel chooses that method. Nothing is estimated.
window.STOCK = (function () {
  const S = () => state;
  const items = () => S().stockItems || [];
  const cats = () => S().stockCategories || [];
  const sups = () => S().suppliers || [];
  const moves = () => S().stockMoves || [];
  const orders = () => S().purchaseOrders || [];

  const UNITS = ["piece", "bottle", "crate", "kg", "g", "litre", "ml", "packet", "box", "roll", "set"];
  const DEPTS = ["Restaurant", "Bar", "Kitchen", "Housekeeping", "Front desk", "Maintenance"];
  const KINDS = ["Purchase", "Issue", "Waste", "Adjustment", "Return"];

  const num = (v) => Number(v || 0);
  const qty = (v) => Number(v || 0).toLocaleString();
  const by = () => (session && session.user ? session.user.email : "");
  const canStock = () => (typeof canDo === "function" ? canDo("manage_inventory") : canManage());

  let poDraft = null;
  let wired = false;

  // ── the figures ──────────────────────────────────────────────────────────
  function lastCost(itemId) {
    const bought = moves()
      .filter((m) => m.item_id === itemId && m.kind === "Purchase" && num(m.unit_cost) > 0)
      .sort((a, b) => String(b.created_at).localeCompare(String(a.created_at)));
    return bought.length ? num(bought[0].unit_cost) : null;
  }
  function costOf(it) {
    if (String(S().settings.stock_valuation || "cost") === "last") {
      const lc = lastCost(it.id);
      if (lc !== null) return lc;
    }
    return num(it.unit_cost);
  }
  const valueOf = (it) => num(it.qty) * costOf(it);
  const stockValue = () => items().reduce((a, it) => a + valueOf(it), 0);
  const lowStock = () => items().filter((it) => it.active !== false && num(it.qty) <= num(it.reorder_level || 0));
  const openOrders = () => orders().filter((o) => ["Draft", "Needs approval", "Approved", "Sent"].includes(o.status));
  const approvalOver = () => num(S().settings.purchase_approval_over || 0);

  const poTotal = (lines) => (lines || []).reduce((a, l) => a + num(l.qty) * num(l.unit_cost), 0);
  function statusFor(total) {
    const limit = approvalOver();
    return limit > 0 && total > limit ? "Needs approval" : "Draft";
  }

  // ── small helpers ────────────────────────────────────────────────────────
  const nameOf = (id, list, field) => {
    const r = (list || []).find((x) => x.id === id);
    return r ? r[field || "name"] : "";
  };
  const catName = (id) => nameOf(id, cats()) || "Uncategorised";
  const supName = (id) => nameOf(id, sups()) || "";
  const itemName = (id) => nameOf(id, items()) || "removed item";
  const when = (v) => String(v || "").slice(0, 16).replace("T", " ");

  async function reload() {
    await loadData();
    renderConsole();
  }
  function trail(action, detail) {
    if (window.BOOKS && BOOKS.logEvent) BOOKS.logEvent(action, detail);
  }

  // ── the screen ───────────────────────────────────────────────────────────
  function render() {
    const body = $("stock-body");
    if (!body) return;
    const low = lowStock();
    const value = stockValue();
    const method = String(S().settings.stock_valuation || "cost") === "last" ? "last purchase cost" : "item cost";

    body.innerHTML = `
      <div class="kpis">
        <div class="kpi"><span>Items tracked</span><strong>${items().length}</strong></div>
        <div class="kpi"><span>Stock value</span><strong>${money(value)}</strong></div>
        <div class="kpi"><span>At or below reorder</span><strong>${low.length}</strong></div>
        <div class="kpi"><span>Open purchase orders</span><strong>${openOrders().length}</strong></div>
      </div>
      <p class="sub" style="margin:6px 0 18px">Valued at ${esc(method)}. ${approvalOver() > 0 ? `Orders above ${money(approvalOver())} need the owner's approval.` : "No approval limit is set."}</p>

      ${low.length ? `<div class="card" style="padding:16px;margin-bottom:18px;border-color:var(--warn)">
        <h3 style="margin:0 0 10px">Reorder now</h3>
        <div class="table-wrap"><table><thead><tr><th>Item</th><th>Department</th><th class="num">In stock</th><th class="num">Reorder at</th><th class="num">Suggested</th><th></th></tr></thead><tbody>
        ${low.map((it) => `<tr><td><strong>${esc(it.name)}</strong></td><td>${esc(it.department || "")}</td>
          <td class="num">${qty(it.qty)} ${esc(it.unit || "")}</td><td class="num">${qty(it.reorder_level)}</td>
          <td class="num">${qty(Math.max(num(it.reorder_level) * 2 - num(it.qty), 0))}</td>
          <td>${canStock() ? `<button class="mini" data-stock-act="receive" data-id="${it.id}">Receive</button>` : ""}</td></tr>`).join("")}
        </tbody></table></div></div>` : ""}

      <div class="section-head" style="margin-top:6px">
        <h2>Stock items</h2>
        ${canStock() ? `<button class="primary" data-stock-act="add-item">Add item</button>` : ""}
      </div>
      <div class="table-wrap"><table><thead><tr><th>Item</th><th>Category</th><th>Department</th><th class="num">In stock</th><th class="num">Unit cost</th><th class="num">Value</th><th class="num">Reorder at</th><th>Expiry</th><th></th></tr></thead><tbody>
      ${items().length ? items().map((it) => `<tr>
        <td><strong>${esc(it.name)}</strong></td><td>${esc(catName(it.category_id))}</td><td>${esc(it.department || "")}</td>
        <td class="num">${qty(it.qty)} ${esc(it.unit || "")}</td>
        <td class="num">${money(costOf(it))}</td><td class="num">${money(valueOf(it))}</td>
        <td class="num">${qty(it.reorder_level)}</td>
        <td class="muted">${esc(it.expiry_date || "")}</td>
        <td>${canStock() ? `<button class="mini ghost" data-stock-act="move" data-id="${it.id}">Move</button>
          <button class="mini ghost" data-stock-act="edit-item" data-id="${it.id}">Edit</button>` : ""}</td></tr>`).join("")
        : `<tr><td colspan="9" class="empty">No stock items yet. Add the first one, or receive a purchase order.</td></tr>`}
      </tbody></table></div>

      <div class="grid2" style="margin-top:22px">
        <div class="card" style="padding:16px">
          <div class="row" style="justify-content:space-between"><h3 style="margin:0">Suppliers</h3>
          ${canStock() ? `<button class="mini" data-stock-act="add-supplier">Add</button>` : ""}</div>
          <div class="table-wrap" style="margin-top:10px"><table><thead><tr><th>Name</th><th>Phone</th><th>Email</th></tr></thead><tbody>
          ${sups().length ? sups().map((s) => `<tr><td><strong>${esc(s.name)}</strong></td><td>${esc(s.phone || "")}</td><td class="muted">${esc(s.email || "")}</td></tr>`).join("")
            : `<tr><td colspan="3" class="empty">No suppliers yet.</td></tr>`}
          </tbody></table></div>
        </div>
        <div class="card" style="padding:16px">
          <div class="row" style="justify-content:space-between"><h3 style="margin:0">Categories</h3>
          ${canStock() ? `<button class="mini" data-stock-act="add-category">Add</button>` : ""}</div>
          <div class="chips" style="margin-top:12px">
          ${cats().length ? cats().map((c) => `<span class="tag">${esc(c.name)}</span>`).join("") : `<span class="muted">No categories yet.</span>`}
          </div>
        </div>
      </div>

      <div class="section-head" style="margin-top:22px">
        <h2>Purchase orders</h2>
        ${canStock() ? `<button class="primary" data-stock-act="po-new">New order</button>` : ""}
      </div>
      ${poDraft ? `<div class="card" style="padding:16px;margin-bottom:14px;border-color:var(--info)">
        <h3 style="margin:0 0 8px">Draft order ${esc(supName(poDraft.supplier_id) || "(choose a supplier)")}</h3>
        <div class="table-wrap"><table><thead><tr><th>Item</th><th class="num">Qty</th><th class="num">Unit cost</th><th class="num">Line total</th><th></th></tr></thead><tbody>
        ${poDraft.lines.length ? poDraft.lines.map((l, i) => `<tr><td>${esc(itemName(l.item_id))}</td><td class="num">${qty(l.qty)}</td>
          <td class="num">${money(l.unit_cost)}</td><td class="num">${money(num(l.qty) * num(l.unit_cost))}</td>
          <td><button class="mini ghost" data-stock-act="po-drop" data-id="${i}">Remove</button></td></tr>`).join("")
          : `<tr><td colspan="5" class="empty">No lines yet.</td></tr>`}
        </tbody></table></div>
        <div class="row" style="justify-content:space-between;margin-top:12px">
          <strong>Total ${money(poTotal(poDraft.lines))}</strong>
          <span><button class="ghost" data-stock-act="po-cancel">Cancel</button>
          <button class="ghost" data-stock-act="po-line">Add line</button>
          <button class="primary" data-stock-act="po-save">Save order</button></span>
        </div>
      </div>` : ""}
      <div class="table-wrap"><table><thead><tr><th>Order</th><th>Supplier</th><th>Status</th><th class="num">Total</th><th>Raised</th><th></th></tr></thead><tbody>
      ${orders().length ? orders().map((o) => `<tr>
        <td><strong>${esc(o.po_number)}</strong></td><td>${esc(supName(o.supplier_id))}</td>
        <td><span class="tag">${esc(o.status)}</span></td><td class="num">${money(o.total)}</td>
        <td class="muted">${esc(when(o.created_at))}</td>
        <td>${canStock() && o.status === "Needs approval" && isCeo() ? `<button class="mini" data-stock-act="po-approve" data-id="${o.id}">Approve</button>` : ""}
          ${canStock() && ["Approved", "Sent"].includes(o.status) ? `<button class="mini ghost" data-stock-act="po-receive" data-id="${o.id}">Receive</button>` : ""}</td></tr>`).join("")
        : `<tr><td colspan="6" class="empty">No purchase orders yet.</td></tr>`}
      </tbody></table></div>

      <div class="section-head" style="margin-top:22px"><h2>Recent movements</h2></div>
      <div class="table-wrap"><table><thead><tr><th>When</th><th>Item</th><th>Movement</th><th class="num">Qty</th><th>Note</th><th>By</th></tr></thead><tbody>
      ${moves().length ? moves().slice(0, 40).map((m) => `<tr><td class="muted">${esc(when(m.created_at))}</td>
        <td><strong>${esc(itemName(m.item_id))}</strong></td><td>${esc(m.kind)}</td>
        <td class="num">${num(m.qty) > 0 ? "+" : ""}${qty(m.qty)}</td>
        <td class="muted">${esc(m.note || "")}</td><td class="muted">${esc(m.by || "")}</td></tr>`).join("")
        : `<tr><td colspan="6" class="empty">No stock has moved yet.</td></tr>`}
      </tbody></table></div>`;

    if (!wired) {
      body.addEventListener("click", onClick);
      wired = true;
    }
  }

  // ── actions ──────────────────────────────────────────────────────────────
  async function onClick(e) {
    const b = e.target.closest("[data-stock-act]");
    if (!b) return;
    const act = b.dataset.stockAct, id = b.dataset.id;
    try {
      if (act === "add-category") return categoryModal();
      if (act === "add-supplier") return supplierModal();
      if (act === "add-item") return itemModal();
      if (act === "edit-item") return itemModal(items().find((x) => x.id === id));
      if (act === "move") return moveModal(items().find((x) => x.id === id));
      if (act === "receive") return moveModal(items().find((x) => x.id === id), "Purchase");
      if (act === "po-new") return poSupplierModal();
      if (act === "po-line") return poLineModal();
      if (act === "po-drop") { poDraft.lines.splice(Number(id), 1); return render(); }
      if (act === "po-cancel") { poDraft = null; return render(); }
      if (act === "po-save") return poSave();
      if (act === "po-approve") return poApprove(id);
      if (act === "po-receive") return poReceive(id);
    } catch (err) {
      alert(err.message);
    }
  }

  function categoryModal() {
    openModal("New category", [{ name: "name", label: "Category name", required: true }], async () => {
      const f = fieldValues();
      await api("stockCategories", { method: "POST", body: { name: f.name, sort_order: cats().length + 1, created_at: new Date().toISOString() } });
      closeModal(); await reload();
    });
  }

  function supplierModal() {
    openModal("New supplier", [
      { name: "name", label: "Supplier name", required: true },
      { name: "phone", label: "Phone" },
      { name: "email", label: "Email" },
      { name: "notes", label: "Notes", type: "textarea" },
    ], async () => {
      const f = fieldValues();
      await api("suppliers", { method: "POST", body: { name: f.name, phone: f.phone || "", email: f.email || "", notes: f.notes || "", active: true, created_at: new Date().toISOString() } });
      closeModal(); await reload();
    });
  }

  function itemModal(item) {
    const editing = !!item;
    openModal(editing ? "Edit item" : "New stock item", [
      { name: "name", label: "Item name", required: true, value: editing ? item.name : "" },
      { name: "category_id", label: "Category", type: "select", options: [{ value: "", label: "Uncategorised" }, ...cats().map((c) => ({ value: c.id, label: c.name }))], value: editing ? item.category_id || "" : "" },
      { name: "department", label: "Department", type: "select", options: DEPTS.map((d) => ({ value: d, label: d })), value: editing ? item.department || DEPTS[0] : DEPTS[0] },
      { name: "unit", label: "Unit", type: "select", options: UNITS.map((u) => ({ value: u, label: u })), value: editing ? item.unit || "piece" : "piece" },
      { name: "qty", label: editing ? "Quantity in stock" : "Opening quantity", type: "number", step: "1", value: editing ? item.qty : 0 },
      { name: "reorder_level", label: "Reorder at", type: "number", step: "1", value: editing ? item.reorder_level : (S().settings.default_reorder_level || 0) },
      { name: "unit_cost", label: "Unit cost", type: "number", step: "100", value: editing ? item.unit_cost : 0 },
      { name: "expiry_date", label: "Expiry date", type: "date", value: editing ? item.expiry_date || "" : "" },
    ], async () => {
      const f = fieldValues();
      if (Number(f.qty) < 0) throw new Error("Quantity cannot be negative.");
      const body = {
        name: f.name, category_id: f.category_id || null, department: f.department, unit: f.unit,
        qty: Number(f.qty || 0), reorder_level: Number(f.reorder_level || 0),
        unit_cost: Number(f.unit_cost || 0), expiry_date: f.expiry_date || "", active: true,
      };
      // The quantity is never written straight onto the item: the difference is
      // sent as a movement, so the journal and the shelf always agree even if
      // somebody else sold something while this form was open.
      const { qty, ...rest } = body;
      if (editing) {
        await api(`stockItems?id=eq.${item.id}`, { method: "PATCH", body: rest });
        const delta = Number(f.qty) - Number(item.qty);
        if (delta !== 0) {
          await FB.call("moveStock", { itemId: item.id, kind: "Adjustment", qty: delta, note: "Corrected on the item form" });
        }
      } else {
        const [created] = await api("stockItems", { method: "POST", body: { ...rest, qty: 0, created_at: new Date().toISOString() } });
        if (Number(f.qty) > 0) {
          await FB.call("moveStock", { itemId: created.id, kind: "Purchase", qty: Number(f.qty), unit_cost: Number(f.unit_cost || 0), note: "Opening stock" });
        }
      }
      closeModal(); await reload();
    });
  }

  function moveModal(item, kind) {
    if (!item) return;
    openModal(`Move stock · ${item.name}`, [
      { name: "kind", label: "Movement", type: "select", options: KINDS.map((k) => ({ value: k, label: k })), value: kind || "Issue" },
      { name: "qty", label: "Quantity", type: "number", step: "1", required: true, value: 1 },
      { name: "unit_cost", label: "Unit cost (purchases and returns)", type: "number", step: "100", value: costOf(item) },
      { name: "note", label: "Note", value: "" },
    ], async () => {
      const f = fieldValues();
      const amount = Number(f.qty || 0);
      if (!amount) throw new Error("Enter a quantity.");
      const outgoing = f.kind === "Issue" || f.kind === "Waste";
      const signed = outgoing ? -Math.abs(amount) : Math.abs(amount);
      // The server applies the movement inside a transaction, so two people
      // counting at once cannot overwrite each other.
      await callFn("moveStock", {
        itemId: item.id, kind: f.kind, qty: signed,
        unit_cost: f.kind === "Purchase" ? Number(f.unit_cost || 0) : 0,
        note: f.note || "",
      }, async () => {
        const next = Number(item.qty || 0) + signed;
        if (next < 0) throw new Error(`${item.name} only has ${item.qty} ${item.unit || ""} in stock.`);
        const patch = { qty: next };
        if (f.kind === "Purchase" && Number(f.unit_cost) > 0) patch.unit_cost = Number(f.unit_cost);
        await api(`stockItems?id=eq.${item.id}`, { method: "PATCH", body: patch });
        await api("stockMoves", { method: "POST", body: {
          item_id: item.id, kind: f.kind, qty: signed,
          unit_cost: f.kind === "Purchase" ? Number(f.unit_cost || 0) : 0,
          note: f.note || "", by: by(), created_at: new Date().toISOString(),
        } });
        return { itemId: item.id };
      });
      trail("Stock movement", `${f.kind} ${Math.abs(signed)} ${item.unit || ""} of ${item.name}`);
      closeModal(); await reload();
    });
  }

  function poSupplierModal() {
    if (!sups().length) throw new Error("Add a supplier first.");
    openModal("New purchase order", [
      { name: "supplier_id", label: "Supplier", type: "select", required: true, options: sups().map((s) => ({ value: s.id, label: s.name })) },
    ], async () => {
      const f = fieldValues();
      poDraft = { supplier_id: f.supplier_id, lines: [] };
      closeModal(); render();
    });
  }

  function poLineModal() {
    if (!poDraft) return;
    if (!items().length) throw new Error("Add a stock item first.");
    openModal("Add a line", [
      { name: "item_id", label: "Item", type: "select", required: true, options: items().map((i) => ({ value: i.id, label: `${i.name} (${i.qty} ${i.unit || ""})` })) },
      { name: "qty", label: "Quantity", type: "number", step: "1", required: true, value: 1 },
      { name: "unit_cost", label: "Unit cost", type: "number", step: "100", required: true, value: 0 },
    ], async () => {
      const f = fieldValues();
      if (Number(f.qty) <= 0) throw new Error("Enter a quantity.");
      poDraft.lines.push({ item_id: f.item_id, qty: Number(f.qty), unit_cost: Number(f.unit_cost || 0) });
      closeModal(); render();
    });
  }

  async function poSave() {
    if (!poDraft) return;
    if (!poDraft.supplier_id) throw new Error("Choose a supplier.");
    if (!poDraft.lines.length) throw new Error("Add at least one line.");
    const total = poTotal(poDraft.lines);
    const prefix = S().settings.po_prefix || "PO";
    const number = `${prefix}-${new Date().toISOString().slice(2, 10).replace(/-/g, "")}-${String(orders().length + 1).padStart(3, "0")}`;
    await api("purchaseOrders", { method: "POST", body: {
      po_number: number, supplier_id: poDraft.supplier_id, status: statusFor(total),
      lines: poDraft.lines, total, note: "", by: by(), created_at: new Date().toISOString(),
    } });
    trail("Purchase order", `${number} raised for ${money(total)}`);
    poDraft = null;
    await reload();
  }

  async function poApprove(id) {
    const o = orders().find((x) => x.id === id);
    if (!o) return;
    if (!confirm(`Approve ${o.po_number} for ${money(o.total)}?`)) return;
    await api(`purchaseOrders?id=eq.${id}`, { method: "PATCH", body: { status: "Approved", approved_by: by(), approved_at: new Date().toISOString() } });
    trail("Purchase order approved", `${o.po_number} for ${money(o.total)}`);
    await reload();
  }

  async function poReceive(id) {
    const o = orders().find((x) => x.id === id);
    if (!o) return;
    if (o.status === "Received") return alert("This order was already received into stock.");
    if (!["Approved", "Sent"].includes(o.status)) return alert("Approve the order before receiving it.");
    if (!confirm(`Receive ${o.po_number}? This adds every line to stock, once.`)) return;
    // The status guard and the stock increase happen in one transaction, so a
    // double click or a second device cannot book the same delivery twice.
    try {
      await callFn("receivePurchaseOrder", { poId: id }, async () => {
        const stamp = new Date().toISOString();
        for (const line of o.lines || []) {
          const item = items().find((i) => i.id === line.item_id);
          if (!item) continue;
          await api(`stockItems?id=eq.${item.id}`, { method: "PATCH", body: {
            qty: Number(item.qty || 0) + Number(line.qty || 0),
            unit_cost: Number(line.unit_cost || 0) || Number(item.unit_cost || 0),
          } });
          await api("stockMoves", { method: "POST", body: {
            item_id: item.id, kind: "Purchase", qty: Number(line.qty || 0),
            unit_cost: Number(line.unit_cost || 0), note: o.po_number, by: by(), created_at: stamp,
          } });
        }
        await api(`purchaseOrders?id=eq.${id}`, { method: "PATCH", body: { status: "Received", received_by: by(), received_at: stamp } });
        return { poId: id };
      });
      trail("Purchase order received", `${o.po_number}, ${(o.lines || []).length} lines added to stock`);
    } catch (err) { alert(err.message); }
    await reload();
  }

  return { render, reload, stockValue, lowStock, poTotal, statusFor, costOf, valueOf, lastCost };
})();
