// Hotel registration. Two steps: the person, then the hotel. The hotel itself is
// created by the createTenant Cloud Function, which is the only writer of a
// tenant, an owner and a subscription.
(function () {
  const $ = (id) => document.getElementById(id);
  const APP = "hotel-signup";

  function showHotelStep() {
    $("account-card").classList.add("hide");
    $("hotel-card").classList.remove("hide");
    $("step1").innerHTML = "1 Your account ✓";
    $("step2").innerHTML = "<b>2</b> Your hotel";
    const email = window.FB && FB.auth && FB.auth.currentUser ? FB.auth.currentUser.email : "";
    $("hotel-note").textContent = email ? `Signed in as ${email}.` : "";
  }

  async function start() {
    await FB.init(APP);
    const user = await FB.ready();
    if (user) showHotelStep();
  }

  $("google").addEventListener("click", async () => {
    $("account-error").textContent = "";
    try {
      const user = await FB.googleSignIn();
      if (user) showHotelStep();
    } catch (err) { $("account-error").textContent = err.message; }
  });

  $("create-account").addEventListener("click", async () => {
    $("account-error").textContent = "";
    const name = $("owner-name").value.trim();
    const email = $("email").value.trim();
    const password = $("password").value;
    if (!email || !password) { $("account-error").textContent = "Email and password are both needed."; return; }
    $("create-account").disabled = true;
    try {
      await FB.signUp(email, password, name);
      showHotelStep();
    } catch (err) {
      $("account-error").textContent = err.message;
    } finally { $("create-account").disabled = false; }
  });

  $("create-hotel").addEventListener("click", async () => {
    $("hotel-error").textContent = "";
    $("hotel-note").textContent = "";
    const name = $("hotel-name-input").value.trim();
    if (name.length < 2) { $("hotel-error").textContent = "Give the hotel a name."; return; }
    $("create-hotel").disabled = true;
    try {
      const res = await FB.call("createTenant", {
        name, planId: $("plan").value, currency: $("currency").value,
        ownerName: $("owner-name").value.trim(),
      });
      // The claim is what the rules read, so pull a fresh token before leaving.
      await FB.refreshClaims(true);
      $("hotel-note").textContent = `Created ${res.slug}. Taking you to the desk…`;
      setTimeout(() => { window.location.href = "rooms.html"; }, 900);
    } catch (err) {
      $("hotel-error").textContent = err.message;
      $("create-hotel").disabled = false;
    }
  });

  start().catch((err) => { $("account-error").textContent = err.message; });
})();
