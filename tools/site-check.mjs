// Sea Sculpt Club site check: every page loads, every link and image works, and things stay fast.
// Run: node tools/site-check.mjs [https://seasculptclub.com]   (Node 20+, no packages needed)
// Writes site-check-report.md and exits 1 if anything is broken or too slow.
import { writeFileSync, appendFileSync } from "node:fs";

const BASE = (process.argv[2] || "https://seasculptclub.com").replace(/\/$/, "");
const HOST = new URL(BASE).host;
const PAGE_SLOW_MS = 2500;     // a page that takes longer than this is flagged
const API_SLOW_MS = 1500;      // a website data call (stock, posts...) slower than this is flagged
const CHECKOUT_SLOW_MS = 1500; // the database work behind checkout
const BIG_IMAGE_KB = 900;      // images bigger than this slow phones down
const SEEDS = ["/", "/classes", "/buy", "/merch", "/account", "/parties", "/bachelorette", "/privates", "/about", "/contact",
  "/collaborate", "/wellness", "/blog", "/class-packs", "/waiver", "/terms", "/privacy", "/florida", "/sign"];
const APIS = ["/api/inventory", "/api/get-posts", "/api/paypal-config"];
const SKIP = [/\/cdn-cgi\//, /^mailto:/i, /^tel:/i, /^sms:/i, /^javascript:/i, /^#/, /^data:/i, /\{|\$\{/];
const UA = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36 SeaSculptSiteCheck/1.0";

const problems = [], warnings = [], pages = [], apis = [];
const seenLinks = new Map(); // url -> {status, ms, from:Set}

async function timed(url, opts = {}) {
  const t = Date.now();
  try {
    const ctl = new AbortController(); const to = setTimeout(() => ctl.abort(), opts.timeout || 20000);
    const r = await fetch(url, { redirect: "follow", headers: { "user-agent": UA, "cache-control": "no-cache" }, signal: ctl.signal, method: opts.method || "GET" });
    const body = opts.body === false ? null : Buffer.from(await r.arrayBuffer());
    clearTimeout(to);
    return { status: r.status, ms: Date.now() - t, body, type: r.headers.get("content-type") || "", finalUrl: r.url, size: body ? body.length : +(r.headers.get("content-length") || 0) };
  } catch (e) { return { status: 0, ms: Date.now() - t, error: e.name === "AbortError" ? "timed out" : String(e.message || e) }; }
}

function linksIn(html, pageUrl) {
  const out = new Set();
  html = html.replace(/<link[^>]+rel=["'](?:preconnect|dns-prefetch)["'][^>]*>/gi, "");
  const re = /\b(?:href|src|srcset|data-src|poster)\s*=\s*("([^"]*)"|'([^']*)')/gi;
  let m;
  while ((m = re.exec(html))) {
    let v = (m[2] ?? m[3] ?? "").trim();
    if (!v) continue;
    const parts = /srcset/i.test(m[0]) ? v.split(",").map((s) => s.trim().split(/\s+/)[0]) : [v];
    for (const p of parts) {
      if (!p || SKIP.some((r) => r.test(p))) continue;
      try { const u = new URL(p.replace(/&amp;/g, "&"), pageUrl); u.hash = ""; if (/^https?:$/.test(u.protocol)) out.add(u.toString()); } catch {}
    }
  }
  return [...out];
}

// 1. Pages (seeds + every internal page linked from them)
const queue = SEEDS.map((p) => BASE + p), done = new Set();
while (queue.length && done.size < 80) {
  const url = queue.shift();
  if (done.has(url)) continue; done.add(url);
  const r = await timed(url);
  const path = new URL(url).pathname;
  pages.push({ path, status: r.status, ms: r.ms, kb: Math.round((r.size || 0) / 1024) });
  if (r.status !== 200) { problems.push(`Page **${path}** didn't load (${r.status || r.error}).`); continue; }
  if (r.ms > PAGE_SLOW_MS) problems.push(`Page **${path}** is slow: ${(r.ms / 1000).toFixed(1)}s.`);
  const html = r.body.toString("utf8");
  for (const l of linksIn(html, url)) {
    const u = new URL(l);
    if (!seenLinks.has(l)) seenLinks.set(l, { from: new Set() });
    seenLinks.get(l).from.add(path);
    const isPage = u.host === HOST && !/\.[a-z0-9]{2,5}$/i.test(u.pathname.replace(/\.html$/, "")) && !u.pathname.startsWith("/api/");
    if (isPage) { u.search = ""; const k = u.toString(); if (!done.has(k) && !queue.includes(k)) queue.push(k); }
  }
}

// 2. Every link, image, script and stylesheet found on those pages
const entries = [...seenLinks.entries()].filter(([l]) => !done.has(l));
let i = 0;
async function worker() {
  while (i < entries.length) {
    const [l, info] = entries[i++];
    const u = new URL(l), internal = u.host === HOST;
    if (internal && u.pathname.startsWith("/api/")) continue;
    let r = await timed(l, { body: internal });
    if (!internal && (r.status === 0 || r.status >= 400)) { await new Promise((s) => setTimeout(s, 800)); r = await timed(l, { body: false }); }
    info.status = r.status; info.ms = r.ms;
    const from = [...info.from].slice(0, 3).join(", ");
    if (internal) {
      if (r.status !== 200) problems.push(`Broken link/file **${u.pathname}** (${r.status || r.error}), on ${from}.`);
      else if (/^image\//.test(r.type) && r.size > BIG_IMAGE_KB * 1024) warnings.push(`Large image **${u.pathname}** (${Math.round(r.size / 1024)} KB) on ${from}: may load slowly on phones.`);
    } else if (r.status === 404 || r.status === 410 || r.status === 0) {
      (r.status === 0 ? warnings : problems).push(`Outside link **${l}** ${r.status ? "is gone (" + r.status + ")" : "didn't answer (" + r.error + ")"}, on ${from}.`);
    } else if (r.status >= 400 && ![401, 403, 405, 429, 999].includes(r.status) && !/(facebook|instagram|tiktok|linkedin)\.com$/i.test(u.host)) {
      warnings.push(`Outside link **${l}** answered ${r.status}, on ${from}.`);
    }
  }
}
await Promise.all(Array.from({ length: 8 }, worker));

// 3. Website data calls and the checkout database work
for (const a of APIS) {
  const r = await timed(BASE + a + (a.includes("?") ? "&" : "?") + "check=" + Date.now());
  apis.push({ path: a, status: r.status, ms: r.ms });
  if (r.status !== 200) problems.push(`Data call **${a}** failed (${r.status || r.error}).`);
  else if (r.ms > API_SLOW_MS) problems.push(`Data call **${a}** is slow: ${(r.ms / 1000).toFixed(1)}s.`);
}
const h = await timed(BASE + "/api/health");
let health = null;
try { health = JSON.parse(h.body.toString("utf8")); } catch {}
if (!health) problems.push(`Checkout speed check didn't answer (${h.status || h.error}).`);
else {
  if (!health.ok) problems.push(`Checkout speed check hit an error: ${JSON.stringify(health)}`);
  for (const [k, label] of [["stockCheckMs", "stock check"], ["loyaltyCheckMs", "loyalty check"], ["bookingsReadMs", "bookings read"]])
    if (health[k] > CHECKOUT_SLOW_MS) problems.push(`Checkout's **${label}** is slow: ${(health[k] / 1000).toFixed(1)}s (${health.bookings} bookings).`);
}

// 4. Report
const slowest = [...pages].sort((a, b) => b.ms - a.ms).slice(0, 5);
const linkCount = entries.length;
const ok = problems.length === 0;
let md = `# Sea Sculpt site check: ${ok ? "all good ✅" : problems.length + " problem" + (problems.length === 1 ? "" : "s") + " ❌"}\n\n`;
md += `${new Date().toLocaleString("en-US", { timeZone: "America/New_York" })} ET · ${pages.length} pages · ${linkCount} links, images and files checked\n\n`;
if (problems.length) md += `## Needs fixing\n${problems.map((p) => "- " + p).join("\n")}\n\n`;
if (warnings.length) md += `## Worth a look\n${warnings.slice(0, 40).map((p) => "- " + p).join("\n")}\n\n`;
md += `## Speed\n| Page | Load time | Size |\n|---|---|---|\n${slowest.map((p) => `| ${p.path} | ${(p.ms / 1000).toFixed(2)}s | ${p.kb} KB |`).join("\n")}\n\n`;
md += `| Data call | Time |\n|---|---|\n${apis.map((a) => `| ${a.path} | ${a.status === 200 ? (a.ms / 1000).toFixed(2) + "s" : "failed " + a.status} |`).join("\n")}\n`;
if (health) md += `| Checkout: stock check | ${(health.stockCheckMs / 1000).toFixed(2)}s |\n| Checkout: loyalty check | ${(health.loyaltyCheckMs / 1000).toFixed(2)}s |\n| Bookings on file | ${health.bookings} |\n`;
md += `\nLimits: pages ${PAGE_SLOW_MS / 1000}s, data calls ${API_SLOW_MS / 1000}s, checkout checks ${CHECKOUT_SLOW_MS / 1000}s, images ${BIG_IMAGE_KB} KB.\n`;
writeFileSync("site-check-report.md", md);
if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, md);
console.log(md);
process.exit(ok ? 0 : 1);
