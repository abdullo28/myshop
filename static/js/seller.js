"use strict";
/* open shop, seller cabinet, add video */

/* ================================================================ shop form (open + settings) */
function translit(s) {
  const map = { "o'": "o", "g'": "g", "sh": "sh", "ch": "ch", "ʻ": "", "'": "", "’": "" };
  return s.toLowerCase().replace(/o'|g'|ʻ|’|'/g, (m) => map[m] ?? "")
    .replace(/[а-яё]/g, (c) => ({ а: "a", б: "b", в: "v", г: "g", д: "d", е: "e", ё: "yo", ж: "j", з: "z", и: "i", й: "y", к: "k", л: "l", м: "m", н: "n", о: "o", п: "p", р: "r", с: "s", т: "t", у: "u", ф: "f", х: "x", ц: "ts", ч: "ch", ш: "sh", щ: "sh", ъ: "", ы: "i", ь: "", э: "e", ю: "yu", я: "ya" }[c] ?? ""))
    .replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 30);
}

function shopFormHtml(sh = {}, creating) {
  return `
    <section class="fsec">
      <h2>Asosiy</h2>
      <div class="logo-row">
        <label class="logo-pick" title="Logotip yuklash">
          <span id="logoPrev">${sh.logo ? `<img src="${esc(sh.logo)}" alt="">` : I.image}</span>
          <input type="file" accept="image/*" id="logoFile" hidden>
        </label>
        <div style="flex:1;display:grid;gap:12px">
          <div class="field"><label>Do'kon nomi *</label><input name="name" maxlength="60" value="${esc(sh.name || "")}" required placeholder="Masalan: Moda Butik"></div>
          ${creating ? `<div class="field"><label>Do'kon manzili *</label>
            <div class="slug-in"><span>myshop.uz/s/</span><input name="slug" maxlength="30" required placeholder="moda-butik"></div>
            <div class="hint">Lotin harflari, raqam va «-». Keyin o'zgartirib bo'lmaydi.</div></div>`
          : `<div class="field"><label>Do'kon manzili</label><div class="slug-in"><span>myshop.uz/s/</span><input value="${esc(sh.slug)}" disabled></div></div>`}
        </div>
      </div>
      <input type="hidden" name="logo" value="${esc(sh.logo || "")}">
      <div class="field"><label>Tavsif</label><textarea name="description" maxlength="1000" placeholder="Nima sotasiz, yetkazib berish shartlari…">${esc(sh.description || "")}</textarea></div>
    </section>
    <section class="fsec">
      <h2>Aloqa</h2>
      <div class="row2">
        <div class="field"><label>Telefon</label><input name="phone" inputmode="tel" value="${esc(sh.phone || "")}" placeholder="+998 90 123 45 67"></div>
        <div class="field"><label>Manzil</label><input name="address" maxlength="200" value="${esc(sh.address || "")}" placeholder="Toshkent, Chilonzor"></div>
      </div>
      <div class="row2">
        <div class="field"><label>Telegram</label><input name="telegram" maxlength="60" value="${esc(sh.telegram || "")}" placeholder="dokon_nomi"></div>
        <div class="field"><label>Instagram</label><input name="instagram" maxlength="60" value="${esc(sh.instagram || "")}" placeholder="dokon_nomi"></div>
      </div>
    </section>`;
}

function bindShopForm(form, onSubmit) {
  const name = form.name, slug = form.slug;
  let slugTouched = false;
  slug?.addEventListener("input", () => { slugTouched = true; slug.value = slug.value.toLowerCase().replace(/[^a-z0-9_-]/g, ""); });
  name.addEventListener("input", () => { if (slug && !slugTouched) slug.value = translit(name.value); });
  $("#logoFile", form).addEventListener("change", async (e) => {
    try {
      const url = await uploadImage(e.target.files[0]);
      form.logo.value = url;
      $("#logoPrev", form).innerHTML = `<img src="${esc(url)}" alt="">`;
    } catch (err) { toast(err.message); }
  });
  form.addEventListener("submit", (e) => {
    e.preventDefault();
    const data = Object.fromEntries(new FormData(form));
    withBusy(form.querySelector("button[type=submit]"), async () => {
      try { await onSubmit(data); formError(form, ""); } catch (err) { formError(form, err.message); }
    });
  });
}

page(/^\/open-shop$/, () => {
  if (state.me.shop) return navigate("/seller", true);
  app.innerHTML = `<div class="form-wrap">
    <h1>Do'kon ochish</h1>
    <p>Do'kon oching, mahsulotlaringizni qo'shing va videolar orqali soting. Buyurtmalar kabinetingizga tushadi.</p>
    <div class="steps"><span>1. Do'kon</span><span>2. Mahsulotlar</span><span>3. Video</span><span>4. Buyurtmalar</span></div>
    <form class="form" id="shopForm" novalidate>
      ${shopFormHtml({}, true)}
      <button type="submit" class="btn btn-primary big">Do'konni ochish</button>
    </form></div>`;
  bindShopForm($("#shopForm"), async (data) => {
    const r = await post("/api/shops", data);
    state.me = r.user;
    toast("Do'kon ochildi! Endi mahsulot qo'shing.");
    navigate("/seller/items");
  });
}, { auth: true });

/* ================================================================ seller cabinet */
const SELLER_TITLES = { "": "Bosh sahifa", orders: "Buyurtmalar", items: "Mahsulotlar", videos: "Videolar", settings: "Do'kon sozlamalari" };
const ACTION_LABEL = { confirmed: "Tasdiqlash", shipping: "Yo'lga chiqarish", delivered: "Yetkazildi", cancelled: "Bekor qilish" };
const SEARCH_IC = '<svg viewBox="0 0 24 24"><circle cx="11" cy="11" r="7" fill="none" stroke="currentColor" stroke-width="2"/><path d="m20 20-4-4" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg>';

function refreshSellerBadge() {
  api("/api/seller/stats").then((s) => {
    state.sellerNew = s.ordersNew;
    $$('[data-badge="orders"]').forEach((b) => { b.textContent = s.ordersNew || ""; b.hidden = !s.ordersNew; });
  }).catch(() => {});
}

page(/^\/seller(?:\/(\w+))?$/, (m, params) => {
  const tab = m[1] || "";
  const sh = state.me.shop;
  app.innerHTML = `<div class="page cabinet seller">
    <nav class="ptabs mtabs">${SELLER_NAV.map((n) => `<a href="${n.path}" data-link class="${n.path === location.pathname ? "active" : ""}">${icon(n.icon, 18)} ${n.label}${n.badge ? `<b class="tab-badge" data-badge="orders" hidden></b>` : ""}</a>`).join("")}</nav>
    <div class="sp-head"><h1>${SELLER_TITLES[tab] ?? SELLER_TITLES[""]}</h1><div class="sp-acts" id="spActs"></div></div>
    ${sh.status !== "active" ? '<div class="form-error show">Do\'koningiz administrator tomonidan bloklangan. Xaridorlar uni ko\'rmaydi.</div>' : ""}
    <div id="cabBody"></div>
  </div>`;
  ({ "": sellerOverview, orders: sellerOrders, items: sellerItems, videos: sellerVideos, settings: sellerSettings }[tab] || sellerOverview)($("#cabBody"), params);
  refreshSellerBadge();
}, { auth: true, role: "seller" });

const videoBtn = () => `<a class="btn btn-primary" href="/add" data-link>${icon("plus", 18)} Video qo'shish</a>`;

async function sellerOverview(box) {
  $("#spActs").innerHTML = videoBtn();
  const s = await api("/api/seller/stats");
  box.innerHTML = `
    <div class="stats">
      <a class="stat accent" href="/seller/orders?status=new" data-link><small>Yangi buyurtmalar</small><b>${s.ordersNew}</b></a>
      <a class="stat" href="/seller/orders" data-link><small>Jarayonda</small><b>${s.ordersActive}</b></a>
      <div class="stat"><small>Yetkazilgan</small><b>${s.ordersDone}</b></div>
      <div class="stat"><small>Daromad (yetkazilgan)</small><b>${fmtPrice(s.revenue)}</b></div>
      <a class="stat" href="/seller/items" data-link><small>Mahsulotlar</small><b>${s.items}</b></a>
      <div class="stat"><small>Obunachilar</small><b>${fmtNum(s.shop.subscribers)}</b></div>
      <a class="stat" href="/seller/videos" data-link><small>Videolar</small><b>${s.videos}</b></a>
      <div class="stat"><small>Video ko'rishlar</small><b>${fmtNum(s.views)}</b></div>
    </div>
    ${s.lowStock ? `<div class="notice">${icon("box", 18)} ${s.lowStock} ta mahsulot omborda 3 donadan kam qoldi. <a href="/seller/items?tab=low" data-link>Ko'rish</a></div>` : ""}
    <section class="fsec howto">
      <h2>Qanday ishlaydi?</h2>
      <ol>
        <li><a href="/seller/items" data-link>Mahsulot qo'shing</a> — rasm, narx, SKU, ombordagi soni.</li>
        <li><a href="/add" data-link>Video qo'shing</a> — Instagram Reels yoki YouTube Shorts havolasi va unga mahsulotlaringizni belgilang.</li>
        <li>Xaridor videoni ko'rib, savatga qo'shadi va buyurtma beradi.</li>
        <li>Buyurtma «Buyurtmalar» bo'limiga tushadi: xaridor ismi, telefoni, manzili, yetkazish sanasi va vaqti.
          ${state.me.hasTelegram ? "Telegram'ga ham xabar keladi." : "Telegram orqali kirsangiz, yangi buyurtma haqida botdan xabar olasiz."}</li>
        <li>Statusni o'zgartiring: Tasdiqlash → Yo'lga chiqarish → Yetkazildi.</li>
      </ol>
    </section>`;
}

/* small helpers for Uzum-style tabs and search */
function utabsHtml(tabs, current) {
  return tabs.map(([k, l, n]) => `<button type="button" class="utab ${k === current ? "active" : ""}" data-tab="${k}">${esc(l)} <i>${n}</i></button>`).join("");
}
function setQuery(key, val) {
  const u = new URL(location.href);
  if (val) u.searchParams.set(key, val); else u.searchParams.delete(key);
  history.replaceState({}, "", u.pathname + u.search);
}
const sthumb = (src, cls = "timg") => `<span class="${cls}">${src ? `<img src="${esc(src)}" alt="" referrerpolicy="no-referrer" loading="lazy">` : I.image}</span>`;

/* ---------- orders */
const ORDER_TABS = ["new", "confirmed", "shipping", "delivered", "cancelled"];
const ORDER_EMPTY = {
  new: "Yangi buyurtmalar hozircha yo'q", confirmed: "Tasdiqlangan buyurtmalar hozircha yo'q",
  shipping: "Yetkazilayotgan buyurtmalar yo'q", delivered: "Yetkazilgan buyurtmalar yo'q",
  cancelled: "Bekor qilingan buyurtmalar yo'q", "": "Hali buyurtmalar yo'q",
};

async function sellerOrders(box, params) {
  let status = params.get("status") || "";
  let q = "";
  let orders = [];
  box.innerHTML = `<div class="utabs" id="stTabs"></div>
    <div class="panel">
      <div class="panel-bar"><label class="psearch">${SEARCH_IC}<input id="oq" type="search" placeholder="Buyurtma raqami, mahsulot nomi, SKU, xaridor yoki telefon"></label></div>
      <div id="soList"><div class="skeleton" style="height:160px;margin:16px;border-radius:14px"></div></div>
    </div>`;

  const match = (o) => {
    if (!q) return true;
    const hay = [o.id, o.customer.name, o.customer.phone, o.customer.phone.replace(/\D/g, ""),
      ...o.items.flatMap((i) => [i.title, i.sku])].join(" ").toLowerCase();
    return q.split(/\s+/).every((w) => hay.includes(w));
  };
  const draw = () => {
    const counts = {};
    orders.forEach((o) => { counts[o.status] = (counts[o.status] || 0) + 1; });
    $("#stTabs").innerHTML = utabsHtml([["", "Hammasi", orders.length], ...ORDER_TABS.map((k) => [k, state.config.statuses[k], counts[k] || 0])], status);
    const list = orders.filter((o) => (!status || o.status === status) && match(o));
    $("#soList").innerHTML = list.length ? `<div class="tbl-wrap flat"><table class="tbl otbl">
      <thead><tr><th>Buyurtma</th><th>Mahsulot</th><th>Soni</th><th>Summa</th><th>Xaridor</th><th>Yetkazish</th><th>Status</th><th></th></tr></thead>
      <tbody>${list.map(orderRowHtml).join("")}</tbody></table></div>`
      : `<div class="uempty">${q ? "Hech narsa topilmadi" : ORDER_EMPTY[status]}</div>`;
  };
  const load = async () => {
    const r = await api("/api/seller/orders");
    orders = r.orders;
    draw();
  };
  await load();

  $("#stTabs").addEventListener("click", (e) => {
    const b = e.target.closest("[data-tab]");
    if (!b) return;
    status = b.dataset.tab;
    setQuery("status", status);
    draw();
  });
  let t;
  $("#oq").addEventListener("input", (e) => { clearTimeout(t); t = setTimeout(() => { q = e.target.value.trim().toLowerCase(); draw(); }, 150); });
  $("#soList").addEventListener("click", (e) => {
    if (e.target.closest("a")) return;
    const tr = e.target.closest("tr[data-id]");
    if (!tr) return;
    const o = orders.find((x) => x.id === Number(tr.dataset.id));
    if (o) orderDrawer(o, async () => { await load(); refreshSellerBadge(); });
  });
}

function orderRowHtml(o) {
  const shown = o.items.slice(0, 2);
  const more = o.items.length - shown.length;
  return `<tr data-id="${o.id}" class="${o.status === "new" ? "fresh" : ""}">
    <td><b class="onum">№ ${o.id}</b><small>${fmtDate(o.createdAt)}</small></td>
    <td class="oprods">${shown.map((i) => `<div class="oprod">${sthumb(i.image)}
        <div><span class="tname">${esc(i.title)}</span><small>SKU: ${esc(i.sku || "—")}</small></div></div>`).join("")}
      ${more > 0 ? `<small class="more">+ yana ${more} ta mahsulot</small>` : ""}</td>
    <td>${o.items.reduce((a, i) => a + i.qty, 0)} dona</td>
    <td><b>${fmtPrice(o.total)}</b></td>
    <td>${esc(o.customer.name)}<small>${esc(o.customer.phone)}</small></td>
    <td>${fmtDay(o.deliveryDate)}<small>${esc(o.deliveryTime)} · ${esc(o.customer.region)}</small></td>
    <td>${statusBadge(o)}</td>
    <td class="chev">›</td>
  </tr>`;
}

function orderDrawer(order, onChange) {
  const d = modal(`<div class="drawer-body" id="drBody"></div>`, { drawer: true });
  const body = $("#drBody", d);
  const render = (o) => {
    const tel = o.customer.phone.replace(/\s/g, "");
    const qty = o.items.reduce((a, i) => a + i.qty, 0);
    body.innerHTML = `
      <header class="dr-head">
        <h2>Buyurtma № ${o.id}</h2>
        <div class="dr-meta">${statusBadge(o)}<small>${fmtDate(o.createdAt)}</small></div>
      </header>
      ${o.next.length ? `<div class="dr-acts">${o.next.map((st) => `<button class="btn ${st === "cancelled" ? "danger" : "btn-primary"}" data-st="${st}">${ACTION_LABEL[st]}</button>`).join("")}</div>` : ""}

      <section class="dr-sec">
        <h3>Mahsulotlar <span>${qty} dona</span></h3>
        ${o.items.map((i) => `<div class="dr-item">${sthumb(i.image)}
          <div class="dr-item-t">${i.itemId ? `<a href="/p/${i.itemId}" target="_blank" class="tname">${esc(i.title)}</a>` : `<span class="tname">${esc(i.title)}</span>`}
            <small>SKU: ${esc(i.sku || "—")}${i.itemId ? ` · ID ${i.itemId}` : ""}</small>
            <small>${i.qty} × ${fmtPrice(i.price)}</small></div>
          <b>${fmtPrice(i.price * i.qty)}</b></div>`).join("")}
        <div class="dr-total"><span>Jami</span><b>${fmtPrice(o.total)}</b></div>
        <small class="muted">To'lov — qabul qilganda (naqd yoki karta)</small>
      </section>

      <section class="dr-sec">
        <h3>Xaridor</h3>
        <dl class="dr-dl">
          <dt>Ism</dt><dd>${esc(o.customer.name)}</dd>
          <dt>Telefon</dt><dd><a href="tel:${esc(tel)}">${esc(o.customer.phone)}</a>
            <button class="icon-btn sm" data-copy="${esc(o.customer.phone)}" title="Nusxalash">${I.link}</button></dd>
        </dl>
        <a class="btn sm" href="tel:${esc(tel)}">${icon("phone", 16)} Qo'ng'iroq qilish</a>
      </section>

      <section class="dr-sec">
        <h3>Yetkazib berish</h3>
        <dl class="dr-dl">
          <dt>Viloyat</dt><dd>${esc(o.customer.region)}</dd>
          <dt>Manzil</dt><dd>${esc(o.customer.address)}</dd>
          <dt>Sana</dt><dd>${fmtDay(o.deliveryDate)}</dd>
          <dt>Vaqt</dt><dd>${esc(o.deliveryTime)}</dd>
        </dl>
      </section>

      ${o.comment ? `<section class="dr-sec"><h3>Xaridor izohi</h3><div class="note">💬 ${esc(o.comment)}</div></section>` : ""}

      <section class="dr-sec"><h3>Tarix</h3>${timelineHtml(o)}</section>`;
  };
  render(order);
  body.addEventListener("click", async (e) => {
    const c = e.target.closest("[data-copy]");
    if (c) return copyText(c.dataset.copy);
    const b = e.target.closest("[data-st]");
    if (!b) return;
    let note = "";
    if (b.dataset.st === "cancelled") {
      note = prompt("Bekor qilish sababi (xaridor ko'radi):", "");
      if (note === null) return;
    }
    withBusy(b, async () => {
      try {
        const o = await post(`/api/seller/orders/${order.id}/status`, { status: b.dataset.st, note });
        toast("Status: " + o.statusLabel);
        render(o);
        onChange();
      } catch (err) { toast(err.message); }
    });
  });
}

/* ---------- items */
const ITEM_TABS = [
  ["", "Barcha mahsulotlar", () => true],
  ["sale", "Sotuvda", (it) => it.active && it.stock > 0],
  ["low", "Tugayapti", (it) => it.active && it.stock > 0 && it.stock <= 3],
  ["out", "Tugagan", (it) => it.stock === 0],
  ["hidden", "Sotuvda emas", (it) => !it.active],
];

function itemStatus(it) {
  if (!it.active) return '<span class="status st-cancelled">Sotuvda emas</span>';
  if (it.stock === 0) return '<span class="status st-shipping">Tugagan</span>';
  return '<span class="status st-delivered">Sotuvda</span>';
}

async function sellerItems(box, params) {
  $("#spActs").innerHTML = `<button class="btn btn-primary" id="newItem">${icon("plus", 18)} Mahsulot qo'shish</button>`;
  let tab = params.get("tab") || "";
  let q = "";
  let items = [];
  box.innerHTML = `<div class="utabs" id="itTabs"></div>
    <div class="panel">
      <div class="panel-bar"><label class="psearch">${SEARCH_IC}<input id="iq" type="search" placeholder="Nomi, SKU yoki ID bo'yicha qidirish"></label></div>
      <div id="itemList"><div class="skeleton" style="height:160px;margin:16px;border-radius:14px"></div></div>
    </div>`;
  const draw = () => {
    $("#itTabs").innerHTML = utabsHtml(ITEM_TABS.map(([k, l, f]) => [k, l, items.filter(f).length]), tab);
    const f = (ITEM_TABS.find((x) => x[0] === tab) || ITEM_TABS[0])[2];
    const list = items.filter(f).filter((it) => !q || `${it.id} ${it.title} ${it.sku}`.toLowerCase().includes(q));
    $("#itemList").innerHTML = list.length ? `<div class="tbl-wrap flat"><table class="tbl">
      <thead><tr><th>Mahsulot</th><th>Narx</th><th>Status</th><th>Omborda, dona</th><th>Sotilgan</th><th></th></tr></thead>
      <tbody>${list.map((it) => `<tr data-id="${it.id}">
        <td><div class="oprod">${sthumb(it.images[0])}<div>
          <a href="/p/${it.id}" data-link class="tname">${esc(it.title)}</a>
          <small>ID ${it.id} · SKU ${esc(it.sku || "—")}</small></div></div></td>
        <td class="nowrap"><b>${fmtPrice(it.price)}</b>${it.oldPrice ? `<s class="sub-s">${fmtMoney(it.oldPrice)}</s>` : ""}</td>
        <td>${itemStatus(it)}</td>
        <td class="${it.stock <= 3 ? "low" : ""}">${it.stock}</td>
        <td>${it.sold}</td>
        <td class="acts">
          <button class="icon-btn" data-do="link" title="Havolani nusxalash">${I.link}</button>
          <button class="icon-btn" data-do="edit" title="Tahrirlash">${I.edit}</button>
          <button class="icon-btn" data-do="del" title="O'chirish">${I.trash}</button>
        </td></tr>`).join("")}</tbody></table></div>`
      : items.length ? `<div class="uempty">${q ? "Hech narsa topilmadi" : "Bu bo'limda mahsulot yo'q"}</div>`
      : '<div class="uempty"><div class="big">📦</div>Hali mahsulot yo\'q. Birinchi mahsulotingizni qo\'shing — keyin uni videoga biriktirasiz.</div>';
  };
  const load = async () => { items = await api("/api/seller/items"); draw(); };
  await load();
  $("#newItem").addEventListener("click", () => itemEditor(null, load));
  $("#itTabs").addEventListener("click", (e) => {
    const b = e.target.closest("[data-tab]");
    if (!b) return;
    tab = b.dataset.tab;
    setQuery("tab", tab);
    draw();
  });
  $("#iq").addEventListener("input", (e) => { q = e.target.value.trim().toLowerCase(); draw(); });
  $("#itemList").addEventListener("click", async (e) => {
    const b = e.target.closest("[data-do]");
    if (!b) return;
    const id = Number(b.closest("tr").dataset.id);
    const it = items.find((x) => x.id === id);
    if (b.dataset.do === "link") copyText(`${location.origin}/p/${id}`);
    if (b.dataset.do === "edit") itemEditor(it, load);
    if (b.dataset.do === "del") {
      if (!confirm(`«${it.title}» o'chirilsinmi? Videolardagi havolalari ham olib tashlanadi.`)) return;
      try { await api(`/api/seller/items/${id}`, { method: "DELETE" }); toast("O'chirildi"); load(); }
      catch (err) { toast(err.message); }
    }
  });
}

function itemEditor(it, onSaved) {
  const images = [...(it?.images || [])];
  const d = modal(`<h2>${it ? "Mahsulotni tahrirlash" : "Yangi mahsulot"}</h2>
    <form class="form" id="itemForm" novalidate>
      <div class="field"><label>Nomi *</label><input name="title" maxlength="120" value="${esc(it?.title || "")}" required placeholder="Ayollar uchun palasso shim"></div>
      <div class="row2">
        <div class="field"><label>SKU (artikul)</label><input name="sku" maxlength="40" value="${esc(it?.sku || "")}" placeholder="Masalan: SHIM-QORA-M" style="text-transform:uppercase">
          <div class="hint">Bo'sh qolsa avtomatik beriladi</div></div>
        <div class="field"><label>Omborda (dona) *</label><input name="stock" inputmode="numeric" value="${it?.stock ?? 10}"></div>
      </div>
      <div class="row2">
        <div class="field"><label>Narx (so'm) *</label><input name="price" class="money" inputmode="numeric" value="${it ? fmtMoney(it.price) : ""}" placeholder="289 000"></div>
        <div class="field"><label>Eski narx</label><input name="oldPrice" class="money" inputmode="numeric" value="${it?.oldPrice ? fmtMoney(it.oldPrice) : ""}" placeholder="450 000"></div>
      </div>
      <div class="field"><label>Rasmlar (8 tagacha)</label>
        <div class="imgs" id="imgs"></div>
        <div class="img-add">
          <label class="btn sm">${icon("image", 16)} Yuklash<input type="file" accept="image/*" multiple hidden id="imgFiles"></label>
          <input id="imgUrl" placeholder="yoki rasm havolasi https://…" style="flex:1">
          <button type="button" class="btn sm" id="imgUrlAdd">Qo'shish</button>
        </div>
      </div>
      <div class="field"><label>Tavsif</label><textarea name="description" maxlength="3000" placeholder="O'lchamlar, material, rang…">${esc(it?.description || "")}</textarea></div>
      <label class="switch"><input type="checkbox" name="active" ${it?.active === false ? "" : "checked"}><span></span> Sotuvda (xaridorlarga ko'rinadi)</label>
      <button type="submit" class="btn btn-primary big">Saqlash</button>
    </form>`, { wide: true });
  const f = $("#itemForm", d);
  const drawImgs = () => {
    $("#imgs", d).innerHTML = images.map((u, i) => `<span class="imgbox"><img src="${esc(u)}" alt="" referrerpolicy="no-referrer"><button type="button" data-rm="${i}">✕</button>${i === 0 ? "<em>Asosiy</em>" : ""}</span>`).join("")
      || '<span class="hint">Rasm qo\'shilmagan</span>';
  };
  drawImgs();
  $("#imgs", d).addEventListener("click", (e) => { const b = e.target.closest("[data-rm]"); if (b) { images.splice(Number(b.dataset.rm), 1); drawImgs(); } });
  $("#imgFiles", d).addEventListener("change", async (e) => {
    for (const file of [...e.target.files].slice(0, 8 - images.length)) {
      try { images.push(await uploadImage(file)); drawImgs(); } catch (err) { toast(err.message); }
    }
    e.target.value = "";
  });
  $("#imgUrlAdd", d).addEventListener("click", () => {
    const u = $("#imgUrl", d).value.trim();
    if (!/^https?:\/\/\S+$/i.test(u)) return toast("Havola https:// bilan boshlansin");
    if (images.length >= 8) return toast("Ko'pi bilan 8 ta rasm");
    images.push(u); $("#imgUrl", d).value = ""; drawImgs();
  });
  f.addEventListener("input", (e) => {
    if (e.target.classList.contains("money")) {
      const dg = e.target.value.replace(/\D/g, "").slice(0, 11);
      e.target.value = dg ? fmtMoney(Number(dg)) : "";
    }
  });
  f.addEventListener("submit", (e) => {
    e.preventDefault();
    const body = {
      title: f.title.value, sku: f.sku.value.trim(), price: f.price.value.replace(/\D/g, ""), oldPrice: f.oldPrice.value.replace(/\D/g, ""),
      stock: f.stock.value.replace(/\D/g, ""), description: f.description.value, images, active: f.active.checked,
    };
    withBusy(f.querySelector("button[type=submit]"), async () => {
      try {
        await post(it ? `/api/seller/items/${it.id}` : "/api/seller/items", body, it ? "PUT" : "POST");
        toast(it ? "Saqlandi" : "Mahsulot qo'shildi");
        d.close();
        onSaved();
      } catch (err) { formError(f, err.message); }
    });
  });
}

/* ---------- videos */
async function sellerVideos(box) {
  $("#spActs").innerHTML = videoBtn();
  const draw = async () => {
    const vids = await api("/api/seller/videos");
    state.grid = vids;
    box.innerHTML = vids.length ? `<div class="grid">${vids.map((v) => `<div class="card-wrap">${cardHtml(v)}
        <button class="icon-btn del-video" data-vid="${v.id}" title="O'chirish">${I.trash}</button></div>`).join("")}</div>`
      : `<div class="empty"><div class="big">🎬</div><p>Hali video yo'q.</p><a class="btn btn-primary" href="/add" data-link>Video qo'shish</a></div>`;
  };
  await draw();
  box.addEventListener("click", async (e) => {
    const b = e.target.closest(".del-video");
    if (!b || !confirm("Video o'chirilsinmi?")) return;
    try { await api(`/api/videos/${b.dataset.vid}`, { method: "DELETE" }); toast("Video o'chirildi"); draw(); }
    catch (err) { toast(err.message); }
  });
}

/* ---------- settings */
async function sellerSettings(box) {
  const d = await api("/api/shops/" + state.me.shop.slug);
  box.innerHTML = `<form class="form" id="shopForm" novalidate style="max-width:760px">${shopFormHtml(d.shop, false)}
    <button type="submit" class="btn btn-primary big">Saqlash</button></form>`;
  bindShopForm($("#shopForm"), async (data) => {
    const sh = await post("/api/seller/shop", data, "PUT");
    state.me.shop = { ...state.me.shop, name: sh.name, logo: sh.logo };
    renderChrome();
    toast("Saqlandi");
  });
}

/* ================================================================ add video */
page(/^\/add$/, async () => {
  const cats = state.categories;
  const myItems = state.me.shop ? await api("/api/seller/items").catch(() => []) : [];
  app.innerHTML = `
  <div class="form-wrap">
    <h1>Video qo'shish</h1>
    <p>Instagram Reels yoki YouTube Shorts havolasini qo'ying va videodagi mahsulotlarni ko'rsating.</p>
    <form class="form" id="addForm" novalidate>
      <section class="fsec">
        <h2>Video</h2>
        <div class="field">
          <label for="videoUrl">Video havolasi *</label>
          <input id="videoUrl" name="videoUrl" type="url" required placeholder="https://www.instagram.com/reel/… yoki https://youtube.com/shorts/…">
          <div class="preview" id="preview"></div>
        </div>
        <div class="field"><label for="title">Video sarlavhasi *</label>
          <input id="title" name="title" maxlength="120" required placeholder="Masalan: Yangi yil uchun kechki obrazlar"></div>
        <div class="row2">
          <div class="field"><label>Muallif</label><input name="author" maxlength="60" value="${esc(state.me.shop?.name || state.me.name)}"></div>
          <div class="field"><label>Kategoriya</label><select name="category">${cats.map((c) => `<option value="${esc(c)}">${esc(c)}</option>`).join("")}</select></div>
        </div>
        <div class="field"><label>Tavsif</label><textarea name="description" maxlength="1000" placeholder="O'lchamlar, rang, yetkazib berish…"></textarea></div>
      </section>

      <section class="fsec">
        <h2>Tashqi havolalar <span class="hint">Uzum Market · Instagram · Telegram · Sayt</span></h2>
        <div id="prodList" style="display:grid;gap:12px"></div>
        <button type="button" class="btn" id="addProd">＋ Havola qo'shish</button>
      </section>

      ${state.me.shop ? `<section class="fsec">
        <h2>myshop.uz mahsulotlarim <span class="hint">xaridorlar shu yerda buyurtma beradi</span></h2>
        ${myItems.length ? `<div class="pick-bar">
            <label class="psearch">${SEARCH_IC}<input id="pickQ" type="search" placeholder="Nomi, SKU yoki ID bo'yicha qidirish"></label>
            <span class="pick-count" id="pickCount"></span>
          </div>
          <div class="pick-list" id="pickList"></div>
          <div class="pager" id="pickPager"></div>`
          : `<div class="notice">Hali mahsulot yo'q. <a href="/seller/items" data-link>Mahsulot qo'shing</a>, keyin videoga biriktirasiz.</div>`}
      </section>` : `<div class="notice">${icon("store", 18)} Xaridorlar sizdan to'g'ridan-to'g'ri buyurtma berishi uchun <a href="/open-shop" data-link>do'kon oching</a>.</div>`}

      <div class="form-error" id="formError"></div>
      <button class="btn btn-primary big" type="submit" id="submitBtn">Joylashtirish</button>
    </form>
  </div>`;

  /* myshop products picker: search + 10 per page; selection survives paging and search */
  const PICK_PER = 10;
  const picked = new Set();
  let pickQ = "", pickPage = 0;
  const drawPick = () => {
    if (!$("#pickList")) return;
    const found = myItems.filter((it) => !pickQ || `${it.id} ${it.title} ${it.sku}`.toLowerCase().includes(pickQ));
    const pages = Math.max(1, Math.ceil(found.length / PICK_PER));
    pickPage = Math.min(pickPage, pages - 1);
    const slice = found.slice(pickPage * PICK_PER, (pickPage + 1) * PICK_PER);
    $("#pickList").innerHTML = slice.length ? slice.map((it) => `<label class="pick ${it.active ? "" : "off"}">
        <input type="checkbox" value="${it.id}" ${picked.has(it.id) ? "checked" : ""} ${it.active ? "" : "disabled"}>
        <span class="timg">${it.images[0] ? `<img src="${esc(it.images[0])}" alt="" referrerpolicy="no-referrer">` : I.image}</span>
        <span class="pick-t"><b>${esc(it.title)}</b><small>${fmtPrice(it.price)} · ${it.active ? it.stock + " dona" : "yashirin"}</small><small>SKU ${esc(it.sku || "—")}</small></span>
      </label>`).join("") : '<div class="hint">Hech narsa topilmadi</div>';
    $("#pickCount").textContent = picked.size ? `Tanlandi: ${picked.size}` : "";
    $("#pickPager").innerHTML = pages > 1 ? `<button type="button" class="icon-btn" data-pg="-1" aria-label="Oldingi" ${pickPage ? "" : "disabled"}>‹</button>
      <span>${pickPage + 1} / ${pages}</span>
      <button type="button" class="icon-btn" data-pg="1" aria-label="Keyingi" ${pickPage < pages - 1 ? "" : "disabled"}>›</button>` : "";
  };
  if ($("#pickList")) {
    drawPick();
    $("#pickQ").addEventListener("input", (e) => { pickQ = e.target.value.trim().toLowerCase(); pickPage = 0; drawPick(); });
    $("#pickQ").addEventListener("keydown", (e) => { if (e.key === "Enter") e.preventDefault(); });
    $("#pickList").addEventListener("change", (e) => {
      const id = Number(e.target.value);
      if (e.target.checked) picked.add(id); else picked.delete(id);
      $("#pickCount").textContent = picked.size ? `Tanlandi: ${picked.size}` : "";
    });
    $("#pickPager").addEventListener("click", (e) => {
      const b = e.target.closest("[data-pg]");
      if (b) { pickPage += Number(b.dataset.pg); drawPick(); }
    });
  }

  const list = $("#prodList");
  const renumber = () => $$(".pcard", list).forEach((c, i) => { c.querySelector(".num").textContent = `${i + 1}-havola`; });
  const addProd = () => {
    if (list.children.length >= 12) return toast("Ko'pi bilan 12 ta");
    list.insertAdjacentHTML("beforeend", `<div class="pcard">
      <div class="pcard-head"><span class="dot">${I.website}</span><b class="num"></b>
        <button type="button" class="rm" aria-label="O'chirish">✕</button></div>
      <div class="field"><label>Havola</label>
        <input class="p-url" type="url" placeholder="https://uzum.uz/uz/product/…  ·  t.me/dokon  ·  instagram.com/dokon"></div>
      <div class="row2">
        <div class="field"><label>Mahsulot nomi</label><input class="p-title" maxlength="120" placeholder="Palasso shim, beli rezinkali"></div>
        <div class="field"><label>Do'kon nomi</label><input class="p-shop" maxlength="60" placeholder="Avtomatik aniqlanadi"></div>
      </div>
      <div class="row3">
        <div class="field"><label>Narx (so'm)</label><input class="p-price money" inputmode="numeric" placeholder="289 000"></div>
        <div class="field"><label>Eski narx</label><input class="p-old money" inputmode="numeric" placeholder="450 000"></div>
        <div class="field"><label>Rasm havolasi</label><input class="p-image" type="url" placeholder="https://…jpg"></div>
      </div>
    </div>`);
    renumber();
  };
  if (!state.me.shop || !myItems.length) addProd();
  $("#addProd").addEventListener("click", addProd);
  list.addEventListener("click", (e) => {
    if (!e.target.closest(".rm")) return;
    e.target.closest(".pcard").remove();
    renumber();
  });
  list.addEventListener("input", (e) => {
    if (e.target.classList.contains("money")) {
      const dg = e.target.value.replace(/\D/g, "").slice(0, 11);
      e.target.value = dg ? fmtMoney(Number(dg)) : "";
    }
    if (e.target.classList.contains("p-url")) {
      const card = e.target.closest(".pcard");
      const val = e.target.value.trim();
      const kind = val ? detectKind(val) : "website";
      const dot = card.querySelector(".dot");
      dot.className = "dot kind-" + kind;
      dot.innerHTML = I[kind];
      card.querySelector(".p-shop").placeholder = (val && shopFromUrl(val)) || "Avtomatik aniqlanadi";
    }
  });

  const preview = $("#preview");
  $("#videoUrl").addEventListener("input", (e) => {
    const val = e.target.value.trim();
    if (!val) { preview.className = "preview"; return; }
    const p = parseVideo(val);
    if (!p) {
      preview.className = "preview show bad";
      preview.textContent = "Faqat YouTube Shorts yoki Instagram Reels havolasi qabul qilinadi";
      return;
    }
    preview.className = "preview show";
    preview.innerHTML = p.source === "youtube"
      ? `<img src="https://i.ytimg.com/vi/${esc(p.id)}/hqdefault.jpg" alt=""> <span>✓ YouTube Shorts aniqlandi</span>`
      : `<span>✓ Instagram Reels aniqlandi</span>`;
  });

  $("#addForm").addEventListener("submit", async (e) => {
    e.preventDefault();
    const f = e.target;
    const err = $("#formError");
    const fail = (m) => { err.textContent = m; err.className = "form-error show"; err.scrollIntoView({ block: "center", behavior: "smooth" }); };
    const products = [
      ...[...picked].map((id) => ({ itemId: id })),
      ...$$(".pcard", list).map((c) => {
        const url = c.querySelector(".p-url").value.trim();
        return {
          url, title: c.querySelector(".p-title").value.trim(),
          shop: c.querySelector(".p-shop").value.trim() || shopFromUrl(url),
          price: c.querySelector(".p-price").value.replace(/\D/g, ""),
          oldPrice: c.querySelector(".p-old").value.replace(/\D/g, ""),
          image: c.querySelector(".p-image").value.trim(),
        };
      }).filter((p) => p.url),
    ];
    const payload = {
      videoUrl: f.videoUrl.value.trim(), title: f.title.value.trim(), category: f.category.value,
      description: f.description.value.trim(), author: f.author.value.trim(), products,
    };
    if (!parseVideo(payload.videoUrl)) return fail("Video havolasi YouTube Shorts yoki Instagram Reels bo'lishi kerak");
    if (payload.title.length < 3) return fail("Video sarlavhasini kiriting");
    if (!products.length) return fail("Kamida bitta mahsulotni belgilang yoki havola qo'shing");
    withBusy($("#submitBtn"), async () => {
      try {
        const v = await post("/api/videos", payload);
        toast("Video joylashtirildi!");
        state.feed = []; state.grid = [];
        navigate("/v/" + v.id);
      } catch (ex) { fail(ex.message); }
    });
  });
}, { auth: true });
