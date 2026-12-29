/* New Year's decor (Dec 28, 2026 – Jan 15, 2027 ET). Turns itself off after Jan 15.
   To remove early: delete this file's <script> tags. All styles live in this file. */
(function () {
  if (window.__sscNY) return; window.__sscNY = true;
  if (Date.now() > Date.parse("2027-01-16T05:00:00Z")) return; // end of Jan 15, Eastern

  var GOLD = "#C9A24D", GOLD2 = "#E3C57A", BUTTER = "#FFF3A6", BLUE = "#B7D7F2", NAVY = "#1E3A55";
  function star(x, y, r, c) { // 4-point sparkle
    var s = r * 0.28;
    return '<path d="M' + x + ' ' + (y - r) + 'Q' + (x + s) + ' ' + (y - s) + ' ' + (x + r) + ' ' + y + 'Q' + (x + s) + ' ' + (y + s) + ' ' + x + ' ' + (y + r) + 'Q' + (x - s) + ' ' + (y + s) + ' ' + (x - r) + ' ' + y + 'Q' + (x - s) + ' ' + (y - s) + ' ' + x + ' ' + (y - r) + 'Z" fill="' + c + '"/>';
  }
  function bit(x, y, w, h, rot, c) { return '<rect x="' + (x - w / 2) + '" y="' + (y - h / 2) + '" width="' + w + '" height="' + h + '" rx="1" fill="' + c + '" transform="rotate(' + rot + ' ' + x + ' ' + y + ')"/>'; }
  function dot(x, y, r, c) { return '<circle cx="' + x + '" cy="' + y + '" r="' + r + '" fill="' + c + '"/>'; }
  function uri(svg) { return 'url("data:image/svg+xml,' + encodeURIComponent(svg) + '")'; }

  // Confetti strip that hangs under the header
  var strip = '<svg xmlns="http://www.w3.org/2000/svg" width="240" height="40" viewBox="0 0 240 40">' +
    bit(14, 9, 9, 4, 30, GOLD) + dot(34, 20, 2.4, NAVY) + star(54, 11, 6, GOLD2) + bit(76, 24, 8, 3.5, -40, BLUE) +
    dot(94, 8, 2, GOLD) + bit(112, 17, 10, 4, 65, BUTTER) + star(134, 26, 4.5, GOLD) + dot(152, 12, 2.6, BLUE) +
    bit(170, 6, 8, 3.5, -20, NAVY) + star(190, 16, 7, GOLD) + bit(212, 28, 9, 4, 15, GOLD2) + dot(228, 10, 1.8, NAVY) +
    dot(62, 31, 1.6, GOLD) + dot(124, 4, 1.4, NAVY) + dot(200, 34, 1.6, BLUE) + '</svg>';
  // Sparkle cluster for section corners and the account header
  var burst = '<svg xmlns="http://www.w3.org/2000/svg" width="120" height="120" viewBox="0 0 120 120">' +
    star(60, 52, 26, GOLD) + star(96, 22, 10, GOLD2) + star(24, 92, 9, GOLD2) + star(98, 90, 6, GOLD) +
    dot(28, 30, 2.6, GOLD) + dot(84, 62, 2, NAVY) + dot(44, 106, 2, GOLD) + bit(16, 60, 8, 3.5, 35, BLUE) + bit(108, 50, 8, 3.5, -30, BUTTER) + '</svg>';
  var night = '<svg xmlns="http://www.w3.org/2000/svg" width="320" height="200" viewBox="0 0 320 200">' +
    star(30, 30, 5, GOLD2) + dot(80, 70, 1.6, "#fff") + star(140, 24, 3.5, "#fff") + dot(190, 110, 2, GOLD2) + star(250, 46, 6, GOLD) +
    dot(300, 150, 1.6, "#fff") + star(60, 160, 4, GOLD) + dot(120, 130, 1.4, "#fff") + bit(220, 170, 8, 3.5, 40, GOLD2) + bit(280, 96, 7, 3, -25, BLUE) +
    bit(20, 100, 7, 3, 60, BUTTER) + dot(170, 60, 1.4, GOLD2) + '</svg>';

  // Disco ball on a string (silver facets, gold string, a sparkle)
  function disco(id) {
    var R = 40, cx = 50, cy = 70, f = "", seed = 7;
    function rnd() { seed = (seed * 9301 + 49297) % 233280; return seed / 233280; }
    var tones = ["#F4F6F8", "#DDE3EA", "#C3CCD6", "#A9B4C1", "#8E9BAA", "#FFFFFF", "#B7D7F2", "#E3C57A"];
    for (var row = -5; row < 5; row++) {
      var y = cy + row * 8, half = Math.sqrt(Math.max(0, R * R - Math.pow(y + 4 - cy, 2))), n = Math.max(2, Math.round(half / 4.4));
      var w = (2 * half) / n;
      for (var i = 0; i < n; i++) {
        var x = cx - half + i * w, lit = (x < cx - 6 && row < 0) ? 3 : 0;
        var t = tones[Math.min(tones.length - 1, Math.floor(rnd() * 5) + (rnd() < .12 ? 5 + Math.floor(rnd() * 3) - 5 : 0))];
        if (lit && rnd() < .5) t = "#FFFFFF";
        f += '<rect x="' + (x + .5).toFixed(1) + '" y="' + (y + .5) + '" width="' + (w - 1).toFixed(1) + '" height="7" fill="' + t + '"/>';
      }
    }
    return '<svg xmlns="http://www.w3.org/2000/svg" width="100" height="116" viewBox="0 0 100 116">' +
      '<defs><clipPath id="c' + id + '"><circle cx="' + cx + '" cy="' + cy + '" r="' + R + '"/></clipPath>' +
      '<radialGradient id="g' + id + '" cx="35%" cy="30%" r="75%"><stop offset="0" stop-color="#fff" stop-opacity=".55"/><stop offset=".55" stop-color="#fff" stop-opacity="0"/><stop offset="1" stop-color="#1E3A55" stop-opacity=".45"/></radialGradient></defs>' +
      '<line x1="50" y1="0" x2="50" y2="26" stroke="' + GOLD + '" stroke-width="1.6"/>' +
      '<rect x="45" y="25" width="10" height="7" rx="1.5" fill="' + GOLD + '"/>' +
      '<g clip-path="url(#c' + id + ')"><rect x="0" y="20" width="100" height="100" fill="#7F8C9B"/>' + f + '</g>' +
      '<circle cx="' + cx + '" cy="' + cy + '" r="' + R + '" fill="url(#g' + id + ')"/>' +
      '<circle cx="' + cx + '" cy="' + cy + '" r="' + R + '" fill="none" stroke="rgba(30,58,85,.25)" stroke-width="1"/>' +
      star(34, 52, 7, "#fff") + star(72, 92, 4, "#fff") + '</svg>';
  }
  function discoEl(cls, id) {
    var d = document.createElement("span"); d.className = "ny-disco " + cls; d.setAttribute("aria-hidden", "true");
    d.style.backgroundImage = uri(disco(id)); return d;
  }

  var css = [
    ".ny-disco{position:absolute;top:0;width:var(--w,72px);height:calc(var(--w,72px) * 1.16 + var(--drop,0px));pointer-events:none;z-index:3;background:no-repeat center bottom/var(--w,72px) auto;transform-origin:50% 0;animation:nySway 5s ease-in-out infinite alternate;}",
    ".ny-disco::before{content:'';position:absolute;left:50%;top:0;height:var(--drop,0px);border-left:1.6px solid " + GOLD + ";transform:translateX(-50%);}",
    "@keyframes nySway{from{transform:rotate(-3deg)}to{transform:rotate(3deg)}}",
    "@media(prefers-reduced-motion:reduce){.ny-disco{animation:none}}",
    ".ny-strip .ny-disco.ny-d1{left:3%;--w:66px;--drop:22px;top:0;}",
    ".ny-strip .ny-disco.ny-d2{right:3%;--w:52px;--drop:48px;top:0;animation-delay:-2.5s;}",
    ".acct-hero.is-ny .ny-disco.ny-d1{left:13%;--w:104px;--drop:24px;}",
    ".acct-hero.is-ny .ny-disco.ny-d2{right:20%;--w:78px;--drop:4px;animation-delay:-2.5s;}",
    "@media(max-width:700px){.ny-strip .ny-disco{display:none}.acct-hero.is-ny .ny-disco.ny-d1{left:4%;--w:50px;--drop:0px;}.acct-hero.is-ny .ny-disco.ny-d2{right:6%;--w:40px;--drop:0px;}.acct-hero.is-ny .ny-burst{display:none}}",
    ".ny-strip{position:absolute;left:0;right:0;bottom:0;height:0;z-index:5;pointer-events:none;transition:opacity .35s ease,transform .35s ease;}",
    ".ny-strip.ny-away{opacity:0;transform:translateY(-12px);}",
    ".ny-strip::before{content:'';position:absolute;left:0;right:0;top:-2px;height:40px;background:" + uri(strip) + " repeat-x left top/240px 40px;}",
    ".ny-host{position:relative;}",
    ".ny-burst{position:absolute;z-index:1;width:96px;height:96px;right:5%;top:18px;pointer-events:none;background:" + uri(burst) + " no-repeat center/contain;}",
    ".ny-burst.ny-left{right:auto;left:4%;}",
    "@media(max-width:700px){.ny-strip::before{height:30px;background-size:180px 30px;}.ny-burst{width:60px;height:60px;top:8px;right:10px;}.ny-burst.ny-left{display:none;}}",
    ".acct-hero.is-ny{position:relative;overflow:hidden;line-height:normal;display:flex;align-items:center;justify-content:center;min-height:clamp(360px,34vw,460px);padding:104px 20px 52px;",
    "background:" + uri(night) + " repeat center/320px 200px,radial-gradient(120% 90% at 50% 0%,#2B4D70 0%,#1E3A55 55%,#12305A 100%);}",
    ".acct-hero.is-ny .ny-burst{top:96px;width:120px;height:120px;right:9%;}",
    ".acct-hero.is-ny .ny-burst.ny-left{left:8%;right:auto;top:auto;bottom:34px;width:90px;height:90px;display:block;}",
    ".ny-card{position:relative;z-index:2;width:100%;max-width:560px;text-align:center;background:#FBF8F1;border:1px solid rgba(227,197,122,.7);border-radius:4px;padding:30px 34px 26px;box-shadow:0 22px 44px -22px rgba(0,0,0,.45);}",
    ".ny-eyebrow{display:block;font:500 .66rem/1 'Jost',sans-serif;letter-spacing:.3em;text-transform:uppercase;color:" + GOLD + ";}",
    ".ny-title{font-family:'Parisienne',cursive;font-weight:400;font-size:clamp(2.5rem,5.2vw,3.9rem);line-height:1.15;color:" + NAVY + ";margin:12px 0 0;}",
    ".ny-rule{display:block;width:46px;height:2px;margin:10px auto 12px;background:" + GOLD + ";}",
    ".ny-card p{margin:0 auto;max-width:40ch;font:italic 400 clamp(1.08rem,1.6vw,1.25rem)/1.45 'Cormorant Garamond',serif;color:" + NAVY + ";}",
    ".ny-sign{display:block;margin-top:14px;font:500 .62rem/1 'Jost',sans-serif;letter-spacing:.24em;text-transform:uppercase;color:rgba(30,58,85,.7);}",
    "@media(max-width:700px){.acct-hero.is-ny{min-height:0;padding:100px 16px 44px;}.acct-hero.is-ny .ny-burst{top:80px;right:10px;width:64px;height:64px;}.acct-hero.is-ny .ny-burst.ny-left{display:none;}.ny-card{padding:24px 18px 20px;}}"
  ].join("\n");
  var st = document.createElement("style"); st.textContent = css; document.head.appendChild(st);

  function burstEl(left) { var d = document.createElement("span"); d.className = "ny-burst" + (left ? " ny-left" : ""); d.setAttribute("aria-hidden", "true"); return d; }

  // 1. Confetti strip under the header (tucks away when you scroll down)
  var header = document.querySelector("body > header");
  if (header && !document.querySelector(".ny-strip")) {
    var g = document.createElement("div"); g.className = "ny-strip"; g.setAttribute("aria-hidden", "true");
    header.appendChild(g);
    if (!document.querySelector(".acct-hero")) { g.appendChild(discoEl("ny-d1", "s1")); g.appendChild(discoEl("ny-d2", "s2")); }
    var onScroll = function () { g.classList.toggle("ny-away", window.scrollY > 40); };
    window.addEventListener("scroll", onScroll, { passive: true }); onScroll();
  }

  // 2. A few gold sparkles on key sections (only where that section exists)
  [["#packs", 0], ["#gift-cards", 0], ["#upcoming", 0], ["#shop", 1], [".ed-reviews", 0], [".ed-signup", 0]].forEach(function (s) {
    var sec = document.querySelector(s[0]);
    if (!sec || sec.querySelector(".ny-burst") || getComputedStyle(sec).display === "none") return;
    sec.classList.add("ny-host"); sec.appendChild(burstEl(s[1]));
  });

  // 3. Account page header: New Year, New Mindset
  var h = document.querySelector(".acct-hero");
  if (h && !h.classList.contains("is-ny")) {
    h.classList.add("is-ny"); h.setAttribute("aria-label", "New Year, New Mindset");
    h.innerHTML = '<div class="ny-card"><span class="ny-eyebrow">Hello, 2027</span>' +
      '<h2 class="ny-title">New Year, New Mindset</h2><span class="ny-rule"></span>' +
      '<p>Fresh start, same sea breeze. Show up for yourself one class at a time. Here&rsquo;s to feeling stronger, calmer and more <em>you</em> this year.</p>' +
      '<span class="ny-sign">With love, Sea Sculpt Club</span></div>';
    h.appendChild(burstEl(false)); h.appendChild(burstEl(true));
    h.appendChild(discoEl("ny-d1", "a1")); h.appendChild(discoEl("ny-d2", "a2"));
  }
})();
