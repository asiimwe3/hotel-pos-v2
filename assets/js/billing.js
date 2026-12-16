// Billing screen: reads the tenant's licence and plans, and asks the
// createCheckout function for a Stripe session. Prices come from Firestore so a
// price change never needs a redeploy of the app.
(function () {
  const $ = (id) => document.getElementById(id);
  const APP = "hotel-billing";
  const fmt = (n) => "UGX " + Number(n || 0).toLocaleString();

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
    box.innerHTML = plans.map((p) => `
      <div class="plan">
        <h3>${p.name}</h3>
        <div class="price">${fmt(p.priceUGX)} <span style="font-size:12px;color:#64748B">/ year</span></div>
        <ul><li>${p.rooms} rooms</li><li>${p.seats} staff seats</li><li>${p.outlets} outlets</li></ul>
        <button class="primary" data-plan="${p.id}">${p.id === current ? "Renew this plan" : "Switch to " + p.name}</button>
      </div>`).join("");
    box.querySelectorAll("[data-plan]").forEach((b) => b.addEventListener("click", () => checkout(b.dataset.plan)));
  }

  async function checkout(planId) {
    $("err").textContent = ""; $("note").textContent = "";
    try {
      const res = await FB.call("createCheckout", { planId, origin: location.origin });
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
