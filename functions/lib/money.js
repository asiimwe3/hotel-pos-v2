// Money maths, server side.
//
// The browser has its own copy of this in core.js (splitTax) so the screen can
// show a total before anything is saved. The two must agree, which is why the
// rules here are copied from there line for line. The server is the authority:
// whatever the client sends, the amount written to the ledger is the amount
// computed here from the hotel's own settings.

const num = (v) => Number(v || 0);

function settingsMap(rows) {
  const out = {};
  (rows || []).forEach((r) => { out[r.key] = r.value; });
  return out;
}

function roundTo(v, mode) {
  if (mode === "nearest100") return Math.round(v / 100) * 100;
  if (mode === "nearest1000") return Math.round(v / 1000) * 1000;
  return v;
}

// A quoted charge either has the tax inside it or has the tax added.
// Returns the figures the receipt, the folio and the export all use.
function splitTax(amount, settings) {
  const s = settings || {};
  const base = num(amount);
  const r = num(s.tax_rate) / 100;
  const svc = num(s.service_charge) / 100;
  const service = base * svc;
  const inclusive = String(s.tax_inclusive).toLowerCase() === "true";
  if (!r) {
    return { net: base, service, tax: 0, gross: roundTo(base + service, s.rounding) };
  }
  if (inclusive) {
    const withService = base + service;
    const netOfAll = withService / (1 + r);
    return {
      net: netOfAll - service,
      service,
      tax: withService - netOfAll,
      gross: roundTo(withService, s.rounding),
    };
  }
  const tax = (base + service) * r;
  return { net: base, service, tax, gross: roundTo(base + service + tax, s.rounding) };
}

// The tax sitting inside money that was handed over.
function splitGross(gross, settings) {
  const s = settings || {};
  const g = num(gross);
  const r = num(s.tax_rate) / 100;
  if (!r) return { net: g, service: 0, tax: 0, gross: g };
  const net = g / (1 + r);
  return { net, service: 0, tax: g - net, gross: g };
}

// What is owed on a booking: room charges over the nights, plus anything
// charged to the room from a till, less everything already paid.
function nightsOf(booking) {
  const a = String((booking && booking.arrival_date) || "").slice(0, 10);
  const d = String((booking && booking.departure_date) || "").slice(0, 10);
  if (!a || !d) return 0;
  const ms = Date.parse(d + "T00:00:00Z") - Date.parse(a + "T00:00:00Z");
  return Math.max(0, Math.round(ms / 864e5));
}

// A hotel's day is its own, not UTC. Default to Uganda.
function localDate(tz, when) {
  const zone = tz || "Africa/Kampala";
  const d = when ? new Date(when) : new Date();
  try {
    return new Intl.DateTimeFormat("en-CA", {
      timeZone: zone, year: "numeric", month: "2-digit", day: "2-digit",
    }).format(d);
  } catch (e) {
    return d.toISOString().slice(0, 10);
  }
}

module.exports = { num, settingsMap, splitTax, splitGross, roundTo, nightsOf, localDate };
