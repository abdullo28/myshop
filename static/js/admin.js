"use strict";
/* admin panel */

const ADMIN_TITLES = { "": "Statistika", users: "Foydalanuvchilar", shops: "Do'konlar", orders: "Buyurtmalar",
  items: "Mahsulotlar", videos: "Videolar", catalog: "Katalog", moderation: "Moderatsiya", reports: "Shikoyatlar", verify: "Sotuvchini tasdiqlash", log: "Amallar jurnali", system: "Tizim sozlamalari" };

page(/^\/admin(?:\/(\w+))?$/, (m) => {
  let tab = ADMIN_TITLES[m[1] || ""] !== undefined ? m[1] || "" : "";
  if (!adminNav().some((n) => n.path === "/admin" + (tab ? "/" + tab : ""))) tab = "";   // e.g. a moderator on /admin/system
  app.innerHTML = `<div class="page cabinet seller admin">
    <nav class="ptabs mtabs">${adminNav().map((n) => `<a href="${n.path}" data-link class="${n.path === location.pathname ? "active" : ""}">${icon(n.icon, 18)} ${n.label}${n.badge ? `<b class="tab-badge" data-badge="${n.badge}" hidden></b>` : ""}</a>`).join("")}</nav>
    <div class="sp-head"><h1>${ADMIN_TITLES[tab]}</h1><div class="sp-acts"><div class="sp-acts" id="admActs"></div>
      <button type="button" class="ak-btn" data-ak title="Ctrl+K">${I.search}<span>Qidirish</span><kbd>Ctrl K</kbd></button></div></div>
    <div id="admBody"><div class="skeleton" style="height:200px;border-radius:18px"></div></div>
  </div>`;
  const fn = { "": adminStats, users: adminUsers, shops: adminShops, orders: adminOrders, items: adminItems, videos: adminVideos, catalog: adminCatalog,
    moderation: adminModeration, reports: adminReports, verify: adminVerify, log: adminLog, system: adminSystem }[tab];
  adminReload = null;
  paintUnread();
  fn($("#admBody")).catch((err) => { $("#admBody").innerHTML = `<div class="form-error show">${esc(err.message)}</div>`; });
}, { auth: true, role: "staff" });

/* what is set up on the server: API keys (yes / no only), mode, cross-posting activity */
const KEY_INFO = {
  PUBLIC_URL: ["Sayt manzili", "https://myshop.uz — HTTPS bo'lishi shart"],
  TELEGRAM_BOT_TOKEN: ["Bot tokeni", "@BotFather → /newbot bergan token. Saqlashda tekshiriladi, bot nomi avtomatik olinadi"],
  TELEGRAM_BOT_USERNAME: ["Bot nomi", "Token saqlanganda avtomatik to'ldiriladi"],
  GOOGLE_CLIENT_ID: ["Google Client ID", "Gmail bilan kirish uchun. YouTube uchun alohida client bo'lmasa, shu ishlatiladi"],
  YOUTUBE_CLIENT_ID: ["YouTube Client ID", "Google Cloud → Credentials → OAuth client (Web application)"],
  YOUTUBE_CLIENT_SECRET: ["YouTube Client secret", "O'sha OAuth client'ning secret'i"],
  META_APP_ID: ["Meta App ID", "developers.facebook.com → ilovangiz → App settings → Basic"],
  META_APP_SECRET: ["Meta App secret", "O'sha sahifadagi App secret"],
  R2_ACCOUNT_ID: ["Account ID", "Cloudflare → R2 → o'ng tomondagi Account ID"],
  R2_ACCESS_KEY_ID: ["Access Key ID", "R2 → Manage API tokens → Create token (Object Read & Write, shu bucket)"],
  R2_SECRET_ACCESS_KEY: ["Secret Access Key", "O'sha tokenning Secret Access Key'i (faqat bir marta ko'rsatiladi)"],
  R2_BUCKET: ["Bucket nomi", "Masalan: myshop-videos"],
  R2_PUBLIC_URL: ["Ochiq domen", "Bucket → Settings → Custom Domains: masalan https://media.myshop.uz"],
  SMTP_HOST: ["SMTP server", "Masalan smtp.gmail.com yoki smtp-relay.brevo.com"],
  SMTP_PORT: ["Port", "587 (tavsiya). Hetzner 25 va 465 portlarni yopib qo'ygan"],
  SMTP_USER: ["Login", "Odatda pochta manzili (Gmail) yoki SMTP login (Brevo)"],
  SMTP_PASSWORD: ["Parol", "Gmail: «App password» (16 belgi, 2 bosqichli himoya yoqilgan bo'lishi kerak). Oddiy parol ishlamaydi"],
  SMTP_FROM: ["Yuboruvchi", "Xat kimdan kelgani: masalan myshop.uz &lt;noreply@myshop.uz&gt;. Bo'sh bo'lsa — login"],
  R2_BACKUP_BUCKET: ["Zaxira bucket", "Kunlik zaxira nusxalar uchun ALOHIDA bucket, ochiq domen ulanMAGAN (masalan myshop-backups). Token ikkala bucketga ruxsatli bo'lsin"],
};
const KEY_GROUPS = [["site", "Sayt", "website"], ["telegram", "Telegram", "telegram"], ["google", "Google (Gmail bilan kirish)", "google"],
  ["youtube", "YouTube Shorts", "youtube"], ["meta", "Instagram + Facebook (Meta)", "instagram"],
  ["r2", "Cloudflare R2 (videolarni saqlash)", "upload"], ["smtp", "Pochta (SMTP) — ro'yxatdan o'tish kodlari", "mail"]];

I.mail = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="5" width="18" height="14" rx="2"/><path d="m3 7 9 6 9-6"/></svg>';

async function keysForm(el) {
  const d = await api("/api/admin/settings");
  const src = { panel: "panelda kiritilgan", env: "server muhitidan (env)" };
  el.innerHTML = `<form class="keys-form" id="keysForm" novalidate>
    ${KEY_GROUPS.map(([g, title, ic]) => `<div class="key-group">
      <h3><span class="pn-ic kind-${ic === "website" ? "site" : ic}">${I[ic]}</span> <span translate="no">${title}</span></h3>
      ${g === "youtube" ? `<small class="hint">Redirect URI: <code translate="no">${esc(d.redirects.youtube)}</code></small>` : ""}
      ${g === "meta" ? `<small class="hint">Redirect URI: <code translate="no">${esc(d.redirects.meta)}</code></small>` : ""}
      ${g === "smtp" ? `<small class="hint">Ro'yxatdan o'tish va «Parolni unutdingizmi?» uchun pochtaga kod shu orqali yuboriladi. Sozlanmasa, pochta + parol bilan ro'yxatdan o'tib bo'lmaydi.</small>` : ""}
      ${g === "r2" ? `<small class="hint">Ixtiyoriy. Beshala maydon to'ldirilsa, yuklangan videolar avtomatik R2 ga ko'chiriladi va serverdan o'chiriladi.</small>` : ""}
      ${d.fields.filter((f) => f.group === g).map((f) => `<div class="field key-field">
        <label for="k_${f.key}"><b>${KEY_INFO[f.key][0]}</b> <code translate="no">${f.key}</code>
          ${f.set ? `<span class="key-st ok">✓ ${src[f.source] || ""}</span>` : '<span class="key-st no">kiritilmagan</span>'}</label>
        <div class="key-row">
          <input id="k_${f.key}" name="${f.key}" ${f.secret ? 'type="password" autocomplete="new-password"' : 'autocomplete="off"'}
            placeholder="${f.set ? esc(f.value) : ""}" ${f.key === "TELEGRAM_BOT_USERNAME" ? "readonly" : ""} spellcheck="false">
          ${f.source === "panel" && f.key !== "TELEGRAM_BOT_USERNAME" ? `<button type="button" class="btn sm ghost" data-clear="${f.key}">O'chirish</button>` : ""}
        </div>
        <small class="hint">${KEY_INFO[f.key][1]}</small>
      </div>`).join("")}
      ${g === "smtp" ? `<div class="key-row mail-test"><input id="mailTestTo" type="email" placeholder="${esc(state.me?.email || "siz@gmail.com")}" autocomplete="off">
        <button type="button" class="btn sm" id="mailTestBtn">Sinov xati yuborish</button></div>` : ""}
    </div>`).join("")}
    <div class="form-error"></div>
    <button class="btn btn-primary" type="submit">Saqlash</button>
    <small class="hint">Bo'sh qoldirilgan maydon o'zgarmaydi. Maxfiy kalitlar faqat oxirgi 4 belgisi bilan ko'rsatiladi.</small>
  </form>`;
  const form = $("#keysForm", el);
  const save = (body) => withBusy(form.querySelector('button[type="submit"]'), async () => {
    try { await post("/api/admin/settings", body, "PUT"); toast("Saqlandi"); adminSystem(el.closest("#admBody")); }
    catch (ex) { formError(form, ex.message); }
  });
  form.addEventListener("submit", (e) => {
    e.preventDefault();
    const body = {};
    $$("input", form).forEach((i) => { if (i.value.trim() && !i.readOnly) body[i.name] = i.value.trim(); });
    if (!Object.keys(body).length) return formError(form, "O'zgarish yo'q");
    save(body);
  });
  $("#mailTestBtn", el).addEventListener("click", (e) => withBusy(e.currentTarget, () =>
    post("/api/admin/mail-test", { to: $("#mailTestTo", el).value.trim() })
      .then((r) => toast(`${tr("Sinov xati yuborildi")}: ${r.to}`)).catch((ex) => formError(form, ex.message))));
  form.addEventListener("click", (e) => {
    const b = e.target.closest("[data-clear]");
    if (b && confirm(`${b.dataset.clear} o'chirilsinmi? Server muhitida qiymat bo'lsa, o'shanisi ishlaydi.`)) save({ [b.dataset.clear]: "" });
  });
}

