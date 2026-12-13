/* Seasonal winter decor (Dec 2026). To remove: delete this file's <script> tags and the "Winter decor" block in coastal.css. */
(function () {
  if (window.__sscWinter) return; window.__sscWinter = true;
  var A = "assets/";
  function img(src, cls) { var i = new Image(); i.src = A + src; i.alt = ""; i.className = "wd " + cls; i.decoding = "async"; i.setAttribute("aria-hidden", "true"); return i; }
  // 1. Garland under the header, at the top of every page (scrolls away with the page)
  var header = document.querySelector("body > header");
  var garlandPage = /(^|\/)(merch|account|buy|classes)(\.html)?$/.test(location.pathname.replace(/\/$/, ""));
  if (header && garlandPage && !document.querySelector(".wd-garland")) {
    var g = document.createElement("div"); g.className = "wd-garland"; g.setAttribute("aria-hidden", "true");
    header.appendChild(g); // sits on the header's bottom edge
    // stays at the top of the page: tucks away once you scroll down, comes back at the top
    var onScroll = function () { g.classList.toggle("wd-away", window.scrollY > 40); };
    window.addEventListener("scroll", onScroll, { passive: true }); onScroll();
  }
  // 2. A few accents on key sections (only where that section exists on the page)
  var spots = [
    ["#packs", "win-tree.webp", "wd-tree wd-left"],
    ["#packs", "win-presents.webp", "wd-presents"],
    ["#gift-cards", "win-bow-bulb.webp", "wd-hang"],
    ["#how", "win-drop-yellow.webp", "wd-hang wd-drop"],
    ["#shop", "win-ball-blue.webp", "wd-hang"],
    ["#shop", "win-tree.webp", "wd-tree wd-left"],
    ["#upcoming", "win-presents.webp", "wd-presents wd-bottom"],
    [".ed-reviews", "win-bow-bulb.webp", "wd-hang"],
    [".ed-signup", "win-stockings.webp", "wd-stockings"]
  ];
  spots.forEach(function (s) {
    var sec = document.querySelector(s[0]);
    if (!sec || sec.querySelector('.wd[src$="' + s[1] + '"]') || getComputedStyle(sec).display === "none") return;
    if (/tree/.test(s[1]) && document.querySelector('img[src*="tree"]')) return; // one tree per page
    sec.classList.add("wd-host");
    sec.appendChild(img(s[1], s[2]));
  });
  // 3. Very light snowfall: a few small, slow, pale flakes. Never blocks taps; off for "reduce motion".
  (function snow() {
    try { if (window.matchMedia && matchMedia("(prefers-reduced-motion: reduce)").matches) return; } catch (e) {}
    if (document.querySelector(".wd-snow")) return;
    var css = document.createElement("style");
    var flake = "url(\"data:image/svg+xml;utf8,<svg xmlns='http://www.w3.org/2000/svg' viewBox='-12 -12 24 24'><g fill='none' stroke='%23ffffff' stroke-width='1.6' stroke-linecap='round'><g id='a'><path d='M0-10V10'/><path d='M0-6.5l-2.6-2.4M0-6.5l2.6-2.4M0 6.5l-2.6 2.4M0 6.5l2.6 2.4'/></g><use href='%23a' transform='rotate(60)'/><use href='%23a' transform='rotate(120)'/></g></svg>\")";
    css.textContent =
      ".wd-snow{position:fixed;inset:0;pointer-events:none;overflow:hidden;z-index:40}" +
      ".wd-snow i{position:absolute;top:-16px;background:" + flake + " center/contain no-repeat;filter:drop-shadow(0 0 1.5px rgba(120,170,210,.75));opacity:0;animation:wdFall linear infinite;will-change:transform}" +
      ".wd-snow i.wd-dot{background:radial-gradient(circle,#fff 0,#fff 45%,rgba(196,222,240,.9) 100%);border-radius:50%;filter:none;box-shadow:0 0 3px rgba(150,190,220,.45)}" +
      "@keyframes wdFall{0%{transform:translate3d(0,0,0) rotate(var(--r0));opacity:0}8%{opacity:var(--o)}88%{opacity:var(--o)}100%{transform:translate3d(var(--dx),105vh,0) rotate(calc(var(--r0) + var(--r)));opacity:0}}";
    document.head.appendChild(css);
    var box = document.createElement("div"); box.className = "wd-snow"; box.setAttribute("aria-hidden", "true");
    var n = window.innerWidth < 600 ? 10 : 18;
    for (var k = 0; k < n; k++) {
      var dot = k % 5 === 4; // about 1 in 5 is a tiny dot
      var f = document.createElement("i"), size = dot ? 3 + Math.random() * 2.5 : (Math.random() < .35 ? 6 + Math.random() * 4 : 10 + Math.random() * 9), dur = 16 + Math.random() * 14;
      if (dot) f.className = "wd-dot";
      f.style.cssText = "left:" + (Math.random() * 100).toFixed(1) + "%;width:" + size.toFixed(1) + "px;height:" + size.toFixed(1) + "px;" +
        "animation-duration:" + dur.toFixed(1) + "s;animation-delay:-" + (Math.random() * dur).toFixed(1) + "s;" +
        "--dx:" + ((Math.random() * 60) - 30).toFixed(0) + "px;--r0:" + Math.round(Math.random() * 60) + "deg;--r:" + (Math.random() < .5 ? "-" : "") + (90 + Math.random() * 180).toFixed(0) + "deg;--o:" + (0.55 + Math.random() * 0.35).toFixed(2);
      box.appendChild(f);
    }
    document.body.appendChild(box);
  })();
})();
