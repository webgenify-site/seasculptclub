var PINKMAS_EXPIRES = "2027-02-23T04:59:59.000Z";
// Free bonus class that comes with a $45 eGift card: good for 2 months from purchase, through the end of that day (Eastern).
// (Promotional and free, so it can expire. The paid eGift card itself never expires.)
function bonusClassEnds(fromMs) {
  const d = new Date(fromMs || Date.now());
  const et = new Date(d.toLocaleString("en-US", { timeZone: "America/New_York" }));
  let y = et.getFullYear(), m = et.getMonth() + 2, day = et.getDate();
  y += Math.floor(m / 12); m %= 12;
  const last = new Date(Date.UTC(y, m + 1, 0)).getUTCDate(); if (day > last) day = last;
  const ymd = `${y}-${String(m + 1).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
  const probe = new Date(ymd + "T12:00:00Z");
  const off = probe.toLocaleString("en-US", { timeZone: "America/New_York", timeZoneName: "short" }).includes("EDT") ? "-04:00" : "-05:00";
  return { iso: new Date(ymd + "T23:59:59.999" + off).toISOString(), nice: probe.toLocaleDateString("en-US", { month: "long", day: "numeric", year: "numeric", timeZone: "UTC" }) };
}
// ---- Accounts: every buyer gets a Sea Sculpt Club account (signs in at /account with an email link) ----
async function ensureAccountForBooking(db, booking, env) {
  try {
    const email = String(booking && booking.purchaser && booking.purchaser.email || "").trim().toLowerCase();
    if (!email || booking.source === "test" || booking.livemode === false && !(env && env.ACCOUNTS_IN_TEST)) return false;
    const name = String(booking.purchaser.name || "").trim().slice(0, 80);
    const now = new Date().toISOString();
    const phone = String(booking.purchaser.phone || "").slice(0, 30);
    const r = await db.setJSON("users/" + email, { email, name, phone, createdAt: now, createdFrom: "checkout", firstBookingRef: booking.ref || null }, { onlyIfNew: true });
    if (!r || !r.modified) return false;
    const sync = await syncAccountContact(env || {}, { email, name });
    await db.setJSON("users/" + email, { email, name, phone, createdAt: now, createdFrom: "checkout", firstBookingRef: booking.ref || null, sync, syncedAt: new Date().toISOString() });
    return true;
  } catch (err) {
    console.error("Could not create account:", err && err.message);
    return false;
  }
}
async function syncAccountContact(env, user) {
  const parts = (user.name || "").split(/\s+/).filter(Boolean);
  const first = parts[0] || "", last = parts.slice(1).join(" ");
  const out = {};
  if (env.BREVO_API_KEY) {
    try {
      const body = { email: user.email, updateEnabled: true, attributes: { FIRSTNAME: first, LASTNAME: last } };
      const lists = String(env.BREVO_LIST_ID || "").split(",").map((x) => parseInt(x, 10)).filter((x) => x > 0);
      if (lists.length) body.listIds = lists;
      const res = await fetch("https://api.brevo.com/v3/contacts", { method: "POST", headers: { "api-key": env.BREVO_API_KEY, "Content-Type": "application/json", accept: "application/json" }, body: JSON.stringify(body) });
      out.brevo = res.ok ? "added" : "failed " + res.status;
    } catch (e) { out.brevo = "failed"; }
  } else out.brevo = "not set up";
  if (env.HUBSPOT_TOKEN) {
    try {
      const props = { email: user.email };
      if (first) props.firstname = first;
      if (last) props.lastname = last;
      const res = await fetch("https://api.hubapi.com/crm/v3/objects/contacts/batch/upsert", { method: "POST", headers: { Authorization: `Bearer ${env.HUBSPOT_TOKEN}`, "Content-Type": "application/json" }, body: JSON.stringify({ inputs: [{ id: user.email, idProperty: "email", properties: props }] }) });
      out.hubspot = res.ok ? "added" : "failed " + res.status;
    } catch (e) { out.hubspot = "failed"; }
  } else out.hubspot = "not set up";
  return out;
}
// ---- Saved cards: signed-in account holders get a Stripe customer so Stripe can offer "save my card" ----
async function accountForRequest(db, event) {
  try {
    const cookie = String(event.headers && (event.headers.cookie || event.headers.Cookie) || "");
    const m = cookie.match(/(?:^|;\s*)ssc_session=([^;]+)/);
    if (!m || m[1].length > 100) return null;
    const d = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(m[1]));
    const h = [...new Uint8Array(d)].map((b) => b.toString(16).padStart(2, "0")).join("");
    const s = await db.get("acctsess/" + h, { type: "json" });
    if (!s || s.exp < Date.now()) return null;
    const u = await db.get("users/" + s.email, { type: "json" });
    return u ? { email: s.email, user: u } : null;
  } catch (e) { return null; }
}
async function stripeCustomerFor(db, account, purchaser, secret, livemode) {
  const field = livemode ? "stripeCustomerId" : "stripeTestCustomerId";
  if (account.user[field]) return account.user[field];
  const p = new URLSearchParams({ email: account.email, name: purchaser.name || account.user.name || "", "metadata[source]": "seasculptclub.com account" });
  if (purchaser.phone) p.append("phone", purchaser.phone);
  const r = await fetch("https://api.stripe.com/v1/customers", { method: "POST", headers: { Authorization: `Bearer ${secret}`, "Content-Type": "application/x-www-form-urlencoded", "Idempotency-Key": "acct-customer-" + account.email + (livemode ? "" : "-test") }, body: p.toString() });
  const d = await r.json().catch(() => ({}));
  if (!r.ok || !d.id) { console.warn("Could not create Stripe customer:", d.error && d.error.message); return null; }
  const fresh = (await db.get("users/" + account.email, { type: "json" })) || account.user;
  await db.setJSON("users/" + account.email, { ...fresh, [field]: d.id });
  return d.id;
}
// ---- PayPal (Orders API v2, called directly with fetch so it runs on Cloudflare) ----
// Settings (Cloudflare environment): PAYPAL_CLIENT_ID, PAYPAL_CLIENT_SECRET (secret), PAYPAL_WEBHOOK_ID,
// PAYPAL_ENV ("sandbox" | "live"), PAYPAL_ENABLED ("off" | "preview" | "on").
function paypalEnv(env) { return String(env.PAYPAL_ENV || "sandbox").trim().toLowerCase() === "live" ? "live" : "sandbox"; }
function paypalConfigured(env) { return !!(String(env.PAYPAL_CLIENT_ID || "").trim() && String(env.PAYPAL_CLIENT_SECRET || "").trim()); }
function paypalVisibility(env) { const v = String(env.PAYPAL_ENABLED || "off").trim().toLowerCase(); return v === "on" || v === "preview" ? v : "off"; }
function paypalApi(env) { return paypalEnv(env) === "live" ? "https://api-m.paypal.com" : "https://api-m.sandbox.paypal.com"; }
var __ppToken = { value: null, exp: 0, key: "" };
async function paypalToken(env) {
  const id = String(env.PAYPAL_CLIENT_ID || "").trim(), secret = String(env.PAYPAL_CLIENT_SECRET || "").trim();
  const key = paypalEnv(env) + ":" + id;
  if (__ppToken.value && __ppToken.key === key && Date.now() < __ppToken.exp) return __ppToken.value;
  const r = await fetch(paypalApi(env) + "/v1/oauth2/token", { method: "POST", headers: { Authorization: "Basic " + btoa(id + ":" + secret), "Content-Type": "application/x-www-form-urlencoded" }, body: "grant_type=client_credentials" });
  const d = await r.json().catch(() => ({}));
  if (!r.ok || !d.access_token) throw new Error("PayPal sign-in failed: " + (d.error_description || d.error || r.status));
  __ppToken.value = d.access_token; __ppToken.key = key; __ppToken.exp = Date.now() + Math.max(60, (d.expires_in || 300) - 120) * 1e3;
  return d.access_token;
}
async function paypalFetch(env, path, opts = {}) {
  const token = await paypalToken(env);
  const headers = { Authorization: "Bearer " + token, "Content-Type": "application/json", Prefer: "return=representation" };
  if (opts.requestId) headers["PayPal-Request-Id"] = opts.requestId;
  const r = await fetch(paypalApi(env) + path, { method: opts.method || "GET", headers, body: opts.body ? JSON.stringify(opts.body) : undefined });
  const data = await r.json().catch(() => ({}));
  return { ok: r.ok, status: r.status, data };
}
const ppMoney = (cents) => (cents / 100).toFixed(2);
const ppCents = (v) => Math.round(parseFloat(v || "0") * 100);
var __create = Object.create;
var __defProp = Object.defineProperty;
var __getOwnPropDesc = Object.getOwnPropertyDescriptor;
var __getOwnPropNames = Object.getOwnPropertyNames;
var __getProtoOf = Object.getPrototypeOf;
var __hasOwnProp = Object.prototype.hasOwnProperty;
var __commonJS = (cb, mod) => function __require() {
  try {
    return mod || (0, cb[__getOwnPropNames(cb)[0]])((mod = { exports: {} }).exports, mod), mod.exports;
  } catch (e) {
    throw mod = 0, e;
  }
};
var __copyProps = (to, from, except, desc) => {
  if (from && typeof from === "object" || typeof from === "function") {
    for (let key of __getOwnPropNames(from))
      if (!__hasOwnProp.call(to, key) && key !== except)
        __defProp(to, key, { get: () => from[key], enumerable: !(desc = __getOwnPropDesc(from, key)) || desc.enumerable });
  }
  return to;
};
var __toESM = (mod, isNodeMode, target) => (target = mod != null ? __create(__getProtoOf(mod)) : {}, __copyProps(
  // If the importer is in node compatibility mode or this is not an ESM
  // file that has been converted to a CommonJS file using a Babel-
  // compatible transform (i.e. "__esModule" has not been set), then set
  // "default" to the CommonJS "module.exports" for node compatibility.
  isNodeMode || !mod || !mod.__esModule ? __defProp(target, "default", { value: mod, enumerable: true }) : target,
  mod
));

// cf/src/lib/webcrypto.js
var require_webcrypto = __commonJS({
  "cf/src/lib/webcrypto.js"(exports, module) {
    var enc = new TextEncoder();
    var subtle = () => globalThis.crypto.subtle;
    function randomBytes(n) {
      const b = new Uint8Array(n);
      globalThis.crypto.getRandomValues(b);
      return b;
    }
    var toHex = (bytes) => Array.from(bytes, (x) => x.toString(16).padStart(2, "0")).join("");
    var randomHex = (n) => toHex(randomBytes(n));
    async function sha256(str) {
      return new Uint8Array(await subtle().digest("SHA-256", enc.encode(String(str))));
    }
    async function hmacSha256(secret, message) {
      const key = await subtle().importKey("raw", enc.encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
      return new Uint8Array(await subtle().sign("HMAC", key, enc.encode(message)));
    }
    function fromHex(hex) {
      if (!/^(?:[0-9a-f]{2})*$/i.test(hex)) return null;
      const out = new Uint8Array(hex.length / 2);
      for (let i = 0; i < out.length; i++) out[i] = parseInt(hex.substr(i * 2, 2), 16);
      return out;
    }
    function timingSafeEqual(a, b) {
      if (!a || !b || a.length !== b.length) return false;
      let diff = 0;
      for (let i = 0; i < a.length; i++) diff |= a[i] ^ b[i];
      return diff === 0;
    }
    module.exports = { randomBytes, randomHex, toHex, fromHex, sha256, hmacSha256, timingSafeEqual };
  }
});

// cf/src/lib/catalog.js
var require_catalog = __commonJS({
  "cf/src/lib/catalog.js"(exports, module) {
    var CATALOG = {
      // ---- Dated classes / events ----
      "pumpkins-oct18": {
        kind: "class",
        priceId: "price_1UNj9B1UP4OSvubVuvnfC50h",
        // Stripe product: Pumpkins and Pilates ($25)
        className: "Pumpkins & Pilates",
        date: "2026-10-18",
        dateLabel: "Sunday, October 18, 2026",
        time: "10:00 AM",
        location: "Annie's Orchard, Cream Ridge, NJ",
        amount: 2500,
        maxQty: 10
      },
      "wave-oct16": {
        kind: "class",
        priceId: "price_1U981k1UP4OSvubVnoRtLkX9",
        // Stripe product: Wave Sculpt ($35), same as buy.stripe.com/28E8wIaF94G7571gic0co0b
        className: "Wave Sculpt",
        date: "2026-10-16",
        dateLabel: "Friday, October 16, 2026",
        time: "8:00 AM",
        location: "Indoors at Wave Resort, Long Branch, NJ",
        amount: 3500,
        maxQty: 10
      },
      "wave-oct23": {
        kind: "class",
        priceId: "price_1U981k1UP4OSvubVnoRtLkX9",
        className: "Wave Sculpt",
        date: "2026-10-23",
        dateLabel: "Friday, October 23, 2026",
        time: "8:00 AM",
        location: "Indoors at Wave Resort, Long Branch, NJ",
        amount: 3500,
        maxQty: 10
      },
      "spooky-oct30": {
        kind: "class",
        priceId: "price_1UOUT61UP4OSvubV7ujQKrd5",
        // Stripe product: Spooky Sculpt ($35), same as buy.stripe.com/9B6eV6eVp2xZarl4zu0co0a
        className: "Spooky Sculpt",
        date: "2026-10-30",
        dateLabel: "Friday, October 30, 2026",
        time: "6:00 PM",
        location: "Monmouth Flow, Shrewsbury, NJ",
        amount: 3500,
        maxQty: 10
      },
      "seaview-nov4": {
        kind: "class",
        priceId: "price_1ULtsA1UP4OSvubVgRljGfr6",
        // Stripe product: Mcloone's Class ($35)
        className: "Seaview Sculpt at McLoone's Pier House",
        date: "2026-11-04",
        dateLabel: "Wednesday, November 4, 2026",
        time: "10:00 AM",
        location: "McLoone's Pier House, 1 Ocean Blvd, Long Branch, NJ",
        amount: 3500,
        maxQty: 10
      },
      "wave-nov14": {
        kind: "class",
        priceId: "price_1U981k1UP4OSvubVnoRtLkX9",
        // Stripe product: Wave Sculpt ($35), same as buy.stripe.com/28E8wIaF94G7571gic0co0b
        className: "Wave Sculpt: Ocean View Pilates",
        date: "2026-11-14",
        dateLabel: "Saturday, November 14, 2026",
        time: "10:00 AM",
        location: "High Crest, indoors at Wave Resort, Long Branch, NJ",
        amount: 3500,
        maxQty: 10
      },
      "friendsgiving-nov21": {
        kind: "class",
        priceId: "price_1UVBrH1UP4OSvubVkW6s7LNp",
        // Stripe product: Wave Friendsgiving ($35), same as buy.stripe.com/5kQeV64gL4G7arlea40co0f
        className: "Friendsgiving Pilates & Brunch",
        soldOut: true, // Sold out (Nov 20, 2026): remove this line to reopen sales
        date: "2026-11-21",
        dateLabel: "Saturday, November 21, 2026",
        time: "10:00 AM",
        location: "High Crest, indoors at Wave Resort, Long Branch, NJ",
        amount: 3500,
        maxQty: 10
      },
      "santa-dec5": {
        kind: "class",
        priceId: "price_1UYbtw1UP4OSvubVXXK3O4XJ",
        // Stripe product: Santa Sculpt at McLoone's Supper Club ($45); early bird code SANTA5 = $5 off until Nov 21
        className: "Santa Sculpt: A Christmas Party",
        date: "2026-12-05",
        dateLabel: "Saturday, December 5, 2026",
        time: "12:00 PM",
        location: "Tim McLoone's Supper Club, Asbury Park, NJ",
        amount: 4500,
        maxQty: 10
      },
      "ponies-dec12": {
        kind: "class",
        // No Stripe price: charged its amount directly at checkout. Portion donated to the farm.
        className: "Ponies & Pilates at Acres at Magnolia",
        retired: true, // Removed from the site Nov 23, 2026; kept so any existing bookings still show
        date: "2026-12-12",
        dateLabel: "Saturday, December 12, 2026",
        time: "9:00 AM",
        location: "Acres at Magnolia, 160 W Farms Rd, Farmingdale, NJ",
        amount: 3900,
        maxQty: 10
      },
      "wave-dec12": {
        kind: "class",
        // No Stripe price: charged its amount directly at checkout.
        className: "Pinkmas: Ocean View Pilates",
        date: "2026-12-12",
        dateLabel: "Saturday, December 12, 2026",
        time: "10:00 AM",
        location: "Wave Resort, Long Branch, NJ",
        amount: 3500,
        maxQty: 10
      },
      "newyear-jan2": {
        kind: "class",
        // No Stripe price: charged its amount directly at checkout.
        className: "New Year's Pilates Party",
        soldOut: true, // Sold out (Jan 1, 2027): remove this line to reopen sales
        date: "2027-01-02",
        dateLabel: "Saturday, January 2, 2027",
        time: "10:00 AM–12:00 PM",
        location: "Wave Resort, Long Branch, NJ",
        amount: 4500,
        maxQty: 10
      },
      "wave-jan23": {
        kind: "class",
        // No Stripe price: charged its amount directly at checkout.
        className: "Wave Sculpt: Ocean View Pilates",
        date: "2027-01-23",
        dateLabel: "Saturday, January 23, 2027",
        time: "9:00 AM",
        location: "Wave Resort, Long Branch, NJ",
        amount: 3500,
        maxQty: 10
      },
      "santorini-jan24": {
        kind: "class",
        retired: true, // Removed from the site Dec 18, 2026 (on hold); kept so any existing bookings still show
        // No Stripe price: charged its amount directly at checkout.
        className: "Après Ski Sculpt",
        date: "2027-01-24",
        dateLabel: "Sunday, January 24, 2027",
        time: "10:00 AM",
        location: "Wave Resort, Long Branch, NJ",
        amount: 4500,
        maxQty: 10
      },
      "galentines-feb13": {
        kind: "class",
        // No Stripe price: charged its amount directly at checkout. Florida (Naples Grande).
        className: "Galentine's Pilates & Brunch",
        date: "2027-02-13",
        dateLabel: "Saturday, February 13, 2027",
        time: "10:00 AM–12:00 PM",
        location: "Clam Pass Beach at Naples Grande Beach Resort, Naples, FL",
        amount: 3500,
        maxQty: 10
      },
      "naples-feb6": {
        kind: "class",
        // No Stripe price: charged its amount directly at checkout. Florida weekly Saturday class (Naples Grande).
        className: "Pilates Sculpt at Naples Grande",
        date: "2027-02-06",
        dateLabel: "Saturday, February 6, 2027",
        time: "10:00 AM",
        location: "Naples Grande Beach Resort, 475 Seagate Dr, Naples, FL",
        amount: 3900,
        maxQty: 10
      },
      "naples-feb20": {
        kind: "class",
        // No Stripe price: charged its amount directly at checkout. Florida weekly Saturday class (Naples Grande).
        className: "Pilates Sculpt at Naples Grande",
        date: "2027-02-20",
        dateLabel: "Saturday, February 20, 2027",
        time: "10:00 AM",
        location: "Naples Grande Beach Resort, 475 Seagate Dr, Naples, FL",
        amount: 3900,
        maxQty: 10
      },
      "naples-feb27": {
        kind: "class",
        // No Stripe price: charged its amount directly at checkout. Florida weekly Saturday class (Naples Grande).
        className: "Pilates Sculpt at Naples Grande",
        date: "2027-02-27",
        dateLabel: "Saturday, February 27, 2027",
        time: "10:00 AM",
        location: "Naples Grande Beach Resort, 475 Seagate Dr, Naples, FL",
        amount: 3900,
        maxQty: 10
      },
      "galentines-nj-feb13": {
        kind: "class",
        // No Stripe price: charged its amount directly at checkout. New Jersey Galentine's (added Dec 30, 2026). Brunch not included.
        className: "Galentine's Pilates & Brunch",
        date: "2027-02-13",
        dateLabel: "Saturday, February 13, 2027",
        time: "9:00 AM–11:00 AM",
        location: "Wave Resort, Long Branch, NJ",
        amount: 4500,
        maxQty: 10
      },
      "puppies-feb21": {
        kind: "class",
        // No Stripe price: charged its amount directly at checkout.
        className: "Puppies & Pilates",
        date: "2027-02-21",
        dateLabel: "Sunday, February 21, 2027",
        time: "9:00 AM", // moved from 10:00 AM on Dec 29, 2026 (all Wave Resort classes after New Year's start at 9)
        location: "Wave Resort, Long Branch, NJ",
        amount: 3900,
        maxQty: 10
      },
      "porta-dec16": {
        kind: "class",
        // No Stripe price: charged its amount directly at checkout.
        className: "Holiday Spritz & Sculpt at Porta",
        date: "2026-12-16",
        dateLabel: "Wednesday, December 16, 2026",
        time: "6:00 PM",
        location: "Porta, 911 Kingsley St, Asbury Park, NJ",
        amount: 4500,
        maxQty: 10
      },
      "seaview-nov18": {
        kind: "class",
        priceId: "price_1ULtsA1UP4OSvubVgRljGfr6",
        // same Stripe price as Nov 4; the date is saved with the booking
        className: "Seaview Sculpt at McLoone's Pier House",
        date: "2026-11-18",
        dateLabel: "Wednesday, November 18, 2026",
        time: "10:00 AM",
        location: "McLoone's Pier House, 1 Ocean Blvd, Long Branch, NJ",
        amount: 3500,
        maxQty: 10
      },
      // ---- Packs and offers (class credits, scheduled later) ----
      "pack-3": {
        kind: "pack",
        // $85 (from Dec 1, 2026). Covers up to $35 per class (packs bought before Dec 3, 2026 keep $39).
        className: "3-Class Pack",
        creditValue: 3500,
        amount: 8500,
        credits: 3,
        // buyer gets a class code worth 3 class spots; shareable, no expiration
        maxQty: 10
      },
      "pack-4": {
        kind: "pack",
        priceId: "price_1UOH7O1UP4OSvubVllgPl1Qm",
        // Stripe product: 4-Class Pack ($110)
        className: "4-Class Pack",
        creditValue: 3900,
        amount: 11e3,
        credits: 4,
        // buyer gets a class code worth 4 class spots; shareable, no expiration
        // Retired Nov 19, 2026: no longer sold; kept so existing 4-pack codes and records still work.
        retired: true,
        maxQty: 10
      },
      "merch-clip-butter": {
        kind: "merch",
        // $17, charged inline at the catalog price; picked up at class
        className: "Sea Sculpt Claw Clip \xB7 Butter Yellow",
        amount: 1700,
        maxQty: 10
      },
      "shipping": {
        kind: "shipping",
        // Flat $4.99 per order; only added by the server when merch is set to ship (never added from the cart directly)
        className: "Shipping",
        amount: 499,
        internal: true,
        maxQty: 1
      },
      "merch-clip-blue": {
        kind: "merch",
        className: "Sea Sculpt Claw Clip \xB7 Beachy Blue",
        amount: 1700,
        maxQty: 10
      },
      // In-person sales (Sell in person screen): one entry per size so stock is tracked by size.
      ...(() => {
        const out = {};
        const C = [["mockneck", "Sea Sculpt Signature Mock Neck", 6500, ["S", "M", "L", "XL"]], ["set-yellow", "Butter Yellow Sweatsuit Set", 10000, ["S", "M", "L"]], ["sweatshirt-yellow", "Butter Yellow Sweatshirt", 6000, ["S", "M", "L"]], ["sweatpants-yellow", "Butter Yellow Sweatpants", 5000, ["S", "M", "L"]]];
        for (const [k, name, amount, sizes] of C) for (const z of sizes) out[`merch-${k}-${z}`] = { kind: "merch", className: `${name} \xB7 ${z}`, amount, maxQty: 2, inPerson: true };
        return out;
      })(),
      "pack-6": {
        kind: "pack",
        // $199, charged inline at the catalog price (no Stripe price yet)
        className: "6-Class Pack",
        retired: true, // Removed Nov 24, 2026; kept so existing 6-pack codes and records still work
        creditValue: 3900,
        amount: 19900,
        credits: 6,
        // buyer gets a class code worth 6 class spots; shareable, no expiration
        maxQty: 10
      },
      "intro-bogo": {
        kind: "pack",
        priceId: "price_1UOH601UP4OSvubVlqqV7G8V",
        // Stripe product: BOGO 50% OFF ($50)
        className: "BOGO 50% OFF (new members, 2 classes)",
        amount: 5e3,
        maxQty: 1,
        // The buyer gets a class code: 2 credits, 1 spot per booking, only for the buyer's own email,
        // and the extra (free) class expires 21 days after purchase.
        credits: 2,
        codeRules: { ownerOnly: true, maxPerBooking: 1, expiring: { n: 1, days: 21 } }
      },
      "single": {
        kind: "pack",
        priceId: "price_1UOHFB1UP4OSvubVhYtCQBHf",
        // Stripe product: 1 Drop in ($35)
        className: "Single Class (drop-in credit)",
        amount: 3500,
        credits: 1,
        // buyer gets a class code worth 1 class spot; shareable, no expiration
        maxQty: 10
      },
      // ---- eGift cards (class credits for someone else, sent after checkout) ----
      "gift-1": {
        kind: "gift",
        priceId: "price_1UTJmp1UP4OSvubVcOSN4Nig",
        // Stripe product: eGift Card · 1 Class ($35)
        className: "eGift Card \xB7 1 Class",
        amount: 3500,
        credits: 1,
        // redeemable for 1 class spot (any dated class, any price)
        maxQty: 10
      },
      "gift-event": {
        kind: "gift",
        // No Stripe price: charged its amount directly at checkout (added Dec 21, 2026).
        className: "eGift Card \xB7 1 Event",
        amount: 4500,
        credits: 1,
        creditValue: 4500,
        // covers one full spot at any class or 2-hour event (up to $45)
        // Bonus (since Dec 21, 2026): the buyer also gets a free class voucher ($35 value) per card bought.
        bonus: { credits: 1, creditValue: 3500, name: "Free class voucher (with your $45 eGift card)" },
        maxQty: 10
      },
      "gift-2": {
        kind: "gift",
        retired: true, // Replaced by the $45 event card Dec 21, 2026; kept so existing codes and records still work
        priceId: "price_1UTJnM1UP4OSvubV2PYXFUgY",
        // Stripe product: eGift Card · 2 Classes ($50)
        className: "eGift Card \xB7 2 Classes",
        amount: 5e3,
        credits: 2,
        // redeemable for 2 class spots (any dated class, any price)
        // Bonus (since Nov 19, 2026): the buyer also gets a free class voucher ($35 value) per card bought.
        bonus: { credits: 1, creditValue: 3500, name: "Free class voucher (with your $50 eGift card)" },
        maxQty: 10
      }
    };
    function priceIdFor(id, mode, env) {
      const item = CATALOG[id];
      if (!item) return null;
      if (mode === "test") {
        try {
          const map = JSON.parse(env && env.STRIPE_TEST_PRICE_IDS || "{}");
          return map[id] || null;
        } catch (e) {
          return null;
        }
      }
      return item.priceId;
    }
    function describe(item, spots) {
      const s = spots + (spots === 1 ? " spot" : " spots");
      if (item.kind === "class") return `${item.className} \xB7 ${item.dateLabel} \xB7 ${item.time} \xB7 ${item.location} \xB7 ${s}`;
      return `${item.className} \xD7 ${spots}`;
    }
    module.exports = { CATALOG, priceIdFor, describe };
  }
});

// cf/src/lib/store.js
var require_store = __commonJS({
  "cf/src/lib/store.js"(exports, module) {
    var ready = null;
    function binding(event) {
      const db = event && event.db || globalThis.__SSC_DB;
      if (!db) throw new Error("Database not connected: add a D1 binding named DB in Cloudflare (Settings \u2192 Bindings).");
      return db;
    }
    function store(event) {
      const db = binding(event);
      const init = () => {
        if (!ready || ready.db !== db) {
          const p = db.prepare("CREATE TABLE IF NOT EXISTS records (key TEXT PRIMARY KEY, value TEXT NOT NULL, updated_at TEXT NOT NULL)").run();
          ready = { db, p: Promise.resolve(p).catch((e) => {
            ready = null;
            throw e;
          }) };
        }
        return ready.p;
      };
      const now = () => (/* @__PURE__ */ new Date()).toISOString();
      return {
        async get(key) {
          await init();
          const row = await db.prepare("SELECT value FROM records WHERE key = ?").bind(key).first();
          return row ? JSON.parse(row.value) : null;
        },
        // onlyIfNew: atomic create; returns { modified: false } if the key already exists.
        async setJSON(key, value, opts) {
          await init();
          const v = JSON.stringify(value);
          if (opts && opts.onlyIfNew) {
            const r = await db.prepare("INSERT INTO records (key, value, updated_at) VALUES (?, ?, ?) ON CONFLICT(key) DO NOTHING").bind(key, v, now()).run();
            return { modified: !!(r && r.meta && r.meta.changes) };
          }
          await db.prepare("INSERT INTO records (key, value, updated_at) VALUES (?, ?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at").bind(key, v, now()).run();
          return { modified: true };
        },
        // Safe read-modify-write: mutate(current) returns the new value (or throws to cancel).
        // Retries if someone else changed the record in between, so two checkouts can't spend the same credit.
        async update(key, mutate, tries = 6) {
          await init();
          for (let i = 0; i < tries; i++) {
            const row = await db.prepare("SELECT value FROM records WHERE key = ?").bind(key).first();
            if (!row) throw Object.assign(new Error("not_found"), { code: "not_found" });
            const next = await mutate(JSON.parse(row.value));
            const r = await db.prepare("UPDATE records SET value = ?, updated_at = ? WHERE key = ? AND value = ?").bind(JSON.stringify(next), now(), key, row.value).run();
            if (r && r.meta && r.meta.changes) return next;
          }
          throw Object.assign(new Error("busy"), { code: "busy" });
        },
        async delete(key) {
          await init();
          await db.prepare("DELETE FROM records WHERE key = ?").bind(key).run();
        },
        // Every record under a prefix in one query (much faster than list + get one by one).
        async getAll(prefix) {
          await init();
          const r = await db.prepare("SELECT key, value FROM records WHERE substr(key, 1, ?) = ? ORDER BY key").bind(prefix.length, prefix).all();
          return (r.results || []).map((x) => { try { return { key: x.key, value: JSON.parse(x.value) }; } catch (e) { return { key: x.key, value: null }; } });
        },
        async list({ prefix = "" } = {}) {
          await init();
          const r = await db.prepare("SELECT key FROM records WHERE substr(key, 1, ?) = ? ORDER BY key").bind(prefix.length, prefix).all();
          return { blobs: (r.results || []).map((x) => ({ key: x.key })) };
        }
      };
    }
    module.exports = { store };
  }
});

// cf/src/lib/giftcodes.js
var require_giftcodes = __commonJS({
  "cf/src/lib/giftcodes.js"(exports, module) {
    var { CATALOG } = require_catalog();
    var CODE_RE = /^SSC-[A-HJ-NP-Z2-9]{4}-[A-HJ-NP-Z2-9]{4}$/;
    // Site promo codes (not SSC- codes): fixed $ off specific classes, with an end time and one use per email.
    var PROMOS = {
      BLACKFRIDAY: {
        kind: "promo",
        giftName: "BLACKFRIDAY: $5 off Santa Sculpt",
        onlyFor: ["santa-dec5"],
        creditValue: 500, // the code "covers" $5 of one spot; the rest of the ticket is paid
        credits: 1e5,
        maxPerBooking: 1,
        perEmail: true,
        endsAt: "2026-11-28T04:59:59.999Z" // Black Friday, Nov 27, 2026, 11:59 PM Eastern
      }
    };
    function normalizeCode(input) {
      let s = String(input || "").toUpperCase().replace(/[\s_]+/g, "").replace(/[–—]/g, "-");
      if (PROMOS[s.replace(/-/g, "")]) return s.replace(/-/g, "");
      const bare = s.replace(/-/g, "");
      if (/^SSC[A-Z0-9]{8}$/.test(bare)) s = `SSC-${bare.slice(3, 7)}-${bare.slice(7)}`;
      return CODE_RE.test(s) ? s : null;
    }
    var keyOf = (code) => `giftcodes/${code}`;
    function used(rec) {
      return (rec.uses || []).reduce((n, u) => n + (u.n || 0), 0);
    }
    function held(rec, now, exceptSession) {
      const t = (now || /* @__PURE__ */ new Date()).toISOString();
      return Object.entries(rec.holds || {}).reduce((n, [sid, h]) => n + (sid !== exceptSession && h.until > t ? h.n || 0 : 0), 0);
    }
    function expiredLost(rec, now) {
      const e = rec.expiring;
      if (!e || !e.n || !e.expiresAt) return 0;
      if ((now || /* @__PURE__ */ new Date()).toISOString() <= e.expiresAt) return 0;
      const usedBefore = (rec.uses || []).filter((u) => u.at <= e.expiresAt).reduce((n, u) => n + (u.n || 0), 0);
      return Math.max(0, e.n - usedBefore);
    }
    function available(rec, now, exceptSession) {
      if (rec && PROMOS[rec.code] && !rec.credits) rec = { ...rec, ...PROMOS[rec.code] };
      return Math.max(0, (rec.credits || 0) - used(rec) - held(rec, now, exceptSession) - expiredLost(rec, now));
    }
    function usableNow(rec, now, exceptSession) {
      if (rec && PROMOS[rec.code] && !rec.credits) rec = { ...rec, ...PROMOS[rec.code] };
      const a = available(rec, now, exceptSession);
      return rec.maxPerBooking ? Math.min(a, rec.maxPerBooking) : a;
    }
    function expiringLeft(rec, now) {
      const e = rec.expiring;
      if (!e || !e.n || !e.expiresAt || (now || /* @__PURE__ */ new Date()).toISOString() > e.expiresAt) return null;
      const n = Math.max(0, e.n - used(rec));
      return n ? { n, expiresAt: e.expiresAt } : null;
    }
    async function createCodesForBooking(db, booking) {
      for (const it of booking.items || []) {
        const cat = CATALOG[it.catalogId];
        if (it.kind === "pack" && it.packCode && cat && cat.credits) {
          const rules = cat.codeRules || {};
          const start = Date.parse(booking.paidAt || booking.createdAt) || Date.now();
          await db.setJSON(keyOf(it.packCode), {
            code: it.packCode,
            kind: "pack",
            credits: cat.credits * (it.spots || 1),
            creditValue: cat.creditValue || 3500,
            uses: [],
            holds: {},
            maxPerBooking: rules.maxPerBooking || null,
            ownerEmail: rules.ownerOnly ? String(booking.purchaser && booking.purchaser.email || "").toLowerCase() : null,
            expiring: rules.expiring ? { n: rules.expiring.n, expiresAt: new Date(start + rules.expiring.days * 864e5).toISOString() } : null,
            toName: booking.purchaser && booking.purchaser.name || "",
            toEmail: booking.purchaser && booking.purchaser.email || "",
            fromName: "",
            fromEmail: "",
            purchaseRef: booking.ref || null,
            purchaseBookingId: booking.id,
            giftName: it.className,
            createdAt: (/* @__PURE__ */ new Date()).toISOString()
          }, { onlyIfNew: true });
        }
        if (it.kind === "gift" && it.bonusCode && cat && cat.bonus) {
          await db.setJSON(keyOf(it.bonusCode), {
            code: it.bonusCode,
            kind: "pack",
            bonus: true,
            credits: cat.bonus.credits * (it.spots || 1),
            creditValue: cat.bonus.creditValue || 3500,
            uses: [],
            holds: {},
            maxPerBooking: null,
            ownerEmail: null,
            expiring: { n: cat.bonus.credits * (it.spots || 1), expiresAt: bonusClassEnds(Date.parse(booking.createdAt || "") || Date.now()).iso },
            toName: booking.purchaser && booking.purchaser.name || "",
            toEmail: booking.purchaser && booking.purchaser.email || "",
            fromName: "",
            fromEmail: "",
            purchaseRef: booking.ref || null,
            purchaseBookingId: booking.id,
            giftName: cat.bonus.name,
            createdAt: (/* @__PURE__ */ new Date()).toISOString()
          }, { onlyIfNew: true });
        }
        if (it.kind !== "gift" || !Array.isArray(it.gifts)) continue;
        const credits = CATALOG[it.catalogId] && CATALOG[it.catalogId].credits || 0;
        const giftValue = CATALOG[it.catalogId] && CATALOG[it.catalogId].creditValue || null;
        for (const g of it.gifts) {
          if (!g.code) continue;
          await db.setJSON(keyOf(g.code), {
            code: g.code,
            credits,
            ...(giftValue ? { creditValue: giftValue } : {}),
            uses: [],
            holds: {},
            toName: g.toName || "",
            toEmail: g.toEmail || "",
            fromName: booking.purchaser && booking.purchaser.name || "",
            fromEmail: booking.purchaser && booking.purchaser.email || "",
            purchaseRef: booking.ref || null,
            purchaseBookingId: booking.id,
            giftName: it.className,
            createdAt: (/* @__PURE__ */ new Date()).toISOString()
          }, { onlyIfNew: true });
        }
      }
    }
    async function lookup(db, code, email) {
      const c = normalizeCode(code);
      if (!c) return { error: "That doesn't look like an eGift code (they look like SSC-XXXX-XXXX). Have a promo code? Enter it on the next step, in the payment form." };
      if (PROMOS[c]) {
        const P = PROMOS[c], nowIso = (/* @__PURE__ */ new Date()).toISOString();
        if (nowIso > P.endsAt) return { error: `Sorry, ${c} has ended.`, code: c };
        await db.setJSON(keyOf(c), { code: c, uses: [], holds: {}, byEmail: {}, createdAt: nowIso }, { onlyIfNew: true });
      }
      if (c === "SSC-BDAY-JUST") {
        // Birthday gift for Justine Colucci (Jan 12): $5 off one class or event (not merch), her email only, ends Feb 11, 2027 (Eastern).
        await db.setJSON(keyOf(c), { code: "SSC-BDAY-JUST", kind: "pack", credits: 1, creditValue: 500, maxPerBooking: 1, onlyFor: null, uses: [], holds: {}, expiring: { n: 1, expiresAt: "2027-02-12T04:59:59.999Z" }, ownerEmail: "j.colucci92@gmail.com", toName: "Justine Colucci", toEmail: "j.colucci92@gmail.com", fromName: "Sea Sculpt Club", fromEmail: "", purchaseRef: null, purchaseBookingId: null, giftName: "Happy Birthday, Justine! $5 off a class or event", createdAt: (/* @__PURE__ */ new Date()).toISOString(), compedByOwner: true, birthday: true }, { onlyIfNew: true });
      }
      if (c === "SSC-PVBD-8HQJ") {
        // Owner's one-time free spot for Holiday Spritz & Sculpt (Dec 16); created on first use if not there yet.
        await db.setJSON(keyOf(c), { code: c, kind: "pack", credits: 1, creditValue: 4500, maxPerBooking: 1, onlyFor: ["porta-dec16"], uses: [], holds: {}, expiring: null, ownerEmail: null, toName: "", toEmail: "", fromName: "Sea Sculpt Club", fromEmail: "", purchaseRef: null, purchaseBookingId: null, giftName: "Free spot: Holiday Spritz & Sculpt (one use)", createdAt: (/* @__PURE__ */ new Date()).toISOString(), compedByOwner: true }, { onlyIfNew: true });
      }
      const rec0 = await db.get(keyOf(c));
      const rec = rec0 && PROMOS[c] ? { ...rec0, ...PROMOS[c] } : rec0;
      if (rec && rec.perEmail) {
        const who0 = String(email || "").trim().toLowerCase(), prior = who0 && (rec.byEmail || {})[who0];
        const nowIso = (/* @__PURE__ */ new Date()).toISOString();
        if (prior && ((rec.uses || []).some((u) => u.bookingId === prior.session) || ((rec.holds || {})[prior.session] && rec.holds[prior.session].until > nowIso))) {
          return { error: `You've already used ${c}. It's one per person.`, code: c };
        }
      }
      if (!rec) return { error: "We couldn't find that code. Please check it and try again." };
      const who = String(email || "").trim().toLowerCase();
      if (rec.ownerEmail && who && who !== rec.ownerEmail) {
        return { error: "This class code is for the person who bought it. Please enter the email you bought it with.", code: c };
      }
      return { code: c, rec, available: available(rec), usable: usableNow(rec) };
    }
    // What one class credit covers. 3- and 4-class packs: up to $39. Drop-ins, eGift cards, BOGO and comp codes: up to $35.
    const CREDIT_VALUE = 3500;
    function creditValueOf(rec) {
      if (rec && rec.creditValue) return rec.creditValue;
      if (rec && /\b[346]-Class Pack\b/.test(String(rec.giftName || ""))) return 3900;
      return CREDIT_VALUE;
    }
    function planCoverage(lines, credits, onlyFor, creditValue) {
      const CV = creditValue || CREDIT_VALUE;
      const spots = [];
      const allowed = Array.isArray(onlyFor) && onlyFor.length ? new Set(onlyFor) : null;
      for (const l of lines) {
        const item = CATALOG[l.id];
        if (!item || item.kind !== "class") continue;
        if (allowed && !allowed.has(l.id)) continue;
        for (let i = 0; i < l.qty; i++) spots.push({ id: l.id, amount: item.amount });
      }
      spots.sort((a, b) => b.amount - a.amount);
      const n = Math.min(credits, spots.length);
      const cover = {};
      const topUp = {};
      let value = 0, topUpTotal = 0;
      for (const s of spots.slice(0, n)) {
        cover[s.id] = (cover[s.id] || 0) + 1;
        value += Math.min(s.amount, CV);
        const diff = Math.max(0, s.amount - CV);
        if (diff) { topUp[s.id] = { unit: diff, qty: ((topUp[s.id] && topUp[s.id].qty) || 0) + 1 }; topUpTotal += diff; }
      }
      return { n, cover, value, topUp, topUpTotal, classSpots: spots.length };
    }
    async function notePromoEmail(db, code, email, session) {
      const who = String(email || "").trim().toLowerCase();
      if (!who) return;
      await db.update(keyOf(code), (rec) => {
        rec.byEmail = { ...rec.byEmail || {}, [who]: { session, at: (/* @__PURE__ */ new Date()).toISOString() } };
        return rec;
      });
    }
    async function spend(db, code, n, bookingId, ref) {
      return db.update(keyOf(code), (rec) => {
        if (usableNow(rec) < n) throw Object.assign(new Error("not_enough"), { code: "not_enough" });
        rec.uses = [...rec.uses || [], { n, bookingId, ref, at: (/* @__PURE__ */ new Date()).toISOString() }];
        return rec;
      });
    }
    async function hold(db, code, n, sessionId, until) {
      return db.update(keyOf(code), (rec) => {
        if (usableNow(rec, null, sessionId) < n) throw Object.assign(new Error("not_enough"), { code: "not_enough" });
        rec.holds = { ...rec.holds || {}, [sessionId]: { n, until } };
        return rec;
      });
    }
    async function confirmHold(db, code, sessionId, n, ref) {
      return db.update(keyOf(code), (rec) => {
        const h = (rec.holds || {})[sessionId];
        if ((rec.uses || []).some((u) => u.bookingId === sessionId)) return rec;
        const holds = { ...rec.holds || {} };
        delete holds[sessionId];
        rec.holds = holds;
        rec.uses = [...rec.uses || [], { n: h && h.n || n, bookingId: sessionId, ref: ref || null, at: (/* @__PURE__ */ new Date()).toISOString() }];
        return rec;
      });
    }
    async function releaseHold(db, code, sessionId) {
      return db.update(keyOf(code), (rec) => {
        if (!(rec.holds || {})[sessionId]) return rec;
        const holds = { ...rec.holds };
        delete holds[sessionId];
        rec.holds = holds;
        return rec;
      });
    }
    function emptyReason(rec) {
      if (rec.expiring && expiredLost(rec) && rec.credits - used(rec) - expiredLost(rec) <= 0) {
        return (rec.holiday ? "This holiday class code expired on " : "The extra class on this code expired on ") + new Date(rec.expiring.expiresAt).toLocaleDateString("en-US", { month: "long", day: "numeric", timeZone: "America/New_York" }) + ".";
      }
      return rec.kind === "pack" ? "This class code has already been fully used." : "This eGift code has already been fully used.";
    }
    module.exports = { emptyReason, normalizeCode, keyOf, available, usableNow, expiringLeft, expiredLost, used, createCodesForBooking, lookup, planCoverage, creditValueOf, spend, hold, confirmHold, releaseHold, notePromoEmail, PROMOS };
  }
});

// cf/src/lib/email.js
var require_email = __commonJS({
  "cf/src/lib/email.js"(exports, module) {
    var { CATALOG } = require_catalog();
    var esc = (s) => String(s == null ? "" : s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
    var money = (c) => "$" + (c / 100).toFixed(c % 100 ? 2 : 0);
    function niceDate(ymd) {
      const d = /* @__PURE__ */ new Date(ymd + "T12:00:00Z");
      return isNaN(d) ? ymd : d.toLocaleDateString("en-US", { weekday: "long", month: "long", day: "numeric", year: "numeric", timeZone: "UTC" });
    }
    function buildConfirmation(booking) {
      const first = (booking.purchaser.name || "").split(" ")[0] || "there";
      const lines = booking.items.map((it) => {
        if (it.kind === "class") {
          const gr = booking.giftRedemption || {};
          const gc = !it.giftCovered ? "" : gr.kind === "promo" ? ` ($5 off with ${gr.code})` : ` (${it.giftCovered} covered by your ${gr.kind === "pack" ? "class code" : "eGift"})`;
          return {
            text: `${it.className}
  ${it.dateLabel} at ${it.time}
  ${it.location}
  ${it.spots} ${it.spots === 1 ? "spot" : "spots"}` + (it.attendees && it.attendees.length ? `: ${it.attendees.join(", ")}` : "") + gc,
            html: `<p style="margin:0 0 14px"><strong>${esc(it.className)}</strong><br>${esc(it.dateLabel)} at ${esc(it.time)}<br>${esc(it.location)}<br>${it.spots} ${it.spots === 1 ? "spot" : "spots"}${it.attendees && it.attendees.length ? ": " + esc(it.attendees.join(", ")) : ""}${esc(gc)}</p>`
          };
        }
        if (it.kind === "gift") {
          const gl = (it.gifts || []).map((g) => ({
            t: `  For ${g.toName} (${g.toEmail}): ${g.sendOn === "now" ? "emailed right away" : "emailed on " + niceDate(g.sendOn)}`,
            h: `For ${esc(g.toName)} (${esc(g.toEmail)}): ${g.sendOn === "now" ? "emailed right away" : "emailed on " + esc(niceDate(g.sendOn))}`
          }));
          const bn = it.bonusCode ? (CATALOG[it.catalogId] && CATALOG[it.catalogId].bonus ? CATALOG[it.catalogId].bonus.credits : 1) * (it.spots || 1) : 0;
          const bt = bn ? `
  Your free class: ${it.bonusCode}
  A thank-you for buying ${CATALOG[it.catalogId] && CATALOG[it.catalogId].amount === 4500 ? "a $45" : "a $50"} eGift card. It covers ${bn} class ${bn === 1 ? "spot" : "spots"} (up to $35 each), good through ${bonusClassEnds(Date.parse(booking.createdAt || "") || Date.now()).nice}. Add any class to your cart at seasculptclub.com/classes and enter the code at checkout.` : "";
          const bh = bn ? `<br><br><strong>Your free class:</strong> <strong style="letter-spacing:.08em">${esc(it.bonusCode)}</strong><br>A thank-you for buying ${CATALOG[it.catalogId] && CATALOG[it.catalogId].amount === 4500 ? "a $45" : "a $50"} eGift card. It covers ${bn} class ${bn === 1 ? "spot" : "spots"} (up to $35 each), good through ${esc(bonusClassEnds(Date.parse(booking.createdAt || "") || Date.now()).nice)}. Add any class to your cart at <a href="https://seasculptclub.com/classes" style="color:#3D6789">seasculptclub.com/classes</a> and enter the code at checkout.` : "";
          return {
            text: `${it.className} \xD7 ${it.spots}
` + gl.map((x) => x.t).join("\n") + `
  You'll get a copy of each eGift when it's sent.` + bt,
            html: `<p style="margin:0 0 14px"><strong>${esc(it.className)}</strong> \xD7 ${it.spots}<br>` + gl.map((x) => x.h).join("<br>") + `<br>You'll get a copy of each eGift when it's sent.` + bh + `</p>`
          };
        }
        if (it.kind === "shipping") {
          const a = booking.intake && booking.intake.delivery && booking.intake.delivery.address || {};
          const addrT = [a.name, a.line1, a.line2, [a.city, a.state].filter(Boolean).join(", ") + (a.zip ? " " + a.zip : "")].filter(Boolean);
          return {
            text: `Shipping: ${money(it.unitAmount || 499)}
  We'll ship your order to:
  ` + addrT.join("\n  "),
            html: `<p style="margin:0 0 14px"><strong>Shipping</strong>: ${esc(money(it.unitAmount || 499))}<br>We'll ship your order to:<br>${addrT.map(esc).join("<br>")}</p>`
          };
        }
        if (it.kind === "merch") {
          const ship = booking.intake && booking.intake.delivery && booking.intake.delivery.method === "ship";
          const note = ship ? "We'll mail it to the address below." : "Pick it up at your next class. We'll have it ready for you.";
          return {
            text: `${it.className} \xD7 ${it.spots}
  ${note}`,
            html: `<p style="margin:0 0 14px"><strong>${esc(it.className)}</strong> \xD7 ${it.spots}<br>${note}</p>`
          };
        }
        if (it.packCode) {
          const cat = CATALOG[it.catalogId] || {}, rules = cat.codeRules || {};
          const start = Date.parse(booking.paidAt || booking.createdAt) || Date.now();
          const exp = rules.expiring ? new Date(start + rules.expiring.days * 864e5).toLocaleDateString("en-US", { weekday: "long", month: "long", day: "numeric", timeZone: "America/New_York" }) : null;
          const n = (cat.credits || 0) * (it.spots || 1);
          const how = `Your class code: ${it.packCode}
  To book, add any class to your cart at seasculptclub.com/classes and enter your code at checkout` + (rules.ownerOnly ? " (use this email)" : "") + `. It covers ${n} class ${n === 1 ? "spot" : "spots"}` + (rules.maxPerBooking === 1 ? ", one per booking" : "") + "." + (exp ? `
  Your extra class must be booked by ${exp}.` : "") + (!rules.ownerOnly ? `
  You can use it for friends too, and your classes never expire.` : "");
          return {
            text: `${it.className}
  ${how}`,
            html: `<p style="margin:0 0 14px"><strong>${esc(it.className)}</strong><br>Your class code: <strong style="letter-spacing:.08em">${esc(it.packCode)}</strong><br>To book, add any class to your cart at <a href="https://seasculptclub.com/classes" style="color:#3D6789">seasculptclub.com/classes</a> and enter your code at checkout` + (rules.ownerOnly ? " (use this email)" : "") + `. It covers ${n} class ${n === 1 ? "spot" : "spots"}${rules.maxPerBooking === 1 ? ", one per booking" : ""}.` + (exp ? `<br>Your extra class must be booked by ${esc(exp)}.` : "") + (!rules.ownerOnly ? `<br>You can use it for friends too, and your classes never expire.` : "") + `</p>`
          };
        }
        return {
          text: `${it.className} \xD7 ${it.spots}
  We'll reach out to schedule your classes.`,
          html: `<p style="margin:0 0 14px"><strong>${esc(it.className)}</strong> \xD7 ${it.spots}<br>We'll reach out to schedule your classes.</p>`
        };
      });
      const allGifts = booking.items.length && booking.items.every((it) => it.kind === "gift");
      const subject = booking.items.length && booking.items.every((it) => it.kind === "merch" || it.kind === "shipping") ? "Your Sea Sculpt Club merch order" : booking.items.length === 1 && booking.items[0].kind === "class" ? `You're booked: ${booking.items[0].className}, ${booking.items[0].dateLabel}` : allGifts ? "Your Sea Sculpt Club eGift order" : booking.items.length && booking.items.every((it) => it.packCode) ? `Your ${booking.items.map((it) => it.className.replace(/ \(.*\)$/, "")).join(" + ")} code: ${booking.items[0].packCode}` : "You're booked with Sea Sculpt Club";
      const text = `Hi ${first},

Thank you for booking with Sea Sculpt Club! Here are your details:

` + lines.map((l) => l.text).join("\n\n") + (booking.giftRedemption ? `

${booking.giftRedemption.kind === "pack" ? "Class code" : "eGift"} ${booking.giftRedemption.code}: ${booking.giftRedemption.credits} class ${booking.giftRedemption.credits === 1 ? "credit" : "credits"} used` : "") + `

Total paid: ${money(booking.amountTotal)}
Booking reference: ${booking.ref}` + (booking.intake && booking.intake.waiver ? `

You agreed to our Liability Waiver & Release (seasculptclub.com/waiver) for everyone in this booking.` : "") + `

Your Sea Sculpt Club account is ready. To see your bookings and how many classes you have left, go to seasculptclub.com/account and tap "Forgot or never set a password?" to set your password.

Please bring your own mat. Questions? Just reply to this email.

See you on the mat,
Sea Sculpt Club`;
      const html = `<div style="font-family:Georgia,serif;color:#12314F;max-width:520px"><p>Hi ${esc(first)},</p><p>Thank you for booking with Sea Sculpt Club! Here are your details:</p>` + lines.map((l) => l.html).join("") + (booking.giftRedemption ? `<p>${booking.giftRedemption.kind === "pack" ? "Class code" : "eGift"} ${esc(booking.giftRedemption.code)}: ${booking.giftRedemption.credits} class ${booking.giftRedemption.credits === 1 ? "credit" : "credits"} used</p>` : "") + `<p>Total paid: <strong>${money(booking.amountTotal)}</strong><br>Booking reference: ${esc(booking.ref)}</p>` + (booking.intake && booking.intake.waiver ? `<p style="font-size:13px;color:#4A6683">You agreed to our <a href="https://seasculptclub.com/waiver" style="color:#3D6789">Liability Waiver &amp; Release</a> for everyone in this booking.</p>` : "") + `<p style="font-size:14px;color:#4A6683">Your Sea Sculpt Club account is ready. To see your bookings and how many classes you have left, go to <a href="https://seasculptclub.com/account" style="color:#3D6789">seasculptclub.com/account</a> and tap &ldquo;Forgot or never set a password?&rdquo; to set your password.</p><p>Please bring your own mat. Questions? Just reply to this email.</p><p>See you on the mat,<br>Sea Sculpt Club</p></div>`;
      return { subject, text, html };
    }
    async function sendConfirmation(booking, env) {
      if (!env.RESEND_API_KEY) return { status: "not_sent", reason: "Email service not configured (Stripe receipt only)" };
      const msg = buildConfirmation(booking);
      const payload = {
        from: env.BOOKING_EMAIL_FROM || "Sea Sculpt Club <bookings@seasculptclub.com>",
        to: [booking.purchaser.email],
        reply_to: "seasculptclub@gmail.com",
        subject: msg.subject,
        text: msg.text,
        html: msg.html
      };
      if (env.BOOKING_EMAIL_BCC) payload.bcc = [env.BOOKING_EMAIL_BCC];
      try {
        const res = await fetch("https://api.resend.com/emails", {
          method: "POST",
          headers: { Authorization: `Bearer ${env.RESEND_API_KEY}`, "Content-Type": "application/json", "Idempotency-Key": `booking-${booking.sessionId || booking.id}` },
          body: JSON.stringify(payload)
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok) return { status: "failed", reason: data && (data.message || data.name) || `HTTP ${res.status}` };
        return { status: "sent", id: data.id || null, at: (/* @__PURE__ */ new Date()).toISOString() };
      } catch (err) {
        return { status: "failed", reason: String(err && err.message || err) };
      }
    }
    function buildGiftEmail(booking, item, gift) {
      const from = booking.purchaser.name || "Someone special";
      const firstTo = (gift.toName || "").split(" ")[0] || "there";
      const what = item.className.replace(/^eGift Card · /, "");
      const credits = CATALOG[item.catalogId] && CATALOG[item.catalogId].credits || 1;
      const evCard = CATALOG[item.catalogId] && CATALOG[item.catalogId].creditValue === 4500;
      const spotsText = evCard ? "1 spot (up to $45, so a full spot at any event)" : credits === 1 ? "1 class spot" : `${credits} class spots`;
      const subject = `${from} sent you a Sea Sculpt Club eGift`;
      const msgT = gift.message ? `

"${gift.message}"
\u2014 ${from}` : "";
      const msgH = gift.message ? `<p style="margin:18px 0;padding:14px 18px;background:#FFF9BE;border-radius:4px;font-style:italic">&ldquo;${esc(gift.message)}&rdquo;<br><span style="font-style:normal">&mdash; ${esc(from)}</span></p>` : "";
      const text = `Hi ${firstTo},

${from} sent you a Sea Sculpt Club eGift card for ${what}!${msgT}

Your gift code: ${gift.code}

How to use it: pick a class at https://seasculptclub.com/classes, add it to your cart, and enter your code at checkout. It covers ${spotsText} in any class, and anything it doesn't use stays on the code for next time.

Questions? Just reply to this email.

See you on the mat,
Sea Sculpt Club`;
      const html = `<div style="font-family:Georgia,serif;color:#12314F;max-width:520px"><div style="background:#B7D7F2;border-radius:10px;padding:28px 24px;text-align:center"><div style="font:12px/1 Arial,sans-serif;letter-spacing:.22em;text-transform:uppercase">Sea Sculpt Club eGift</div><div style="font-size:30px;margin:12px 0 6px">${esc(what)}</div><div style="font:14px/1.4 Arial,sans-serif">Gift code: <strong style="letter-spacing:.08em">${esc(gift.code)}</strong></div></div><p style="margin-top:22px">Hi ${esc(firstTo)},</p><p>${esc(from)} sent you a Sea Sculpt Club eGift card for ${esc(what)}!</p>` + msgH + `<p><strong>How to use it:</strong> pick a class, add it to your cart, and enter your code at checkout. It covers ${esc(spotsText)} in any class, and anything it doesn&rsquo;t use stays on the code for next time.</p><p><a href="https://seasculptclub.com/classes" style="color:#3D6789">Choose your class &rarr;</a></p><p>Questions? Just reply to this email.</p><p>See you on the mat,<br>Sea Sculpt Club</p></div>`;
      return { subject, text, html };
    }
    async function sendGiftEmail(booking, item, gift, idemKey, env) {
      if (!env.RESEND_API_KEY) return { status: "not_sent", reason: "Email service not configured: send this eGift by hand." };
      const msg = buildGiftEmail(booking, item, gift);
      const payload = {
        from: env.BOOKING_EMAIL_FROM || "Sea Sculpt Club <bookings@seasculptclub.com>",
        to: [gift.toEmail],
        cc: booking.purchaser.email ? [booking.purchaser.email] : void 0,
        reply_to: "seasculptclub@gmail.com",
        subject: msg.subject,
        text: msg.text,
        html: msg.html
      };
      if (env.BOOKING_EMAIL_BCC) payload.bcc = [env.BOOKING_EMAIL_BCC];
      try {
        const res = await fetch("https://api.resend.com/emails", {
          method: "POST",
          headers: { Authorization: `Bearer ${env.RESEND_API_KEY}`, "Content-Type": "application/json", "Idempotency-Key": `gift-${idemKey}` },
          body: JSON.stringify(payload)
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok) return { status: "failed", reason: data && (data.message || data.name) || `HTTP ${res.status}` };
        return { status: "sent", id: data.id || null, at: (/* @__PURE__ */ new Date()).toISOString() };
      } catch (err) {
        return { status: "failed", reason: String(err && err.message || err) };
      }
    }
    module.exports = { sendConfirmation, buildConfirmation, buildGiftEmail, sendGiftEmail };
  }
});

