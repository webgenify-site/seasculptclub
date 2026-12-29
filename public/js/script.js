// ---------- Short links (/privates, /parties) when previewing the files directly ----------
// On seasculptclub.com Cloudflare serves /privates and /parties. Opened straight from a folder
// (or a plain local server) those addresses don't exist, so point them at the page files instead.
(function () {
  var local = location.protocol === "file:" || /^(localhost|127\.0\.0\.1)$/.test(location.hostname);
  if (!local) return;
  var map = { "/privates": "privates.html", "/private": "privates.html", "/parties": "bachelorette.html" };
  function fix() {
    Array.prototype.forEach.call(document.querySelectorAll("a[href^='/p']"), function (a) {
      var h = a.getAttribute("href"), m = h.match(/^(\/[a-z]+)(#.*)?$/);
      if (m && map[m[1]]) a.setAttribute("href", map[m[1]] + (m[2] || ""));
    });
  }
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", fix); else fix();
})();

document.addEventListener("DOMContentLoaded", function () {
  const toggle = document.getElementById("menuToggle");
  const navlinks = document.getElementById("navlinks");
  if (toggle && navlinks) {
    toggle.addEventListener("click", () => navlinks.classList.toggle("open"));
    navlinks.querySelectorAll("a").forEach((a) =>
      a.addEventListener("click", () => navlinks.classList.remove("open"))
    );
  }

  // Website forms (saved + emailed by /api/form): submit via fetch so we can show an inline confirmation
  // without a full page reload/redirect.
  const contactForm = document.getElementById("contactForm");
  if (contactForm) {
    // Spam bot: stop it here (before the page's other listeners see it) and just show "sent".
    window.addEventListener("submit", function (e) {
      if (e.target !== contactForm) return;
      const d = new FormData(contactForm);
      if (!looksLikeSpam(d.get("name"), d.get("message"))) return;
      e.preventDefault(); e.stopImmediatePropagation();
      const f = document.getElementById("contactFields"), c = contactForm.querySelector(".confirm");
      if (f) f.style.display = "none";
      if (c) c.style.display = "block";
    }, true);
    contactForm.addEventListener("submit", function (e) {
      e.preventDefault();

      const form = e.target;
      const fields = document.getElementById("contactFields");
      const confirmMsg = form.querySelector(".confirm");
      const errorMsg = form.querySelector(".form-error");
      const data = new FormData(form);

      fetch("/api/form", {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams(data).toString(),
      })
        .then((r) => {
          if (!r.ok) throw new Error("HTTP " + r.status);
          if (errorMsg) errorMsg.style.display = "none";
          if (fields) fields.style.display = "none";
          if (confirmMsg) confirmMsg.style.display = "block";
        })
        .catch(() => {
          if (errorMsg) errorMsg.style.display = "block";
        });
    });
  }

  // ---------- Email signup popup ----------
  initSignupPopup();
  initFooterSignupForm();
  initConversionTracking();
});

// ---------- GA4 conversion tracking prep ----------
// Only fires events that correspond to real, existing functionality on this
// site (page views of specific pages, and actual form submissions). Does not
// fabricate events for functionality that doesn't exist yet (ticketing,
// checkout, purchases) — those require an external platform integration.
function initConversionTracking() {
  if (typeof gtag !== "function") return;

  var path = window.location.pathname;

  // view_private_events: fires on the actual Private Pilates Parties page.
  if (path.indexOf("bachelorette.html") !== -1 || /^\/parties\/?$/.test(path)) {
    gtag("event", "view_private_events", { page_path: path });
  }

  // view_event: fires on the actual Events page.
  if (path.indexOf("events.html") !== -1) {
    gtag("event", "view_event", { page_path: path });
  }

  // HubSpot embedded form submissions: HubSpot posts a message to the parent
  // window when a visitor submits one of its embedded forms. We listen for
  // that and fire a page-appropriate GA4 event — private_event_inquiry on
  // pages framed around private Pilates parties, partner_inquiry on pages
  // framed around business/wellness partnerships. Same underlying HubSpot
  // form, different intent depending on which page it was submitted from.
  window.addEventListener("message", function (event) {
    if (!event.data || event.data.type !== "hsFormCallback") return;
    if (event.data.eventName !== "onFormSubmitted") return;

    var isPartnerPage =
      path.indexOf("wellness.html") !== -1 ||
      path.indexOf("collaborate.html") !== -1;

    var eventName = isPartnerPage ? "partner_inquiry" : "private_event_inquiry";
    gtag("event", eventName, { page_path: path });
  });
}

function initFooterSignupForm() {
  var footerForms = document.querySelectorAll(".footer-signup-form");
  footerForms.forEach(function (form) {
    form.addEventListener("submit", function (e) {
      e.preventDefault();
      var wrapper = form.parentElement;
      var successMsg = wrapper.querySelector(".footer-signup-confirm");
      var errorMsg = wrapper.querySelector(".footer-signup-error");
      var data = new URLSearchParams();
      data.append("form-name", "newsletter");
      data.append("email", form.email.value);

      fetch("/api/form", {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded" },
        body: data.toString(),
      })
        .then(function (r) {
          if (!r.ok) throw new Error("HTTP " + r.status);
          if (errorMsg) errorMsg.style.display = "none";
          form.style.display = "none";
          if (successMsg) successMsg.style.display = "block";
          if (typeof gtag === "function") {
            gtag("event", "email_signup", { form_location: "footer" });
          }
        })
        .catch(function () {
          if (errorMsg) errorMsg.style.display = "block";
        });
    });
  });
}

function initSignupPopup() {
  var STORAGE_KEY = "seaSculptPopupV8";
  var DELAY_MS = 2500;
  // From Jan 4, 2027 (Eastern, Florida launch day) people pick New Jersey or Florida first. Add ?popup=preview to any page to see it early.
  var FL_FROM = "2027-01-04", preview = /[?&]popup=preview/.test(location.search), todayET;
  try { todayET = new Intl.DateTimeFormat("en-CA", { timeZone: "America/New_York", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date()); } catch (e) { todayET = new Date().toISOString().slice(0, 10); }
  var regions = preview || todayET >= FL_FROM, region = "";
  // Brevo sign-up form tied only to the "Sea Sculpt Florida" list. Must be sent from the browser: Brevo drops it when sent from our server.
  var FL_FORM = "https://be458ba6.sibforms.com/serve/MUIFAPjGj_hslkR6B0OqEBJ4MtoTLQsBxnrw6Pj8M70n-PHGyB_7omcIjXRS-1Nr-Fiwb-NAxkJULW0_CmchH1hG6r33fTb21wpEopxOG6OMkvjNRgaEAKbX_lLgI_tnEdfen3iasztTCYHkDft5LDYnGZdiVsGouv2Kc_L3R_rFi9-zuUS8bnKrS43aTqpka8h8Xau1CeJVuwWBsA==?isAjax=1";

  var overlay = document.createElement("div");
  overlay.className = "signup-popup-overlay club-pop";
  overlay.innerHTML =
    '<div class="club-pop-card club-pop-beach" role="dialog" aria-modal="true" aria-labelledby="clubPopTitle">' +
      '<button type="button" class="signup-popup-close club-pop-close" aria-label="Close">&times;</button>' +
      '<div class="club-pop-inner">' +
        '<div class="club-pop-form-wrap club-pop-box">' +
          '<h3 id="clubPopTitle" class="club-pop-sr">Join the Club. Be the first to hear about new classes, events and exclusive discounts.</h3>' +
          (regions ? '<div class="club-pop-regions" role="radiogroup" aria-label="Where will you take class?">' +
            '<button type="button" role="radio" aria-checked="false" data-region="nj">New Jersey</button>' +
            '<button type="button" role="radio" aria-checked="false" data-region="fl">Florida</button></div>' : '') +
          '<form class="club-pop-form" novalidate>' +
            '<label class="club-pop-sr" for="clubPopEmail">Email address</label>' +
            '<input id="clubPopEmail" type="email" name="email" placeholder="Your email" autocomplete="email" required>' +
            '<button type="submit">Join</button>' +
          '</form>' +
          '<p class="club-pop-msg" role="alert"></p>' +
        '</div>' +
        '<div class="club-pop-done club-pop-box" hidden>' +
          '<p class="club-pop-done-text">You&rsquo;re in. Welcome to the club!</p>' +
        '</div>' +
        '<a href="classes.html#events" class="club-pop-find">Ready to move? Find your class &rarr;</a>' +
      '</div>' +
    '</div>';
  if (regions) overlay.classList.add("has-regions");
  document.body.appendChild(overlay);

  var form = overlay.querySelector(".club-pop-form"), msg = overlay.querySelector(".club-pop-msg");
  function remember() { try { localStorage.setItem(STORAGE_KEY, "1"); } catch (e) {} }
  function openPopup(source) {
    overlay.classList.add("open");
    if (typeof gtag === "function") gtag("event", "popup_open", { source: source });
    setTimeout(function () { var i = overlay.querySelector("#clubPopEmail"); if (i && source === "button") i.focus(); }, 200);
  }
  function closePopup() { overlay.classList.remove("open"); remember(); }

  overlay.querySelector(".club-pop-close").addEventListener("click", closePopup);
  overlay.addEventListener("click", function (e) { if (e.target === overlay) closePopup(); });
  document.addEventListener("keydown", function (e) { if (e.key === "Escape" && overlay.classList.contains("open")) closePopup(); });
  overlay.querySelector(".club-pop-find").addEventListener("click", function () {
    if (typeof gtag === "function") gtag("event", "popup_click", { event_name: "find_your_class_popup" });
    remember();
  });

  // HubSpot collects sign-ups from normal forms and passes them to the main (NJ) Brevo list.
  // So the form is marked "do not collect" unless New Jersey is picked, and swapped for a clean copy when the choice changes.
  function setRegion(r) {
    region = r;
    overlay.querySelectorAll("[data-region]").forEach(function (b) { b.setAttribute("aria-checked", String(b.getAttribute("data-region") === r)); });
    overlay.querySelector(".club-pop-find").setAttribute("href", r === "fl" ? "/florida#events" : "classes.html#events");
    var fresh = form.cloneNode(true); fresh.email.value = form.email.value;
    if (r === "nj") fresh.removeAttribute("data-hs-do-not-collect"); else fresh.setAttribute("data-hs-do-not-collect", "true");
    form.parentNode.replaceChild(fresh, form); form = fresh; form.addEventListener("submit", onSubmit); msg.textContent = "";
  }
  form.addEventListener("submit", onSubmit);
  if (regions) {
    setRegion(/^\/florida/.test(location.pathname) ? "fl" : "");
    overlay.querySelectorAll("[data-region]").forEach(function (b) { b.addEventListener("click", function () { setRegion(b.getAttribute("data-region")); form.email.focus(); }); });
  }
  function onSubmit(e) {
    e.preventDefault();
    var email = form.email.value.trim();
    if (regions && !region) { msg.textContent = "Pick New Jersey or Florida first."; return; }
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email)) { msg.textContent = "Please enter a valid email address."; form.email.focus(); return; }
    msg.textContent = "";
    var isFl = region === "fl";
    var btn = form.querySelector("button"); btn.disabled = true; btn.textContent = "Joining…";
    var data = new URLSearchParams(); data.append("form-name", isFl ? "florida-list" : "newsletter"); data.append("email", email);
    fetch("/api/form", { method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded" }, body: data.toString() })
      .then(function (r) {
        if (!r.ok) throw new Error("HTTP " + r.status);
        if (isFl) { try { fetch(FL_FORM, { method: "POST", mode: "no-cors", keepalive: true, body: new URLSearchParams({ EMAIL: email, email_address_check: "", locale: "en" }) }).catch(function () {}); } catch (err) {}
          overlay.querySelector(".club-pop-done-text").textContent = "You\u2019re on the Florida list. See you by the sea!"; }
        overlay.querySelector(".club-pop-form-wrap").hidden = true;
        overlay.querySelector(".club-pop-done").hidden = false;
        remember();
        if (typeof gtag === "function") gtag("event", "email_signup", { form_location: isFl ? "popup_florida" : "popup" });
      })
      .catch(function () { msg.textContent = "Something went wrong. Please try again."; })
      .then(function () { btn.disabled = false; btn.textContent = "Join"; });
  }

  // "Join the Club" banner buttons open the popup instead of jumping to the footer.
  document.querySelectorAll(".club-banner-btn").forEach(function (a) {
    a.addEventListener("click", function (e) { e.preventDefault(); openPopup("button"); });
  });

  // Shown once to new visitors (not on checkout/account pages).
  var quiet = /\/(account|bookings|waiver|privacy|terms)(\.html)?$/.test(location.pathname) || /[?&](checkout|book|login)=/.test(location.search);
  var seen = false; try { seen = !!localStorage.getItem(STORAGE_KEY); } catch (e) {}
  if ((!seen || preview) && !quiet) setTimeout(function () { if (!document.querySelector("dialog[open]") && !document.querySelector(".cart-drawer.open")) openPopup("auto"); }, DELAY_MS);
}

// Footer banner email signup (same newsletter list as the popup and footer form).
document.addEventListener("DOMContentLoaded", function () {
  document.querySelectorAll(".club-banner-form").forEach(function (form) {
    var box = form.closest(".club-banner-signup"), msg = box.querySelector(".club-banner-msg"), done = box.querySelector(".club-banner-done");
    function say(t) { msg.innerHTML = t ? "<span>" + t + "</span>" : ""; }
    form.addEventListener("submit", function (e) {
      e.preventDefault();
      var email = form.email.value.trim();
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email)) { say("Please enter a valid email address."); form.email.focus(); return; }
      var nameEl = form.querySelector('input[name="name"]');
      if (nameEl && !nameEl.value.trim()) { say("Please enter your name."); nameEl.focus(); return; }
      if (form.querySelector('input[name="size"]') && !form.querySelector('input[name="size"]:checked')) { say("Please pick a size."); return; }
      say("");
      var btn = form.querySelector("button"), label = btn.textContent; btn.disabled = true; btn.textContent = "Joining…";
      var data = new URLSearchParams(); data.append("form-name", "newsletter"); data.append("email", email); if (nameEl) data.append("name", nameEl.value.trim());
      form.querySelectorAll('input[type="hidden"], input[type="radio"]:checked').forEach(function (h) { data.append(h.name, h.value); });
      fetch("/api/form", { method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded" }, body: data.toString() })
        .then(function (r) {
          if (!r.ok) throw new Error("HTTP " + r.status);
          form.hidden = true; done.hidden = false;
          try { localStorage.setItem("seaSculptPopupV8", "1"); } catch (err) {}
          if (typeof gtag === "function") gtag("event", "email_signup", { form_location: "footer_banner" });
        })
        .catch(function () { say("Something went wrong. Please try again."); })
        .then(function () { btn.disabled = false; btn.textContent = label; });
    });
  });
});

// Defensive autoplay for the hero videos: some mobile browsers (iOS Safari in
// particular) can silently refuse to autoplay even with the muted/playsinline
// attributes set, especially right after a media-query-driven display swap.
// Explicitly setting .muted and calling .play() covers those edge cases.
document.addEventListener("DOMContentLoaded", function () {
  var heroVideos = document.querySelectorAll(".hero-video");
  heroVideos.forEach(function (video) {
    video.muted = true;
    var tryPlay = function () {
      var playPromise = video.play();
      if (playPromise && playPromise.catch) {
        playPromise.catch(function () {
          // Autoplay blocked; retry once the video is confirmed loaded.
          video.addEventListener("loadeddata", function () {
            video.play().catch(function () {});
          }, { once: true });
        });
      }
    };
    if (video.readyState >= 2) {
      tryPlay();
    } else {
      video.addEventListener("loadeddata", tryPlay, { once: true });
    }
  });
});

// ---------- Light motion: gentle fade-up on scroll ----------
// Content is fully visible without JS; motion is skipped for reduced-motion users.
(function () {
  if (!("IntersectionObserver" in window)) return;
  if (window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
  var SEL = [
    "main section h2", "section > .wrap > h2", ".ed-head", ".hx-head", ".cl-head", ".co-head",
    ".cl-dates li", ".hx-review", ".ed-way", ".mw-card", ".pv-card", ".co-card", ".value-card",
    ".cl-pack", ".cl-offer", ".cl-event", ".split-photo", ".split-text", ".hx-portrait",
    ".partner-wall li", ".pp2-card", ".pp-panel", ".strip-photo", ".co-gallery figure",
    ".hubspot-form-card", ".mantra-words", ".taggbox-widget-container", ".cl-feature-img", ".cl-feature-copy"
  ].join(",");
  function init() {
    var els = Array.prototype.filter.call(document.querySelectorAll(SEL), function (el) {
      return !el.closest("header, footer, dialog, .cart-drawer, .signup-popup-overlay, #upcoming");
    });
    if (!els.length) return;
    document.documentElement.classList.add("ss-motion");
    var io = new IntersectionObserver(function (entries) {
      entries.forEach(function (e) {
        if (!e.isIntersecting) return;
        e.target.classList.add("is-in");
        io.unobserve(e.target);
      });
    }, { rootMargin: "0px 0px -8% 0px", threshold: 0.08 });
    els.forEach(function (el) {
      // small stagger between siblings in the same row/list
      var i = 0, s = el.previousElementSibling;
      while (s && i < 4) { if (s.matches && s.matches(SEL)) i++; s = s.previousElementSibling; }
      el.style.setProperty("--ss-delay", (i * 70) + "ms");
      el.classList.add("ss-reveal");
      io.observe(el);
    });
    // safety: never leave anything hidden
    setTimeout(function () { els.forEach(function (el) { el.classList.add("is-in"); }); }, 6000);
  }
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", init); else init();
})();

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
