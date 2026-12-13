// S5RGAMES 2.0 - Node 18+ - RAWG_API_KEY=xxxx node server.js
const http = require("http");
const PORT = process.env.PORT || 3000;
const KEY = process.env.RAWG_API_KEY || "";
const CS = "https://www.cheapshark.com/api/1.0/";
const STEAM = "https://store.steampowered.com/api/";
const cache = new Map();

async function get(url) {
  const hit = cache.get(url);
  if (hit && Date.now() - hit.at < 600000) return hit.data;
  const r = await fetch(url, { headers: { "User-Agent": "S5RGAMES/2.0" }, signal: AbortSignal.timeout(15000) });
  if (!r.ok) throw new Error("Source error " + r.status);
  const data = await r.json();
  if (cache.size > 500) cache.clear();
  cache.set(url, { at: Date.now(), data });
  return data;
}

const norm = v => String(v).toLowerCase().replace(/[^a-z0-9]/g, "");

async function stores(name) {
  const out = { offers: [], steam: null, steamId: null };
  try {
    const list = await get(CS + "games?limit=10&title=" + encodeURIComponent(name));
    const game = list.find(g => norm(g.external) === norm(name));
    if (game) {
      out.steamId = game.steamAppID;
      const [info, all] = await Promise.all([get(CS + "games?id=" + game.gameID), get(CS + "stores")]);
      out.offers = info.deals.map(d => ({
        store: all.find(s => s.storeID === d.storeID && s.isActive)?.storeName,
        price: d.price,
        url: "https://www.cheapshark.com/redirect?dealID=" + d.dealID
      })).filter(d => d.store).sort((a, b) => a.price - b.price);
    }
  } catch {}
  try {
    if (!out.steamId) {
      const found = await get(STEAM + "storesearch/?l=english&cc=us&term=" + encodeURIComponent(name));
      out.steamId = found.items?.find(g => norm(g.name) === norm(name))?.id;
    }
    if (out.steamId) out.steam = (await get(STEAM + "appdetails?cc=us&l=english&appids=" + out.steamId))[out.steamId]?.data;
  } catch {}
  return out;
}

async function api(url) {
  const q = url.searchParams;
  const rawg = new URL("https://api.rawg.io/api/games");
  rawg.searchParams.set("key", KEY);

  if (url.pathname === "/api/games") {
    const order = { popular: "-added", rating: "-metacritic", new: "-released", name: "name" };
    rawg.searchParams.set("page", Math.max(1, parseInt(q.get("page")) || 1));
    rawg.searchParams.set("page_size", "24");
    if (/^[1-8]$/.test(q.get("platform"))) rawg.searchParams.set("parent_platforms", q.get("platform"));
    if (q.get("search")) rawg.searchParams.set("search", q.get("search").slice(0, 100));
    else rawg.searchParams.set("ordering", order[q.get("sort")] || "-added");
    if (q.get("genre")) rawg.searchParams.set("genres", q.get("genre"));
    return get(rawg.href);
  }

  const id = url.pathname.match(/^\/api\/games\/(\d+)$/)?.[1];
  if (!id) return null;
  rawg.pathname += "/" + id;
  const game = await get(rawg.href);
  return { game, ...(await stores(game.name)) };
}