/* maintenance: close the site for everyone except admins / moderators */
async function maintForm(el) {
  const d = await api("/api/admin/maintenance");
  el.innerHTML = `<div class="mt-card ${d.on ? "on" : ""}">
    <div class="mt-head">
      <div><b>Texnik xizmat rejimi</b>
        <small>Yoqilsa, saytni faqat administrator va moderatorlar ko'radi. Qolganlarga «Texnik ishlar» sahifasi chiqadi, xaridlar va e'lonlar to'xtaydi.</small></div>
      <label class="switch mt-sw"><input type="checkbox" id="mtOn" ${d.on ? "checked" : ""} aria-label="Texnik xizmat rejimi"><span></span></label>
    </div>
    <div class="mt-st">${d.on ? `<b class="mt-dot on"></b><span>Yoqilgan — sayt yopiq</span>${d.since ? ` <small>· ${timeAgo(d.since)}</small>` : ""}`
      : `<b class="mt-dot"></b><span>O'chirilgan — sayt ishlayapti</span>`}</div>
    <div class="row2">
      <div class="field"><label for="mtMsg">Foydalanuvchilarga xabar</label>
        <textarea id="mtMsg" maxlength="300" rows="2" placeholder="${esc(d.default)}">${esc(d.message)}</textarea></div>
      <div class="field"><label for="mtUntil">Taxminiy tugash vaqti <small class="muted">(ixtiyoriy)</small></label>
        <input id="mtUntil" type="datetime-local" value="${esc(d.until)}"></div>
    </div>
    <div class="form-error"></div>
    <button type="button" class="btn sm" id="mtSave">Xabarni saqlash</button>
  </div>`;
  const save = (on, btn) => withBusy(btn, async () => {
    try {
      const r = await post("/api/admin/maintenance", { on, message: $("#mtMsg", el).value.trim(), until: $("#mtUntil", el).value }, "PUT");
      state.config.maintenance = { on: r.on, message: r.message || r.default, until: r.until };
      toast(on === d.on ? "Saqlandi" : on ? "Sayt yopildi — texnik xizmat yoqildi" : "Sayt yana ochiq");
      maintBar();
      await maintForm(el);
    } catch (ex) { formError($(".mt-card", el), ex.message); $("#mtOn", el).checked = d.on; }
  });
  $("#mtOn", el).addEventListener("change", (e) => {
    const on = e.target.checked;
    if (on && !confirm("Sayt foydalanuvchilar uchun yopilsinmi? Ular «Texnik ishlar» sahifasini ko'radi.")) { e.target.checked = false; return; }
    save(on, e.target);
  });
  $("#mtSave", el).addEventListener("click", (e) => save(d.on, e.currentTarget));
}

/* ways to add a video: own file, Instagram Reels link, YouTube Shorts link */
const VIDEO_SOURCES = [
  ["upload", "Video yuklash", "upload", "site", "Sotuvchi videoni faylini myshop.uz'ga yuklaydi"],
  ["instagram", "Instagram Reels", "instagram", "instagram", "Instagram Reels havolasini qo'yib video qo'shish"],
  ["youtube", "YouTube Shorts", "youtube", "youtube", "YouTube Shorts havolasini qo'yib video qo'shish"],
];
async function sourcesForm(el) {
  const d = await api("/api/admin/video-sources");
  el.innerHTML = `<div class="vs-list">${VIDEO_SOURCES.map(([k, name, ic, kind, hint]) => `<div class="vs-row ${d[k] ? "" : "vs-off"}">
      <span class="pn-ic kind-${kind}">${I[ic]}</span>
      <div><b translate="no">${name}</b><small>${hint}</small></div>
      <em>${d[k] ? "Yoqilgan" : "O'chirilgan"}</em>
      <label class="switch"><input type="checkbox" data-src="${k}" ${d[k] ? "checked" : ""} aria-label="${name}"><span></span></label>
    </div>`).join("")}</div>
    <small class="hint">O'chirilgan usul bilan yangi video qo'shib bo'lmaydi. Avval qo'shilgan videolar lentada qoladi.</small>
    <div class="form-error"></div>`;
  $$("[data-src]", el).forEach((inp) => inp.addEventListener("change", () => withBusy(inp, async () => {
    try {
      const r = await post("/api/admin/video-sources", { [inp.dataset.src]: inp.checked }, "PUT");
      state.config.videoSources = r;
      const name = VIDEO_SOURCES.find((s) => s[0] === inp.dataset.src)[1];
      toast(`${name}: ${inp.checked ? tr("yoqildi") : tr("o'chirildi")}`);
      await sourcesForm(el);
    } catch (ex) { inp.checked = !inp.checked; formError(el, ex.message); }
  })));
}

/* SEO: the site title, description, share picture, search engine verification */
async function seoForm(el) {
  const d = await api("/api/admin/seo");
  const host = (d.publicUrl || location.origin).replace(/^https?:\/\//, "");
  el.innerHTML = `<form class="seo-form" id="seoForm" novalidate>
    <div class="seo-prev" aria-hidden="true">
      <small translate="no">${esc(host)}</small>
      <b id="seoPT" translate="no"></b>
      <span id="seoPD" translate="no"></span>
    </div>
    <div class="row2">
      <div class="field"><label for="seoName">Sayt nomi</label>
        <input id="seoName" name="siteName" maxlength="60" value="${esc(d.siteName)}" translate="no">
        <small class="hint">Sahifa sarlavhalari oxiriga qo'shiladi: «Mahsulot nomi — ${esc(d.siteName)}»</small></div>
      <div class="field"><label for="seoTitle">Bosh sahifa sarlavhasi <small class="muted seo-cnt" data-for="seoTitle"></small></label>
        <input id="seoTitle" name="title" maxlength="120" value="${esc(d.title)}" translate="no">
        <small class="hint">Brauzer yorlig'ida va Google natijasida chiqadi. 50–60 belgi eng yaxshisi</small></div>
    </div>
    <div class="field"><label for="seoDesc">Tavsif (meta description) <small class="muted seo-cnt" data-for="seoDesc"></small></label>
      <textarea id="seoDesc" name="description" maxlength="300" rows="2" translate="no">${esc(d.description)}</textarea>
      <small class="hint">Google natijasida sarlavha ostida chiqadi. 120–160 belgi eng yaxshisi</small></div>
    <div class="field"><label for="seoKw">Kalit so'zlar <small class="muted">(ixtiyoriy)</small></label>
      <input id="seoKw" name="keywords" maxlength="300" value="${esc(d.keywords)}" placeholder="video do'kon, onlayn xarid, kiyim, Toshkent" translate="no">
      <small class="hint">Vergul bilan. Yandex qisman hisobga oladi, Google e'tiborsiz qoldiradi</small></div>
    <fieldset class="seo-ru">
      <legend>Ruscha versiya <small class="muted" translate="no">${esc((d.publicUrl || location.origin) + "/?lang=ru")}</small></legend>
      <small class="hint">Google va Yandex ruscha qidiruvda shu sarlavha va tavsifni ko'rsatadi. Mahsulotlarning ruscha nomi mahsulot kartochkasidan olinadi</small>
      <div class="field"><label for="seoTitleRu">Sarlavha (ruscha) <small class="muted seo-cnt" data-for="seoTitleRu"></small></label>
        <input id="seoTitleRu" name="titleRu" maxlength="120" value="${esc(d.titleRu)}" translate="no"></div>
      <div class="field"><label for="seoDescRu">Tavsif (ruscha) <small class="muted seo-cnt" data-for="seoDescRu"></small></label>
        <textarea id="seoDescRu" name="descriptionRu" maxlength="300" rows="2" translate="no">${esc(d.descriptionRu)}</textarea></div>
      <div class="field"><label for="seoKwRu">Kalit so'zlar (ruscha)</label>
        <input id="seoKwRu" name="keywordsRu" maxlength="300" value="${esc(d.keywordsRu)}" placeholder="интернет магазин, онлайн покупки, Ташкент" translate="no"></div>
    </fieldset>
    <div class="field"><label>Ulashish rasmi (Open Graph)</label>
      <div class="seo-og">
        <span class="seo-og-img" id="seoOgImg">${d.ogImage ? `<img src="${esc(d.ogImage)}" alt="" referrerpolicy="no-referrer">` : I.image}</span>
        <div class="seo-og-acts">
          <input id="seoOg" name="ogImage" maxlength="500" value="${esc(d.ogImage)}" placeholder="https://… yoki rasm yuklang" spellcheck="false">
          <div><label class="btn sm">${icon("upload", 16)} Rasm yuklash<input type="file" id="seoOgFile" accept="image/*" hidden></label>
            ${d.ogImage ? `<button type="button" class="btn sm ghost" id="seoOgClear">O'chirish</button>` : ""}</div>
        </div>
      </div>
      <small class="hint">Havola Telegram, Facebook va boshqalarda ulashilganda chiqadi. 1200×630 px tavsiya etiladi. Mahsulot va do'kon sahifalari o'z rasmi bilan chiqadi</small></div>
    <label class="switch seo-idx"><input type="checkbox" name="index" ${d.index ? "checked" : ""}><span></span>
      Qidiruv tizimlarida ko'rinsin (Google, Yandex)</label>
    <small class="hint">O'chirilsa, robots.txt barcha botlarni to'xtatadi va sahifalarga noindex qo'yiladi — sayt sinov bosqichida bo'lsa qulay</small>
    <div class="row2">
      <div class="field"><label for="seoG">Google Search Console kodi</label>
        <input id="seoG" name="googleVerify" maxlength="200" value="${esc(d.googleVerify)}" placeholder="google-site-verification kodi" spellcheck="false" translate="no">
        <small class="hint">search.google.com/search-console → HTML tag. Butun tegni qo'ysangiz ham bo'ladi</small></div>
      <div class="field"><label for="seoY">Yandex Webmaster kodi</label>
        <input id="seoY" name="yandexVerify" maxlength="200" value="${esc(d.yandexVerify)}" placeholder="yandex-verification kodi" spellcheck="false" translate="no">
        <small class="hint">webmaster.yandex.ru → Meta-teg</small></div>
    </div>
    <div class="seo-links">
      <a href="/robots.txt" target="_blank" rel="noopener" translate="no">robots.txt ↗</a>
      <a href="/sitemap.xml" target="_blank" rel="noopener" translate="no">sitemap.xml ↗</a>
      <small class="hint">Sitemap manzilini Google Search Console va Yandex Webmaster'ga qo'shing${d.publicUrl ? "" : " (avval API kalitlaridagi «Sayt manzili» ni kiriting)"}</small>
    </div>
    <div class="form-error"></div>
    <button class="btn btn-primary" type="submit">Saqlash</button>
  </form>`;
  const f = $("#seoForm", el);
  const preview = () => {
    $("#seoPT", el).textContent = f.title.value.trim() || d.defaults.title;
    $("#seoPD", el).textContent = f.description.value.trim() || d.defaults.description;
    $$(".seo-cnt", el).forEach((c) => {
      const n = $("#" + c.dataset.for, el).value.trim().length;
      const [lo, hi] = c.dataset.for.startsWith("seoTitle") ? [30, 60] : [70, 160];
      c.textContent = `${n} ${tr("belgi")}`;
      c.classList.toggle("warn", n > hi || n < lo);
    });
  };
  f.addEventListener("input", preview);
  preview();
  const setImg = (url) => {
    f.ogImage.value = url;
    $("#seoOgImg", el).innerHTML = url ? `<img src="${esc(url)}" alt="" referrerpolicy="no-referrer">` : I.image;
  };
  $("#seoOgFile", el).addEventListener("change", async (e) => {
    const file = e.target.files[0];
    if (!file) return;
    try { setImg(await uploadImage(file)); } catch (ex) { toast(ex.message); }
    e.target.value = "";
  });
  $("#seoOgClear", el)?.addEventListener("click", () => setImg(""));
  f.addEventListener("submit", (e) => {
    e.preventDefault();
    const body = { index: f.index.checked };
    ["siteName", "title", "description", "keywords", "titleRu", "descriptionRu", "keywordsRu", "ogImage", "googleVerify", "yandexVerify"].forEach((k) => { body[k] = f[k].value.trim(); });
    withBusy(f.querySelector("button[type=submit]"), async () => {
      try {
        const r = await post("/api/admin/seo", body, "PUT");
        state.config.seo = { siteName: r.siteName, title: r.title, titleRu: r.titleRu };
        setTitle();
        toast("Saqlandi");
        await seoForm(el);
      } catch (ex) { formError(f, ex.message); }
    });
  });
}

async function adminSystem(box) {
  const d = await api("/api/admin/system");
  const st = { queued: "navbatda", running: "yuklanmoqda…", done: "joylandi", error: "xato" };
  box.innerHTML = `
    <section class="sys-sec">
      <h2>Texnik xizmat <span class="hint">saytni vaqtincha yopish</span></h2>
      <div id="mtBox"><div class="hint">Yuklanmoqda…</div></div>
    </section>
    <section class="sys-sec">
      <h2>SEO va sayt sarlavhasi <span class="hint">Google, Yandex, ulashilgan havolalar</span></h2>
      <div id="seoBox"><div class="hint">Yuklanmoqda…</div></div>
    </section>
    <section class="sys-sec">
      <h2>Video qo'shish usullari <span class="hint">o'chirib / yoqish</span></h2>
      <div id="vsBox"><div class="hint">Yuklanmoqda…</div></div>
    </section>
    <section class="sys-sec">
      <h2>Rejim</h2>
      <div class="sys-mode"><b>${d.mode === "classifieds" ? "E'lonlar doskasi" : "Marketpleys (savat va buyurtma)"}</b>
        <small>${d.mode === "classifieds" ? "Xaridor sotuvchi bilan chat yoki telefon orqali kelishadi. Yoqish uchun: MYSHOP_CHECKOUT=1" : "MYSHOP_CHECKOUT=1"}</small></div>
    </section>
    <section class="sys-sec">
      <h2>API kalitlari <span class="hint">shu yerda kiritiladi · qanday olish README.md da</span></h2>
      <div id="keysBox"><div class="hint">Yuklanmoqda…</div></div>
    </section>
    <section class="sys-sec">
      <h2>Holat <span class="hint">nima ishlaydi, nima yo'q</span></h2>
      <div class="sys-list">${d.checks.map((c) => `<div class="sys-row ${c.ok ? "ok" : "no"}">
        <span class="sys-dot">${c.ok ? "✓" : "✕"}</span>
        <div><b translate="no">${esc(c.key)}</b><small>${esc(c.hint)}</small>${c.value ? `<small translate="no">${esc(c.value)}</small>` : ""}</div>
        <em>${c.ok ? "Sozlangan" : "Sozlanmagan"}</em></div>`).join("")}</div>
    </section>
    <section class="sys-sec">
      <h2>Ijtimoiy tarmoqlarga joylash <span class="hint">video ${d.maxVideoMb} MB gacha</span></h2>
      <div class="stats">
        ${Object.entries(d.networks).map(([k, n]) => `<div class="stat"><small translate="no">${esc(n.name)}</small><b>${n.shops}</b>
          <em>${n.configured ? "ulangan do'konlar" : "kalit kiritilmagan"}</em></div>`).join("")}
        ${Object.entries(d.posts).map(([k, n]) => `<div class="stat ${k === "error" && n ? "accent" : ""}"><small>Postlar: ${st[k]}</small><b>${n}</b></div>`).join("")}
      </div>
      ${d.errors.length ? `<h3 class="sys-h3">So'nggi xatolar</h3><div class="tbl-wrap"><table class="tbl">
        <thead><tr><th>Vaqt</th><th>Do'kon</th><th>Tarmoq</th><th>Video</th><th>Xato</th></tr></thead>
        <tbody>${d.errors.map((e) => `<tr><td>${fmtDate(e.updatedAt)}</td><td translate="no">${esc(e.shop)}</td>
          <td translate="no">${esc(d.networks[e.network]?.name || e.network)}</td><td><a href="/v/${e.videoId}" data-link>#${e.videoId}</a></td>
          <td class="sys-err">${esc(e.error)}</td></tr>`).join("")}</tbody></table></div>` : ""}
    </section>`;
  maintForm($("#mtBox", box)).catch((ex) => { $("#mtBox", box).innerHTML = `<div class="form-error show">${esc(ex.message)}</div>`; });
  seoForm($("#seoBox", box)).catch((ex) => { $("#seoBox", box).innerHTML = `<div class="form-error show">${esc(ex.message)}</div>`; });
  sourcesForm($("#vsBox", box)).catch((ex) => { $("#vsBox", box).innerHTML = `<div class="form-error show">${esc(ex.message)}</div>`; });
  keysForm($("#keysBox", box)).catch((ex) => { $("#keysBox", box).innerHTML = `<div class="form-error show">${esc(ex.message)}</div>`; });
}

/* «Bugun»: what is waiting for the team + today against yesterday */
function todayHtml(d) {
  const t = d.todo, orders = !classifieds() && isAdmin();
  const todo = [
    [t.oldOrders, "/admin/orders?status=new", "buyurtma 1 kundan beri javobsiz", "danger", orders],
    [t.moderation, "/admin/moderation", "ta e'lon tekshiruvni kutmoqda", "", true],
    [t.complaints, "/admin/reports?kind=listing", "ta e'lon bo'yicha shikoyat", "", true],
    [t.reports, "/admin/reports?kind=chat", "ta chat xabari bo'yicha shikoyat", "", true],
    [t.verify, "/admin/verify", "ta tasdiqlash arizasi", "", true],
    [t.ordersNew, "/admin/orders?status=new", "ta yangi buyurtma", "", orders],
  ].filter(([n, , , , on]) => n && on);
  const M = [["users", "Yangi foydalanuvchilar", fmtNum], ["shops", "Yangi do'konlar", fmtNum], ["videos", "Yangi videolar", fmtNum],
    ["items", "Yangi mahsulotlar", fmtNum], ...(classifieds() ? [] : [["orders", "Buyurtmalar", fmtNum], ["revenue", "Buyurtmalar summasi", fmtPrice]])];
  const delta = (a, b) => {
    if (a === b) return `<em class="td-d eq">= <span>kechagidek</span></em>`;
    const up = a > b, p = b ? Math.round(Math.abs(a - b) / b * 100) : null;
    return `<em class="td-d ${up ? "up" : "down"}">${up ? "↑" : "↓"} ${p === null ? "" : p + "%"}</em>`;
  };
  return `<section class="today">
    <div class="td-card td-todo"><h2>Bugun nima qilish kerak</h2>
      ${todo.length ? todo.map(([n, href, label, cls]) => `<a class="td-row ${cls}" href="${href}" data-link><b>${fmtNum(n)}</b> <span>${label}</span><i>›</i></a>`).join("")
        : `<div class="td-ok">${I.check}<span>Hammasi joyida — kutayotgan ish yo'q</span></div>`}
    </div>
    <div class="td-card"><h2>Bugun <small>kecha bilan solishtirganda</small></h2>
      <div class="td-grid">${M.map(([k, label, f]) => `<div class="td-m"><small>${label}</small><b>${f(d.today[k])}</b>
        <span class="td-y">${delta(d.today[k], d.yesterday[k])} <span class="muted"><span>kecha:</span> ${f(d.yesterday[k])}</span></span></div>`).join("")}</div>
    </div></section>`;
}

async function adminStats(box) {
  const [s, td] = await Promise.all([api("/api/admin/stats"), api("/api/admin/today").catch(() => null)]);
  box.innerHTML = `${td ? todayHtml(td) : ""}<div class="stats">
    <a class="stat" href="/admin/users" data-link><small>Foydalanuvchilar</small><b>${s.users}</b><em>+${s.newUsers7d} so'nggi 7 kunda</em></a>
    <a class="stat" href="/admin/users?role=seller" data-link><small>Sotuvchilar</small><b>${s.sellers}</b></a>
    <a class="stat" href="/admin/shops" data-link><small>Do'konlar</small><b>${s.shops}</b></a>
    <a class="stat" href="/admin/items" data-link><small>Mahsulotlar</small><b>${s.items}</b></a>
    <a class="stat" href="/admin/videos" data-link><small>Videolar</small><b>${s.videos}</b></a>
    ${classifieds() ? "" : `<a class="stat" href="/admin/orders" data-link><small>Buyurtmalar</small><b>${s.orders}</b></a>
    <a class="stat accent" href="/admin/orders?status=new" data-link><small>Yangi buyurtmalar</small><b>${s.ordersNew}</b></a>`}
    <a class="stat ${s.pending ? "accent" : ""}" href="/admin/moderation" data-link><small>Moderatsiyada</small><b>${s.pending}</b></a>
    <a class="stat ${s.verifyPending ? "accent" : ""}" href="/admin/verify" data-link><small>Tasdiqlash arizalari</small><b>${s.verifyPending}</b></a>
    <a class="stat" href="/admin/verify?status=approved" data-link><small>Tasdiqlangan sotuvchilar</small><b>${s.verifiedShops}</b></a>
    <a class="stat ${s.reportsNew ? "accent" : ""}" href="/admin/reports" data-link><small>Yangi shikoyatlar</small><b>${s.reportsNew}</b></a>
    ${classifieds() ? "" : `<div class="stat"><small>Aylanma (yetkazilgan)</small><b>${fmtPrice(s.revenue)}</b></div>`}
    <a class="stat" href="/admin/users?role=admin" data-link><small>Administratorlar</small><b>${s.admins}</b></a>
    <a class="stat" href="/admin/users?role=moderator" data-link><small>Moderatorlar</small><b>${s.moderators}</b></a>
    <a class="stat" href="/admin/videos?st=hidden" data-link><small>Yashirilgan videolar</small><b>${s.hiddenVideos}</b></a>
    <div class="stat"><small>Bloklangan</small><b>${s.blocked}</b></div>
  </div>${isAdmin() ? '<section class="an" id="anBox"></section>' : ""}`;
  if (isAdmin()) await adminAnalytics($("#anBox"));
}

/* ================================================================ analytics: daily charts + sales funnel (admin) */
const AN_METRICS = () => [
  ["revenue", classifieds() ? "Savdo (sotilgan)" : "Daromad", fmtPrice],
  ["orders", classifieds() ? "Kelishuvlar" : "Buyurtmalar", fmtNum],
  ["users", "Yangi foydalanuvchilar", fmtNum],
  ["videoViews", "Video ko'rishlar", fmtNum],
  ["itemViews", "Mahsulot ochildi", fmtNum],
  ["chats", "Yangi chatlar", fmtNum],
];
const anDay = (d) => d.slice(8, 10) + "." + d.slice(5, 7);
const pct = (a, b) => (b ? Math.round((a / b) * 1000) / 10 : 0);

async function adminAnalytics(el) {
  let days = Number(localStorage.getItem("anDays")) || 30, metric = localStorage.getItem("anMetric") || "revenue", d = null;
  const draw = () => {
    const M = AN_METRICS(), m = M.find((x) => x[0] === metric) || M[0];
    el.innerHTML = `<div class="an-head"><h2>Analitika</h2>
        <div class="seg" role="group" aria-label="Davr">${[7, 30, 90].map((n) => `<button type="button" class="${n === days ? "on" : ""}" data-days="${n}">${n} kun</button>`).join("")}</div></div>
      <div class="an-kpis">${M.map(([k, l, f]) => {
        const cur = d.totals[k] || 0, prev = d.prev[k] || 0;
        const ch = prev ? Math.round(((cur - prev) / prev) * 100) : null;
        return `<button type="button" class="an-kpi ${k === m[0] ? "active" : ""}" data-metric="${k}" aria-pressed="${k === m[0]}">
          <small>${l}</small><b>${f(cur)}</b>
          <em class="${ch === null ? "" : ch >= 0 ? "up" : "down"}">${ch === null ? (cur ? "yangi" : "—") : `${ch >= 0 ? "▲" : "▼"} ${Math.abs(ch)}%`}</em></button>`;
      }).join("")}</div>
      <p class="muted an-note">Avvalgi ${days} kunga nisbatan</p>
      <div class="an-card"><div class="an-title"><b>${m[1]}</b><small class="muted">kunlar bo'yicha</small></div><div class="an-chart" id="anChart"></div></div>
      <div class="an-grid">
        <div class="an-card"><div class="an-title"><b>Savdo voronkasi</b><small class="muted">${days} kun</small></div><div id="anFunnel"></div></div>
        <div class="an-card"><div class="an-title"><b>Eng faol do'konlar</b><small class="muted">${days} kun</small></div><div id="anShops"></div></div>
      </div>`;
    barChart($("#anChart", el), d.days, d.series[m[0]] || [], m[2]);
    funnelHtml($("#anFunnel", el), d.funnel);
    $("#anShops", el).innerHTML = d.topShops.length ? `<div class="tbl-wrap flat"><table class="tbl an-shops">
      <thead><tr><th>Do'kon</th><th class="num">Video ko'rish</th><th class="num">Mahsulot ochildi</th><th class="num">${classifieds() ? "Kelishuv" : "Buyurtma"}</th><th class="num">${classifieds() ? "Savdo" : "Daromad"}</th></tr></thead>
      <tbody>${d.topShops.map((s) => `<tr><td><a href="/s/${esc(s.slug)}" data-link translate="no">${esc(s.name)}</a> ${vmark(s, "sm")}</td>
        <td class="num">${fmtNum(s.views)}</td><td class="num">${fmtNum(s.itemViews)}</td><td class="num">${fmtNum(s.orders)}</td><td class="num">${fmtPrice(s.revenue)}</td></tr>`).join("")}</tbody></table></div>`
      : '<p class="muted">Bu davrda faollik yo\'q</p>';
  };
  const load = async () => { d = await api("/api/admin/analytics?days=" + days); draw(); };
  el.addEventListener("click", (e) => {
    const b = e.target.closest("[data-days]");
    if (b) { days = Number(b.dataset.days); localStorage.setItem("anDays", days); return load().catch((err) => toast(err.message)); }
    const k = e.target.closest("[data-metric]");
    if (k) { metric = k.dataset.metric; localStorage.setItem("anMetric", metric); draw(); }
  });
  await load();
}

/* one series per chart: bars by day, a few recessive grid lines, a tooltip on hover */
function barChart(box, days, vals, fmt) {
  const W = Math.max(300, box.clientWidth || 600), H = 220, L = 8, R = 8, T = 12, B = 26;
  const max = Math.max(...vals, 0);
  const step = niceStep(max / 3 || 1), top = Math.max(step, Math.ceil(max / step) * step);
  const pw = W - L - R, ph = H - T - B, n = days.length, slot = pw / n, bw = Math.max(2, Math.min(28, slot - (n > 40 ? 2 : 4)));
  const y = (v) => T + ph - (v / top) * ph;
  const grid = [0, 1, 2, 3].map((i) => {
    const v = (top / 3) * i, yy = y(v);
    return `<line x1="${L}" x2="${W - R}" y1="${yy}" y2="${yy}" class="an-grid-l"/>
      ${i ? `<text x="${L + 2}" y="${yy - 4}" class="an-ax">${fmtShort(v)}</text>` : ""}`;
  }).join("");
  const every = Math.ceil(n / 8);
  const bars = vals.map((v, i) => {
    const x = L + i * slot + (slot - bw) / 2, h = Math.max(v ? 2 : 0, (v / top) * ph), r = Math.min(4, bw / 2, h);
    // rounded only at the data end, square on the baseline
    const path = h ? `M${x},${T + ph} V${T + ph - h + r} Q${x},${T + ph - h} ${x + r},${T + ph - h} H${x + bw - r} Q${x + bw},${T + ph - h} ${x + bw},${T + ph - h + r} V${T + ph} Z` : "";
    return `${path ? `<path d="${path}" class="an-bar" data-i="${i}"/>` : ""}
      ${i % every === 0 || i === n - 1 ? `<text x="${x + bw / 2}" y="${H - 8}" class="an-ax" text-anchor="middle">${anDay(days[i])}</text>` : ""}`;
  }).join("");
  const total = vals.reduce((a, b) => a + b, 0);
  box.innerHTML = `<svg viewBox="0 0 ${W} ${H}" width="100%" height="${H}" role="img" aria-label="${tr("Jami")}: ${fmt(total)}">${grid}${bars}
      <rect class="an-hit" x="${L}" y="${T}" width="${pw}" height="${ph}" fill="transparent"/></svg>
    <div class="an-tip" hidden></div>
    <details class="an-table"><summary>Jadval ko'rinishida</summary><table class="tbl"><tbody>${days.map((dd, i) => `<tr><td>${anDay(dd)}</td><td class="num">${fmt(vals[i])}</td></tr>`).join("")}</tbody></table></details>`;
  const svg = $("svg", box), tip = $(".an-tip", box);
  const move = (e) => {
    const r = svg.getBoundingClientRect(), x = ((e.clientX - r.left) / r.width) * W;
    const i = Math.min(n - 1, Math.max(0, Math.floor((x - L) / slot)));
    $$(".an-bar", box).forEach((b) => b.classList.toggle("on", Number(b.dataset.i) === i));
    tip.innerHTML = `<small>${anDay(days[i])}.${days[i].slice(0, 4)}</small><b>${fmt(vals[i])}</b>`;
    tip.hidden = false;
    const px = ((L + i * slot + slot / 2) / W) * r.width;
    tip.style.left = Math.min(r.width - 90, Math.max(0, px - 45)) + "px";
  };
  svg.addEventListener("mousemove", move);
  svg.addEventListener("mouseleave", () => { tip.hidden = true; $$(".an-bar.on", box).forEach((b) => b.classList.remove("on")); });
}
function niceStep(x) {
  const p = Math.pow(10, Math.floor(Math.log10(x))), f = x / p;
  return (f <= 1 ? 1 : f <= 2 ? 2 : f <= 5 ? 5 : 10) * p;
}
function fmtShort(v) {
  if (v >= 1e9) return Math.round(v / 1e8) / 10 + " mlrd";
  if (v >= 1e6) return Math.round(v / 1e5) / 10 + " mln";
  if (v >= 1e3) return Math.round(v / 100) / 10 + " ming";
  return String(Math.round(v));
}