// cf/src/functions/create-checkout.js
var require_create_checkout = __commonJS({
  "cf/src/functions/create-checkout.js"(exports) {
    var { randomHex } = require_webcrypto();
    var { CATALOG, priceIdFor, describe } = require_catalog();
    var { store } = require_store();
    var { lookup, planCoverage, creditValueOf, spend, hold, emptyReason, notePromoEmail } = require_giftcodes();
    var { sendConfirmation } = require_email();
    var WAIVER_VERSION = "2026-11-24"; // photo/video notice is part of the waiver checkbox
    var CANCEL_POLICY_VERSION = "2026-12-10";
    var STRIPE_VERSION = "2026-03-25.dahlia; custom_checkout_payment_form_preview=v1";
    var INTEGRATION_ID = "538e8f4c-e01b-496b-96d2-98c3c2f2bee8";
    function json(statusCode, body) {
      return { statusCode, headers: { "Content-Type": "application/json", "Cache-Control": "no-store" }, body: JSON.stringify(body) };
    }
    var KNOWN_PUBLISHABLE_KEYS = {
      "51U71aV1UP4OSvub": { live: "pk_live_51U71aV1UP4OSvubVytUwtQowPJbnpE8y81AcRFO5TcsrW4fOoEzLKa6efrdIuichIqISypCbadnMfWTDQN6Ojs5i00M0gBV7Qv" }
    };
    var accountOf = (k) => {
      const m = /^(?:sk|rk|pk)_(?:live|test)_([0-9A-Za-z]{16})/.exec(k || "");
      return m ? m[1] : null;
    };
    function publishableKeyFor(secret) {
      const fromEnv = (process.env.STRIPE_PUBLISHABLE_KEY || "").trim();
      const sa = accountOf(secret), mode = /_live_/.test(secret || "") ? "live" : /_test_/.test(secret || "") ? "test" : null;
      if (fromEnv && accountOf(fromEnv) === sa) return { key: fromEnv, source: "setting" };
      const known = sa && mode && KNOWN_PUBLISHABLE_KEYS[sa] && KNOWN_PUBLISHABLE_KEYS[sa][mode];
      if (known) return { key: known, source: fromEnv ? "built-in (setting is from a different Stripe account)" : "built-in" };
      return { key: fromEnv, source: "setting" };
    }
    function keyMode(key, kind) {
      if (!key) return "missing";
      const prefixes = kind === "secret" ? ["sk", "rk"] : ["pk"];
      for (const p of prefixes) {
        if (key.startsWith(p + "_test_")) return "test";
        if (key.startsWith(p + "_live_")) return "live";
      }
      return kind === "secret" ? "invalid - should start with sk_ or rk_ (live or test)" : "invalid - should start with pk_live_ or pk_test_";
    }
    var clean = (v, max) => String(v == null ? "" : v).replace(/[\u0000-\u001f\u007f]/g, " ").replace(/\s+/g, " ").trim().slice(0, max);
    var EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
    function todayNJ() {
      if (process.env.BOOKING_TODAY_OVERRIDE) return process.env.BOOKING_TODAY_OVERRIDE;
      return new Intl.DateTimeFormat("en-CA", { timeZone: "America/New_York", year: "numeric", month: "2-digit", day: "2-digit" }).format(/* @__PURE__ */ new Date());
    }
    const US_STATES = "AL AK AZ AR CA CO CT DE DC FL GA HI ID IL IN IA KS KY LA ME MD MA MI MN MS MO MT NE NV NH NJ NM NY NC ND OH OK OR PA RI SC SD TN TX UT VT VA WA WV WI WY PR".split(" ");
    function validate(body) {
      const errors = [];
      const p = body.purchaser || {};
      const purchaser = { name: clean(p.name, 100), email: clean(p.email, 200).toLowerCase(), phone: clean(p.phone, 30) };
      if (purchaser.name.length < 2) errors.push("Please enter your full name.");
      if (!EMAIL_RE.test(purchaser.email)) errors.push("Please enter a valid email address.");
      if (purchaser.phone.replace(/\D/g, "").length < 10) errors.push("Please enter a phone number we can reach you at.");
      if (!Array.isArray(body.items) || !body.items.length) errors.push("Your cart is empty.");
      const lines = [];
      for (const raw of body.items || []) {
        const id = raw && raw.id;
        const item = CATALOG[id];
        if (item && item.soldOut) {
          errors.push(`Sorry, ${item.className}${item.dateLabel ? " (" + item.dateLabel + ")" : ""} is sold out. Please remove it from your cart.`);
          continue;
        }
        if (!item || item.retired || item.internal) {
          errors.push("One of the items in your cart is no longer available. Please refresh the page.");
          continue;
        }
        const cap = item.maxQty || 10;
        const qty = parseInt(raw.qty, 10);
        if (!(qty >= 1 && qty <= cap)) {
          errors.push(`Please choose between 1 and ${cap} for ${item.className}.`);
          continue;
        }
        if (item.kind === "class" && item.date && item.date < todayNJ()) {
          errors.push(`${item.className} on ${item.dateLabel} has already happened. Please remove it from your cart.`);
          continue;
        }
        if (lines.some((l) => l.id === id)) {
          errors.push("Your cart has a duplicate item. Please refresh the page.");
          continue;
        }
        let attendees = [];
        if (item.kind === "class") {
          const given = body.attendees && Array.isArray(body.attendees[id]) ? body.attendees[id] : [];
          attendees = given.slice(0, qty).map((n) => clean(n, 80));
          while (attendees.length < qty) attendees.push("");
          if (attendees.some((n) => n.length < 2)) errors.push(`Please enter a name for each spot in ${item.className} (${item.dateLabel}).`);
        }
        let gifts = [];
        if (item.kind === "gift") {
          const given = body.gifts && Array.isArray(body.gifts[id]) ? body.gifts[id] : [];
          const today = todayNJ(), last = addDays(today, 366);
          for (let n = 0; n < qty; n++) {
            const g = given[n] || {};
            const gift = {
              toName: clean(g.toName, 80),
              toEmail: clean(g.toEmail, 200).toLowerCase(),
              message: clean(g.message, 300),
              sendOn: g.send === "date" ? clean(g.sendOn, 10) : "now"
            };
            const label = qty > 1 ? `${item.className} (gift ${n + 1})` : item.className;
            if (gift.toName.length < 2) errors.push(`Please enter who ${label} is for.`);
            else if (!EMAIL_RE.test(gift.toEmail)) errors.push(`Please enter a valid email for the person receiving ${label}.`);
            else if (gift.sendOn !== "now" && (!/^\d{4}-\d{2}-\d{2}$/.test(gift.sendOn) || gift.sendOn < today || gift.sendOn > last)) {
              errors.push(`Please choose a send date for ${label} between today and one year from now.`);
            }
            if (gift.sendOn === today) gift.sendOn = "now";
            gifts.push(gift);
          }
        }
        lines.push({ id, qty, attendees, gifts });
      }
      const q = body.intake || {};
      const hasClass = lines.some((l) => CATALOG[l.id] && CATALOG[l.id].kind === "class");
      const intake = {
        heard: clean(q.heard, 60),
        heardOther: clean(q.heardOther, 120),
        injuries: String(q.injuries == null ? "" : q.injuries).replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, "").trim().slice(0, 600),
        photoConsent: q.photo === "yes" || q.photo === "no" ? q.photo : "",
        waiver: null,
        cancelPolicy: null
      };
      // Merch delivery: pick up at class (default) or ship for a flat $4.99 per order
      const hasMerch = lines.some((l) => CATALOG[l.id] && CATALOG[l.id].kind === "merch");
      if (hasMerch) {
        const d = body.delivery || {};
        if (d.method === "ship") {
          const readAddr = (a, word) => {
            const addr = { name: clean(a.name, 100) || purchaser.name, line1: clean(a.line1, 120), line2: clean(a.line2, 120), city: clean(a.city, 80), state: clean(a.state, 2).toUpperCase(), zip: clean(a.zip, 10) };
            if (addr.line1.length < 3) errors.push(`Please enter your street address for ${word}.`);
            else if (addr.city.length < 2) errors.push(`Please enter your city for ${word}.`);
            else if (!US_STATES.includes(addr.state)) errors.push(`Please choose your state for ${word}.`);
            else if (!/^\d{5}(-\d{4})?$/.test(addr.zip)) errors.push(`Please enter a 5-digit ZIP code for ${word}.`);
            return addr;
          };
          const addr = readAddr(d.address || {}, "shipping");
          intake.delivery = { method: "ship", fee: CATALOG.shipping.amount, address: addr };
          // Older cached carts don't send billingSame; leave billing unrecorded for those.
          if (d.billingSame === true) intake.delivery.billingSame = true;
          else if (d.billingSame === false) { intake.delivery.billingSame = false; intake.delivery.billing = readAddr(d.billing || {}, "billing"); }
          lines.push({ id: "shipping", qty: 1, attendees: [], gifts: [] });
        } else {
          intake.delivery = { method: "pickup" };
        }
      }
      if (hasClass) {
        if (q.waiver !== true) errors.push("Please agree to the Liability Waiver & Release to book a class.");
        else {
          intake.waiver = { accepted: true, version: WAIVER_VERSION, at: (/* @__PURE__ */ new Date()).toISOString() };
          intake.photoConsent = "yes"; // agreed as part of the waiver checkbox
        }
        if (q.cancelPolicy !== true) errors.push("Please confirm you understand the cancellation policy to book a class.");
        else intake.cancelPolicy = { accepted: true, version: CANCEL_POLICY_VERSION, at: (/* @__PURE__ */ new Date()).toISOString() };
      }
      return { errors, purchaser, lines, intake };
    }
    function addDays(ymd, days) {
      const d = /* @__PURE__ */ new Date(ymd + "T12:00:00Z");
      d.setUTCDate(d.getUTCDate() + days);
      return d.toISOString().slice(0, 10);
    }
    function setupCheck() {
      const secret = (process.env.STRIPE_SECRET_KEY || "").trim();
      const mode = keyMode(secret, "secret");
      const report = {
        functionDeployed: true,
        stripeApiVersion: STRIPE_VERSION,
        secretKey: mode,
        publishableKey: keyMode(publishableKeyFor(secret).key, "publishable"),
        publishableKeySource: publishableKeyFor(secret).source,
        webhookSecret: process.env.STRIPE_WEBHOOK_SECRET ? "set" : "MISSING",
        adminPassword: (process.env.ADMIN_PASSWORD || "").length >= 12 ? "set" : "MISSING (12+ characters)",
        adminPin: /^\d{4}$/.test(String(process.env.ADMIN_PIN || "").trim()) ? "set" : "not set (optional, 4 digits)",
        confirmationEmail: process.env.RESEND_API_KEY ? "set" : "not configured (Stripe receipt only)"
      };
      report.keysSameMode = report.secretKey === report.publishableKey && (mode === "test" || mode === "live");
      const acct = (k) => {
        const m = /^(?:sk|rk|pk)_(?:live|test)_([0-9A-Za-z]{16})/.exec(k || "");
        return m ? m[1] : null;
      };
      const sa = acct(secret), pa = acct(publishableKeyFor(secret).key);
      report.keysSameAccount = !!(sa && pa && sa === pa);
      if (sa && pa && sa !== pa) report.keysProblem = "The publishable key is from a different Stripe account than the secret key: the on-site payment form can't load, so customers are sent to Stripe's page.";
      report.priceIds = {};
      for (const id of Object.keys(CATALOG)) report.priceIds[id] = priceIdFor(id, mode, process.env) ? "set" : "MISSING";
      report.ready = report.keysSameMode && report.keysSameAccount && report.webhookSecret === "set";
      return json(200, report);
    }
    exports.handler = async (event) => {
      if (event.httpMethod === "GET") return setupCheck();
      if (event.httpMethod !== "POST") return json(405, { error: "Method not allowed" });
      const secret = (process.env.STRIPE_SECRET_KEY || "").trim();
      const publishableKey = publishableKeyFor(secret).key;
      if (!secret || !publishableKey) return json(500, { error: "Checkout is not set up yet.", code: "keys_missing" });
      const mode = keyMode(secret, "secret");
      if (mode !== keyMode(publishableKey, "publishable")) return json(500, { error: "Checkout is not set up correctly.", code: "key_mode_mismatch" });
      let body;
      try {
        body = JSON.parse(event.body || "{}");
      } catch (e) {
        return json(400, { error: "Bad request" });
      }
      const hosted = body.mode === "hosted";
      const { errors, purchaser, lines, intake } = validate(body);
      if (intake.waiver) {
        const h = event.headers || {};
        intake.waiver.ip = String(h["cf-connecting-ip"] || h["x-forwarded-for"] || "").split(",")[0].trim() || null;
        intake.waiver.userAgent = clean(h["user-agent"], 200) || null;
      }
      if (!errors.length && lines.some((l) => CATALOG[l.id] && CATALOG[l.id].kind === "merch")) {
        try {
          const invMod = require_inventory();
          invMod.reset();
          const inv = await invMod.compute(event);
          for (const l of lines) {
            const it = CATALOG[l.id];
            if (!it || it.kind !== "merch") continue;
            const n = invMod.left(inv, l.id, "");
            if (n === null) continue;
            if (n <= 0) errors.push(`Sorry, the ${it.className} is sold out. Please remove it from your cart.`);
            else if (l.qty > n) errors.push(`Only ${n} ${it.className}${n === 1 ? " is" : "s are"} left. Please lower the quantity in your cart.`);
          }
        } catch (e) { console.error("Inventory check failed:", e && e.message); }
      }
      if (errors.length) return json(400, { error: errors[0], errors, code: "invalid_details" });
      const ref = "SSC-" + randomHex(4).toUpperCase();
      let gift = null;
      let chargeLines = lines.map((l) => ({ ...l, chargeQty: l.qty }));
      if (body.giftCode) {
        const g = await lookup(store(event), body.giftCode, purchaser.email);
        if (g.error) return json(400, { error: g.error, code: "gift_invalid" });
        const plan = planCoverage(lines, g.usable, g.rec.onlyFor, creditValueOf(g.rec));
        if (!plan.classSpots && g.rec.onlyFor && g.rec.onlyFor.length) return json(400, { error: `This code is for ${g.rec.onlyFor.map((id) => CATALOG[id] ? CATALOG[id].className : id).join(" or ")}. Add it to your cart to use your code.`, code: "gift_invalid" });
        if (!plan.classSpots) return json(400, { error: "Codes cover class spots. Add a class to your cart to use yours.", code: "gift_invalid" });
        if (plan.n < 1) return json(400, { error: emptyReason(g.rec), code: "gift_invalid" });
        gift = { code: g.code, kind: g.rec.kind || "gift", credits: plan.n, value: plan.value, cover: plan.cover, topUp: plan.topUp, topUpTotal: plan.topUpTotal };
        chargeLines = lines.map((l) => ({ ...l, chargeQty: l.qty - (plan.cover[l.id] || 0) })).filter((l) => l.chargeQty > 0);
      }
      if (gift && !chargeLines.length && !gift.topUpTotal) return freeBooking(event, { ref, mode, purchaser, lines, gift, intake });
      // Loyalty: a signed-in member with an unused 5-class reward gets 10% off the merch in this order.
      let memberMerch = null;
      if (chargeLines.some((l) => CATALOG[l.id] && CATALOG[l.id].kind === "merch")) {
        try {
          const acctL = await accountForRequest(store(event), event);
          if (acctL && acctL.email === purchaser.email.trim().toLowerCase()) {
            const stL = await require_loyalty().status(store(event), acctL.email, acctL.user && acctL.user.name);
            if (stL && stL.merchLeft > 0) memberMerch = { pct: stL.merchPct };
          }
        } catch (e) { console.error("Loyalty check failed:", e && e.message); }
      }
      const unitFor = (id) => CATALOG[id].kind === "merch" && memberMerch ? CATALOG[id].amount - Math.round(CATALOG[id].amount * memberMerch.pct / 100) : CATALOG[id].amount;
      // ---- PayPal: same cart, same server-side prices and codes; only the payment step differs ----
      if (body.provider === "paypal") return paypalOrder(event, { ref, purchaser, lines, chargeLines, gift, intake, promoCode: String(body.promoCode || "").trim(), funding: body.funding === "venmo" ? "venmo" : "paypal", memberMerch, unitFor });
      const byPrice = /* @__PURE__ */ new Map();
      const missing = [];
      for (const line of chargeLines) {
        // Events with no Stripe price are charged their catalog price directly (inline price_data).
        const priceId = priceIdFor(line.id, mode, process.env) || (CATALOG[line.id].amount ? "inline:" + line.id : null);
        if (!priceId) {
          missing.push(CATALOG[line.id].className);
          continue;
        }
        if (!byPrice.has(priceId)) byPrice.set(priceId, []);
        byPrice.get(priceId).push(line);
      }
      if (missing.length) {
        return json(400, { error: `${missing.join(", ")} can't be booked online yet. Please email seasculptclub@gmail.com.`, code: "price_not_configured" });
      }
      let promo = null;
      const promoCode = String(body.promoCode || "").trim().toUpperCase().replace(/[^A-Z0-9_-]/g, "").slice(0, 40);
      if (promoCode) {
        try {
          const pr = await fetch("https://api.stripe.com/v1/promotion_codes?active=true&limit=1&code=" + encodeURIComponent(promoCode), {
            headers: { Authorization: `Bearer ${secret}`, "Stripe-Version": STRIPE_VERSION }
          });
          const pd = await pr.json();
          if (pr.ok && pd && Array.isArray(pd.data)) {
            if (!pd.data.length) return json(400, { error: `${promoCode} isn't a valid code, or it has expired.`, code: "promo_invalid" });
            promo = { code: promoCode, id: pd.data[0].id };
          } else {
            console.warn("Promotion code lookup unavailable:", pd && pd.error && pd.error.message);
          }
        } catch (err) {
          console.warn("Promotion code lookup failed:", err && err.message);
        }
      }
      const summary = lines.map((l) => describe(CATALOG[l.id], l.qty));
      if (gift && gift.kind === "promo") summary.push(`Promo ${gift.code}: $${(gift.value / 100).toFixed(2).replace(/\.00$/, "")} off`);
      else {
        if (gift) summary.push(`${gift.kind === "pack" ? "Class code" : "eGift"} ${gift.code} covers ${gift.credits} ${gift.credits === 1 ? "spot" : "spots"}`);
        if (gift && gift.topUpTotal) summary.push(`premium event difference $${(gift.topUpTotal / 100).toFixed(2).replace(/\.00$/, "")}`);
      }
      const params = new URLSearchParams();
      params.append("ui_mode", hosted ? "hosted_page" : "form");
      params.append("mode", "payment");
      params.append("billing_address_collection", "auto");
      params.append("phone_number_collection[enabled]", "false");
      params.append("automatic_tax[enabled]", "false");
      params.append("submit_type", "auto");
      if (!hosted) params.append("integration_identifier", INTEGRATION_ID);
      if (promo) params.append("discounts[0][promotion_code]", promo.id);
      else params.append("allow_promotion_codes", "true");
      // Signed in with the same email? Attach their Stripe customer so saved cards appear and Stripe offers "save my card".
      let savedCards = false;
      const account = await accountForRequest(store(event), event);
      if (account && account.email === purchaser.email.trim().toLowerCase()) {
        const cus = await stripeCustomerFor(store(event), account, purchaser, secret, mode === "live");
        if (cus) {
          params.append("customer", cus);
          params.append("customer_update[name]", "auto");
          params.append("customer_update[address]", "auto");
          params.append("saved_payment_method_options[payment_method_save]", "enabled");
          params.append("saved_payment_method_options[allow_redisplay_filters][0]", "always");
          savedCards = true;
        }
      }
      if (!savedCards) params.append("customer_email", purchaser.email);
      params.append("client_reference_id", ref);
      let i = 0;
      for (const [priceId, group] of byPrice) {
        if (priceId.startsWith("inline:")) {
          const c = CATALOG[priceId.slice(7)];
          params.append(`line_items[${i}][price_data][currency]`, "usd");
          params.append(`line_items[${i}][price_data][unit_amount]`, String(unitFor(priceId.slice(7))));
          params.append(`line_items[${i}][price_data][product_data][name]`, c.className + (c.kind === "merch" && memberMerch ? ` (${memberMerch.pct}% member reward)` : ""));
          const pdDesc = [c.dateLabel, c.time, c.location].filter(Boolean).join(" \xB7 ");
          if (pdDesc) params.append(`line_items[${i}][price_data][product_data][description]`, pdDesc);
        } else {
          params.append(`line_items[${i}][price]`, priceId);
        }
        params.append(`line_items[${i}][quantity]`, String(group.reduce((n, l) => n + l.chargeQty, 0)));
        params.append(`line_items[${i}][metadata][items]`, group.map((l) => `${l.id}:${l.chargeQty}`).join(","));
        i++;
      }
      // Premium events booked with a code: each class on a code is worth $35, so the difference is paid here.
      if (gift && gift.topUpTotal) {
        for (const [id, t] of Object.entries(gift.topUp)) {
          params.append(`line_items[${i}][price_data][currency]`, "usd");
          params.append(`line_items[${i}][price_data][unit_amount]`, String(t.unit));
          params.append(`line_items[${i}][price_data][product_data][name]`, gift.kind === "promo" ? `${CATALOG[id].className} (${gift.code}: $${(gift.value / 100).toFixed(0)} off)` : `${CATALOG[id].className}: premium event difference`);
          params.append(`line_items[${i}][quantity]`, String(t.qty));
          params.append(`line_items[${i}][metadata][items]`, `${id}:topup:${t.qty}`);
          i++;
        }
      }
      params.append("metadata[booking_ref]", ref);
      params.append("metadata[purchaser_name]", purchaser.name);
      params.append("metadata[purchaser_email]", purchaser.email);
      params.append("metadata[purchaser_phone]", purchaser.phone);
      params.append("metadata[items]", lines.map((l) => `${l.id}:${l.qty}`).join(","));
      lines.forEach((l, n) => {
        if (l.attendees.length) params.append(`metadata[attendees_${n}]`, `${l.id}=${l.attendees.join(" | ")}`.slice(0, 500));
      });
      lines.forEach((l, n) => {
        if (l.gifts && l.gifts.length) params.append(`metadata[gifts_${n}]`, `${l.id}=${l.gifts.map((g) => `${g.toName}~${g.toEmail}~${g.sendOn}`).join(" | ")}`.slice(0, 500));
      });
      if (gift) {
        params.append("metadata[gift_code]", gift.code);
        params.append("metadata[gift_credits]", String(gift.credits));
        params.append("metadata[gift_kind]", gift.kind);
        params.append("metadata[gift_cover]", Object.entries(gift.cover).map(([id, q]) => `${id}:${q}`).join(","));
        params.append("expires_at", String(Math.floor(Date.now() / 1e3) + 31 * 60));
      }
      if (intake.heard) params.append("metadata[intake_heard]", (intake.heard + (intake.heardOther ? ": " + intake.heardOther : "")).slice(0, 200));
      if (intake.photoConsent) params.append("metadata[intake_photo]", intake.photoConsent);
      if (intake.injuries) params.append("metadata[intake_injuries]", intake.injuries.slice(0, 500));
      if (intake.waiver) params.append("metadata[intake_waiver]", `accepted v${intake.waiver.version} at ${intake.waiver.at}`);
      if (intake.cancelPolicy) params.append("metadata[intake_cancel]", `accepted v${intake.cancelPolicy.version} at ${intake.cancelPolicy.at}`);
      const description = `Sea Sculpt Club booking ${ref}: ${summary.join("; ")}`;
      if (hosted) params.append("custom_text[submit][message]", ("Booking: " + summary.join(" \u2022 ")).slice(0, 1200));
      params.append("payment_intent_data[description]", description.slice(0, 1e3));
      params.append("payment_intent_data[receipt_email]", purchaser.email);
      params.append("payment_intent_data[metadata][booking_ref]", ref);
      const site = (process.env.SITE_URL || "").replace(/\/+$/, "") || event.headers && (event.headers.origin || "https://" + event.headers.host) || "";
      const doneUrl = site + "/classes.html?checkout=complete&session_id={CHECKOUT_SESSION_ID}";
      if (hosted) {
        params.append("success_url", doneUrl);
        params.append("cancel_url", site + "/classes.html?checkout=cancel#events");
      } else {
        params.append("return_url", doneUrl);
      }
      let data, res;
      try {
        res = await fetch("https://api.stripe.com/v1/checkout/sessions", {
          method: "POST",
          headers: { Authorization: `Bearer ${secret}`, "Stripe-Version": STRIPE_VERSION, "Content-Type": "application/x-www-form-urlencoded" },
          body: params.toString()
        });
        data = await res.json();
        // If Stripe won't accept the saved-card options, start checkout the normal way instead of failing.
        if (!res.ok && savedCards && /customer|saved_payment_method|allow_redisplay/i.test(String(data && data.error && (data.error.param || data.error.message) || ""))) {
          console.warn("Saved cards unavailable, retrying without:", data.error && data.error.message);
          for (const k of ["customer", "customer_update[name]", "customer_update[address]", "saved_payment_method_options[payment_method_save]", "saved_payment_method_options[allow_redisplay_filters][0]"]) params.delete(k);
          params.append("customer_email", purchaser.email);
          savedCards = false;
          res = await fetch("https://api.stripe.com/v1/checkout/sessions", {
            method: "POST",
            headers: { Authorization: `Bearer ${secret}`, "Stripe-Version": STRIPE_VERSION, "Content-Type": "application/x-www-form-urlencoded" },
            body: params.toString()
          });
          data = await res.json();
        }
      } catch (err) {
        console.error("Stripe request failed", err);
        return json(424, { error: "Checkout couldn't start. Please try again in a moment.", code: "stripe_unreachable" });
      }
      if (!res.ok) {
        const msg = data && data.error && data.error.message || "";
        console.error("Stripe error:", data && data.error);
        if (promo && data && data.error && /discount|coupon|promotion/i.test(msg + " " + (data.error.param || ""))) {
          return json(400, { error: `${promo.code} can't be used with the items in your cart.`, code: "promo_invalid", detail: msg });
        }
        const code = res.status === 403 || /permission/i.test(msg) ? "stripe_key_missing_permission" : /No such price/i.test(msg) ? "stripe_price_not_found" : "stripe_" + (data && data.error && (data.error.code || data.error.type) || "error");
        return json(424, { error: "Checkout couldn't start. Please try again in a moment.", code, detail: msg });
      }
      if (gift) {
        const until = new Date(Date.now() + 36 * 60 * 1e3).toISOString();
        try {
          await hold(store(event), gift.code, gift.credits, data.id, until);
          if (gift.kind === "promo") await notePromoEmail(store(event), gift.code, purchaser.email, data.id);
        } catch (err) {
          await expireSession(secret, data.id);
          if (err.code === "not_enough") return json(409, { error: "This code was just used. Please check it and try again.", code: "gift_invalid" });
          console.error("Could not hold eGift credits:", err && err.message);
          return json(424, { error: "Checkout couldn't start. Please try again in a moment.", code: "gift_hold_failed" });
        }
      }
      try {
        await store(event).setJSON(`pending/${data.id}`, {
          ref,
          sessionId: data.id,
          livemode: mode === "live",
          createdAt: (/* @__PURE__ */ new Date()).toISOString(),
          purchaser,
          intake,
          lines: lines.map((l) => ({ ...l, ...pick(CATALOG[l.id]), giftCovered: gift ? gift.cover[l.id] || 0 : 0 })),
          giftRedemption: gift ? { code: gift.code, kind: gift.kind, credits: gift.credits, value: gift.value } : null,
          memberMerch,
          expectedAmount: chargeLines.reduce((n, l) => n + unitFor(l.id) * l.chargeQty, 0) + (gift && gift.topUpTotal || 0)
        });
      } catch (err) {
        console.error("Could not save pending booking (metadata backup will be used):", err && err.message);
      }
      const promoInfo = promoCode ? { promoCode, promoApplied: !!promo } : {};
      if (hosted) return json(200, { url: data.url, ref, ...promoInfo });
      return json(200, { clientSecret: data.client_secret, publishableKey, ref, ...promoInfo });
    };
    function pick(item) {
      const { kind, className, date, dateLabel, time, location, amount } = item;
      return { kind, className, date: date || null, dateLabel: dateLabel || null, time: time || null, location: location || null, unitAmount: amount };
    }
    async function expireSession(secret, id) {
      try {
        await fetch(`https://api.stripe.com/v1/checkout/sessions/${encodeURIComponent(id)}/expire`, {
          method: "POST",
          headers: { Authorization: `Bearer ${secret}`, "Stripe-Version": STRIPE_VERSION }
        });
      } catch (e) {
      }
    }
    async function paypalOrder(event, { ref, purchaser, lines, chargeLines, gift, intake, promoCode, funding, memberMerch, unitFor }) {
      unitFor = unitFor || ((id) => CATALOG[id].amount);
      const env = process.env;
      if (!paypalConfigured(env) || paypalVisibility(env) === "off") return json(400, { error: "PayPal isn't available right now. Please pay by card.", code: "paypal_off" });
      if (promoCode) return json(400, { error: "Promo codes work with card payment. Remove the code to pay with PayPal, or pay by card.", code: "promo_paypal" });
      const items = [];
      for (const l of chargeLines) {
        if (!l.chargeQty) continue;
        const it = CATALOG[l.id];
        items.push({ name: (it.className + (it.kind === "merch" && memberMerch ? ` (${memberMerch.pct}% member reward)` : "")).slice(0, 127), sku: l.id.slice(0, 127), quantity: String(l.chargeQty), category: "DIGITAL_GOODS", unit_amount: { currency_code: "USD", value: ppMoney(unitFor(l.id)) } });
      }
      if (gift && gift.topUpTotal) {
        for (const [id, t] of Object.entries(gift.topUp)) {
          items.push({ name: (gift.kind === "promo" ? `${CATALOG[id].className} (${gift.code}: $${(gift.value / 100).toFixed(0)} off)` : `${CATALOG[id].className}: premium event difference`).slice(0, 127), sku: `${id}-difference`.slice(0, 127), quantity: String(t.qty), category: "DIGITAL_GOODS", unit_amount: { currency_code: "USD", value: ppMoney(t.unit) } });
        }
      }
      const total = items.reduce((n, i) => n + ppCents(i.unit_amount.value) * Number(i.quantity), 0);
      const expected = chargeLines.reduce((n, l) => n + unitFor(l.id) * l.chargeQty, 0) + (gift && gift.topUpTotal || 0);
      if (!total || total !== expected) return json(400, { error: "Nothing to pay for in this cart.", code: "paypal_total" });
      let res;
      try {
        res = await paypalFetch(env, "/v2/checkout/orders", {
          method: "POST",
          requestId: "ssc-order-" + ref,
          body: {
            intent: "CAPTURE",
            purchase_units: [{
              reference_id: ref, custom_id: ref, invoice_id: ref,
              description: `Sea Sculpt Club booking ${ref}`.slice(0, 127),
              amount: { currency_code: "USD", value: ppMoney(total), breakdown: { item_total: { currency_code: "USD", value: ppMoney(total) } } },
              items
            }],
            payment_source: funding === "venmo"
              ? { venmo: { experience_context: { brand_name: "Sea Sculpt Club", shipping_preference: "NO_SHIPPING" } } }
              : { paypal: { experience_context: { brand_name: "Sea Sculpt Club", shipping_preference: "NO_SHIPPING", user_action: "PAY_NOW", locale: "en-US" } } }
          }
        });
      } catch (err) {
        console.error("PayPal order failed:", err && err.message);
        return json(424, { error: "PayPal couldn't start. Please try again or pay by card.", code: "paypal_unreachable", detail: String(err && err.message || "").slice(0, 200) });
      }
      if (!res.ok || !res.data.id) {
        console.error("PayPal order error:", JSON.stringify(res.data).slice(0, 500));
        return json(424, { error: "PayPal couldn't start. Please try again or pay by card.", code: "paypal_error", detail: res.data && (res.data.message || res.data.name) });
      }
      const id = "pp_" + res.data.id;
      const db = store(event);
      if (gift) {
        try {
          await hold(db, gift.code, gift.credits, id, new Date(Date.now() + 3 * 3600e3).toISOString());
          if (gift.kind === "promo") await notePromoEmail(db, gift.code, purchaser.email, id);
        } catch (err) {
          if (err.code === "not_enough") return json(409, { error: "This code was just used. Please check it and try again.", code: "gift_invalid" });
          console.error("Could not hold code credits (PayPal):", err && err.message);
          return json(424, { error: "Checkout couldn't start. Please try again in a moment.", code: "gift_hold_failed" });
        }
      }
      await db.setJSON(`pending/${id}`, {
        ref, sessionId: id, provider: "paypal", paypalOrderId: res.data.id, livemode: paypalEnv(env) === "live",
        createdAt: new Date().toISOString(), purchaser, intake,
        lines: lines.map((l) => ({ ...l, ...pick(CATALOG[l.id]), giftCovered: gift ? gift.cover[l.id] || 0 : 0 })),
        giftRedemption: gift ? { code: gift.code, kind: gift.kind, credits: gift.credits, value: gift.value } : null,
        memberMerch: memberMerch || null,
        expectedAmount: total
      });
      return json(200, { paypalOrderId: res.data.id, ref });
    }
    async function freeBooking(event, { ref, mode, purchaser, lines, gift, intake }) {
      const db = store(event);
      const id = "gift_" + ref;
      try {
        await spend(db, gift.code, gift.credits, id, ref);
        if (gift.kind === "promo") await notePromoEmail(db, gift.code, purchaser.email, id);
      } catch (err) {
        if (err.code === "not_enough") return json(409, { error: "This code was just used. Please check it and try again.", code: "gift_invalid" });
        console.error("Could not use eGift credits:", err && err.message);
        return json(424, { error: "Booking couldn't be completed. Please try again in a moment.", code: "gift_spend_failed" });
      }
      const now = (/* @__PURE__ */ new Date()).toISOString();
      const booking = {
        id,
        ref,
        status: "paid",
        livemode: mode === "live",
        purchaser,
        intake,
        items: lines.map((l) => {
          const it = pick(CATALOG[l.id]);
          return {
            catalogId: l.id,
            kind: it.kind,
            className: it.className,
            date: it.date,
            dateLabel: it.dateLabel,
            time: it.time,
            location: it.location,
            spots: l.qty,
            attendees: l.attendees || [],
            unitAmount: it.unitAmount,
            giftCovered: gift.cover[l.id] || 0
          };
        }),
        amountTotal: 0,
        currency: "usd",
        paymentIntent: null,
        sessionId: null,
        stripeEventId: null,
        source: "egift",
        flags: [],
        giftRedemption: { code: gift.code, kind: gift.kind, credits: gift.credits, value: gift.value },
        createdAt: now,
        paidAt: now,
        confirmation: { status: "pending" }
      };
      await db.setJSON(`bookings/${id}`, booking, { onlyIfNew: true });
      await ensureAccountForBooking(db, booking, process.env);
      booking.confirmation = await sendConfirmation(booking, process.env);
      await db.setJSON(`bookings/${id}`, booking);
      return json(200, { free: true, ref, bookingId: id });
    }
  }
});

