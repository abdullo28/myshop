"use strict";
/* admin panel */

const ADMIN_TITLES = { "": "Statistika", users: "Foydalanuvchilar", shops: "Do'konlar", orders: "Buyurtmalar",
  videos: "Videolar", reports: "Shikoyatlar", log: "Amallar jurnali", system: "Tizim sozlamalari" };

page(/^\/admin(?:\/(\w+))?$/, (m) => {
  let tab = ADMIN_TITLES[m[1] || ""] !== undefined ? m[1] || "" : "";
  if (!adminNav().some((n) => n.path === "/admin" + (tab ? "/" + tab : ""))) tab = "";   // e.g. a moderator on /admin/system
  app.innerHTML = `<div class="page cabinet seller admin">
    <nav class="ptabs mtabs">${adminNav().map((n) => `<a href="${n.path}" data-link class="${n.path === location.pathname ? "active" : ""}">${icon(n.icon, 18)} ${n.label}${n.badge ? `<b class="tab-badge" data-badge="${n.badge}" hidden></b>` : ""}</a>`).join("")}</nav>
    <div class="sp-head"><h1>${ADMIN_TITLES[tab]}</h1><div class="sp-acts" id="admActs"></div></div>
    <div id="admBody"><div class="skeleton" style="height:200px;border-radius:18px"></div></div>
  </div>`;
  const fn = { "": adminStats, users: adminUsers, shops: adminShops, orders: adminOrders, videos: adminVideos,
    reports: adminReports, log: adminLog, system: adminSystem }[tab];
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
};
const KEY_GROUPS = [["site", "Sayt", "website"], ["telegram", "Telegram", "telegram"], ["google", "Google (Gmail bilan kirish)", "google"],
  ["youtube", "YouTube Shorts", "youtube"], ["meta", "Instagram + Facebook (Meta)", "instagram"]];

async function keysForm(el) {
  const d = await api("/api/admin/settings");
  const src = { panel: "panelda kiritilgan", env: "server muhitidan (env)" };
  el.innerHTML = `<form class="keys-form" id="keysForm" novalidate>
    ${KEY_GROUPS.map(([g, title, ic]) => `<div class="key-group">
      <h3><span class="pn-ic kind-${ic === "website" ? "site" : ic}">${I[ic]}</span> <span translate="no">${title}</span></h3>
      ${g === "youtube" ? `<small class="hint">Redirect URI: <code translate="no">${esc(d.redirects.youtube)}</code></small>` : ""}
      ${g === "meta" ? `<small class="hint">Redirect URI: <code translate="no">${esc(d.redirects.meta)}</code></small>` : ""}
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
  form.addEventListener("click", (e) => {
    const b = e.target.closest("[data-clear]");
    if (b && confirm(`${b.dataset.clear} o'chirilsinmi? Server muhitida qiymat bo'lsa, o'shanisi ishlaydi.`)) save({ [b.dataset.clear]: "" });
  });
}

async function adminSystem(box) {
  const d = await api("/api/admin/system");
  const st = { queued: "navbatda", running: "yuklanmoqda…", done: "joylandi", error: "xato" };
  box.innerHTML = `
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
  keysForm($("#keysBox", box)).catch((ex) => { $("#keysBox", box).innerHTML = `<div class="form-error show">${esc(ex.message)}</div>`; });
}

async function adminStats(box) {
  const s = await api("/api/admin/stats");
  box.innerHTML = `<div class="stats">
    <a class="stat" href="/admin/users" data-link><small>Foydalanuvchilar</small><b>${s.users}</b><em>+${s.newUsers7d} so'nggi 7 kunda</em></a>
    <a class="stat" href="/admin/users?role=seller" data-link><small>Sotuvchilar</small><b>${s.sellers}</b></a>
    <a class="stat" href="/admin/shops" data-link><small>Do'konlar</small><b>${s.shops}</b></a>
    <div class="stat"><small>Mahsulotlar</small><b>${s.items}</b></div>
    <a class="stat" href="/admin/videos" data-link><small>Videolar</small><b>${s.videos}</b></a>
    ${classifieds() ? "" : `<a class="stat" href="/admin/orders" data-link><small>Buyurtmalar</small><b>${s.orders}</b></a>
    <a class="stat accent" href="/admin/orders?status=new" data-link><small>Yangi buyurtmalar</small><b>${s.ordersNew}</b></a>`}
    <a class="stat ${s.reportsNew ? "accent" : ""}" href="/admin/reports" data-link><small>Yangi shikoyatlar</small><b>${s.reportsNew}</b></a>
    ${classifieds() ? "" : `<div class="stat"><small>Aylanma (yetkazilgan)</small><b>${fmtPrice(s.revenue)}</b></div>`}
    <a class="stat" href="/admin/users?role=admin" data-link><small>Administratorlar</small><b>${s.admins}</b></a>
    <a class="stat" href="/admin/users?role=moderator" data-link><small>Moderatorlar</small><b>${s.moderators}</b></a>
    <a class="stat" href="/admin/videos?st=hidden" data-link><small>Yashirilgan videolar</small><b>${s.hiddenVideos}</b></a>
    <div class="stat"><small>Bloklangan</small><b>${s.blocked}</b></div>
  </div>`;
}

/* ================================================================ admin actions log */
let adminReload = null;   // the open list reloads after a change made in a user card
const LOG_ACTION = {
  "user.block": "Foydalanuvchini blokladi", "user.unblock": "Blokdan chiqardi", "user.role": "Rolini o'zgartirdi",
  "shop.block": "Do'konni blokladi", "shop.activate": "Do'konni faollashtirdi",
  "video.edit": "Videoni tahrirladi", "video.hide": "Videoni yashirdi", "video.show": "Videoni ko'rsatdi",
  "video.category": "Video kategoriyasini o'zgartirdi", "video.delete": "Videoni o'chirdi",
  "report.dismiss": "Shikoyatni rad etdi", "report.delete": "Shikoyat bo'yicha xabarni o'chirdi", "report.block": "Shikoyat bo'yicha blokladi",
  "settings.update": "API kalitlarini o'zgartirdi", "order.status": "Buyurtma statusini o'zgartirdi",
};
const LOG_GROUPS = [["", "Barcha amallar"], ["user.*", "Foydalanuvchilar"], ["shop.*", "Do'konlar"], ["video.*", "Videolar"],
  ["report.*", "Shikoyatlar"], ["settings.*", "Sozlamalar"], ["order.*", "Buyurtmalar"]];
const VIDEO_FIELD = { title: "Sarlavha", description: "Tavsif", author: "Muallif", category: "Kategoriya", hidden: "Yashirin" };
const cut = (v, n = 60) => { v = String(v ?? ""); return v.length > n ? v.slice(0, n) + "…" : v; };

function logTarget(e) {
  const t = e.target, name = esc(t.name || (t.id ? "#" + t.id : ""));
  if (t.type === "user" && t.id) return `<button type="button" class="ucard-link" data-card="${t.id}" translate="no">${name}</button>`;
  if (t.type === "video" && t.id && e.action !== "video.delete") return `<a href="/v/${t.id}" data-link translate="no">${name}</a>`;
  if (t.type === "report") return `<a href="/admin/reports?status=all" data-link translate="no">${name || "—"}</a>`;
  return `<span translate="no">${name}</span>`;
}
function logDetails(e) {
  const d = e.details || {}, out = [];
  if (d.old !== undefined && e.action === "user.role") out.push(`${ROLE_NAME[d.old] || d.old} → ${ROLE_NAME[d.new] || d.new}`);
  if (d.old !== undefined && e.action === "order.status") out.push(`${state.config.statuses[d.old] || d.old} → ${state.config.statuses[d.new] || d.new}`);
  if (d.reason) out.push(`<span class="lg-reason">${esc(cut(d.reason, 120))}</span>`);
  if (d.category) out.push(esc(d.category));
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
  let t;
  $("#lq").addEventListener("input", () => { clearTimeout(t); t = setTimeout(load, 300); });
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
  let t;
  $("#uq").addEventListener("input", () => { clearTimeout(t); t = setTimeout(load, 300); });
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
  box.innerHTML = `<div class="bar"><input class="bar-search" id="shq" placeholder="Do'kon nomi, manzili yoki egasi…">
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
  const load = async () => {
    const orders = await api("/api/admin/orders" + (status ? "?status=" + status : ""));
    box.innerHTML = `<div class="chips">${[["", "Hammasi"], ...Object.entries(state.config.statuses)].map(([k, l]) =>
        `<a class="chip ${k === status ? "active" : ""}" href="/admin/orders${k ? "?status=" + k : ""}" data-link>${esc(l)}</a>`).join("")}</div>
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
  const cats = state.categories;
  box.innerHTML = `<div class="bar"><input class="bar-search" id="vq" placeholder="Sarlavha, tavsif, muallif yoki do'kon…">
    <select id="vcat"><option value="">Barcha kategoriyalar</option>${cats.map((c) => `<option value="${esc(c)}">${esc(c)}</option>`).join("")}</select>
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
        <td>${esc(v.category)}</td>
        <td><small>👁 ${fmtNum(v.views)} · ♥ ${fmtNum(v.likes)} · 🛍 ${v.products.length}</small></td>
        <td>${v.hidden ? '<span class="role-tag r-hidden">Yashirilgan</span>' : '<span class="role-tag r-ok">Ko\'rinadi</span>'}</td>
        <td class="acts"><button class="icon-btn sm" data-do="edit" title="Tahrirlash" aria-label="Tahrirlash">${I.edit}</button>
          <button class="icon-btn sm" data-do="del" title="O'chirish" aria-label="O'chirish">${I.trash}</button></td>
      </tr>`; }).join("")}</tbody></table></div>` : '<div class="empty"><div class="big">🎬</div><p>Videolar topilmadi</p></div>';
    sel.sync();
  };
  const load = async () => { vids = await api("/api/admin/videos"); state.grid = vids; draw(); };
  const sel = bulkSelect($("#vList"), () => `
      <button type="button" class="btn sm" data-bulk="hide">Yashirish</button>
      <button type="button" class="btn sm" data-bulk="show">Ko'rsatish</button>
      <span class="bulk-sep"></span><select data-bulk-arg="category">${cats.map((c) => `<option value="${esc(c)}">${esc(c)}</option>`).join("")}</select>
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
    <div class="row2">
      <div class="field"><label>Muallif</label><input name="author" maxlength="60" value="${esc(v.author)}"></div>
      <div class="field"><label>Kategoriya</label><select name="category">${state.categories.map((c) => `<option value="${esc(c)}" ${c === v.category ? "selected" : ""}>${esc(c)}</option>`).join("")}</select></div>
    </div>
    <label class="agree"><input type="checkbox" name="hidden" ${v.hidden ? "checked" : ""}> <span>Yashirish — video lentada, qidiruvda va do'kon sahifasida ko'rinmaydi</span></label>
    <div class="form-error"></div>
    <button class="btn btn-primary big" type="submit">Saqlash</button>
  </form>`);
  dlg.querySelector("#veForm").addEventListener("submit", (e) => {
    e.preventDefault();
    const f = e.target;
    const body = { title: f.title.value.trim(), description: f.description.value.trim(), author: f.author.value.trim(),
      category: f.category.value, hidden: f.hidden.checked };
    if (body.title.length < 3) return formError(f, "Video sarlavhasini kiriting");
    withBusy(e.submitter, async () => {
      try { await post(`/api/admin/videos/${v.id}`, body, "PUT"); dlg.close(); toast("Saqlandi"); done(); }
      catch (ex) { formError(f, ex.message); }
    });
  });
}

/* complaints about chat messages */
const REPORT_ACTION = { dismiss: "Rad etildi", delete: "Xabar o'chirildi", block: "Yuboruvchi bloklandi" };
async function adminReports(box) {
  const st = new URLSearchParams(location.search).get("status") || "new";
  const load = async () => {
    const list = await api("/api/admin/reports?status=" + st);
    box.innerHTML = `<div class="chips">${[["new", "Yangi"], ["done", "Ko'rib chiqilgan"], ["all", "Hammasi"]].map(([k, l]) =>
        `<a class="chip ${k === st ? "active" : ""}" href="/admin/reports?status=${k}" data-link>${l}</a>`).join("")}</div>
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