function funnelHtml(box, steps) {
  const top = steps[0]?.n || 0;
  box.innerHTML = `<div class="funnel">${steps.map((s, i) => {
    const w = top ? Math.max(1.5, (s.n / top) * 100) : 0;
    const conv = i ? pct(s.n, steps[i - 1].n) : null;
    return `<div class="fn-row">
      <div class="fn-label"><span>${s.label}</span><b>${fmtNum(s.n)}</b></div>
      <div class="fn-track"><div class="fn-bar" style="width:${w}%"></div></div>
      <small class="muted">${i ? `${conv}% oldingi bosqichdan · ${pct(s.n, top)}% boshidan` : "100%"}</small>
    </div>`;
  }).join("")}</div>
  <p class="muted an-note">Sonlar — hodisalar soni (bir kishi bir necha marta ko'rishi mumkin).</p>`;
}

/* ================================================================ admin actions log */
let adminReload = null;   // the open list reloads after a change made in a user card
const LOG_ACTION = {
  "user.block": "Foydalanuvchini blokladi", "user.unblock": "Blokdan chiqardi", "user.role": "Rolini o'zgartirdi",
  "shop.block": "Do'konni blokladi", "shop.activate": "Do'konni faollashtirdi",
  "video.edit": "Videoni tahrirladi", "video.hide": "Videoni yashirdi", "video.show": "Videoni ko'rsatdi",
  "video.category": "Video kategoriyasini o'zgartirdi", "video.delete": "Videoni o'chirdi",
  "report.dismiss": "Shikoyatni rad etdi", "report.delete": "Shikoyat bo'yicha xabarni o'chirdi", "report.block": "Shikoyat bo'yicha blokladi",
  "settings.update": "API kalitlarini o'zgartirdi",
  "maintenance.on": "Texnik xizmat rejimini yoqdi", "maintenance.off": "Texnik xizmat rejimini o'chirdi",
  "seo.update": "SEO sozlamalarini o'zgartirdi",
  "video_source.on": "Video qo'shish usulini yoqdi", "video_source.off": "Video qo'shish usulini o'chirdi",
  "category.create": "Kategoriya qo'shdi", "category.edit": "Kategoriyani tahrirladi", "category.delete": "Kategoriyani o'chirdi",
  "video.approve": "Videoni tasdiqladi", "video.reject": "Videoni rad etdi",
  "item.approve": "Mahsulotni tasdiqladi", "item.reject": "Mahsulotni rad etdi",
  "complaint.dismiss": "E'lon shikoyatini rad etdi", "complaint.hide": "Shikoyat bo'yicha e'lonni olib tashladi",
  "complaint.block": "Shikoyat bo'yicha do'konni blokladi",
  "shop.verify": "Do'konni tasdiqladi", "shop.verify_reject": "Tasdiqlash arizasini rad etdi", "shop.unverify": "Tasdiqlangan belgisini oldi",
  "moderation.mode": "Moderatsiya rejimini o'zgartirdi", "moderation.words": "Taqiqlangan so'zlarni o'zgartirdi", "order.status": "Buyurtma statusini o'zgartirdi",
};
const LOG_GROUPS = [["", "Barcha amallar"], ["user.*", "Foydalanuvchilar"], ["shop.*", "Do'konlar"], ["video.*", "Videolar"], ["item.*", "Mahsulotlar"], ["moderation.*", "Moderatsiya filtri"],
  ["report.*", "Shikoyatlar (chat)"], ["complaint.*", "Shikoyatlar (e'lonlar)"], ["settings.*", "Sozlamalar"], ["order.*", "Buyurtmalar"]];
const VIDEO_FIELD = { title: "Sarlavha", description: "Tavsif", author: "Muallif", category: "Kategoriya", hidden: "Yashirin" };
const cut = (v, n = 60) => { v = String(v ?? ""); return v.length > n ? v.slice(0, n) + "…" : v; };

function logTarget(e) {
  const t = e.target, name = esc(t.name || (t.id ? "#" + t.id : ""));
  if (t.type === "user" && t.id) return `<button type="button" class="ucard-link" data-card="${t.id}" translate="no">${name}</button>`;
  if (t.type === "video" && t.id && e.action !== "video.delete") return `<a href="/v/${t.id}" data-link translate="no">${name}</a>`;
  if (t.type === "item" && t.id) return `<a href="/p/${t.id}" data-link translate="no">${name}</a>`;
  if (t.type === "report") return `<a href="/admin/reports?status=all" data-link translate="no">${name || "—"}</a>`;
  return `<span translate="no">${name}</span>`;
}
function logDetails(e) {
  const d = e.details || {}, out = [];
  if (d.old !== undefined && e.action === "user.role") out.push(`${ROLE_NAME[d.old] || d.old} → ${ROLE_NAME[d.new] || d.new}`);
  if (d.old !== undefined && e.action === "order.status") out.push(`${state.config.statuses[d.old] || d.old} → ${state.config.statuses[d.new] || d.new}`);
  if (d.reason) out.push(`<span class="lg-reason">${esc(cut(d.reason, 120))}</span>`);
  if (d.category) out.push(esc(d.category));
  if (d.note) out.push(`<span class="lg-reason">${esc(cut(d.note, 120))}</span>`);
  if (d.count > 1) out.push(`${d.count} ta shikoyat`);
  if (d.changes) out.push(...Object.entries(d.changes).map(([k, [a, b]]) => k === "hidden"
    ? (b ? tr("yashirildi") : tr("ko'rsatildi"))
    : `${tr(VIDEO_FIELD[k] || k)}: <s>${esc(cut(a, 40))}</s> → ${esc(cut(b, 40))}`));
  if (d.changed?.length) out.push(`<span translate="no">${esc(d.changed.join(", "))}</span>`);
  if (d.removed?.length) out.push(`${tr("o'chirildi")}: <span translate="no">${esc(d.removed.join(", "))}</span>`);
  if (d.bulk) out.push(`<span class="lg-tag">${tr("ommaviy")}</span>`);
  return out.join(" · ");
}
function logRowsHtml(items, { actor = true } = {}) {
  return items.map((e) => `<tr>
    <td class="lg-time">${fmtDate(e.createdAt)}</td>
    ${actor ? `<td>${e.actor.id ? `<button type="button" class="ucard-link" data-card="${e.actor.id}" translate="no">${esc(e.actor.name || "#" + e.actor.id)}</button>` : "—"}
      <small class="role-tag r-${e.actor.role}">${ROLE_NAME[e.actor.role] || ""}</small></td>` : ""}
    <td><b class="lg-act a-${e.action.split(".")[0]}">${LOG_ACTION[e.action] || e.action}</b></td>
    <td>${logTarget(e)}</td>
    <td class="lg-det">${logDetails(e)}</td>
  </tr>`).join("");
}

