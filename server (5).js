// SAKHER GAMES 3.0
// سطر تحقق قوقل (لا تحذفه)
const GOOGLE = `<meta name="google-site-verification" content="zpQX9NV4lwmUhAqc2idgQC-AnliguGhFuzW_Lxj_D0g" />`;
const http = require("http");
const PORT = process.env.PORT || 3000;
const KEY = process.env.RAWG_API_KEY || "";
const RAWG = "https://api.rawg.io/api/games";
const CS = "https://www.cheapshark.com/api/1.0/";
const cache = new Map();

async function get(url) {
  const hit = cache.get(url);
  if (hit && Date.now() - hit.at < 600000) return hit.data;
  const r = await fetch(url, { headers: { "User-Agent": "SAKHER GAMES/3.0" }, signal: AbortSignal.timeout(12000) });
  if (!r.ok) throw new Error("Source error " + r.status);
  const data = await r.json();
  if (cache.size > 500) cache.clear();
  cache.set(url, { at: Date.now(), data });
  return data;
}
const safe = p => p.catch(() => null);

// فلتر المحتوى غير المناسب: الوسوم والاسم والتصنيف العمري
const BAD = /nsfw|nud(e|ity)|naked|sex|hentai|porn|erotic|adult|lewd|ecchi|boob|busty|waifu|harem|strip|fetish|milf|18\+/i;
const blocked = g => BAD.test(g.name + " " + g.slug) ||
  g.esrb_rating?.slug === "adults-only" ||
  (g.tags || []).some(x => BAD.test(x.slug + " " + x.name));
// الألعاب المجهولة (بلا متابعين) غالباً غير مصنفة، لذلك نخفيها
const allowed = g => !blocked(g) && g.added >= 10;

async function list(q) {
  const u = new URL(RAWG), today = new Date().toISOString().slice(0, 10);
  const set = (k, v) => u.searchParams.set(k, v);
  const tab = q.get("tab"), year = q.get("year"), search = (q.get("search") || "").slice(0, 100);
  if (tab === "mobile" && search) {
    if (q.get("page") > 1) return { count: 0, next: null, results: [] };
    const d = await get("https://itunes.apple.com/search?country=sa&entity=software&limit=200&term=" + encodeURIComponent(search));
    const results = d.results.filter(a => a.genreIds.includes("6014") && !/1[678]\+/.test(a.contentAdvisoryRating) && !BAD.test(a.trackName + " " + a.description))
      .map(a => ({ id: a.trackId, name: a.trackName, background_image: a.artworkUrl512, released: a.releaseDate.slice(0, 10), rating: a.averageUserRating?.toFixed(1), store: a.trackViewUrl }));
    return { count: results.length, next: null, results };
  }
  set("key", KEY);
  set("page", Math.max(1, parseInt(q.get("page")) || 1));
  set("page_size", "40");
  if (search) set("search", search);
  else set("ordering", { popular: "-added", rating: "-metacritic", new: "-released", name: "name", soon: "released" }[q.get("sort")] || "-added");
  if (tab === "mobile") set("parent_platforms", "4,8");
  else if (/^[1-8]$/.test(q.get("platform"))) set("parent_platforms", q.get("platform"));
  if (tab === "upcoming") set("dates", today + "," + (new Date().getFullYear() + 8) + "-12-31");
  else if (/^\d{4}$/.test(year)) set("dates", year + "-01-01," + year + "-12-31");
  else if (q.get("sort") === "new") set("dates", "1970-01-01," + today);
  if (q.get("genre")) set("genres", q.get("genre"));
  if (q.get("mode")) set("tags", q.get("mode"));
  if (/^\d+$/.test(q.get("store"))) set("stores", q.get("store"));
  if (q.get("recent")) set("dates", new Date(Date.now() - 180 * 864e5).toISOString().slice(0, 10) + "," + today);
  const data = await get(u.href);
  return { ...data, results: data.results.filter(allowed) };
}

