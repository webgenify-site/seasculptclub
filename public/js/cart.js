/* Sea Sculpt Club – Classes page cart + on-site Stripe checkout.
   Prices here are for display only. Stripe charges the Price IDs mapped in the server catalog
   (netlify/functions source: lib/catalog.js). Keep ids, names and amounts in sync with it. */
(function () {
  var TODAY_ET = (function () { try { return new Intl.DateTimeFormat("en-CA", { timeZone: "America/New_York" }).format(new Date()); } catch (e) { return new Date().toISOString().slice(0, 10); } })();
  // Black Friday / Cyber Monday: 3-class pack $90 until Mon Nov 30, 2026 11:59 PM ET (the server uses the same cutoff)
  function BF_SALE() { return Date.now() < Date.parse("2026-12-01T05:00:00Z"); }
  var CATALOG = {
    "pumpkins-oct18": { kind: "class", date: "2026-10-18", name: "Pumpkins & Pilates", detail: "Sun, Oct 18 · 10:00 AM · Annie's Orchard, Cream Ridge, NJ", amount: 2500 },
    "wave-oct23":     { kind: "class", date: "2026-10-23", name: "Wave Sculpt", detail: "Fri, Oct 23 · 8:00 AM · Indoors at Wave Resort, Long Branch, NJ", amount: 3500 },
    "spooky-oct30":   { kind: "class", date: "2026-10-30", name: "Spooky Sculpt", detail: "Fri, Oct 30 · 6:00 PM · Monmouth Flow, Shrewsbury, NJ · Wear your costume!", amount: 3500 },
    "seaview-nov4":   { kind: "class", date: "2026-11-04", name: "Seaview Sculpt", detail: "Wed, Nov 4 · 10:00 AM · McLoone's Pier House, Long Branch, NJ", amount: 3500 },
    "wave-nov14":     { kind: "class", date: "2026-11-14", name: "Wave Sculpt: Ocean View Pilates", detail: "Sat, Nov 14 · 10:00 AM · High Crest at Wave Resort, Long Branch, NJ", amount: 3500 },
    "friendsgiving-nov21": { kind: "class", soldOut: true, date: "2026-11-21", name: "Friendsgiving Pilates & Brunch", detail: "Sat, Nov 21 · 10:00 AM · High Crest at Wave Resort, Long Branch, NJ · Complimentary Bellini", amount: 3500 },
    "santa-dec5":     { kind: "class", date: "2026-12-05", name: "Santa Sculpt: A Christmas Party", detail: "Sat, Dec 5 · 12:00 PM · 2-hour event · Tim McLoone's Supper Club, Asbury Park, NJ" + (TODAY_ET <= "2026-11-21" ? " · Early bird: code SANTA5 for $40 until Nov 21" : ""), amount: 4500 },
    "wave-dec12":     { kind: "class", date: "2026-12-12", name: "Pinkmas: Ocean View Pilates", detail: "Sat, Dec 12 · 10:00 AM · Wave Resort, Long Branch, NJ · Wear pink", amount: 3500 },
    "galentines-feb13": { kind: "class", date: "2027-02-13", name: "Galentine's Pilates & Brunch", detail: "Sat, Feb 13 · 10:00 AM–12:00 PM · 2-hour event · Clam Pass Beach at Naples Grande Beach Resort, Naples, FL · Brunch at an additional cost", amount: 3500 },
    "naples-feb6": { kind: "class", date: "2027-02-06", name: "Pilates Sculpt at Naples Grande", detail: "Sat, Feb 6 · 10:00 AM · Naples Grande Beach Resort, Naples, FL", amount: 3900 },
    "naples-feb20": { kind: "class", date: "2027-02-20", name: "Pilates Sculpt at Naples Grande", detail: "Sat, Feb 20 · 10:00 AM · Naples Grande Beach Resort, Naples, FL", amount: 3900 },
    "naples-feb27": { kind: "class", date: "2027-02-27", name: "Pilates Sculpt at Naples Grande", detail: "Sat, Feb 27 · 10:00 AM · Naples Grande Beach Resort, Naples, FL", amount: 3900 },
    "wave-jan23":     { kind: "class", date: "2027-01-23", name: "Wave Sculpt: Ocean View Pilates", detail: "Sat, Jan 23 · 9:00 AM · Wave Resort, Long Branch, NJ · Brunch after at an additional cost", amount: 3500 },
    "galentines-nj-feb13": { kind: "class", date: "2027-02-13", name: "Galentine's Pilates & Brunch", detail: "Sat, Feb 13 · 9:00–11:00 AM · 2-hour event · Wave Resort, Long Branch, NJ · Free goodie bag · Wear pink/red · Brunch at an additional cost", amount: 4500 },
    "puppies-feb21":  { kind: "class", date: "2027-02-21", name: "Puppies & Pilates", detail: "Sun, Feb 21 · 9:00 AM · Wave Resort, Long Branch, NJ", amount: 3900 },
    "newyear-jan2":   { kind: "class", soldOut: true, date: "2027-01-02", name: "New Year's Pilates Party", detail: "Sat, Jan 2 · 10:00 AM · 2-hour event · Wave Resort, Long Branch, NJ · Free goodie bag · Wear black & sparkles", amount: 4500 },
    "porta-dec16":    { kind: "class", date: "2026-12-16", name: "Holiday Spritz & Sculpt at Porta", detail: "Wed, Dec 16 · 6:00 PM · 2-hour event · Porta, Asbury Park, NJ · DJ · Spritz additional cost · Wear light blue", amount: 4500 },
    "seaview-nov18":  { kind: "class", date: "2026-11-18", name: "Seaview Sculpt", detail: "Wed, Nov 18 · 10:00 AM · McLoone's Pier House, Long Branch, NJ", amount: 3500 },
    // Not bookable online until a Stripe Price ID is added for it in the server catalog.
    "single":         { kind: "pack", name: "Single Class", detail: "45-minute Pilates Sculpt class", amount: 3500 },
    "pack-3":         { kind: "pack", name: "3-Class Pack", detail: "$28.33/class · Wave Resort classes only · No expiration", amount: 8500 },
    "intro-bogo":     { kind: "pack", name: "BOGO 50% Off", detail: "New members · 2 classes · Wave Resort $35 classes only · extra class expires in 21 days", amount: 5000, maxQty: 1 },
    "merch-clip-butter": { kind: "merch", name: "Sea Sculpt Claw Clip · Butter Yellow", detail: "Pick up at class or ship ($4.99)", amount: 1700 },
    "merch-clip-blue":   { kind: "merch", name: "Sea Sculpt Claw Clip · Beachy Blue", detail: "Pick up at class or ship ($4.99)", amount: 1700 },
    "gift-1":         { kind: "gift", name: "eGift Card · 1 Class", detail: "A class for someone special", amount: 3500 },
    "gift-event":     { kind: "gift", name: "eGift Card · 1 Event", detail: "A full spot at any event for someone special · Plus a free class for you", amount: 4500 }
  };
  // Merch preorders: added to the cart like anything else, but nothing is charged. At checkout we
  // record each one (name, email, product, size) for the Merch waitlist and email the studio.
  var PREORDERS = [
    { key: "set-yellow", name: "Butter Yellow Sweatsuit Set", amount: 10000, sizes: true },
    { key: "set-blue", name: "Beachy Blue Sweatsuit Set", amount: 10000, sizes: true },
    { key: "sweatshirt-yellow", name: "Butter Yellow Sweatshirt", amount: 6000, sizes: true },
    { key: "sweatshirt-blue", name: "Beachy Blue Sweatshirt", amount: 6000, sizes: true },
    { key: "sweatpants-yellow", name: "Butter Yellow Sweatpants", amount: 5000, sizes: true },
    { key: "sweatpants-blue", name: "Beachy Blue Sweatpants", amount: 5000, sizes: true },
    { key: "mockneck", name: "Sea Sculpt Signature Mock Neck", amount: 6500, sizes: true },
    { key: "merch-clip-butter", name: "Butter Yellow Claw Clip", amount: 1700, sizes: false },
    { key: "merch-clip-blue", name: "Beachy Blue Claw Clip", amount: 1700, sizes: false },
    { key: "socks", name: "Sea Sculpt Grippy Socks", amount: 2200, sizes: false }
  ];
  PREORDERS.forEach(function (p) {
    (p.sizes ? ["S", "M", "L", "XL"] : [""]).forEach(function (z) {
      CATALOG["pre-" + p.key + (z ? "-" + z : "")] = { kind: "preorder", product: p.name, size: z, name: "Preorder: " + p.name + (z ? " · Size " + z : ""), detail: "No payment today · we'll email you when it drops", amount: p.amount };
    });
  });
  // Sized merch in stock (Dec 22, 2026): paid like the clips, one id per size (matches the server catalog).
  [["mockneck", "Sea Sculpt Signature Mock Neck", 6500, ["S", "M", "L", "XL"]], ["set-yellow", "Butter Yellow Sweatsuit Set", 10000, ["S", "M", "L"]],
   ["sweatshirt-yellow", "Butter Yellow Sweatshirt", 6000, ["S", "M", "L"]], ["sweatpants-yellow", "Butter Yellow Sweatpants", 5000, ["S", "M", "L"]]].forEach(function (m) {
    m[3].forEach(function (z) { CATALOG["merch-" + m[0] + "-" + z] = { kind: "merch", name: m[1] + " · " + z, detail: "Pick up at class or ship ($4.99)", amount: m[2], maxQty: 2 }; });
  });
  function isPre(id) { return CATALOG[id] && CATALOG[id].kind === "preorder"; }
  function hasPre() { return cart.some(function (l) { return isPre(l.id); }); }
  function hasPaid() { return cart.some(function (l) { return !isPre(l.id); }); }
  var DETAILS_KEY = "seaSculptDetails";
  // Payment form look, as configured in Stripe Checkout Studio.
  var APPEARANCE = {
    theme: "stripe", labels: "auto", inputs: "spaced",
    variables: {
      borderRadius: "4px", colorBackground: "#ffffff", colorDanger: "#df1b41", colorPrimary: "#00c7fc",
      colorSuccess: "#00c853", colorText: "#30313d", fontFamily: "default", fontSizeBase: "16px", spacingUnit: "4px"
    }
  };
  var KEY = "seaSculptCart";
  var MAX_QTY = 10;

  function track(name, params) { if (typeof gtag === "function") gtag("event", name, params); }
  function money(c) { return "$" + (c / 100).toFixed(c % 100 ? 2 : 0); }
  function load() {
    try { var c = JSON.parse(localStorage.getItem(KEY) || "[]"); return Array.isArray(c) ? c.filter(function (i) { var it = CATALOG[i.id]; return it && !it.soldOut && !(it.date && window.SEA_SCULPT_TODAY && it.date < window.SEA_SCULPT_TODAY); }) : []; }
    catch (e) { return []; }
  }
  function save(c) { try { localStorage.setItem(KEY, JSON.stringify(c)); } catch (e) {} }
  var cart = load();
  function total() { return cart.reduce(function (s, i) { return isPre(i.id) ? s : s + CATALOG[i.id].amount * i.qty; }, 0); }
  function count() { return cart.reduce(function (s, i) { return s + i.qty; }, 0); }
  function gaItems(list) { return list.map(function (i) { return { item_id: i.id, item_name: CATALOG[i.id].name, price: CATALOG[i.id].amount / 100, quantity: i.qty }; }); }

  /* ---------- UI shell ---------- */
  var shell = document.createElement("div");
  shell.innerHTML =
        '<div class="cart-toast" role="status" aria-live="polite"></div>' +
    '<div class="cart-scrim" hidden></div>' +
    '<aside class="cart-drawer" aria-label="Your cart" aria-hidden="true">' +
      '<div class="cart-head"><h2>Your Cart</h2><button type="button" class="cart-x" aria-label="Close cart">&times;</button></div>' +
      '<div class="cart-body"></div>' +
      '<form class="cart-details" hidden novalidate>' +
        '<button type="button" class="cart-back">&larr; Back to cart</button>' +
        '<div class="cart-step-account">' +
          '<h3>Your account</h3>' +
          '<p class="cart-step-note cart-signed-in" hidden></p>' +
          '<label>Full name<input name="name" autocomplete="name" required maxlength="100"></label>' +
          '<label>Email<input name="email" type="email" autocomplete="email" required maxlength="200"></label>' +
          '<label>Phone<input name="phone" type="tel" autocomplete="tel" required maxlength="30"></label>' +
          '<p class="cart-step-note">We&rsquo;ll set up your Sea Sculpt Club account with this email, so you can see your bookings and classes left anytime. Already have one? Just use the same email.</p>' +
        '</div>' +
        '<div class="cart-step-details">' +
        '<p class="cart-who-line"></p>' +
        '<div class="cart-attendees"></div>' +
        '<div class="cart-intake">' +
          '<div class="cart-intake-class">' +
            '<h3>Before you pay</h3>' +
            '<label class="cart-check"><input type="checkbox" name="waiver"> <span>I have read and agree to the <a href="/waiver" target="_blank" rel="noopener">Liability Waiver &amp; Release</a>, for myself and everyone in my booking (anyone under 18 must come with a parent or guardian), and I understand that photos and videos may be taken during class and shared on Sea Sculpt Club&rsquo;s website and social media.</span></label>' +
            '<label class="cart-check"><input type="checkbox" name="cancelPolicy"> <span>I understand the <a href="/terms#cancellations" target="_blank" rel="noopener">cancellation policy</a>: all sales are final and there are no refunds. Cancelling a class 48 or more hours before it starts gets a credit toward another class, with no credit less than 48 hours before. Events get no credit. If weather cancels a class, I get a credit toward the next one.</span></label>' +
          '</div>' +
        '</div>' +
        '<div class="cart-code" hidden>' +
          '<label for="cartGiftCode">Have a promo code, eGift or class pack code?</label>' +
          '<div class="cart-code-row"><input id="cartGiftCode" autocomplete="off" autocapitalize="characters" spellcheck="false" maxlength="40" placeholder="Promo or SSC-XXXX-XXXX code">' +
          '<button type="button" class="cart-code-apply">Apply</button></div>' +
          '<p class="cart-code-msg" role="status" aria-live="polite"></p>' +
        '</div>' +
        '</div>' +
        '<p class="cart-details-error" role="alert"></p>' +
      '</form>' +
      '<div class="cart-foot">' +
        '<div class="cart-credit" hidden><span></span><strong></strong></div>' +
        '<div class="cart-total"><span>Subtotal</span><strong></strong></div>' +
        '<p class="cart-msg" role="alert"></p>' +
        '<button type="button" class="cl-btn cl-btn-fill cart-checkout">Checkout</button>' +
        '<div class="cart-paypal" hidden><div class="cart-or"><span>or</span></div><div class="cart-paypal-btns"></div><p class="cart-paypal-note" role="status" aria-live="polite"></p></div>' +
        '<p class="cart-fine">Secure payment by Stripe. A receipt is emailed to you after checkout.</p>' +
      '</div>' +
    '</aside>' +
    '<dialog class="cart-q" aria-labelledby="cartQTitle">' +
      '<form class="cart-q-form" novalidate>' +
        '<p class="cart-q-done">&#10003; You&rsquo;re all set</p>' +
        '<h2 id="cartQTitle">A few quick questions</h2>' +
        '<p class="cart-q-lead">Your confirmation is on its way to your email. These help us get ready for you.</p>' +
        '<label>How did you hear about us?<select name="qheard"><option value="">Choose one</option>' +
          '<option>Instagram</option><option>TikTok</option><option>Facebook</option><option>Friend or family</option><option>Google search</option>' +
          '<option>Wave Resort or another venue</option><option>Flyer or poster</option><option>Event or pop-up</option><option>Other</option></select></label>' +
        '<label class="cart-q-other" hidden>Tell us more <em>(optional)</em><input name="qheardOther" maxlength="120"></label>' +
        '<div class="cart-q-class">' +
          '<label>Any injuries, health conditions or modifications we should know about? <em>(optional)</em>' +
            '<textarea name="qinjuries" rows="3" maxlength="600" placeholder="For example: lower back pain, pregnancy, recent surgery. Leave blank if none."></textarea></label>' +
        '</div>' +
        '<p class="cart-q-msg" role="alert"></p>' +
        '<button type="submit" class="cl-btn cl-btn-navy cart-q-send">Send answers</button>' +
        '<button type="button" class="cart-q-skip">Skip for now</button>' +
      '</form>' +
    '</dialog>' +
    '<dialog class="cart-pay" aria-label="Checkout">' +
      '<button type="button" class="cart-x cart-pay-x" aria-label="Close checkout">&times;</button>' +
      '<div class="cart-code cart-pay-promo" hidden>' +
        '<label for="cartPayPromo">Promo code</label>' +
        '<div class="cart-code-row"><input id="cartPayPromo" autocomplete="off" autocapitalize="characters" spellcheck="false" maxlength="40" placeholder="Enter promo code">' +
        '<button type="button" class="cart-code-apply cart-pay-promo-apply">Apply</button></div>' +
        '<p class="cart-code-msg cart-pay-promo-msg" role="status" aria-live="polite"></p>' +
      '</div>' +
      '<div id="cartCheckout"></div>' +
      '<p class="cart-pay-error" role="alert"></p>' +
      '<p class="cart-pay-alt">Having trouble? <button type="button" class="cart-hosted">Continue to secure checkout &rarr;</button></p>' +
    '</dialog>';
  document.body.appendChild(shell);

  var fab = document.createElement("button");
  fab.type = "button"; fab.className = "cart-btn"; fab.setAttribute("aria-label", "Open cart");
  fab.innerHTML = '<svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true"><path d="M6 8h12l-1 12H7L6 8z" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linejoin="round"/><path d="M9 8V6.5a3 3 0 0 1 6 0V8" fill="none" stroke="currentColor" stroke-width="1.5"/></svg><b class="cart-count">0</b>';
  var navWrap = document.querySelector(".nav-cta-wrap");
  if (navWrap) { var btns = navWrap.querySelectorAll(".btn"), bookBtn = btns[btns.length - 1]; navWrap.insertBefore(fab, bookBtn ? bookBtn.nextSibling : navWrap.firstChild); }
  else { fab.classList.add("cart-btn-float"); document.body.appendChild(fab); }
  var countEl = fab.querySelector(".cart-count");
  var drawer = shell.querySelector(".cart-drawer"), scrim = shell.querySelector(".cart-scrim");
  var body = shell.querySelector(".cart-body"), totalEl = shell.querySelector(".cart-total strong");
  var msg = shell.querySelector(".cart-msg"), checkoutBtn = shell.querySelector(".cart-checkout");
  var toast = shell.querySelector(".cart-toast"), pay = shell.querySelector(".cart-pay");
  var embedded = null, toastTimer = null;
  var details = shell.querySelector(".cart-details"), attendeesEl = shell.querySelector(".cart-attendees");
  var detailsErr = shell.querySelector(".cart-details-error");
  var accountPart = shell.querySelector(".cart-step-account"), detailsPart = shell.querySelector(".cart-step-details");
  var signedInNote = shell.querySelector(".cart-signed-in"), whoLine = shell.querySelector(".cart-who-line");
  var step = "cart"; // cart -> account -> details -> payment
  var member = null; // signed-in account { name, email, phone }
  fetch("/api/account/me", { credentials: "same-origin" }).then(function (r) { return r.ok ? r.json() : null; })
    .then(function (d) { if (d && d.user) member = { name: d.user.name || "", email: d.user.email || "", phone: d.user.phone || "" }; }).catch(function () {});
  // Note: form.name is the form's own name attribute, so fields are looked up explicitly.
  var codeBox = shell.querySelector(".cart-code"), codeInput = shell.querySelector("#cartGiftCode");
  var codeBtn = shell.querySelector(".cart-code-apply"), codeMsg = shell.querySelector(".cart-code-msg");
  var creditEl = shell.querySelector(".cart-credit"), totalLabel = shell.querySelector(".cart-total span");
  var IN = { waiver: details.querySelector('input[name="waiver"]'), cancelPolicy: details.querySelector('input[name="cancelPolicy"]'),
    classWrap: details.querySelector(".cart-intake-class") };
  var giftState = null; // { code, creditsLeft } once a valid eGift code is applied
  var promoState = null; // { code } for a Stripe promotion code such as SANTA5 (applied on the payment step)
  var F = { name: details.querySelector('input[name="name"]'), email: details.querySelector('input[name="email"]'), phone: details.querySelector('input[name="phone"]') };

  // Same rule as the server: each class on a code covers one class spot. New 3-class packs cover up to $35 (older packs $39);
  // drop-ins, eGift cards and other codes cover up to $35. Pricier events: the customer pays the difference.
  var CREDIT_VALUE = 3500;
  function coverage() {
    if (!giftState) return { n: 0, value: 0, topUp: 0 };
    var spots = [];
    cart.forEach(function (l) { var it = CATALOG[l.id]; if (it.kind === "class" && (!giftState.onlyFor || giftState.onlyFor.indexOf(l.id) >= 0)) for (var i = 0; i < l.qty; i++) spots.push(it.amount); });
    spots.sort(function (a, b) { return b - a; });
    var n = Math.min(giftState.creditsLeft, spots.length), v = 0, t = 0;
    var cv = giftState.creditValue || CREDIT_VALUE;
    for (var i = 0; i < n; i++) { v += Math.min(spots[i], cv); t += Math.max(0, spots[i] - cv); }
    return { n: n, value: v, topUp: t };
  }
  // Merch delivery: pick up at class (free) or ship for a flat $4.99 per order
  var SHIP_FEE = 499, US_STATES = "AL AK AZ AR CA CO CT DE DC FL GA HI ID IL IN IA KS KY LA ME MD MA MI MN MS MO MT NE NV NH NJ NM NY NC ND OH OK OR PA RI SC SD TN TX UT VT VA WA WV WI WY PR".split(" ");
  function hasMerch() { return cart.some(function (l) { return CATALOG[l.id] && CATALOG[l.id].kind === "merch"; }); }
  function deliveryMethod() {
    var r = attendeesEl && attendeesEl.querySelector('input[name="ssc-delivery"]:checked');
    if (r) return r.value;
    var s = loadDetails(); return s.delivery && s.delivery.method === "ship" ? "ship" : "pickup";
  }
  // Address inputs, shared by shipping (data-a) and billing (data-b)
  function addressFields(attr, group, a) {
    var inp = function (k, label, ac, extra) { return '<label>' + label + '<input ' + attr + '="' + k + '" ' + extra + ' autocomplete="' + group + ' ' + ac + '" value="' + esc(a[k] || "") + '"></label>'; };
    return inp("line1", "Street address", "address-line1", 'maxlength="120"') +
      inp("line2", "Apt, suite, etc. <em>(optional)</em>", "address-line2", 'maxlength="120"') +
      '<div class="cart-address-row">' + inp("city", "City", "address-level2", 'maxlength="80"') +
      '<label>State<select ' + attr + '="state" autocomplete="' + group + ' address-level1"><option value="">State</option>' + US_STATES.map(function (s) { return '<option' + ((a.state || "") === s ? " selected" : "") + '>' + s + '</option>'; }).join("") + '</select></label>' +
      inp("zip", "ZIP", "postal-code", 'inputmode="numeric" maxlength="10"') + '</div>';
  }
  function addressProblem(a, attr, word) {
    var q = function (k) { return attendeesEl.querySelector('[' + attr + '="' + k + '"]'); };
    if (a.line1.length < 3) return [q("line1"), "Please enter your street address for " + word + "."];
    if (a.city.length < 2) return [q("city"), "Please enter your city for " + word + "."];
    if (!a.state) return [q("state"), "Please choose your state for " + word + "."];
    if (!/^\d{5}(-\d{4})?$/.test(a.zip)) return [q("zip"), "Please enter a 5-digit ZIP code for " + word + "."];
    return null;
  }
  function shipFee() { return hasMerch() && deliveryMethod() === "ship" ? SHIP_FEE : 0; }
  function hasClass() { return cart.some(function (l) { return CATALOG[l.id].kind === "class"; }); }
  // "Add to your order": 1-2 small suggestions under the cart lines (claw clips; a $35 eGift through the holidays).
  var UPSELL_IMG = { "merch-clip-blue": "assets/merch-clip-blue-cutout.webp", "merch-clip-butter": "assets/merch-clip-butter-1v2.jpg" };
  function upsellHtml() {
    var inCart = {}; cart.forEach(function (i) { inCart[i.id] = 1; });
    var onlyGiftsOrPre = cart.every(function (i) { var k = CATALOG[i.id] && CATALOG[i.id].kind; return k === "gift" || k === "preorder"; });
    if (onlyGiftsOrPre) return "";
    var picks = [];
    var today = window.SEA_SCULPT_TODAY || new Date().toISOString().slice(0, 10);
    var holiday = today < "2027-01-01";
    var clips = ["merch-clip-blue", "merch-clip-butter"].filter(function (id) { return CATALOG[id] && !CATALOG[id].soldOut && !inCart[id]; });
    // Always the $35 class eGift (owner asked Dec 29, 2026; the $45 event eGift is still on the Buy page).
    var giftId = "gift-1";
    if (holiday && CATALOG[giftId] && !inCart["gift-1"] && !inCart["gift-event"]) {
      if (clips[0]) picks.push(clips[0]);
      picks.push(giftId);
    } else picks = clips.slice(0, 2);
    if (!picks.length) return "";
    var shirt = CATALOG["merch-mockneck-M"] && !cart.some(function (i) { return /^merch-mockneck-/.test(i.id); }) ? '<div class="cart-upsell-item"><img src="assets/merch-mockneck-cutout.webp" alt="" width="56" height="56" loading="lazy">' +
      '<span class="cart-upsell-txt"><strong>Signature Mock Neck</strong><small>Pick up at class or ship</small>' +
      '<select class="cart-upsell-size" aria-label="Sweatshirt size"><option value="">Size</option><option>S</option><option>M</option><option>L</option><option>XL</option></select></span>' +
      '<span class="cart-upsell-price">' + money(CATALOG["merch-mockneck-M"].amount) + '</span><button type="button" class="cart-upsell-add" data-upsell-sized="mockneck">Add</button></div>' : "";
    return '<div class="cart-upsell"><p class="cart-upsell-h">Add to your order</p>' + picks.map(function (id) {
      var p = CATALOG[id], isGift = p.kind === "gift";
      var evGift = id === "gift-event";
      var name = isGift ? (evGift ? "Bring a friend? Send them a spot" : "Bring a friend? Send a class") : p.name.replace("Sea Sculpt Claw Clip · ", "") + " claw clip";
      var sub = isGift ? (evGift ? "$45 event eGift + a free class for you" : "$35 eGift, emailed to them") : "Pick up at class or ship";
      var pic = isGift ? '<span class="cart-upsell-gc' + (evGift ? ' cart-upsell-gc-ev' : '') + '">' + money(p.amount) + '</span>' : '<img src="' + UPSELL_IMG[id] + '" alt="" width="56" height="56" loading="lazy">';
      return '<div class="cart-upsell-item">' + pic + '<span class="cart-upsell-txt"><strong>' + name + '</strong><small>' + sub + '</small></span>' +
        '<span class="cart-upsell-price">' + money(p.amount) + '</span><button type="button" class="cart-upsell-add" data-add="' + id + '" aria-label="Add ' + esc(name) + '">Add</button></div>';
    }).join("") + shirt + '</div>';
  }
  function render() {
    countEl.textContent = count();
    fab.classList.toggle("has-items", count() > 0);
    if (!cart.length) {
      body.innerHTML = '<p class="cart-empty">Your cart is empty.</p>';
    } else {
      body.innerHTML = cart.map(function (i) {
        var p = CATALOG[i.id], cap = p.maxQty || MAX_QTY;
        return '<div class="cart-line" data-id="' + i.id + '">' +
          '<div class="cart-line-info"><strong>' + p.name + '</strong><span>' + p.detail + '</span>' +
            '<button type="button" class="cart-remove">Remove</button></div>' +
          '<div class="cart-line-side"><span class="cart-price">' + (p.kind === "preorder" ? 'Preorder<small class="cart-pre-later">' + money(p.amount * i.qty) + ' later</small>' : money(p.amount * i.qty)) + '</span>' +
            (cap > 1 ? '<div class="cart-qty"><button type="button" class="cart-dec" aria-label="One fewer">&minus;</button><span>' + i.qty +
              '</span><button type="button" class="cart-inc" aria-label="One more"' + (i.qty >= cap ? " disabled" : "") + '>+</button></div>' : '') +
          '</div></div>';
      }).join("");
    }
    if (giftState && !hasClass()) { giftState = null; codeMsg.textContent = ""; }
    var cov = coverage();
    creditEl.hidden = !cov.n;
    if (cov.n) {
      creditEl.querySelector("span").textContent = giftState.kind === "promo" ? "Promo " + giftState.code : (giftState.kind === "pack" ? "Class code (" : "eGift (") + cov.n + (cov.n === 1 ? " class spot)" : " class spots)");
      creditEl.querySelector("strong").textContent = "−" + money(cov.value);
    }
    if (cart.length) body.insertAdjacentHTML("beforeend", upsellHtml());
    var fee = shipFee();
    if (fee) body.insertAdjacentHTML("beforeend", '<div class="cart-line cart-ship-line"><div class="cart-line-info"><strong>Shipping</strong><span>Flat rate, mailed to you</span></div><div class="cart-line-side"><span class="cart-price">' + money(fee) + '</span></div></div>');
    totalLabel.textContent = cov.n || fee ? "Total" : "Subtotal";
    totalEl.textContent = money(total() - cov.value + fee);
    if (step === "account") checkoutBtn.textContent = hasPaid() ? "Continue" : "Place preorder";
    if (step === "details") checkoutBtn.textContent = cov.n && total() - cov.value + fee === 0 ? (giftState.kind === "pack" ? "Book with code" : "Book with eGift") : "Continue to payment";
    renderPaypal(total() - cov.value + fee);
    checkoutBtn.disabled = !cart.length;
    msg.textContent = "";
    if (!cart.length && step !== "cart") showStep("cart");
  }

  /* ---------- details step: purchaser + a name for every class spot ---------- */
  function esc(s) { return String(s == null ? "" : s).replace(/[&<>"']/g, function (c) { return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]; }); }
  function loadDetails() { try { return JSON.parse(sessionStorage.getItem(DETAILS_KEY) || "{}"); } catch (e) { return {}; } }
  function saveDetails(d) { try { sessionStorage.setItem(DETAILS_KEY, JSON.stringify(d)); } catch (e) {} }
  function readDetails() {
    var d = { purchaser: { name: F.name.value.trim(), email: F.email.value.trim(), phone: F.phone.value.trim() }, attendees: {}, gifts: {},
      intake: { waiver: IN.waiver.checked, cancelPolicy: IN.cancelPolicy.checked } };
    var dv = attendeesEl.querySelector("[data-delivery]");
    if (dv) {
      var addrOf = function (attr) {
        var g = function (k) { var el = dv.querySelector('[' + attr + '="' + k + '"]'); return el ? el.value.trim() : ""; };
        return { line1: g("line1"), line2: g("line2"), city: g("city"), state: g("state"), zip: g("zip") };
      };
      d.delivery = { method: deliveryMethod(), address: addrOf("data-a"), billingSame: dv.querySelector("[data-billing-same]").checked, billing: addrOf("data-b") };
    } else {
      var prevD = loadDetails().delivery; if (prevD) d.delivery = prevD; // keep the choice when the delivery box isn't on screen
    }
    attendeesEl.querySelectorAll("[data-spotbox]").forEach(function (box) {
      var id = box.getAttribute("data-line"), n = +box.getAttribute("data-spot");
      var me = box.querySelector('input[value="me"]').checked;
      (d.attendees[id] = d.attendees[id] || [])[n] = me ? d.purchaser.name : box.querySelector("input[data-friend]").value.trim();
      (d.who = d.who || {})[id + ":" + n] = me ? "me" : "friend";
    });
    attendeesEl.querySelectorAll("fieldset[data-gift]").forEach(function (fs) {
      var id = fs.getAttribute("data-gift"), n = +fs.getAttribute("data-n");
      var when = fs.querySelector('input[type="radio"]:checked');
      (d.gifts[id] = d.gifts[id] || [])[n] = {
        toName: fs.querySelector('[data-g="toName"]').value.trim(),
        toEmail: fs.querySelector('[data-g="toEmail"]').value.trim(),
        message: fs.querySelector('[data-g="message"]').value.trim(),
        send: when && when.value === "date" ? "date" : "now",
        sendOn: fs.querySelector('[data-g="sendOn"]').value
      };
    });
    return d;
  }
  function buildDetails() {
    var saved = loadDetails(), p = saved.purchaser || {};
    F.name.value = p.name || ""; F.email.value = p.email || ""; F.phone.value = p.phone || "";
    var html = "";
    cart.forEach(function (line) {
      var item = CATALOG[line.id];
      if (item.kind !== "class") return;
      var prev = (saved.attendees && saved.attendees[line.id]) || [], who = saved.who || {};
      html += '<fieldset><legend>' + esc(item.name) + '<span>' + esc(item.detail) + ' · ' + line.qty + (line.qty === 1 ? " spot" : " spots") + '</span></legend>';
      for (var n = 0; n < line.qty; n++) {
        var choice = who[line.id + ":" + n] || (n === 0 ? "me" : "friend"), nm = "who-" + line.id + "-" + n;
        var friendName = choice === "friend" ? prev[n] || "" : "";
        html += '<div class="cart-spot" data-spotbox="1" data-line="' + line.id + '" data-spot="' + n + '">' +
          (line.qty > 1 ? '<span class="cart-spot-label">Spot ' + (n + 1) + '</span>' : '') +
          '<div class="cart-spot-pick" role="radiogroup" aria-label="Spot ' + (n + 1) + '">' +
            '<label class="cart-pill"><input type="radio" name="' + nm + '" value="me"' + (choice === "me" ? " checked" : "") + '><span>Me</span></label>' +
            '<label class="cart-pill"><input type="radio" name="' + nm + '" value="friend"' + (choice === "friend" ? " checked" : "") + '><span>Friend</span></label>' +
          '</div>' +
          '<label class="cart-friend"' + (choice === "friend" ? "" : " hidden") + '>Friend&rsquo;s name<input data-friend="1" maxlength="80" value="' + esc(friendName) + '" autocomplete="off"></label>' +
        '</div>';
      }
      html += '</fieldset>';
    });
    var gh = "", today = window.SEA_SCULPT_TODAY || new Date().toISOString().slice(0, 10);
    var maxD = new Date(today + "T12:00:00Z"); maxD.setUTCDate(maxD.getUTCDate() + 365); maxD = maxD.toISOString().slice(0, 10);
    var tomorrow = new Date(today + "T12:00:00Z"); tomorrow.setUTCDate(tomorrow.getUTCDate() + 1); tomorrow = tomorrow.toISOString().slice(0, 10);
    cart.forEach(function (line) {
      var item = CATALOG[line.id];
      if (item.kind !== "gift") return;
      var prev = (saved.gifts && saved.gifts[line.id]) || [];
      for (var n = 0; n < line.qty; n++) {
        var g = prev[n] || {}, later = g.send === "date", nm = "giftwhen-" + line.id + "-" + n;
        gh += '<fieldset class="cart-gift" data-gift="' + line.id + '" data-n="' + n + '"><legend>' + esc(item.name) +
          '<span>' + (line.qty > 1 ? "Gift " + (n + 1) + " of " + line.qty : "Who it&rsquo;s for") + '</span></legend>' +
          '<label>Recipient&rsquo;s name<input data-g="toName" maxlength="80" required value="' + esc(g.toName || "") + '"></label>' +
          '<label>Recipient&rsquo;s email<input data-g="toEmail" type="email" maxlength="200" required value="' + esc(g.toEmail || "") + '"></label>' +
          '<label>Personal message <em>(optional)</em><textarea data-g="message" maxlength="300" rows="3" placeholder="Happy birthday! Can&rsquo;t wait to sculpt with you.">' + esc(g.message || "") + '</textarea></label>' +
          '<div class="cart-gift-when" role="radiogroup" aria-label="When should we send it?">' +
            '<span class="cart-gift-when-label">When should we send it?</span>' +
            '<label class="cart-radio"><input type="radio" name="' + nm + '" value="now"' + (later ? "" : " checked") + '> Send now</label>' +
            '<label class="cart-radio"><input type="radio" name="' + nm + '" value="date"' + (later ? " checked" : "") + '> Schedule for</label>' +
            '<input data-g="sendOn" type="date" min="' + tomorrow + '" max="' + maxD + '" value="' + esc(g.sendOn || "") + '"' + (later ? "" : " disabled") + ' aria-label="Send date">' +
          '</div>' +
          '<p class="cart-gift-note">We&rsquo;ll email the eGift to them (from 9 AM on a scheduled date) and send you a copy.</p>' +
        '</fieldset>';
      }
    });
    var dh = "";
    if (hasMerch()) {
      var sd = saved.delivery || {}, sa = sd.address || {}, ship = sd.method === "ship", billSame = sd.billingSame !== false;
      var opt = function (v, label) { return '<label class="cart-pill"><input type="radio" name="ssc-delivery" value="' + v + '"' + ((v === "ship") === ship ? " checked" : "") + '><span>' + label + '</span></label>'; };
      dh = '<fieldset class="cart-delivery" data-delivery="1"><legend>Merch delivery<span>How would you like to get your merch?</span></legend>' +
        '<div class="cart-spot-pick" role="radiogroup" aria-label="Merch delivery">' + opt("pickup", "Pick up at class &middot; Free") + opt("ship", "Ship to me &middot; +$4.99") + '</div>' +
        '<div class="cart-address"' + (ship ? "" : " hidden") + '>' +
          '<h4 class="cart-address-title">Shipping address</h4>' + addressFields("data-a", "shipping", sa) +
          '<label class="cart-same"><input type="checkbox" data-billing-same' + (billSame ? " checked" : "") + '><span>My billing address is the same as my shipping address</span></label>' +
          '<div class="cart-billing"' + (billSame ? " hidden" : "") + '><h4 class="cart-address-title">Billing address</h4>' + addressFields("data-b", "billing", sd.billing || {}) + '</div>' +
          '<p class="cart-gift-note">We ship within the US. Flat $4.99 per order.</p>' +
        '</div></fieldset>';
    }
    attendeesEl.innerHTML = (html ? '<h3>Who&rsquo;s coming?</h3>' + html : "") + (gh ? '<h3>Gift details</h3>' + gh : "") + (dh ? '<h3>Delivery</h3>' + dh : "");
    whoLine.innerHTML = F.name.value ? "Booking as <strong>" + esc(F.name.value) + "</strong> &middot; " + esc(F.email.value) + ' <button type="button" class="cart-edit-account">Edit</button>' : "";
    codeBox.hidden = !html; // eGift codes cover class spots
    // Waiver + cancellation policy before payment (class bookings); the other questions come after payment.
    IN.waiver.checked = false; // agreed fresh at every checkout
    IN.cancelPolicy.checked = false;
    IN.classWrap.hidden = !html;
    detailsErr.textContent = "";
  }
  // Spot 1 follows the purchaser's name until it's edited by hand.
  details.addEventListener("change", function (e) {
    if (e.target.name === "ssc-delivery") {
      var box = attendeesEl.querySelector(".cart-address"), ship = e.target.value === "ship";
      if (box) box.hidden = !ship;
      var dd = readDetails(); saveDetails(dd);
      render();
      if (ship) { var f1 = attendeesEl.querySelector('[data-a="line1"]'); if (f1) f1.focus(); }
      return;
    }
    if (e.target.hasAttribute("data-billing-same")) {
      var bf = attendeesEl.querySelector(".cart-billing");
      bf.hidden = e.target.checked;
      saveDetails(readDetails());
      if (!e.target.checked) bf.querySelector('[data-b="line1"]').focus();
      return;
    }
    var spot = e.target.closest && e.target.closest("[data-spotbox]");
    if (spot && e.target.type === "radio") {
      var friend = e.target.value === "friend", fl = spot.querySelector(".cart-friend");
      fl.hidden = !friend;
      if (friend) fl.querySelector("input").focus();
      else {
        // Only one "Me" per class: other spots in the same class switch to "A friend".
        attendeesEl.querySelectorAll('[data-spotbox][data-line="' + spot.getAttribute("data-line") + '"]').forEach(function (other) {
          if (other === spot) return;
          var me = other.querySelector('input[value="me"]');
          if (me.checked) { other.querySelector('input[value="friend"]').checked = true; other.querySelector(".cart-friend").hidden = false; }
        });
      }
      saveDetails(readDetails());
      return;
    }
    if (e.target.type === "radio" && e.target.closest(".cart-gift")) {
      var dateIn = e.target.closest(".cart-gift").querySelector('[data-g="sendOn"]');
      dateIn.disabled = e.target.value !== "date";
      if (!dateIn.disabled) dateIn.focus();
      saveDetails(readDetails());
    }
  });
  details.addEventListener("input", function (e) {
    detailsErr.textContent = "";
    saveDetails(readDetails());
  });
  function validateAccount(d) {
    if (d.purchaser.name.length < 2) return ["name", "Please enter your full name."];
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(d.purchaser.email)) return ["email", "Please enter a valid email address."];
    if (hasPaid() && d.purchaser.phone.replace(/\D/g, "").length < 10) return ["phone", "Please enter a phone number we can reach you at."];
    return null;
  }
  function validateDetails(d) {
    var acc = validateAccount(d);
    if (acc) { showStep("account"); return acc; }
    var bad = null;
    attendeesEl.querySelectorAll("[data-spotbox]").forEach(function (box) {
      var f = box.querySelector("input[data-friend]");
      if (!bad && box.querySelector('input[value="friend"]').checked && f.value.trim().length < 2) bad = f;
    });
    if (bad) return [bad, "Please enter your friend's name."];
    if (d.delivery && d.delivery.method === "ship") {
      var ap = addressProblem(d.delivery.address, "data-a", "shipping") || (d.delivery.billingSame ? null : addressProblem(d.delivery.billing, "data-b", "billing"));
      if (ap) return ap;
    }
    var gp = null, today = window.SEA_SCULPT_TODAY || new Date().toISOString().slice(0, 10);
    attendeesEl.querySelectorAll("fieldset[data-gift]").forEach(function (fs) {
      if (gp) return;
      var nm = fs.querySelector('[data-g="toName"]'), em = fs.querySelector('[data-g="toEmail"]'), dt = fs.querySelector('[data-g="sendOn"]');
      var later = fs.querySelector('input[type="radio"][value="date"]').checked;
      if (nm.value.trim().length < 2) gp = [nm, "Please enter who the eGift is for."];
      else if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(em.value.trim())) gp = [em, "Please enter the recipient's email address."];
      else if (later && (!dt.value || dt.value <= today || (dt.max && dt.value > dt.max))) gp = [dt, "Please choose a send date after today (or choose Send now)."];
    });
    if (gp) return gp;
    if (hasClass()) {
      if (!d.intake.waiver) return [IN.waiver, "Please agree to the Liability Waiver & Release to book a class."];
      if (!d.intake.cancelPolicy) return [IN.cancelPolicy, "Please confirm you understand the cancellation policy to book a class."];
    }
    return null;
  }
  function fillAccount() {
    var saved = loadDetails(), p = saved.purchaser || {};
    F.name.value = p.name || (member && member.name) || "";
    F.email.value = p.email || (member && member.email) || "";
    F.phone.value = p.phone || (member && member.phone) || "";
    signedInNote.hidden = !member;
    if (member) signedInNote.innerHTML = "Signed in as <strong>" + esc(member.email) + "</strong>";
  }
  function showStep(which) {
    var inForm = which === "account" || which === "details";
    if (which === "details" && step !== "details") { saveDetails(readDetails()); }
    step = which;
    body.hidden = inForm; details.hidden = !inForm;
    accountPart.hidden = which !== "account"; detailsPart.hidden = which !== "details";
    shell.querySelector(".cart-back").innerHTML = which === "details" ? "&larr; Back" : "&larr; Back to cart";
    shell.querySelector(".cart-head h2").textContent = which === "account" || which === "details" ? "Checkout" : "Your Cart";
    checkoutBtn.textContent = which === "account" ? "Continue" : which === "details" ? "Continue to payment" : "Checkout";
    detailsErr.textContent = "";
    if (which === "account") { fillAccount(); render(); checkoutBtn.textContent = hasPaid() ? "Continue" : "Place preorder"; (F.name.value ? (F.phone.value ? F.email : F.phone) : F.name).focus(); }
    if (which === "details") { buildDetails(); render(); var first = details.querySelector(".cart-step-details input:not([type=radio]):not([hidden]), .cart-step-details select"); if (first && first.offsetParent) first.focus(); }
  }
  shell.querySelector(".cart-back").addEventListener("click", function () { showStep(step === "details" ? "account" : "cart"); });
  details.addEventListener("click", function (e) { if (e.target.closest(".cart-edit-account")) showStep("account"); });
  details.addEventListener("submit", function (e) { e.preventDefault(); checkoutBtn.click(); });

  function openDrawer() { drawer.classList.add("open"); drawer.setAttribute("aria-hidden", "false"); scrim.hidden = false; }
  function closeDrawer() { drawer.classList.remove("open"); drawer.setAttribute("aria-hidden", "true"); scrim.hidden = true; if (step !== "cart") showStep("cart"); }
  function showToast(text) {
    toast.textContent = text; toast.classList.add("show");
    clearTimeout(toastTimer); toastTimer = setTimeout(function () { toast.classList.remove("show"); }, 2600);
  }

  function add(id) {
    var p = CATALOG[id]; if (!p) return;
    if (p.unavailable) { showToast(p.name + " can't be purchased online yet. Email seasculptclub@gmail.com and we'll set it up."); return; }
    if (p.soldOut) { showToast(p.name + " is sold out."); return; }
    var cap = p.maxQty || MAX_QTY;
    var line = cart.filter(function (i) { return i.id === id; })[0];
    if (line) {
      if (line.qty >= cap) { showToast(cap === 1 ? "The new member offer is limited to one per person." : "That's the most you can add at once."); return; }
      line.qty++;
    } else { cart.push({ id: id, qty: 1 }); }
    save(cart); render();
    showToast(p.name + " added to your cart");
    track("add_to_cart", { currency: "USD", value: p.amount / 100, items: gaItems([{ id: id, qty: 1 }]) });
  }

  /* ---------- merch preorder pop-up: name + email, no cart, no payment ---------- */
  var preDlg = null;
  function openPreorder(it) {
    if (!it) return;
    if (!preDlg) {
      preDlg = document.createElement("dialog");
      preDlg.className = "pre-dlg";
      preDlg.innerHTML = '<form method="dialog" class="pre-form" novalidate>' +
        '<button type="button" class="pre-x" aria-label="Close">&times;</button>' +
        '<span class="pre-eyebrow">Preorder</span><h3 class="pre-title"></h3><p class="pre-sub"></p>' +
        '<label>Your name<input name="name" autocomplete="name" maxlength="80" required></label>' +
        '<label>Email<input name="email" type="email" autocomplete="email" maxlength="200" required></label>' +
        '<p class="pre-err" role="alert"></p>' +
        '<button type="submit" class="cl-btn cl-btn-navy pre-go">Place preorder</button>' +
        '<p class="pre-fine">No payment today. We&rsquo;ll email you when it drops.</p>' +
        '</form><div class="pre-done" hidden><span class="pre-eyebrow">You&rsquo;re on the list</span><h3>Preorder placed!</h3><p class="pre-done-text"></p><button type="button" class="cl-btn cl-btn-navy pre-close">Done</button></div>';
      document.body.appendChild(preDlg);
      var close = function () { preDlg.close(); };
      preDlg.querySelector(".pre-x").addEventListener("click", close);
      preDlg.querySelector(".pre-close").addEventListener("click", close);
      preDlg.addEventListener("click", function (e) { if (e.target === preDlg) close(); });
      preDlg.querySelector(".pre-form").addEventListener("submit", function (e) {
        e.preventDefault();
        var f = e.target, cur = preDlg._item, err = preDlg.querySelector(".pre-err");
        var name = f.name.value.trim(), email = f.email.value.trim().toLowerCase();
        if (name.length < 2) { err.textContent = "Please enter your name."; f.name.focus(); return; }
        if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email)) { err.textContent = "Please enter a valid email address."; f.email.focus(); return; }
        err.textContent = "";
        var btn = f.querySelector(".pre-go"); btn.disabled = true; btn.textContent = "Saving…";
        var data = new URLSearchParams();
        data.append("form-name", "newsletter"); data.append("email", email); data.append("name", name);
        data.append("preorder", cur.product); if (cur.size) data.append("size", cur.size); data.append("interest", "preorder-popup");
        fetch("/api/form", { method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded" }, body: data.toString() })
          .then(function (r) {
            if (r.status === 409) return r.json().catch(function () { return {}; }).then(function (j) { var m = new Error("sold_out"); m.msg = (j && j.error) || "Sorry, that size just sold out."; throw m; });
            if (!r.ok) throw new Error("HTTP " + r.status);
            try { var d = loadDetails(); d.purchaser = d.purchaser || {}; d.purchaser.name = d.purchaser.name || name; d.purchaser.email = d.purchaser.email || email; saveDetails(d); } catch (x) {}
            f.hidden = true; var done = preDlg.querySelector(".pre-done"); done.hidden = false;
            done.querySelector(".pre-done-text").textContent = cur.product + (cur.size ? ", size " + cur.size : "") + ". No payment today: we'll email " + email + " when it's ready.";
            track("preorder", { item_name: cur.product, size: cur.size || "" });
            if (window.SSCInventory) setTimeout(function () { window.SSCInventory(true); }, 600);
          })
          .catch(function (x) { err.textContent = (x && x.msg) || "Something went wrong. Please try again."; if (x && x.msg && window.SSCInventory) window.SSCInventory(true); })
          .then(function () { btn.disabled = false; btn.textContent = "Place preorder"; });
      });
    }
    preDlg._item = it;
    var f = preDlg.querySelector(".pre-form");
    f.hidden = false; preDlg.querySelector(".pre-done").hidden = true; preDlg.querySelector(".pre-err").textContent = "";
    preDlg.querySelector(".pre-title").textContent = it.product;
    preDlg.querySelector(".pre-sub").textContent = (it.size ? "Size " + it.size + " · " : "") + money(it.amount) + (window.SSCIsOut && window.SSCIsOut(it) ? " · sold out: we'll email you when it's restocked" : " when it drops");
    var saved = (loadDetails().purchaser) || {};
    if (!f.name.value) f.name.value = saved.name || (member && member.name) || "";
    if (!f.email.value) f.email.value = saved.email || (member && member.email) || "";
    preDlg.showModal();
    (f.name.value ? f.email : f.name).focus();
  }

  /* ---------- events ---------- */
  document.addEventListener("click", function (e) {
    var upSized = e.target.closest("[data-upsell-sized]");
    if (upSized) {
      var sel = upSized.closest(".cart-upsell-item").querySelector(".cart-upsell-size");
      if (!sel || !sel.value) { if (sel) { sel.classList.add("cl-date-needed"); sel.focus(); } showToast("Please pick a size first"); return; }
      sel.classList.remove("cl-date-needed");
      add("merch-" + upSized.getAttribute("data-upsell-sized") + "-" + sel.value);
      return;
    }
    // Merch page: sized items in stock go in the cart; a sold-out size becomes a free preorder for the restock.
    var sizedBtn = e.target.closest("[data-add-sized]");
    if (sizedBtn) {
      var sk = sizedBtn.getAttribute("data-add-sized"), sbox = sizedBtn.closest(".merch-item"), ssizes = sbox && sbox.querySelector(".merch-sizes");
      var spicked = ssizes && ssizes.querySelector("input:checked");
      if (!spicked) { if (ssizes) ssizes.classList.add("merch-size-needed"); showToast("Please pick a size first"); return; }
      if (ssizes) ssizes.classList.remove("merch-size-needed");
      var pre = CATALOG["pre-" + sk + "-" + spicked.value];
      if (pre && window.SSCIsOut && window.SSCIsOut(pre)) { openPreorder(pre); return; }
      add("merch-" + sk + "-" + spicked.value);
      return;
    }
    var preBtn = e.target.closest("[data-preorder]");
    if (preBtn) {
      var pk = preBtn.getAttribute("data-preorder"), box = preBtn.closest(".merch-item"), sizes = box && box.querySelector(".merch-sizes");
      var picked = sizes && sizes.querySelector("input:checked");
      if (sizes && !picked) { sizes.classList.add("merch-size-needed"); showToast("Please pick a size first"); return; }
      if (sizes) sizes.classList.remove("merch-size-needed");
      openPreorder(CATALOG["pre-" + pk + (picked ? "-" + picked.value : "")]);
      return;
    }
    var addBtn = e.target.closest("[data-add]");
    if (addBtn) {
      var id = addBtn.getAttribute("data-add");
      if (id === "select") {
        var sel = addBtn.closest(".cl-buy").querySelector("select");
        id = sel && sel.value;
        if (!id) {
          if (sel) { sel.classList.add("cl-date-needed"); sel.focus(); }
          showToast("Please choose a date first");
          return;
        }
        sel.classList.remove("cl-date-needed");
      }
      var dlg = addBtn.closest("dialog[open]");
      if (dlg && !dlg.classList.contains("cart-pay")) dlg.close();
      add(id);
      return;
    }
    var line = e.target.closest(".cart-line");
    if (line) {
      var item = cart.filter(function (i) { return i.id === line.getAttribute("data-id"); })[0];
      if (!item) return;
      if (e.target.closest(".cart-remove")) cart = cart.filter(function (i) { return i !== item; });
      else if (e.target.closest(".cart-inc")) item.qty = Math.min(item.qty + 1, CATALOG[item.id].maxQty || MAX_QTY);
      else if (e.target.closest(".cart-dec")) { item.qty--; if (item.qty < 1) cart = cart.filter(function (i) { return i !== item; }); }
      else return;
      save(cart); render();
    }
  });
  fab.addEventListener("click", openDrawer);
  scrim.addEventListener("click", closeDrawer);
  shell.querySelector(".cart-drawer .cart-x").addEventListener("click", closeDrawer);
  document.addEventListener("keydown", function (e) { if (e.key === "Escape" && drawer.classList.contains("open")) closeDrawer(); });

  /* ---------- eGift code ---------- */
  var SITE_PROMOS = /^\s*BLACK\s*FRIDAY\s*$/i; // checked by our server (works with card, PayPal and Venmo)
  function applyCode() {
    var code = codeInput.value.trim();
    if (!code) { codeMsg.textContent = "Enter the code from your email."; codeInput.focus(); return; }
    // Anything that isn't an SSC- eGift/class code is a promo code (e.g. SANTA5): Stripe checks it at payment.
    if (!/^\s*SSC[-\s]?/i.test(code) && !SITE_PROMOS.test(code)) {
      promoState = { code: code.toUpperCase().replace(/[^A-Z0-9_-]/g, "") };
      giftState = null; codeInput.value = promoState.code; render();
      codeMsg.className = "cart-code-msg is-good";
      codeMsg.innerHTML = "&#10003; Promo code " + esc(promoState.code) + " will be applied on the next step, where you'll see your discount." +
        ' <button type="button" class="cart-code-remove">Remove</button>';
      track("apply_promo", { code: promoState.code });
      return;
    }
    promoState = null;
    codeBtn.disabled = true; codeMsg.className = "cart-code-msg"; codeMsg.textContent = "Checking…";
    fetch("/api/gift-code", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ code: code, email: F.email.value.trim() }) })
      .then(function (r) { return r.json().catch(function () { return {}; }).then(function (d) { return { ok: r.ok, d: d }; }); })
      .then(function (x) {
        if (!x.ok) { giftState = null; codeMsg.className = "cart-code-msg is-bad"; codeMsg.textContent = x.d.error || "That code didn't work."; render(); return; }
        giftState = { code: x.d.code, creditsLeft: x.d.usableNow != null ? x.d.usableNow : x.d.creditsLeft, total: x.d.creditsLeft, kind: x.d.kind, expiring: x.d.expiring, onlyFor: x.d.onlyFor || null, creditValue: x.d.creditValue || CREDIT_VALUE };
        if (giftState.onlyFor && !coverage().n) { var only = (x.d.onlyForNames || []).join(" or "); giftState = null; codeMsg.className = "cart-code-msg is-bad"; codeMsg.textContent = "This code is for " + only + ". Add it to your cart to use your code."; render(); return; }
        codeInput.value = x.d.code;
        render();
        var cov = coverage();
        if (x.d.kind === "promo") {
          codeMsg.className = "cart-code-msg is-good";
          codeMsg.innerHTML = "&#10003; " + esc(x.d.code) + ": " + money(cov.value) + " off your " + esc((x.d.onlyForNames || ["class"])[0]) + " ticket. One per person." +
            ' <button type="button" class="cart-code-remove">Remove</button>';
          track("apply_promo", { code: x.d.code });
          return;
        }
        codeMsg.className = "cart-code-msg is-good";
        codeMsg.innerHTML = "&#10003; " + esc(x.d.code) + " covers " + cov.n + (cov.n === 1 ? " class spot" : " class spots") +
          (x.d.creditsLeft > cov.n ? " (" + (x.d.creditsLeft - cov.n) + " left for next time" + (x.d.perBooking ? ", " + x.d.perBooking + " per booking" : "") + ")" : "") +
          (cov.topUp ? ". Each class on this code covers up to " + money(giftState.creditValue || CREDIT_VALUE) + ", so you'll pay the " + money(cov.topUp) + " premium event difference" : "") +
          (x.d.expiring ? ". Book your extra class by " + new Date(x.d.expiring.expiresAt).toLocaleDateString("en-US", { month: "long", day: "numeric" }) + "." : "") +
          ' <button type="button" class="cart-code-remove">Remove</button>';
        track("redeem_egift", { credits: cov.n });
      })
      .catch(function () { codeMsg.className = "cart-code-msg is-bad"; codeMsg.textContent = "Couldn't check the code right now. Please try again."; })
      .then(function () { codeBtn.disabled = false; });
  }
  codeBtn.addEventListener("click", applyCode);
  codeInput.addEventListener("keydown", function (e) { if (e.key === "Enter") { e.preventDefault(); applyCode(); } });
  codeMsg.addEventListener("click", function (e) {
    if (!e.target.closest(".cart-code-remove")) return;
    giftState = null; promoState = null; codeInput.value = ""; codeMsg.textContent = ""; render(); codeInput.focus();
  });

  /* ---------- checkout ---------- */
  function loadStripe() {
    return new Promise(function (resolve, reject) {
      if (window.Stripe) return resolve();
      var s = document.createElement("script");
      // Stripe.js must load directly from Stripe (dahlia build is required for the Checkout form).
      s.src = "https://js.stripe.com/dahlia/stripe.js";
      s.onload = resolve;
      s.onerror = reject;
      setTimeout(function () { reject(new Error("stripe_js_timeout")); }, 12000);
      document.head.appendChild(s);
    });
  }
  /* ---------- promo code on the payment step (applied through Stripe, e.g. SANTA5) ---------- */
  function setupPayPromo(actions, d) {
    var box = pay.querySelector(".cart-pay-promo"), input = box.querySelector("input"),
        btn = box.querySelector("button"), pm = box.querySelector(".cart-pay-promo-msg");
    pm.className = "cart-code-msg cart-pay-promo-msg"; pm.textContent = ""; input.value = "";
    if (!actions || typeof actions.applyPromotionCode !== "function" || d.promoApplied) {
      box.hidden = true;
      return;
    }
    box.hidden = false;
    function showApplied() {
      var s = actions.getSession ? actions.getSession() : null;
      var t = s && s.total && s.total.total ? s.total.total.amount : "";
      var disc = s && s.discountAmounts && s.discountAmounts[0];
      pm.className = "cart-code-msg cart-pay-promo-msg is-good";
      pm.innerHTML = "&#10003; " + esc(disc ? disc.displayName || input.value : input.value) + " applied" +
        (disc && disc.amount ? ": " + esc(disc.amount) + " off" : "") + (t ? ". New total " + esc(t) + "." : ".");
    }
    function apply(code) {
      code = String(code || "").trim().toUpperCase();
      if (!code) { pm.className = "cart-code-msg cart-pay-promo-msg is-bad"; pm.textContent = "Enter your promo code."; return Promise.resolve(); }
      btn.disabled = true; pm.className = "cart-code-msg cart-pay-promo-msg"; pm.textContent = "Applying…";
      return Promise.resolve(actions.applyPromotionCode(code)).then(function (r) {
        if (r && r.type === "error") {
          pm.className = "cart-code-msg cart-pay-promo-msg is-bad";
          pm.textContent = (r.error && r.error.message) || (code + " can't be used with this order.");
          if (promoState && promoState.code === code) promoState = null;
          return;
        }
        input.value = code; showApplied(); track("apply_promo", { code: code, step: "payment" });
      }).catch(function () {
        pm.className = "cart-code-msg cart-pay-promo-msg is-bad"; pm.textContent = "Couldn't apply that code. Please try again.";
      }).then(function () { btn.disabled = false; });
    }
    btn.onclick = function () { apply(input.value); };
    input.onkeydown = function (e) { if (e.key === "Enter") { e.preventDefault(); apply(input.value); } };
    if (promoState && promoState.code) apply(promoState.code);
  }

  function closePay() {
    if (embedded) { try { embedded.unmount ? embedded.unmount() : embedded.destroy(); } catch (e) {} embedded = null; }
    var pe = pay.querySelector(".cart-pay-error"); if (pe) pe.textContent = "";
    if (pay.open) pay.close();
  }
  shell.querySelector(".cart-pay-x").addEventListener("click", closePay);
  pay.addEventListener("cancel", function (e) { e.preventDefault(); closePay(); });

  var currentDetails = { purchaser: {}, attendees: {}, gifts: {} };
  function sessionPayload(extra) {
    var b = { items: cart.filter(function (l) { return !isPre(l.id); }), purchaser: currentDetails.purchaser, attendees: currentDetails.attendees, gifts: currentDetails.gifts || {}, intake: currentDetails.intake || {}, delivery: currentDetails.delivery, giftCode: giftState ? giftState.code : undefined, promoCode: promoState ? promoState.code : undefined };
    for (var k in extra) b[k] = extra[k];
    return JSON.stringify(b);
  }
  function requestSession(mode) {
    return fetch("/api/create-checkout", {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: sessionPayload({ mode: mode })
    }).then(function (r) {
      return r.json().catch(function () { return {}; }).then(function (d) {
        if (!r.ok) {
          var code = d.code || (r.status === 404 ? "function_not_deployed" : "http_" + r.status);
          var er = new Error(d.error || "Checkout isn't available right now."); er.friendly = true; er.server = true; er.code = code;
          if (window.console) console.warn("Checkout error:", code, d.detail || "");
          throw er;
        }
        return d;
      });
    }, function () { var er = new Error("Checkout isn't available right now."); er.friendly = true; er.server = true; er.code = "network"; throw er; });
  }
  function rememberPending() {
    try { localStorage.setItem(KEY + "Pending", JSON.stringify({ items: cart, value: total() })); } catch (e) {}
  }
  function showError(err) {
    var code = (err && err.code) || "stripe_js";
    msg.textContent = (err && err.friendly ? err.message : "Checkout couldn't start. Please try again in a moment.") +
      " You can also email seasculptclub@gmail.com to book. (" + code + ")";
  }
  // Backup: Stripe's own secure payment page. Used from the link in the payment window,
  // or automatically if the on-site payment form can't load in this browser.
  function goHosted() {
    checkoutBtn.disabled = true; checkoutBtn.textContent = "Opening secure checkout…";
    var alt = pay.querySelector(".cart-hosted"); if (alt) alt.disabled = true;
    return requestSession("hosted").then(function (d) {
      if (d.free) { closePay(); bookedWithGift(d); return; }
      if (!d.url) { var er = new Error("Checkout isn't available right now."); er.friendly = true; er.code = "no_url"; throw er; }
      rememberPending();
      window.location.href = d.url;
      return new Promise(function () {});
    }).catch(function (err) {
      closePay(); openDrawer(); showError(err);
      checkoutBtn.disabled = !cart.length; checkoutBtn.textContent = step === "details" ? "Continue to payment" : "Checkout";
      if (alt) alt.disabled = false;
    });
  }
  pay.querySelector(".cart-hosted").addEventListener("click", goHosted);

  // Record every preorder line (one sign-up per line) and take them out of the cart.
  function submitPreorders(purchaser) {
    var lines = cart.filter(function (l) { return isPre(l.id); });
    if (!lines.length) return Promise.resolve(0);
    return Promise.all(lines.map(function (l) {
      var it = CATALOG[l.id], data = new URLSearchParams();
      data.append("form-name", "newsletter"); data.append("email", purchaser.email); data.append("name", purchaser.name);
      if (purchaser.phone) data.append("phone", purchaser.phone);
      data.append("preorder", it.product); if (it.size) data.append("size", it.size);
      if (l.qty > 1) data.append("quantity", String(l.qty));
      data.append("interest", "preorder-cart");
      return fetch("/api/form", { method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded" }, body: data.toString() })
        .then(function (r) { if (!r.ok) throw new Error("preorder_failed"); });
    })).then(function () {
      cart = cart.filter(function (l) { return !isPre(l.id); }); save(cart);
      track("preorder", { items: gaItems(lines) });
      return lines.length;
    });
  }
  checkoutBtn.addEventListener("click", function () {
    if (!cart.length) return;
    msg.textContent = "";
    if (step === "cart") {
      // Signed in with everything we need? Skip straight to the quick questions.
      fillAccount();
      showStep(member && !validateAccount(readDetails()) ? "details" : "account");
      return;
    }
    if (step === "account") {
      var a = readDetails(), ap = validateAccount(a);
      if (ap) { detailsErr.textContent = ap[1]; var af = F[ap[0]]; if (af && af.focus) af.focus(); return; }
      saveDetails(a);
      if (!hasPaid()) {
        checkoutBtn.disabled = true; checkoutBtn.textContent = "Saving…";
        submitPreorders(a.purchaser).then(function (n) {
          closeDrawer(); render();
          showThanks("Your preorder" + (n > 1 ? "s are" : " is") + " saved. No payment today: we'll email " + esc(a.purchaser.email) + " when your merch is ready.", "Preorder placed &mdash; thank you!");
        }).catch(function () { detailsErr.textContent = "We couldn't save your preorder. Please try again."; checkoutBtn.disabled = false; checkoutBtn.textContent = "Place preorder"; });
        return;
      }
      showStep("details"); return;
    }
    var d = readDetails(), problem = validateDetails(d);
    if (problem) {
      detailsErr.textContent = problem[1];
      var field = typeof problem[0] === "string" ? F[problem[0]] : problem[0];
      if (field && field.focus) field.focus();
      return;
    }
    detailsErr.textContent = "";
    currentDetails = d; saveDetails(d);
    checkoutBtn.disabled = true; checkoutBtn.textContent = "Loading…";
    track("begin_checkout", { currency: "USD", value: total() / 100, items: gaItems(cart) });
    submitPreorders(d.purchaser).catch(function () {}).then(function () { return requestSession("embedded"); })
      .then(function (d) {
        if (d.free) { bookedWithGift(d); return; }
        return loadStripe().then(function () {
          var stripe = window.Stripe(d.publishableKey, { betas: ["custom_checkout_payment_form_1"] });
          if (typeof stripe.initCheckoutFormSdk !== "function") throw new Error("checkout_form_unavailable");
          var checkout = stripe.initCheckoutFormSdk({ clientSecret: Promise.resolve(d.clientSecret), appearance: APPEARANCE });
          var form = checkout.createForm({ layout: "expanded", expressCheckout: { paymentMethods: { applePay: "always", googlePay: "always" }, buttonTheme: { applePay: "black" } } });
          rememberPending();
          closeDrawer(); pay.showModal();
          embedded = form; form.mount("#cartCheckout");
          checkoutBtn.disabled = !cart.length; checkoutBtn.textContent = "Checkout";
          return checkout.loadActions().then(function (result) {
            if (result.type !== "success") throw new Error("checkout_actions_failed");
            setupPayPromo(result.actions, d);
            form.on("confirm", function (event) {
              var pe = pay.querySelector(".cart-pay-error"); pe.textContent = "";
              // On success Stripe sends the customer back to the Classes page (return_url).
              Promise.resolve(result.actions.confirm({ formConfirmEvent: event })).then(function (r) {
                if (r && r.type === "error" && r.error) pe.textContent = r.error.message || "Payment didn't go through. Please check your details and try again.";
              }).catch(function (error) {
                if (window.console) console.error("Payment confirmation error:", error);
                pe.textContent = "Payment didn't go through. Please check your details and try again.";
              });
            });
          });
        });
      })
      .catch(function (err) {
        if (err && err.code === "promo_invalid") {
          closePay(); openDrawer(); if (step !== "details") showStep("details");
          promoState = null; codeMsg.className = "cart-code-msg is-bad"; codeMsg.textContent = err.message || "That promo code didn't work."; render();
          checkoutBtn.disabled = !cart.length; checkoutBtn.textContent = "Continue to payment";
          return;
        }
        if (err && err.code === "gift_invalid") {
          closePay(); openDrawer(); if (step !== "details") showStep("details");
          giftState = null; codeMsg.className = "cart-code-msg is-bad"; codeMsg.textContent = err.message; render();
          checkoutBtn.disabled = !cart.length; codeInput.focus();
        } else if (err && (err.code === "invalid_details" || err.code === "price_not_configured")) {
          // Something the customer can fix (or an item not bookable online): stay on the details step.
          closePay(); openDrawer(); if (step !== "details") showStep("details");
          detailsErr.textContent = err.message;
          checkoutBtn.disabled = !cart.length; checkoutBtn.textContent = "Continue to payment";
        } else if (err && (err.code === "keys_missing" || err.code === "key_mode_mismatch")) {
          closePay(); openDrawer(); showError(err);
          checkoutBtn.disabled = !cart.length; checkoutBtn.textContent = "Continue to payment";
        } else {
          // The on-site form couldn't start: send the customer to Stripe's secure page instead.
          if (window.console) console.warn("On-site checkout unavailable, using Stripe page:", err);
          closePay();
          goHosted();
        }
      });
  });

  /* ---------- after payment: a few quick questions ---------- */
  var qDlg = shell.querySelector(".cart-q"), qForm = shell.querySelector(".cart-q-form");
  var qMsg = qForm.querySelector(".cart-q-msg"), qSend = qForm.querySelector(".cart-q-send");
  var qOther = qForm.querySelector(".cart-q-other"), qBooking = null, qThanks = "";
  qForm.qheard.addEventListener("change", function () { qOther.hidden = qForm.qheard.value !== "Other"; });
  function askQuestions(bookingId, withClass, thanksText) {
    qThanks = thanksText;
    if (!bookingId || typeof qDlg.showModal !== "function") { showThanks(thanksText); return; }
    qBooking = bookingId;
    qForm.querySelector(".cart-q-class").hidden = !withClass;
    qMsg.textContent = "";
    qDlg.showModal();
  }
  function finishQuestions() { if (qDlg.open) qDlg.close(); showThanks(qThanks); }
  function sendAnswers(body, tries) {
    return fetch("/api/booking-questions", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) })
      .then(function (r) {
        if ((r.status === 404 || r.status === 409) && tries > 0) return new Promise(function (res) { setTimeout(res, 2000); }).then(function () { return sendAnswers(body, tries - 1); });
        if (!r.ok) throw new Error("save_failed");
      });
  }
  qForm.addEventListener("submit", function (e) {
    e.preventDefault();
    var body = { bookingId: qBooking, heard: qForm.qheard.value, heardOther: qForm.qheardOther.value.trim(), injuries: qForm.qinjuries.value.trim() };
    if (!body.heard && !body.injuries) { finishQuestions(); return; }
    qSend.disabled = true; qMsg.textContent = "Saving…";
    sendAnswers(body, 6).then(function () { track("booking_questions", { heard: body.heard }); finishQuestions(); })
      .catch(function () { qMsg.textContent = "Couldn't save your answers. You can reply to your confirmation email instead."; })
      .then(function () { qSend.disabled = false; });
  });
  qForm.querySelector(".cart-q-skip").addEventListener("click", finishQuestions);
  qDlg.addEventListener("cancel", function (e) { e.preventDefault(); finishQuestions(); });

  function showThanks(text, title) {
    var note = document.createElement("div");
    note.className = "cart-thanks"; note.setAttribute("role", "status");
    note.innerHTML = '<div><strong>' + (title || "You&rsquo;re booked &mdash; thank you!") + '</strong> ' + text + '</div>' +
      '<button type="button" aria-label="Dismiss">&times;</button>';
    note.querySelector("button").addEventListener("click", function () { note.remove(); });
    document.body.appendChild(note);
  }
  // Everything was covered by an eGift: booked without payment.
  function bookedWithGift(d) {
    var hadClass = hasClass();
    track("purchase", { transaction_id: d.ref, currency: "USD", value: 0, coupon: "egift", items: gaItems(cart) });
    cart = []; save(cart); giftState = null; promoState = null; codeInput.value = ""; codeMsg.textContent = "";
    try { sessionStorage.removeItem(DETAILS_KEY); } catch (e) {}
    closeDrawer(); render();
    checkoutBtn.textContent = "Checkout";
    askQuestions(d.bookingId, hadClass, "Your code covered it. Your confirmation (ref " + esc(d.ref || "") + ") is on its way to your email.");
  }

  /* ---------- PayPal (shown only when the server says it's set up; ?paypal=preview for testing) ---------- */
  var ppWrap = shell.querySelector(".cart-paypal"), ppBtns = shell.querySelector(".cart-paypal-btns"), ppNote = shell.querySelector(".cart-paypal-note");
  var ppConfig = null, ppSdk = null, ppRendered = false, fineEl = shell.querySelector(".cart-fine");
  (function () {
    var preview = false;
    try {
      if (/[?&]paypal=preview\b/.test(location.search)) sessionStorage.setItem("sscPaypalPreview", "1");
      if (/[?&]paypal=off\b/.test(location.search)) sessionStorage.removeItem("sscPaypalPreview");
      preview = sessionStorage.getItem("sscPaypalPreview") === "1";
    } catch (e) {}
    fetch("/api/paypal-config" + (preview ? "?preview=1" : "")).then(function (r) { return r.ok ? r.json() : null; })
      .then(function (c) { if (c && c.enabled && c.clientId) { ppConfig = c; render(); } }).catch(function () {});
  })();
  function ppSay(text, bad) { ppNote.textContent = text || ""; ppNote.className = "cart-paypal-note" + (bad ? " is-bad" : ""); }
  function loadPaypalSdk() {
    if (ppSdk) return ppSdk;
    ppSdk = new Promise(function (resolve, reject) {
      var sc = document.createElement("script");
      sc.src = "https://www.paypal.com/sdk/js?client-id=" + encodeURIComponent(ppConfig.clientId) + "&currency=USD&intent=capture&components=buttons&enable-funding=venmo&disable-funding=card";
      sc.setAttribute("data-page-type", "checkout");
      sc.onload = function () { window.paypal ? resolve(window.paypal) : reject(new Error("no_paypal")); };
      sc.onerror = function () { ppSdk = null; reject(new Error("paypal_sdk")); };
      document.head.appendChild(sc);
    });
    return ppSdk;
  }
  var ppFunding = "paypal";
  function renderPaypal(due) {
    if (!ppWrap) return;
    var show = !!ppConfig && step === "details" && cart.length > 0 && due > 0 && !promoState;
    ppWrap.hidden = !show;
    fineEl.textContent = cart.length && !hasPaid() ? "Preorders: no payment today. We'll email you when your merch is ready." : ppConfig && step === "details" ? "Secure payment by Stripe or PayPal. A receipt is emailed to you after checkout." : "Secure payment by Stripe. A receipt is emailed to you after checkout.";
    if (ppConfig && step === "details" && promoState && due > 0) { ppWrap.hidden = false; ppBtns.hidden = true; ppSay("Promo codes work with card payment, so PayPal isn't available with a promo code."); return; }
    ppBtns.hidden = false;
    if (!show || ppRendered) return;
    ppRendered = true;
    loadPaypalSdk().then(function (paypal) {
      return paypal.Buttons({
        style: { layout: "vertical", color: "gold", shape: "pill", label: "paypal", height: 46, tagline: false },
        onClick: function (data, actions) {
          ppSay("");
          ppFunding = data && data.fundingSource === "venmo" ? "venmo" : "paypal";
          var d = readDetails(), problem = validateDetails(d);
          if (problem) {
            detailsErr.textContent = problem[1];
            var el = typeof problem[0] === "string" ? F[problem[0]] : problem[0];
            if (el && el.focus) el.focus();
            return actions.reject();
          }
          currentDetails = d; saveDetails(d);
          track("begin_checkout", { currency: "USD", value: total() / 100, payment_type: "paypal", items: gaItems(cart) });
          return submitPreorders(d.purchaser).catch(function () {}).then(function () { return actions.resolve(); });
        },
        createOrder: function (data) {
          var funding = data && data.paymentSource === "venmo" ? "venmo" : (ppFunding || "paypal");
          return fetch("/api/create-checkout", { method: "POST", headers: { "Content-Type": "application/json" }, body: sessionPayload({ provider: "paypal", funding: funding }) })
            .then(function (r) { return r.json().catch(function () { return {}; }).then(function (d) { return { ok: r.ok, d: d }; }); })
            .then(function (x) {
              if (!x.ok || !x.d.paypalOrderId) {
                ppSay(x.d.error || "PayPal couldn't start. Please try again or pay by card.", true);
                if (x.d.code === "gift_invalid") { giftState = null; render(); }
                throw new Error(x.d.code || "paypal_create_failed");
              }
              return x.d.paypalOrderId;
            });
        },
        onApprove: function (data, actions) {
          ppSay("Confirming your payment…");
          return fetch("/api/paypal-capture", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ orderID: data.orderID }) })
            .then(function (r) { return r.json().catch(function () { return {}; }).then(function (d) { return { ok: r.ok, d: d }; }); })
            .then(function (x) {
              if (!x.ok && x.d.restart) { ppSay(x.d.error || "Please choose another payment method in PayPal.", true); return actions.restart(); }
              if (!x.ok) { ppSay(x.d.error || "PayPal couldn't complete the payment. You haven't been charged.", true); return; }
              paidWithPaypal(x.d, data.orderID);
            })
            .catch(function () { ppSay("We couldn't confirm the payment. If PayPal shows it as paid, your confirmation email will arrive shortly.", true); });
        },
        onCancel: function (data) {
          ppSay("PayPal payment cancelled. You haven't been charged, and your cart is still here.");
          if (data && data.orderID) fetch("/api/paypal-cancel", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ orderID: data.orderID }) }).catch(function () {});
        },
        onError: function () { if (!ppNote.textContent) ppSay("PayPal had a problem. Please try again or pay by card.", true); }
      }).render(ppBtns);
    }).catch(function () { ppRendered = false; ppWrap.hidden = true; });
  }
  function paidWithPaypal(d, orderID) {
    var hadClass = hasClass(), value = total();
    track("purchase", { transaction_id: d.ref || orderID, currency: "USD", value: value / 100, payment_type: "paypal", items: gaItems(cart) });
    cart = []; save(cart); giftState = null; promoState = null; codeInput.value = ""; codeMsg.textContent = ""; ppSay("");
    try { sessionStorage.removeItem(DETAILS_KEY); } catch (e) {}
    closeDrawer(); render(); checkoutBtn.textContent = "Checkout";
    if (d.pendingReview) { showThanks("PayPal is reviewing your payment. We'll email your confirmation as soon as it clears (ref " + esc(d.ref || "") + ")."); return; }
    askQuestions("pp_" + orderID, hadClass, "Paid with PayPal. Your confirmation (ref " + esc(d.ref || "") + ") is on its way to your email.");
  }

  /* ---------- direct links: any page with ?book=<item> adds it to the cart and opens checkout ---------- */
  (function () {
    var qs = new URLSearchParams(location.search), id = qs.get("book");
    if (!id) return;
    qs.delete("book");
    history.replaceState(null, "", location.pathname + (qs.toString() ? "?" + qs : "") + location.hash);
    var p = CATALOG[id];
    if (!p) return;
    if (p.date && p.date < TODAY_ET) { showToast(p.name + " has already happened. See what's coming up below."); return; }
    if (!cart.some(function (i) { return i.id === id; })) add(id);
    track("direct_link", { item: id });
    openDrawer();
  })();

  /* ---------- return from a completed payment ---------- */
  var q = new URLSearchParams(location.search);
  if (q.get("checkout") === "complete") {
    var pending = null;
    try { pending = JSON.parse(localStorage.getItem(KEY + "Pending") || "null"); localStorage.removeItem(KEY + "Pending"); } catch (e) {}
    if (pending) {
      track("purchase", { transaction_id: q.get("session_id") || undefined, currency: "USD", value: pending.value / 100, items: gaItems(pending.items) });
    }
    cart = []; save(cart);
    try { sessionStorage.removeItem(DETAILS_KEY); } catch (e) {}
    var hadClassPaid = !pending || (pending.items || []).some(function (i) { return CATALOG[i.id] && CATALOG[i.id].kind === "class"; });
    askQuestions(q.get("session_id"), hadClassPaid, "Your booking confirmation and receipt are on their way to your email.");
    history.replaceState(null, "", location.pathname + location.hash);
  }

  render();
})();
