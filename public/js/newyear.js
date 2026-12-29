/* New Year's account header (Dec 28, 2026 – Jan 15, 2027 ET). Only used on account.html.
   Turns itself off after Jan 15 and the normal Welcome image comes back. To remove early: delete its <script> tag. */
(function () {
  if (window.__sscNY) return; window.__sscNY = true;
  if (Date.now() > Date.parse("2027-01-16T05:00:00Z")) return; // end of Jan 15, Eastern
  var h = document.querySelector(".acct-hero"); if (!h) return;

  var css = [
    ".acct-hero.is-ny{position:relative;overflow:hidden;line-height:normal;display:flex;align-items:center;justify-content:center;",
    "min-height:clamp(380px,40vw,560px);padding:80px 20px 60px;background:#DDE9F4 url(assets/account-newyear-blue.jpg) center 30%/cover no-repeat;}",
    "@media(max-width:1100px){.acct-hero.is-ny{background-image:url(assets/account-newyear-blue-sm.jpg);}}",
    ".acct-hero.is-ny::before{content:'';position:absolute;inset:0;background:radial-gradient(42% 46% at 50% 46%,rgba(255,255,255,.82),rgba(255,255,255,0) 100%);pointer-events:none;}",
    ".ny-text{position:relative;z-index:1;text-align:center;max-width:620px;color:#1E3A55;}",
    ".ny-eyebrow{display:block;font:500 .68rem/1 'Jost',sans-serif;letter-spacing:.34em;text-transform:uppercase;color:#9C7B3C;}",
    ".ny-title{font-family:'Cormorant Garamond',serif;font-weight:400;font-size:clamp(2.6rem,5.6vw,4.6rem);line-height:1;letter-spacing:.01em;margin:16px 0 0;color:#1E3A55;}",
    ".ny-title .script{display:block;font-family:'Parisienne',cursive;font-size:.86em;line-height:1.25;color:#1E3A55;margin-top:4px;}",
    ".ny-rule{display:block;width:54px;height:1px;margin:16px auto 14px;background:#B8924A;}",
    ".ny-text p{margin:0 auto;max-width:36ch;font:italic 400 clamp(1.08rem,1.6vw,1.28rem)/1.5 'Cormorant Garamond',serif;color:#1E3A55;}",
    "@media(max-width:700px){.acct-hero.is-ny{min-height:440px;padding:70px 18px 56px;background-position:14% 30%;}.acct-hero.is-ny::before{background:radial-gradient(70% 50% at 50% 48%,rgba(255,255,255,.85),rgba(255,255,255,.2) 100%);}}"
  ].join("\n");
  var st = document.createElement("style"); st.textContent = css; document.head.appendChild(st);

  h.classList.add("is-ny"); h.setAttribute("aria-label", "New Year, New Mindset");
  h.innerHTML = '<div class="ny-text"><span class="ny-eyebrow">Hello, 2027</span>' +
    '<h2 class="ny-title">New Year, <span class="script">New Mindset</span></h2><span class="ny-rule"></span>' +
    '<p>Fresh start, same sea breeze. Show up for yourself one class at a time.</p></div>';
})();