async function adminLog(box) {
  const params = new URLSearchParams(location.search);
  box.innerHTML = `<div class="bar">
      <input class="bar-search" id="lq" placeholder="Kim yoki nima ustida, sabab…" value="${esc(params.get("q") || "")}">
      <select id="lact">${LOG_GROUPS.map(([k, l]) => `<option value="${k}">${l}</option>`).join("")}</select>
      <select id="lactor"><option value="">Barcha xodimlar</option></select>
    </div><div id="lList"></div>`;
  let items = [], more = false, actorsDone = false;
  const query = (before) => {
    const q = new URLSearchParams();
    if ($("#lq").value.trim()) q.set("q", $("#lq").value.trim());
    if ($("#lact").value) q.set("action", $("#lact").value);
    if ($("#lactor").value) q.set("actor", $("#lactor").value);
    if (before) q.set("before", before);
    return api("/api/admin/log?" + q);
  };
  const draw = () => {
    $("#lList").innerHTML = items.length ? `<div class="tbl-wrap"><table class="tbl lg-tbl">
      <thead><tr><th>Vaqt</th><th>Kim</th><th>Amal</th><th>Nima ustida</th><th>Tafsilot</th></tr></thead>
      <tbody>${logRowsHtml(items)}</tbody></table></div>
      ${more ? '<div class="more"><button type="button" class="btn" id="lMore">Yana ko\'rsatish</button></div>' : ""}`
      : '<div class="empty"><div class="big">📜</div><p>Jurnalda hali yozuv yo\'q</p></div>';
  };
  const load = async () => {
    const r = await query();
    items = r.items; more = r.more;
    if (!actorsDone) {
      actorsDone = true;
      $("#lactor").insertAdjacentHTML("beforeend", r.actors.map((a) => `<option value="${a.id}">${esc(a.name || "#" + a.id)} · ${tr(ROLE_NAME[a.role] || "")}</option>`).join(""));
    }
    draw();
  };
  await load();
  $("#lq").addEventListener("input", debounce(load, 300));
  $("#lact").addEventListener("change", load);
  $("#lactor").addEventListener("change", load);
  box.addEventListener("click", async (e) => {
    if (!e.target.closest("#lMore")) return;
    const r = await query(items[items.length - 1].id);
    items = items.concat(r.items); more = r.more;
    draw();
  });
}

/* ================================================================ user card */
function uaShort(ua) {
  if (!ua) return "—";
  const os = /iPhone|iPad/.test(ua) ? "iPhone / iPad" : /Android/.test(ua) ? "Android" : /Windows/.test(ua) ? "Windows"
    : /Mac OS X/.test(ua) ? "macOS" : /Linux/.test(ua) ? "Linux" : "";
  const br = /Telegram/.test(ua) ? "Telegram" : /Edg\//.test(ua) ? "Edge" : /OPR\//.test(ua) ? "Opera" : /YaBrowser/.test(ua) ? "Yandex"
    : /Firefox\//.test(ua) ? "Firefox" : /Chrome\//.test(ua) ? "Chrome" : /Safari\//.test(ua) ? "Safari" : "";
  return [br, os].filter(Boolean).join(" · ") || cut(ua, 40);
}
const REPORT_REASON = { spam: "Spam", insult: "Haqorat", fraud: "Firibgarlik", other: "Boshqa" };

document.addEventListener("click", (e) => {
  const b = e.target.closest("[data-card]");
  if (!b || !isStaff()) return;
  e.preventDefault();
  userCard(Number(b.dataset.card));
});

async function userCard(id) {
  const dlg = modal(`<div class="ucard" id="ucBody"><div class="skeleton" style="height:240px;border-radius:16px"></div></div>`, { drawer: true });
  const body = dlg.querySelector("#ucBody");
  const draw = async () => {
    let u;
    try { u = await api(`/api/admin/users/${id}/card`); } catch (ex) { body.innerHTML = `<div class="form-error show">${esc(ex.message)}</div>`; return; }
    const me = u.id === state.me.id;
    const locked = me || (!isAdmin() && (u.role === "admin" || u.role === "moderator"));
    const st = u.stats, sh = u.shopInfo;
    body.innerHTML = `
      <div class="uc-head">${avatarHtml(u.name, u.avatar, "avatar")}
        <div><h2 translate="no">${esc(u.name || "—")}</h2>
          <div class="uc-tags"><span class="role-tag r-${u.role}">${ROLE_NAME[u.role]}</span>
            ${u.blocked ? '<span class="role-tag r-blocked">Bloklangan</span>' : ""}<small>#${u.id}</small></div></div></div>
      ${u.blocked && u.blockReason ? `<div class="uc-reason"><b>Bloklash sababi:</b> <span translate="no">${esc(u.blockReason)}</span></div>` : ""}
      <dl class="uc-dl">
        ${u.email ? `<dt>Pochta</dt><dd translate="no">${esc(u.email)}</dd>` : ""}
        ${u.phone ? `<dt>Telefon</dt><dd translate="no"><a href="tel:${esc(u.phone)}">${esc(u.phone)}</a></dd>` : ""}
        ${u.hasTelegram ? `<dt>Telegram</dt><dd translate="no">${u.tgUsername ? `<a href="https://t.me/${esc(u.tgUsername)}" target="_blank" rel="noopener noreferrer">@${esc(u.tgUsername)}</a>` : "✓"}</dd>` : ""}
        <dt>Ro'yxatdan o'tgan</dt><dd>${fmtDate(u.createdAt)}</dd>
        <dt>Oxirgi kirish</dt><dd>${u.lastLogin ? fmtDate(u.lastLogin) : "—"}</dd>
      </dl>
      ${locked ? "" : `<div class="uc-acts">
        <button type="button" class="btn sm ${u.blocked ? "" : "danger"}" data-uc="block">${u.blocked ? "Blokdan chiqarish" : "Bloklash"}</button>
        ${isAdmin() ? `<select data-uc="role">${Object.entries(ROLE_NAME).map(([k, l]) => `<option value="${k}" ${u.role === k ? "selected" : ""}>${l}</option>`).join("")}</select>` : ""}
      </div>`}
      <div class="uc-stats">
        <div><b>${st.videos}</b><small>Videolar</small></div><div><b>${st.chats}</b><small>Chatlar</small></div>
        <div><b>${st.comments}</b><small>Izohlar</small></div>
        <div class="${st.reportsAgainst ? "warn" : ""}"><b>${st.reportsAgainst}</b><small>Unga shikoyatlar</small></div>
        <div><b>${st.reportsBy}</b><small>U yuborgan shikoyatlar</small></div>
      </div>
      ${sh ? `<section class="uc-sec"><h3>Do'kon</h3>
        <a class="uc-shop" href="/s/${esc(sh.slug)}" data-link>${avatarHtml(sh.name, sh.logo, "avatar sm")}
          <span><b translate="no">${esc(sh.name)}</b><small>@${esc(sh.slug)} · ${sh.status === "active" ? tr("Faol") : tr("Bloklangan")}</small></span></a>
        <div class="uc-mini"><span>${tr("Mahsulotlar")}: <b>${sh.items}</b></span><span>${tr("Chatlar")}: <b>${sh.chats}</b></span>
          <span>${tr("Kelishuvlar")}: <b>${sh.deals}</b></span><span>${tr("Sotildi")}: <b>${sh.won}</b></span><span>${tr("Obunachi")}: <b>${sh.subscribers}</b></span></div>
      </section>` : ""}
      ${u.videos.length ? `<section class="uc-sec"><h3>So'nggi videolar</h3><div class="uc-vids">${u.videos.map((v) => {
        const t = thumb(v);
        return `<a class="vthumb-sm big ${v.hidden ? "is-hidden" : ""}" href="/v/${v.id}" data-link title="${esc(v.title)}">${t ? `<img src="${esc(t)}" alt="" loading="lazy">` : v.source === "myshop" ? framePoster(v, "") : I.instagram}</a>`;
      }).join("")}</div></section>` : ""}
      ${u.reports.length ? `<section class="uc-sec"><h3>Unga kelgan shikoyatlar</h3><div class="uc-list">${u.reports.map((r) => `<div class="uc-rep">
        <b>${tr(REPORT_REASON[r.reason] || r.reason)}</b> <small>${fmtDate(r.createdAt)} · ${r.status === "new" ? tr("Yangi") : tr(REPORT_ACTION[r.action] || r.status)}</small>
        ${r.text ? `<div class="uc-q" translate="no">${esc(r.text)}</div>` : ""}</div>`).join("")}</div></section>` : ""}
      <section class="uc-sec"><h3>Qurilmalar va IP</h3>
        ${u.sessions.length ? `<div class="tbl-wrap"><table class="tbl"><thead><tr><th>Qurilma</th><th>IP</th><th>Kirgan</th><th>Oxirgi faollik</th></tr></thead>
          <tbody>${u.sessions.map((x) => `<tr><td title="${esc(x.ua)}"><span class="dot-st ${x.active ? "on" : ""}"></span> ${esc(uaShort(x.ua))}</td>
            <td translate="no">${esc(x.ip || "—")}</td><td>${fmtDate(x.createdAt)}</td><td>${x.lastSeen ? timeAgo(x.lastSeen) : "—"}</td></tr>`).join("")}</tbody></table></div>`
          : '<div class="hint">Ma\'lumot yo\'q</div>'}
        ${u.sameIp.length ? `<div class="uc-same"><b>⚠ Shu IP manzillardan kirgan boshqa akkauntlar</b>
          ${u.sameIp.map((x) => `<button type="button" class="uc-acc" data-card="${x.id}">
            <span translate="no">${esc(x.name || x.email || "#" + x.id)}</span> <small>#${x.id} · ${ROLE_NAME[x.role]}${x.blocked ? " · " + tr("Bloklangan") : ""} · <span translate="no">${esc(x.ips.join(", "))}</span></small></button>`).join("")}
          <small class="hint">Bir oila yoki bitta Wi-Fi ham bo'lishi mumkin — faqat qo'shimcha belgi sifatida qarang.</small></div>` : ""}
      </section>
      <section class="uc-sec"><h3>Jurnal: u bilan bog'liq amallar</h3>
        ${u.log.length ? `<div class="tbl-wrap"><table class="tbl lg-tbl"><tbody>${logRowsHtml(u.log)}</tbody></table></div>` : '<div class="hint">Hali amal bajarilmagan</div>'}
      </section>
      ${u.actions ? `<section class="uc-sec"><h3>Uning boshqaruv amallari</h3>
        ${u.actions.length ? `<div class="tbl-wrap"><table class="tbl lg-tbl"><tbody>${logRowsHtml(u.actions, { actor: false })}</tbody></table></div>` : '<div class="hint">Hali amal bajarmagan</div>'}
      </section>` : ""}`;
  };
  await draw();
  const changed = async (msg) => { toast(msg); await draw(); adminReload?.(); };
  body.addEventListener("click", async (e) => {
    const b = e.target.closest('[data-uc="block"]');
    if (!b) return;
    const blocking = b.classList.contains("danger");
    let reason = "";
    if (blocking) {
      reason = prompt(tr("Bloklash sababi (jurnalga yoziladi, ixtiyoriy):"), "");
      if (reason === null) return;
    }
    try { await post(`/api/admin/users/${id}`, { blocked: blocking, reason }); await changed(blocking ? "Bloklandi" : "Blokdan chiqarildi"); }
    catch (ex) { toast(ex.message); }
  });
  body.addEventListener("change", async (e) => {
    if (e.target.dataset.uc !== "role") return;
    if (!confirm(`«${tr(ROLE_NAME[e.target.value])}» roli berilsinmi?`)) return draw();
    try { await post(`/api/admin/users/${id}`, { role: e.target.value }); await changed("Rol o'zgartirildi"); }
    catch (ex) { toast(ex.message); draw(); }
  });
}

/* ---------- bulk selection: a checkbox per row + "select all"; a bar with actions appears when something is chosen */
function bulkSelect(root, barHtml, onAction) {
  const bar = document.createElement("div");
  bar.className = "bulk-bar";
  bar.hidden = true;
  root.after(bar);
  const ids = () => $$(".row-chk:checked", root).map((c) => Number(c.value));
  const sync = () => {
    const n = ids().length, all = $$(".row-chk", root);
    const head = $(".chk-all", root);
    if (head) { head.checked = n > 0 && n === all.length; head.indeterminate = n > 0 && n < all.length; }
    $$("tr", root).forEach((tr) => tr.classList.toggle("sel", !!tr.querySelector(".row-chk:checked")));
    bar.hidden = !n;
    if (n) bar.innerHTML = `<b>Tanlandi: ${n}</b>${barHtml()}<button type="button" class="btn sm ghost" data-bulk="clear">Bekor qilish</button>`;
  };
  root.addEventListener("change", (e) => {
    if (e.target.classList.contains("chk-all")) $$(".row-chk", root).forEach((c) => { c.checked = e.target.checked; });
    if (e.target.classList.contains("chk-all") || e.target.classList.contains("row-chk")) sync();
  });
  bar.addEventListener("click", async (e) => {
    const b = e.target.closest("[data-bulk]");
    if (!b) return;
    if (b.dataset.bulk === "clear") { $$(".row-chk, .chk-all", root).forEach((c) => { c.checked = false; }); return sync(); }
    const extra = {};
    $$("select[data-bulk-arg]", bar).forEach((s) => { extra[s.dataset.bulkArg] = s.value; });
    await withBusy(b, () => onAction(b.dataset.bulk, ids(), extra));
  });
  return { sync, ids, remove: () => bar.remove() };
}
const chkHead = '<th class="chk"><input type="checkbox" class="chk-all" aria-label="Hammasini belgilash"></th>';
const chkCell = (id) => `<td class="chk"><input type="checkbox" class="row-chk" value="${id}" aria-label="Belgilash"></td>`;
async function runBulk(url, body) {
  try {
    const r = await post(url, body);
    if (r.skipped?.length) {
      toast(`Bajarildi: ${r.done}. O'tkazib yuborildi: ${r.skipped.length}`);
      setTimeout(() => alert(r.skipped.map((x) => `${x.name || "#" + x.id}: ${tr(x.error)}`).join("\n")), 300);
    } else toast(`Bajarildi: ${r.done}`);
    return true;
  } catch (err) { toast(err.message); return false; }
}