// cf/src/lib/stripe-signature.js
var require_stripe_signature = __commonJS({
  "cf/src/lib/stripe-signature.js"(exports, module) {
    var { hmacSha256, fromHex, timingSafeEqual } = require_webcrypto();
    async function verifyStripeSignature(rawBody, header, secret, toleranceSeconds = 300, now = Math.floor(Date.now() / 1e3)) {
      if (!secret) return { ok: false, reason: "webhook secret not configured" };
      if (!header) return { ok: false, reason: "missing Stripe-Signature header" };
      let timestamp = null;
      const signatures = [];
      for (const part of String(header).split(",")) {
        const i = part.indexOf("=");
        if (i < 0) continue;
        const k = part.slice(0, i).trim();
        const v = part.slice(i + 1).trim();
        if (k === "t") timestamp = parseInt(v, 10);
        if (k === "v1") signatures.push(v);
      }
      if (!timestamp || !signatures.length) return { ok: false, reason: "malformed Stripe-Signature header" };
      if (Math.abs(now - timestamp) > toleranceSeconds) return { ok: false, reason: "timestamp outside tolerance" };
      const expected = await hmacSha256(secret, `${timestamp}.${rawBody}`);
      const match = signatures.some((sig) => timingSafeEqual(fromHex(sig), expected));
      return match ? { ok: true } : { ok: false, reason: "signature mismatch" };
    }
    module.exports = { verifyStripeSignature };
  }
});

