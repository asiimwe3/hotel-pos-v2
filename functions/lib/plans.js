// Plan catalogue. Mirrored into Firestore by seedPlans() so the client can read
// prices without a function call; this file is the source of truth.
//
// Three ways to buy the same licence:
//   licence  — one-off, paid once, the hotel owns that version outright
//   monthly  — small monthly fee, cancel any time
//   yearly   — twelve months paid up front, cheaper than twelve monthly payments
//
// All figures are Uganda shillings (UGX).
const PLANS = {
  starter: {
    name: "Starter",
    rooms: 15,
    seats: 5,
    outlets: 1,
    licenceUGX: 1000000,
    monthlyUGX: 20000,
    yearlyUGX: 200000,
    trialDays: 14,
  },
  growth: {
    name: "Growth",
    rooms: 40,
    seats: 15,
    outlets: 2,
    licenceUGX: 2000000,
    monthlyUGX: 50000,
    yearlyUGX: 500000,
    trialDays: 14,
  },
};
const DEFAULT_PLAN = "starter";
const GRACE_DAYS = 7;
const CYCLES = ["licence", "monthly", "yearly"];

// The amount to charge for a plan on a given cycle. Kept here so the billing
// screen, the checkout function and the invoices can never disagree.
function priceFor(planId, cycle) {
  const p = PLANS[planId];
  if (!p) return null;
  if (cycle === "licence") return p.licenceUGX;
  if (cycle === "yearly") return p.yearlyUGX;
  return p.monthlyUGX;
}

module.exports = { PLANS, DEFAULT_PLAN, GRACE_DAYS, CYCLES, priceFor };
