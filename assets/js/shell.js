// Derycode Hotel · console shell
// ---------------------------------------------------------------------------
// Turns the header every console already has into a proper application frame:
// a navy rail with the hotel's own name and the sections this person can use,
// a sticky topbar with the page title and the sync state, and a single content
// column. It moves existing elements rather than replacing them, so every
// handler the screens already bound keeps working.
(function () {
  const CONSOLES = [
    { href: "rooms.html", label: "Front desk", mode: "rooms" },
    { href: "restaurant.html", label: "Restaurant till", mode: "pos" },
    { href: "bar.html", label: "Bar till", mode: "pos" },
    { href: "manager.html", label: "Manager", mode: "manager" },
    { href: "owner.html", label: "Owner", mode: "admin" },
    { href: "ceo.html", label: "CEO", mode: "admin" },
    { href: "directors.html", label: "Directors", mode: "admin" },
    { href: "billing.html", label: "Billing", mode: "billing" },
  ];

  const TITLES = {
    rooms: "Front desk",
    pos: "Till",
    manager: "Manager",
    admin: "Administration",
    billing: "Billing",
  };

  const mode = document.body.dataset.mode || "rooms";
  const outlet = document.body.dataset.outlet || "";
  const here = (location.pathname.split("/").pop() || "rooms.html").toLowerCase();

  function el(tag, cls, html) {
    const n = document.createElement(tag);
    if (cls) n.className = cls;
    if (html != null) n.innerHTML = html;
    return n;
  }

  function build() {
    const app = document.getElementById("app");
    const bar = app && app.querySelector("header.bar");
    if (!app || !bar || app.dataset.shelled === "yes") return;
    app.dataset.shelled = "yes";
    document.body.classList.add("shelled");

    const brand = bar.querySelector(".brand");
    const tabs = bar.querySelector(".tabs");
    const controls = bar.querySelector(".controls");

    // ── rail ────────────────────────────────────────────────────────────────
    const rail = el("aside", "shell-rail");

    if (brand) {
      const b = el("div", "shell-brand");
      b.appendChild(brand.querySelector(".mark") || el("span", "mark", "DH"));
      const box = el("div");
      const h1 = brand.querySelector("h1");
      const sub = brand.querySelector(".sub");
      if (h1) { h1.id = h1.id || "hotel-name"; box.appendChild(h1); }
      if (sub) box.appendChild(sub);
      b.appendChild(box);
      rail.appendChild(b);
    }

    const group = el("div", "shell-group");
    group.appendChild(el("div", "label", TITLES[mode] || "Workspace"));
    if (tabs) {
      // The tabs stay the same buttons, so the screens keep their own handlers.
      while (tabs.firstChild) group.appendChild(tabs.firstChild);
    }
    rail.appendChild(group);

    // Everything else the person can open, in one place.
    const others = CONSOLES.filter((c) => c.href !== here && !(c.href === "bar.html" && here === "restaurant.html"));
    if (others.length) {
      const jump = el("div", "shell-group");
      jump.appendChild(el("div", "label", "Consoles"));
      others.forEach((c) => {
        const a = el("a", "rail-link" + (c.mode === mode ? "" : " out"), `<span class="dot"></span>${c.label}`);
        a.href = c.href;
        jump.appendChild(a);
      });
      rail.appendChild(jump);
    }

    // ── topbar ──────────────────────────────────────────────────────────────
    const main = el("div", "shell-main");
    const top = el("div", "shell-top");
    const left = el("div");
    left.style.display = "flex";
    left.style.alignItems = "center";
    left.style.gap = "10px";

    const burger = el("button", "shell-burger", "☰");
    burger.type = "button";
    burger.setAttribute("aria-label", "Open navigation");
    burger.onclick = () => document.body.classList.toggle("rail-open");
    left.appendChild(burger);

    const titleBox = el("div");
    const pageTitle = (document.title || "").split("·").pop().trim() || TITLES[mode] || "Console";
    titleBox.appendChild(el("h2", "title", pageTitle));
    const who = document.getElementById("who");
    if (who) {
      const crumbs = el("p", "crumbs");
      crumbs.id = "who-crumbs";
      crumbs.textContent = who.textContent || "";
      titleBox.appendChild(crumbs);
    }
    left.appendChild(titleBox);

    const right = el("div", "right");
    if (controls) {
      const pill = controls.querySelector("#sync-pill");
      if (pill) right.appendChild(pill);
      const out = controls.querySelector("#signout");
      if (out) right.appendChild(out);
      controls.remove();
    }

    top.appendChild(left);
    top.appendChild(right);
    main.appendChild(top);

    const body = el("div", "shell-body");
    const notice = el("div", "shell-notice");
    notice.id = "shell-notice";
    body.appendChild(notice);
    const pageMain = app.querySelector("main");
    if (pageMain) body.appendChild(pageMain);

    main.appendChild(body);
    app.appendChild(main);
    app.insertBefore(rail, app.firstChild);

    const scrim = el("div", "shell-scrim");
    scrim.onclick = () => document.body.classList.remove("rail-open");
    app.appendChild(scrim);

    // the old header is now empty
    bar.remove();

    // keep the rail in step with the console it is showing
    rail.querySelectorAll(".tab").forEach((t) => {
      t.addEventListener("click", () => document.body.classList.remove("rail-open"));
    });
  }

  // Say plainly, once, when the browser is running without the new server
  // functions. That is the difference between "the demo is broken" and "the
  // functions still need deploying".
  function showCompatNotice() {
    const n = document.getElementById("shell-notice");
    if (!n || n.classList.contains("on")) return;
    n.classList.add("on");
    n.innerHTML = "Running in compatibility mode: the newest server functions are not deployed yet, so money and stock are written the older way. Run <code>firebase deploy --only functions,firestore:rules</code> to switch over.";
  }
  window.SHELL = { showCompatNotice };

  function boot() {
    build();
    const app = document.getElementById("app");
    if (!app) return;
    // The consoles hide #app until sign-in, so build as soon as it appears.
    if (!app.hidden) build();
    new MutationObserver(() => { if (!app.hidden) build(); })
      .observe(app, { attributes: true, attributeFilter: ["hidden"] });
  }

  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", boot);
  else boot();
})();