// cf/src/lib/recovery.js
var require_recovery = __commonJS({
  "cf/src/lib/recovery.js"(exports, module) {
    var { CATALOG } = require_catalog();
    var WAVE_FALL_AT = Date.parse("2026-10-01T00:00:00Z");
    var WAVE_NOV_AT = Date.parse("2026-10-24T04:00:00Z");
    // After the Nov 14 Wave Sculpt, any payment through an old Wave link counts toward Friendsgiving (owner's call).
    var WAVE_TO_FRIENDSGIVING_AT = Date.parse("2026-11-14T17:00:00Z");
    var FRIENDSGIVING_OVER_AT = Date.parse("2026-11-21T17:00:00Z");
    var waveToFriendsgiving = (created) => ({ catalogId: "friendsgiving-nov21", flag: created >= FRIENDSGIVING_OVER_AT ? "Paid through an old Wave link after Friendsgiving: confirm which class with the customer." : "Paid through an old Wave Sculpt link; counted toward Friendsgiving (Nov 21)." });
    var RESCHEDULED_AT = Date.parse("2026-09-26T20:00:00Z");
    var PRICE_RULES = {
      "price_1UNj9B1UP4OSvubVuvnfC50h": () => ({ catalogId: "pumpkins-oct18" }),
      "price_1ULtsA1UP4OSvubVgRljGfr6": () => ({
        className: "Seaview Sculpt at McLoone's Pier House",
        date: null,
        dateLabel: "Nov 4 or Nov 18 (not recorded)",
        time: "10:00 AM",
        location: "McLoone's Pier House, 1 Ocean Blvd, Long Branch, NJ",
        flag: "Date not recorded: paid through a Payment Link that doesn't ask for Nov 4 vs Nov 18. Confirm with the customer."
      }),
      "price_1U8sHQ1UP4OSvubVQcIG5TRv": (created) => ({
        className: "Belmar Sunset Sculpt",
        date: "2026-10-02",
        dateLabel: "Friday, October 2, 2026",
        time: "6:00 PM",
        location: "Belmar Beach, NJ",
        flag: created < RESCHEDULED_AT ? "Bought when this class was set for Sept 25; it was moved to Oct 2." : null
      }),
      "price_1U8sw81UP4OSvubVEe80VqnC": (created) => ({
        className: "Belmar Beach Sculpt",
        date: "2026-10-03",
        dateLabel: "Saturday, October 3, 2026",
        time: "10:00 AM",
        location: "Belmar Beach, NJ",
        flag: created < RESCHEDULED_AT ? "Bought when this class was set for Sept 26 at 9 AM; it was moved to Oct 3 at 10 AM." : null
      }),
      "price_1UBi8l1UP4OSvubVee9J1fqo": () => ({
        className: "Sea Bright Beach Sculpt",
        date: "2026-09-19",
        dateLabel: "Saturday, September 19, 2026",
        time: "9:00 AM",
        location: "Sea Bright Beach, NJ"
      }),
      "price_1UVBrH1UP4OSvubVkW6s7LNp": () => ({ catalogId: "friendsgiving-nov21" }),
      // Wave Friendsgiving link
      "price_1UYbtw1UP4OSvubVXXK3O4XJ": () => ({ catalogId: "santa-dec5" }),
      // Santa Sculpt Dec 5
      "price_1U981k1UP4OSvubVnoRtLkX9": (created, desc) => created >= WAVE_TO_FRIENDSGIVING_AT ? waveToFriendsgiving(created) : created >= WAVE_NOV_AT ? { catalogId: "wave-nov14" } : created >= WAVE_FALL_AT ? {
        className: "Wave Sculpt",
        date: null,
        dateLabel: "Fri Oct 16 or Oct 23 (not recorded)",
        time: "8:00 AM",
        location: "Indoors at Wave Resort, Long Branch, NJ",
        flag: "Date not recorded: paid through the Wave Sculpt Payment Link, which doesn't ask for Oct 16 vs Oct 23. Confirm with the customer."
      } : /9\/12/.test(desc || "") ? { className: "Poolside Pilates at Wave Resort", date: "2026-09-12", dateLabel: "Saturday, September 12, 2026", time: "1:00 PM", location: "Wave Resort, Long Branch, NJ" } : { className: "Wave Sculpt / Poolside Pilates", date: null, dateLabel: "Unknown", time: null, location: "Wave Resort, Long Branch, NJ", flag: "Class date unclear from the payment." },
      "price_1U89771UP4OSvubVLZecB51C": (created) => created >= WAVE_TO_FRIENDSGIVING_AT ? waveToFriendsgiving(created) : created >= WAVE_FALL_AT ? {
        className: "Wave Sculpt (paid via old Poolside Pilates link)",
        date: null,
        dateLabel: "Probably Fri Oct 16 or Oct 23",
        time: "8:00 AM",
        location: "Indoors at Wave Resort, Long Branch, NJ",
        flag: 'Paid through the old summer "Poolside Pilates" link (the QR on the first Wave flyer). Most likely Wave Sculpt; confirm the date with the customer.'
      } : {
        className: "Poolside Pilates at Wave Resort",
        date: null,
        dateLabel: "Probably Saturday, Aug 29, 2026",
        time: "1:00 PM",
        location: "Wave Resort, Long Branch, NJ",
        flag: "Date unclear: the Payment Link covered weekly Saturday classes. Most likely Aug 29."
      },
      "price_1U71u01UP4OSvubVzV57Zqmu": () => ({
        className: "Event (custom amount)",
        date: null,
        dateLabel: "Unknown",
        time: null,
        location: null,
        flag: `Generic "Event" payment: class and date can't be determined.`
      })
    };
    var BY_LIVE_PRICE = {};
    for (const [id, item] of Object.entries(CATALOG)) if (item.priceId) BY_LIVE_PRICE[item.priceId] = BY_LIVE_PRICE[item.priceId] || id;
    function itemFromCatalog(id, spots, attendees) {
      const c = CATALOG[id];
      return {
        catalogId: id,
        kind: c.kind,
        className: c.className,
        date: c.date || null,
        dateLabel: c.dateLabel || null,
        time: c.time || null,
        location: c.location || null,
        spots,
        attendees: attendees || [],
        unitAmount: c.amount
      };
    }
    function catalogIdFromName(desc) {
      const d = (desc || "").toLowerCase();
      if (d.startsWith("bogo")) return "intro-bogo";
      if (d.startsWith("3-class pack")) return "pack-3";
      if (d.startsWith("4-class pack")) return "pack-4";
      if (d.startsWith("6-class pack")) return "pack-6";
      if (d.startsWith("single class")) return "single";
      if (d.startsWith("egift") && d.includes("2 class")) return "gift-2";
      if (d.startsWith("egift") && d.includes("1 event")) return "gift-event";
      if (d.startsWith("egift") && d.includes("1 class")) return "gift-1";
      if (d.startsWith("pumpkins")) return "pumpkins-oct18";
      if (d.includes("seaview") && d.includes("nov 4")) return "seaview-nov4";
      if (d.includes("seaview") && d.includes("nov 18")) return "seaview-nov18";
      return null;
    }
    function phoneOf(session) {
      const cd = session.customer_details || {};
      if (cd.phone) return cd.phone;
      for (const f of session.custom_fields || []) {
        const v = f.text && f.text.value || f.numeric && f.numeric.value;
        if (v && /phone/i.test(f.key || "")) return v;
      }
      return "";
    }
    function classifySession(session, lineItems) {
      const created = (session.created || 0) * 1e3;
      const items = [];
      const flags = [];
      const md = session.metadata || {};
      if (md.items) {
        for (const pair of md.items.split(",")) {
          const [id, q] = pair.split(":");
          if (CATALOG[id]) items.push(itemFromCatalog(id, parseInt(q, 10) || 1));
        }
      } else if (md.cart) {
        for (const part of md.cart.split(",")) {
          const m = part.trim().match(/^(\S+) x(\d+)$/);
          if (m && CATALOG[m[1]]) items.push(itemFromCatalog(m[1], parseInt(m[2], 10)));
        }
      }
      if (!items.length) {
        for (const li of lineItems || []) {
          const priceId = li.price && li.price.id;
          const qty = li.quantity || 1;
          if (priceId && BY_LIVE_PRICE[priceId] && !PRICE_RULES[priceId]) {
            items.push(itemFromCatalog(BY_LIVE_PRICE[priceId], qty));
            continue;
          }
          if (priceId && PRICE_RULES[priceId]) {
            const r = PRICE_RULES[priceId](created, li.description);
            if (r.catalogId) {
              items.push(itemFromCatalog(r.catalogId, qty));
              if (r.flag) flags.push(r.flag);
              continue;
            }
            items.push({
              catalogId: null,
              kind: "class",
              className: r.className,
              date: r.date,
              dateLabel: r.dateLabel,
              time: r.time,
              location: r.location,
              spots: qty,
              attendees: [],
              unitAmount: li.price.unit_amount
            });
            if (r.flag) flags.push(r.flag);
            continue;
          }
          const byName = catalogIdFromName(li.description);
          if (byName) {
            items.push(itemFromCatalog(byName, qty));
            continue;
          }
          items.push({
            catalogId: null,
            kind: "unknown",
            className: li.description || "Unknown item",
            date: null,
            dateLabel: "Unknown",
            time: null,
            location: null,
            spots: qty,
            attendees: [],
            unitAmount: li.price && li.price.unit_amount
          });
          flags.push(`Couldn't match "${li.description}" to a class.`);
        }
      }
      if (!items.length) flags.push("No line items found for this payment.");
      const cd = session.customer_details || {};
      const email = (md.purchaser_email || cd.email || "").toLowerCase();
      if (email === "seasculptclub@gmail.com") flags.push("Paid with your own email, so this is probably a test purchase. Consider refunding it in Stripe.");
      const phone = md.purchaser_phone || phoneOf(session);
      const notes = phone ? [] : ["No phone number on this payment (older checkout didn't ask for one)."];
      return {
        id: session.id,
        ref: md.booking_ref || session.client_reference_id || null,
        status: session.payment_status === "paid" ? "paid" : session.payment_status,
        livemode: !!session.livemode,
        purchaser: { name: md.purchaser_name || cd.name || "", email, phone },
        items,
        amountTotal: session.amount_total,
        currency: session.currency,
        paymentIntent: typeof session.payment_intent === "string" ? session.payment_intent : null,
        sessionId: session.id,
        paymentLink: session.payment_link || null,
        createdAt: new Date(created).toISOString(),
        source: "recovered",
        confidence: flags.length ? "check" : "confident",
        flags,
        notes
      };
    }
    function flagDuplicates(records) {
      const sorted = [...records].sort((a, b) => a.createdAt.localeCompare(b.createdAt));
      for (let i = 0; i < sorted.length; i++) {
        for (let j = i + 1; j < sorted.length; j++) {
          const a = sorted[i], b = sorted[j];
          if (Date.parse(b.createdAt) - Date.parse(a.createdAt) > 15 * 60 * 1e3) break;
          const sameClass = a.items.map((x) => x.className).join() === b.items.map((x) => x.className).join();
          if (a.purchaser.email && a.purchaser.email === b.purchaser.email && sameClass) {
            const note = `Possible double payment: same email and class paid twice within minutes (${a.sessionId.slice(0, 18)}\u2026 and ${b.sessionId.slice(0, 18)}\u2026).`;
            for (const r of [a, b]) {
              if (!r.flags.includes(note)) {
                r.flags.push(note);
                r.confidence = "check";
              }
            }
          }
        }
      }
      return records;
    }
    module.exports = { classifySession, flagDuplicates, PRICE_RULES };
  }
});

