/* New Year's account header (Dec 28, 2026 – Jan 15, 2027 ET). Only used on account.html.
   Turns itself off after Jan 15 and the normal Welcome image comes back. To remove early: delete its <script> tag. */
(function () {
  if (window.__sscNY) return; window.__sscNY = true;
  if (Date.now() > Date.parse("2027-01-16T05:00:00Z")) return; // end of Jan 15, Eastern
  var h = document.querySelector(".acct-hero"); if (!h) return;

  var STRIPES = "repeating-linear-gradient(90deg,#D8E9F7 0 56px,#F4F9FD 56px 112px)";
  var FADE = "linear-gradient(to bottom,#000 0%,#000 62%,rgba(0,0,0,.55) 80%,transparent 100%)";
  var css = [
    /* hero sits on the same stripes as the page below; the photo fades into them, so there is no hard edge */
    ".acct-hero.is-ny{position:relative;overflow:hidden;line-height:normal;display:flex;align-items:center;justify-content:flex-end;",
    "min-height:clamp(420px,42vw,600px);padding:70px 8vw 110px;background:" + STRIPES + ";}",
    ".acct-hero + .acct{padding-top:8px !important;}",
    ".ny-photo{position:absolute;inset:0;background:url(assets/account-newyear-disco.jpg) left 20%/cover no-repeat;",
    "-webkit-mask-image:" + FADE + ";mask-image:" + FADE + ";}",
    "@media(max-width:1100px){.ny-photo{background-image:url(assets/account-newyear-disco-sm.jpg);}}",
    ".ny-text{position:relative;z-index:1;width:min(460px,100%);text-align:center;color:#1E3A55;padding:40px 40px 34px;",
    "background:rgba(255,255,255,.58);-webkit-backdrop-filter:blur(14px) saturate(1.1);backdrop-filter:blur(14px) saturate(1.1);",
    "border:1px solid rgba(255,255,255,.85);border-radius:2px;box-shadow:0 30px 60px -30px rgba(18,48,90,.35);}",
    ".ny-text::before{content:'';position:absolute;inset:9px;border:1px solid rgba(184,146,74,.45);pointer-events:none;}",
    ".ny-eyebrow{display:block;font:500 .64rem/1 'Jost',sans-serif;letter-spacing:.42em;text-transform:uppercase;color:#9C7B3C;padding-left:.42em;}",
    ".ny-title{font-family:'Cormorant Garamond',serif;font-weight:300;font-size:clamp(2.5rem,4.4vw,3.9rem);line-height:.98;letter-spacing:.005em;margin:18px 0 0;color:#1E3A55;}",
    ".ny-title .script{display:block;font-family:'Parisienne',cursive;font-weight:400;font-size:.9em;line-height:1.3;margin-top:2px;}",
    ".ny-rule{display:flex;align-items:center;justify-content:center;gap:10px;margin:14px auto 14px;color:#B8924A;font-size:.6rem;}",
    ".ny-rule::before,.ny-rule::after{content:'';width:38px;height:1px;background:currentColor;opacity:.8;}",
    ".ny-text p{margin:0 auto;max-width:30ch;font:italic 400 clamp(1.06rem,1.4vw,1.2rem)/1.5 'Cormorant Garamond',serif;color:#1E3A55;}",
    "@media(max-width:800px){.acct-hero.is-ny{justify-content:center;align-items:flex-end;min-height:0;padding:250px 18px 70px;}",
    ".ny-photo{background-position:8% 0;background-size:auto 345px;-webkit-mask-image:linear-gradient(to bottom,#000 0%,#000 190px,transparent 335px);mask-image:linear-gradient(to bottom,#000 0%,#000 190px,transparent 335px);}",
    ".ny-text{padding:30px 22px 26px;}}"
  ].join("\n");
  var st = document.createElement("style"); st.textContent = css; document.head.appendChild(st);

  h.classList.add("is-ny"); h.setAttribute("aria-label", "New Year, New Mindset");
  h.innerHTML = '<div class="ny-photo" aria-hidden="true"></div>' +
    '<div class="ny-text"><span class="ny-eyebrow">Hello, 2027</span>' +
    '<h2 class="ny-title">New Year, <span class="script">New Mindset</span></h2><span class="ny-rule">&#10022;</span>' +
    '<p>Fresh start, same sea breeze. Show up for yourself one class at a time.</p></div>';
})();