async function adminUsers(box) {
  const params = new URLSearchParams(location.search);
  const canRole = isAdmin();
  box.innerHTML = `<div class="bar">
      <input class="bar-search" id="uq" placeholder="Ism, pochta, telefon, @username…" value="${esc(params.get("q") || "")}">
      <select id="urole"><option value="">Barcha rollar</option>${Object.entries(ROLE_NAME).map(([k, l]) => `<option value="${k}" ${params.get("role") === k ? "selected" : ""}>${l}</option>`).join("")}</select>
    </div><div id="uList"></div>`;
  // a moderator cannot touch admins / moderators (and nobody changes themselves)
  const locked = (u) => u.id === state.me.id || (!canRole && (u.role === "admin" || u.role === "moderator"));
  let users = [];
  const load = async () => {
    const q = new URLSearchParams();
    if ($("#uq").value.trim()) q.set("q", $("#uq").value.trim());
    if ($("#urole").value) q.set("role", $("#urole").value);
    users = await api("/api/admin/users?" + q);
    $("#uList").innerHTML = `<div class="tbl-wrap"><table class="tbl">
      <thead><tr>${chkHead}<th>Foydalanuvchi</th><th>Kirish</th><th>Telefon</th><th>Do'kon</th><th>Rol</th><th>Holat</th></tr></thead>
      <tbody>${users.map((u) => `<tr data-id="${u.id}" class="${u.blocked ? "is-blocked" : ""}">
        ${locked(u) ? '<td class="chk"></td>' : chkCell(u.id)}
        <td><button type="button" class="ucell ucard-link" data-card="${u.id}">${avatarHtml(u.name, u.avatar, "avatar sm")}<div><b>${esc(u.name || "—")}</b><small>#${u.id} · ${fmtDate(u.createdAt).split(",")[0]}</small></div></button></td>
        <td>${u.email ? `<div>${esc(u.email)}</div>` : ""}${u.hasTelegram ? `<div class="muted">Telegram${u.tgUsername ? " @" + esc(u.tgUsername) : ""}</div>` : ""}</td>
        <td>${esc(u.phone || "—")}</td>
        <td>${u.shop ? `<a href="/s/${esc(u.shop.slug)}" data-link>${esc(u.shop.name)}</a>` : "—"}</td>
        <td>${canRole ? `<select data-do="role" ${u.id === state.me.id ? "disabled" : ""}>${Object.entries(ROLE_NAME).map(([k, l]) => `<option value="${k}" ${u.role === k ? "selected" : ""}>${l}</option>`).join("")}</select>`
          : `<span class="role-tag r-${u.role}">${ROLE_NAME[u.role]}</span>`}</td>
        <td>${u.id === state.me.id ? '<span class="muted">Siz</span>' : locked(u) ? "—"
          : `<button class="btn sm ${u.blocked ? "" : "danger"}" data-do="block">${u.blocked ? "Blokdan chiqarish" : "Bloklash"}</button>`}</td>
      </tr>`).join("")}</tbody></table></div>
      ${users.length ? "" : '<div class="empty"><p>Hech kim topilmadi</p></div>'}`;
    sel.sync();
  };
  const sel = bulkSelect($("#uList"), () => `
      <button type="button" class="btn sm danger" data-bulk="block">Bloklash</button>
      <button type="button" class="btn sm" data-bulk="unblock">Blokdan chiqarish</button>
      ${canRole ? `<span class="bulk-sep"></span><select data-bulk-arg="role">${Object.entries(ROLE_NAME).map(([k, l]) => `<option value="${k}">${l}</option>`).join("")}</select>
      <button type="button" class="btn sm" data-bulk="role">Rolni berish</button>` : ""}`,
    async (action, ids, extra) => {
      let reason = "";
      if (action === "block") {
        if (!confirm(`${ids.length} ta foydalanuvchi bloklansinmi? Ular tizimdan chiqariladi.`)) return;
        reason = prompt(tr("Bloklash sababi (jurnalga yoziladi, ixtiyoriy):"), "");
        if (reason === null) return;
      }
      if (action === "role" && !confirm(`${ids.length} ta foydalanuvchiga «${ROLE_NAME[extra.role]}» roli berilsinmi?`)) return;
      if (await runBulk("/api/admin/users/bulk", { ids, action, role: extra.role, reason })) await load();
    });
  await load();
  adminReload = load;
  $("#uq").addEventListener("input", debounce(load, 300));
  $("#urole").addEventListener("change", load);
  $("#uList").addEventListener("change", async (e) => {
    if (e.target.dataset.do !== "role") return;
    const id = Number(e.target.closest("tr").dataset.id);
    try { await post(`/api/admin/users/${id}`, { role: e.target.value }); toast("Rol o'zgartirildi"); }
    catch (err) { toast(err.message); await load(); }
  });
  $("#uList").addEventListener("click", async (e) => {
    const b = e.target.closest('[data-do="block"]');
    if (!b) return;
    const id = Number(b.closest("tr").dataset.id);
    const u = users.find((x) => x.id === id);
    let reason = "";
    if (!u.blocked) {
      reason = prompt(tr("Bloklash sababi (jurnalga yoziladi, ixtiyoriy):"), "");
      if (reason === null) return;
    }
    try { await post(`/api/admin/users/${id}`, { blocked: !u.blocked, reason }); toast(u.blocked ? "Blokdan chiqarildi" : "Bloklandi"); await load(); }
    catch (err) { toast(err.message); }
  });
}

async function adminShops(box) {
  box.innerHTML = `<div class="bar"><input class="bar-search" id="shq" placeholder="Do'kon nomi, manzili yoki egasi…" value="${esc(new URLSearchParams(location.search).get("q") || "")}">
    <select id="shst"><option value="">Barcha holatlar</option><option value="active">Faol</option><option value="blocked">Bloklangan</option></select></div>
    <div id="shList"></div>`;
  let shops = [];
  const draw = () => {
    const q = $("#shq").value.trim().toLowerCase(), st = $("#shst").value;
    const list = shops.filter((sh) => (!st || sh.status === st)
      && (!q || `${sh.name} ${sh.slug} ${sh.phone} ${sh.owner.name} ${sh.owner.email} ${sh.owner.tg}`.toLowerCase().includes(q)));
    $("#shList").innerHTML = list.length ? `<div class="tbl-wrap"><table class="tbl">
      <thead><tr>${chkHead}<th>Do'kon</th><th>Egasi</th><th>Mahsulot</th>${classifieds() ? "" : "<th>Buyurtma</th><th>Aylanma</th>"}<th>Obunachi</th><th>Holat</th></tr></thead>
      <tbody>${list.map((sh) => `<tr data-id="${sh.id}" class="${sh.status === "active" ? "" : "is-blocked"}">${chkCell(sh.id)}
        <td><a class="ucell" href="/s/${esc(sh.slug)}" data-link>${avatarHtml(sh.name, sh.logo, "avatar sm")}<div><b>${esc(sh.name)}</b><small>@${esc(sh.slug)} · ${esc(sh.phone || "")}</small></div></a></td>
        <td><button type="button" class="ucard-link" data-card="${sh.owner.id}"><b>${esc(sh.owner.name)}</b></button><small class="muted" style="display:block">${esc(sh.owner.email || (sh.owner.tg ? "@" + sh.owner.tg : ""))}</small></td>
        <td>${sh.items}</td>${classifieds() ? "" : `<td>${sh.orders}</td><td>${fmtPrice(sh.revenue)}</td>`}<td>${sh.subscribers}</td>
        <td><button class="btn sm ${sh.status === "active" ? "danger" : ""}" data-do="toggle" data-st="${sh.status}">${sh.status === "active" ? "Bloklash" : "Faollashtirish"}</button></td>
      </tr>`).join("")}</tbody></table></div>` : '<div class="empty"><div class="big">🏪</div><p>Do\'konlar topilmadi</p></div>';
    sel.sync();
  };
  const load = async () => { shops = await api("/api/admin/shops"); draw(); };
  adminReload = load;
  const sel = bulkSelect($("#shList"), () => `
      <button type="button" class="btn sm danger" data-bulk="block">Bloklash</button>
      <button type="button" class="btn sm" data-bulk="activate">Faollashtirish</button>`,
    async (action, ids) => {
      if (action === "block" && !confirm(`${ids.length} ta do'kon bloklansinmi? Ularning videolari va mahsulotlari yashiriladi.`)) return;
      if (await runBulk("/api/admin/shops/bulk", { ids, action })) await load();
    });
  await load();
  $("#shq").addEventListener("input", draw);
  $("#shst").addEventListener("change", draw);
  $("#shList").addEventListener("click", async (e) => {
    const b = e.target.closest('[data-do="toggle"]');
    if (!b) return;
    const next = b.dataset.st === "active" ? "blocked" : "active";
    if (next === "blocked" && !confirm("Do'kon bloklansinmi? Uning videolari va mahsulotlari yashiriladi.")) return;
    try { await post(`/api/admin/shops/${b.closest("tr").dataset.id}`, { status: next }); toast("Saqlandi"); await load(); }
    catch (err) { toast(err.message); }
  });
}

async function adminOrders(box) {
  const status = new URLSearchParams(location.search).get("status") || "";
  const oid = new URLSearchParams(location.search).get("id") || "";   // one order, opened from Ctrl+K
  const load = async () => {
    const orders = await api("/api/admin/orders" + (oid ? "?id=" + encodeURIComponent(oid) : status ? "?status=" + status : ""));
    box.innerHTML = `<div class="chips">${[["", "Hammasi"], ...Object.entries(state.config.statuses)].map(([k, l]) =>
        `<a class="chip ${k === status && !oid ? "active" : ""}" href="/admin/orders${k ? "?status=" + k : ""}" data-link>${esc(l)}</a>`).join("")}
        ${oid ? `<a class="chip active" href="/admin/orders" data-link>№ ${esc(oid)} ✕</a>` : ""}</div>
      ${orders.length ? `<div class="tbl-wrap"><table class="tbl">
      <thead><tr><th>#</th><th>Sana</th><th>Do'kon</th><th>Xaridor</th><th>Yetkazish</th><th>Summa</th><th>Status</th></tr></thead>
      <tbody>${orders.map((o) => `<tr data-id="${o.id}">
        <td><b>${o.id}</b></td><td>${fmtDate(o.createdAt)}</td>
        <td><a href="/s/${esc(o.shop.slug)}" data-link>${esc(o.shop.name)}</a></td>
        <td>${esc(o.customer.name)}<small class="muted" style="display:block">${esc(o.customer.phone)}</small></td>
        <td>${esc(o.customer.region)}<small class="muted" style="display:block">${fmtDay(o.deliveryDate)}, ${esc(o.deliveryTime)}</small></td>
        <td>${fmtPrice(o.total)}<small class="muted" style="display:block">${o.items.reduce((a, i) => a + i.qty, 0)} dona</small></td>
        <td>${o.next.length ? `<select data-do="st"><option value="">${esc(o.statusLabel)}</option>${o.next.map((s) => `<option value="${s}">→ ${esc(state.config.statuses[s])}</option>`).join("")}</select>` : statusBadge(o)}</td>
      </tr>`).join("")}</tbody></table></div>` : '<div class="empty"><div class="big">📭</div><p>Buyurtmalar yo\'q</p></div>'}`;
  };
  await load();
  box.addEventListener("change", async (e) => {
    if (e.target.dataset.do !== "st" || !e.target.value) return;
    try { await post(`/api/admin/orders/${e.target.closest("tr").dataset.id}/status`, { status: e.target.value }); toast("Status yangilandi"); load(); }
    catch (err) { toast(err.message); load(); }
  });
}

async function adminVideos(box) {
  const params = new URLSearchParams(location.search);
  box.innerHTML = `<div class="bar"><input class="bar-search" id="vq" placeholder="Sarlavha, tavsif, muallif yoki do'kon…" value="${esc(params.get("q") || "")}">
    <select id="vcat"><option value="">Barcha kategoriyalar</option>${state.catTree.map(([k, n]) => `<option value="${esc(k)}">${esc(n)}</option>`).join("")}</select>
    <select id="vst"><option value="">Hammasi</option><option value="visible">Ko'rinadi</option><option value="hidden" ${params.get("st") === "hidden" ? "selected" : ""}>Yashirilgan</option></select></div>
    <div id="vList"></div>`;
  let vids = [];
  const SRC = { youtube: "YouTube", instagram: "Instagram", myshop: "myshop" };
  const draw = () => {
    const q = $("#vq").value.trim().toLowerCase(), cat = $("#vcat").value, st = $("#vst").value;
    const list = vids.filter((v) => (!cat || v.category === cat) && (!st || (st === "hidden") === v.hidden)
      && (!q || `${v.title} ${v.description} ${v.author} ${v.shop?.name || ""}`.toLowerCase().includes(q)));
    $("#vList").innerHTML = list.length ? `<div class="tbl-wrap"><table class="tbl vtbl">
      <thead><tr>${chkHead}<th>Video</th><th>Do'kon / muallif</th><th>Kategoriya</th><th>Statistika</th><th>Holat</th><th></th></tr></thead>
      <tbody>${list.map((v) => { const t = thumb(v); return `<tr data-id="${v.id}" class="${v.hidden ? "is-blocked" : ""}">${chkCell(v.id)}
        <td><div class="vcell"><a class="vthumb-sm" href="/v/${v.id}" data-link>${t ? `<img src="${esc(t)}" alt="" loading="lazy">` : v.source === "myshop" ? framePoster(v, "") : I.instagram}</a>
          <div><b>${esc(v.title)}</b><small>#${v.id} · <span translate="no">${SRC[v.source] || v.source}</span> · ${fmtDate(v.createdAt).split(",")[0]}</small></div></div></td>
        <td>${v.shop ? `<a href="/s/${esc(v.shop.slug)}" data-link translate="no">${esc(v.shop.name)}</a>` : `<span translate="no">${esc(v.author || "—")}</span>`}</td>
        <td>${esc(catLabel(v))}</td>
        <td><small>👁 ${fmtNum(v.views)} · ♥ ${fmtNum(v.likes)} · 🛍 ${v.products.length}</small></td>
        <td>${v.moderation === "pending" ? '<a class="role-tag r-mod" href="/admin/moderation" data-link>Tekshiruvda</a>'
          : v.moderation === "rejected" ? `<span class="role-tag r-hidden" title="${esc(v.modReason || "")}">Rad etilgan</span>`
          : v.hidden ? '<span class="role-tag r-hidden">Yashirilgan</span>' : '<span class="role-tag r-ok">Ko\'rinadi</span>'}</td>
        <td class="acts"><button class="icon-btn sm" data-do="edit" title="Tahrirlash" aria-label="Tahrirlash">${I.edit}</button>
          <button class="icon-btn sm" data-do="del" title="O'chirish" aria-label="O'chirish">${I.trash}</button></td>
      </tr>`; }).join("")}</tbody></table></div>` : '<div class="empty"><div class="big">🎬</div><p>Videolar topilmadi</p></div>';
    sel.sync();
  };
  const load = async () => { vids = await api("/api/admin/videos"); state.grid = vids; draw(); };
  const sel = bulkSelect($("#vList"), () => `
      <button type="button" class="btn sm" data-bulk="hide">Yashirish</button>
      <button type="button" class="btn sm" data-bulk="show">Ko'rsatish</button>
      <span class="bulk-sep"></span><select data-bulk-arg="category">${state.catTree.map(([k, n]) => `<option value="${esc(k)}">${esc(n)}</option>`).join("")}</select>
      <button type="button" class="btn sm" data-bulk="category">Kategoriyani berish</button>
      <span class="bulk-sep"></span><button type="button" class="btn sm danger" data-bulk="delete">O'chirish</button>`,
    async (action, ids, extra) => {
      if (action === "delete" && !confirm(`${ids.length} ta video butunlay o'chirilsinmi? Buni qaytarib bo'lmaydi.`)) return;
      if (await runBulk("/api/admin/videos/bulk", { ids, action, category: extra.category })) await load();
    });
  await load();
  $("#vq").addEventListener("input", draw);
  $("#vcat").addEventListener("change", draw);
  $("#vst").addEventListener("change", draw);
  $("#vList").addEventListener("click", async (e) => {
    const b = e.target.closest("[data-do]");
    if (!b) return;
    const v = vids.find((x) => x.id === Number(b.closest("tr").dataset.id));
    if (b.dataset.do === "edit") return editVideo(v, load);
    if (b.dataset.do === "del") {
      if (!confirm("Video o'chirilsinmi?")) return;
      try { await api(`/api/videos/${v.id}`, { method: "DELETE" }); toast("O'chirildi"); await load(); }
      catch (err) { toast(err.message); }
    }
  });
}

/* ================================================================ every shop's products */
const ITEM_ST = { approved: "Sotuvda", pending: "Tekshiruvda", rejected: "Olib tashlangan", inactive: "Sotuvchi yashirgan", nostock: "Tugagan" };
const ITEM_SORT_L = { new: "Avval yangilari", price: "Avval qimmatlari", cheap: "Avval arzonlari", stock: "Qoldig'i kam" };
const itemTag = (it) => it.moderation === "pending" ? '<a class="role-tag r-moderator" href="/admin/moderation" data-link>Tekshiruvda</a>'
  : it.moderation === "rejected" ? `<span class="role-tag r-hidden" title="${esc(it.modReason || "")}">Olib tashlangan</span>`
  : !it.active ? '<span class="role-tag">Sotuvchi yashirgan</span>'
  : it.stock <= 0 ? '<span class="role-tag r-hidden">Tugagan</span>' : '<span class="role-tag r-ok">Sotuvda</span>';

