// Plan catalogue. Mirrored into Firestore by seedPlans() so the client can read
// prices without a function call; this file is the source of truth.
const PLANS = {
  starter: { name: "Starter", rooms: 15, seats: 5, outlets: 1, priceUGX: 1000000, trialDays: 14 },
  growth: { name: "Growth", rooms: 40, seats: 15, outlets: 2, priceUGX: 2200000, trialDays: 14 },
  group: { name: "Group", rooms: 200, seats: 60, outlets: 4, priceUGX: 4500000, trialDays: 14 },
};
const DEFAULT_PLAN = "starter";
const GRACE_DAYS = 7;
module.exports = { PLANS, DEFAULT_PLAN, GRACE_DAYS };
