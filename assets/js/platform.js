// Platform console: every hotel, its licence, and the two levers DeryCode needs
// (suspend, reactivate). All of it goes through callables, so no browser can
// reach another hotel's data even here.
(function () {
  const $ = (id) => document.getElementById(id);
  const APP = "hotel-platform";
  const fmt = (n) => "UGX " + Number(n || 0).toLocaleString();

  function refuse(msg) {
    $("refuse").style.display = "block";
    $("panel").style.display = "none";
    if (msg) $("refuse-msg").textContent = msg;
  }

  async function load() {
    await FB.init(APP);
    const user = await FB.ready();
    if (!user) { refuse("Sign in with a platform account to see this screen."); return; }
    await FB.refreshClaims(true);
    const claims = FB.claims || {};
    if (claims.platform !== true) {
      refuse(`Signed in as ${user.email}, which is not a platform account. Run the bootstrap once with ?secret=…&email=${user.email} on the claimPlatformAdmin function.`);
      return;
    }
    $("refuse").style.display = "none";
    $("panel").style.display = "block";
    await refresh();
  }

  async function refresh() {
    $("err").textContent = "";
    try {
      const stats = await FB.call("platformStats", {});
      $("k-hotels").textContent = stats.counts.hotels;
      $("k-active").textContent = stats.counts.active;
      $("k-trialing").textContent = stats.counts.trialing;
      $("k-mrr").textContent = fmt(stats.mrr);
      const rows = stats.hotels || [];
      $("rows").innerHTML = rows.length ? `<table><thead><tr>
        <th>Hotel</th><th>Owner</th><th>Plan</th><th>Status</th><th>Renews</th><th></th></tr></thead><tbody>
        ${rows.map((h) => `<tr>
          <td><strong>${h.name}</strong><br><span style="color:#64748B;font-size:12px">${h.slug || h.hotelId}</span></td>
          <td>${h.ownerEmail || ""}</td>
          <td>${h.planId || "none"}</td>
          <td><span class="pill ${h.status || ""}">${h.status || "unknown"}</span></td>
          <td>${h.currentPeriodEnd ? new Date(h.currentPeriodEnd).toDateString() : "—"}</td>
          <td style="text-align:right">
            ${h.status === "suspended"
              ? `<button data-id="${h.hotelId}" data-status="active">Reactivate</button>`
              : `<button class="warn" data-id="${h.hotelId}" data-status="suspended">Suspend</button>`}
          </td></tr>`).join("")}</tbody></table>`
        : '<p style="color:#64748B;font-size:13px">No hotels yet.</p>';
      $("rows").querySelectorAll("[data-status]").forEach((b) => b.addEventListener("click", () => setStatus(b.dataset.id, b.dataset.status)));
    } catch (err) { $("err").textContent = err.message; }
  }

  async function setStatus(hotelId, status) {
    if (status === "suspended" && !confirm("Suspend this hotel? Staff keep read access for now, nothing is deleted.")) return;
    $("err").textContent = ""; $("note").textContent = "";
    try {
      await FB.call("setTenantStatus", { hotelId, status });
      $("note").textContent = `Set to ${status}. Claims refresh on the hotel's next token.`;
      await refresh();
    } catch (err) { $("err").textContent = err.message; }
  }

  $("reload").addEventListener("click", refresh);
  $("seed").addEventListener("click", async () => {
    $("err").textContent = "";
    try { const res = await FB.call("seedPlans", {}); $("note").textContent = `Seeded ${res.plans.join(", ")}.`; }
    catch (err) { $("err").textContent = err.message; }
  });

  load().catch((err) => refuse(err.message));
})();