async function adminItems(box) {
  const params = new URLSearchParams(location.search);
  box.innerHTML = `<div class="bar">
      <input class="bar-search" id="iq" placeholder="Nomi, SKU yoki do'kon…" value="${esc(params.get("q") || "")}">
      <select id="ist"><option value="">Barcha holatlar</option>${Object.entries(ITEM_ST).map(([k, l]) => `<option value="${k}" ${params.get("status") === k ? "selected" : ""}>${l}</option>`).join("")}</select>
      <select id="ishop"><option value="">Barcha do'konlar</option></select>
      <select id="isort">${Object.entries(ITEM_SORT_L).map(([k, l]) => `<option value="${k}">${l}</option>`).join("")}</select>
    </div><p class="muted it-total" id="iTotal"></p><div id="iList"></div><div class="more" id="iMore"></div>`;
  let items = [], shopsDone = false, seq = 0;
  const url = (offset) => {
    const p = new URLSearchParams({ offset });
    [["q", "#iq"], ["status", "#ist"], ["shop", "#ishop"], ["sort", "#isort"]].forEach(([k, id]) => { const v = $(id).value.trim(); if (v) p.set(k, v); });
    return "/api/admin/items?" + p;
  };
  const draw = (total) => {
    $("#iTotal").innerHTML = `<span>Topildi:</span> <b>${fmtNum(total)}</b>`;
    $("#iList").innerHTML = items.length ? `<div class="tbl-wrap"><table class="tbl">
      <thead><tr>${chkHead}<th>Mahsulot</th><th>Do'kon</th><th>Narx</th><th>Qoldiq</th><th>Videoda / sotildi</th><th>Holat</th><th></th></tr></thead>
      <tbody>${items.map((it) => `<tr data-id="${it.id}" class="${it.moderation === "rejected" ? "is-blocked" : ""}">${chkCell(it.id)}
        <td><div class="vcell"><a class="ithumb" href="/p/${it.id}" data-link>${it.image ? `<img src="${esc(it.image)}" alt="" loading="lazy">` : I.box}</a>
          <div><b translate="no">${esc(it.title)}</b><small>#${it.id} · <span translate="no">${esc(it.sku)}</span> · ${fmtDate(it.createdAt).split(",")[0]}</small></div></div></td>
        <td><a href="/s/${esc(it.shop.slug)}" data-link translate="no">${esc(it.shop.name)}</a>${it.shop.status !== "active" ? ' <span class="role-tag r-hidden">bloklangan</span>' : ""}</td>
        <td class="num">${fmtPrice(it.price)}${it.oldPrice ? `<small class="muted" style="display:block"><s>${fmtPrice(it.oldPrice)}</s></small>` : ""}</td>
        <td class="num ${it.stock <= 0 ? "neg" : ""}">${fmtMoney(it.stock)}</td>
        <td><small>🎬 ${it.inVideos} · 🛍 ${fmtNum(it.sold)}</small></td>
        <td>${itemTag(it)}</td>
        <td class="acts">${it.moderation === "rejected" || it.moderation === "pending"
          ? `<button class="btn sm" data-do="approve">Tasdiqlash</button>` : `<button class="btn sm danger" data-do="reject">Olib tashlash</button>`}</td>
      </tr>`).join("")}</tbody></table></div>` : '<div class="empty"><div class="big">📦</div><p>Mahsulotlar topilmadi</p></div>';
    sel.sync();
  };
  const load = async (more = false) => {
    const my = ++seq;
    const d = await api(url(more ? items.length : 0));
    if (my !== seq) return;
    if (!shopsDone) { $("#ishop").insertAdjacentHTML("beforeend", d.shops.map((x) => `<option value="${x.id}">${esc(x.name)}</option>`).join("")); shopsDone = true; }
    items = more ? items.concat(d.items) : d.items;
    draw(d.total);
    $("#iMore").innerHTML = items.length < d.total ? `<button class="btn" id="iMoreBtn">Yana ko'rsatish</button>` : "";
  };
  const act = async (action, ids) => {
    let reason = "";
    if (action === "reject" && !(reason = await askReason(ids.length))) return false;
    return runBulk("/api/admin/items/bulk", { ids, action, reason });
  };
  const sel = bulkSelect($("#iList"), () => `
      <button type="button" class="btn sm" data-bulk="approve">Tasdiqlash</button>
      <button type="button" class="btn sm danger" data-bulk="reject">Olib tashlash</button>`,
    async (action, ids) => { if (await act(action, ids)) await load(); });
  adminReload = () => load();
  let timer = 0;
  $("#iq").addEventListener("input", () => { clearTimeout(timer); timer = setTimeout(() => load(), 250); });
  ["#ist", "#ishop", "#isort"].forEach((id) => $(id).addEventListener("change", () => load()));
  $("#iMore").addEventListener("click", (e) => { if (e.target.id === "iMoreBtn") withBusy(e.target, () => load(true)); });
  $("#iList").addEventListener("click", async (e) => {
    const b = e.target.closest("[data-do]");
    if (!b) return;
    await withBusy(b, async () => { if (await act(b.dataset.do, [Number(b.closest("tr").dataset.id)])) await load(); });
  });
  await load();
}

/* ================================================================ Ctrl+K: one search for users, shops, products, videos, orders */
function adminSearch() {
  if ($("#akQ")) return $("#akQ").focus();
  const dlg = modal(`<div class="ak">
      <div class="ak-in">${I.search}<input id="akQ" placeholder="Ism, telefon, do'kon, mahsulot, SKU yoki №…" autocomplete="off" spellcheck="false"><kbd>Esc</kbd></div>
      <div class="ak-res" id="akRes"><p class="ak-hint">Foydalanuvchi, do'kon, mahsulot, video yoki buyurtmani bitta joydan toping. Raqam bilan ham: <b>#125</b></p></div>
    </div>`, { wide: true });
  dlg.classList.add("ak-dlg");
  const input = $("#akQ", dlg), res = $("#akRes", dlg);
  let timer = 0, seq = 0, sel = 0;
  const G = [
    ["users", "Foydalanuvchilar", (u) => ({ attr: `data-user="${u.id}"`, ic: avatarHtml(u.name, u.avatar, "avatar sm"), t: u.name,
      sub: [tr(ROLE_NAME[u.role] || u.role), u.email, u.phone, u.blocked ? tr("bloklangan") : ""].filter(Boolean).join(" · ") })],
    ["shops", "Do'konlar", (x) => ({ attr: `data-go="/admin/shops?q=${encodeURIComponent(x.name)}"`, ic: avatarHtml(x.name, x.logo, "avatar sm"), t: x.name,
      sub: "@" + x.slug + (x.status !== "active" ? " · " + tr("bloklangan") : "") })],
    ["items", "Mahsulotlar", (x) => ({ attr: `data-go="/admin/items?q=${encodeURIComponent(x.sku || x.title)}"`,
      ic: x.image ? `<img class="ak-img" src="${esc(x.image)}" alt="">` : I.box, t: x.title, sub: [x.sku, x.shop, fmtPrice(x.price)].filter(Boolean).join(" · ") })],
    ["videos", "Videolar", (x) => ({ attr: `data-go="/admin/videos?q=${encodeURIComponent(x.title)}"`, ic: I.feed, t: x.title, sub: `#${x.id} · ${x.shop || ""}` })],
    ["orders", "Buyurtmalar", (x) => ({ attr: `data-go="/admin/orders?id=${x.id}"`, ic: I.orders, t: `№ ${x.id} · ${x.customer}`,
      sub: [x.shop, fmtPrice(x.total), tr(state.config.statuses[x.status] || x.status), fmtDate(x.createdAt).split(",")[0]].join(" · ") })],
  ];
  const items = () => $$(".ak-item", res);
  const mark = () => items().forEach((x, i) => { x.classList.toggle("on", i === sel); if (i === sel) x.scrollIntoView({ block: "nearest" }); });
  const load = async () => {
    const q = input.value.trim();
    if (!q) { res.innerHTML = `<p class="ak-hint">Foydalanuvchi, do'kon, mahsulot, video yoki buyurtmani bitta joydan toping. Raqam bilan ham: <b>#125</b></p>`; return; }
    const my = ++seq;
    let d;
    try { d = await api("/api/admin/search?q=" + encodeURIComponent(q)); } catch (ex) { res.innerHTML = `<p class="ak-hint">${esc(ex.message)}</p>`; return; }
    if (my !== seq) return;
    const html = G.filter(([k]) => d[k]?.length).map(([k, label, f]) => `<div class="ak-g">${label}</div>` + d[k].map((x) => {
      const r = f(x);
      return `<button type="button" class="ak-item" ${r.attr}><span class="ak-ic">${r.ic}</span><span class="ak-t"><b translate="no">${esc(r.t)}</b><small translate="no">${esc(r.sub)}</small></span><i>↵</i></button>`;
    }).join("")).join("");
    res.innerHTML = html || `<p class="ak-hint">Hech narsa topilmadi</p>`;
    sel = 0; mark();
  };
  const open = (b) => {
    dlg.close();
    if (b.dataset.user) return userCard(Number(b.dataset.user));
    navigate(b.dataset.go);
  };
  input.addEventListener("input", () => { clearTimeout(timer); timer = setTimeout(load, 180); });
  input.addEventListener("keydown", (e) => {
    const list = items();
    if ((e.key === "ArrowDown" || e.key === "ArrowUp") && list.length) {
      e.preventDefault();
      sel = (sel + (e.key === "ArrowDown" ? 1 : -1) + list.length) % list.length;
      mark();
    } else if (e.key === "Enter" && list[sel]) { e.preventDefault(); open(list[sel]); }
  });
  res.addEventListener("click", (e) => { const b = e.target.closest(".ak-item"); if (b) open(b); });
  res.addEventListener("mousemove", (e) => { const b = e.target.closest(".ak-item"); if (b) { sel = items().indexOf(b); mark(); } });
  input.focus();
}
document.addEventListener("keydown", (e) => {
  if ((e.ctrlKey || e.metaKey) && !e.shiftKey && !e.altKey && e.key.toLowerCase() === "k" && isStaff()) { e.preventDefault(); adminSearch(); }
});
document.addEventListener("click", (e) => { if (e.target.closest("[data-ak]")) adminSearch(); });

/* catalogue: categories and their sections — names (uz / ru / en), order, add, delete.
   Keys never change, so videos keep their category; a deleted category's videos go to «Boshqa». */