async function home() {
  const row = p => safe(list(new URLSearchParams(p))).then(d => (d?.results || []).slice(0, 12));
  const [popular, fresh, top, soon, free, sale] = await Promise.all([
    row({}), row({ recent: 1 }), row({ sort: "rating" }), row({ tab: "upcoming" }), row({ mode: "free-to-play" }),
    safe(get(CS + "deals?pageSize=40&onSale=1&sortBy=DealRating"))
  ]);
  const deals = (sale || []).filter(d => d.steamRatingCount >= 500 && !BAD.test(d.title)).slice(0, 12);
  return { popular, fresh, top, soon, free, deals };
}

async function details(id, lang) {
  const [game, links] = await Promise.all([
    get(RAWG + "/" + id + "?key=" + KEY),
    safe(get(RAWG + "/" + id + "/stores?key=" + KEY))
  ]);
  if (blocked(game)) return { error: "محتوى غير متاح" };
  const stores = (links?.results || []).filter(s => /^https?:/.test(s.url)).map(s => ({ id: s.store_id, url: s.url }));
  // رقم Steam من رابط اللعبة نفسه، وليس بتخمين الاسم
  const steamId = stores.find(s => s.id === 1)?.url.match(/\/app\/(\d+)/)?.[1];
  let steam = null, offers = [];
  if (steamId) {
    const [s, found] = await Promise.all([
      safe(get("https://store.steampowered.com/api/appdetails?cc=us&appids=" + steamId + "&l=" + (lang === "ar" ? "arabic" : "english"))),
      safe(get(CS + "games?steamAppID=" + steamId))
    ]);
    steam = s?.[steamId]?.data || null;
    if (found?.[0]) {
      const [info, shops] = await Promise.all([safe(get(CS + "games?id=" + found[0].gameID)), safe(get(CS + "stores"))]);
      offers = (info?.deals || []).map(d => ({
        store: shops?.find(x => x.storeID === d.storeID && x.isActive)?.storeName,
        price: d.price, url: "https://www.cheapshark.com/redirect?dealID=" + d.dealID
      })).filter(d => d.store).sort((a, b) => a.price - b.price);
    }
  }
  const genres = (game.genres || []).map(x => x.slug).join(",");
  const [shots, alike] = await Promise.all([
    steam ? null : safe(get(RAWG + "/" + id + "/screenshots?key=" + KEY)),
    genres ? safe(list(new URLSearchParams({ genre: genres }))) : null
  ]);
  const images = (steam?.screenshots?.map(x => x.path_thumbnail) || shots?.results?.map(x => x.image) || []).slice(0, 6);
  const similar = (alike?.results || []).filter(x => x.id !== game.id).slice(0, 6).map(x => ({ id: x.id, name: x.name }));
  return { game, stores, steam, offers, images, similar };
}

