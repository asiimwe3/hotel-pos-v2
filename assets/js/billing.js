// Billing screen: reads the tenant's licence and plans, and asks the
// createCheckout function for a Stripe session. Prices come from Firestore so a
// price change never needs a redeploy of the app.
(function () {
  const $ = (id) => document.getElementById(id);
  const APP = "hotel-billing";
  const fmt = (n) => "UGX " + Number(n || 0).toLocaleString();
  const esc = (v) => String(v == null ? "" : v).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));

  async function load() {
    await FB.init(APP);
    const user = await FB.ready();
    if (!user) { window.location.href = "rooms.html"; return; }
    await FB.refreshClaims(true);
    const claims = FB.claims || {};
    $("status").textContent = claims.status || "unknown";
    $("status").className = "pill " + (["active", "trialing"].includes(claims.status) ? "ok" : "bad");
    $("plan-name").textContent = claims.plan || "none";

    if (claims.hotelId) {
      try {
        const [subs, plans] = await Promise.all([
          FB.api("subscriptions?select=*"),
          FB.api("plans?select=*"),
        ]);
        const sub = (subs || []).find((s) => s.id === "current") || {};
        $("renews").textContent = sub.currentPeriodEnd ? new Date(sub.currentPeriodEnd).toDateString() : "not set";
        renderPlans(plans || [], claims.plan);
        await renderInvoices();
      } catch (err) {
        $("err").textContent = err.message;
      }
    }
    const q = new URLSearchParams(location.search);
    if (q.get("paid")) $("note").textContent = "Payment received. The licence updates as soon as the provider confirms it.";
    if (q.get("cancelled")) $("note").textContent = "Checkout was cancelled, so nothing was charged.";
  }

  function renderPlans(plans, current) {
    const box = $("plans");
    if (!plans.length) { box.innerHTML = '<p style="color:#64748B;font-size:13px">The plan catalogue is empty. Ask DeryCode to seed the plans.</p>'; return; }
    // Each plan can be bought three ways. The yearly figure is the one most
    // hotels take, so it leads; the licence sits beside it for buyers who
    // would rather own the version than rent it.
    box.innerHTML = plans.map((p) => `
      <div class="plan">
        <h3>${esc(p.name)}${p.id === current ? ' <span class="pill ok" style="font-size:11px">current</span>' : ""}</h3>
        <div class="price">${fmt(p.yearlyUGX != null ? p.yearlyUGX : p.priceUGX)} <span style="font-size:12px;color:#64748B">/ year</span></div>
        <div class="sub-price">or ${fmt(p.monthlyUGX)} a month</div>
        <ul><li>${p.rooms} rooms</li><li>${p.seats} staff seats</li><li>${p.outlets} outlets</li></ul>
        <div class="buy-row">
          <button class="primary" data-plan="${p.id}" data-cycle="yearly">Pay yearly</button>
          <button class="ghost" data-plan="${p.id}" data-cycle="monthly">Monthly</button>
        </div>
        <div class="licence-row">
          <span>Or buy the licence once: <strong>${fmt(p.licenceUGX)}</strong></span>
          <button class="ghost" data-plan="${p.id}" data-cycle="licence">Buy licence</button>
        </div>
      </div>`).join("");
    box.querySelectorAll("[data-plan]").forEach((b) => b.addEventListener("click", () => checkout(b.dataset.plan, b.dataset.cycle)));
  }

  async function checkout(planId, cycle) {
    $("err").textContent = ""; $("note").textContent = "";
    const label = cycle === "licence" ? "a one-off licence" : cycle === "monthly" ? "a monthly subscription" : "a yearly subscription";
    if (!confirm(`Continue to pay for ${label}?`)) return;
    try {
      const res = await FB.call("createCheckout", { planId, cycle, origin: location.origin });
      if (res && res.url) window.location.href = res.url;
    } catch (err) { $("err").textContent = err.message; }
  }

  async function renderInvoices() {
    try {
      const rows = await FB.api("invoices?select=*&order=createdAt.desc&limit=50");
      if (!rows || !rows.length) return;
      $("invoices").innerHTML = `<table><thead><tr><th>Date</th><th>Amount</th><th>Status</th><th></th></tr></thead><tbody>${rows.map((r) => `
        <tr><td>${(r.createdAt || "").slice(0, 10)}</td><td>${fmt(r.amount)}</td><td>${r.status || ""}</td>
        <td>${r.receiptUrl ? `<a href="${r.receiptUrl}" target="_blank" rel="noopener" style="color:#1769D2">Receipt</a>` : ""}</td></tr>`).join("")}</tbody></table>`;
    } catch (e) { /* invoices are optional */ }
  }

  load().catch((err) => { $("err").textContent = err.message; });
})();