const catOpen = new Set();
async function adminCatalog(box) {
  const tree = await api("/api/admin/categories");
  $("#admActs").innerHTML = `<button class="btn btn-primary sm" id="catAdd">${icon("plus", 16)} Kategoriya qo'shish</button>`;
  const reload = async () => { await refreshCats().catch(() => {}); await adminCatalog(box); };
  $("#catAdd").onclick = () => catDialog(null, null, reload);
  const movable = tree.filter((n) => n.key !== "boshqa");
  const acts = (n, i, len, fixed) => `<span class="cat-acts">
      ${fixed ? "" : `<button type="button" class="icon-btn sm" data-move="-1" ${i === 0 ? "disabled" : ""} title="Yuqoriga" aria-label="Yuqoriga">${I.up}</button>
      <button type="button" class="icon-btn sm" data-move="1" ${i === len - 1 ? "disabled" : ""} title="Pastga" aria-label="Pastga">${I.down}</button>`}
      <button type="button" class="icon-btn sm" data-edit title="Tahrirlash" aria-label="Tahrirlash">${I.edit}</button>
      ${fixed ? "" : `<button type="button" class="icon-btn sm danger" data-del title="O'chirish" aria-label="O'chirish">${I.trash}</button>`}
    </span>`;
  const names = (n) => `<span class="cat-name"><b translate="no">${esc(n.name)}</b>
      <small translate="no">${esc([n.ru, n.en].filter(Boolean).join(" · ")) || `<i>${tr("tarjima yo'q")}</i>`}</small></span>`;
  box.innerHTML = `<p class="sub">Kategoriya va bo'limlar sayt katalogida, chap menyuda va video qo'shish formasida ko'rinadi. Kalitlar o'zgarmaydi — nomni o'zgartirsangiz, videolar o'z joyida qoladi.</p>
    <div class="cat-list">${tree.map((n) => {
      const fixed = n.key === "boshqa", i = movable.indexOf(n);
      return `<details class="cat-box" data-id="${n.id}" ${catOpen.has(n.id) ? "open" : ""}>
        <summary class="cat-row" data-id="${n.id}"><span class="cat-chev">›</span>${names(n)}
          <span class="cat-n">${fmtNum(n.subs.length)} <span>bo'lim</span> · ${fmtNum(n.videos)} <span>video</span></span>${acts(n, i, movable.length, fixed)}</summary>
        ${n.subs.map((x, j) => `<div class="cat-row sub" data-id="${x.id}" data-parent="${n.id}">${names(x)}
          <span class="cat-n">${fmtNum(x.videos)} <span>video</span></span>${acts(x, j, n.subs.length, false)}</div>`).join("")}
        ${fixed ? `<div class="cat-row sub muted">Bu kategoriyaga bo'lim qo'shilmaydi va u o'chirilmaydi</div>`
          : `<button type="button" class="cat-addsub" data-addsub="${n.id}">${icon("plus", 16)} Bo'lim qo'shish</button>`}
      </details>`;
    }).join("")}</div>`;
  const find = (id) => { for (const n of tree) { if (n.id === id) return [n, null]; const x = n.subs.find((s) => s.id === id); if (x) return [x, n]; } return [null, null]; };
  box.querySelectorAll(".cat-box").forEach((d) => d.addEventListener("toggle", () => { const id = +d.dataset.id; d.open ? catOpen.add(id) : catOpen.delete(id); }));
  box.onclick = async (e) => {
    const b = e.target.closest("button");
    if (!b || b.disabled) return;
    e.preventDefault();   // a button inside <summary> must not fold the category
    if (b.dataset.addsub) { catOpen.add(+b.dataset.addsub); return catDialog(null, find(+b.dataset.addsub)[0], reload); }
    const [n, parent] = find(+b.closest("[data-id]").dataset.id);
    if (!n) return;
    if ("edit" in b.dataset) return catDialog(n, parent, reload);
    if (b.dataset.move) {
      await withBusy(b, () => post(`/api/admin/categories/${n.id}/move`, { dir: +b.dataset.move }).then(reload)).catch((ex) => toast(ex.message));
      return;
    }
    if ("del" in b.dataset) {
      const what = parent ? `«${n.name}» bo'limi` : `«${n.name}» kategoriyasi${n.subs.length ? ` (${n.subs.length} ta bo'limi bilan)` : ""}`;
      const tail = n.videos ? (parent ? ` ${n.videos} ta video bo'limsiz qoladi.` : ` ${n.videos} ta video «Boshqa» ga o'tadi.`) : "";
      if (!confirm(`${what} o'chirilsinmi?${tail}`)) return;
      try { await post(`/api/admin/categories/${n.id}`, {}, "DELETE"); toast("O'chirildi"); await reload(); }
      catch (ex) { toast(ex.message); }
    }
  };
}

function catDialog(node, parent, done) {
  const dlg = modal(`<form class="form" id="catForm" novalidate>
    <h2>${node ? (parent ? "Bo'limni tahrirlash" : "Kategoriyani tahrirlash") : parent ? "Yangi bo'lim" : "Yangi kategoriya"}</h2>
    ${parent ? `<p class="sub">Kategoriya: <b translate="no">${esc(parent.name)}</b></p>` : ""}
    <div class="field"><label for="cfName">Nomi (o'zbekcha) *</label><input id="cfName" name="name" maxlength="60" required value="${esc(node?.name || "")}" placeholder="Masalan: Uy hayvonlari"></div>
    <div class="row2">
      <div class="field"><label for="cfRu">Ruscha nomi</label><input id="cfRu" name="nameRu" maxlength="60" value="${esc(node?.ru || "")}" translate="no"></div>
      <div class="field"><label for="cfEn">Inglizcha nomi</label><input id="cfEn" name="nameEn" maxlength="60" value="${esc(node?.en || "")}" translate="no"></div>
    </div>
    ${node ? `<small class="hint"><span>Kalit (o'zgarmaydi):</span> <code translate="no">${esc(node.key)}</code></small>` : ""}
    <small class="hint">Tarjima bo'sh bo'lsa, o'zbekcha nomi ko'rinadi.</small>
    <div class="form-error"></div>
    <button class="btn btn-primary big" type="submit">Saqlash</button>
  </form>`);
  const f = dlg.querySelector("#catForm");
  f.name.focus();
  f.addEventListener("submit", (e) => {
    e.preventDefault();
    const body = { name: f.name.value.trim(), nameRu: f.nameRu.value.trim(), nameEn: f.nameEn.value.trim() };
    if (body.name.length < 2) return formError(f, "Nomini kiriting");
    if (!node && parent) body.parentId = parent.id;
    withBusy(e.submitter, async () => {
      try {
        await (node ? post(`/api/admin/categories/${node.id}`, body, "PUT") : post("/api/admin/categories", body));
        dlg.close(); toast("Saqlandi"); done();
      } catch (ex) { formError(f, ex.message); }
    });
  });
}

/* moderator edit of a video: texts, category, visibility */
function editVideo(v, done) {
  const t = thumb(v);
  const dlg = modal(`<form class="form" id="veForm" novalidate>
    <h2>Videoni tahrirlash</h2>
    <div class="ve-head"><a class="vthumb-sm big" href="/v/${v.id}" data-link>${t ? `<img src="${esc(t)}" alt="">` : v.source === "myshop" ? framePoster(v, "") : I.instagram}</a>
      <div><small>#${v.id} · ${v.shop ? `<span translate="no">${esc(v.shop.name)}</span>` : ""}</small>
        <a href="/v/${v.id}" data-link>Lentada ochish</a></div></div>
    <div class="field"><label for="veTitle">Sarlavha *</label><input id="veTitle" name="title" maxlength="120" value="${esc(v.title)}"></div>
    <div class="field"><label for="veDesc">Tavsif</label><textarea id="veDesc" name="description" maxlength="1000" rows="4">${esc(v.description)}</textarea></div>
    <div class="field"><label>Muallif</label><input name="author" maxlength="60" value="${esc(v.author)}"></div>
    <div class="row2">${catFields(v.category, v.subcategory)}</div>
    <label class="agree"><input type="checkbox" name="hidden" ${v.hidden ? "checked" : ""}> <span>Yashirish — video lentada, qidiruvda va do'kon sahifasida ko'rinmaydi</span></label>
    <div class="form-error"></div>
    <button class="btn btn-primary big" type="submit">Saqlash</button>
  </form>`);
  bindCatFields(dlg.querySelector("#veForm"));
  dlg.querySelector("#veForm").addEventListener("submit", (e) => {
    e.preventDefault();
    const f = e.target;
    const body = { title: f.title.value.trim(), description: f.description.value.trim(), author: f.author.value.trim(),
      category: f.category.value, subcategory: f.subcategory.value, hidden: f.hidden.checked };
    if (body.title.length < 3) return formError(f, "Video sarlavhasini kiriting");
    withBusy(e.submitter, async () => {
      try { await post(`/api/admin/videos/${v.id}`, body, "PUT"); dlg.close(); toast("Saqlandi"); done(); }
      catch (ex) { formError(f, ex.message); }
    });
  });
}

/* ================================================================ moderation queue: videos and items waiting for a check */
const MOD_STATUS = { pending: "Navbatda", rejected: "Rad etilgan", approved: "Tasdiqlangan" };
const MOD_REASONS = ["Taqiqlangan tovar", "Narx noto'g'ri", "Rasm boshqa tovarniki", "Firibgarlik belgilari",
  "Tavsif tovarga mos emas", "Aloqa ma'lumotlari matnda"];
const MOD_MODE = {
  off: ["O'chiq", "Hamma e'lon darhol chiqadi. Faqat «bloklash» so'zlari ishlaydi"],
  flagged: ["Shubhalilar", "Shubhali so'z yoki karta raqami bor e'lonlar tekshiruvga tushadi (tavsiya etiladi)"],
  all: ["Hammasi", "Har bir yangi e'lon moderator tasdiqlaguncha ko'rinmaydi"],
};
const flagWords = (f) => String(f || "").replace(/^block:\s*/, "").split(",").map((x) => x.trim()).filter((x) => x && x !== "karta raqami");
function markFlags(text, flags) {
  let h = esc(text || "");
  for (const w of flagWords(flags)) {
    const re = new RegExp("(" + esc(w).replace(/[.*+?^${}()|[\]\\]/g, "\\$&") + ")", "gi");
    h = h.replace(re, "<mark>$1</mark>");
  }
  return h;
}

async function adminModeration(box) {
  const p = new URLSearchParams(location.search);
  const type = p.get("type") === "item" ? "item" : "video", st = MOD_STATUS[p.get("status")] ? p.get("status") : "pending";
  if (isAdmin()) {
    $("#admActs").innerHTML = `<button class="btn sm" id="modSet">${icon("gear", 16)} Filtr sozlamalari</button>`;
    $("#modSet").addEventListener("click", modSettings);
  }
  const url = (t, s) => `/admin/moderation?type=${t}&status=${s}`;
  let list = [];
  const load = async () => {
    const r = await api(`/api/admin/moderation?type=${type}&status=${st}`);
    list = r.items;
    const c = r.counts;
    box.innerHTML = `<div class="chips">
        <a class="chip ${type === "video" ? "active" : ""}" href="${url("video", st)}" data-link>Videolar${c.video_pending ? ` <b class="cnt">${c.video_pending}</b>` : ""}</a>
        <a class="chip ${type === "item" ? "active" : ""}" href="${url("item", st)}" data-link>Mahsulotlar${c.item_pending ? ` <b class="cnt">${c.item_pending}</b>` : ""}</a>
        <span class="bulk-sep"></span>
        ${Object.entries(MOD_STATUS).map(([k, l]) => `<a class="chip ${k === st ? "active" : ""}" href="${url(type, k)}" data-link>${l}${k !== "approved" && c[`${type}_${k}`] ? ` (${c[`${type}_${k}`]})` : ""}</a>`).join("")}
      </div>
      ${list.length ? `<label class="mod-all"><input type="checkbox" class="chk-all"> Hammasini belgilash</label>
        <div class="mod-cards">${list.map(modCard).join("")}</div>`
        : `<div class="empty"><div class="big">✅</div><p>${st === "pending" ? "Navbat bo'sh — tekshiriladigan e'lon yo'q" : "Bu yerda hech narsa yo'q"}</p></div>`}`;
    sel.sync();
    refreshUnread();
  };
  const decide = async (ids, action, btn) => {
    let reason = "";
    if (action === "reject") {
      reason = await askReason(ids.length);
      if (!reason) return;
    }
    const run = async () => {
      if (ids.length === 1) {
        try { await post(`/api/admin/moderation/${type}/${ids[0]}`, { action, reason }); toast(action === "approve" ? "Tasdiqlandi" : "Rad etildi"); }
        catch (err) { return toast(err.message); }
      } else if (!await runBulk("/api/admin/moderation/bulk", { type, ids, action, reason })) return;
      await load();
    };
    btn ? await withBusy(btn, run) : await run();
  };
  const sel = bulkSelect(box, () => `
      ${st !== "approved" ? '<button type="button" class="btn sm" data-bulk="approve">Tasdiqlash</button>' : ""}
      ${st !== "rejected" ? '<button type="button" class="btn sm danger" data-bulk="reject">Rad etish</button>' : ""}`,
    (action, ids) => decide(ids, action));
  box.addEventListener("click", async (e) => {
    const b = e.target.closest("[data-mod]");
    if (!b) return;
    await decide([Number(b.closest("[data-mid]").dataset.mid)], b.dataset.mod, b);
  });
  await load();
}

function modCard(r) {
  const flags = r.flags ? `<div class="mod-flags">${icon("shield", 14)} ${String(r.flags).startsWith("block:") ? "Taqiqlangan" : "Shubhali"}:
      <span>${[...flagWords(r.flags).map((w) => `<b translate="no">${esc(w)}</b>`), .../karta raqami/.test(r.flags) ? ["<b>karta raqami</b>"] : []].join(", ")}</span></div>` : "";
  const state_ = r.status === "rejected" ? `<div class="mod-reason">Rad etildi: <b>${esc(r.reason || "—")}</b>${r.modBy ? ` · <span translate="no">${esc(r.modBy)}</span>` : ""}${r.modAt ? " · " + timeAgo(r.modAt) : ""}</div>`
    : r.status === "approved" && r.modBy ? `<div class="mod-reason ok">Tasdiqladi: <span translate="no">${esc(r.modBy)}</span>${r.modAt ? " · " + timeAgo(r.modAt) : ""}</div>` : "";
  const acts = `<div class="mod-acts">
      ${r.status !== "approved" ? `<button class="btn sm btn-primary" data-mod="approve">${icon("check", 16)} Tasdiqlash</button>` : ""}
      ${r.status !== "rejected" ? `<button class="btn sm danger" data-mod="reject">Rad etish</button>` : ""}</div>`;
  const chk = `<input type="checkbox" class="row-chk" value="${r.id}" aria-label="Belgilash">`;
  if (r.type === "video") {
    const v = r.video;
    if (!v) return "";
    const media = v.source === "myshop" ? `<video src="${esc(v.videoUrl)}" ${v.poster ? `poster="${esc(v.poster)}"` : ""} controls preload="metadata" playsinline></video>`
      : thumb(v) ? `<a href="/v/${v.id}" data-link><img src="${esc(thumb(v))}" alt="" loading="lazy"></a>` : I.instagram;
    return `<div class="mod-card" data-mid="${r.id}">${chk}<div class="mod-media">${media}</div>
      <div class="mod-body">
        <div class="mod-top"><b translate="no">${markFlags(v.title, r.flags)}</b><small class="muted">#${v.id} · ${esc(catLabel(v))} · ${timeAgo(v.createdAt)}</small></div>
        <div class="mod-who">${v.shop ? `<a href="/s/${esc(v.shop.slug)}" data-link translate="no">${esc(v.shop.name)}</a>` : `<span translate="no">${esc(v.author || "—")}</span>`}
          ${v.userId ? `<button class="link" data-card="${v.userId}">kartochka</button>` : ""}</div>
        ${v.description ? `<p class="mod-text" translate="no">${markFlags(v.description, r.flags)}</p>` : ""}
        ${v.products?.length ? `<small class="muted">🛍 ${v.products.map((x) => esc(x.title)).join(", ")}</small>` : ""}
        ${flags}${state_}${acts}
      </div></div>`;
  }
  const it = r.item, img = it.images?.[0];
  return `<div class="mod-card" data-mid="${r.id}">${chk}<div class="mod-media">${img ? `<img src="${esc(img)}" alt="" loading="lazy">` : "📦"}</div>
    <div class="mod-body">
      <div class="mod-top"><b translate="no">${markFlags(it.title, r.flags)}</b><small class="muted">#${it.id} · ${timeAgo(r.updatedAt || r.createdAt)}</small></div>
      <div class="mod-price">${fmtPrice(it.price)}${it.oldPrice ? ` <s class="muted">${fmtPrice(it.oldPrice)}</s>` : ""}${it.images?.length > 1 ? ` · <small class="muted">${it.images.length} ta rasm</small>` : ""}</div>
      <div class="mod-who">${r.shop ? `<a href="/s/${esc(r.shop.slug)}" data-link translate="no">${esc(r.shop.name)}</a>
        <button class="link" data-card="${r.shop.owner_id}">kartochka</button>` : "—"}</div>
      ${it.titleRu ? `<small class="muted" translate="no">RU: ${markFlags(it.titleRu, r.flags)}</small>` : ""}
      ${it.description ? `<p class="mod-text" translate="no">${markFlags(it.description, r.flags)}</p>` : ""}
      ${it.descriptionRu ? `<p class="mod-text" translate="no">${markFlags(it.descriptionRu, r.flags)}</p>` : ""}
      ${it.images?.length > 1 ? `<div class="mod-thumbs">${it.images.slice(1, 6).map((u) => `<img src="${esc(u)}" alt="" loading="lazy">`).join("")}</div>` : ""}
      ${flags}${state_}${acts}
    </div></div>`;
}

/* the reason the seller gets with a rejection */
function askReason(n) {
  return new Promise((resolve) => {
    let out = "";
    const dlg = modal(`<form class="form" id="rjForm" novalidate>
      <h2>Rad etish${n > 1 ? ` (${n} ta)` : ""}</h2>
      <p class="muted">Sabab sotuvchiga ko'rsatiladi. U e'lonni tuzatib, qayta saqlasa — yana tekshiruvga tushadi.</p>
      <div class="chips rj-reasons">${MOD_REASONS.map((x) => `<button type="button" class="chip" data-r="${esc(x)}">${x}</button>`).join("")}</div>
      <div class="field"><label for="rjText">Sabab *</label><textarea id="rjText" name="reason" maxlength="300" rows="3"></textarea></div>
      <div class="form-error"></div>
      <button class="btn danger big" type="submit">Rad etish</button>
    </form>`);
    const f = dlg.querySelector("#rjForm");
    f.addEventListener("click", (e) => {
      const b = e.target.closest("[data-r]");
      if (!b) return;
      f.reason.value = b.dataset.r;
      $$("[data-r]", f).forEach((x) => x.classList.toggle("active", x === b));
    });
    f.addEventListener("submit", (e) => {
      e.preventDefault();
      const v = f.reason.value.trim();
      if (!v) return formError(f, "Rad etish sababini yozing");
      out = v;
      dlg.close();
    });
    dlg.addEventListener("close", () => resolve(out));
    f.reason.focus();
  });
}

/* admin: mode, the words list and a tester */
async function modSettings() {
  const dlg = modal(`<div class="mod-set"><h2>Moderatsiya filtri</h2><div id="msBody"><div class="skeleton" style="height:200px"></div></div></div>`, { drawer: true });
  const body = $("#msBody", dlg);
  const draw = (s) => {
    const words = (a) => s.words.filter((w) => w.action === a);
    const wl = (a) => words(a).length ? words(a).map((w) => `<span class="wtag ${a}" translate="no">${esc(w.word)}<button type="button" data-wdel="${w.id}" aria-label="O'chirish">×</button></span>`).join("")
      : '<small class="muted">Ro\'yxat bo\'sh</small>';
    body.innerHTML = `
      <h3>Rejim</h3>
      <div class="ms-modes">${Object.entries(MOD_MODE).map(([k, [l, d]]) => `<label class="ms-mode ${k === s.mode ? "active" : ""}">
        <input type="radio" name="mode" value="${k}" ${k === s.mode ? "checked" : ""}><b>${l}</b><small>${d}</small></label>`).join("")}</div>
      <h3>Shubhali so'zlar <small class="muted">— e'lon tekshiruvga tushadi</small></h3>
      <div class="wtags">${wl("review")}</div>
      <h3>Bloklanadigan so'zlar <small class="muted">— e'lon, izoh va chat xabari qabul qilinmaydi</small></h3>
      <div class="wtags">${wl("block")}</div>
      <form class="form ms-add" novalidate>
        <div class="field"><label for="msWords">So'z qo'shish</label><textarea id="msWords" name="words" rows="2" placeholder="Bir nechta bo'lsa — vergul bilan: предоплата, aldov"></textarea></div>
        <div class="row2"><select name="action"><option value="review">Shubhali — tekshiruvga</option><option value="block">Bloklash — qabul qilinmasin</option></select>
          <button class="btn" type="submit">Qo'shish</button></div>
        <small class="muted">So'z boshi bo'yicha qidiriladi: «предоплат» — «предоплата», «предоплату»ni ham topadi. Katta-kichik harf farqi yo'q.</small>
        <div class="form-error"></div>
      </form>
      <h3>Matnni tekshirib ko'rish</h3>
      <form class="form ms-test" novalidate>
        <textarea name="text" rows="3" placeholder="E'lon matnini shu yerga qo'ying"></textarea>
        <button class="btn sm" type="submit">Tekshirish</button>
        <div class="ms-result"></div>
      </form>`;
  };
  const save = async (fn, el) => { try { draw(await fn()); } catch (err) { el ? formError(el, err.message) : toast(err.message); } };
  draw(await api("/api/admin/moderation/settings"));
  body.addEventListener("change", (e) => {
    if (e.target.name === "mode") save(() => post("/api/admin/moderation/settings", { mode: e.target.value }, "PUT")).then(() => toast("Saqlandi"));
  });
  body.addEventListener("click", (e) => {
    const b = e.target.closest("[data-wdel]");
    if (b) save(() => api(`/api/admin/moderation/words/${b.dataset.wdel}`, { method: "DELETE" }));
  });
  body.addEventListener("submit", async (e) => {
    e.preventDefault();
    const f = e.target;
    if (f.classList.contains("ms-add")) {
      if (!f.words.value.trim()) return formError(f, "So'z kiriting");
      return withBusy(e.submitter, () => save(() => post("/api/admin/moderation/words", { words: f.words.value, action: f.action.value }), f));
    }
    const out = f.querySelector(".ms-result");
    try {
      const r = await post("/api/admin/moderation/test", { text: f.text.value });
      out.innerHTML = r.block.length ? `<span class="rp-badge danger">Qabul qilinmaydi</span> ${r.block.map(esc).join(", ")}`
        : r.review.length ? `<span class="rp-badge">${r.mode === "off" ? "Darhol chiqadi (rejim o'chiq)" : "Tekshiruvga tushadi"}</span> ${r.review.map(esc).join(", ")}`
        : `<span class="rp-badge ok">${r.mode === "all" ? "Toza, lekin rejim «Hammasi» — tekshiruvga tushadi" : "Toza — darhol chiqadi"}</span>`;
    } catch (err) { out.textContent = err.message; }
  });
}

/* ================================================================ complaints about listings (items, videos, shops) */
const COMPLAINT_ACTION = { dismiss: "Rad etildi", hide: "E'lon olib tashlandi", block: "Do'kon bloklandi" };
const kindChips = (kind, counts) => `<div class="chips">
    <a class="chip ${kind === "listing" ? "active" : ""}" href="/admin/reports?kind=listing" data-link>E'lonlar${counts?.listing ? ` <b class="cnt">${counts.listing}</b>` : ""}</a>
    <a class="chip ${kind === "chat" ? "active" : ""}" href="/admin/reports?kind=chat" data-link>Chat xabarlari${counts?.chat ? ` <b class="cnt">${counts.chat}</b>` : ""}</a></div>`;

async function adminComplaints(box) {
  const st = new URLSearchParams(location.search).get("status") === "done" ? "done" : "new";
  const load = async () => {
    const r = await api("/api/admin/complaints?status=" + st);
    box.innerHTML = `${kindChips("listing", r.counts)}
      <div class="chips">${[["new", "Yangi"], ["done", "Ko'rib chiqilgan"]].map(([k, l]) =>
        `<a class="chip ${k === st ? "active" : ""}" href="/admin/reports?kind=listing&status=${k}" data-link>${l}</a>`).join("")}</div>
      ${r.items.length ? `<div class="rp-cards">${r.items.map(complaintCard).join("")}</div>`
        : `<div class="empty"><div class="big">🛡</div><p>${st === "new" ? "Yangi shikoyatlar yo'q" : "Shikoyatlar yo'q"}</p></div>`}`;
    refreshUnread();
  };
  await load();
  box.addEventListener("click", async (e) => {
    const b = e.target.closest("[data-cp]");
    if (!b) return;
    const card = b.closest("[data-ct]"), a = b.dataset.cp;
    let note = "";
    if (a === "hide") {
      note = prompt(tr("Sotuvchiga ko'rsatiladigan sabab (bo'sh qolsa — shikoyat sababi):"), "");
      if (note === null) return;
    }
    if (a === "block" && !confirm(tr("Do'kon bloklanadi — uning barcha e'lonlari yopiladi. Davom etilsinmi?"))) return;
    await withBusy(b, async () => {
      try { await post(`/api/admin/complaints/${card.dataset.ct}/${card.dataset.cid}`, { action: a, note: note.trim() }); toast(COMPLAINT_ACTION[a]); await load(); }
      catch (err) { toast(err.message); }
    });
  });
}

function complaintCard(g) {
  const t = g.target, sh = t.shop;
  const v = t.video;
  const img = t.type === "video" ? (v && (thumb(v) ? `<img src="${esc(thumb(v))}" alt="">` : v.source === "myshop" ? framePoster(v, "") : ""))
    : t.images?.[0] ? `<img src="${esc(t.images[0])}" alt="">` : "";
  const status = !t.exists ? '<span class="rp-badge danger">o\'chirilgan</span>'
    : t.moderation === "pending" ? '<span class="rp-badge">Tekshiruvda</span>'
    : t.moderation === "rejected" ? '<span class="rp-badge danger">Rad etilgan</span>'
    : sh?.status === "blocked" ? '<span class="rp-badge danger">Do\'kon bloklangan</span>' : "";
  return `<div class="rp-card cp-card" data-ct="${g.type}" data-cid="${g.id}">
    <div class="rp-top"><span class="rp-badge rp-reason">${REPORT_WHAT[g.type]}</span>
      <b>${g.count} ta shikoyat</b><small class="muted">${fmtDate(g.last)}</small> ${status}
      ${g.action ? `<span class="rp-badge ${g.action === "dismiss" ? "" : "ok"}">${COMPLAINT_ACTION[g.action]}</span>` : ""}</div>
    <div class="cp-target">${img ? `<a class="cp-img" href="${esc(t.url || "#")}" data-link>${img}</a>` : ""}
      <div><a href="${esc(t.url || "#")}" data-link translate="no"><b>${esc(t.title || g.snapshot.title || "—")}</b></a>
        ${t.price ? `<div>${fmtPrice(t.price)}</div>` : ""}
        ${sh ? `<div class="mod-who"><a href="/s/${esc(sh.slug)}" data-link translate="no">${esc(sh.name)}</a> ${vmark(sh, "sm")}
          <button class="link" data-card="${sh.ownerId}">kartochka</button></div>` : ""}
        ${t.text || g.snapshot.text ? `<p class="mod-text" translate="no">${esc(cut(t.text || g.snapshot.text, 300))}</p>` : ""}</div></div>
    <div class="cp-reports">${g.reports.map((r) => `<div><span class="rp-badge ${["fake", "prohibited", "fraud"].includes(r.reason) ? "danger" : ""}">${esc(r.reasonLabel)}</span>
      <button class="link" data-card="${r.reporterId}" translate="no">${esc(r.reporter)}</button> <small class="muted">${timeAgo(r.createdAt)}</small>
      ${r.comment ? `<div class="rp-comment" translate="no">«${esc(r.comment)}»</div>` : ""}</div>`).join("")}</div>
    ${g.note ? `<div class="mod-reason">Izoh: ${esc(g.note)}${g.resolver ? ` · <span translate="no">${esc(g.resolver)}</span>` : ""}</div>` : ""}
    ${st_open(g) ? `<div class="rp-acts">
      <button class="btn sm" data-cp="dismiss">Rad etish</button>
      ${g.type !== "shop" && t.exists ? `<button class="btn sm" data-cp="hide">E'lonni olib tashlash</button>` : ""}
      ${sh && sh.status !== "blocked" ? `<button class="btn sm danger" data-cp="block">Do'konni bloklash</button>` : ""}
    </div>` : ""}
  </div>`;
}
const st_open = (g) => !g.action;

/* ================================================================ seller verification */
const VERIFY_STATUS = { pending: "Arizalar", approved: "Tasdiqlangan", rejected: "Rad etilgan" };
async function adminVerify(box) {
  const st = VERIFY_STATUS[new URLSearchParams(location.search).get("status")] ? new URLSearchParams(location.search).get("status") : "pending";
  const load = async () => {
    const r = await api("/api/admin/verifications?status=" + st);
    box.innerHTML = `<div class="chips">${Object.entries(VERIFY_STATUS).map(([k, l]) =>
        `<a class="chip ${k === st ? "active" : ""}" href="/admin/verify?status=${k}" data-link>${l}${r.counts[k] ? ` (${r.counts[k]})` : ""}</a>`).join("")}</div>
      ${r.items.length ? `<div class="rp-cards">${r.items.map(verifyCard).join("")}</div>`
        : `<div class="empty"><div class="big">🪪</div><p>${st === "pending" ? "Yangi arizalar yo'q" : "Bu yerda hech narsa yo'q"}</p></div>`}`;
    // document photos are not public: fetched one by one for staff
    $$("img[data-doc]", box).forEach(async (im) => {
      try { im.src = (await api("/api/admin/verifications/doc/" + im.dataset.doc)).url; } catch { im.alt = "—"; }
    });
    refreshUnread();
  };
  await load();
  box.addEventListener("click", async (e) => {
    const im = e.target.closest("img[data-doc]");
    if (im?.src) return modal(`<img class="doc-big" src="${im.src}" alt="">`, { wide: true });
    const b = e.target.closest("[data-vf]");
    if (!b) return;
    const a = b.dataset.vf;
    let note = "";
    if (a !== "approve") {
      note = prompt(tr(a === "reject" ? "Rad etish sababi (sotuvchiga ko'rsatiladi):" : "Belgini olish sababi:"), "");
      if (note === null) return;
      if (!note.trim()) return toast(tr("Sababni yozing"));
    }
    await withBusy(b, async () => {
      try { await post(`/api/admin/verifications/${b.closest("[data-sid]").dataset.sid}`, { action: a, note: note.trim(), force: a === "approve" }); toast("Saqlandi"); await load(); }
      catch (err) { toast(err.message); }
    });
  });
}

function verifyCard(r) {
  const d = r.data, sh = r.shop;
  return `<div class="rp-card vf-card" data-sid="${sh.id}">
    <div class="rp-top">${avatarHtml(sh.name, sh.logo, "avatar sm")}<a href="/s/${esc(sh.slug)}" data-link translate="no"><b>${esc(sh.name)}</b></a> ${vmark({ verified: r.verified }, "sm")}
      <small class="muted">${d.sentAt ? "Ariza: " + fmtDate(d.sentAt) : ""}</small>
      ${sh.status === "blocked" ? '<span class="rp-badge danger">bloklangan</span>' : ""}</div>
    <dl class="vf-data">
      <dt>Faoliyat turi</dt><dd>${esc(r.kinds[d.kind] || "—")}</dd>
      <dt>Rasmiy nomi</dt><dd translate="no">${esc(d.legalName || "—")}</dd>
      <dt>STIR / JShShIR</dt><dd translate="no">${esc(d.stir || "—")}</dd>
      <dt>Egasi</dt><dd><button class="link" data-card="${r.owner.id}" translate="no">${esc(r.owner.name || "—")}</button>
        <small class="muted" translate="no">${esc([r.owner.phone, r.owner.email].filter(Boolean).join(" · "))}</small></dd>
      <dt>Do'kon</dt><dd>${fmtDate(sh.createdAt).split(",")[0]} · ${r.stats.items} mahsulot · ${r.stats.videos} video${r.stats.reports ? ` · <b class="danger-t">${r.stats.reports} shikoyat</b>` : ""}</dd>
      ${d.comment ? `<dt>Izoh</dt><dd translate="no">${esc(d.comment)}</dd>` : ""}
      ${r.note ? `<dt>Sabab</dt><dd class="danger-t">${esc(r.note)}</dd>` : ""}
    </dl>
    ${Array.isArray(d.docs) && d.docs.length ? `<div class="vf-docs">${d.docs.map((x) => `<img data-doc="${esc(x)}" alt="Hujjat">`).join("")}</div>` : ""}
    <div class="rp-acts">
      ${r.verified ? `<button class="btn sm danger" data-vf="revoke">Belgini olish</button>`
        : `<button class="btn sm btn-primary" data-vf="approve">${icon("check", 16)} Tasdiqlash</button>
           ${r.status === "pending" ? `<button class="btn sm danger" data-vf="reject">Rad etish</button>` : ""}`}
    </div>
  </div>`;
}

/* complaints about chat messages */
const REPORT_ACTION = { dismiss: "Rad etildi", delete: "Xabar o'chirildi", block: "Yuboruvchi bloklandi" };
async function adminReports(box) {
  if (new URLSearchParams(location.search).get("kind") !== "chat") return adminComplaints(box);
  const st = new URLSearchParams(location.search).get("status") || "new";
  const load = async () => {
    const list = await api("/api/admin/reports?status=" + st);
    box.innerHTML = `${kindChips("chat")}<div class="chips">${[["new", "Yangi"], ["done", "Ko'rib chiqilgan"], ["all", "Hammasi"]].map(([k, l]) =>
        `<a class="chip ${k === st ? "active" : ""}" href="/admin/reports?kind=chat&status=${k}" data-link>${l}</a>`).join("")}</div>
      ${list.length ? `<div class="rp-cards">${list.map(reportCard).join("")}</div>`
        : `<div class="empty"><div class="big">🛡</div><p>${st === "new" ? "Yangi shikoyatlar yo'q" : "Shikoyatlar yo'q"}</p></div>`}`;
  };
  await load();
  box.addEventListener("click", async (e) => {
    const b = e.target.closest("[data-rp]");
    if (!b) return;
    const a = b.dataset.rp;
    if (a === "block" && !confirm("Xabar o'chiriladi va yuboruvchi bloklanadi. Davom etilsinmi?")) return;
    if (a === "delete" && !confirm("Xabar ikkala tomonda ham o'chirilsinmi?")) return;
    await withBusy(b, async () => {
      try { await post(`/api/admin/reports/${b.closest("[data-rid]").dataset.rid}`, { action: a }); toast(REPORT_ACTION[a]); refreshUnread(); await load(); }
      catch (err) { toast(err.message); }
    });
  });
}

function reportCard(r) {
  const m = r.message, s = r.sender;
  const body = m.kind === "image" && m.image ? `<img class="rp-img" src="${esc(m.image)}" alt="">${m.text ? `<p translate="no">${esc(m.text)}</p>` : ""}`
    : m.kind === "voice" && m.audio ? `<audio controls preload="none" src="${esc(m.audio)}"></audio>`
    : `<p ${m.kind === "text" ? 'translate="no"' : ""}>${esc(m.kind === "text" ? m.text : m.preview)}</p>`;
  const who = s ? (s.type === "shop"
      ? `<a href="/s/${esc(s.slug)}" data-link translate="no">${esc(s.name)}</a> <small class="muted">(do'kon · <span translate="no">${esc(s.owner)}</span>)</small>`
      : `<span translate="no">${esc(s.name)}</span> <small class="muted">(xaridor${s.phone ? " · " + esc(s.phone) : ""})</small>`) : "—";
  return `<div class="rp-card" data-rid="${r.id}">
    <div class="rp-top"><span class="rp-badge rp-reason">${esc(r.reasonLabel)}</span><small class="muted">#${r.id} · ${fmtDate(r.createdAt)}</small>
      ${r.status !== "new" ? `<span class="rp-badge ${r.status === "dismissed" ? "" : "ok"}">${esc(REPORT_ACTION[r.action] || r.status)}</span>` : ""}</div>
    <div class="rp-who">Kimdan: <b translate="no">${esc(r.reporter?.name || "—")}</b> → Kim ustidan: <b>${who}</b>${s?.blocked ? ' <span class="rp-badge danger">bloklangan</span>' : ""}</div>
    ${r.comment ? `<div class="rp-comment" translate="no">«${esc(r.comment)}»</div>` : ""}
    ${r.context.length ? `<div class="rp-ctx">${r.context.map((c) => `<div class="${c.system ? "sys" : c.mine ? "mine" : ""}"><span ${c.system ? "" : 'translate="no"'}>${esc(c.text)}</span></div>`).join("")}</div>` : ""}
    <div class="rp-msg ${m.deleted ? "deleted" : ""}">${body}<small class="muted">${m.createdAt ? fmtDate(m.createdAt) : ""}${m.deleted ? " · o'chirilgan" : ""}</small></div>
    ${r.status === "new" ? `<div class="rp-acts">
      <button class="btn sm" data-rp="dismiss">Rad etish</button>
      ${m.deleted ? "" : `<button class="btn sm" data-rp="delete">${icon("trash", 16)} Xabarni o'chirish</button>`}
      ${s && !s.blocked ? `<button class="btn sm danger" data-rp="block">Bloklash</button>` : ""}
    </div>` : ""}
  </div>`;
}
