// Derycode Hotel · books: receipts, folio, night audit, exports, audit trail.
// Loaded after core.js and before views.js, so the desk, the tills and the
// consoles all read the same money. core.js owns the arithmetic; this file
// presents it and writes the audit rows.
(function () {
  const S = () => state;
  const day = (v) => (v || "").slice(0, 10);
  const when = (v) => (v ? String(v).slice(0, 16).replace("T", " ") : "");
  const nameOf = (p) => (p.guests ? p.guests.full_name : p.bookings ? p.bookings.booking_ref : "");

  // ── receipts ───────────────────────────────────────────────────────────────
  // Everything the hotel filled in under Settings, printed in the order a
  // receptionist would read it out.
  function hotelHead() {
    const set = S().settings || {};
    const name = set.trading_name || set.hotel_name || "Derycode Hotel";
    const place = [set.hotel_address, set.city, set.district, set.country].filter(Boolean).join(", ");
    const contact = [set.hotel_phone, set.hotel_phone2].filter(Boolean).join(" / ");
    const lines = [place, contact, set.hotel_email, set.website].filter(Boolean);
    const taxLine = [set.tin ? `TIN ${set.tin}` : "", set.tax_number ? `${taxLabel()} no. ${set.tax_number}` : ""].filter(Boolean).join("  ");
    const logo = isOn(set.show_logo) && set.logo_url
      ? `<img src="${esc(set.logo_url)}" alt="" style="max-height:52px;max-width:180px;display:block;margin:0 auto 8px">`
      : "";
    return `${logo}${set.receipt_header ? `<div style="font-size:11px;letter-spacing:.08em;text-transform:uppercase">${esc(set.receipt_header)}</div>` : ""}
      <h1 style="margin:0;font-size:19px;letter-spacing:-.01em">${esc(name)}</h1>
      ${lines.map((l) => `<div style="font-size:12px;color:#444">${esc(l)}</div>`).join("")}
      ${taxLine ? `<div style="font-size:11px;color:#444;margin-top:2px">${esc(taxLine)}</div>` : ""}`;
  }
  const isOn = (v) => v === true || String(v).toLowerCase() === "true";
  // 58mm and 80mm till rolls get a narrow page, A4 keeps the normal margin.
  function paperStyle() {
    const paper = String(S().settings.paper_size || "80mm");
    if (paper === "A4") return "";
    const mm = paper === "58mm" ? 58 : 80;
    return ` style="max-width:${mm === 58 ? 200 : 300}px;font-size:12px"`;
  }

  function moneyRow(label, value, bold) {
    return `<tr><td style="padding:4px 0${bold ? ";font-weight:700;border-top:1px solid #999" : ""}">${esc(label)}</td>
      <td style="padding:4px 0;text-align:right${bold ? ";font-weight:700;border-top:1px solid #999" : ""}">${esc(value)}</td></tr>`;
  }

  // A receipt always splits the money the guest handed over, so the tax line is
  // the tax inside that amount, never an invented extra.
  function receiptHTML(p) {
    const t = splitGross(p.amount, p);
    const rateUsed = p && p.tax_rate !== undefined && p.tax_rate !== null && p.tax_rate !== ""
      ? Number(p.tax_rate)
      : Number(S().settings.tax_rate || 0);
    const rows = [
      moneyRow("Subtotal", money(t.net)),
      rateUsed ? moneyRow(`${taxLabel()} ${rateUsed.toFixed(1).replace(/\.0$/, "")}%`, money(t.tax)) : "",
      moneyRow("Total paid", money(t.gross), true),
    ].join("");
    return `<div${paperStyle()} style="font-family:'Segoe UI',system-ui,sans-serif;color:#111">
      <div style="text-align:center;border-bottom:1px dashed #999;padding-bottom:10px;margin-bottom:10px">
        ${hotelHead()}
        <div style="margin-top:8px;font-size:12px;letter-spacing:.08em;text-transform:uppercase">${esc(p.status === "Charged" ? "Charge slip" : "Receipt")}</div>
      </div>
      <table style="width:100%;font-size:13px;border-collapse:collapse">
        ${moneyRow("Receipt", p.receipt_number || "")}
        ${moneyRow("Date", when(p.created_at))}
        ${nameOf(p) ? moneyRow("Guest", nameOf(p)) : ""}
        ${moneyRow("Type", p.kind || "Payment")}
        ${moneyRow("Method", p.method || "")}
      </table>
      <table style="width:100%;font-size:13px;border-collapse:collapse;margin-top:10px">${rows}</table>
      <div style="margin-top:10px;font-size:11px;color:#444;border-top:1px dashed #999;padding-top:8px">
        ${p.status === "Charged" ? "Charged to the room. Nothing was paid on this slip." : "Paid in full."}<br>
        Served by ${esc(p.processed_by || "")}<br>
        ${esc(S().settings.receipt_footer || "Thank you for staying with us.")}
      </div>
      ${S().settings.terms ? `<div style="margin-top:8px;font-size:10px;color:#555">${esc(S().settings.terms)}</div>` : ""}
    </div>`;
  }

  function folioHTML(f) {
    const b = f.booking;
    const rows = f.rows.map((r) => `<tr>
      <td style="padding:4px 0">${esc(r.date)}</td>
      <td style="padding:4px 0">${esc(r.what)}</td>
      <td style="padding:4px 0;text-align:right">${esc(money(r.gross))}</td></tr>`).join("");
    return `<div${paperStyle()} style="font-family:'Segoe UI',system-ui,sans-serif;color:#111">
      <div style="text-align:center;border-bottom:1px dashed #999;padding-bottom:10px;margin-bottom:10px">
        ${hotelHead()}
        <div style="margin-top:8px;font-size:12px;letter-spacing:.08em;text-transform:uppercase">Folio ${esc(b.booking_ref)}</div>
      </div>
      <div style="font-size:13px;margin-bottom:8px">
        ${esc(b.guests ? b.guests.full_name : "Guest")}${b.rooms ? " · room " + esc(b.rooms.room_number) : ""}<br>
        ${esc(b.arrival_date)} to ${esc(b.departure_date)} · ${esc(b.status)}
      </div>
      <table style="width:100%;font-size:13px;border-collapse:collapse;border-top:1px solid #999">
        ${rows}
      </table>
      <table style="width:100%;font-size:13px;border-collapse:collapse;margin-top:8px">
        ${moneyRow("Charges", money(f.charges))}
        ${moneyRow("Paid", money(f.paid))}
        ${moneyRow("Balance", money(f.balance), true)}
      </table>
    </div>`;
  }

  function printHTML(html) {
    const area = document.getElementById("print-area");
    if (!area) return alert("This screen has no print area.");
    area.innerHTML = html;
    window.print();
  }

  function printPayment(id) {
    const p = S().payments.find((x) => x.id === id);
    if (!p) return alert("That receipt is not loaded.");
    printHTML(receiptHTML(p));
  }

  // ── folio ─────────────────────────────────────────────────────────────────
  // Room charge, plus every till bill charged to that room, against the money
  // actually received. Charged rows are not payments, so they cannot flatter
  // the balance.
  function folioOf(bookingId) {
    const b = S().bookings.find((x) => x.id === bookingId);
    if (!b) return null;
    const room = splitTax(b.rate);
    const rows = [{
      date: b.arrival_date, kind: "Room",
      what: `Room charge${b.rooms ? " · " + b.rooms.room_number : ""}`,
      gross: room.gross,
    }];
    S().payments
      .filter((p) => p.booking_id === bookingId && p.status === "Charged")
      .forEach((p) => rows.push({
        date: day(p.created_at), kind: p.kind,
        what: `${p.kind || "Till"} bill ${p.receipt_number || ""}`.trim(),
        gross: Number(p.amount || 0),
      }));
    const charges = sum(rows, (r) => r.gross);
    const paid = paidFor(bookingId);
    return { booking: b, rows, charges, paid, balance: charges - paid };
  }

  function showFolio(bookingId) {
    const f = folioOf(bookingId);
    if (!f) return alert("Pick a booking first.");
    openModal(`Folio ${f.booking.booking_ref}`, [], () => { closeModal(); });
    const body = $("modal-body");
    body.innerHTML = `<table style="width:100%"><thead><tr><th>Date</th><th>Charge</th><th class="num">Amount</th></tr></thead>
      <tbody>${f.rows.map((r) => `<tr><td>${esc(r.date)}</td><td>${esc(r.what)}</td><td class="num">${money(r.gross)}</td></tr>`).join("")}</tbody>
      <tfoot>
        <tr><td colspan="2"><strong>Charges</strong></td><td class="num"><strong>${money(f.charges)}</strong></td></tr>
        <tr><td colspan="2">Paid</td><td class="num">${money(f.paid)}</td></tr>
        <tr><td colspan="2"><strong>Balance</strong></td><td class="num"><strong>${money(f.balance)}</strong></td></tr>
      </tfoot></table>
      <div class="row end" style="margin-top:12px"><button type="button" class="ghost" id="folio-print">Print folio</button></div>`;
    const btn = $("folio-print");
    if (btn) btn.onclick = () => printHTML(folioHTML(f));
  }

  // ── audit trail ───────────────────────────────────────────────────────────
  // Money and rights changes leave a row. Nothing here can edit or delete one:
  // firestore.rules refuses update and delete on this collection.
  async function logEvent(action, detail) {
    try {
      await api("auditLog", {
        method: "POST",
        body: {
          action, detail: detail || "",
          by: session && session.user ? session.user.email : "",
          role: S().role || "none",
          at: new Date().toISOString(),
        },
      });
    } catch (e) { console.error("audit log failed", e); }
  }

  // ── night audit ───────────────────────────────────────────────────────────
  function figuresFor(date) {
    const d = date || today();
    const done = S().payments.filter((p) => p.status === "Completed" && day(p.created_at) === d);
    const byMethod = {}, byKind = {};
    done.forEach((p) => {
      byMethod[p.method] = (byMethod[p.method] || 0) + Number(p.amount || 0);
      byKind[p.kind] = (byKind[p.kind] || 0) + Number(p.amount || 0);
    });
    const charged = S().payments.filter((p) => p.status === "Charged" && day(p.created_at) === d);
    const open = S().bookings.filter((b) => !["Cancelled", "Checked Out"].includes(b.status));
    return {
      date: d,
      taken: sum(done, (p) => p.amount),
      byMethod, byKind,
      chargedToRooms: sum(charged, (p) => p.amount),
      rooms: S().rooms.length,
      occupied: inHouse().length,
      occupancy: S().rooms.length ? Math.round((inHouse().length / S().rooms.length) * 100) : 0,
      arrivalsDue: S().bookings.filter((b) => b.status === "Confirmed" && b.arrival_date <= d).length,
      departuresDue: S().bookings.filter((b) => b.status === "Checked In" && b.departure_date <= d).length,
      outstanding: sum(open, (b) => Math.max(0, balanceOf(b))),
      openFolios: open.filter((b) => balanceOf(b) > 0).length,
      dirtyRooms: S().rooms.filter((r) => r.cleaning_status === "Dirty").length,
    };
  }

  async function loadAudits() {
    try {
      const rows = await api("nightAudits?select=*&order=date.desc&limit=60");
      return Array.isArray(rows) ? rows : [];
    } catch (e) { return []; }
  }

  async function renderAuditPanel() {
    const box = document.getElementById("audit-panel");
    if (!box) return;
    const f = figuresFor();
    const audits = await loadAudits();
    const closed = audits.find((a) => a.date === f.date);
    const methods = Object.entries(f.byMethod).sort((a, b) => b[1] - a[1]);
    const kinds = Object.entries(f.byKind).sort((a, b) => b[1] - a[1]);
    const warn = [];
    if (f.arrivalsDue) warn.push(`${f.arrivalsDue} arrival${f.arrivalsDue === 1 ? "" : "s"} not checked in`);
    if (f.departuresDue) warn.push(`${f.departuresDue} departure${f.departuresDue === 1 ? "" : "s"} not checked out`);
    if (f.openFolios) warn.push(`${f.openFolios} folio${f.openFolios === 1 ? "" : "s"} with money owing`);
    if (f.dirtyRooms) warn.push(`${f.dirtyRooms} room${f.dirtyRooms === 1 ? "" : "s"} still dirty`);

    box.innerHTML = `
      <div class="section-head"><h2>Night audit · ${esc(f.date)}</h2>
        ${closed
          ? `<span class="tag">Closed ${esc(when(closed.closed_at))} by ${esc(closed.closed_by || "")}</span>`
          : `<button class="primary" id="close-day">Close the day</button>`}
      </div>
      ${warn.length ? `<p class="notice">Before you close: ${esc(warn.join(", "))}.</p>` : ""}
      <div class="kpis">
        <div class="kpi"><span>Money taken</span><strong>${esc(money(f.taken))}</strong></div>
        <div class="kpi"><span>Charged to rooms</span><strong>${esc(money(f.chargedToRooms))}</strong></div>
        <div class="kpi"><span>Outstanding</span><strong>${esc(money(f.outstanding))}</strong></div>
        <div class="kpi"><span>Occupancy</span><strong>${esc(f.occupied + "/" + f.rooms + " (" + f.occupancy + "%)")}</strong></div>
      </div>
      <div class="table-wrap"><table>
        <thead><tr><th>Method</th><th class="num">Taken</th></tr></thead>
        <tbody>${methods.length ? methods.map(([k, v]) => `<tr><td>${esc(k)}</td><td class="num">${money(v)}</td></tr>`).join("") : `<tr><td colspan="2" class="empty">No money taken today yet.</td></tr>`}</tbody>
      </table></div>
      <div class="table-wrap"><table>
        <thead><tr><th>Where it came from</th><th class="num">Taken</th></tr></thead>
        <tbody>${kinds.length ? kinds.map(([k, v]) => `<tr><td>${esc(k)}</td><td class="num">${money(v)}</td></tr>`).join("") : `<tr><td colspan="2" class="empty">Nothing recorded today.</td></tr>`}</tbody>
      </table></div>
      ${audits.length ? `<div class="section-head"><h2>Days already closed</h2></div>
      <div class="table-wrap"><table>
        <thead><tr><th>Date</th><th class="num">Taken</th><th class="num">Occupancy</th><th class="num">Outstanding</th><th>Closed by</th></tr></thead>
        <tbody>${audits.slice(0, 14).map((a) => `<tr><td>${esc(a.date)}</td><td class="num">${money(a.taken)}</td><td class="num">${esc(String(a.occupancy || 0))}%</td><td class="num">${money(a.outstanding)}</td><td>${esc(a.closed_by || "")}</td></tr>`).join("")}</tbody>
      </table></div>` : ""}`;

    const close = $("close-day");
    if (close) close.onclick = async () => {
      if (!confirm(`Close ${f.date}? The figures are saved as they stand, and the day is marked closed.`)) return;
      close.disabled = true;
      try {
        await api("nightAudits", {
          method: "POST",
          body: {
            date: f.date, taken: f.taken, byMethod: f.byMethod, byKind: f.byKind,
            chargedToRooms: f.chargedToRooms, outstanding: f.outstanding,
            rooms: f.rooms, occupied: f.occupied, occupancy: f.occupancy,
            arrivalsDue: f.arrivalsDue, departuresDue: f.departuresDue,
            closed_by: session && session.user ? session.user.email : "",
            closed_at: new Date().toISOString(),
          },
        });
        await logEvent("Day closed", `${f.date} · ${money(f.taken)} taken`);
        await renderAuditPanel();
      } catch (err) { alert(err.message); close.disabled = false; }
    };
  }

  // ── exports ───────────────────────────────────────────────────────────────
  function downloadCSV(name, rows) {
    const csv = rows.map((r) => r.map((c) => `"${String(c == null ? "" : c).replace(/"/g, '""')}"`).join(",")).join("\r\n");
    const blob = new Blob(["\ufeff" + csv], { type: "text/csv;charset=utf-8" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = name;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 5000);
  }

  function exportCSV(kind) {
    const stampName = `${kind}-${today()}.csv`;
    if (kind === "payments") {
      downloadCSV(stampName, [["Receipt", "Date", "Guest", "Type", "Method", "Status", "Amount", "Taken by"]].concat(
        S().payments.map((p) => [p.receipt_number, day(p.created_at), nameOf(p), p.kind, p.method, p.status, p.amount, p.processed_by])));
      return;
    }
    if (kind === "bookings") {
      downloadCSV(stampName, [["Booking", "Guest", "Room", "Arrival", "Departure", "Status", "Rate", "Tax", "Total", "Paid", "Balance"]].concat(
        S().bookings.map((b) => {
          const t = splitTax(b.rate);
          return [b.booking_ref, b.guests ? b.guests.full_name : "", b.rooms ? b.rooms.room_number : "", b.arrival_date, b.departure_date, b.status, b.rate, Math.round(t.tax), Math.round(totalFor(b)), Math.round(paidFor(b.id)), Math.round(balanceOf(b))];
        })));
      return;
    }
    if (kind === "guests") {
      downloadCSV(stampName, [["Reference", "Name", "Phone", "Email", "Nationality", "ID", "Registered"]].concat(
        S().guests.map((g) => [g.guest_ref, g.full_name, g.phone, g.email, g.nationality, g.id_number, day(g.created_at)])));
      return;
    }
    alert("Nothing to export there.");
  }

  // The list screens are re-rendered often, so the button goes in the heading
  // once and stays put.
  function wireExports() {
    [["tbl-payments", "payments"], ["tbl-bookings", "bookings"], ["tbl-guests", "guests"]].forEach(([id, kind]) => {
      const table = document.getElementById(id);
      if (!table) return;
      const head = table.closest("section") && table.closest("section").querySelector(".section-head");
      if (!head || head.querySelector(`[data-export="${kind}"]`)) return;
      const btn = document.createElement("button");
      btn.className = "ghost";
      btn.dataset.export = kind;
      btn.textContent = "Export CSV";
      btn.addEventListener("click", () => exportCSV(kind));
      head.appendChild(btn);
    });
  }

  window.BOOKS = {
    receiptHTML, folioHTML, printHTML, printPayment, folioOf, showFolio,
    logEvent, figuresFor, renderAuditPanel, exportCSV, downloadCSV, wireExports,
  };
})();