function client() {
  const $ = id => document.getElementById(id);
  const esc = v => String(v ?? "").replace(/[&<>"']/g, c => "&#" + c.charCodeAt(0) + ";");
  let lang = "ar", page = 1, tab = "home", games = [], favs = [], compare = [], seq = 0, current = 0;
  try { favs = JSON.parse(localStorage.getItem("s5r_favorites")) || []; } catch {}
  const t = (a, e) => lang === "ar" ? a : e;
  const STORE = { 1: "Steam", 2: "Microsoft / Xbox", 3: "PlayStation Store", 4: "App Store", 5: "GOG", 6: "Nintendo", 7: "Xbox 360", 8: "Google Play", 9: "itch.io", 11: "Epic Games" };
  const AR = { "Minimum:": "الحد الأدنى:", "Recommended:": "الموصى به:", "OS": "نظام التشغيل", "Processor": "المعالج", "Memory": "الذاكرة", "Graphics": "كرت الشاشة", "Storage": "التخزين", "Sound Card": "كرت الصوت", "Network": "الشبكة", "Additional Notes": "ملاحظات" };
  const plain = v => new DOMParser().parseFromString(String(v || "").replace(/<br[^>]*>|<\/li>|<\/p>/g, "|"), "text/html")
    .body.textContent.split("|").map(x => x.trim()).filter(Boolean)
    .map(x => lang === "ar" ? x.replace(/^(Minimum:|Recommended:|OS|Processor|Memory|Graphics|Storage|Sound Card|Network|Additional Notes)/, m => AR[m]) : x)
    .map(x => '<p dir="auto">' + esc(x) + "</p>").join("");
  const link = (u, a, b) => '<a class="offer" target="_blank" rel="noopener" href="' + esc(u) + '"><span>' + esc(a) + "</span><b>" + esc(b) + "</b></a>";
  let saver = false;
  const thumb = u => String(u || "").replace("media.rawg.io/media/", "media.rawg.io/media/resize/" + (saver ? 200 : 420) + "/-/").replace("512x512", saver ? "200x200" : "512x512");
  document.addEventListener("load", e => e.target.classList?.add("ok"), true);
  document.addEventListener("error", e => {
    const i = e.target;
    if (i.dataset?.full && i.src !== i.dataset.full) i.src = i.dataset.full;
  }, true);
  const card = g => '<article' + (g.store ? "" : ' data-open="' + g.id + '"') + '><button class="heart" data-a="fav" data-id="' + g.id + '">' + (favs.some(f => f.id === g.id) ? "♥" : "♡") +
    '</button><img loading="lazy" decoding="async" alt="" data-full="' + esc(g.background_image) + '" src="' + esc(thumb(g.background_image)) + '"><h3 dir="auto">' + esc(g.name) + "</h3><p>" +
    esc(g.tba ? t("موعدها لم يعلن", "TBA") : g.released || "-") + " | ★ " + esc(g.rating || "-") + "</p>" +
    (g.store ? link(g.store, "App Store", "↗") + link("https://play.google.com/store/search?c=apps&q=" + encodeURIComponent(g.name), t("بحث في Google Play", "Search Google Play"), "⌕") : "") + "</article>";
  const recent = () => { try { return JSON.parse(localStorage.getItem("s5r_recent")) || []; } catch { return []; } };
  const draw = () => {
    if (tab === "home") for (const h of $("games").querySelectorAll(".heart")) h.textContent = favs.some(f => f.id === Number(h.dataset.id)) ? "♥" : "♡";
    else $("games").innerHTML = games.map(card).join("") || "<p>" + t("لا توجد نتائج", "No results") + "</p>";
    $("favs").innerHTML = favs.map(card).join("");
  };

  let busy = false, hasNext = false;
  const io = new IntersectionObserver(x => { if (x[0].isIntersecting && hasNext && !busy) load(true); }, { rootMargin: "600px" });
  async function home(n) {
    $("games").className = "";
    $("games").innerHTML = '<div class="sk"></div><br><div class="sk"></div>';
    $("more").textContent = "";
    hasNext = false;
    try {
      const r = await fetch("/api/home"), d = await r.json();
      if (n !== seq) return;
      if (!r.ok) throw new Error(d.error);
      const seen = recent(), day = d.popular[Math.floor(Date.now() / 864e5) % (d.popular.length || 1)];
      games = [d.popular, d.fresh, d.top, d.soon, d.free, seen].flat();
      const row = (a, e, list) => list.length ? "<h2>" + t(a, e) + '</h2><div class="row">' + list.map(card).join("") + "</div>" : "";
      $("games").innerHTML = (day ? "<h2>" + t("🌟 لعبة اليوم", "🌟 Game of the day") + '</h2><div class="hero">' + card(day) + "</div>" : "") +
        row("🔥 الأكثر شعبية", "🔥 Popular", d.popular) + row("🆕 صدرت مؤخراً", "🆕 New releases", d.fresh) + row("⭐ الأعلى تقييماً", "⭐ Top rated", d.top) +
        (d.deals.length ? "<h2>" + t("💸 تخفيضات", "💸 Deals") + '</h2><div class="row">' + d.deals.map(x => '<article><img loading="lazy" alt="" src="' + esc(x.thumb) + '"><h3 dir="auto">' + esc(x.title) + "</h3><p><s>$" + esc(x.normalPrice) + "</s> $" + esc(x.salePrice) + " (-" + Math.round(x.savings) + "%)</p>" + link("https://www.cheapshark.com/redirect?dealID=" + x.dealID, t("اذهب للعرض", "Get deal"), "↗") + "</article>").join("") + "</div>" : "") +
        row("🚀 قادمة", "🚀 Coming soon", d.soon) + row("🆓 مجانية", "🆓 Free to play", d.free) + row("👀 شاهدتها مؤخراً", "👀 Recently viewed", seen);
      draw();
    } catch (e) { if (n === seq) { $("games").innerHTML = ""; $("more").textContent = e.message; } }
  }
  function activate(name) {
    tab = name;
    for (const x of document.querySelectorAll(".tab[data-tab]")) x.classList.toggle("on", x.dataset.tab === name);
  }
  async function load(more) {
    const n = ++seq;
    if (tab === "home" && $("q").value.trim()) activate("all");
    busy = true;
    try { localStorage.setItem("s5r_settings", JSON.stringify({ lang, tab, saver, mode: $("mode").value, store: $("store").value, platform: $("platform").value, genre: $("genre").value, sort: $("sort").value, year: $("year").value })); } catch {}
    page = more ? page + 1 : 1;
    if (tab === "home") { busy = false; return home(n); }
    $("games").className = "grid";
    if (!more) { games = []; $("games").innerHTML = '<div class="sk"></div>'.repeat(6); }
    $("more").textContent = t("جاري التحميل...", "Loading...");
    const p = new URLSearchParams({ page, tab, search: $("q").value.trim() });
    for (const k of ["platform", "genre", "sort", "year", "mode", "store"]) p.set(k, $(k).value);
    try {
      const r = await fetch("/api/games?" + p), d = await r.json();
      if (n !== seq) return;
      if (!r.ok) throw new Error(d.error);
      games = games.concat(d.results);
      hasNext = Boolean(d.next);
      $("more").textContent = "";
      if (more && $("games").querySelector("article")) $("games").insertAdjacentHTML("beforeend", d.results.map(card).join(""));
      else draw();
      io.unobserve($("more"));
      io.observe($("more"));
    } catch (e) { if (n === seq) { if (!more) $("games").innerHTML = ""; hasNext = false; $("more").textContent = e.message; } }
    if (n === seq) busy = false;
  }

  async function open(id) {
    current = id;
    $("body").innerHTML = "<p>...</p>";
    if (!$("modal").open) $("modal").showModal();
    try {
      const r = await fetch("/api/games/" + id + "?lang=" + lang), d = await r.json();
      if (!r.ok || d.error) throw new Error(d.error);
      if (current !== id) return;
      const g = d.game, s = d.steam, names = a => (a || []).map(x => x.name).join(", ");
      let h = (saver ? "" : '<img alt="" src="' + esc(g.background_image) + '">') + '<h2 dir="auto">' + esc(g.name) + "</h2>" +
        plain(s?.about_the_game || g.description) +
        "<p>" + t("الإصدار", "Release") + ": " + esc(g.tba ? "TBA" : g.released) + "</p><p>" + t("المطور", "Developer") + ": " + esc(names(g.developers)) +
        "</p><p>" + t("المنصات", "Platforms") + ": " + esc(names((g.platforms || []).map(x => x.platform))) + "</p><h3>" + t("صفحة اللعبة في المتاجر", "Store pages") + "</h3>";
      h += d.stores.map(x => link(x.url, STORE[x.id] || t("متجر", "Store"), "↗")).join("") || "<p>" + t("لا يوجد رابط متجر مؤكد لهذه اللعبة.", "No confirmed store link.") + "</p>";
      const mobile = (g.parent_platforms || []).some(x => [4, 8].includes(x.platform.id));
      if (mobile && !d.stores.some(x => x.id === 8)) h += link("https://play.google.com/store/search?c=apps&q=" + encodeURIComponent(g.name), t("بحث في Google Play (رابط غير مؤكد)", "Search Google Play"), "⌕");
      if (d.offers.length) h += "<h3>" + t("الأسعار بالدولار", "Prices (USD)") + "</h3>" + d.offers.map(o => link(o.url, o.store, "$" + o.price)).join("");
      if (s) h += "<h3>" + t("متطلبات التشغيل", "System requirements") + "</h3>" + plain(s.pc_requirements?.minimum) + plain(s.pc_requirements?.recommended);
      h += "<p>" + esc((s?.categories || []).map(c => c.description).join(" • ")) + "</p>";
      if (s?.supported_languages) h += "<h3>" + t("اللغات", "Languages") + "</h3>" + plain(s.supported_languages);
      if (!saver) h += '<div class="shots">' + d.images.map(u => '<img loading="lazy" alt="" src="' + esc(u) + '">').join("") + "</div>";
      h += link("https://www.youtube.com/results?search_query=" + encodeURIComponent(g.name + " official trailer"), t("إعلان اللعبة (بحث YouTube)", "Trailer (YouTube search)"), "▶");
      h += '<button id="share">' + t("🔗 مشاركة", "🔗 Share") + '</button> <button id="cmp">' + t("⚖️ أضف للمقارنة", "⚖️ Compare") + "</button>";
      h += "<h3>" + t("ألعاب مشابهة", "Similar games") + "</h3>" + d.similar.map(x => '<button class="pick" data-a="open" data-id="' + x.id + '">' + esc(x.name) + "</button>").join("");
      $("body").innerHTML = h;
      $("modal").scrollTop = 0;
      try { localStorage.setItem("s5r_recent", JSON.stringify([{ id: g.id, name: g.name, background_image: g.background_image, released: g.released, rating: g.rating }, ...recent().filter(x => x.id !== g.id)].slice(0, 12))); } catch {}
      $("share").onclick = async () => {
        const u = location.origin + "/#g" + g.id;
        try { if (navigator.share) await navigator.share({ title: g.name, url: u }); else { await navigator.clipboard.writeText(u); $("share").textContent = "✅"; } } catch {}
      };
      $("cmp").onclick = () => {
        compare = [...compare.filter(x => x.id !== g.id), { ...g, price: d.offers[0]?.price }].slice(-3);
        const row = (label, f) => "<tr><th>" + label + "</th>" + compare.map(x => "<td>" + esc(f(x) || "-") + "</td>").join("") + "</tr>";
        $("body").innerHTML = "<h2>" + t("المقارنة", "Compare") + "</h2>" + (compare.length < 2 ? "<p>" + t("افتح لعبة ثانية وأضفها.", "Add another game.") + "</p>" : "") +
          '<div style="overflow:auto"><table>' + row("", x => x.name) + row(t("التقييم", "Rating"), x => x.rating) + row("Metacritic", x => x.metacritic) +
          row(t("الإصدار", "Release"), x => x.released) + row(t("التصنيف", "Genres"), x => names(x.genres)) +
          row(t("المنصات", "Platforms"), x => names((x.platforms || []).map(p => p.platform))) + row(t("أقل سعر $", "Best price $"), x => x.price) + "</table></div>";
      };
    } catch (e) { $("body").innerHTML = "<p>" + esc(e.message) + "</p>"; }
  }

  function menus() {
    for (const sel of $("side").querySelectorAll("select")) {
      let box = sel.nextElementSibling;
      if (box?.tagName !== "DETAILS") { box = document.createElement("details"); sel.after(box); }
      const head = document.createElement("summary");
      head.textContent = sel.selectedOptions[0].textContent + " ▾";
      box.replaceChildren(head, ...[...sel.options].map(o => {
        const b = document.createElement("button");
        b.className = "pick" + (o.selected ? " on" : "");
        b.textContent = o.textContent;
        b.onclick = () => { sel.value = o.value; box.open = false; menus(); sel.onchange(); };
        return b;
      }));
    }
  }
  const side = open => $("side").classList.toggle("open", open);
  $("burger").onclick = () => side(true);
  $("shade").onclick = () => side(false);

  function translate() {
    document.documentElement.lang = lang;
    document.documentElement.dir = t("rtl", "ltr");
    for (const el of document.querySelectorAll("[data-en]")) {
      el.dataset.ar ||= el.textContent;
      el.textContent = el.dataset[lang];
    }
    $("lang").textContent = t("English", "العربية");
    $("q").placeholder = t("ابحث عن لعبة...", "Search games...");
    menus();
  }
  document.addEventListener("click", e => {
    const a = e.target.closest("article[data-open]");
    if (a && !e.target.closest("button,a")) return open(Number(a.dataset.open));
    const b = e.target.closest("button");
    if (!b) return;
    if (b.dataset.tab) { tab = b.dataset.tab;
      for (const x of document.querySelectorAll(".tab")) x.classList.toggle("on", x === b);
      side(false); $("sort").value = tab === "upcoming" ? "soon" : "popular"; menus(); return load(); }
    if (!b.dataset.a) return;
    const id = Number(b.dataset.id), g = games.find(x => x.id === id) || favs.find(x => x.id === id);
    if (b.dataset.a === "open") return open(id);
    if (b.dataset.a === "fav") {
      favs = favs.some(x => x.id === id) ? favs.filter(x => x.id !== id) : [...favs, g];
      try { localStorage.setItem("s5r_favorites", JSON.stringify(favs)); } catch {}
      return draw();
    }
  });
  for (let y = new Date().getFullYear(); y >= 1980; y--) $("year").add(new Option(y, y));
  $("lang").onclick = () => { lang = t("en", "ar"); translate(); load(); };
  $("form").onsubmit = e => { e.preventDefault(); page = 1; load(); };
  for (const k of ["platform", "genre", "sort", "year", "mode", "store"]) $(k).onchange = () => { if (tab === "home") activate("all"); load(); };
  const label = () => $("saver").textContent = (saver ? "✅ " : "📉 ") + t("توفير البيانات", "Data saver");
  $("saver").onclick = () => { saver = !saver; label(); side(false); load(); };
  $("lang").addEventListener("click", label);
  try {
    const p = JSON.parse(localStorage.getItem("s5r_settings")) || {};
    for (const k of ["platform", "genre", "sort", "year", "mode", "store"]) if (p[k] !== undefined) $(k).value = p[k];
    saver = Boolean(p.saver);
    tab = p.tab || "home";
    for (const x of document.querySelectorAll(".tab")) x.classList.toggle("on", x.dataset.tab === tab);
    if (p.lang === "en") { lang = "en"; translate(); }
  } catch {}
  label();
  $("random").onclick = async () => {
    side(false);
    try {
      const d = await (await fetch("/api/games?page=" + (1 + Math.floor(Math.random() * 20)))).json();
      if (d.results?.length) open(d.results[Math.floor(Math.random() * d.results.length)].id);
    } catch {}
  };
  menus();
  load();
  const shared = location.hash.match(/^#g(\d+)$/);
  if (shared) open(Number(shared[1]));
}

const opt = list => list.map(([v, a, e]) => '<option value="' + v + '" data-en="' + e + '">' + a + "</option>").join("");
const html = `<!DOCTYPE html><html lang="ar" dir="rtl"><head><meta charset="UTF-8">
${GOOGLE}
<meta name="description" content="SAKHER GAMES دليلك لعالم الألعاب: ابحث في ألعاب الكمبيوتر والأجهزة والجوال، وقارن أسعار ومتطلبات ألعاب الكمبيوتر.">
<link rel="icon" type="image/png" sizes="192x192" href="/icon.png">
<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Cairo:wght@600;700;900&family=Poppins:wght@500;700;800&display=swap">
<meta name="viewport" content="width=device-width,initial-scale=1"><title>SAKHER GAMES</title><style>
body{margin:0;background:#090b13;color:#f5f5fa;font-family:Cairo,Arial,sans-serif}header,main,footer{padding:20px 4%}header{background:#151030}
form,nav{display:flex;gap:8px;flex-wrap:wrap;margin:8px 0}
input,select,button{font:inherit;padding:9px 12px;border-radius:8px;border:1px solid #293449;background:#192235;color:#fff}input{flex:1;min-width:160px}
button{background:#6d3fe0;cursor:pointer}button:disabled{opacity:.3}
.grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(240px,1fr));gap:14px}
article{background:#111724;border-radius:12px;padding:12px}article img{width:100%;aspect-ratio:16/9;object-fit:cover;border-radius:8px}
dialog{width:min(760px,92vw);max-height:88vh;background:#111724;color:#fff;border:1px solid #8959f5;border-radius:14px}dialog img{max-width:100%;border-radius:8px}
.offer{display:flex;justify-content:space-between;background:#192235;color:#fff;padding:11px;margin:7px 0;border-radius:8px;text-decoration:none}.offer b{color:#41d5a0}
a{color:#b79bff}article{cursor:pointer;position:relative}.heart{position:absolute;top:18px;left:18px;padding:4px 11px;background:#000a}
body{font-family:Cairo,sans-serif;font-weight:700;line-height:1.7}html[lang=en] body{font-family:Poppins,sans-serif;font-weight:500}
h1,h2,h3{font-weight:900}header h1{display:inline-block;margin:0 10px}
aside{position:fixed;top:0;bottom:0;left:0;width:270px;box-sizing:border-box;overflow-y:auto;padding:20px 14px;background:#120e26;border-right:1px solid #2c2450;z-index:10;transform:translateX(-101%);transition:transform .3s ease}
aside.open{transform:none}#shade{position:fixed;inset:0;background:#0009;z-index:9;opacity:0;pointer-events:none;transition:opacity .3s}aside.open+#shade{opacity:1;pointer-events:auto}
aside select{display:none}hr{border:0;border-top:1px solid #2c2450}
.tab,summary,.pick{display:block;width:100%;box-sizing:border-box;text-align:start;margin:5px 0;background:transparent;border:1px solid transparent}
.tab.on,.pick.on{background:linear-gradient(90deg,#6d3fe0,#9b5cf6);box-shadow:0 4px 16px #6d3fe066}
summary{cursor:pointer;padding:10px 12px;border-radius:8px;background:#192235}details .pick{animation:in .25s ease}
button{transition:transform .12s,background .25s}button:active{transform:scale(.95)}
article{animation:in .4s ease both;transition:transform .2s}article:active{transform:scale(.98)}
.sk{height:230px;border-radius:12px;background:linear-gradient(100deg,#111724 30%,#1d2740 50%,#111724 70%) 0 0/200% 100%;animation:shine 1.2s linear infinite}
dialog[open]{animation:in .3s ease}
@keyframes in{from{opacity:0;transform:translateY(14px)}}@keyframes shine{to{background-position:-200% 0}}
@media(min-width:900px){aside{transform:none}body{padding-left:270px}#burger,#shade{display:none}}
@media(prefers-reduced-motion:reduce){*{animation:none!important;transition:none!important}}
article img,.pick img{background:#1d2740}article img{opacity:0;transition:opacity .5s}article img.ok{opacity:1}
.row{display:flex;gap:12px;overflow-x:auto;scroll-snap-type:x mandatory;padding-bottom:8px}.row article{flex:0 0 240px;scroll-snap-align:start}
.hero{max-width:560px}.shots{display:grid;grid-template-columns:repeat(auto-fit,minmax(200px,1fr));gap:8px}table{border-collapse:collapse}th,td{border:1px solid #293449;padding:8px;min-width:100px}
</style></head><body>
<aside id="side"><h2>SAKHER GAMES</h2>
<button class="tab on" data-tab="home" data-en="🏠 Home">🏠 الرئيسية</button><button class="tab" data-tab="all" data-en="🎮 All games">🎮 كل الألعاب</button><button class="tab" data-tab="mobile" data-en="📱 Mobile games">📱 ألعاب الجوال</button><button class="tab" data-tab="upcoming" data-en="🚀 Coming soon">🚀 ألعاب قادمة</button>
<button class="tab" id="random" data-en="🎲 Random game">🎲 لعبة عشوائية</button><hr><button class="tab" id="saver"></button><select id="mode">${opt([["", "كل أنماط اللعب", "All modes"], ["singleplayer", "لاعب واحد", "Single player"], ["multiplayer", "جماعي", "Multiplayer"], ["co-op", "تعاوني", "Co-op"], ["open-world", "عالم مفتوح", "Open world"], ["survival", "بقاء", "Survival"], ["story-rich", "قصة قوية", "Story rich"], ["free-to-play", "مجانية", "Free to play"]])}</select>
<select id="store">${opt([["", "كل المتاجر", "All stores"], [1, "Steam", "Steam"], [11, "Epic Games", "Epic Games"], [5, "GOG", "GOG"], [2, "Microsoft Store", "Microsoft Store"], [3, "PlayStation Store", "PlayStation Store"], [6, "Nintendo", "Nintendo"], [8, "Google Play", "Google Play"], [4, "App Store", "App Store"]])}</select>
<select id="platform">${opt([["", "كل المنصات", "All platforms"], [1, "كمبيوتر", "PC"], [2, "PlayStation", "PlayStation"], [3, "Xbox", "Xbox"], [7, "Nintendo", "Nintendo"], [8, "Android", "Android"], [4, "iOS", "iOS"], [5, "Mac", "Mac"], [6, "Linux", "Linux"]])}</select>
<select id="genre">${opt([["", "كل التصنيفات", "All genres"], ["action", "أكشن", "Action"], ["adventure", "مغامرات", "Adventure"], ["role-playing-games-rpg", "RPG", "RPG"], ["shooter", "تصويب", "Shooter"], ["strategy", "استراتيجية", "Strategy"], ["sports", "رياضة", "Sports"], ["racing", "سباق", "Racing"], ["fighting", "قتال", "Fighting"], ["puzzle", "ألغاز", "Puzzle"], ["simulation", "محاكاة", "Simulation"], ["arcade", "أركيد", "Arcade"], ["casual", "خفيفة", "Casual"], ["indie", "مستقلة", "Indie"], ["family", "عائلية", "Family"]])}</select>
<select id="year">${opt([["", "كل السنوات", "All years"]])}</select>
<select id="sort">${opt([["popular", "الأشهر", "Popular"], ["rating", "الأعلى تقييماً", "Top rated"], ["new", "الأحدث", "Newest"], ["soon", "الأقرب صدوراً", "Soonest"], ["name", "الاسم", "Name"]])}</select></aside><div id="shade"></div>
<header><button id="burger" aria-label="menu">☰</button><h1>SAKHER GAMES</h1><button id="lang">English</button>
<form id="form"><input id="q" placeholder="ابحث عن لعبة..."><button data-en="Search">بحث</button>
</form></header>
<main><div id="games"></div><p id="more"></p>
<h2 data-en="Favorites">المفضلة</h2><div id="favs" class="grid"></div></main>
<footer>Data: <a href="https://rawg.io">RAWG</a> · CheapShark · Steam</footer>
<dialog id="modal"><form method="dialog"><button data-en="Close">إغلاق</button></form><div id="body"></div></dialog>
<script>(${client})()</script></body></html>`;

const missing = `<!DOCTYPE html><html lang="ar" dir="rtl"><head><meta charset="UTF-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>404 | SAKHER GAMES</title>
<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Cairo:wght@700;900&display=swap">
<style>body{margin:0;min-height:100vh;display:grid;place-content:center;text-align:center;padding:20px;background:radial-gradient(circle,#251657,#090b13 70%);color:#fff;font-family:Cairo,sans-serif}
h1{font-size:96px;margin:0;color:#9b5cf6}a{display:inline-block;background:#6d3fe0;color:#fff;padding:12px 28px;border-radius:10px;text-decoration:none}</style></head>
<body><h1>404</h1><h2>🎮 انتهت اللعبة، الصفحة غير موجودة</h2><p dir="ltr">Game over. Page not found.</p><p><a href="/">العودة للرئيسية</a></p></body></html>`;

http.createServer(async (req, res) => {
  const reply = (status, type, body) => { res.writeHead(status, { "Content-Type": type + "; charset=utf-8" }); res.end(body); };
  const json = (status, data) => reply(status, "application/json", JSON.stringify(data));
  try {
    const url = new URL(req.url, "http://localhost");
    if (url.pathname === "/") return reply(200, "text/html", html);
    if (!url.pathname.startsWith("/api/")) return reply(404, "text/html", missing);
    if (!KEY) return json(503, { error: "أضف RAWG_API_KEY" });
    if (url.pathname === "/api/home") return json(200, await home());
    if (url.pathname === "/api/games") return json(200, await list(url.searchParams));
    const id = url.pathname.match(/^\/api\/games\/(\d+)$/)?.[1];
    if (id) return json(200, await details(id, url.searchParams.get("lang")));
    json(404, { error: "Not found" });
  } catch {
    json(502, { error: "تعذر الوصول إلى مصدر البيانات، حاول مرة أخرى." });
  }
}).listen(PORT);
