/* New Year's account header (Dec 28, 2026 – Jan 15, 2027 ET). Only used on account.html.
   Turns itself off after Jan 15 and the normal Welcome image comes back. To remove early: delete its <script> tag. */
(function () {
  if (window.__sscNY) return; window.__sscNY = true;
  if (Date.now() > Date.parse("2027-01-16T05:00:00Z")) return; // end of Jan 15, Eastern
  var h = document.querySelector(".acct-hero"); if (!h) return;

  // Words centered, small disco balls on both sides (the right side is the same photo, mirrored).
  var STRIPES = "repeating-linear-gradient(90deg,#D8E9F7 0 56px,#F4F9FD 56px 112px)";
  var FADE = "linear-gradient(to bottom,#000 0%,#000 58%,rgba(0,0,0,.5) 80%,transparent 100%)";
  var css = [
    ".acct-hero.is-ny{position:relative;overflow:hidden;line-height:normal;display:flex;align-items:center;justify-content:center;",
    "min-height:clamp(420px,34vw,540px);padding:56px 24px 72px;background:" + STRIPES + ";}",
    ".acct-hero + .acct{padding-top:8px !important;}",
    ".ny-side{position:absolute;top:0;left:0;width:50.05%;height:max(25.4vw,370px);background:url(assets/account-newyear-disco.jpg) left top/auto 100% no-repeat;",
    "-webkit-mask-image:" + FADE + ";mask-image:" + FADE + ";}",
    ".ny-side.ny-right{left:auto;right:0;transform:scaleX(-1);}",
    ".ny-text{position:relative;z-index:1;width:min(480px,100%);box-sizing:border-box;text-align:center;color:#1E3A55;padding:44px 40px 38px;",
    "background:rgba(255,255,255,.72);-webkit-backdrop-filter:blur(16px) saturate(1.1);backdrop-filter:blur(16px) saturate(1.1);",
    "border:1px solid rgba(255,255,255,.9);border-radius:2px;box-shadow:0 30px 60px -30px rgba(18,48,90,.35);}",
    ".ny-text::before{content:'';position:absolute;inset:9px;border:1px solid rgba(184,146,74,.45);pointer-events:none;}",
    ".ny-eyebrow{display:block;font:500 .64rem/1 'Jost',sans-serif;letter-spacing:.42em;text-transform:uppercase;color:#8A6A2F;padding-left:.42em;}",
    ".ny-title{font-family:'Cormorant Garamond',serif;font-weight:300;font-size:clamp(2.5rem,4.4vw,3.9rem);line-height:.98;letter-spacing:.005em;margin:18px 0 0;color:#1E3A55;}",
    ".ny-title .script{display:block;font-family:'Parisienne',cursive;font-weight:400;font-size:.9em;line-height:1.3;margin-top:2px;}",
    ".ny-rule{display:flex;align-items:center;justify-content:center;gap:10px;margin:14px auto 14px;color:#B8924A;font-size:.6rem;}",
    ".ny-rule::before,.ny-rule::after{content:'';width:38px;height:1px;background:currentColor;opacity:.8;}",
    ".ny-text p{margin:0 auto;max-width:30ch;font:italic 400 clamp(1.06rem,1.4vw,1.2rem)/1.5 'Cormorant Garamond',serif;color:#1E3A55;}",
    "@media(max-width:800px){.acct-hero.is-ny{align-items:flex-end;min-height:0;padding:190px 18px 56px;}",
    ".ny-side{height:215px;background-image:url(assets/account-newyear-disco-sm.jpg);}",
    ".ny-text{padding:30px 22px 26px;}}"
  ].join("\n");
  var st = document.createElement("style"); st.textContent = css; document.head.appendChild(st);

  h.classList.add("is-ny"); h.setAttribute("aria-label", "New Year, New Mindset");
  h.innerHTML = '<div class="ny-side" aria-hidden="true"></div><div class="ny-side ny-right" aria-hidden="true"></div>' +
    '<div class="ny-text"><span class="ny-eyebrow">Hello, 2027</span>' +
    '<h2 class="ny-title">New Year, <span class="script">New Mindset</span></h2><span class="ny-rule">&#10022;</span>' +
    '<p>Fresh start, same sea breeze. Show up for yourself one class at a time.</p></div>';
})();