// cf/src/lib/gifts.js
var require_gifts = __commonJS({
  "cf/src/lib/gifts.js"(exports, module) {
    var { randomBytes } = require_webcrypto();
    var { sendGiftEmail } = require_email();
    var SEND_HOUR_NJ = 9;
    var MAX_TRIES = 5;
    function njNow(now) {
      const d = now || /* @__PURE__ */ new Date();
      const parts = new Intl.DateTimeFormat("en-CA", { timeZone: "America/New_York", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", hourCycle: "h23" }).formatToParts(d).reduce((o, p) => (o[p.type] = p.value, o), {});
      return { date: `${parts.year}-${parts.month}-${parts.day}`, hour: parseInt(parts.hour, 10) };
    }
    function newCode() {
      const A = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
      const b = randomBytes(8);
      let s = "";
      for (let i = 0; i < 8; i++) s += A[b[i] % A.length];
      return `SSC-${s.slice(0, 4)}-${s.slice(4)}`;
    }
    function prepareGifts(booking) {
      for (const it of booking.items || []) {
        const cat = require_catalog().CATALOG[it.catalogId];
        if (it.kind === "pack" && cat && cat.credits && !it.packCode) it.packCode = newCode();
        if (it.kind === "gift" && cat && cat.bonus && !it.bonusCode) it.bonusCode = newCode();
        if (it.kind !== "gift" || !Array.isArray(it.gifts)) continue;
        it.gifts = it.gifts.map((g) => ({ ...g, code: g.code || newCode(), status: g.status || "scheduled", tries: g.tries || 0 }));
      }
    }
    function isDue(g, now) {
      if (!["scheduled", "failed"].includes(g.status)) return false;
      if (g.status === "failed" && (g.tries || 0) >= MAX_TRIES) return false;
      if (g.sendOn === "now") return true;
      const t = njNow(now);
      return g.sendOn < t.date || g.sendOn === t.date && t.hour >= SEND_HOUR_NJ;
    }
    async function sendDueGifts(booking, env, now) {
      let changed = false;
      const items = booking.items || [];
      for (let i = 0; i < items.length; i++) {
        const it = items[i];
        if (it.kind !== "gift" || !Array.isArray(it.gifts)) continue;
        for (let n = 0; n < it.gifts.length; n++) {
          const g = it.gifts[n];
          if (!isDue(g, now)) continue;
          const r = await sendGiftEmail(booking, it, g, `${booking.sessionId || booking.id}-${i}-${n}`, env);
          g.tries = (g.tries || 0) + (r.status === "failed" ? 1 : 0);
          g.status = r.status;
          if (r.status === "sent") {
            g.sentAt = r.at;
            g.emailId = r.id || null;
          } else {
            g.reason = r.reason || null;
          }
          changed = true;
        }
      }
      return changed;
    }
    module.exports = { prepareGifts, sendDueGifts, isDue, njNow, newCode, SEND_HOUR_NJ };
  }
});

// cf/src/functions/stripe-webhook.js
var require_stripe_webhook = __commonJS({
  "cf/src/functions/stripe-webhook.js"(exports) {
    var { verifyStripeSignature } = require_stripe_signature();
    var { CATALOG } = require_catalog();
    var { store } = require_store();
    var { sendConfirmation } = require_email();
    var { classifySession } = require_recovery();
    var { prepareGifts, sendDueGifts } = require_gifts();
    var { createCodesForBooking, confirmHold, releaseHold, normalizeCode } = require_giftcodes();
    var ok = (body) => ({ statusCode: 200, headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
    var fail = (statusCode, error) => ({ statusCode, headers: { "Content-Type": "application/json" }, body: JSON.stringify({ error }) });
    function rawBodyOf(event) {
      if (!event.body) return "";
      if (!event.isBase64Encoded) return event.body;
      const bin = atob(event.body);
      return new TextDecoder().decode(Uint8Array.from(bin, (c) => c.charCodeAt(0)));
    }
    function fromMetadata(session) {
      const md = session.metadata || {};
      if (!md.items) return null;
      const attendees = {};
      for (const [k, v] of Object.entries(md)) {
        if (!k.startsWith("attendees_")) continue;
        const eq = v.indexOf("=");
        if (eq > 0) attendees[v.slice(0, eq)] = v.slice(eq + 1).split(" | ").filter(Boolean);
      }
      const gifts = {};
      for (const [k, v] of Object.entries(md)) {
        if (!k.startsWith("gifts_")) continue;
        const eq = v.indexOf("=");
        if (eq > 0) gifts[v.slice(0, eq)] = v.slice(eq + 1).split(" | ").filter(Boolean).map((g) => {
          const [toName, toEmail, sendOn] = g.split("~");
          return { toName: toName || "", toEmail: toEmail || "", message: "", sendOn: sendOn || "now" };
        });
      }
      const cover = {};
      for (const pair of String(md.gift_cover || "").split(",")) {
        const [id, q] = pair.split(":");
        if (id && CATALOG[id]) cover[id] = parseInt(q, 10) || 0;
      }
      const lines = md.items.split(",").map((pair) => {
        const [id, q] = pair.split(":");
        const item = CATALOG[id];
        if (!item) return null;
        return {
          id,
          qty: parseInt(q, 10) || 1,
          attendees: attendees[id] || [],
          gifts: gifts[id] || [],
          kind: item.kind,
          className: item.className,
          date: item.date || null,
          dateLabel: item.dateLabel || null,
          time: item.time || null,
          location: item.location || null,
          unitAmount: item.amount,
          giftCovered: cover[id] || 0
        };
      }).filter(Boolean);
      const giftRedemption = md.gift_code ? {
        code: md.gift_code,
        kind: md.gift_kind || "gift",
        credits: parseInt(md.gift_credits, 10) || 0,
        value: lines.reduce((n, l) => n + Math.min(l.unitAmount, CREDIT_VALUE) * (l.giftCovered || 0), 0)
      } : null;
      const wv = /^accepted v(\S+) at (\S+)$/.exec(md.intake_waiver || "");
      const cp = /^accepted v(\S+) at (\S+)$/.exec(md.intake_cancel || "");
      const heard = String(md.intake_heard || "");
      const intake = md.intake_heard || md.intake_photo || md.intake_waiver || md.intake_cancel ? {
        heard: heard.split(": ")[0],
        heardOther: heard.includes(": ") ? heard.slice(heard.indexOf(": ") + 2) : "",
        injuries: md.intake_injuries || "",
        photoConsent: md.intake_photo || "",
        waiver: wv ? { accepted: true, version: wv[1], at: wv[2] } : null,
        cancelPolicy: cp ? { accepted: true, version: cp[1], at: cp[2] } : null
      } : null;
      return {
        ref: md.booking_ref || session.client_reference_id || null,
        intake,
        purchaser: { name: md.purchaser_name || "", email: md.purchaser_email || "", phone: md.purchaser_phone || "" },
        lines,
        giftRedemption,
        expectedAmount: lines.reduce((n, l) => n + l.unitAmount * (l.qty - (l.giftCovered || 0)) + Math.max(0, l.unitAmount - CREDIT_VALUE) * (l.giftCovered || 0), 0)
      };
    }
    async function finalize(db, session, evt) {
      const key = `bookings/${session.id}`;
      const existing = await db.get(key, { type: "json" });
      if (existing) return { duplicate: true, bookingId: session.id };
      let order = await db.get(`pending/${session.id}`, { type: "json" });
      let source = "pending";
      if (!order) {
        order = fromMetadata(session);
        source = "metadata";
      }
      let extraFlags = [];
      if (!order || !order.lines || !order.lines.length) {
        const matched = await matchByLineItems(session);
        if (matched) {
          order = matched.order;
          extraFlags = matched.flags;
          source = "payment_link";
        } else {
          order = { ref: session.client_reference_id || null, purchaser: {}, lines: [], expectedAmount: null };
          source = "unmatched";
        }
      }
      const cd = session.customer_details || {};
      const flags = [...extraFlags];
      if (source === "unmatched") flags.push("Not created by the website cart: check this payment in Stripe.");
      const promoOff = session.total_details && session.total_details.amount_discount || 0;
      if (source !== "payment_link" && order.expectedAmount != null && session.amount_total + promoOff !== order.expectedAmount) {
        flags.push(`Amount paid (${session.amount_total}) differs from the website price (${order.expectedAmount}).`);
      }
      const booking = {
        id: session.id,
        ref: order.ref,
        status: "paid",
        livemode: !!session.livemode,
        purchaser: {
          name: order.purchaser.name || cd.name || "",
          email: order.purchaser.email || cd.email || "",
          phone: order.purchaser.phone || cd.phone || ""
        },
        items: order.lines.map((l) => ({
          catalogId: l.id,
          kind: l.kind,
          className: l.className,
          date: l.date,
          dateLabel: l.dateLabel,
          time: l.time,
          location: l.location,
          spots: l.qty,
          attendees: l.attendees || [],
          unitAmount: l.unitAmount,
          ...l.giftCovered ? { giftCovered: l.giftCovered } : {},
          ...l.kind === "gift" ? { gifts: l.gifts || [] } : {}
        })),
        amountTotal: session.amount_total,
        currency: session.currency,
        paymentIntent: typeof session.payment_intent === "string" ? session.payment_intent : session.payment_intent && session.payment_intent.id || null,
        sessionId: session.id,
        stripeEventId: evt.id,
        source,
        flags,
        ...order.intake ? { intake: order.intake } : {},
        ...order.giftRedemption ? { giftRedemption: order.giftRedemption } : {},
        ...order.memberMerch ? { memberMerch: order.memberMerch } : {},
        ...order.inPerson ? { channel: "in-person" } : {},
        createdAt: new Date((session.created || Date.now() / 1e3) * 1e3).toISOString(),
        paidAt: (/* @__PURE__ */ new Date()).toISOString(),
        confirmation: source === "pending" || source === "metadata" ? { status: "pending" } : { status: "not_sent", reason: "Not a website-cart booking (e.g. old Payment Link); Stripe's receipt was the only email." }
      };
      prepareGifts(booking);
      const written = await db.setJSON(key, booking, { onlyIfNew: true });
      if (written && written.modified === false) return { duplicate: true, bookingId: session.id };
      try {
        await createCodesForBooking(db, booking);
      } catch (err) {
        console.error("Could not save eGift codes:", err && err.message);
      }
      await require_loyalty().afterBooking(db, booking);
      if (booking.giftRedemption) {
        try {
          await confirmHold(db, booking.giftRedemption.code, session.id, booking.giftRedemption.credits, booking.ref);
        } catch (err) {
          console.error("Could not record eGift use:", err && err.message);
          booking.flags.push(`eGift ${booking.giftRedemption.code} use could not be recorded: check its balance.`);
          await db.setJSON(key, booking);
        }
      }
      await ensureAccountForBooking(db, booking, process.env);
      if (source === "pending" || source === "metadata") {
        booking.confirmation = await sendConfirmation(booking, process.env);
        await sendDueGifts(booking, process.env);
        await db.setJSON(key, booking);
      }
      try {
        await db.delete(`pending/${session.id}`);
      } catch (e) {
      }
      return { created: true, bookingId: session.id, confirmation: booking.confirmation.status };
    }
    exports.handler = async (event) => {
      if (event.httpMethod !== "POST") return fail(405, "Method not allowed");
      const raw = rawBodyOf(event);
      const header = event.headers && (event.headers["stripe-signature"] || event.headers["Stripe-Signature"]) || "";
      const check = await verifyStripeSignature(raw, header, (process.env.STRIPE_WEBHOOK_SECRET || "").trim());
      if (!check.ok) {
        console.warn("Rejected webhook:", check.reason);
        return fail(400, "Invalid signature");
      }
      let evt;
      try {
        evt = JSON.parse(raw);
      } catch (e) {
        return fail(400, "Invalid JSON");
      }
      const session = evt.data && evt.data.object;
      if (!session || session.object !== "checkout.session") return ok({ ignored: evt.type });
      const db = store(event);
      try {
        switch (evt.type) {
          case "checkout.session.completed":
            if (session.payment_status === "paid" || session.payment_status === "no_payment_required") {
              return ok(await finalize(db, session, evt));
            }
            await markPending(db, session.id, "awaiting_payment");
            return ok({ awaitingPayment: true });
          case "checkout.session.async_payment_succeeded":
            return ok(await finalize(db, session, evt));
          case "checkout.session.async_payment_failed":
            await markPending(db, session.id, "payment_failed");
            await releaseGiftHold(db, session);
            return ok({ paymentFailed: true });
          case "checkout.session.expired":
            await markPending(db, session.id, "expired");
            await releaseGiftHold(db, session);
            return ok({ expired: true });
          default:
            return ok({ ignored: evt.type });
        }
      } catch (err) {
        console.error("Webhook processing error:", err);
        return fail(500, "Processing error");
      }
    };
    async function matchByLineItems(session) {
      const secret = (process.env.STRIPE_SECRET_KEY || "").trim();
      if (!secret) return null;
      try {
        const res = await fetch(`https://api.stripe.com/v1/checkout/sessions/${encodeURIComponent(session.id)}/line_items?limit=100`, {
          headers: { Authorization: `Bearer ${secret}`, "Stripe-Version": "2026-03-25.dahlia" }
        });
        if (!res.ok) {
          console.warn("Line item lookup failed:", res.status);
          return null;
        }
        const data = await res.json();
        const r = classifySession(session, data.data || []);
        if (!r.items.length) return null;
        return {
          order: {
            ref: r.ref,
            purchaser: r.purchaser,
            expectedAmount: null,
            lines: r.items.map((it) => ({
              id: it.catalogId,
              qty: it.spots,
              attendees: [],
              kind: it.kind,
              className: it.className,
              date: it.date,
              dateLabel: it.dateLabel,
              time: it.time,
              location: it.location,
              unitAmount: it.unitAmount
            }))
          },
          flags: ["Paid through a Stripe Payment Link (not the website cart): no attendee names.", ...r.flags]
        };
      } catch (err) {
        console.warn("Line item lookup error:", err && err.message);
        return null;
      }
    }
    async function releaseGiftHold(db, session) {
      const code = normalizeCode(session.metadata && session.metadata.gift_code);
      if (!code) return;
      try {
        await releaseHold(db, code, session.id);
      } catch (err) {
        if (err.code !== "not_found") console.error("Could not release eGift hold:", err && err.message);
      }
    }
    async function markPending(db, sessionId, status) {
      const key = `pending/${sessionId}`;
      const p = await db.get(key, { type: "json" });
      if (p) {
        p.status = status;
        p.updatedAt = (/* @__PURE__ */ new Date()).toISOString();
        await db.setJSON(key, p);
      }
    }
  }
});

// cf/src/functions/paypal.js : PayPal capture, webhook, cancel and public config
var require_paypal = __commonJS({
  "cf/src/functions/paypal.js"(exports) {
    var { CATALOG } = require_catalog();
    var { store } = require_store();
    var { sendConfirmation } = require_email();
    var { prepareGifts, sendDueGifts } = require_gifts();
    var { createCodesForBooking, confirmHold, releaseHold } = require_giftcodes();
    var json = (statusCode, body) => ({ statusCode, headers: { "Content-Type": "application/json", "Cache-Control": "no-store" }, body: JSON.stringify(body) });
    var ORDER_RE = /^[A-Z0-9]{10,40}$/;
    function parse(event) { try { return JSON.parse(event.body || "{}"); } catch (e) { return null; } }

    // Turns a paid PayPal order into a booking, exactly like a paid Stripe session. Safe to call more than once.
    async function finalizePaypal(db, orderId, order, capture, via) {
      const id = "pp_" + orderId, key = `bookings/${id}`;
      const existing = await db.get(key, { type: "json" });
      if (existing) return { duplicate: true, bookingId: id, ref: existing.ref };
      const pending = await db.get(`pending/${id}`, { type: "json" });
      if (!pending) return { error: "no_pending" };
      const unit = (order.purchase_units || [])[0] || {};
      const paid = ppCents(capture.amount && capture.amount.value);
      const flags = [];
      if (capture.amount && capture.amount.currency_code !== "USD") flags.push(`Paid in ${capture.amount.currency_code}, not USD.`);
      if (paid !== pending.expectedAmount) flags.push(`Amount paid (${paid}) differs from the website price (${pending.expectedAmount}).`);
      if ((unit.custom_id || unit.reference_id) !== pending.ref) flags.push("PayPal order reference doesn't match the booking reference.");
      const payer = order.payer || {};
      const booking = {
        id, ref: pending.ref, status: "paid", livemode: !!pending.livemode,
        provider: "paypal", paymentMethod: order.payment_source && order.payment_source.venmo ? "venmo" : "paypal",
        paypalOrderId: orderId, paypalCaptureId: capture.id, transactionId: capture.id,
        payerEmail: payer.email_address || null,
        purchaser: pending.purchaser,
        items: pending.lines.map((l) => ({
          catalogId: l.id, kind: l.kind, className: l.className, date: l.date, dateLabel: l.dateLabel, time: l.time, location: l.location,
          spots: l.qty, attendees: l.attendees || [], unitAmount: l.unitAmount,
          ...l.giftCovered ? { giftCovered: l.giftCovered } : {},
          ...l.kind === "gift" ? { gifts: l.gifts || [] } : {}
        })),
        amountTotal: paid, currency: "usd", paymentIntent: null, sessionId: null, stripeEventId: null,
        source: "pending", confirmedVia: via, flags,
        ...pending.intake ? { intake: pending.intake } : {},
        ...pending.giftRedemption ? { giftRedemption: pending.giftRedemption } : {},
        ...pending.memberMerch ? { memberMerch: pending.memberMerch } : {},
        createdAt: pending.createdAt, paidAt: new Date().toISOString(), confirmation: { status: "pending" }
      };
      prepareGifts(booking);
      const written = await db.setJSON(key, booking, { onlyIfNew: true });
      if (written && written.modified === false) return { duplicate: true, bookingId: id, ref: booking.ref };
      try { await createCodesForBooking(db, booking); } catch (err) { console.error("Could not save codes:", err && err.message); }
      await require_loyalty().afterBooking(db, booking);
      if (booking.giftRedemption) {
        try { await confirmHold(db, booking.giftRedemption.code, id, booking.giftRedemption.credits, booking.ref); }
        catch (err) { booking.flags.push(`Code ${booking.giftRedemption.code} use could not be recorded: check its balance.`); await db.setJSON(key, booking); }
      }
      await ensureAccountForBooking(db, booking, process.env);
      booking.confirmation = await sendConfirmation(booking, process.env);
      await sendDueGifts(booking, process.env);
      await db.setJSON(key, booking);
      try { await db.delete(`pending/${id}`); } catch (e) {}
      return { created: true, bookingId: id, ref: booking.ref };
    }
    async function markPending(db, orderId, status) {
      const key = `pending/pp_${orderId}`, p = await db.get(key, { type: "json" });
      if (p) { p.status = status; p.updatedAt = new Date().toISOString(); await db.setJSON(key, p); }
      return p;
    }
    async function releasePending(db, orderId, status) {
      const p = await markPending(db, orderId, status);
      if (p && p.giftRedemption) { try { await releaseHold(db, p.giftRedemption.code, "pp_" + orderId); } catch (e) {} }
    }
    function captureOf(order) { const u = (order.purchase_units || [])[0] || {}; return ((u.payments || {}).captures || [])[0] || null; }

    // Capture an approved order (from the browser, or from the webhook if the browser never came back).
    async function captureAndBook(db, orderId, via) {
      const env = process.env;
      const done = await db.get(`bookings/pp_${orderId}`, { type: "json" });
      if (done) return { ok: true, duplicate: true, ref: done.ref, bookingId: done.id };
      const pending = await db.get(`pending/pp_${orderId}`, { type: "json" });
      if (!pending) return { ok: false, status: 404, error: "We couldn't find this order. Please try again.", code: "unknown_order" };
      let res = await paypalFetch(env, `/v2/checkout/orders/${orderId}/capture`, { method: "POST", requestId: "ssc-capture-" + orderId, body: {} });
      const issue = res.data && res.data.details && res.data.details[0] && res.data.details[0].issue;
      if (!res.ok && issue === "ORDER_ALREADY_CAPTURED") res = await paypalFetch(env, `/v2/checkout/orders/${orderId}`);
      if (!res.ok) {
        if (issue === "INSTRUMENT_DECLINED" || issue === "PAYER_ACTION_REQUIRED") return { ok: false, status: 402, restart: true, error: "That payment method was declined. Please choose another in PayPal.", code: "declined" };
        console.error("PayPal capture failed:", JSON.stringify(res.data).slice(0, 500));
        return { ok: false, status: 424, error: "PayPal couldn't complete the payment. You haven't been charged. Please try again or pay by card.", code: "capture_failed" };
      }
      const order = res.data, cap = captureOf(order);
      if (!cap) return { ok: false, status: 424, error: "PayPal couldn't complete the payment. Please try again.", code: "no_capture" };
      if (cap.status === "COMPLETED") {
        const f = await finalizePaypal(db, orderId, order, cap, via);
        if (f.error) return { ok: false, status: 404, error: "We couldn't find this order.", code: f.error };
        return { ok: true, ref: f.ref, bookingId: f.bookingId, duplicate: !!f.duplicate };
      }
      if (cap.status === "PENDING") { await markPending(db, orderId, "payment_pending"); return { ok: true, pendingReview: true, ref: pending.ref }; }
      await releasePending(db, orderId, "payment_failed");
      return { ok: false, status: 402, error: "The payment didn't go through, so you haven't been charged.", code: "capture_" + String(cap.status).toLowerCase() };
    }

    async function verifyWebhook(event, body) {
      const env = process.env, h = event.headers || {};
      if (!String(env.PAYPAL_WEBHOOK_ID || "").trim()) return false;
      const res = await paypalFetch(env, "/v1/notifications/verify-webhook-signature", {
        method: "POST",
        body: {
          auth_algo: h["paypal-auth-algo"], cert_url: h["paypal-cert-url"], transmission_id: h["paypal-transmission-id"],
          transmission_sig: h["paypal-transmission-sig"], transmission_time: h["paypal-transmission-time"],
          webhook_id: String(env.PAYPAL_WEBHOOK_ID).trim(), webhook_event: body
        }
      });
      return res.ok && res.data.verification_status === "SUCCESS";
    }

    exports.config = async (event) => {
      const env = process.env, vis = paypalVisibility(env);
      const preview = event.queryStringParameters && event.queryStringParameters.preview === "1";
      const enabled = paypalConfigured(env) && (vis === "on" || (vis === "preview" && preview));
      return json(200, enabled ? { enabled: true, clientId: String(env.PAYPAL_CLIENT_ID).trim(), mode: paypalEnv(env) } : { enabled: false });
    };
    exports.capture = async (event) => {
      if (event.httpMethod !== "POST") return json(405, { error: "Method not allowed" });
      if (!paypalConfigured(process.env)) return json(400, { error: "PayPal isn't available right now.", code: "paypal_off" });
      const b = parse(event); const orderId = b && String(b.orderID || "");
      if (!ORDER_RE.test(orderId || "")) return json(400, { error: "Unknown order" });
      try {
        const r = await captureAndBook(store(event), orderId, "browser");
        if (!r.ok) return json(r.status || 424, { error: r.error, code: r.code, restart: !!r.restart });
        return json(200, { ok: true, ref: r.ref, bookingId: r.bookingId, pendingReview: !!r.pendingReview });
      } catch (err) {
        console.error("PayPal capture error:", err && err.message);
        return json(424, { error: "PayPal couldn't complete the payment. Please try again.", code: "capture_error" });
      }
    };
    exports.cancel = async (event) => {
      if (event.httpMethod !== "POST") return json(405, { error: "Method not allowed" });
      const b = parse(event); const orderId = b && String(b.orderID || "");
      if (!ORDER_RE.test(orderId || "")) return json(400, { error: "Unknown order" });
      const db = store(event);
      if (await db.get(`bookings/pp_${orderId}`, { type: "json" })) return json(200, { ok: true, alreadyPaid: true });
      await releasePending(db, orderId, "cancelled");
      return json(200, { ok: true });
    };
    exports.webhook = async (event) => {
      if (event.httpMethod !== "POST") return json(405, { error: "Method not allowed" });
      const body = parse(event);
      if (!body || !body.id || !body.event_type) return json(400, { error: "Bad request" });
      let valid = false;
      try { valid = await verifyWebhook(event, body); } catch (err) { console.error("PayPal webhook verify error:", err && err.message); }
      if (!valid) { console.warn("Rejected PayPal webhook", body.event_type); return json(400, { error: "Invalid signature" }); }
      const db = store(event);
      const first = await db.setJSON(`ppevents/${body.id}`, { type: body.event_type, at: new Date().toISOString() }, { onlyIfNew: true });
      if (first && first.modified === false) return json(200, { duplicate: true });
      const res = body.resource || {};
      try {
        switch (body.event_type) {
          case "CHECKOUT.ORDER.APPROVED": {
            if (res.id && ORDER_RE.test(res.id)) return json(200, await captureAndBook(db, res.id, "webhook"));
            break;
          }
          case "PAYMENT.CAPTURE.COMPLETED": {
            const orderId = res.supplementary_data && res.supplementary_data.related_ids && res.supplementary_data.related_ids.order_id;
            if (orderId && ORDER_RE.test(orderId)) {
              const o = await paypalFetch(process.env, `/v2/checkout/orders/${orderId}`);
              const cap = o.ok && captureOf(o.data);
              if (cap && cap.status === "COMPLETED") return json(200, await finalizePaypal(db, orderId, o.data, cap, "webhook"));
            }
            break;
          }
          case "PAYMENT.CAPTURE.DENIED":
          case "PAYMENT.CAPTURE.DECLINED": {
            const orderId = res.supplementary_data && res.supplementary_data.related_ids && res.supplementary_data.related_ids.order_id;
            if (orderId) await releasePending(db, orderId, "payment_failed");
            break;
          }
          case "PAYMENT.CAPTURE.REFUNDED":
          case "PAYMENT.CAPTURE.REVERSED": {
            const capId = (res.links || []).map((l) => (l.href.match(/captures\/([A-Z0-9]+)/) || [])[1]).find(Boolean) || res.id;
            const { blobs } = await db.list({ prefix: "bookings/pp_" });
            for (const bl of blobs) {
              const bk = await db.get(bl.key, { type: "json" });
              if (bk && (bk.paypalCaptureId === capId || bk.paypalCaptureId === res.id)) {
                const amt = ppCents(res.amount && res.amount.value);
                bk.flags = [...(bk.flags || []), `PayPal ${body.event_type === "PAYMENT.CAPTURE.REVERSED" ? "reversal (chargeback)" : "refund"} of $${ppMoney(amt)} on ${new Date().toISOString().slice(0, 10)}.`];
                if (body.event_type === "PAYMENT.CAPTURE.REFUNDED" && !bk.refundIds?.includes(res.id)) { bk.refundIds = [...(bk.refundIds || []), res.id]; }
                await db.setJSON(bl.key, bk);
                break;
              }
            }
            break;
          }
        }
        return json(200, { received: body.event_type });
      } catch (err) {
        console.error("PayPal webhook error:", err && err.message);
        return json(500, { error: "Webhook handling failed" });
      }
    };
    exports.finalizePaypal = finalizePaypal;
  }
});

// cf/src/functions/admin-bookings.js
var require_admin_bookings = __commonJS({
  "cf/src/functions/admin-bookings.js"(exports) {
    var { sha256, toHex, timingSafeEqual } = require_webcrypto();
    var { store } = require_store();
    var { classifySession, flagDuplicates } = require_recovery();
    var STRIPE_VERSION = "2026-03-25.dahlia";
    var MAX_FAILS = 10;
    var WINDOW_MS = 15 * 60 * 1e3;
    var json = (statusCode, body) => ({ statusCode, headers: { "Content-Type": "application/json", "Cache-Control": "no-store", "X-Robots-Tag": "noindex" }, body: JSON.stringify(body) });
    async function passwordOk(given, expected) {
      return timingSafeEqual(await sha256(String(given || "")), await sha256(String(expected || "")));
    }
    async function clientKey(event) {
      const h = event.headers || {};
      const ip = h["cf-connecting-ip"] || h["x-nf-client-connection-ip"] || h["x-forwarded-for"] || "unknown";
      return "auth/" + toHex(await sha256(String(ip).split(",")[0].trim())).slice(0, 24);
    }
    // Optional 4-digit PIN (ADMIN_PIN). Because a PIN is short, wrong PINs are also counted across everyone:
    // after PIN_MAX_FAILS wrong PINs in a day the PIN stops working for a day (the password still works).
    var PIN_MAX_FAILS = 20;
    var PIN_WINDOW_MS = 24 * 60 * 60 * 1e3;
    async function sha256Hex(t) {
      const d = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(String(t)));
      return [...new Uint8Array(d)].map((x) => x.toString(16).padStart(2, "0")).join("");
    }
    // Signed-in devices stay signed in for a year, renewed each time the page is opened.
    var SESS_DAYS = 365;
    var SESS_COOKIE = "ssc_admin";
    function sessionCookie(token, maxAge) {
      return `${SESS_COOKIE}=${token}; Path=/api/admin-bookings; Max-Age=${maxAge}; HttpOnly; Secure; SameSite=Strict`;
    }
    function sessionToken(event) {
      const h = event.headers || {};
      const fromHeader = String(h["x-admin-session"] || h["X-Admin-Session"] || "");
      if (/^[A-Za-z0-9_-]{30,100}$/.test(fromHeader)) return fromHeader;
      const m = String(h.cookie || h.Cookie || "").match(/(?:^|;\s*)ssc_admin=([A-Za-z0-9_-]{30,100})/);
      return m ? m[1] : "";
    }
    async function startSession(event, db) {
      // Already signed in on this device: keep the same session and push its expiry out another year.
      let token = event.__adminSess || "";
      if (!token) {
        const b = new Uint8Array(32);
        crypto.getRandomValues(b);
        token = btoa(String.fromCharCode(...b)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
      }
      await db.setJSON("adminsess/" + await sha256Hex(token), { createdAt: (/* @__PURE__ */ new Date()).toISOString(), exp: Date.now() + SESS_DAYS * 864e5 });
      const r = json(200, { token, days: SESS_DAYS });
      r.headers["Set-Cookie"] = sessionCookie(token, SESS_DAYS * 86400);
      return r;
    }
    async function endSession(event, db) {
      const sess = sessionToken(event);
      if (sess) await db.delete("adminsess/" + await sha256Hex(sess));
      const r = json(200, { ok: true });
      r.headers["Set-Cookie"] = sessionCookie("", 0);
      return r;
    }
    async function checkAuth(event, db) {
      const expected = process.env.ADMIN_PASSWORD || "";
      const pin = String(process.env.ADMIN_PIN || "").trim();
      const pinOn = /^\d{4}$/.test(pin);
      if (expected.length < 12 && !pinOn) return json(503, { error: "The bookings page isn't set up yet: add ADMIN_PASSWORD (12+ characters) in your hosting settings." });
      // A device that signed in before carries a session (cookie or saved token) instead of the PIN/password.
      const sess = sessionToken(event);
      if (sess) {
        const sRec = await db.get("adminsess/" + await sha256Hex(sess), { type: "json" });
        if (sRec && sRec.exp > Date.now()) { event.__adminSess = sess; return null; }
      }
      const key = await clientKey(event);
      const now = Date.now();
      let rec = await db.get(key, { type: "json" }) || { count: 0, first: now };
      if (now - rec.first > WINDOW_MS) rec = { count: 0, first: now };
      if (rec.count >= MAX_FAILS) return json(429, { error: "Too many wrong tries. Try again in 15 minutes." });
      const given = event.headers && (event.headers["x-admin-password"] || event.headers["X-Admin-Password"]) || "";
      if (!given) return json(401, { error: "Please sign in." });
      // The page sends several requests at once, so the same wrong try only counts once (within 2 minutes).
      const fp = (await sha256Hex("try:" + given)).slice(0, 16);
      const sameTry = (r) => r.lastBad === fp && now - (r.lastBadAt || 0) < 12e4;
      if (/^\d{4}$/.test(given)) {
        if (!pinOn) {
          rec.count += 1;
          await db.setJSON(key, rec);
          return json(401, { error: "Wrong PIN." });
        }
        const gkey = "auth/pin-global";
        let g = await db.get(gkey, { type: "json" }) || { count: 0, first: now };
        if (now - g.first > PIN_WINDOW_MS) g = { count: 0, first: now };
        if (g.count >= PIN_MAX_FAILS) return json(429, { error: "PIN sign-in is paused for 24 hours after too many wrong PINs. Use your full password instead." });
        if (!await passwordOk(given, pin)) {
          if (!sameTry(rec)) { rec.count += 1; rec.lastBad = fp; rec.lastBadAt = now; await db.setJSON(key, rec); }
          if (!sameTry(g)) { g.count += 1; g.lastBad = fp; g.lastBadAt = now; await db.setJSON(gkey, g); }
          return json(401, { error: "Wrong PIN." });
        }
        if (rec.count) await db.delete(key);
        return null;
      }
      if (expected.length < 12 || !await passwordOk(given, expected)) {
        if (!sameTry(rec)) { rec.count += 1; rec.lastBad = fp; rec.lastBadAt = now; await db.setJSON(key, rec); }
        return json(401, { error: "Wrong password." });
      }
      if (rec.count) await db.delete(key);
      return null;
    }
    async function listBookings(db) {
      const [rows, users] = await Promise.all([db.getAll("bookings/"), db.getAll("users/")]);
      const out = rows.map((x) => x.value).filter(Boolean);
      // Attach each customer's emergency contact from their account (if they added one).
      const cache = {};
      for (const u of users) if (u.value && u.value.emergency) cache[u.key.slice(6)] = u.value.emergency;
      for (const rec of out) {
        const em = String(rec.purchaser && rec.purchaser.email || "").trim().toLowerCase();
        if (em && cache[em]) rec.emergency = cache[em];
      }
      return out.sort((a, b) => (b.paidAt || b.createdAt || "").localeCompare(a.paidAt || a.createdAt || ""));
    }
    // Refunds and chargebacks made in the Stripe dashboard, plus the owner's own test purchases, so sales totals match Stripe.
    var OWN_TEST_PIS = ["pi_3U88kn1UP4OSvubV1riilzkL", "pi_3U898J1UP4OSvubV0XhXpHRt", "pi_3U9nEA1UP4OSvubV1Ul974Iw", "pi_3UEFhZ1UP4OSvubV0CNT2a3h", "pi_3UOGke1UP4OSvubV1Y7zMwZN", "pi_3UVWBN1UP4OSvubV1Gc3gzS5"];
    var adjustCache = null;
    async function stripeAdjustments() {
      if (adjustCache && Date.now() - adjustCache.at < 10 * 60e3) return adjustCache.data;
      const secret = (process.env.STRIPE_SECRET_KEY || "").trim();
      const out = { refunds: {}, disputes: {}, own: OWN_TEST_PIS, note: null };
      if (!secret) { out.note = "STRIPE_SECRET_KEY is not set."; return out; }
      const pull = async (path, fn) => {
        let after = null;
        for (let page = 0; page < 10; page++) {
          const qs = new URLSearchParams({ limit: "100" }); if (after) qs.append("starting_after", after);
          const res = await fetch("https://api.stripe.com/v1/" + path + "?" + qs.toString(), { headers: { Authorization: `Bearer ${secret}`, "Stripe-Version": STRIPE_VERSION } });
          const d = await res.json().catch(() => ({}));
          if (!res.ok) { out.note = (out.note ? out.note + " " : "") + "Couldn't read Stripe " + path + ": " + (d.error && d.error.message || res.status); return; }
          (d.data || []).forEach(fn);
          if (!d.has_more || !(d.data || []).length) return;
          after = d.data[d.data.length - 1].id;
        }
      };
      await pull("refunds", (r) => { const pi = typeof r.payment_intent === "string" ? r.payment_intent : r.payment_intent && r.payment_intent.id; if (pi && r.status !== "failed" && r.status !== "canceled") out.refunds[pi] = (out.refunds[pi] || 0) + (r.amount || 0); });
      await pull("disputes", (x) => { const pi = typeof x.payment_intent === "string" ? x.payment_intent : x.payment_intent && x.payment_intent.id; if (pi && x.status !== "won" && x.status !== "warning_closed") out.disputes[pi] = (out.disputes[pi] || 0) + (x.amount || 0); });
      adjustCache = { at: Date.now(), data: out };
      return out;
    }
    async function recoverFromStripe(db) {
      const secret = (process.env.STRIPE_SECRET_KEY || "").trim();
      if (!secret) return { error: "STRIPE_SECRET_KEY is not set." };
      const sessions = [];
      let after = null;
      for (let page = 0; page < 20; page++) {
        const qs = new URLSearchParams({ limit: "100", status: "complete" });
        qs.append("expand[]", "data.line_items");
        if (after) qs.append("starting_after", after);
        const res = await fetch("https://api.stripe.com/v1/checkout/sessions?" + qs.toString(), {
          headers: { Authorization: `Bearer ${secret}`, "Stripe-Version": STRIPE_VERSION }
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok) {
          const msg = data.error && data.error.message || `HTTP ${res.status}`;
          if (res.status === 403 || /permission/i.test(msg)) {
            return { error: 'Your Stripe restricted key needs "Checkout Sessions: Read" to look up past payments. Edit the key in Stripe \u2192 Developers \u2192 API keys.' };
          }
          return { error: "Stripe error: " + msg };
        }
        sessions.push(...data.data || []);
        if (!data.has_more || !data.data.length) break;
        after = data.data[data.data.length - 1].id;
      }
      const saved = new Set((await db.list({ prefix: "bookings/" })).blobs.map((b) => b.key.slice("bookings/".length)));
      const records = sessions.filter((s) => s.payment_status === "paid" && !saved.has(s.id)).map((s) => classifySession(s, s.line_items && s.line_items.data || []));
      return { records: flagDuplicates(records) };
    }
    function giftText(gifts) {
      return gifts.map((g) => `Gift for ${g.toName} <${g.toEmail}> \xB7 code ${g.code || "?"} \xB7 ${g.sendOn === "now" ? "send now" : "send " + g.sendOn} \xB7 ${g.status || "?"}`).join("; ");
    }
    var CSV_HEADERS = [
      "Class",
      "Date",
      "Time",
      "Location",
      "Purchaser name",
      "Attendee names",
      "Email",
      "Phone",
      "Spots",
      "Payment status",
      "Amount paid",
      "Booking ref",
      "Stripe payment reference",
      "Stripe checkout session",
      "Booked at",
      "Confirmation email",
      "Mode",
      "Needs attention / notes",
      "Heard about us",
      "Injuries / modifications",
      "Photo consent",
      "Waiver accepted",
      "Cancellation policy accepted",
      "Emergency contact",
      "Payment provider",
      "Transaction ID"
    ];
    function toCsv(records) {
      const cell = (v) => {
        let s = String(v == null ? "" : v);
        if (/^[=+\-@\t\r]/.test(s)) s = "'" + s;
        return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
      };
      const rows = [CSV_HEADERS];
      for (const r of records) {
        const items = r.items && r.items.length ? r.items : [{ className: "(unknown)", spots: "" }];
        for (const it of items) {
          rows.push([
            it.className,
            it.date || it.dateLabel || "",
            it.time || "",
            it.location || "",
            r.purchaser.name,
            it.gifts ? giftText(it.gifts) : (it.attendees || []).join("; "),
            r.purchaser.email,
            r.purchaser.phone,
            it.spots,
            r.status,
            r.amountTotal != null ? (r.amountTotal / 100).toFixed(2) : "",
            r.ref || "",
            r.paymentIntent || "",
            r.sessionId,
            r.paidAt || r.createdAt,
            r.confirmation && r.confirmation.status || "",
            r.livemode ? "live" : "TEST",
            [...r.flags || [], ...r.notes || []].join(" | "),
            r.intake ? [r.intake.heard, r.intake.heardOther].filter(Boolean).join(": ") : "",
            r.intake ? r.intake.injuries || "" : "",
            r.intake ? r.intake.photoConsent || "" : "",
            r.intake && r.intake.waiver ? `Yes (v${r.intake.waiver.version}, ${r.intake.waiver.at})` : "",
            r.intake && r.intake.cancelPolicy ? `Yes (v${r.intake.cancelPolicy.version}, ${r.intake.cancelPolicy.at})` : "",
            r.emergency ? [r.emergency.name, r.emergency.relationship ? "(" + r.emergency.relationship + ")" : "", r.emergency.phone].filter(Boolean).join(" ") : "",
            r.provider === "paypal" ? "PayPal" : r.amountTotal ? "Stripe" : (r.giftRedemption ? "Code" : ""),
            r.provider === "paypal" ? r.transactionId || r.paypalCaptureId || "" : r.paymentIntent || ""
          ]);
        }
      }
      return "\uFEFF" + rows.map((row) => row.map(cell).join(",")).join("\r\n");
    }
    var NETLIFY_SITE = "https://sweet-kringle-6c45eb.netlify.app";
    async function importFromNetlify(event, db) {
      const base = (process.env.NETLIFY_SITE || NETLIFY_SITE).replace(/\/+$/, "");
      const pw = event.headers && event.headers["x-admin-password"] || "";
      const pull = async (view) => {
        let res;
        try {
          res = await fetch(`${base}/.netlify/functions/admin-bookings?view=${view}`, { headers: { "x-admin-password": pw } });
        } catch (e) {
          throw new Error("Couldn't reach the old Netlify site. Is it still online?");
        }
        const data = await res.json().catch(() => ({}));
        if (res.status === 401) throw new Error("The old Netlify site rejected the password. Use the same ADMIN_PASSWORD on both sites.");
        if (!res.ok) return null;
        return Array.isArray(data.records) ? data.records : null;
      };
      let bookings;
      try {
        bookings = await pull("bookings");
      } catch (err) {
        return json(424, { error: err.message });
      }
      if (!bookings) return json(424, { error: "Couldn't reach the old Netlify bookings. Is the Netlify site still online?" });
      let added = 0, already = 0, forms = 0;
      for (const b of bookings) {
        if (!b || !b.id) continue;
        const r = await db.setJSON(`bookings/${b.id}`, { ...b, importedFrom: "netlify" }, { onlyIfNew: true });
        r.modified ? added++ : already++;
      }
      let formRecs = null;
      try {
        formRecs = await pull("forms");
      } catch (e) {
        formRecs = null;
      }
      for (const f of formRecs || []) {
        if (!f || !f.id || !f.createdAt) continue;
        const r = await db.setJSON(`forms/${f.createdAt}-${f.id}`, f, { onlyIfNew: true });
        if (r.modified) forms++;
      }
      return json(200, { imported: added, alreadyHere: already, formMessages: forms, found: bookings.length });
    }
    exports.handler = async (event) => {
      const q = event.queryStringParameters || {};
      const isImport = event.httpMethod === "POST" && q.action === "import-netlify";
      const isOutside = event.httpMethod === "POST" && (q.action === "add-booking" || q.action === "remove-booking");
      const isCheckin = event.httpMethod === "POST" && q.action === "checkin";
      const isStar = event.httpMethod === "POST" && q.action === "star";
      const isPos = event.httpMethod === "POST" && q.action === "pos-checkout";
      const isSession = event.httpMethod === "POST" && (q.action === "session" || q.action === "end-session");
      const isIncome = event.httpMethod === "POST" && q.action === "income";
      if (event.httpMethod !== "GET" && !isImport && !isOutside && !isCheckin && !isStar && !isPos && !isSession && !isIncome) return json(405, { error: "Method not allowed" });
      const db = store(event);
      if (isSession && q.action === "end-session") return endSession(event, db);
      if (q.view === "summary" || q.view === "catalog") return salesSummary(event, db);
      const denied = await checkAuth(event, db);
      if (denied) return denied;
      if (isSession) return startSession(event, db);
      await ensureSeedGuests(db);
      if (isImport) return importFromNetlify(event, db);
      if (isOutside) return q.action === "add-booking" ? addOutsideBooking(event, db) : removeOutsideBooking(event, db);
      if (isCheckin) return saveCheckin(event, db);
      if (isStar) return saveStar(event, db);
      if (isPos) return posCheckout(event, db);
      if (isIncome) return saveIncome(event, db);
      if (q.view === "pos-status") return posStatus(event, db);
      const view = q.view || "bookings";
      let records;
      if (view === "checkins") {
        const out = {};
        for (const b of await db.getAll("checkins/")) { if (b.value) out[b.key.slice(9)] = b.value.people || {}; }
        return json(200, { view, records: out });
      }
      if (view === "stars") {
        const r = await db.get("admin/stars", { type: "json" });
        return json(200, { view, records: (r && r.people) || {} });
      }
      if (view === "classes") {
        const { CATALOG } = require_catalog();
        const list = Object.keys(CATALOG).filter((k) => CATALOG[k].kind === "class").map((k) => ({ id: k, className: CATALOG[k].className, date: CATALOG[k].date || null, dateLabel: CATALOG[k].dateLabel || null, location: CATALOG[k].location || null, amount: CATALOG[k].amount || 0 }));
        return json(200, { view, records: list.sort((x, y) => String(x.date || "").localeCompare(String(y.date || ""))) });
      }
      if (view === "income") {
        return json(200, { view, records: await listIncome(db) });
      }
      if (view === "merch") {
        return json(200, { view, records: await require_inventory().adminView(event) });
      }
      if (view === "waivers") {
        const rows = (await db.getAll("waivers/")).map((x) => x.value).filter(Boolean)
          .map((w) => ({ at: w.at, name: w.name || "", email: w.email || "", phone: w.phone || "", party: w.party || "", minor: w.minor || "", signature: w.signature || "", photos: w.cPhoto === "yes", version: w.version || "" }))
          .sort((a, b) => String(b.at).localeCompare(String(a.at)));
        if (q.format === "csv") {
          const cell = (v) => '"' + String(v == null ? "" : v).replace(/"/g, '""') + '"';
          const csv = ["Signed at,Name,Email,Phone,Party,Minor signed for,Signature,Photos OK,Waiver version"].concat(rows.map((r) => [r.at, r.name, r.email, r.phone, r.party, r.minor, r.signature, r.photos ? "yes" : "no", r.version].map(cell).join(","))).join("\n");
          return { statusCode: 200, headers: { "Content-Type": "text/csv; charset=utf-8", "Content-Disposition": 'attachment; filename="sea-sculpt-waivers.csv"', "Cache-Control": "no-store" }, body: csv };
        }
        return json(200, { view, count: rows.length, records: rows });
      }
      if (view === "forms") {
        const forms = await listForms(db);
        if (q.format === "csv") {
          return { statusCode: 200, headers: { "Content-Type": "text/csv; charset=utf-8", "Content-Disposition": 'attachment; filename="sea-sculpt-form-messages.csv"', "Cache-Control": "no-store" }, body: formsCsv(forms) };
        }
        return json(200, { view, count: forms.length, records: forms });
      }
      if (view === "giftcards") {
        const cards = await listGiftCards(db);
        if (q.format === "csv") {
          return { statusCode: 200, headers: { "Content-Type": "text/csv; charset=utf-8", "Content-Disposition": 'attachment; filename="sea-sculpt-egift-cards.csv"', "Cache-Control": "no-store" }, body: giftCsv(cards) };
        }
        return json(200, { view, count: cards.length, records: cards });
      }
      if (view === "members") {
        const members = await listMembers(db);
        if (q.format === "csv") {
          return { statusCode: 200, headers: { "Content-Type": "text/csv; charset=utf-8", "Content-Disposition": 'attachment; filename="sea-sculpt-members.csv"', "Cache-Control": "no-store" }, body: membersCsv(members) };
        }
        return json(200, { view, count: members.length, records: members });
      }
      if (view === "adjust") {
        return json(200, { view, records: await stripeAdjustments() });
      }
      if (view === "recovered") {
        const r = await recoverFromStripe(db);
        if (r.error) return json(424, { error: r.error });
        records = r.records;
      } else {
        records = await listBookings(db);
      }
      if (q.format === "csv") {
        const name = view === "recovered" ? "sea-sculpt-past-payments.csv" : "sea-sculpt-bookings.csv";
        return {
          statusCode: 200,
          headers: { "Content-Type": "text/csv; charset=utf-8", "Content-Disposition": `attachment; filename="${name}"`, "Cache-Control": "no-store" },
          body: toCsv(records)
        };
      }
      return json(200, { view, count: records.length, records });
    };
    // Bookings taken somewhere else (Towns Of, cash, Venmo sent directly...). The owner adds them from
    // the admin so they show on rosters and in sales. No email is sent and no account is created.
    // Door check-in: one record per class ("checkins/<class key>") listing who came and when.
    async function saveCheckin(event, db) {
      let b;
      try { b = JSON.parse(event.body || "{}"); } catch (e) { return json(400, { error: "Bad request." }); }
      const cls = String(b.classKey || "").slice(0, 160), person = String(b.personKey || "").slice(0, 160);
      if (!cls || !person || /[\/]/.test(cls)) return json(400, { error: "Missing class or person." });
      const key = "checkins/" + cls;
      await db.setJSON(key, { people: {} }, { onlyIfNew: true });
      const next = await db.update(key, (cur) => {
        cur.people = cur.people || {};
        const status = b.status === "noshow" ? "noshow" : (b.status === "here" || (b.status === undefined && b.on)) ? "here" : "";
        if (status) cur.people[person] = { at: new Date().toISOString(), name: String(b.name || "").slice(0, 120), status };
        else delete cur.people[person];
        return cur;
      });
      return json(200, { ok: true, people: next.people });
    }
    // Owner-set repeat-customer stars ("admin/stars"), keyed by "e:<email>" or "n:<normalized name>".
    async function saveStar(event, db) {
      let b;
      try { b = JSON.parse(event.body || "{}"); } catch (e) { return json(400, { error: "Bad request." }); }
      const key = String(b.key || "").slice(0, 200);
      if (!/^(e|n|f):./.test(key)) return json(400, { error: "Missing person." });
      await db.setJSON("admin/stars", { people: {} }, { onlyIfNew: true });
      const next = await db.update("admin/stars", (cur) => {
        cur.people = cur.people || {};
        if (b.on) cur.people[key] = { at: new Date().toISOString(), name: String(b.name || "").slice(0, 120) };
        else delete cur.people[key];
        return cur;
      });
      return json(200, { ok: true, people: next.people });
    }
    // Sell in person: makes a Stripe checkout page for merch picked on the owner's phone. The customer scans a QR code and pays
    // (Apple Pay / Google Pay / card) on their own phone; the sale is recorded like a website order, so stock updates.
    async function posCheckout(event, db) {
      const { CATALOG } = require_catalog();
      const secret = (process.env.STRIPE_SECRET_KEY || "").trim();
      if (!secret) return json(500, { error: "Stripe isn't set up." });
      let body = {};
      try { body = JSON.parse(event.body || "{}"); } catch (e) { return json(400, { error: "Bad request." }); }
      const lines = [];
      for (const raw of Array.isArray(body.items) ? body.items : []) {
        const it = CATALOG[raw && raw.id];
        const qty = Math.max(1, Math.min(10, parseInt(raw && raw.qty, 10) || 1));
        if (!it || it.kind !== "merch") return json(400, { error: "Unknown item." });
        const prev = lines.find((l) => l.id === raw.id);
        if (prev) prev.qty += qty; else lines.push({ id: raw.id, qty });
      }
      if (!lines.length) return json(400, { error: "Pick at least one item." });
      const inv = require_inventory();
      inv.reset();
      const stock = await inv.compute(event);
      for (const l of lines) {
        const n = inv.left(stock, l.id, "");
        if (n !== null && l.qty > n) return json(409, { error: n <= 0 ? `${CATALOG[l.id].className} is sold out.` : `Only ${n} ${CATALOG[l.id].className} left.` });
      }
      const email = String(body.email || "").trim().toLowerCase();
      const mode = /_live_/.test(secret) ? "live" : "test";
      const ref = "SSC-" + toHex(crypto.getRandomValues(new Uint8Array(4))).toUpperCase();
      const site = (process.env.SITE_URL || "").replace(/\/+$/, "") || "https://" + (event.headers && event.headers.host || "seasculptclub.com");
      const params = new URLSearchParams();
      params.append("ui_mode", "hosted_page");
      params.append("mode", "payment");
      params.append("submit_type", "pay");
      params.append("client_reference_id", ref);
      if (/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) params.append("customer_email", email);
      lines.forEach((l, i) => {
        params.append(`line_items[${i}][quantity]`, String(l.qty));
        params.append(`line_items[${i}][price_data][currency]`, "usd");
        params.append(`line_items[${i}][price_data][unit_amount]`, String(CATALOG[l.id].amount));
        params.append(`line_items[${i}][price_data][product_data][name]`, CATALOG[l.id].className);
      });
      const total = lines.reduce((n, l) => n + CATALOG[l.id].amount * l.qty, 0);
      const desc = "Sea Sculpt merch (in person): " + lines.map((l) => (l.qty > 1 ? l.qty + "× " : "") + CATALOG[l.id].className).join(", ");
      params.append("payment_intent_data[description]", desc.slice(0, 1e3));
      params.append("payment_intent_data[metadata][booking_ref]", ref);
      params.append("payment_intent_data[metadata][channel]", "in-person");
      params.append("metadata[booking_ref]", ref);
      params.append("custom_text[submit][message]", "Thank you for supporting Sea Sculpt Club! Your receipt is emailed to you.");
      params.append("success_url", site + "/merch.html?checkout=complete&session_id={CHECKOUT_SESSION_ID}");
      params.append("cancel_url", site + "/merch.html");
      let res, data;
      try {
        res = await fetch("https://api.stripe.com/v1/checkout/sessions", { method: "POST", headers: { Authorization: `Bearer ${secret}`, "Stripe-Version": STRIPE_VERSION, "Content-Type": "application/x-www-form-urlencoded" }, body: params.toString() });
        data = await res.json();
      } catch (e) { return json(424, { error: "Couldn't reach Stripe. Check your connection and try again." }); }
      if (!res.ok) { console.error("POS Stripe error:", data && data.error); return json(400, { error: data && data.error && data.error.message || "Stripe couldn't start checkout." }); }
      const pick = (it) => ({ kind: it.kind, className: it.className, date: null, dateLabel: null, time: null, location: null, unitAmount: it.amount });
      await db.setJSON(`pending/${data.id}`, {
        ref, sessionId: data.id, livemode: mode === "live", createdAt: (/* @__PURE__ */ new Date()).toISOString(),
        purchaser: { name: "", email, phone: "" }, intake: { delivery: { method: "in-person" } },
        lines: lines.map((l) => ({ ...l, ...pick(CATALOG[l.id]), giftCovered: 0 })), giftRedemption: null, inPerson: true, expectedAmount: total
      });
      return json(200, { url: data.url, ref, sessionId: data.id, total });
    }
    async function posStatus(event, db) {
      const q = event.queryStringParameters || {};
      const id = String(q.session || "");
      if (!/^cs_[A-Za-z0-9_]+$/.test(id)) return json(400, { error: "Bad session." });
      const b = await db.get(`bookings/${id}`, { type: "json" });
      if (b && b.status === "paid") return json(200, { paid: true, name: b.purchaser && b.purchaser.name || "", email: b.purchaser && b.purchaser.email || "", amount: b.amountTotal || null });
      const secret = (process.env.STRIPE_SECRET_KEY || "").trim();
      try {
        const r = await fetch(`https://api.stripe.com/v1/checkout/sessions/${id}`, { headers: { Authorization: `Bearer ${secret}`, "Stripe-Version": STRIPE_VERSION } });
        const s = await r.json();
        if (r.ok) return json(200, { paid: s.payment_status === "paid", status: s.status, name: s.customer_details && s.customer_details.name || "", email: s.customer_details && s.customer_details.email || "", amount: s.amount_total });
      } catch (e) {}
      return json(200, { paid: false });
    }
    async function addOutsideBooking(event, db) {
      let b;
      try { b = JSON.parse(event.body || "{}"); } catch (e) { return json(400, { error: "Bad request." }); }
      const { CATALOG } = require_catalog();
      const cat = CATALOG[String(b.catalogId || "")];
      if (!cat || cat.kind !== "class") return json(400, { error: "Pick a class." });
      const spots = Math.min(50, Math.max(1, parseInt(b.spots, 10) || 1));
      const name = String(b.name || "").trim().slice(0, 120);
      if (!name) return json(400, { error: "Enter the guest's name." });
      const email = String(b.email || "").trim().toLowerCase().slice(0, 200);
      if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email)) return json(400, { error: "That email doesn't look right." });
      const amount = Math.max(0, Math.round(parseFloat(String(b.amount || "0").replace(/[$,]/g, "")) * 100) || 0);
      const source = String(b.source || "Outside booking").trim().slice(0, 60) || "Outside booking";
      const day = /^\d{4}-\d{2}-\d{2}$/.test(String(b.paidOn || "")) ? b.paidOn : new Date().toISOString().slice(0, 10);
      const names = (Array.isArray(b.attendees) ? b.attendees : []).map((x) => String(x || "").trim().slice(0, 120)).filter(Boolean).slice(0, spots);
      if (!names.length) names.push(name);
      const id = "ext_" + Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
      const rec = {
        id, ref: "EXT-" + id.slice(-6).toUpperCase(), status: "paid", livemode: true,
        provider: "outside", paymentMethod: source, outsideNote: String(b.note || "").trim().slice(0, 300) || null,
        purchaser: { name, email: email || null, phone: String(b.phone || "").trim().slice(0, 30) || null },
        items: [{ catalogId: b.catalogId, kind: "class", className: cat.className, date: cat.date || null, dateLabel: cat.dateLabel || null, time: cat.time || null, location: cat.location || null, spots, attendees: names, unitAmount: spots ? Math.round(amount / spots) : 0 }],
        amountTotal: amount, currency: "usd", paidAt: new Date(day + "T17:00:00Z").toISOString(), createdAt: new Date().toISOString(), addedByAdmin: true
      };
      await db.setJSON("bookings/" + id, rec);
      return json(200, { ok: true, booking: rec });
    }
    // Guests the owner asked to add by hand (added once, the first time the bookings page loads; safe to repeat).
    var SEED_GUESTS = [
      { id: "ext_seed_santa_jena", catalogId: "santa-dec5", name: "Jena Beer", source: "Comp", note: "Free guest (friend)", day: "2026-12-03" },
      { id: "ext_seed_porta_jena", catalogId: "porta-dec16", name: "Jena Beer", source: "Comp", note: "Free guest", day: "2026-12-11" },
      { id: "ext_seed_porta_renee", catalogId: "porta-dec16", name: "Renee Rohs", source: "Comp", note: "Free guest", day: "2026-12-11" },
      { id: "ext_seed_porta_cass", catalogId: "porta-dec16", name: "Cassandra Leach", source: "Comp", note: "Comped vendor guest", day: "2026-12-15" },
      { id: "ext_seed_porta_brielly", catalogId: "porta-dec16", name: "Brielly Reinhard", source: "Comp", note: "Comped vendor guest", day: "2026-12-15" },
      { id: "ext_seed_nye_erica", catalogId: "newyear-jan2", name: "Erica Morales", source: "Comp", note: "Free guest", day: "2026-12-21" }
    ];
    var seeded = false;
    // Money earned outside the website (private parties, personal training, cash, etc.), entered on the Revenue tab.
    var INCOME_KINDS = { party: "Private party", training: "Personal training", other: "Other" };
    var SEED_INCOME = [
      { id: "inc_seed_party1", kind: "party", description: "Private party", amount: 44000, date: "2026-12-09", status: "paid" },
      { id: "inc_seed_party2", kind: "party", description: "Private party", amount: 20000, date: "2026-12-09", status: "paid" },
      { id: "inc_seed_party3", kind: "party", description: "Private party (invoice sent)", amount: 44000, date: "2026-12-09", status: "pending" },
      { id: "inc_seed_pt1", kind: "training", description: "Personal training", amount: 9000, date: "2026-12-09", status: "paid" },
      { id: "inc_seed_other1", kind: "other", description: "Payments not recorded anywhere else", amount: 14000, date: "2026-12-09", status: "paid" }
    ];
    async function listIncome(db) {
      const out = [];
      for (const b of (await db.list({ prefix: "income/" })).blobs) { const r = await db.get(b.key, { type: "json" }); if (r) out.push(r); }
      return out.sort((a, b) => String(b.date || "").localeCompare(String(a.date || "")) || String(b.createdAt || "").localeCompare(String(a.createdAt || "")));
    }
    function cleanIncome(e, old) {
      const kind = INCOME_KINDS[e.kind] ? e.kind : old && old.kind || "other";
      const amount = Math.round(Number(e.amount));
      if (!Number.isFinite(amount) || amount <= 0 || amount > 10000000) return null;
      const date = /^\d{4}-\d{2}-\d{2}$/.test(String(e.date || "")) ? String(e.date) : old && old.date || new Date().toISOString().slice(0, 10);
      return { kind, description: String(e.description || INCOME_KINDS[kind]).slice(0, 140), amount, date, status: e.status === "pending" ? "pending" : "paid", note: String(e.note || "").slice(0, 300) };
    }
    async function saveIncome(event, db) {
      let b;
      try { b = JSON.parse(event.body || "{}"); } catch (e) { return json(400, { error: "Bad request." }); }
      const now = new Date().toISOString();
      if (b.op === "add") {
        const v = cleanIncome(b.entry || {});
        if (!v) return json(400, { error: "Enter an amount above $0." });
        const id = "inc_" + Array.from(crypto.getRandomValues(new Uint8Array(6))).map((x) => x.toString(16).padStart(2, "0")).join("");
        const rec = { id, ...v, createdAt: now, updatedAt: now };
        await db.setJSON("income/" + id, rec);
        return json(200, { ok: true, record: rec });
      }
      const id = String(b.id || "");
      if (!/^inc_[a-z0-9_]{4,40}$/.test(id)) return json(400, { error: "Unknown entry." });
      const old = await db.get("income/" + id, { type: "json" });
      if (!old) return json(404, { error: "That entry no longer exists." });
      if (b.op === "remove") { await db.delete("income/" + id); return json(200, { ok: true }); }
      if (b.op === "update") {
        const v = cleanIncome({ ...old, ...(b.entry || {}) }, old);
        if (!v) return json(400, { error: "Enter an amount above $0." });
        const rec = { ...old, ...v, updatedAt: now };
        await db.setJSON("income/" + id, rec);
        return json(200, { ok: true, record: rec });
      }
      return json(400, { error: "Unknown action." });
    }
    async function ensureSeedIncome(db) {
      try {
        if (await db.get("seededincome/v1")) return;
        const m = await db.setJSON("seededincome/v1", { at: new Date().toISOString() }, { onlyIfNew: true });
        if (m && m.modified === false) return;
        const now = new Date().toISOString();
        for (const e of SEED_INCOME) await db.setJSON("income/" + e.id, { ...e, note: "", createdAt: now, updatedAt: now }, { onlyIfNew: true });
      } catch (e) { console.error("Seed income failed:", e && e.message); }
    }
    var SEED_CANCELS = [
      { key: "porta-dec16-alivia", catalogId: "porta-dec16", name: "alivia", note: "Removed by owner (Dec 9)" },
      { key: "wave-dec12-nicole-mojica", catalogId: "wave-dec12", name: "nicole mojica", note: "Removed by owner (Dec 10)" },
      { key: "porta-dec16-renee-rohs", catalogId: "porta-dec16", name: "renee rohs", note: "Removed by owner (Dec 15)" },
      { key: "wave-dec12-sol-rosaeio", catalogId: "wave-dec12", name: "sol rosaeio", note: "Removed by owner (Dec 16)" }
    ];
    async function ensureSeedGuests(db) {
      if (seeded) return;
      const { CATALOG } = require_catalog();
      for (const g of SEED_GUESTS) {
        const cat = CATALOG[g.catalogId];
        if (!cat) continue;
        const rec = {
          id: g.id, ref: "EXT-" + g.id.slice(-6).toUpperCase(), status: "paid", livemode: true,
          provider: "outside", paymentMethod: g.source, outsideNote: g.note,
          purchaser: { name: g.name, email: null, phone: null },
          items: [{ catalogId: g.catalogId, kind: "class", className: cat.className, date: cat.date || null, dateLabel: cat.dateLabel || null, time: cat.time || null, location: cat.location || null, spots: 1, attendees: [g.name], unitAmount: 0 }],
          amountTotal: 0, currency: "usd", paidAt: new Date(g.day + "T17:00:00Z").toISOString(), createdAt: (/* @__PURE__ */ new Date()).toISOString(), addedByAdmin: true
        };
        try {
          // A marker makes sure the guest is only ever added once, so removing her later on the bookings page sticks.
          if (await db.get("seeded/" + g.id)) continue;
          // Skip if she was already added by hand (same class, same name, allowing "Jenna").
          const want = g.name.toLowerCase().replace(/n+/g, "n");
          let already = false;
          for (const b of (await db.list({ prefix: "bookings/" })).blobs) {
            const r = await db.get(b.key);
            if (!r || r.status !== "paid") continue;
            for (const it of r.items || []) {
              if (it.catalogId !== g.catalogId || it.cancelled) continue;
              const names = [r.purchaser && r.purchaser.name, ...(it.attendees || [])].filter(Boolean).map((x) => String(x).toLowerCase().trim().replace(/n+/g, "n"));
              if (names.includes(want)) already = true;
            }
          }
          const m = await db.setJSON("seeded/" + g.id, { at: (/* @__PURE__ */ new Date()).toISOString(), skipped: already }, { onlyIfNew: true });
          if ((m && m.modified === false) || already) continue;
          await db.setJSON("bookings/" + g.id, rec, { onlyIfNew: true });
        } catch (e) { console.error("Seed guest failed:", e && e.message); }
      }
      // One-time removals asked for by the owner: the spot is marked cancelled (no refund), so it
      // drops off the roster but stays on record. A marker makes each removal run only once.
      await ensureSeedIncome(db);
      // One-time stars the owner asked for (repeat customers the records can't link on their own).
      // One-time name fixes on a booking's guest list (owner gave a last name).
      for (const fx of [{ ref: "SSC-8B48C12F", catalogId: "wave-dec12", from: "lahna", to: "Lahna Cavadas", marker: "seedrename/lahna-cavadas" }]) {
        try {
          if (await db.get(fx.marker)) continue;
          for (const b of (await db.list({ prefix: "bookings/" })).blobs) {
            const r = await db.get(b.key);
            if (!r || r.ref !== fx.ref) continue;
            let changed = false;
            for (const it of r.items || []) {
              if (it.catalogId !== fx.catalogId || !Array.isArray(it.attendees)) continue;
              it.attendees = it.attendees.map((n) => (String(n).trim().toLowerCase() === fx.from ? (changed = true, fx.to) : n));
            }
            if (changed) await db.setJSON(b.key, r);
          }
          await db.setJSON(fx.marker, { at: new Date().toISOString() });
        } catch (e) { console.error("Seed rename failed:", e && e.message); }
      }
      // In-person sales made with Stripe Tap to Pay (not through the website), recorded so stock and sales stay right.
      for (const t of [
        { id: "ext_tap_3Ulseb1UP4", catalogId: "merch-clip-butter", charge: "ch_3Ulseb1UP4OSvubV0dEM5hkN", at: "2026-12-12T16:16:27Z" },
        { id: "ext_tap_3UlsiD1UP4", catalogId: "merch-clip-blue", charge: "ch_3UlsiD1UP4OSvubV1qvK3QNl", at: "2026-12-12T16:20:10Z" },
        // Dec 16: 2 yellow + 1 blue, sold in person (owner told Claude; no charge ids given).
        { id: "ext_inp_1216a", catalogId: "merch-clip-butter", at: "2026-12-16T22:00:00Z" },
        { id: "ext_inp_1216b", catalogId: "merch-clip-butter", at: "2026-12-16T22:00:01Z" },
        { id: "ext_inp_1216c", catalogId: "merch-clip-blue", at: "2026-12-16T22:00:02Z" }
      ]) {
        try {
          const { CATALOG } = require_catalog();
          const cat = CATALOG[t.catalogId];
          await db.setJSON("bookings/" + t.id, {
            id: t.id, ref: t.charge ? "TAP-" + t.charge.slice(-6).toUpperCase() : "INP-" + t.id.slice(-5).toUpperCase(), status: "paid", livemode: true, provider: t.charge ? "stripe" : "outside", channel: "in-person", paymentMethod: t.charge ? "Tap to Pay" : "In person", ...(t.charge ? { stripeCharge: t.charge } : {}),
            purchaser: { name: "In-person sale", email: null, phone: null },
            items: [{ catalogId: t.catalogId, kind: "merch", className: cat.className, spots: 1, unitAmount: 1700 }],
            amountTotal: 1700, currency: "usd", paidAt: t.at, createdAt: t.at, addedByAdmin: true
          }, { onlyIfNew: true });
        } catch (e) { console.error("Seed tap sale failed:", e && e.message); }
      }
      // Owner said the blue sweats preorder was a test: archive it (kept under forms-removed/) so it no longer counts.
      try {
        if (!(await db.get("seedremove/blue-sweats-preorder"))) {
          const hits = [];
          for (const b of (await db.list({ prefix: "forms/" })).blobs) {
            const f = await db.get(b.key);
            const pre = f && f.fields && String(f.fields.preorder || "");
            if (/^(set|sweatshirt|sweatpants)-blue$/.test(pre)) hits.push([b.key, f]);
          }
          if (hits.length === 1) {
            const [key, f] = hits[0];
            await db.setJSON("forms-removed/" + key.slice(6), { ...f, removedAt: new Date().toISOString(), removedNote: "Test purchase (owner)" });
            await db.delete(key);
          }
          await db.setJSON("seedremove/blue-sweats-preorder", { at: new Date().toISOString(), found: hits.length, removed: hits.length === 1 ? hits[0][0] : null });
        }
      } catch (e) { console.error("Seed preorder removal failed:", e && e.message); }
      // Birthday code for Justine Colucci: $5 off one class or event, ends Feb 11, 2027.
      try { await db.setJSON("giftcodes/SSC-BDAY-JUST", { code: "SSC-BDAY-JUST", kind: "pack", credits: 1, creditValue: 500, maxPerBooking: 1, onlyFor: null, uses: [], holds: {}, expiring: { n: 1, expiresAt: "2027-02-12T04:59:59.999Z" }, ownerEmail: "j.colucci92@gmail.com", toName: "Justine Colucci", toEmail: "j.colucci92@gmail.com", fromName: "Sea Sculpt Club", fromEmail: "", purchaseRef: null, purchaseBookingId: null, giftName: "Happy Birthday, Justine! $5 off a class or event", createdAt: (/* @__PURE__ */ new Date()).toISOString(), compedByOwner: true, birthday: true }, { onlyIfNew: true }); } catch (e) { console.error("Seed birthday code failed:", e && e.message); }
      // One-time free code the owner asked for: one $45 spot at Holiday Spritz & Sculpt (Dec 16), single use.
      try {
        await db.setJSON("giftcodes/SSC-PVBD-8HQJ", {
          code: "SSC-PVBD-8HQJ", kind: "pack", credits: 1, creditValue: 4500, maxPerBooking: 1, onlyFor: ["porta-dec16"], uses: [], holds: {}, expiring: null, ownerEmail: null,
          toName: "", toEmail: "", fromName: "Sea Sculpt Club", fromEmail: "", purchaseRef: null, purchaseBookingId: null,
          giftName: "Free spot: Holiday Spritz & Sculpt (one use)", createdAt: new Date().toISOString(), compedByOwner: true
        }, { onlyIfNew: true });
      } catch (e) { console.error("Seed code failed:", e && e.message); }
      // Holiday thank-you: everyone who came to Pinkmas gets 1 free class per spot they booked, shown in their account.
      try {
        if (!(await db.get("seedvoucher/pinkmas-v1"))) {
          const per = {};
          for (const b of (await db.list({ prefix: "bookings/" })).blobs) {
            const r = await db.get(b.key);
            if (!r || r.status !== "paid" || r.livemode === false) continue;
            const em = String(r.purchaser && r.purchaser.email || "").trim().toLowerCase();
            if (!em || em === "seasculptclub@gmail.com") continue;
            for (const it of r.items || []) {
              if (it.catalogId !== "wave-dec12" || it.cancelled) continue;
              per[em] = per[em] || { name: r.purchaser.name || "", spots: 0 };
              per[em].spots += +it.spots || 1;
            }
          }
          // Owner's preview: Amanda Cavadas gets one too, at the email on her own booking.
          for (const bk of (await db.list({ prefix: "bookings/" })).blobs) {
            const r = await db.get(bk.key);
            const nm = String(r && r.purchaser && r.purchaser.name || "").trim().toLowerCase(), em = String(r && r.purchaser && r.purchaser.email || "").trim().toLowerCase();
            if (nm === "amanda cavadas" && em && em !== "seasculptclub@gmail.com" && !per[em]) { per[em] = { name: r.purchaser.name, spots: 1 }; break; }
          }
          const A = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789", made = [];
          for (const [em, v] of Object.entries(per)) {
            const b = crypto.getRandomValues(new Uint8Array(8)); let x = ""; for (let i = 0; i < 8; i++) x += A[b[i] % A.length];
            const code = `SSC-${x.slice(0, 4)}-${x.slice(4)}`, n = Math.min(v.spots, 10);
            await db.setJSON("giftcodes/" + code, {
              code, kind: "pack", credits: n, creditValue: 3500, maxPerBooking: n, uses: [], holds: {}, expiring: { n, expiresAt: PINKMAS_EXPIRES }, ownerEmail: null,
              toName: v.name, toEmail: em, fromName: "Sea Sculpt Club", fromEmail: "", purchaseRef: null, purchaseBookingId: null,
              giftName: n === 1 ? "Merry Christmas! 1 free class" : `Merry Christmas! ${n} free classes`, holiday: true,
              message: "Merry Christmas! We hope you have a happy holiday season. Thank you so much for being a part of the Sea Sculpt community.",
              createdAt: new Date().toISOString(), compedByOwner: true
            }, { onlyIfNew: true });
            made.push({ email: em, code, n });
          }
          await db.setJSON("seedvoucher/pinkmas-v1", { at: new Date().toISOString(), made });
        }
      } catch (e) { console.error("Seed vouchers failed:", e && e.message); }
      // Holiday thank-you for Porta (Holiday Spritz & Sculpt, Dec 16): 1 free class per spot booked.
      // Someone who already has an unused Pinkmas voucher gets the extra class added to it, so they see one card.
      // Same thank-you for Santa Sculpt (Dec 5), added Dec 17.
      for (const ev of [{ cat: "porta-dec16", marker: "seedvoucher/porta-v1" }, { cat: "santa-dec5", marker: "seedvoucher/santa-v1" }])
      try {
        if (!(await db.get(ev.marker))) {
          const per = {};
          for (const row of await db.getAll("bookings/")) {
            const r = row.value;
            if (!r || r.status !== "paid" || r.livemode === false) continue;
            const em = String(r.purchaser && r.purchaser.email || "").trim().toLowerCase();
            if (!em || em === "seasculptclub@gmail.com") continue;
            for (const it of r.items || []) {
              if (it.catalogId !== ev.cat || it.cancelled) continue;
              per[em] = per[em] || { name: r.purchaser.name || "", spots: 0 };
              per[em].spots += +it.spots || 1;
            }
          }
          const existing = {};
          for (const row of await db.getAll("giftcodes/")) {
            const c = row.value;
            if (c && c.holiday && c.toEmail && !(c.uses || []).length && !existing[c.toEmail]) existing[c.toEmail] = c.code;
          }
          const A = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789", made = [];
          for (const [em, v] of Object.entries(per)) {
            const add = Math.min(v.spots, 10);
            if (existing[em]) {
              const next = await db.update("giftcodes/" + existing[em], (c) => {
                const n = Math.min((c.credits || 0) + add, 20);
                return { ...c, credits: n, maxPerBooking: n, expiring: { n, expiresAt: PINKMAS_EXPIRES }, giftName: `Merry Christmas! ${n} free classes`, alsoFor: [...(c.alsoFor || []), ev.cat] };
              });
              made.push({ email: em, code: existing[em], added: add, total: next.credits });
              continue;
            }
            const b = crypto.getRandomValues(new Uint8Array(8)); let x = ""; for (let i = 0; i < 8; i++) x += A[b[i] % A.length];
            const code = `SSC-${x.slice(0, 4)}-${x.slice(4)}`;
            await db.setJSON("giftcodes/" + code, {
              code, kind: "pack", credits: add, creditValue: 3500, maxPerBooking: add, uses: [], holds: {}, expiring: { n: add, expiresAt: PINKMAS_EXPIRES }, ownerEmail: null,
              toName: v.name, toEmail: em, fromName: "Sea Sculpt Club", fromEmail: "", purchaseRef: null, purchaseBookingId: null,
              giftName: add === 1 ? "Merry Christmas! 1 free class" : `Merry Christmas! ${add} free classes`, holiday: true,
              message: "Merry Christmas! We hope you have a happy holiday season. Thank you so much for being a part of the Sea Sculpt community.",
              createdAt: new Date().toISOString(), compedByOwner: true, source: ev.cat
            }, { onlyIfNew: true });
            made.push({ email: em, code, n: add });
          }
          await db.setJSON(ev.marker, { at: new Date().toISOString(), made });
        }
      } catch (e) { console.error("Seed event vouchers failed:", ev.cat, e && e.message); }
      // Owner asked (Dec 16): holiday vouchers expire end of day Feb 22 (Eastern).
      try {
        if (!await db.get("seedvoucher/pinkmas-expiry-v3")) {
          const upd = [];
          for (const b of (await db.list({ prefix: "giftcodes/" })).blobs) {
            const r = await db.get(b.key);
            if (!r || !r.holiday || (r.expiring && r.expiring.expiresAt === PINKMAS_EXPIRES)) continue;
            r.expiring = { n: r.credits || 1, expiresAt: PINKMAS_EXPIRES };
            await db.setJSON(b.key, r); upd.push(r.code);
          }
          await db.setJSON("seedvoucher/pinkmas-expiry-v3", { at: new Date().toISOString(), upd });
        }
      } catch (e) { console.error("Voucher expiry failed:", e && e.message); }
      // One-time moves the owner asked for: a spot moved from one class to another (same booking, no new payment).
      for (const mv of [{ from: "porta-dec16", to: "newyear-jan2", name: "alivia", marker: "seedmove/alivia-newyear" }, { from: "porta-dec16", to: "newyear-jan2", name: "justine colucci", marker: "seedmove/justine-newyear" }]) {
        try {
          if (await db.get(mv.marker)) continue;
          const { CATALOG } = require_catalog();
          const dest = CATALOG[mv.to];
          const moved = [];
          for (const b of (await db.list({ prefix: "bookings/" })).blobs) {
            const r = await db.get(b.key);
            if (!r || r.status !== "paid") continue;
            let changed = false;
            for (const it of r.items || []) {
              if (it.catalogId !== mv.from) continue;
              const names = [r.purchaser && r.purchaser.name, ...(it.attendees || [])].filter(Boolean).map((x) => String(x).toLowerCase());
              if (!names.some((n) => n.includes(mv.name))) continue;
              it.movedFrom = { catalogId: it.catalogId, className: it.className || null, date: it.date || null, at: new Date().toISOString(), by: "owner" };
              it.catalogId = mv.to; it.className = dest.className; it.date = dest.date; it.dateLabel = dest.dateLabel; it.time = dest.time; it.location = dest.location;
              delete it.cancelled;
              changed = true;
            }
            if (changed) { await db.setJSON(b.key, r); moved.push(b.key); }
          }
          await db.setJSON(mv.marker, { at: new Date().toISOString(), bookings: moved });
        } catch (e) { console.error("Seed move failed:", e && e.message); }
      }
      for (const st of [{ key: "f:lahna", name: "Lahna", marker: "seedstar/lahna" }, { key: "n:lahna cavadas", name: "Lahna Cavadas", marker: "seedstar/lahna-cavadas" }]) {
        try {
          if (await db.get(st.marker)) continue;
          await db.setJSON("admin/stars", { people: {} }, { onlyIfNew: true });
          await db.update("admin/stars", (cur) => { cur.people = cur.people || {}; cur.people[st.key] = { at: new Date().toISOString(), name: st.name }; return cur; });
          await db.setJSON(st.marker, { at: new Date().toISOString() });
        } catch (e) { console.error("Seed star failed:", e && e.message); }
      }
      for (const c of SEED_CANCELS) {
        try {
          if (await db.get("seedcancel/" + c.key)) continue;
          const hits = [];
          for (const b of (await db.list({ prefix: "bookings/" })).blobs) {
            const r = await db.get(b.key);
            if (!r || r.status !== "paid") continue;
            let changed = false;
            for (const it of r.items || []) {
              if (it.catalogId !== c.catalogId || it.cancelled) continue;
              const names = [r.purchaser && r.purchaser.name, ...(it.attendees || [])].filter(Boolean).map((x) => String(x).toLowerCase());
              if (names.some((n) => n.includes(c.name))) { it.cancelled = { at: (/* @__PURE__ */ new Date()).toISOString(), by: "owner", note: c.note }; changed = true; }
            }
            if (changed) { await db.setJSON(b.key, r); hits.push(b.key); }
          }
          await db.setJSON("seedcancel/" + c.key, { at: (/* @__PURE__ */ new Date()).toISOString(), bookings: hits });
        } catch (e) { console.error("Seed cancel failed:", e && e.message); }
      }
      seeded = true;
    }
    async function removeOutsideBooking(event, db) {
      let b;
      try { b = JSON.parse(event.body || "{}"); } catch (e) { return json(400, { error: "Bad request." }); }
      const id = String(b.id || "");
      if (!/^ext_[a-z0-9]{6,30}$/.test(id)) return json(400, { error: "Only bookings you added by hand can be removed here." });
      await db.delete("bookings/" + id);
      return json(200, { ok: true });
    }
    // Read-only sales totals for the Command Center's daily sync. No names, emails or phones:
    // only counts and amounts per day, payment method and class. Unlocked by a key whose
    // SHA-256 hash is SALES_SUMMARY_KEY_HASH (the key itself is kept out of the code).
    async function salesSummary(event, db) {
      const q = event.queryStringParameters || {};
      const want = String(process.env.SALES_SUMMARY_KEY_HASH || "").trim().toLowerCase();
      const k = String(q.k || "");
      if (!want || !k) return json(401, { error: "Not authorized." });
      const got = Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(k)))).map((b) => b.toString(16).padStart(2, "0")).join("");
      let diff = got.length ^ want.length;
      for (let i = 0; i < Math.min(got.length, want.length); i++) diff |= got.charCodeAt(i) ^ want.charCodeAt(i);
      if (diff) return json(401, { error: "Not authorized." });
      if (q.view === "catalog") {
        const { CATALOG } = require_catalog();
        return json(200, { classes: Object.keys(CATALOG).filter((id) => CATALOG[id].kind === "class").map((id) => ({ id, className: CATALOG[id].className, date: CATALOG[id].date || null, time: CATALOG[id].time || null, location: CATALOG[id].location || null })) });
      }
      const days = Math.min(400, Math.max(1, parseInt(q.days, 10) || 31));
      const etDay = (iso) => new Intl.DateTimeFormat("en-CA", { timeZone: "America/New_York" }).format(new Date(iso));
      const since = etDay(new Date(Date.now() - (days - 1) * 864e5).toISOString());
      const methodOf = (r) => r.provider === "outside" ? "outside" : r.provider === "paypal" ? (r.paymentMethod === "venmo" ? "venmo" : "paypal") : !r.amountTotal ? (r.giftRedemption ? "code" : "free") : "card";
      const byDay = {}, byEvent = {}, totals = {};
      const { blobs } = await db.list({ prefix: "bookings/" });
      for (const b of blobs) {
        const r = await db.get(b.key, { type: "json" });
        if (!r || r.livemode === false || r.status !== "paid") continue;
        if (String(r.purchaser && r.purchaser.email || "").toLowerCase() === "seasculptclub@gmail.com") continue;
        const day = etDay(r.paidAt || r.createdAt);
        if (day < since) continue;
        const m = methodOf(r), paid = r.amountTotal || 0, refund = r.refundedAmount || 0;
        const d = byDay[day + "|" + m] = byDay[day + "|" + m] || { day, method: m, orders: 0, gross: 0, refunds: 0 };
        d.orders++; d.gross += paid; d.refunds += refund;
        const t = totals[m] = totals[m] || { orders: 0, gross: 0, refunds: 0 };
        t.orders++; t.gross += paid; t.refunds += refund;
        const items = r.items || [], w = items.map((it) => Math.max(0, (it.unitAmount || 0) * (+it.spots || 1))), ws = w.reduce((a, x) => a + x, 0);
        items.forEach((it, i) => {
          const key = it.catalogId || (it.className || "item");
          const e = byEvent[key] = byEvent[key] || { key, name: it.className || null, date: it.date || null, kind: it.kind || null, spots: {}, cancelled: 0, gross: 0, refunds: 0 };
          const n = +it.spots || 1;
          if (it.cancelled) e.cancelled += n; else e.spots[m] = (e.spots[m] || 0) + n;
          e.gross += ws ? Math.round(paid * w[i] / ws) : (i === 0 ? paid : 0);
          if (it.cancelled && it.cancelled.refund && it.cancelled.refund.status !== "failed") e.refunds += it.cancelled.refund.amount || 0;
        });
      }
      return json(200, {
        generatedAt: new Date().toISOString(), since, currency: "usd", amountsIn: "cents",
        note: "Website bookings only (card via Stripe, PayPal, Venmo, codes). Owner test purchases and sandbox payments excluded. Refunds made by hand in Stripe or PayPal are not included.",
        totals, byDay: Object.values(byDay).sort((a, b) => a.day.localeCompare(b.day)), byEvent: Object.values(byEvent).sort((a, b) => String(a.date || "").localeCompare(String(b.date || "")))
      });
    }
    // Members: every account, plus customers who booked without one. Passwords are never included.
    async function listMembers(db) {
      const byEmail = {};
      const { blobs } = await db.list({ prefix: "users/" });
      for (const b of blobs) {
        const u = await db.get(b.key, { type: "json" });
        if (!u || !u.email) continue;
        byEmail[u.email] = {
          email: u.email, name: u.name || "", phone: u.phone || "", birthday: u.birthday || "",
          account: u.password ? "active" : "no_password", createdAt: u.createdAt || null, createdFrom: u.createdFrom || "signup",
          lastLoginAt: u.lastLoginAt || null,
          comms: u.comms ? { email: u.comms.email !== false, sms: !!u.comms.sms, smsUpdatedAt: u.comms.smsUpdatedAt || null } : { email: true, sms: false },
          emergency: u.emergency || null, sync: u.sync || null, bookings: 0, spots: 0, lastClass: null, spent: 0
        };
      }
      const bookings = await listBookings(db);
      for (const bk of bookings) {
        if (bk.livemode === false || bk.source === "test") continue;
        const em = String(bk.purchaser && bk.purchaser.email || "").trim().toLowerCase();
        if (!em) continue;
        const m = byEmail[em] || (byEmail[em] = { email: em, name: bk.purchaser.name || "", phone: bk.purchaser.phone || "", birthday: "", account: "none", createdAt: null, createdFrom: "", lastLoginAt: null, comms: null, emergency: null, sync: null, bookings: 0, spots: 0, lastClass: null, spent: 0 });
        if (!m.phone && bk.purchaser.phone) m.phone = bk.purchaser.phone;
        if (!m.name && bk.purchaser.name) m.name = bk.purchaser.name;
        m.bookings += 1;
        m.spent += bk.amountTotal || 0;
        for (const it of bk.items || []) {
          if (it.kind !== "class" || it.cancelled) continue;
          m.spots += it.spots || 1;
          if (it.date && (!m.lastClass || it.date > m.lastClass.date)) m.lastClass = { date: it.date, name: it.className };
        }
      }
      return Object.values(byEmail).sort((a, b) => String(b.createdAt || "").localeCompare(String(a.createdAt || "")) || a.name.localeCompare(b.name));
    }
    function membersCsv(rows) {
      const cell = (v) => { let x = String(v == null ? "" : v); if (/^[=+\-@\t\r]/.test(x)) x = "'" + x; return /[",\n\r]/.test(x) ? `"${x.replace(/"/g, '""')}"` : x; };
      const head = ["Name", "Email", "Phone", "Birthday", "Account", "Joined", "Email news", "Texts", "Emergency contact", "Emergency phone", "Relationship", "Bookings", "Class spots", "Total paid", "Most recent class"];
      const out = [head.join(",")];
      for (const m of rows) {
        out.push([m.name, m.email, m.phone, m.birthday,
          m.account === "active" ? "Active" : m.account === "no_password" ? "Password not set yet" : "No account (guest)",
          m.createdAt ? m.createdAt.slice(0, 10) : "", m.comms ? (m.comms.email ? "Yes" : "No") : "", m.comms ? (m.comms.sms ? "Yes" : "No") : "",
          m.emergency ? m.emergency.name : "", m.emergency ? m.emergency.phone : "", m.emergency ? m.emergency.relationship || "" : "",
          m.bookings, m.spots, (m.spent / 100).toFixed(2), m.lastClass ? `${m.lastClass.name} (${m.lastClass.date})` : ""].map(cell).join(","));
      }
      return out.join("\r\n");
    }
    async function listForms(db) {
      const { blobs } = await db.list({ prefix: "forms/" });
      const out = [];
      for (const b of blobs) {
        const rec = await db.get(b.key, { type: "json" });
        if (rec) out.push(rec);
      }
      return out.sort((x, y) => String(y.createdAt).localeCompare(String(x.createdAt)));
    }
    function formsCsv(forms) {
      const cell = (v) => {
        const t = String(v == null ? "" : v);
        return /[",\r\n]/.test(t) ? '"' + t.replace(/"/g, '""') + '"' : t;
      };
      const rows = [["Received", "Form", "Name", "Email", "Reason", "Message", "Other details", "Emailed"]];
      for (const r of forms) {
        const f = r.fields || {};
        const other = Object.entries(f).filter(([k]) => !["name", "email", "reason", "message"].includes(k)).map(([k, v]) => `${k}: ${v}`).join(" | ");
        rows.push([r.createdAt, r.form, f.name || "", f.email || "", f.reason || "", f.message || "", other, r.email && r.email.status || ""]);
      }
      return "\uFEFF" + rows.map((row) => row.map(cell).join(",")).join("\r\n");
    }
    exports._toCsv = toCsv;
    var { available, used, expiringLeft, expiredLost } = require_giftcodes();
    async function listGiftCards(db) {
      const { blobs } = await db.list({ prefix: "giftcodes/" });
      const out = [];
      for (const b of blobs) {
        const r = await db.get(b.key);
        if (!r) continue;
        const left = available(r);
        const lost = expiredLost(r);
        out.push({ ...r, used: used(r), left, expired: lost, expiringLeft: expiringLeft(r), held: Math.max(0, (r.credits || 0) - used(r) - lost - left) });
      }
      return out.sort((x, y) => String(y.createdAt).localeCompare(String(x.createdAt)));
    }
    function giftCsv(cards) {
      const cell = (v) => {
        const t = String(v == null ? "" : v);
        return /[",\r\n]/.test(t) ? '"' + t.replace(/"/g, '""') + '"' : t;
      };
      const rows = [["Code", "eGift", "Credits", "Used", "Left", "For", "For email", "From", "From email", "Purchase ref", "Created", "Used on (booking refs)"]];
      for (const c of cards) rows.push([c.code, c.giftName, c.credits, c.used, c.left, c.toName, c.toEmail, c.fromName, c.fromEmail, c.purchaseRef, c.createdAt, (c.uses || []).map((u) => `${u.ref || u.bookingId} (${u.n})`).join("; ")]);
      return "\uFEFF" + rows.map((row) => row.map(cell).join(",")).join("\r\n");
    }
  }
});

// cf/src/functions/get-posts.js
var require_get_posts = __commonJS({
  "cf/src/functions/get-posts.js"(exports) {
    var json = (statusCode, body, cache) => ({
      statusCode,
      headers: { "Content-Type": "application/json", "Cache-Control": cache || "no-store" },
      body: JSON.stringify(body)
    });
    var pick = (f, names) => {
      for (const n of names) if (f[n] != null && f[n] !== "") return f[n];
      return null;
    };
    var slugify = (s) => String(s).toLowerCase().trim().replace(/[^a-z0-9]+/g, "-").replace(/(^-|-$)/g, "");
    function isPublished(f) {
      if (f.Published === true) return true;
      const status = f.Status && (typeof f.Status === "string" ? f.Status : f.Status.name);
      return String(status || "").trim().toLowerCase() === "published";
    }
    function imageUrl(att) {
      const a = Array.isArray(att) ? att[0] : null;
      if (!a) return "";
      return a.thumbnails && a.thumbnails.full && a.thumbnails.full.url || a.url || "";
    }
    function toPost(record) {
      const f = record.fields || {};
      const title = pick(f, ["Title", "Blog Title"]);
      if (!title || !isPublished(f)) return null;
      const date = String(pick(f, ["Date", "Publish Date"]) || (record.createdTime || "").slice(0, 10));
      return {
        id: record.id,
        slug: pick(f, ["Slug"]) || slugify(title),
        title: String(title).trim(),
        date: date.slice(0, 10),
        excerpt: pick(f, ["Excerpt"]) || "",
        image: imageUrl(pick(f, ["Image", "Featured Image"])),
        body: pick(f, ["Body", "Content"]) || ""
      };
    }
    // Saved copy of the posts so the blog doesn't wait on Airtable every time (Airtable image links expire after
    // a couple of hours, so the copy is refreshed in the background once it is 10 minutes old, and never used past 1 hour).
    var POSTS_FRESH_MS = 10 * 60 * 1e3, POSTS_MAX_MS = 60 * 60 * 1e3;
    exports.handler = async function(event) {
      let db = null;
      try { db = require_store().store(event); } catch (e) {}
      const cached = db ? await db.get("config/posts-cache").catch(() => null) : null;
      const age = cached && cached.at ? Date.now() - Date.parse(cached.at) : Infinity;
      const refresh = async () => {
        const r = await fetchPosts();
        if (r.statusCode === 200 && db) { try { await db.setJSON("config/posts-cache", { at: new Date().toISOString(), body: r.body }); } catch (e) {} }
        return r;
      };
      if (cached && age < POSTS_MAX_MS) {
        if (age >= POSTS_FRESH_MS) { const job = refresh().catch(() => {}); if (event && event.waitUntil) event.waitUntil(job); }
        return { statusCode: 200, headers: { "Content-Type": "application/json", "Cache-Control": "public, max-age=60" }, body: cached.body };
      }
      return refresh();
    };
    async function fetchPosts() {
      const token = process.env.AIRTABLE_TOKEN;
      const baseId = process.env.AIRTABLE_BASE_ID;
      const table = process.env.AIRTABLE_TABLE || "Posts";
      if (!token || !baseId) return json(200, { posts: [], note: "Blog not connected to Airtable yet (AIRTABLE_TOKEN / AIRTABLE_BASE_ID)." });
      try {
        const records = [];
        let offset = null;
        for (let page = 0; page < 10; page++) {
          const qs = new URLSearchParams({ pageSize: "100" });
          if (offset) qs.set("offset", offset);
          const res = await fetch(`https://api.airtable.com/v0/${baseId}/${encodeURIComponent(table)}?${qs}`, {
            headers: { Authorization: `Bearer ${token}` }
          });
          if (!res.ok) {
            const details = await res.text();
            console.error("Airtable request failed", res.status, details.slice(0, 300));
            return json(424, { error: "Airtable request failed", status: res.status });
          }
          const data = await res.json();
          records.push(...data.records || []);
          if (!data.offset) break;
          offset = data.offset;
        }
        const posts = records.map(toPost).filter(Boolean).sort((a, b) => b.date.localeCompare(a.date));
        return json(200, { posts }, "public, max-age=60");
      } catch (err) {
        console.error("get-posts failed", err);
        return json(500, { error: "Unexpected error" });
      }
    }
    exports._toPost = toPost;
  }
});

// cf/src/functions/form.js
var require_form = __commonJS({
  "cf/src/functions/form.js"(exports) {
    var { randomHex } = require_webcrypto();
    var { store } = require_store();
    var FORMS = {
      contact: "Contact form",
      newsletter: "Newsletter signup",
      "sms-optin": "Text message signup",
      "private-inquiry": "Private session question",
      ambassador: "Ambassador application",
      "florida-list": "Florida list signup",
      "party-waiver": "Private party waiver signed"
    };
    var EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
    var clean = (v, max) => String(v == null ? "" : v).replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, "").trim().slice(0, max);
    var esc = (s) => String(s == null ? "" : s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
    function looksLikeSpam(name, message) {
      // Known bot: "Robertspalo" / "Robert Paulo" etc., sending "I wanted to know your price" in random languages.
      var n = String(name || "").toLowerCase().replace(/[^a-z]/g, "");
      if (/robert/.test(n) && /pa(u)?lo|pal$/.test(n)) return true;
      var m = String(message || "").trim();
      if (m.length > 160) return false;
      if (/^(hi|hello|hey)[,!.\s]+i\s+wanted\s+to\s+know\s+your\s+price\.?$/i.test(m)) return true;
      // The same message in other languages (any non-English word for "price").
      return /(precio|preu\b|preis|prezzo|\bprix\b|pre[cç]o|prijs|\bpris\b|cijen|\bcen[aeuyę]\b|cenu|[cç]mim|ver[dð]\b|praghas|prezio|kain[aą]|harga|hinta|\bár\b|árat|giá|fiyat|presyo|ціну|цену|цена|τιμή|価格|价格|가격|سعر|מחיר)/i.test(m);
    }
    var LABELS = { name: "Name", email: "Email", reason: "Reason", message: "Message", phone: "Phone", company: "Company" };
    function parse(event) {
      const type = String(event.headers && (event.headers["content-type"] || event.headers["Content-Type"]) || "");
      const raw = event.body || "";
      if (/application\/json/i.test(type)) {
        try {
          return JSON.parse(raw) || {};
        } catch (e) {
          return null;
        }
      }
      return Object.fromEntries(new URLSearchParams(raw));
    }
    function wantsPage(event) {
      const accept = String(event.headers && event.headers.accept || "");
      return /text\/html/i.test(accept) && !/application\/json/i.test(accept);
    }
    function reply(event, status, body) {
      if (wantsPage(event)) {
        const back = event.headers && (event.headers.referer || event.headers.referrer) || "/";
        let url = "/";
        try {
          const u = new URL(back);
          url = u.pathname + (status < 300 ? "?sent=1" : "?sent=0") + u.hash;
        } catch (e) {
        }
        return { statusCode: 303, headers: { Location: url, "Cache-Control": "no-store" }, body: "" };
      }
      return { statusCode: status, headers: { "Content-Type": "application/json", "Cache-Control": "no-store" }, body: JSON.stringify(body) };
    }
    async function sendFormEmail(rec, env) {
      if (!env.RESEND_API_KEY) return { status: "not_sent", reason: "Email service not configured: see the Form messages tab on the bookings page." };
      const title = rec.fields && rec.fields.preorder ? "Merch preorder" : FORMS[rec.form] || rec.form;
      const who = rec.fields.name || rec.fields.email || "Someone";
      const rows = Object.entries(rec.fields);
      if (rec.stock && rec.stock.summary) rows.push(["Stock left now", rec.stock.summary.join("\n")]);
      const text = `${title} from seasculptclub.com

` + rows.map(([k, v]) => `${LABELS[k] || k}: ${v}`).join("\n") + `

Sent ${rec.createdAt}`;
      const html = `<div style="font-family:Georgia,serif;color:#12314F;max-width:560px"><h2 style="font-weight:400">${esc(title)}</h2>` + rows.map(([k, v]) => `<p style="margin:0 0 10px"><strong>${esc(LABELS[k] || k)}</strong><br>${esc(v).replace(/\n/g, "<br>")}</p>`).join("") + `<p style="color:#6b7f93;font-size:12px">Sent from seasculptclub.com \xB7 ${esc(rec.createdAt)}</p></div>`;
      const payload = {
        from: env.BOOKING_EMAIL_FROM || "Sea Sculpt Club <bookings@seasculptclub.com>",
        to: [env.FORMS_EMAIL_TO || "seasculptclub@gmail.com"],
        subject: rec.fields.preorder ? `${rec.fields.restock === "yes" ? "Restock preorder (sold out)" : "New merch preorder"}: ${rec.fields.preorder}${rec.fields.size ? ", size " + rec.fields.size : ""}${rec.stock && rec.stock.leftForThis != null ? (rec.stock.leftForThis <= 0 ? (rec.fields.restock === "yes" ? " \u2014 waiting for restock" : " \u2014 now SOLD OUT in this size") : ` \u2014 ${rec.stock.leftForThis} left`) : ""} (${rec.fields.email})` : rec.form === "newsletter" ? `New newsletter signup: ${rec.fields.email}` : `${title}: ${who}`,
        text,
        html
      };
      if (EMAIL_RE.test(rec.fields.email || "")) payload.reply_to = rec.fields.email;
      try {
        const res = await fetch("https://api.resend.com/emails", {
          method: "POST",
          headers: { Authorization: `Bearer ${env.RESEND_API_KEY}`, "Content-Type": "application/json", "Idempotency-Key": `form-${rec.id}` },
          body: JSON.stringify(payload)
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok) return { status: "failed", reason: data && (data.message || data.name) || `HTTP ${res.status}` };
        return { status: "sent", id: data.id || null };
      } catch (err) {
        return { status: "failed", reason: String(err && err.message || err) };
      }
    }
    exports.handler = async (event) => {
      if (event.httpMethod !== "POST") return reply(event, 405, { error: "Method not allowed" });
      if ((event.body || "").length > 2e4) return reply(event, 413, { error: "That message is too long." });
      const body = parse(event);
      if (!body) return reply(event, 400, { error: "Bad request" });
      if (clean(body["bot-field"], 200)) return reply(event, 200, { ok: true });
      const form2 = clean(body["form-name"], 40);
      if (!FORMS[form2]) return reply(event, 400, { error: "Unknown form." });
      const fields = {};
      for (const [k, v] of Object.entries(body)) {
        if (k === "form-name" || k === "bot-field" || typeof v !== "string") continue;
        if (!/^[a-z_-]{1,40}$/i.test(k) || Object.keys(fields).length >= 12) continue;
        const val = clean(v, k === "message" || k === "consentText" ? 4e3 : 300);
        if (val) fields[k] = val;
      }
      if (fields.email) fields.email = fields.email.toLowerCase();
      if (form2 === "sms-optin") {
        let d = String(fields.phone || "").replace(/\D/g, "");
        if (d.length === 11 && d[0] === "1") d = d.slice(1);
        if (d.length !== 10) return reply(event, 400, { error: "Please enter a 10-digit US mobile number." });
        if (fields.smsReminders !== "yes" && fields.smsOffers !== "yes") return reply(event, 400, { error: "Check at least one box to choose which texts you'd like." });
        if (fields.email && !EMAIL_RE.test(fields.email)) return reply(event, 400, { error: "That email doesn't look right." });
        fields.phone = "+1" + d;
        const at = new Date().toISOString(), ip = clean(event.headers && (event.headers["cf-connecting-ip"] || event.headers["x-forwarded-for"] || ""), 60);
        const consent = { phone: fields.phone, name: fields.name || null, email: fields.email || null, smsReminders: fields.smsReminders === "yes", smsOffers: fields.smsOffers === "yes", consentText: fields.consentText || null, source: "seasculptclub.com/texts", ip, userAgent: clean(event.headers && (event.headers["user-agent"] || ""), 300), at };
        try { await store(event).setJSON("smsoptin/" + fields.phone, consent); } catch (e) { console.error("Could not save SMS consent:", e && e.message); }
        if (process.env.BREVO_API_KEY) {
          try {
            const attributes = { SMS: fields.phone };
            if (fields.name) attributes.FIRSTNAME = fields.name;
            const bb = { attributes, updateEnabled: true, smsBlacklisted: false };
            if (fields.email) bb.email = fields.email;
            await fetch("https://api.brevo.com/v3/contacts", { method: "POST", headers: { "api-key": process.env.BREVO_API_KEY, "Content-Type": "application/json", accept: "application/json" }, body: JSON.stringify(bb) });
          } catch (e) {}
        }
        delete fields.consentText;
        fields.message = "Text sign-up: " + [fields.smsReminders === "yes" ? "class reminders & booking updates" : "", fields.smsOffers === "yes" ? "offers, new classes & events" : ""].filter(Boolean).join(" + ");
      } else {
        if (!EMAIL_RE.test(fields.email || "")) return reply(event, 400, { error: "Please enter a valid email address." });
        if (form2 === "party-waiver") {
          if (!fields.name || !fields.signature) return reply(event, 400, { error: "Please enter your name and signature." });
          if (fields.cRisk !== "yes" || fields.cHealth !== "yes" || fields.cRelease !== "yes" || fields.cAdult !== "yes") return reply(event, 400, { error: "Please check all the required boxes." });
          const at = new Date().toISOString();
          const ip = clean(event.headers && (event.headers["cf-connecting-ip"] || event.headers["x-forwarded-for"] || ""), 60);
          const ua = clean(event.headers && (event.headers["user-agent"] || ""), 300);
          try { await store(event).setJSON("waivers/" + at + "-" + randomHex(4), { ...fields, waiver: "Liability Waiver & Release, version Dec 18, 2026", page: "seasculptclub.com/sign", ip, userAgent: ua, at }); } catch (e) { console.error("Could not save waiver:", e && e.message); }
          fields.message = `Signed waiver (v. Dec 18, 2026)${fields.party ? " for " + fields.party : ""}. Signature: ${fields.signature}.${fields.minor ? " Signing as parent/guardian for minor: " + fields.minor + "." : " Confirmed 18+."} Photos OK: ${fields.cPhoto === "yes" ? "yes" : "no"}. Signed ${at}.`;
        }
        if (form2 !== "newsletter" && form2 !== "florida-list" && !fields.message) return reply(event, 400, { error: "Please include a message." });
        if (form2 === "florida-list") {
          // Keep Florida subscribers on their own list, apart from the main (NJ) newsletter.
          fields.message = "Florida list signup (Naples / Fort Myers)";
          try { await store(event).setJSON("fllist/" + fields.email, { email: fields.email, at: new Date().toISOString(), source: "seasculptclub.com/florida" }); } catch (e) {}
          if (process.env.BREVO_API_KEY) {
            // Brevo is where emails are sent from: put Florida sign-ups on their own Brevo list ("Sea Sculpt Florida"), created on first use.
            try {
              const H = { "api-key": process.env.BREVO_API_KEY, "Content-Type": "application/json", accept: "application/json" };
              let listId = parseInt(process.env.BREVO_FL_LIST_ID || "0", 10) || 0;
              if (!listId) { try { const c = await store(event).get("config/brevo-fl-list"); listId = parseInt((c && c.id) || "0", 10) || 0; } catch (e) {} }
              if (!listId) {
                const lr = await fetch("https://api.brevo.com/v3/contacts/lists?limit=50&offset=0", { headers: H });
                const ld = await lr.json().catch(() => ({}));
                const hit = (ld.lists || []).find((l) => String(l.name).toLowerCase() === "sea sculpt florida");
                if (hit) listId = hit.id;
                else {
                  const fr = await fetch("https://api.brevo.com/v3/contacts/folders?limit=10&offset=0", { headers: H });
                  const fd = await fr.json().catch(() => ({}));
                  let folderId = fd.folders && fd.folders[0] && fd.folders[0].id;
                  if (!folderId) { const nf = await fetch("https://api.brevo.com/v3/contacts/folders", { method: "POST", headers: H, body: JSON.stringify({ name: "Sea Sculpt" }) }); folderId = (await nf.json().catch(() => ({}))).id; }
                  const cr = await fetch("https://api.brevo.com/v3/contacts/lists", { method: "POST", headers: H, body: JSON.stringify({ name: "Sea Sculpt Florida", folderId }) });
                  listId = (await cr.json().catch(() => ({}))).id || 0;
                }
                if (listId) { try { await store(event).setJSON("config/brevo-fl-list", { id: listId }); } catch (e) {} }
              }
              if (listId) await fetch("https://api.brevo.com/v3/contacts", { method: "POST", headers: H, body: JSON.stringify({ email: fields.email, updateEnabled: true, listIds: [listId] }) });
            } catch (e) { console.error("Brevo Florida list failed", e && e.message); }
          }
          // Not sent to HubSpot on purpose: HubSpot syncs into the main Brevo list, which would mix Florida in with NJ.
        }
      }
      // Spam bot filter (owner asked Dec 18): pretend it went through, keep a copy, but don't email or save it as a message.
      if (form2 === "contact" && looksLikeSpam(fields.name, fields.message)) {
        try { await store(event).setJSON("formspam/" + new Date().toISOString() + "-" + randomHex(4), { fields, at: new Date().toISOString() }); } catch (e) {}
        return reply(event, 200, { ok: true });
      }
      let stockNote = null;
      if (fields.preorder) {
        try {
          const invMod = require_inventory();
          invMod.reset();
          const inv0 = await invMod.compute(event);
          const n0 = invMod.left(inv0, fields.preorder, fields.size);
          if (n0 !== null && n0 <= 0) fields.restock = "yes";
        } catch (e) { console.error("Inventory check failed:", e && e.message); }
      }
      const now = (/* @__PURE__ */ new Date()).toISOString();
      const rec = { id: randomHex(6), form: form2, fields, createdAt: now, page: clean(event.headers && (event.headers.referer || ""), 300) };
      const key = `forms/${now}-${rec.id}`;
      const db = store(event);
      let saved = false;
      try {
        await db.setJSON(key, rec);
        saved = true;
      } catch (err) {
        console.error("Could not save form submission:", err && err.message);
      }
      if (fields.preorder) {
        try {
          const invMod = require_inventory();
          invMod.reset();
          const inv1 = await invMod.compute(event);
          const lines1 = [];
          for (const [k, st] of Object.entries(inv1.stock)) {
            const parts = Object.entries(st.sizes).map(([z, v]) => (z ? z + " " : "") + v.left + (v.waiting ? ` (+${v.waiting} waiting for restock)` : "") + (v.oversold > v.waiting ? ` (OVERSOLD by ${v.oversold - v.waiting})` : ""));
            lines1.push(`${st.name}: ${parts.join(", ")} left`);
          }
          const n1 = invMod.left(inv1, fields.preorder, fields.size);
          rec.stock = { leftForThis: n1, summary: lines1 };
        } catch (e) { console.error("Inventory summary failed:", e && e.message); }
      }
      rec.email = await sendFormEmail(rec, process.env);
      if (saved) {
        try {
          await db.setJSON(key, rec);
        } catch (e) {
        }
      }
      if (!saved && rec.email.status !== "sent") return reply(event, 424, { error: "Your message couldn't be sent. Please email seasculptclub@gmail.com." });
      return reply(event, 200, { ok: true });
    };
    exports._sendFormEmail = sendFormEmail;
  }
});

// cf/src/functions/send-gifts.js
var require_send_gifts = __commonJS({
  "cf/src/functions/send-gifts.js"(exports) {
    var { store } = require_store();
    var { sendDueGifts, isDue } = require_gifts();
    var { sha256, timingSafeEqual, randomBytes } = require_webcrypto();
    async function run(event, now) {
      const db = store(event);
      const { blobs } = await db.list({ prefix: "bookings/" });
      let sent = 0, checked = 0;
      for (const b of blobs) {
        const booking = await db.get(b.key, { type: "json" });
        if (!booking || !Array.isArray(booking.items)) continue;
        const due = booking.items.some((it) => it.kind === "gift" && (it.gifts || []).some((g) => isDue(g, now)));
        if (!due) continue;
        checked++;
        if (await sendDueGifts(booking, process.env, now)) {
          await db.setJSON(b.key, booking);
          sent += booking.items.reduce((n, it) => n + (it.gifts || []).filter((g) => g.status === "sent").length, 0);
        }
      }
      let birthdays = null, milestones = null;
      try { birthdays = await birthdayDigest(db, now); } catch (e) { console.error("birthday digest failed:", e); birthdays = "error"; }
      let bdayGifts = null; try { bdayGifts = await birthdayGifts(db, now); } catch (e) { console.error("birthday gifts failed:", e); bdayGifts = "error"; }
      try { milestones = await milestoneDigest(db, now); } catch (e) { console.error("milestone digest failed:", e); milestones = "error"; }
      return { bookingsWithDueGifts: checked, birthdays, milestones, bdayGifts };
    }
    // Once a day (from 8 AM Eastern), email the owner whose birthday it is. Runs on the hourly gift timer.
    async function birthdayDigest(db, now) {
      const at = now ? new Date(now) : new Date();
      const parts = Object.fromEntries(new Intl.DateTimeFormat("en-US", { timeZone: "America/New_York", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", hourCycle: "h23" }).formatToParts(at).map((x) => [x.type, x.value]));
      const today = parts.year + "-" + parts.month + "-" + parts.day, hour = +parts.hour;
      if (hour < 8) return "before 8am";
      const mark = "bdaymail/" + today;
      if (await db.get(mark, { type: "json" })) return "already sent";
      const y = +parts.year, leap = (y % 4 === 0 && y % 100 !== 0) || y % 400 === 0;
      const mmdd = parts.month + "-" + parts.day;
      const people = [];
      const { blobs } = await db.list({ prefix: "users/" });
      for (const b of blobs) {
        const u = await db.get(b.key, { type: "json" });
        if (!u || !/^\d{4}-\d{2}-\d{2}$/.test(String(u.birthday || ""))) continue;
        const bd = u.birthday.slice(5);
        if (bd === mmdd || (!leap && bd === "02-29" && mmdd === "02-28")) people.push({ name: u.name || u.email, email: u.email, phone: u.phone || "", age: y - +u.birthday.slice(0, 4) });
      }
      if (!people.length) { await db.setJSON(mark, { at: at.toISOString(), count: 0 }); return "none today"; }
      if (!(await db.setJSON(mark, { at: at.toISOString(), count: people.length, sending: true }, { onlyIfNew: true })).modified) return "already sent";
      const nice = new Date(today + "T12:00:00Z").toLocaleDateString("en-US", { weekday: "long", month: "long", day: "numeric", timeZone: "UTC" });
      const esc = (v) => String(v == null ? "" : v).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);
      const lines = people.map((p) => `${p.name} (turning ${p.age}) \u00B7 ${p.email}${p.phone ? " \u00B7 " + p.phone : ""}`);
      const html = `<div style="font-family:Georgia,serif;color:#12314F;max-width:560px"><h2 style="font-weight:400">\uD83C\uDF82 Birthday${people.length > 1 ? "s" : ""} today, ${esc(nice)}</h2>` +
        people.map((p) => `<p style="margin:0 0 12px"><strong>${esc(p.name)}</strong> is turning ${esc(p.age)}<br><a href="mailto:${esc(p.email)}">${esc(p.email)}</a>${p.phone ? " \u00B7 " + esc(p.phone) : ""}</p>`).join("") +
        `<p style="color:#4A6683;font-size:14px">They'll see a happy birthday message when they open My Account today. A quick text or a birthday treat goes a long way.</p><p style="color:#6b7f93;font-size:12px">Sent from seasculptclub.com</p></div>`;
      const payload = {
        from: process.env.BOOKING_EMAIL_FROM || "Sea Sculpt Club <bookings@seasculptclub.com>",
        to: [process.env.FORMS_EMAIL_TO || "seasculptclub@gmail.com"],
        subject: people.length === 1 ? `\uD83C\uDF82 It's ${people[0].name}'s birthday today` : `\uD83C\uDF82 ${people.length} birthdays today`,
        text: `Birthdays today, ${nice}:\n\n` + lines.join("\n") + "\n\nThey'll see a happy birthday message on My Account today.",
        html
      };
      try {
        const res = await fetch("https://api.resend.com/emails", { method: "POST", headers: { Authorization: `Bearer ${process.env.RESEND_API_KEY}`, "Content-Type": "application/json", "Idempotency-Key": "bday-" + today }, body: JSON.stringify(payload) });
        if (!res.ok) throw new Error("HTTP " + res.status);
        await db.setJSON(mark, { at: at.toISOString(), count: people.length, sent: true });
        return "sent " + people.length;
      } catch (e) {
        await db.delete(mark);
        return "send failed, will retry next hour";
      }
    }
    // Birthday gifts (owner asked Dec 28): on each customer's birthday (from 9 AM Eastern) email them a personal
    // $5-off code for one class or event (not merch), good for 30 days, their email only. Once per person per year.
    var MANUAL_BIRTHDAYS = [{ email: "j.colucci92@gmail.com", name: "Justine Colucci", mmdd: "01-12", code: "SSC-BDAY-JUST" }];
    async function birthdayGifts(db, now) {
      const at = now ? new Date(now) : new Date();
      const parts = Object.fromEntries(new Intl.DateTimeFormat("en-US", { timeZone: "America/New_York", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", hourCycle: "h23" }).formatToParts(at).map((x) => [x.type, x.value]));
      const today = parts.year + "-" + parts.month + "-" + parts.day;
      if (+parts.hour < 9) return "before 9am";
      if (await db.get("bdaygifts/" + today, { type: "json" })) return "already done";
      const y = +parts.year, leap = (y % 4 === 0 && y % 100 !== 0) || y % 400 === 0, mmdd = parts.month + "-" + parts.day;
      const isToday = (bd) => bd === mmdd || (!leap && bd === "02-29" && mmdd === "02-28");
      const people = {};
      for (const row of await db.getAll("users/")) {
        const u = row.value;
        if (!u || !u.email || !/^\d{4}-\d{2}-\d{2}$/.test(String(u.birthday || ""))) continue;
        if (u.comms && u.comms.email === false) continue;
        if (isToday(u.birthday.slice(5))) people[String(u.email).toLowerCase()] = { email: String(u.email).toLowerCase(), name: u.name || "" };
      }
      for (const m of MANUAL_BIRTHDAYS) if (isToday(m.mmdd)) people[m.email] = { ...(people[m.email] || {}), email: m.email, name: (people[m.email] && people[m.email].name) || m.name, code: m.code };
      const d30 = new Date(Date.parse(today + "T12:00:00Z") + 30 * 864e5).toISOString().slice(0, 10);
      const expiresAt = new Date(d30 + "T23:59:59.999-05:00").toISOString();
      const endsNice = new Date(d30 + "T12:00:00Z").toLocaleDateString("en-US", { weekday: "long", month: "long", day: "numeric", timeZone: "UTC" });
      const esc = (v) => String(v == null ? "" : v).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);
      const A = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
      const mk = () => { const b = randomBytes(8); let t = ""; for (let i = 0; i < 8; i++) t += A[b[i] % A.length]; return "SSC-" + t.slice(0, 4) + "-" + t.slice(4); };
      let sent = 0, failed = 0;
      for (const p of Object.values(people)) {
        const mark = "bdaygift/" + y + "/" + p.email;
        const prev = await db.get(mark, { type: "json" });
        if (prev && prev.sent) continue;
        const code = (prev && prev.code) || p.code || mk();
        const first = String(p.name || "").trim().split(/\s+/)[0] || "there";
        const existing = await db.get("giftcodes/" + code, { type: "json" });
        const rec = { code, kind: "pack", credits: 1, creditValue: 500, maxPerBooking: 1, onlyFor: null, uses: (existing && existing.uses) || [], holds: (existing && existing.holds) || {}, expiring: { n: 1, expiresAt }, ownerEmail: p.email, toName: p.name || "", toEmail: p.email, fromName: "Sea Sculpt Club", fromEmail: "", purchaseRef: null, purchaseBookingId: null, giftName: `Happy Birthday${first !== "there" ? ", " + first : ""}! $5 off a class or event`, createdAt: (existing && existing.createdAt) || at.toISOString(), compedByOwner: true, birthday: true };
        await db.setJSON("giftcodes/" + code, rec);
        await db.setJSON(mark, { code, at: at.toISOString(), sending: true });
        const site = process.env.SITE_URL || "https://seasculptclub.com";
        const html = `<div style="font-family:Georgia,serif;color:#12314F;max-width:560px;margin:0 auto;padding:8px 4px">` +
          `<h1 style="font-weight:400;font-size:30px;margin:0 0 12px">Happy birthday, ${esc(first)}! \uD83C\uDF82</h1>` +
          `<p style="font-size:16px;line-height:1.6">From all of us at Sea Sculpt Club, we hope your day is as sunny as a morning on the beach. To celebrate you, here's a little birthday gift:</p>` +
          `<div style="background:#FFF9BE;border-radius:16px;padding:20px;text-align:center;margin:18px 0"><div style="font-family:Arial,sans-serif;font-size:13px;letter-spacing:.14em;text-transform:uppercase;color:#3D6789">$5 off a class or event</div>` +
          `<div style="font-family:Arial,sans-serif;font-size:26px;font-weight:bold;letter-spacing:.08em;margin:8px 0;color:#12305A">${esc(code)}</div>` +
          `<div style="font-family:Arial,sans-serif;font-size:13px;color:#4A6683">Good through ${esc(endsNice)} \u00B7 one use</div></div>` +
          `<p style="font-size:15px;line-height:1.6">Add any class or event to your cart, then tap \"Have a promo code, eGift or class pack code?\" at checkout and enter your code, using this email address (${esc(p.email)}). Merch isn't included.</p>` +
          `<p style="text-align:center;margin:24px 0"><a href="${site}/classes" style="background:#12305A;color:#fff;text-decoration:none;border-radius:999px;padding:14px 28px;font-family:Arial,sans-serif;font-size:13px;letter-spacing:.14em;text-transform:uppercase">Book a class</a></p>` +
          `<p style="font-size:15px;line-height:1.6">Have the best birthday!<br>Amanda &amp; the Sea Sculpt Club team \uD83D\uDC99</p></div>`;
        const text = `Happy birthday, ${first}! \uD83C\uDF82\n\nTo celebrate you, here's $5 off a Sea Sculpt class or event.\n\nYour code: ${code}\nGood through ${endsNice}, one use.\n\nAdd a class or event to your cart, then tap "Have a promo code, eGift or class pack code?" at checkout and enter your code, using this email address (${p.email}). Merch isn't included.\n\nBook: ${site}/classes\n\nHave the best birthday!\nAmanda & the Sea Sculpt Club team`;
        try {
          const res = await fetch("https://api.resend.com/emails", { method: "POST", headers: { Authorization: `Bearer ${process.env.RESEND_API_KEY}`, "Content-Type": "application/json", "Idempotency-Key": "bdaygift-" + y + "-" + p.email }, body: JSON.stringify({ from: process.env.BOOKING_EMAIL_FROM || "Sea Sculpt Club <bookings@seasculptclub.com>", to: [p.email], reply_to: process.env.FORMS_EMAIL_TO || "seasculptclub@gmail.com", subject: `Happy birthday, ${first}! A little gift from Sea Sculpt \uD83C\uDF82`, text, html }) });
          if (!res.ok) throw new Error("HTTP " + res.status);
          await db.setJSON(mark, { code, at: at.toISOString(), sent: true, expiresAt });
          sent++;
        } catch (e) { failed++; await db.setJSON(mark, { code, at: at.toISOString(), sent: false, error: String(e && e.message) }); }
      }
      if (!failed) await db.setJSON("bdaygifts/" + today, { at: at.toISOString(), sent });
      return `sent ${sent}${failed ? ", failed " + failed + " (will retry)" : ""}`;
    }
    exports._birthdayGifts = birthdayGifts;
    // Once a day (from 8 AM Eastern): who just reached 10, 50 or 100 classes? Email the owner once per person per milestone.
    var MILESTONES = [10, 50, 100];
    async function milestoneDigest(db, now) {
      const at = now ? new Date(now) : new Date();
      const parts = Object.fromEntries(new Intl.DateTimeFormat("en-US", { timeZone: "America/New_York", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", hourCycle: "h23" }).formatToParts(at).map((x) => [x.type, x.value]));
      const today = parts.year + "-" + parts.month + "-" + parts.day;
      if (+parts.hour < 8) return "before 8am";
      if (await db.get("milestonecheck/" + today, { type: "json" })) return "already checked";
      // Classes done per customer email: past class bookings they made that weren't cancelled (same rule as My Account).
      const done = {}, names = {};
      const { blobs } = await db.list({ prefix: "bookings/" });
      for (const b of blobs) {
        const r = await db.get(b.key, { type: "json" });
        if (!r || r.status !== "paid" || r.livemode === false) continue;
        const email = String(r.purchaser && r.purchaser.email || "").trim().toLowerCase();
        if (!email || email === "seasculptclub@gmail.com") continue;
        for (const it of r.items || []) {
          if (it.cancelled || !it.date || it.kind === "gift" || it.kind === "pack") continue;
          if (it.date >= today) continue;
          done[email] = (done[email] || 0) + 1;
          names[email] = (r.purchaser && r.purchaser.name) || email;
        }
      }
      const hits = [];
      for (const email of Object.keys(done)) {
        for (const m of MILESTONES) {
          if (done[email] < m) continue;
          const key = "milestones/" + m + "/" + email;
          if ((await db.setJSON(key, { email, name: names[email], milestone: m, count: done[email], at: at.toISOString() }, { onlyIfNew: true })).modified) hits.push({ email, name: names[email], m, count: done[email], key });
        }
      }
      await db.setJSON("milestonecheck/" + today, { at: at.toISOString(), hits: hits.length });
      if (!hits.length) return "none today";
      const esc = (v) => String(v == null ? "" : v).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);
      const html = `<div style="font-family:Georgia,serif;color:#12314F;max-width:560px"><h2 style="font-weight:400">\uD83C\uDF89 Class milestone${hits.length > 1 ? "s" : ""}</h2>` +
        hits.map((h) => `<p style="margin:0 0 12px"><strong>${esc(h.name)}</strong> just reached <strong>${h.m} classes</strong><br><a href="mailto:${esc(h.email)}">${esc(h.email)}</a></p>`).join("") +
        `<p style="color:#4A6683;font-size:14px">They'll see a congrats message on My Account. A shout-out or a little reward would make their day.</p><p style="color:#6b7f93;font-size:12px">Sent from seasculptclub.com</p></div>`;
      const payload = {
        from: process.env.BOOKING_EMAIL_FROM || "Sea Sculpt Club <bookings@seasculptclub.com>",
        to: [process.env.FORMS_EMAIL_TO || "seasculptclub@gmail.com"],
        subject: hits.length === 1 ? `\uD83C\uDF89 ${hits[0].name} just reached ${hits[0].m} classes` : `\uD83C\uDF89 ${hits.length} class milestones`,
        text: hits.map((h) => `${h.name} (${h.email}) just reached ${h.m} classes.`).join("\n"),
        html
      };
      try {
        const res = await fetch("https://api.resend.com/emails", { method: "POST", headers: { Authorization: `Bearer ${process.env.RESEND_API_KEY}`, "Content-Type": "application/json", "Idempotency-Key": "milestones-" + today }, body: JSON.stringify(payload) });
        if (!res.ok) throw new Error("HTTP " + res.status);
        return "sent " + hits.length;
      } catch (e) {
        for (const h of hits) await db.delete(h.key);
        await db.delete("milestonecheck/" + today);
        return "send failed, will retry next hour";
      }
    }
    async function authorized(event) {
      const expected = (process.env.CRON_SECRET || "").trim();
      if (expected.length < 16) return false;
      const given = String(event.headers && event.headers["x-cron-secret"] || "");
      return timingSafeEqual(await sha256(given), await sha256(expected));
    }
    exports.handler = async (event) => {
      if (!await authorized(event)) return { statusCode: 401, headers: { "Content-Type": "application/json" }, body: JSON.stringify({ error: "Not allowed" }) };
      try {
        const r = await run(event);
        return { statusCode: 200, body: JSON.stringify(r) };
      } catch (err) {
        console.error("send-gifts failed:", err);
        return { statusCode: 500, body: JSON.stringify({ error: "send-gifts failed" }) };
      }
    };
    exports._run = run;
  }
});

// cf/src/functions/gift-code.js
var require_gift_code = __commonJS({
  "cf/src/functions/gift-code.js"(exports) {
    var { store } = require_store();
    var { lookup, emptyReason, expiringLeft, creditValueOf } = require_giftcodes();
    var { sha256, toHex } = require_webcrypto();
    var { CATALOG } = require_catalog();
    var MAX_FAILS = 20;
    var WINDOW_MS = 15 * 60 * 1e3;
    var json = (statusCode, body) => ({ statusCode, headers: { "Content-Type": "application/json", "Cache-Control": "no-store" }, body: JSON.stringify(body) });
    async function limiter(event, db) {
      const h = event.headers || {};
      const ip = String(h["cf-connecting-ip"] || h["x-forwarded-for"] || "unknown").split(",")[0].trim();
      const key = "giftcheck/" + toHex(await sha256(ip)).slice(0, 24);
      const now = Date.now();
      let rec = await db.get(key) || { count: 0, first: now };
      if (now - rec.first > WINDOW_MS) rec = { count: 0, first: now };
      return { key, rec, blocked: rec.count >= MAX_FAILS };
    }
    exports.handler = async (event) => {
      if (event.httpMethod !== "POST") return json(405, { error: "Method not allowed" });
      let body;
      try {
        body = JSON.parse(event.body || "{}");
      } catch (e) {
        return json(400, { error: "Bad request" });
      }
      const db = store(event);
      const lim = await limiter(event, db);
      if (lim.blocked) return json(429, { error: "Too many tries. Please wait 15 minutes, or email seasculptclub@gmail.com." });
      const r = await lookup(db, body.code, body.email);
      if (r.error) {
        if (!r.code) {
          lim.rec.count += 1;
          await db.setJSON(lim.key, lim.rec);
        }
        return json(r.code ? 403 : 404, { error: r.error });
      }
      if (r.usable < 1) return json(409, { error: emptyReason(r.rec), code: r.code, creditsLeft: 0, credits: r.rec.credits });
      return json(200, {
        ok: true,
        code: r.code,
        kind: r.rec.kind || "gift",
        creditsLeft: r.available,
        usableNow: r.usable,
        credits: r.rec.credits,
        perBooking: r.rec.maxPerBooking || null,
        onlyFor: r.rec.onlyFor || null,
        creditValue: creditValueOf(r.rec),
        onlyForNames: r.rec.onlyFor ? r.rec.onlyFor.map((id) => CATALOG[id] ? CATALOG[id].className : id) : null,
        expiring: expiringLeft(r.rec)
      });
    };
  }
});

// cf/src/cloudflare/api.js
var createCheckout = __toESM(require_create_checkout());
var stripeWebhook = __toESM(require_stripe_webhook());
var adminBookings = __toESM(require_admin_bookings());
var getPosts = __toESM(require_get_posts());
var form = __toESM(require_form());
var sendGifts = __toESM(require_send_gifts());
var giftCode = __toESM(require_gift_code());
var paypal = __toESM(require_paypal());

// cf/src/lib/loyalty.js: every 5th class booked earns a free friend pass (a one-class code) and 10% off one merch order.
var require_loyalty = __commonJS({
  "cf/src/lib/loyalty.js"(exports) {
    var { store } = require_store();
    var EVERY = 5, MERCH_PCT = 10;
    function code8() {
      const A = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789", b = new Uint8Array(8);
      crypto.getRandomValues(b);
      let s = "";
      for (let i = 0; i < 8; i++) s += A[b[i] % A.length];
      return `SSC-${s.slice(0, 4)}-${s.slice(4)}`;
    }
    var lkey = (email) => "loyalty/" + String(email || "").trim().toLowerCase();
    async function countClasses(db, email) {
      const who = String(email || "").trim().toLowerCase();
      let n = 0;
      if (!who) return 0;
      for (const { value: r } of await db.getAll("bookings/")) {
        if (!r || r.livemode === false || r.status !== "paid" || r.source === "test") continue;
        if (String(r.purchaser && r.purchaser.email || "").trim().toLowerCase() !== who) continue;
        for (const it of r.items || []) if (it.kind === "class" && !it.cancelled) n += 1;
      }
      return n;
    }
    // Makes sure every reward earned so far exists (safe to call any number of times).
    async function ensure(db, email, name) {
      const who = String(email || "").trim().toLowerCase();
      if (!who) return null;
      const count = await countClasses(db, who);
      let rec = await db.get(lkey(who)) || { email: who, rewards: [], merchUsed: [] };
      rec.rewards = rec.rewards || []; rec.merchUsed = rec.merchUsed || [];
      let changed = false;
      for (let m = EVERY; m <= count; m += EVERY) {
        if (rec.rewards.some((r) => r.milestone === m)) continue;
        const code = code8();
        await db.setJSON("giftcodes/" + code, {
          code, kind: "pack", loyalty: true, credits: 1, creditValue: 3500, uses: [], holds: {}, maxPerBooking: 1, ownerEmail: null, expiring: null,
          toName: name || "", toEmail: who, fromName: "Sea Sculpt Club", fromEmail: "", purchaseRef: null, purchaseBookingId: null,
          giftName: `Free friend pass (your ${m}th-class reward)`, createdAt: (/* @__PURE__ */ new Date()).toISOString()
        }, { onlyIfNew: true });
        rec.rewards.push({ milestone: m, code, at: (/* @__PURE__ */ new Date()).toISOString() });
        changed = true;
      }
      if (changed) await db.setJSON(lkey(who), rec);
      return { count, rec };
    }
    async function status(db, email, name) {
      const e = await ensure(db, email, name);
      if (!e) return null;
      const { count, rec } = e;
      const passes = [];
      for (const r of rec.rewards) {
        const g = await db.get("giftcodes/" + r.code);
        const used = g ? (g.uses || []).reduce((n, u) => n + (u.n || 0), 0) : 0;
        passes.push({ milestone: r.milestone, code: r.code, used: used >= 1 });
      }
      const merchLeft = Math.max(0, rec.rewards.length - rec.merchUsed.length);
      return { every: EVERY, merchPct: MERCH_PCT, count, toNext: EVERY - count % EVERY, progress: count % EVERY, passes, merchLeft };
    }
    async function useMerch(db, email, ref) {
      const who = String(email || "").trim().toLowerCase();
      const rec = await db.get(lkey(who));
      if (!rec) return;
      rec.merchUsed = [...rec.merchUsed || [], { ref: ref || null, at: (/* @__PURE__ */ new Date()).toISOString() }];
      await db.setJSON(lkey(who), rec);
    }
    // After a paid booking: record a merch reward that was used, and issue any new friend pass.
    async function afterBooking(db, booking) {
      try {
        const email = booking && booking.purchaser && booking.purchaser.email;
        if (!email || booking.livemode === false) return;
        if (booking.memberMerch) await useMerch(db, email, booking.ref);
        await ensure(db, email, booking.purchaser.name);
      } catch (e) { console.error("Loyalty update failed:", e && e.message); }
    }
    exports.EVERY = EVERY; exports.MERCH_PCT = MERCH_PCT; exports.status = status; exports.ensure = ensure; exports.afterBooking = afterBooking;
    exports.handler = async (event) => {
      const H = { "Content-Type": "application/json", "Cache-Control": "no-store" };
      const db = store(event);
      const acct = await accountForRequest(db, event);
      if (!acct) return { statusCode: 401, headers: H, body: JSON.stringify({ error: "Please sign in." }) };
      const st = await status(db, acct.email, acct.user && acct.user.name);
      return { statusCode: 200, headers: H, body: JSON.stringify(st) };
    };
  }
});
var loyalty = require_loyalty();

// cf/src/lib/inventory.js: merch stock on hand (what was bought) minus paid clip sales and merch preorders.
var require_inventory = __commonJS({
  "cf/src/lib/inventory.js"(exports, module) {
    var { store } = require_store();
    // What was bought (Dec 2, 2026). The 6 butter yellow sets are sold as a set or as a separate top / bottom,
    // so the top and the bottom are counted on their own.
    var STOCK = {
      "mockneck": { name: "Sea Sculpt Signature Mock Neck", sizes: { S: 2, M: 2, L: 2, XL: 1 } },
      "yellow-top": { name: "Butter Yellow Sweatshirt (from the 6 sets)", sizes: { S: 2, M: 2, L: 2 } },
      "yellow-bottom": { name: "Butter Yellow Sweatpants (from the 6 sets)", sizes: { S: 2, M: 2, L: 2 } },
      "clip-butter": { name: "Butter Yellow Claw Clip", sizes: { "": 10 } },
      "clip-blue": { name: "Beachy Blue Claw Clip", sizes: { "": 10 } }
    };
    // Kept by Amanda, not for sale (Jan 1, 2027): one small mock neck and one small yellow set (top + bottom).
    var KEPT = { "mockneck": { S: 1 }, "yellow-top": { S: 1 }, "yellow-bottom": { S: 1 } };
    // What each website product takes from stock.
    var PRODUCTS = {
      "Sea Sculpt Signature Mock Neck": { key: "mockneck", uses: ["mockneck"] },
      "Butter Yellow Sweatsuit Set": { key: "set-yellow", uses: ["yellow-top", "yellow-bottom"] },
      "Butter Yellow Sweatshirt": { key: "sweatshirt-yellow", uses: ["yellow-top"] },
      "Butter Yellow Sweatpants": { key: "sweatpants-yellow", uses: ["yellow-bottom"] },
      "merch-clip-butter": { key: "merch-clip-butter", label: "Butter Yellow Claw Clip", uses: ["clip-butter"] },
      "Butter Yellow Claw Clip": { key: "merch-clip-butter", label: "Butter Yellow Claw Clip", uses: ["clip-butter"], alias: true },
      "Sea Sculpt Blue Claw Clip": { key: "merch-clip-blue", label: "Beachy Blue Claw Clip", uses: ["clip-blue"], alias: true },
      "Beachy Blue Claw Clip": { key: "merch-clip-blue", label: "Beachy Blue Claw Clip", uses: ["clip-blue"], alias: true },
      "merch-clip-blue": { key: "merch-clip-blue", label: "Beachy Blue Claw Clip", uses: ["clip-blue"] }
    };
    // Size-specific ids used by in-person sales (e.g. merch-mockneck-M).
    for (const [k, name, uses, sizes] of [["mockneck", "Sea Sculpt Signature Mock Neck", ["mockneck"], ["S", "M", "L", "XL"]], ["set-yellow", "Butter Yellow Sweatsuit Set", ["yellow-top", "yellow-bottom"], ["S", "M", "L"]], ["sweatshirt-yellow", "Butter Yellow Sweatshirt", ["yellow-top"], ["S", "M", "L"]], ["sweatpants-yellow", "Butter Yellow Sweatpants", ["yellow-bottom"], ["S", "M", "L"]]])
      for (const z of sizes) PRODUCTS[`merch-${k}-${z}`] = { key: k, label: name, uses, size: z, alias: true };
    var OWNER = /^(seasculptclub@gmail\.com|info@seasculptclub\.com)$/i;
    var cache = null;
    async function compute(event) {
      if (cache && Date.now() - cache.at < 2e4) return cache.value;
      const db = store(event);
      const used = {};
      for (const k of Object.keys(STOCK)) { used[k] = {}; for (const z of Object.keys(STOCK[k].sizes)) used[k][z] = { sold: 0, preordered: 0 }; }
      const add = (product, size, n, field) => {
        const p = PRODUCTS[product];
        if (!p) return;
        for (const k of p.uses) {
          const z = Object.prototype.hasOwnProperty.call(STOCK[k].sizes, "") ? "" : String(p.size || size || "").toUpperCase();
          if (!used[k][z]) used[k][z] = { sold: 0, preordered: 0, notStocked: true };
          used[k][z][field] += n;
        }
      };
      const sales = [], preorders = [];
      for (const { value: r } of await db.getAll("bookings/")) {
        if (!r || r.livemode === false || r.status !== "paid") continue;
        if (OWNER.test(String(r.purchaser && r.purchaser.email || ""))) continue;
        for (const it of r.items || []) {
          if (it.kind !== "merch" || it.cancelled) continue;
          const n = Math.max(1, +it.spots || +it.qty || 1);
          add(it.catalogId, "", n, "sold");
          sales.push({ product: it.catalogId, qty: n, amount: (it.unitAmount || 0) * n, at: r.paidAt || r.createdAt });
        }
      }
      for (const { value: f } of await db.getAll("forms/")) {
        const x = f && f.fields;
        if (!x || !x.preorder || OWNER.test(String(x.email || ""))) continue;
        const n = Math.max(1, parseInt(x.quantity, 10) || 1);
        add(x.preorder, x.size, n, "preordered");
        preorders.push({ product: x.preorder, size: x.size || "", qty: n, at: f.createdAt });
      }
      const stock = {};
      for (const k of Object.keys(STOCK)) {
        stock[k] = { name: STOCK[k].name, sizes: {} };
        for (const z of Object.keys(used[k])) {
          const start = STOCK[k].sizes[z] || 0, u = used[k][z];
          const kept = KEPT[k] && KEPT[k][z] || 0, avail = start - kept;
          const over = Math.max(0, u.sold + u.preordered - avail);
          stock[k].sizes[z] = { start, kept, sold: u.sold, preordered: u.preordered, left: Math.max(0, avail - u.sold - u.preordered), oversold: over, waiting: Math.min(over, u.preordered) };
        }
      }
      // What each website product has left, per size (a set has as many as the scarcer of top / bottom).
      const products = {};
      for (const [name, p] of Object.entries(PRODUCTS)) {
        if (p.alias) continue;
        const sizes = {};
        const zs = Object.keys(STOCK[p.uses[0]].sizes);
        for (const z of zs) sizes[z] = Math.min(...p.uses.map((k) => (stock[k].sizes[z] || { left: 0 }).left));
        products[p.key] = { name: p.label || name, sizes };
      }
      const value = { updatedAt: new Date().toISOString(), products, stock, counts: { sales: sales.length, preorders: preorders.length } };
      cache = { at: Date.now(), value };
      return value;
    }
    function left(inv, product, size) {
      const p = PRODUCTS[product];
      if (!p) return null;
      const pr = inv.products[p.key];
      const z = Object.prototype.hasOwnProperty.call(pr.sizes, "") ? "" : String(p.size || size || "").toUpperCase();
      return Object.prototype.hasOwnProperty.call(pr.sizes, z) ? pr.sizes[z] : 0;
    }
    function reset() { cache = null; }
    // What was paid (from the vendor invoices). Shipping on the Sodalemons order ($146.38) is split by price.
    var PURCHASES = [
      { what: "Claw clips (10 yellow, 10 blue)", vendor: "Teach and Charm", date: "2026-11-11", qty: 20, items: 18000, shipping: 0, resale: true },
      { what: "Signature Mock Necks (S2 M2 L2 XL1)", vendor: "Sodalemons", date: "2026-12-01", qty: 7, items: 12964, shipping: 4323, resale: true },
      { what: "Butter Yellow sets (S2 M2 L2)", vendor: "Sodalemons", date: "2026-12-01", qty: 6, items: 23142, shipping: 7717, resale: true },
      { what: "Other items on the same order (headband + 2 workout sets)", vendor: "Sodalemons", date: "2026-12-01", qty: 3, items: 7792, shipping: 2598, resale: false }
    ];
    // Website listings: price and cost per unit (cents).
    var LISTINGS = [
      { key: "mockneck", product: "Sea Sculpt Signature Mock Neck", price: 6500, cost: 2470, status: "Preorder" },
      { key: "set-yellow", product: "Butter Yellow Sweatsuit Set", price: 10000, cost: 5143, status: "Preorder" },
      { key: "sweatshirt-yellow", product: "Butter Yellow Sweatshirt", price: 6000, cost: 2572, status: "Preorder" },
      { key: "sweatpants-yellow", product: "Butter Yellow Sweatpants", price: 5000, cost: 2572, status: "Preorder" },
      { key: "merch-clip-butter", product: "Butter Yellow Claw Clip", price: 1700, cost: 900, status: "For sale" },
      { key: "merch-clip-blue", product: "Beachy Blue Claw Clip", price: 1700, cost: 900, status: "For sale" }
    ];
    // Admin only (behind the bookings PIN/password): who bought and preordered what, plus costs.
    async function adminView(event) {
      reset();
      const inv = await compute(event);
      const db = store(event);
      const nameOf = { "merch-clip-butter": "Butter Yellow Claw Clip", "merch-clip-blue": "Beachy Blue Claw Clip" };
      for (const [id, p] of Object.entries(PRODUCTS)) if (p.size) nameOf[id] = `${p.label} (${p.size})`;
      const keyOf = {};
      for (const [name, p] of Object.entries(PRODUCTS)) keyOf[name] = p.key;
      const orders = [];
      for (const { value: r } of await db.getAll("bookings/")) {
        if (!r || r.livemode === false || r.status !== "paid") continue;
        const owner = OWNER.test(String(r.purchaser && r.purchaser.email || ""));
        const dl = r.intake && r.intake.delivery || {};
        for (const it of r.items || []) {
          if (it.kind !== "merch") continue;
          const n = Math.max(1, +it.spots || +it.qty || 1);
          orders.push({ at: r.paidAt || r.createdAt, ref: r.ref || "", name: r.purchaser && r.purchaser.name || "", email: r.purchaser && r.purchaser.email || "", phone: r.purchaser && r.purchaser.phone || "",
            key: (PRODUCTS[it.catalogId] && PRODUCTS[it.catalogId].key) || it.catalogId, product: nameOf[it.catalogId] || it.className, qty: n, amount: Math.round((it.unitAmount || 0) * n * (r.memberMerch ? 1 - (r.memberMerch.pct || 0) / 100 : 1)), reward: !!r.memberMerch, delivery: r.channel === "in-person" || dl.method === "in-person" ? "Sold in person" : dl.method === "ship" ? "Ship" + (dl.address ? " to " + [dl.address.city, dl.address.state].filter(Boolean).join(", ") : "") : "Pick up at class",
            shipTo: dl.method === "ship" && dl.address || null, billingSame: dl.billingSame, billTo: dl.method === "ship" && dl.billing || null,
            cancelled: !!it.cancelled, test: owner });
        }
      }
      const preorders = [];
      for (const { value: f } of await db.getAll("forms/")) {
        const x = f && f.fields;
        if (!x || !x.preorder) continue;
        preorders.push({ at: f.createdAt, name: x.name || "", email: x.email || "", phone: x.phone || "", product: x.preorder, key: keyOf[x.preorder] || null, size: x.size || "", qty: Math.max(1, parseInt(x.quantity, 10) || 1), restock: x.restock === "yes", test: OWNER.test(String(x.email || "")), tracked: !!PRODUCTS[x.preorder] });
      }
      orders.sort((a2, b2) => String(b2.at).localeCompare(String(a2.at)));
      preorders.sort((a2, b2) => String(b2.at).localeCompare(String(a2.at)));
      return { updatedAt: inv.updatedAt, stock: inv.stock, products: inv.products, purchases: PURCHASES, listings: LISTINGS, orders, preorders, sheetUrl: "https://claude.ai/artifact/Y2abA7vk8GbMRkZcQUnaDz" };
    }
    exports.adminView = adminView;
    exports.STOCK = STOCK; exports.PRODUCTS = PRODUCTS; exports.compute = compute; exports.left = left; exports.reset = reset;
    exports.handler = async (event) => {
      if (event.httpMethod !== "GET") return { statusCode: 405, headers: { "Content-Type": "application/json" }, body: JSON.stringify({ error: "Method not allowed" }) };
      if (q(event).t) reset();
      const inv = await compute(event);
      const pub = { updatedAt: inv.updatedAt, products: inv.products };
      return { statusCode: 200, headers: { "Content-Type": "application/json", "Cache-Control": "public, max-age=20" }, body: JSON.stringify(q(event).full ? inv : pub) };
    };
    function q(event) { return event.queryStringParameters || {}; }
  }
});
var inventory = require_inventory();
// Speed check for the site monitor: times the database work behind checkout (no customer data returned).
async function healthHandler(event) {
  const db = require_store().store(event);
  const t = {};
  const time = async (k, fn) => { const s = Date.now(); let n = null; try { n = await fn(); } catch (e) { t[k + "Error"] = String(e && e.message || e).slice(0, 120); } t[k + "Ms"] = Date.now() - s; return n; };
  const rows = await time("bookingsRead", () => db.getAll("bookings/"));
  await time("stockCheck", async () => { require_inventory().reset(); await require_inventory().compute(event); });
  await time("loyaltyCheck", () => require_loyalty().status(db, "site-monitor@seasculptclub.com", ""));
  return { statusCode: 200, headers: { "Content-Type": "application/json", "Cache-Control": "no-store" }, body: JSON.stringify({ ok: !Object.keys(t).some((k) => k.endsWith("Error")), bookings: rows ? rows.length : null, ...t, at: new Date().toISOString() }) };
}
var HANDLERS = {
  "health": healthHandler,
  "create-checkout": createCheckout.handler,
  "stripe-webhook": stripeWebhook.handler,
  "admin-bookings": adminBookings.handler,
  "get-posts": getPosts.handler,
  "form": form.handler,
  "send-gifts": sendGifts.handler,
  "gift-code": giftCode.handler,
  "paypal-config": paypal.config,
  "paypal-capture": paypal.capture,
  "paypal-cancel": paypal.cancel,
  "paypal-webhook": paypal.webhook,
  "inventory": inventory.handler,
  "loyalty": loyalty.handler
};
function useEnv(env) {
  if (!globalThis.process) globalThis.process = { env: {} };
  if (!globalThis.process.env) globalThis.process.env = {};
  for (const [k, v] of Object.entries(env || {})) if (typeof v === "string") globalThis.process.env[k] = v;
  globalThis.__SSC_DB = env && env.DB;
}
async function onRequest(context) {
  const { request, env, params } = context;
  const name = [].concat(params.path || []).join("/");
  const handler8 = HANDLERS[name];
  if (!handler8) return new Response(JSON.stringify({ error: "Not found" }), { status: 404, headers: { "Content-Type": "application/json" } });
  useEnv(env);
  const url = new URL(request.url);
  const headers = {};
  request.headers.forEach((v, k) => {
    headers[k.toLowerCase()] = v;
  });
  const event = {
    httpMethod: request.method,
    headers,
    queryStringParameters: Object.fromEntries(url.searchParams),
    body: request.method === "GET" || request.method === "HEAD" ? "" : await request.text(),
    isBase64Encoded: false,
    path: url.pathname,
    db: env && env.DB,
    waitUntil: context.waitUntil ? (p) => context.waitUntil(p) : null
  };
  try {
    const hr = Math.floor(Date.now() / 36e5);
    if (globalThis.__sscBdayHr !== hr && name !== "stripe-webhook" && name !== "paypal-webhook") {
      globalThis.__sscBdayHr = hr;
      const job = require_send_gifts()._birthdayGifts(require_store().store(event)).catch((e) => console.error("birthday gifts (lazy) failed:", e && e.message));
      if (context.waitUntil) context.waitUntil(job);
    }
  } catch (e) {}
  let r;
  try {
    r = await handler8(event);
  } catch (err) {
    console.error(`/api/${name} failed:`, err && (err.stack || err.message || err));
    const msg = /Database not connected/.test(String(err && err.message)) ? err.message : "Something went wrong. Please try again.";
    return new Response(JSON.stringify({ error: msg }), { status: 500, headers: { "Content-Type": "application/json", "Cache-Control": "no-store" } });
  }
  const status = r && r.statusCode || 200;
  const body = status === 204 || status === 304 ? null : r && r.body || "";
  return new Response(body, { status, headers: r && r.headers || {} });
}
export {
  onRequest
};