// Browser code (sent to the page as text)
function client() {
  const $ = id => document.getElementById(id);
  const esc = v => String(v ?? "").replace(/[&<>"']/g, c => "&#" + c.charCodeAt(0) + ";");
  const plain = v => new DOMParser().parseFromString(String(v || "").replace(/<br[^>]*>|<\/li>/g, "|"), "text/html")
    .body.textContent.split("|").filter(x => x.trim()).map(esc).join("<br>");
  const names = a => esc((a || []).map(x => x.name).join("، "));
  const link = (u, t) => '<a class="offer" target="_blank" rel="noopener" href="' + esc(u) + '">' + t + "</a>";
  let page = 1, games = [], favs = [], compare = [], current = 0;
  try { favs = JSON.parse(localStorage.getItem("s5r_favorites")) || []; } catch {}

  const card = g => '<article><img loading="lazy" alt="" src="' + esc(g.background_image || g.image) + '"><h3>' + esc(g.name) +
    "</h3><p>★ " + esc(g.rating || "-") + " | " + esc(g.released || "-") + '</p><div><button data-a="open" data-id="' + g.id +
    '">التفاصيل والأسعار</button><button data-a="fav" data-id="' + g.id + '">' + (favs.some(f => f.id === g.id) ? "♥" : "♡") +
    '</button><button data-a="cmp" data-id="' + g.id + '">قارن</button></div></article>';

  function draw() {
    $("games").innerHTML = games.map(card).join("") || "<p>لا توجد نتائج.</p>";
    $("favs").innerHTML = favs.map(card).join("") || "<p>اضغط ♡ على أي لعبة لحفظها هنا.</p>";
  }

  async function load() {
    $("games").innerHTML = "<p>جاري التحميل...</p>";
    const p = new URLSearchParams({ page, search: $("q").value.trim(), genre: $("genre").value, platform: $("platform").value, sort: $("sort").value });
    try {
      const r = await fetch("/api/games?" + p), d = await r.json();
      if (!r.ok) throw new Error(d.error);
      games = d.results;
      $("next").disabled = !d.next;
      $("prev").disabled = page === 1;
      $("page").textContent = page;
      draw();
    } catch (e) { $("games").innerHTML = "<p>" + esc(e.message) + "</p>"; }
  }

  async function open(id) {
    current = id;
    $("body").innerHTML = "<p>جاري جلب المتاجر والمواصفات...</p>";
    if (!$("modal").open) $("modal").showModal();
    try {
      const r = await fetch("/api/games/" + id), d = await r.json();
      if (!r.ok) throw new Error(d.error);
      if (current !== id) return;
      const g = d.game, s = d.steam;
      let h = '<img alt="" src="' + esc(g.background_image) + '"><h2>' + esc(g.name) + "</h2><p>" + esc(g.description_raw) +
        "</p><p>التقييم: " + esc(g.rating) + " | الإصدار: " + esc(g.released) + "<br>المطور: " + names(g.developers) +
        "<br>الناشر: " + names(g.publishers) + "<br>التصنيف: " + names(g.genres) +
        "<br>المنصات: " + names((g.platforms || []).map(x => x.platform)) + "</p><h3>الأسعار (بالدولار)</h3>";
      h += d.offers.map(o => link(o.url, esc(o.store) + " <b>$" + esc(o.price) + "</b>")).join("") || "<p>لا توجد أسعار مطابقة.</p>";
      if (d.steamId) h += link("https://store.steampowered.com/app/" + Number(d.steamId) + "/",
        "صفحة اللعبة في Steam <b>" + esc(s?.is_free ? "Free" : s?.price_overview?.final_formatted) + "</b>");
      h += (g.stores || []).map(x => link("https://" + x.store.domain, "متجر " + esc(x.store.name))).join("");
      if (s) h += '<h3>متطلبات التشغيل</h3><p dir="ltr">' + plain(s.pc_requirements?.minimum) + "</p><p dir=ltr>" +
        plain(s.pc_requirements?.recommended) + "</p><h3>اللغات</h3><p>" + plain(s.supported_languages) + "</p>" +
        (s.screenshots || []).slice(0, 4).map(x => '<img alt="" src="' + esc(x.path_thumbnail) + '">').join("");
      $("body").innerHTML = h;
    } catch (e) { $("body").innerHTML = "<p>" + esc(e.message) + "</p>"; }
  }

  document.addEventListener("click", e => {
    const b = e.target.closest("[data-a]");
    if (!b) return;
    const id = Number(b.dataset.id), g = games.find(x => x.id === id) || favs.find(x => x.id === id);
    if (b.dataset.a === "open") return open(id);
    if (b.dataset.a === "fav") {
      favs = favs.some(x => x.id === id) ? favs.filter(x => x.id !== id) : [...favs, g];
      try { localStorage.setItem("s5r_favorites", JSON.stringify(favs)); } catch {}
      return draw();
    }
    compare = [...compare.filter(x => x.id !== id), g].slice(-3);
    current = 0;
    $("body").innerHTML = "<h2>المقارنة</h2>" + (compare.length < 2 ? "<p>أغلق واختر لعبة ثانية.</p>" : "") +
      compare.map(x => "<p><b>" + esc(x.name) + "</b><br>★ " + esc(x.rating) + " | " + esc(x.released) + "</p>").join("");
    $("modal").showModal();
  });
  $("form").onsubmit = e => { e.preventDefault(); page = 1; load(); };
  $("platform").onchange = $("genre").onchange = $("sort").onchange = () => { page = 1; load(); };
  $("prev").onclick = () => { page--; load(); };
  $("next").onclick = () => { page++; load(); };
  load();
}

const html = `<!DOCTYPE html><html lang="ar" dir="rtl"><head><meta charset="UTF-8">
<meta name="google-site-verification" content="zpQX9NV4lwmUhAqc2idgQC-AnliguGhFuzW_Lxj_D0g" />
<meta name="description" content="S5RGAMES دليلك لعالم الألعاب: ابحث في مئات الآلاف من ألعاب الكمبيوتر والأجهزة والجوال، وقارن أسعار ومتطلبات ألعاب الكمبيوتر.">
<link rel="icon" type="image/png" sizes="192x192" href="/icon.png">
<meta name="viewport" content="width=device-width,initial-scale=1"><title>S5RGAMES</title><style>
@import url('https://fonts.googleapis.com/css2?family=Cairo:wght@400;700;900&display=swap');
body{margin:0;background:#090b13;color:#f5f5fa;font-family:Cairo,sans-serif}
header,main{padding:24px 5%}header{background:#151030}h1{margin:0;font-size:40px}
form{display:flex;gap:8px;flex-wrap:wrap}
input,select,button{font:inherit;padding:10px 14px;border-radius:8px;border:1px solid #293449;background:#192235;color:#fff}
input{flex:1;min-width:180px}button{cursor:pointer;background:#6d3fe0}button:disabled{opacity:.3}
.grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(250px,1fr));gap:18px}
article{background:#111724;border:1px solid #293449;border-radius:12px;padding:12px}
article img{width:100%;aspect-ratio:16/9;object-fit:cover;border-radius:8px}article button{font-size:12px;margin-inline-end:6px}
dialog{width:min(760px,92vw);max-height:88vh;background:#111724;color:#fff;border:1px solid #8959f5;border-radius:14px}
dialog img{max-width:100%;border-radius:8px}
.offer{display:flex;justify-content:space-between;background:#192235;color:#fff;padding:11px;margin:7px 0;border-radius:8px;text-decoration:none}
.offer b{color:#41d5a0}
</style></head><body>
<header><h1>S5RGAMES</h1><p>ألعاب كل المنصات، مع أسعار ومواصفات ألعاب الكمبيوتر</p>
<form id="form"><input id="q" placeholder="ابحث عن لعبة..."><button>بحث</button>
<select id="platform"><option value="">كل المنصات</option><option value="1">كمبيوتر</option><option value="2">PlayStation</option><option value="3">Xbox</option><option value="7">Nintendo</option><option value="8">Android</option><option value="4">iOS</option><option value="5">Mac</option><option value="6">Linux</option></select>
<select id="genre"><option value="">كل التصنيفات</option><option value="action">أكشن</option><option value="adventure">مغامرات</option><option value="role-playing-games-rpg">RPG</option><option value="strategy">استراتيجية</option><option value="indie">مستقلة</option><option value="shooter">تصويب</option><option value="sports">رياضة</option><option value="racing">سباق</option></select>
<select id="sort"><option value="popular">الأشهر</option><option value="rating">الأعلى تقييماً</option><option value="new">الأحدث</option><option value="name">الاسم</option></select></form></header>
<main><div id="games" class="grid"></div><p><button id="prev">السابق</button> <span id="page">1</span> <button id="next">التالي</button></p>
<h2>المفضلة</h2><div id="favs" class="grid"></div></main>
<dialog id="modal"><form method="dialog"><button>إغلاق</button></form><div id="body"></div></dialog>
<script>(${client})()</script></body></html>`;

http.createServer(async (req, res) => {
  const reply = (status, type, body) => {
    res.writeHead(status, { "Content-Type": type + "; charset=utf-8" });
    res.end(body);
  };
  const json = (status, data) => reply(status, "application/json", JSON.stringify(data));
  try {
    const url = new URL(req.url, "http://localhost");
    if (url.pathname === "/") return reply(200, "text/html", html);
    if (!url.pathname.startsWith("/api/")) return reply(404, "text/plain", "404");
    if (!KEY) return json(503, { error: "أضف RAWG_API_KEY لتشغيل المكتبة." });
    const data = await api(url);
    json(data ? 200 : 404, data || { error: "Not found" });
  } catch {
    json(502, { error: "تعذر الوصول إلى مصدر البيانات، حاول مرة أخرى." });
  }
}).listen(PORT, () => console.log("S5RGAMES: http://localhost:" + PORT));
