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
            <div class="hint">Lotin harflari, raqam va «-». Keyin o'zgartirib bo'lmaydi.</div>
            <div class="slug-msg" id="slugMsg" hidden></div></div>`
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
  /* live check: "Bu manzil band" right while typing (debounced, ignores stale answers) */
  const msg = $("#slugMsg", form);
  let checkTimer, checkSeq = 0;
  const checkSlug = () => {
    clearTimeout(checkTimer);
    const v = slug.value.trim();
    if (!v) { msg.hidden = true; slug.closest(".slug-in").classList.remove("bad", "good"); return; }
    checkTimer = setTimeout(async () => {
      const seq = ++checkSeq;
      let r;
      try { r = await api("/api/slug-check?slug=" + encodeURIComponent(v)); } catch { return; }
      if (seq !== checkSeq || slug.value.trim() !== v) return;
      msg.hidden = false;
      msg.className = "slug-msg " + (r.ok ? "good" : "bad");
      msg.textContent = r.ok ? "Manzil bo'sh ✓" : r.error;
      slug.closest(".slug-in").classList.toggle("bad", !r.ok);
      slug.closest(".slug-in").classList.toggle("good", r.ok);
    }, 350);
  };
  slug?.addEventListener("input", () => { slugTouched = true; slug.value = slug.value.toLowerCase().replace(/[^a-z0-9_-]/g, ""); checkSlug(); });
  name.addEventListener("input", () => { if (slug && !slugTouched) { slug.value = translit(name.value); checkSlug(); } });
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
    <p>${classifieds() ? "Do'kon oching, mahsulotlaringizni qo'shing va videolar orqali soting. Xaridorlar chat yoki telefon orqali bog'lanadi, ular CRM'ingizga tushadi."
      : "Do'kon oching, mahsulotlaringizni qo'shing va videolar orqali soting. Buyurtmalar kabinetingizga tushadi."}</p>
    <div class="steps"><span>1. Do'kon</span><span>2. Mahsulotlar</span><span>3. Video</span><span>${classifieds() ? "4. Mijozlar" : "4. Buyurtmalar"}</span></div>
    <form class="form" id="shopForm" novalidate>
      ${shopFormHtml({}, true)}
      <label class="agree"><input type="checkbox" name="agree" required> <span>Men <a href="/terms" target="_blank">Foydalanuvchi shartnomasi</a> va
        <a href="/privacy" target="_blank">Maxfiylik siyosati</a> bilan tanishdim va roziman. Mahsulotlarim, narxlar va savdo uchun o'zim javob beraman.</span></label>
      <button type="submit" class="btn btn-primary big">Do'konni ochish</button>
    </form></div>`;
  bindShopForm($("#shopForm"), async (data) => {
    if (!data.agree) throw new Error("Shartnomaga rozilik belgisini qo'ying");
    const r = await post("/api/shops", data);
    state.me = r.user;
    toast("Do'kon ochildi! Endi mahsulot qo'shing.");
    navigate("/seller/items");
  });
}, { auth: true });

/* ================================================================ seller cabinet */
const SELLER_TITLES = { "": "Bosh sahifa", crm: "Mijozlar (CRM)", orders: "Buyurtmalar", chats: "Xabarlar", items: "Mahsulotlar", videos: "Videolar", settings: "Do'kon sozlamalari", staff: "Xodimlar", pos: "Kassa", stock: "Ombor", finance: "Moliya", verify: "Do'konni tasdiqlash" };
const ACTION_LABEL = { confirmed: "Tasdiqlash", shipping: "Yo'lga chiqarish", delivered: "Yetkazildi", cancelled: "Bekor qilish" };
const SEARCH_IC = '<svg viewBox="0 0 24 24"><circle cx="11" cy="11" r="7" fill="none" stroke="currentColor" stroke-width="2"/><path d="m20 20-4-4" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg>';

function refreshSellerBadge() {
  api("/api/seller/stats").then((s) => {
    state.sellerNew = classifieds() ? s.leadsNew + (s.crmOverdue || 0) : s.ordersNew;
    paintUnread();
  }).catch(() => {});
}

page(/^\/seller(?:\/(\w+))?$/, (m, params) => {
  const tab = m[1] || "";
  if (!memberMay(tab ? "/seller/" + tab : "/seller")) return navigate(classifieds() ? "/seller/crm" : "/seller/orders", true);
  const sh = state.me.shop;
  const here = location.pathname;
  const retail = RETAIL_TABS.filter((t) => memberMay(t.path));
  const inRetail = retail.length > 1 && retail.some((t) => t.path === here);
  app.innerHTML = `<div class="page cabinet seller">
    <nav class="ptabs mtabs">${sellerNav().map((n) => `<a href="${n.path}" data-link class="${n.path === here || n.also?.includes(here) ? "active" : ""}">${icon(n.icon, 18)} ${n.label}${n.badge ? `<b class="tab-badge" data-badge="${n.badge}" hidden></b>` : ""}</a>`).join("")}</nav>
    <div class="sp-head"><h1>${inRetail ? "Savdo va ombor" : SELLER_TITLES[tab] ?? SELLER_TITLES[""]}</h1><div class="sp-acts" id="spActs"></div></div>
    ${inRetail ? `<nav class="ptabs rt-group">${retail.map((t) => `<a href="${t.path}" data-link class="${t.path === here ? "active" : ""}">${icon(t.icon, 18)} ${t.label}</a>`).join("")}</nav>` : ""}
    ${sh.status !== "active" ? '<div class="form-error show">Do\'koningiz administrator tomonidan bloklangan. Xaridorlar uni ko\'rmaydi.</div>' : ""}
    ${sh.member ? `<p class="muted member-note">👥 <b translate="no">${esc(sh.name)}</b> · <b>${STAFF_ROLES[shopRole()][0]}</b></p>` : ""}
    <div id="cabBody"></div>
  </div>`;
  ({ "": sellerOverview, crm: sellerCrm, chats: (box, p) => chatView(box, p, true), orders: classifieds() ? sellerDealOrders : sellerOrders, items: sellerItems, videos: sellerVideos, settings: sellerSettings, staff: sellerStaff, pos: sellerPos, stock: sellerStock, finance: sellerFinance, verify: sellerVerify }[tab] || sellerOverview)($("#cabBody"), params);
  refreshSellerBadge();
}, { auth: true, role: "seller" });

/* ---------- verification: the seller sends documents, a moderator gives the «verified» mark */
async function sellerVerify(box) {
  const v = await api("/api/seller/verification");
  const d = v.data;
  const head = v.verified
    ? `<div class="vf-state ok">${icon("check", 22)}<div><b>Do'koningiz tasdiqlangan</b><small>Nomingiz yonida «Tasdiqlangan sotuvchi» belgisi ko'rinadi${v.at ? " · " + fmtDate(v.at).split(",")[0] : ""}</small></div></div>`
    : v.status === "pending" ? `<div class="vf-state"><div><b>Arizangiz ko'rib chiqilmoqda</b><small>Odatda 1–2 ish kuni. Natija Telegram'ga keladi.</small></div></div>`
    : v.status === "rejected" ? `<div class="vf-state bad"><div><b>Ariza rad etildi</b><small>Sabab: ${esc(v.note || "—")}. Ma'lumotlarni to'g'rilab, qayta yuboring.</small></div></div>` : "";
  const why = `<ul class="vf-why"><li>Nomingiz yonida ✓ belgi — xaridorlar ko'proq ishonadi</li>
      <li>Moderatsiya «Hammasi» rejimida ham e'lonlaringiz darhol chiqadi (shubhali so'z bo'lmasa)</li>
      <li>Hujjatlaringiz faqat moderatorlarga ko'rinadi, saytda e'lon qilinmaydi</li></ul>`;
  if (v.verified || v.status === "pending") {
    box.innerHTML = `${head}${v.status === "pending" ? `<dl class="vf-data"><dt>Faoliyat turi</dt><dd>${esc(v.kinds[d.kind] || "—")}</dd>
      <dt>Rasmiy nomi</dt><dd translate="no">${esc(d.legalName)}</dd><dt>STIR / JShShIR</dt><dd translate="no">${esc(d.stir)}</dd>
      <dt>Hujjatlar</dt><dd>${d.docs}</dd></dl>` : ""}`;
    return;
  }
  const docs = [];
  box.innerHTML = `${head}<div class="fsec vf-form-wrap">${why}
    <form class="form" id="vfForm" novalidate>
      <div class="field"><label>Faoliyat turi *</label><select name="kind">${Object.entries(v.kinds).map(([k, l]) => `<option value="${k}" ${k === d.kind ? "selected" : ""}>${esc(l)}</option>`).join("")}</select></div>
      <div class="field"><label for="vfName">Rasmiy nomi yoki F.I.Sh. *</label><input id="vfName" name="legalName" maxlength="160" value="${esc(d.legalName)}" placeholder="«Bonu Savdo» MChJ yoki Aliyeva Bonu"></div>
      <div class="field"><label for="vfStir">STIR (9 xona) yoki JShShIR (14 xona) *</label><input id="vfStir" name="stir" inputmode="numeric" maxlength="20" value="${esc(d.stir)}"></div>
      <div class="field"><label>Hujjat rasmi * <small class="muted">— guvohnoma yoki my.soliq.uz'dagi ro'yxatdan o'tganlik ma'lumotnomasi, 5 tagacha</small></label>
        <div class="vf-up"><div id="vfDocs" class="vf-thumbs"></div>
          <label class="btn sm">${icon("upload", 16)} Rasm yuklash<input type="file" id="vfFile" accept="image/jpeg,image/png,image/webp" hidden multiple></label></div></div>
      <div class="field"><label>Izoh</label><textarea name="comment" rows="2" maxlength="500" placeholder="Moderator uchun qo'shimcha ma'lumot (ixtiyoriy)"></textarea></div>
      <div class="form-error"></div>
      <button class="btn btn-primary big" type="submit">Arizani yuborish</button>
    </form></div>`;
  const f = $("#vfForm");
  const drawDocs = () => { $("#vfDocs").innerHTML = docs.map((x, i) => `<span class="vf-thumb"><img src="${x.preview}" alt=""><button type="button" data-rm="${i}" aria-label="O'chirish">×</button></span>`).join(""); };
  $("#vfFile").addEventListener("change", async (e) => {
    for (const file of [...e.target.files].slice(0, 5 - docs.length)) {
      if (file.size > 5 * 1024 * 1024) { toast(tr("Rasm 5 MB dan oshmasin")); continue; }
      try {
        const r = await api("/api/seller/verification/doc", { method: "POST", body: file, headers: { "Content-Type": file.type || "application/octet-stream" } });
        docs.push({ doc: r.doc, preview: URL.createObjectURL(file) });
        drawDocs();
      } catch (err) { toast(err.message); }
    }
    e.target.value = "";
  });
  $("#vfDocs").addEventListener("click", (e) => {
    const b = e.target.closest("[data-rm]");
    if (b) { docs.splice(Number(b.dataset.rm), 1); drawDocs(); }
  });
  f.addEventListener("submit", (e) => {
    e.preventDefault();
    const body = { kind: f.kind.value, legalName: f.legalName.value.trim(), stir: f.stir.value.trim(), comment: f.comment.value.trim(), docs: docs.map((x) => x.doc) };
    withBusy(e.submitter, async () => {
      try { await post("/api/seller/verification", body); toast("Ariza yuborildi"); sellerVerify(box); }
      catch (ex) { formError(f, ex.message); }
    });
  });
}

const videoBtn = () => `<a class="btn btn-primary" href="/add" data-link>${icon("plus", 18)} Video qo'shish</a>`;

async function sellerOverview(box) {
  $("#spActs").innerHTML = videoBtn();
  if (classifieds()) return crmOverview(box);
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
    ${s.shop.verified ? "" : `<div class="notice">${icon("check", 18)} Do'koningizni tasdiqlang — nomingiz yonida ✓ belgi chiqadi va xaridorlar ko'proq ishonadi. <a href="/seller/verify" data-link>Ariza yuborish</a></div>`}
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
      ...o.items.flatMap((i) => [i.title, i.titleRu, i.sku, i.variant])].join(" ").toLowerCase();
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
  const openId = Number(params.get("open"));
  const toOpen = openId && orders.find((o) => o.id === openId);
  if (toOpen) { setQuery("open", ""); orderDrawer(toOpen, async () => { await load(); refreshSellerBadge(); }); }

  $("#stTabs").addEventListener("click", (e) => {
    const b = e.target.closest("[data-tab]");
    if (!b) return;
    status = b.dataset.tab;
    setQuery("status", status);
    draw();
  });
  $("#oq").addEventListener("input", debounce((e) => { q = e.target.value.trim().toLowerCase(); draw(); }, 150));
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
        <div><span class="tname">${esc(L(i.title, i.titleRu))}</span>${i.variant ? `<small class="vlabel">${esc(L(i.variant, i.variantRu))}</small>` : ""}<small>SKU: ${esc(i.sku || "—")}</small></div></div>`).join("")}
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
  let cur = order;
  let draft = null; // edit mode: { [order item id]: qty }
  const itemsView = (o) => `
        <h3>Mahsulotlar <span>${o.items.reduce((a, i) => a + i.qty, 0)} dona</span>
          ${o.editable ? `<button type="button" class="btn sm" data-edit>${icon("edit", 15)} O'zgartirish</button>` : ""}</h3>
        ${o.edited ? `<div class="note edited-note">✏️ Buyurtma sotuvchi tomonidan o'zgartirilgan — tafsilotlar «Tarix» bo'limida</div>` : ""}
        ${o.items.map((i) => `<div class="dr-item">${sthumb(i.image)}
          <div class="dr-item-t">${i.itemId ? `<a href="/p/${i.itemId}" target="_blank" class="tname">${esc(L(i.title, i.titleRu))}</a>` : `<span class="tname">${esc(L(i.title, i.titleRu))}</span>`}
            ${i.variant ? `<small class="vlabel">${esc(L(i.variant, i.variantRu))}</small>` : ""}
            <small>SKU: ${esc(i.sku || "—")}${i.itemId ? ` · ID ${i.itemId}` : ""}</small>
            <small>${i.qty} × ${fmtPrice(i.price)}</small></div>
          <b>${fmtPrice(i.price * i.qty)}</b></div>`).join("")}
        <div class="dr-total"><span>Jami</span><b>${fmtPrice(o.total)}</b></div>
        <small class="muted">To'lov — qabul qilganda (naqd yoki karta)</small>`;
  const itemsEdit = (o) => {
    const total = o.items.reduce((a, i) => a + i.price * draft[i.id], 0);
    return `
        <h3>Buyurtmani o'zgartirish</h3>
        <div class="note">Yo'q bo'lgan mahsulotni olib tashlang yoki sonini kamaytiring. Ombordagi qoldiq avtomatik qaytariladi, xaridor o'zgarishni ko'radi.</div>
        ${o.items.map((i) => {
          const q = draft[i.id];
          return `<div class="dr-item ${q ? "" : "removed"}" data-oi="${i.id}">${sthumb(i.image)}
          <div class="dr-item-t"><span class="tname">${esc(L(i.title, i.titleRu))}</span>
            ${i.variant ? `<small class="vlabel">${esc(L(i.variant, i.variantRu))}</small>` : ""}
            ${q ? `<small>${fmtPrice(i.price)} · buyurtmada ${i.qty} dona</small>` : `<small class="warn">Olib tashlanadi</small>`}</div>
          ${q ? `<div class="qty sm"><button type="button" data-dq="-1">−</button><span>${q}</span><button type="button" data-dq="1" ${q >= i.qty ? "disabled" : ""}>+</button></div>
            <button type="button" class="icon-btn" data-drm title="Olib tashlash" aria-label="Olib tashlash">${I.trash}</button>`
            : `<button type="button" class="btn sm" data-dundo>Qaytarish</button>`}</div>`;
        }).join("")}
        <div class="dr-total"><span>Yangi summa</span><b>${fmtPrice(total)}</b></div>
        <div class="field"><label>Sababi (xaridor ko'radi)</label><input id="editNote" maxlength="300" placeholder="Masalan: qora rangi tugab qoldi"></div>
        <div class="form-error" id="editErr"></div>
        <div class="dr-acts"><button type="button" class="btn" data-ecancel>Bekor qilish</button>
          <button type="button" class="btn btn-primary" data-esave>Saqlash</button></div>`;
  };
  const render = (o) => {
    cur = o;
    const tel = o.customer.phone.replace(/\s/g, "");
    body.innerHTML = `
      <header class="dr-head">
        <h2>Buyurtma № ${o.id}</h2>
        <div class="dr-meta">${statusBadge(o)}<small>${fmtDate(o.createdAt)}</small></div>
      </header>
      ${o.next.length && !draft ? `<div class="dr-acts">${o.next.map((st) => `<button class="btn ${st === "cancelled" ? "danger" : "btn-primary"}" data-st="${st}">${ACTION_LABEL[st]}</button>`).join("")}</div>` : ""}

      <section class="dr-sec ${draft ? "editing" : ""}">${draft ? itemsEdit(o) : itemsView(o)}</section>

      <section class="dr-sec">
        <h3>Xaridor</h3>
        <dl class="dr-dl">
          <dt>Ism</dt><dd>${esc(o.customer.name)}</dd>
          <dt>Telefon</dt><dd><a href="tel:${esc(tel)}">${esc(o.customer.phone)}</a>
            <button class="icon-btn sm" data-copy="${esc(o.customer.phone)}" title="Nusxalash">${I.link}</button></dd>
        </dl>
        <div class="dr-contact"><a class="btn sm" href="tel:${esc(tel)}">${icon("phone", 16)} Qo'ng'iroq qilish</a>
          <button class="btn sm btn-primary" data-chat-order="${o.id}" data-chat-side="shop">${icon("chat", 16)} Xaridorga yozish</button></div>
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
    /* edit mode */
    if (e.target.closest("[data-edit]")) {
      draft = Object.fromEntries(cur.items.map((i) => [i.id, i.qty]));
      return render(cur);
    }
    if (e.target.closest("[data-ecancel]")) { draft = null; return render(cur); }
    const row = e.target.closest("[data-oi]");
    if (row && draft) {
      const id = Number(row.dataset.oi);
      const max = cur.items.find((i) => i.id === id).qty;
      const dq = e.target.closest("[data-dq]");
      const keep = $("#editNote", body).value;
      if (dq) draft[id] = Math.max(0, Math.min(max, draft[id] + Number(dq.dataset.dq)));
      else if (e.target.closest("[data-drm]")) draft[id] = 0;
      else if (e.target.closest("[data-dundo]")) draft[id] = max;
      else return;
      render(cur);
      $("#editNote", body).value = keep;
      return;
    }
    const save = e.target.closest("[data-esave]");
    if (save) {
      const err = $("#editErr", body);
      const items = cur.items.filter((i) => draft[i.id] !== i.qty).map((i) => ({ id: i.id, qty: draft[i.id] }));
      if (!items.length) { err.textContent = "Hech narsa o'zgartirilmadi"; err.classList.add("show"); return; }
      if (cur.items.every((i) => !draft[i.id])) {
        err.textContent = "Barcha mahsulotlarni olib tashlab bo'lmaydi — buyurtmani bekor qiling"; err.classList.add("show"); return;
      }
      return withBusy(save, async () => {
        try {
          const o = await post(`/api/seller/orders/${order.id}/edit`, { items, note: $("#editNote", body).value.trim() });
          draft = null;
          toast("Buyurtma o'zgartirildi");
          render(o);
          onChange();
        } catch (ex) { err.textContent = ex.message; err.classList.add("show"); }
      });
    }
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

/* ---------- Excel: download a file, fill it in, upload it back (prices / new products) */
function excelModal(o) {
  const d = modal(`<h2>${esc(o.title)}</h2>
    <div class="xsteps">
      <div class="xstep"><small>1-QADAM</small><b>${esc(o.step1)}</b><p>${esc(o.step1Sub)}</p>
        <a class="btn btn-primary sm" href="${o.file}" download><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 4v11m-5-5 5 5 5-5M5 20h14"/></svg> Faylni yuklab olish</a></div>
      <div class="xstep"><small>2-QADAM</small><b>${esc(o.step2)}</b><p>${esc(o.step2Sub)}</p></div>
      <div class="xstep"><small>3-QADAM</small><b>${esc(o.step3)}</b><p>${esc(o.step3Sub)}</p></div>
    </div>
    <label class="xdrop" id="xDrop">
      <input type="file" accept=".xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" hidden id="xFile">
      <span class="xplus">+</span><b id="xName">Tayyor faylni biriktiring</b>
      <small>Plyusni bosing yoki faylni shu yerga tashlang</small>
    </label>
    <div class="xresult" id="xRes" hidden></div>
    <div class="modal-foot"><button type="button" class="btn" data-x>Yopish</button>
      <button type="button" class="btn btn-primary" id="xUp" disabled>Yuklash</button></div>`, { wide: true });
  let file = null;
  const res = $("#xRes", d);
  const pick = (f) => {
    if (!f) return;
    if (!/\.xlsx$/i.test(f.name)) { toast("Excel (.xlsx) faylni tanlang"); return; }
    file = f;
    $("#xName", d).textContent = f.name;
    $("#xDrop", d).classList.add("has");
    $("#xUp", d).disabled = false;
    res.hidden = true;
  };
  $("#xFile", d).addEventListener("change", (e) => pick(e.target.files[0]));
  const drop = $("#xDrop", d);
  drop.addEventListener("dragover", (e) => { e.preventDefault(); drop.classList.add("over"); });
  drop.addEventListener("dragleave", () => drop.classList.remove("over"));
  drop.addEventListener("drop", (e) => { e.preventDefault(); drop.classList.remove("over"); pick(e.dataTransfer.files[0]); });
  $("#xUp", d).addEventListener("click", (e) => withBusy(e.currentTarget, async () => {
    try {
      const r = await fetch(o.upload, { method: "POST", body: file, headers: { "Content-Type": "application/octet-stream" } })
        .then(async (x) => { const j = await x.json(); if (!x.ok) throw new Error(j.error || "Xatolik"); return j; });
      res.hidden = false;
      if (r.ok) {
        res.className = "xresult good";
        res.innerHTML = `✅ ${esc(o.done(r))}`;
        o.onDone?.();
      } else {
        res.className = "xresult bad";
        res.innerHTML = `<b>Faylda xatolar bor — hech narsa o'zgartirilmadi. Tuzatib, qayta yuklang:</b>
          <ul>${r.errors.map((x) => `<li>${esc(x)}</li>`).join("")}</ul>${r.more ? `<small>… yana ${r.more} ta xato</small>` : ""}`;
      }
    } catch (err) { res.hidden = false; res.className = "xresult bad"; res.textContent = err.message; }
  }));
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
  if (it.moderation === "pending") return '<span class="status st-new" title="Moderator tekshirgach, xaridorlarga ko\'rinadi">Tekshiruvda</span>';
  if (it.moderation === "rejected") return `<span class="status st-cancelled" title="${esc(it.modReason || "")}">Rad etildi</span>
    ${it.modReason ? `<small class="mod-why">${esc(it.modReason)}</small>` : ""}`;
  if (!it.active) return '<span class="status st-cancelled">Sotuvda emas</span>';
  if (it.stock === 0) return '<span class="status st-shipping">Tugagan</span>';
  return '<span class="status st-delivered">Sotuvda</span>';
}

async function sellerItems(box, params) {
  $("#spActs").innerHTML = `<button class="btn" id="bulkPrices"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M20 12a8 8 0 0 1-14.3 4.9M4 12A8 8 0 0 1 18.3 7.1M18.5 3v4.2h-4.2M5.5 21v-4.2h4.2"/></svg> Narxlarni yangilash</button>
    <div class="split-btn">
      <button class="btn btn-primary" id="newItem">${icon("plus", 18)} Mahsulot qo'shish</button>
      <button class="btn btn-primary" id="newItemMore" aria-label="Boshqa usullar">▾</button>
      <div class="dd-menu" id="newItemMenu" hidden>
        <button type="button" data-new="manual">${icon("edit", 16)} Qo'lda yaratish</button>
        <button type="button" data-new="file"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 4v11m-5-5 5 5 5-5M5 20h14"/></svg> Fayldan yuklash (Excel)</button>
      </div>
    </div>`;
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
    const list = items.filter(f).filter((it) => !q || `${it.id} ${it.title} ${it.titleRu} ${it.sku}`.toLowerCase().includes(q));
    $("#itemList").innerHTML = list.length ? `<div class="tbl-wrap flat"><table class="tbl">
      <thead><tr><th>Mahsulot</th><th>Narx</th><th>Status</th><th>Omborda, dona</th><th>Sotilgan</th><th></th></tr></thead>
      <tbody>${list.map((it) => `<tr data-id="${it.id}">
        <td><div class="oprod">${sthumb(it.images[0])}<div>
          <a href="/seller/items/${it.id}" data-link class="tname">${esc(itemTitle(it))}</a>
          <small>ID ${it.id} · SKU ${esc(it.sku || "—")}${it.options.length ? ` · ${it.options.reduce((a, o) => a * o.values.length, 1)} variant` : ""}</small></div></div></td>
        <td class="nowrap"><b>${it.options.length ? "dan " : ""}${fmtPrice(it.price)}</b>${it.oldPrice ? `<s class="sub-s">${fmtMoney(it.oldPrice)}</s>` : ""}</td>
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
  $("#newItem").addEventListener("click", () => navigate("/seller/items/new"));
  const menu = $("#newItemMenu");
  const more = $("#newItemMore");
  const setMenu = (open) => { menu.hidden = !open; more.setAttribute("aria-expanded", open); };
  more.addEventListener("click", (e) => { e.stopPropagation(); setMenu(menu.hidden); });
  document.addEventListener("keydown", (e) => { if (e.key === "Escape") setMenu(false); });
  document.addEventListener("click", () => setMenu(false));
  menu.addEventListener("click", (e) => {
    const b = e.target.closest("[data-new]");
    if (!b) return;
    setMenu(false);
    if (b.dataset.new === "manual") return navigate("/seller/items/new");
    excelModal({
      title: "Mahsulotlarni fayldan yaratish",
      step1: "Excel shablonini yuklab oling",
      step1Sub: "Shablon orqali bir nechta mahsulotni bir vaqtda yaratasiz. Avval «Yo'riqnoma» varag'ini o'qib chiqing.",
      file: "/api/seller/items-template.xlsx",
      step2: "Mahsulotlar ma'lumotini shablonga kiriting",
      step2Sub: "Har bir qator — bitta SKU. * belgili ustunlarni bo'sh qoldirmang. Ustunlar nomi va tartibini o'zgartirmang.",
      step3: "Tayyor faylni yuklang",
      step3Sub: "Barcha qatorlar xatosiz bo'lsa, mahsulotlar darhol do'koningizda yaratiladi.",
      upload: "/api/seller/items-import",
      done: (r) => `${r.created} ta mahsulot yaratildi`,
      onDone: load,
    });
  });
  $("#bulkPrices").addEventListener("click", () => excelModal({
    title: "Narxlarni yangilash",
    step1: "Excel faylni yuklab oling",
    step1Sub: "Faylda barcha mahsulotlaringiz va ularning variantlari joriy narxlari bilan bor.",
    file: "/api/seller/prices.xlsx",
    step2: "Faylda narxlarni o'zgartiring",
    step2Sub: "Har bir qator — bitta SKU. Kerakli qatorlarda yangi narxni yozing va faylni saqlang. Narxni bo'sh qoldirmang.",
    step3: "Faylni qayta yuklang",
    step3Sub: "O'zgargan narxlar yuklangandan so'ng darhol saytda yangilanadi.",
    upload: "/api/seller/prices",
    done: (r) => r.updated ? `${r.updated} ta narx yangilandi` : "Narxlar o'zgarmagan",
    onDone: load,
  }));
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
    if (b.dataset.do === "edit") navigate(`/seller/items/${id}`);
    if (b.dataset.do === "del") {
      if (!confirm(`«${it.title}» o'chirilsinmi? Videolardagi havolalari ham olib tashlanadi.`)) return;
      try { await api(`/api/seller/items/${id}`, { method: "DELETE" }); toast("O'chirildi"); load(); }
      catch (err) { toast(err.message); }
    }
  });
}

/* ---------- product editor page (Uzum-style: uz/ru names, SKU, characteristics -> variants) */
const COLOR_VALUES = [["Qora", "Чёрный"], ["Oq", "Белый"], ["Kulrang", "Серый"], ["Qizil", "Красный"], ["Ko'k", "Синий"],
  ["Havorang", "Голубой"], ["Yashil", "Зелёный"], ["Sariq", "Жёлтый"], ["To'q sariq", "Оранжевый"], ["Pushti", "Розовый"],
  ["Binafsha", "Фиолетовый"], ["Jigarrang", "Коричневый"], ["Bej", "Бежевый"], ["Bordo", "Бордовый"],
  ["Kumush", "Серебристый"], ["Oltin", "Золотой"], ["Ko'p rangli", "Разноцветный"]];
const same = (list) => list.map((v) => ({ uz: String(v), ru: String(v) }));
const OPTION_PRESETS = {
  color: { name: { uz: "Rang", ru: "Цвет" }, values: COLOR_VALUES.map(([uz, ru]) => ({ uz, ru })) },
  size: { name: { uz: "Kiyim o'lchami", ru: "Размер одежды" },
    values: same(["XXXS", "XXS", "XXS-XS", "XS", "XS-S", "S", "S-M", "M", "M-L", "L", "L-XL", "XL", "XL-XXL", "XXL", "3XL", "4XL", "5XL", "6XL"]) },
  sizeRu: { name: { uz: "Kiyim o'lchami (RUS)", ru: "Размер одежды RUS" }, values: same(Array.from({ length: 13 }, (_, i) => 38 + i * 2)) },
  shoe: { name: { uz: "Poyabzal o'lchami", ru: "Размер обуви" }, values: same(Array.from({ length: 29 }, (_, i) => 19 + i)) },
};
const MAX_OPTIONS = 3, MAX_VARIANTS = 200;
const skuPart = (v) => v.toUpperCase().replace(/['ʻ’]/g, "").replace(/[^A-Z0-9]+/g, "").slice(0, 12) || "X";
const valLabel = (v) => v.ru && v.ru !== v.uz ? `${esc(v.uz)} / ${esc(v.ru)}` : esc(v.uz);

page(/^\/seller\/items\/(new|\d+)$/, async (m) => {
  const isNew = m[1] === "new";
  let it = null;
  if (!isNew) {
    try { it = await api("/api/items/" + m[1]); } catch (err) { return renderMessage("📦", err.message); }
    if (it.shopId !== state.me.shop.id) return renderMessage("🔒", "Ruxsat yo'q");
  }
  const images = [...(it?.images || [])];
  const options = JSON.parse(JSON.stringify(it?.options || []));
  const vmap = {};
  for (const v of it?.variants || []) {
    vmap[v.values.join("|")] = { sku: v.sku, price: String(v.price), oldPrice: v.oldPrice ? String(v.oldPrice) : "", stock: String(v.stock), active: v.active };
  }
  const simple = { price: it && !it.options.length ? String(it.price) : "", oldPrice: it?.oldPrice && !it.options.length ? String(it.oldPrice) : "", stock: it && !it.options.length ? String(it.stock) : "10" };

  app.innerHTML = `<div class="page cabinet seller ed-page">
    <div class="sp-head"><h1>${isNew ? "Yangi mahsulot" : "Mahsulotni tahrirlash"}</h1>
      <div class="sp-acts"><a class="btn" href="/seller/items" data-link>Bekor qilish</a></div></div>
    <form class="form" id="edForm" novalidate>
      <section class="fsec">
        <h2>Asosiy ma'lumotlar</h2>
        <div class="row2">
          <div class="field"><label>Nomi (o'zbekcha) *</label>
            <div class="cnt-in"><input name="title" maxlength="120" value="${esc(it?.title || "")}" placeholder="Ayollar uchun palasso shim"><span></span></div></div>
          <div class="field"><label>Nomi (ruscha) *</label>
            <div class="cnt-in"><input name="titleRu" maxlength="120" value="${esc(it?.titleRu || "")}" placeholder="Женские брюки палаццо"><span></span></div></div>
        </div>
        <div class="field sku-field"><label>SKU (mahsulot uchun)</label>
          <div class="cnt-in"><input name="sku" maxlength="40" value="${esc(it?.sku || "")}" placeholder="Masalan: SHIM-QORA" style="text-transform:uppercase"><span></span></div>
          <div class="hint">Lotin harflari va raqamlar. Bo'sh qolsa avtomatik beriladi. Variantlar SKU si shu asosda yasaladi.</div></div>
        <div class="row2">
          <div class="field"><label>Tavsif (o'zbekcha)</label><textarea name="description" maxlength="3000" placeholder="O'lchamlar, material, rang…">${esc(it?.description || "")}</textarea></div>
          <div class="field"><label>Tavsif (ruscha)</label><textarea name="descriptionRu" maxlength="3000" placeholder="Размеры, материал, цвет…">${esc(it?.descriptionRu || "")}</textarea></div>
        </div>
      </section>

      <section class="fsec">
        <h2>Rasmlar <span class="hint">8 tagacha · birinchisi asosiy</span></h2>
        <div class="imgs" id="imgs"></div>
        <div class="img-add">
          <label class="btn sm">${icon("image", 16)} Yuklash<input type="file" accept="image/*" multiple hidden id="imgFiles"></label>
          <input id="imgUrl" class="plain-in" placeholder="yoki rasm havolasi https://…" style="flex:1">
          <button type="button" class="btn sm" id="imgUrlAdd">Qo'shish</button>
        </div>
      </section>

      <section class="fsec">
        <h2>Xususiyatlar <span class="hint">rang, o'lcham… · ko'pi bilan 3 ta</span></h2>
        <p class="sub ed-sub">Har bir qiymatlar kombinatsiyasi alohida variant bo'ladi — o'z SKU si, narxi va ombor qoldig'i bilan.</p>
        <div id="optList"></div>
        <div id="optAdd"></div>
      </section>

      <section class="fsec">
        <h2>Narx va ombor</h2>
        <div id="priceBox"></div>
      </section>

      <label class="switch"><input type="checkbox" name="active" ${it?.active === false ? "" : "checked"}><span></span> Sotuvda (xaridorlarga ko'rinadi)</label>
      <div class="form-error" id="edErr"></div>
      <div class="ed-foot"><a class="btn big" href="/seller/items" data-link>Bekor qilish</a><button type="submit" class="btn btn-primary big">Saqlash</button></div>
    </form>
  </div>`;

  const f = $("#edForm");

  /* character counters */
  const count = (inp) => { inp.nextElementSibling.textContent = `${inp.value.length}/${inp.maxLength}`; };
  $$(".cnt-in input", f).forEach(count);
  f.addEventListener("input", (e) => {
    if (e.target.closest(".cnt-in")) count(e.target);
    if (e.target.name === "sku") drawPrices();
  });

  /* images */
  const drawImgs = () => {
    $("#imgs").innerHTML = images.map((u, i) => `<span class="imgbox"><img src="${esc(u)}" alt="" referrerpolicy="no-referrer"><button type="button" data-rm="${i}">✕</button>${i === 0 ? "<em>Asosiy</em>" : ""}</span>`).join("")
      || '<span class="hint">Rasm qo\'shilmagan</span>';
  };
  drawImgs();
  $("#imgs").addEventListener("click", (e) => { const b = e.target.closest("[data-rm]"); if (b) { images.splice(Number(b.dataset.rm), 1); drawImgs(); } });
  $("#imgFiles").addEventListener("change", async (e) => {
    for (const file of [...e.target.files].slice(0, 8 - images.length)) {
      try { images.push(await uploadImage(file)); drawImgs(); } catch (err) { toast(err.message); }
    }
    e.target.value = "";
  });
  $("#imgUrlAdd").addEventListener("click", () => {
    const u = $("#imgUrl").value.trim();
    if (!/^https?:\/\/\S+$/i.test(u)) return toast("Havola https:// bilan boshlansin");
    if (images.length >= 8) return toast("Ko'pi bilan 8 ta rasm");
    images.push(u); $("#imgUrl").value = ""; drawImgs();
  });
  $("#imgUrl").addEventListener("keydown", (e) => { if (e.key === "Enter") { e.preventDefault(); $("#imgUrlAdd").click(); } });

  /* characteristics */
  const drawOptions = () => {
    $("#optList").innerHTML = options.map((o, i) => `<div class="opt-row" data-i="${i}">
        <div class="opt-name"><b>${esc(o.name.uz)} / ${esc(o.name.ru)}</b></div>
        <div class="opt-vals">${o.values.map((v, j) => `<span class="vchip">${valLabel(v)}<button type="button" data-rmv="${j}" aria-label="O'chirish">×</button></span>`).join("")}
          <button type="button" class="btn sm soft" data-addv>${icon("plus", 16)} Qo'shish</button></div>
        <button type="button" class="btn sm danger" data-rmo>O'chirish</button>
      </div>`).join("");
    const left = Object.entries(OPTION_PRESETS).filter(([k]) => !options.some((o) => o.preset === k));
    $("#optAdd").innerHTML = options.length >= MAX_OPTIONS ? '<div class="hint">Ko\'pi bilan 3 ta xususiyat qo\'shish mumkin</div>'
      : `<div class="dd"><button type="button" class="dd-btn" data-dd>Xususiyat qo'shish <span>▾</span></button>
          <div class="dd-menu" hidden>${left.map(([k, p]) => `<button type="button" data-preset="${k}">${esc(L(p.name.uz, p.name.ru))}</button>`).join("")}
            <button type="button" data-preset="" class="dd-new">${icon("plus", 16)} Yangi xususiyat qo'shish</button></div></div>`;
    drawPrices();
  };
  const editValues = (o) => (o.preset ? presetPicker : valuesModal)(o, drawOptions);

  $("#optList").addEventListener("click", (e) => {
    const row = e.target.closest(".opt-row");
    if (!row) return;
    const o = options[Number(row.dataset.i)];
    if (e.target.closest("[data-rmv]")) { o.values.splice(Number(e.target.closest("[data-rmv]").dataset.rmv), 1); drawOptions(); }
    else if (e.target.closest("[data-rmo]")) { options.splice(Number(row.dataset.i), 1); drawOptions(); }
    else if (e.target.closest("[data-addv]")) editValues(o);
  });
  $("#optAdd").addEventListener("click", (e) => {
    const menu = $(".dd-menu", e.currentTarget);
    if (e.target.closest("[data-dd]")) { menu.hidden = !menu.hidden; return; }
    const b = e.target.closest("[data-preset]");
    if (!b) return;
    menu.hidden = true;
    if (b.dataset.preset) {
      const p = OPTION_PRESETS[b.dataset.preset];
      const o = { name: { ...p.name }, preset: b.dataset.preset, values: [] };
      options.push(o); drawOptions(); presetPicker(o, drawOptions);
    } else {
      newOptionModal(options, (o) => { options.push(o); drawOptions(); valuesModal(o, drawOptions); });
    }
  });
  document.addEventListener("click", function closeDd(e) {
    if (!document.body.contains(f)) return document.removeEventListener("click", closeDd);
    if (!e.target.closest(".dd")) $$(".dd-menu", f).forEach((mm) => { mm.hidden = true; });
  });

  /* prices / variants */
  const combos = () => {
    const filled = options.filter((o) => o.values.length);
    if (!filled.length) return [];
    return filled.reduce((acc, o) => acc.flatMap((a) => o.values.map((v) => [...a, v])), [[]]);
  };
  const autoSku = (c) => {
    const base = f.sku.value.trim().toUpperCase().replace(/\s+/g, "-");
    return base ? `${base}-${c.map((v) => skuPart(v.uz)).join("-")}` : "avtomatik";
  };
  const money = (v) => (v ? fmtMoney(Number(v)) : "");
  const drawPrices = () => {
    const list = combos();
    if (!list.length) {
      $("#priceBox").innerHTML = `<div class="row3">
        <div class="field"><label>Narx (so'm) *</label><input data-s="price" class="money" inputmode="numeric" value="${money(simple.price)}" placeholder="289 000"></div>
        <div class="field"><label>Eski narx</label><input data-s="oldPrice" class="money" inputmode="numeric" value="${money(simple.oldPrice)}" placeholder="450 000"></div>
        <div class="field"><label>Omborda (dona) *</label><input data-s="stock" inputmode="numeric" value="${esc(simple.stock)}"></div>
      </div>`;
      return;
    }
    if (list.length > MAX_VARIANTS) {
      $("#priceBox").innerHTML = `<div class="form-error show">Variantlar juda ko'p (${list.length}). Ko'pi bilan ${MAX_VARIANTS} ta bo'lishi mumkin — qiymatlarni kamaytiring.</div>`;
      return;
    }
    $("#priceBox").innerHTML = `<div class="bulk">
        <span>Hammasiga:</span>
        <input class="money plain-in" id="bPrice" inputmode="numeric" placeholder="Narx">
        <input class="money plain-in" id="bOld" inputmode="numeric" placeholder="Eski narx">
        <input class="plain-in" id="bStock" inputmode="numeric" placeholder="Omborda">
        <button type="button" class="btn sm" id="bApply">Qo'llash</button>
      </div>
      <div class="tbl-wrap vwrap"><table class="tbl vtbl">
        <thead><tr><th>Variant</th><th>SKU</th><th>Narx, so'm *</th><th>Eski narx, so'm</th><th>Omborda</th><th>Sotuvda</th></tr></thead>
        <tbody>${list.map((c) => {
          const key = c.map((v) => v.uz).join("|");
          const v = (vmap[key] ||= { sku: "", price: "", oldPrice: "", stock: "0", active: true });
          const ru = c.some((x) => x.ru && x.ru !== x.uz) ? c.map((x) => x.ru || x.uz).join(", ") : "";
          return `<tr data-key="${esc(key)}">
            <td class="vname"><b>${esc(c.map((x) => x.uz).join(", "))}</b>${ru ? `<small>${esc(ru)}</small>` : ""}</td>
            <td><input data-f="sku" value="${esc(v.sku)}" placeholder="${esc(autoSku(c))}" maxlength="60" style="text-transform:uppercase"></td>
            <td><input data-f="price" class="money" inputmode="numeric" value="${money(v.price)}" placeholder="0"></td>
            <td><input data-f="oldPrice" class="money" inputmode="numeric" value="${money(v.oldPrice)}"></td>
            <td><input data-f="stock" inputmode="numeric" value="${esc(v.stock)}" class="num"></td>
            <td><label class="switch"><input type="checkbox" data-f="active" ${v.active ? "checked" : ""}><span></span></label></td>
          </tr>`;
        }).join("")}</tbody></table></div>
      <div class="hint">${list.length} ta variant · SKU bo'sh qolsa avtomatik beriladi</div>`;
  };
  $("#priceBox").addEventListener("input", (e) => {
    const inp = e.target;
    if (inp.dataset.s) simple[inp.dataset.s] = inp.dataset.s === "stock" ? digits(inp.value) : digits(inp.value);
    const tr = inp.closest("tr[data-key]");
    if (tr && inp.dataset.f) {
      const v = vmap[tr.dataset.key];
      v[inp.dataset.f] = inp.dataset.f === "sku" ? inp.value.trim() : inp.type === "checkbox" ? inp.checked : digits(inp.value);
    }
  });
  $("#priceBox").addEventListener("change", (e) => {
    const tr = e.target.closest("tr[data-key]");
    if (tr && e.target.type === "checkbox") vmap[tr.dataset.key].active = e.target.checked;
  });
  $("#priceBox").addEventListener("click", (e) => {
    if (!e.target.closest("#bApply")) return;
    const p = digits($("#bPrice").value), o = digits($("#bOld").value), s = digits($("#bStock").value);
    if (!p && !o && !s) return toast("Narx, eski narx yoki ombor sonini kiriting");
    for (const c of combos()) {
      const v = vmap[c.map((x) => x.uz).join("|")];
      if (p) v.price = p;
      if (o) v.oldPrice = o;
      if (s) v.stock = s;
    }
    drawPrices();
  });

  drawOptions();

  /* save */
  f.addEventListener("submit", (e) => {
    e.preventDefault();
    const err = $("#edErr");
    const show = (msg) => { err.textContent = msg; err.classList.add("show"); err.scrollIntoView({ block: "center", behavior: "smooth" }); };
    err.classList.remove("show");
    const empty = options.find((o) => !o.values.length);
    if (f.title.value.trim().length < 2) return show("Mahsulot nomini kiriting");
    if (f.titleRu.value.trim().length < 2) return show("Mahsulot nomini rus tilida ham kiriting");
    if (empty) return show(`«${empty.name.uz}» xususiyati uchun kamida bitta qiymat qo'shing`);
    const list = combos();
    const body = {
      title: f.title.value.trim(), titleRu: f.titleRu.value.trim(), sku: f.sku.value.trim(),
      description: f.description.value, descriptionRu: f.descriptionRu.value,
      images, active: f.active.checked, options,
    };
    if (list.length) {
      body.variants = list.map((c) => {
        const v = vmap[c.map((x) => x.uz).join("|")];
        return { values: c.map((x) => x.uz), sku: v.sku, price: v.price, oldPrice: v.oldPrice, stock: v.stock, active: v.active };
      });
    } else {
      Object.assign(body, simple);
    }
    withBusy(f.querySelector("button[type=submit]"), async () => {
      try {
        const r = await post(isNew ? "/api/seller/items" : `/api/seller/items/${it.id}`, body, isNew ? "POST" : "PUT");
        toast(r.moderation === "pending" ? "Saqlandi. Moderator tekshirgach, xaridorlarga ko'rinadi"
          : r.moderation === "rejected" ? "Saqlandi, lekin rad etilgan: " + (r.modReason || "")
          : isNew ? "Mahsulot qo'shildi" : "Saqlandi");
        navigate("/seller/items");
      } catch (ex) { show(ex.message); }
    });
  });
}, { auth: true, role: "seller" });

/* new characteristic: names in both languages */
function newOptionModal(options, done) {
  const d = modal(`<h2>Yangi xususiyat</h2>
    <div class="form">
      <div class="field"><label>Nomi (o'zbekcha)</label><input id="onUz" maxlength="40" placeholder="Masalan: O'lcham"></div>
      <div class="field"><label>Nomi (ruscha)</label><input id="onRu" maxlength="40" placeholder="Например: Размер"></div>
      <div class="form-error" id="onErr"></div>
    </div>
    <div class="modal-foot"><button type="button" class="btn" data-x>Bekor qilish</button><button type="button" class="btn btn-primary" data-ok>Saqlash</button></div>`);
  $("#onUz", d).focus();
  d.addEventListener("click", (e) => {
    if (e.target.closest("[data-x]")) return d.close();
    if (!e.target.closest("[data-ok]")) return;
    const uz = $("#onUz", d).value.trim(), ru = $("#onRu", d).value.trim();
    const errBox = $("#onErr", d);
    const fail = (m) => { errBox.textContent = m; errBox.classList.add("show"); };
    if (!uz || !ru) return fail("Xususiyat nomini o'zbek va rus tilida kiriting");
    if (options.some((o) => o.name.uz.toLowerCase() === uz.toLowerCase())) return fail(`«${uz}» xususiyati ikki marta qo'shilgan`);
    d.close();
    done({ name: { uz, ru }, values: [] });
  });
}

/* custom characteristic values: UZ / RU pairs, a fresh row appears as you type */
function valuesModal(o, done) {
  const rows = o.values.map((v) => ({ ...v }));
  rows.push({ uz: "", ru: "" });
  const rowHtml = (r, i) => `<div class="pair" data-i="${i}"><span class="pair-n">${i + 1}</span>
    <div class="lang-in"><input data-k="uz" value="${esc(r.uz)}" maxlength="40" placeholder="Qiymat"><em>UZ</em></div>
    <div class="lang-in"><input data-k="ru" value="${esc(r.ru)}" maxlength="40" placeholder="Значение"><em>RU</em></div></div>`;
  const d = modal(`<h2>Xususiyat qiymatlari</h2>
    <p class="sub">${esc(o.name.uz)} / ${esc(o.name.ru)}</p>
    <div class="pairs" id="pairs">${rows.map(rowHtml).join("")}</div>
    <div class="modal-foot"><button type="button" class="btn" data-x>Bekor qilish</button><button type="button" class="btn btn-primary" data-ok>Saqlash</button></div>`);
  const box = $("#pairs", d);
  $("input", box)?.focus();
  box.addEventListener("input", (e) => {
    const i = Number(e.target.closest(".pair").dataset.i);
    rows[i][e.target.dataset.k] = e.target.value;
    if (i === rows.length - 1 && e.target.value.trim() && rows.length < 60) {
      rows.push({ uz: "", ru: "" });
      box.insertAdjacentHTML("beforeend", rowHtml(rows[rows.length - 1], rows.length - 1));
    }
  });
  d.addEventListener("click", (e) => {
    if (e.target.closest("[data-x]")) return d.close();
    if (!e.target.closest("[data-ok]")) return;
    const seen = new Set();
    o.values = rows.map((r) => ({ uz: r.uz.trim(), ru: r.ru.trim() || r.uz.trim() }))
      .filter((r) => r.uz && !seen.has(r.uz.toLowerCase()) && seen.add(r.uz.toLowerCase()));
    d.close();
    done();
  });
}

/* preset characteristic: searchable checkbox list (+ own value if not in the list) */
function presetPicker(o, done) {
  const preset = OPTION_PRESETS[o.preset];
  const all = [...preset.values, ...o.values.filter((v) => !preset.values.some((p) => p.uz === v.uz))];
  const chosen = new Set(o.values.map((v) => v.uz));
  let q = "";
  const d = modal(`<h2>Qiymatlarni tanlang</h2>
    <p class="sub">${esc(L(o.name.uz, o.name.ru))}</p>
    <label class="psearch">${SEARCH_IC}<input id="pvq" type="search" placeholder="Qidiruv"></label>
    <div class="pv-list" id="pvList"></div>
    <div class="modal-foot"><span class="pick-count" id="pvCount"></span><button type="button" class="btn" data-x>Bekor qilish</button><button type="button" class="btn btn-primary" data-ok>Saqlash</button></div>`);
  const draw = () => {
    const ql = q.toLowerCase();
    const found = all.filter((v) => !ql || v.uz.toLowerCase().includes(ql) || v.ru.toLowerCase().includes(ql));
    const exact = all.some((v) => v.uz.toLowerCase() === ql);
    $("#pvList", d).innerHTML = found.map((v) => `<label class="pv"><input type="checkbox" value="${esc(v.uz)}" ${chosen.has(v.uz) ? "checked" : ""}><span>${valLabel(v)}</span></label>`).join("")
      + (q && !exact ? `<button type="button" class="btn sm soft pv-new" data-new>${icon("plus", 16)} «${esc(q)}» qo'shish</button>` : "")
      + (!found.length && !q ? '<div class="hint">Hech narsa topilmadi</div>' : "");
    $("#pvCount", d).textContent = chosen.size ? `Tanlandi: ${chosen.size}` : "";
  };
  draw();
  $("#pvq", d).addEventListener("input", (e) => { q = e.target.value.trim().slice(0, 40); draw(); });
  $("#pvq", d).addEventListener("keydown", (e) => { if (e.key === "Enter") { e.preventDefault(); $("[data-new]", d)?.click(); } });
  $("#pvList", d).addEventListener("change", (e) => {
    if (e.target.checked) chosen.add(e.target.value); else chosen.delete(e.target.value);
    $("#pvCount", d).textContent = chosen.size ? `Tanlandi: ${chosen.size}` : "";
  });
  d.addEventListener("click", (e) => {
    if (e.target.closest("[data-new]")) {
      const v = q.replace(/\|/g, "/");
      all.push({ uz: v, ru: v }); chosen.add(v);
      q = ""; $("#pvq", d).value = ""; draw();
      return;
    }
    if (e.target.closest("[data-x]")) return d.close();
    if (!e.target.closest("[data-ok]")) return;
    o.values = all.filter((v) => chosen.has(v.uz));
    d.close();
    done();
  });
}

/* ---------- videos */
const NET_SHORT = { telegram: "Telegram", youtube: "YouTube", instagram: "Instagram", facebook: "Facebook" };
const POST_ST = { queued: "navbatda", running: "yuklanmoqda…", done: "joylandi", error: "xato" };
function postChips(posts) {
  return (posts || []).map((p) => {
    const inner = `<span class="pc-ic kind-${p.network}">${I[p.network]}</span><span translate="no">${NET_SHORT[p.network]}</span> <i>${POST_ST[p.status]}</i>`;
    if (p.status === "done" && p.url) return `<a class="pchip st-${p.status}" href="${esc(p.url)}" target="_blank" rel="noopener noreferrer">${inner}</a>`;
    if (p.status === "error") return `<button type="button" class="pchip st-error" data-retry="${p.id}" title="${esc(p.error)}">${inner} ↻</button>`;
    return `<span class="pchip st-${p.status}">${inner}</span>`;
  }).join("");
}

/* choose networks + text and send an uploaded video there */
function publishDialog(v, social, done) {
  const nets = social.networks;
  const caption = [v.title, v.description, "🛒 " + location.host + "/v/" + v.id].filter(Boolean).join("\n\n");
  const dlg = modal(`<form class="form" id="pubForm" novalidate>
    <h2>Ijtimoiy tarmoqlarga joylash</h2>
    <div class="pub-nets">${Object.entries(nets).map(([k, n]) => {
      const st = (v.posts || []).find((p) => p.network === k);
      const can = n.connected && st?.status !== "done" && st?.status !== "running" && st?.status !== "queued";
      return `<label class="pub-net ${can ? "" : "na"}">
        <input type="checkbox" value="${k}" ${can ? "checked" : "disabled"}>
        <span class="pn-ic kind-${k}">${I[k]}</span>
        <span class="pn-t"><b translate="no">${esc(n.name)}</b><small>${st?.status === "done" ? "Allaqachon joylangan"
          : n.connected ? `<span translate="no">${esc(n.account)}</span>` : n.configured ? `<a href="/seller/settings#social" data-link>Ulash</a>` : "Hali sozlanmagan"}</small></span>
      </label>`;
    }).join("")}</div>
    <div class="field"><label for="pubCap">Post matni</label><textarea id="pubCap" rows="6" maxlength="2200">${esc(caption)}</textarea></div>
    <div class="form-error" id="pubErr"></div>
    <button class="btn btn-primary big" type="submit">Joylash</button>
  </form>`);
  dlg.querySelector("#pubForm").addEventListener("submit", (e) => {
    e.preventDefault();
    const networks = $$("#pubForm input:checked", dlg).map((i) => i.value);
    if (!networks.length) return formError(e.target, "Kamida bitta tarmoqni tanlang");
    withBusy(e.submitter, async () => {
      try {
        await post(`/api/videos/${v.id}/publish`, { networks, caption: dlg.querySelector("#pubCap").value.trim() });
        dlg.close();
        toast("Navbatga qo'yildi. Holati shu yerda ko'rinadi");
        done();
      } catch (ex) { formError(e.target, ex.message); }
    });
  });
}

async function sellerVideos(box) {
  $("#spActs").innerHTML = videoBtn();
  let vids = [], social = null, timer = 0;
  const draw = async () => {
    const [list, posts, soc] = await Promise.all([api("/api/seller/videos"), api("/api/social/posts").catch(() => ({})),
      social ? social : api("/api/social").catch(() => null)]);
    social = soc;
    vids = list.map((v) => ({ ...v, posts: posts[v.id] || [] }));
    state.grid = vids;
    box.innerHTML = vids.length ? `<div class="grid">${vids.map((v) => `<div class="card-wrap">${cardHtml(v)}
        ${v.moderation === "pending" ? '<span class="vmod pending">Tekshiruvda</span>'
          : v.moderation === "rejected" ? `<span class="vmod rejected" title="${esc(v.modReason || "")}">Rad etildi${v.modReason ? ": " + esc(v.modReason) : ""}</span>` : ""}
        <a class="icon-btn edit-video" href="/add?edit=${v.id}" data-link title="${tr("Tahrirlash")}" aria-label="${tr("Tahrirlash")}">${I.edit}</a>
        <button class="icon-btn del-video" data-vid="${v.id}" title="O'chirish">${I.trash}</button>
        ${v.source === "myshop" ? `<div class="vposts">${postChips(v.posts)}
          ${social ? `<button type="button" class="pchip add" data-pub="${v.id}">${icon("share", 14)} Joylash</button>` : ""}</div>` : ""}
      </div>`).join("")}</div>`
      : `<div class="empty"><div class="big">🎬</div><p>Hali video yo'q.</p><a class="btn btn-primary" href="/add" data-link>Video qo'shish</a></div>`;
    // while something is being uploaded to a network, refresh the statuses
    clearTimeout(timer);
    if (vids.some((v) => v.posts.some((p) => p.status === "queued" || p.status === "running"))) {
      timer = setTimeout(() => { if (box.isConnected) draw().catch(() => {}); }, 5000);
    }
  };
  await draw();
  box.addEventListener("click", async (e) => {
    const pub = e.target.closest("[data-pub]");
    if (pub) return publishDialog(vids.find((v) => v.id === Number(pub.dataset.pub)), social, draw);
    const rt = e.target.closest("[data-retry]");
    if (rt) {
      e.preventDefault();
      if (!confirm(rt.title + "\n\nQayta urinib ko'rilsinmi?")) return;
      try { await post(`/api/social/posts/${rt.dataset.retry}/retry`); draw(); } catch (err) { toast(err.message); }
      return;
    }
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
    <button type="submit" class="btn btn-primary big">Saqlash</button></form>
    <section class="fsec" style="max-width:760px">
      <h2>Savdo va ombor</h2>
      <label class="switch"><input type="checkbox" id="retailOn" ${retailOn() ? "checked" : ""}><span></span> Kassa, Ombor va Moliya yoqilgan</label>
      <div class="hint">Oflayn savdo va mahsulot hisobi kerak bo'lmasa o'chiring. Menyuda faqat Mahsulotlar qoladi, kiritilgan ma'lumotlar o'chmaydi.</div>
    </section>
    <section class="fsec social-sec" id="social" style="max-width:760px">
      <h2>Ijtimoiy tarmoqlar <span class="hint">myshop.uz'ga yuklagan videoingizni bir bosishda shu yerlarga ham joylang</span></h2>
      <div id="socialBox"><div class="hint">Yuklanmoqda…</div></div>
    </section>`;
  bindShopForm($("#shopForm"), async (data) => {
    const sh = await post("/api/seller/shop", data, "PUT");
    state.me.shop = { ...state.me.shop, name: sh.name, logo: sh.logo };
    renderChrome();
    toast("Saqlandi");
  });
  $("#retailOn").addEventListener("change", async (e) => {
    try {
      const r = await post("/api/seller/retail", { on: e.target.checked }, "PUT");
      state.me.shop.retail = r.retail ? 1 : 0;
      renderChrome();
      toast(r.retail ? "Savdo va ombor yoqildi" : "Savdo va ombor o'chirildi");
    } catch (err) { e.target.checked = !e.target.checked; toast(err.message); }
  });
  socialSettings($("#socialBox"));
}

/* ---------- Telegram channel, YouTube, Instagram + Facebook (Meta) */
async function socialSettings(el) {
  const q = new URLSearchParams(location.search);
  const back = q.get("social");
  if (back) {
    history.replaceState({}, "", "/seller/settings#social");
    if (back === "error") toast(q.get("msg") || "Ulanmadi");
    else if (back !== "meta-pick") toast("Ulandi!");
    setTimeout(() => $("#social")?.scrollIntoView({ block: "start", behavior: "smooth" }), 50);
  } else if (location.hash === "#social") setTimeout(() => $("#social")?.scrollIntoView({ block: "start" }), 50);

  let d;
  const notSet = '<span class="soc-off">Administrator hali API kalitini sozlamagan</span>';
  const card = (k, title, body) => {
    const n = d.networks[k];
    return `<div class="soc-card ${n.connected ? "on" : ""}">
      <span class="pn-ic kind-${k}">${I[k]}</span>
      <div class="soc-t"><b translate="no">${title}</b>
        <small>${n.connected ? `✓ Ulangan: ${n.url ? `<a href="${esc(n.url)}" target="_blank" rel="noopener noreferrer" translate="no">${esc(n.account)}</a>` : `<span translate="no">${esc(n.account)}</span>`}` : ""}</small>
        ${body}
      </div>
    </div>`;
  };
  const draw = () => {
    const n = d.networks;
    const meta = n.facebook.connected || n.instagram.connected;
    el.innerHTML = `
      ${card("telegram", "Telegram kanal", n.telegram.connected
        ? `<button type="button" class="btn sm" data-off="telegram">Uzish</button>`
        : !n.telegram.configured ? notSet : `<ol class="soc-steps">
            <li><span>Botni kanalingizga administrator qilib qo'shing («Xabar joylash» huquqi bilan):</span> <b translate="no">@${esc(d.bot || "bot")}</b></li>
            <li>Kanal manzilini kiriting va «Ulash»ni bosing</li></ol>
          <form class="soc-row" id="tgForm"><input name="channel" placeholder="@dokon_kanali yoki t.me/dokon_kanali" maxlength="100">
            <button class="btn btn-primary sm" type="submit">Ulash</button></form>
          <small class="hint">Telegram bot 50 MB gacha videoni yubora oladi</small>`)}
      ${card("youtube", "YouTube Shorts", n.youtube.connected
        ? `<button type="button" class="btn sm" data-off="youtube">Uzish</button>`
        : !n.youtube.configured ? notSet : `<a class="btn btn-primary sm" href="/api/social/youtube/connect">Google orqali ulash</a>
          <small class="hint">Video 3 daqiqagacha va tik bo'lsa Shorts bo'ladi</small>`)}
      ${card("instagram", "Instagram Reels", n.instagram.connected ? ""
        : !n.instagram.configured ? notSet : meta
          ? `<small class="hint">Tanlangan Facebook sahifasiga Instagram professional akkaunti bog'lanmagan</small>`
          : `<small class="hint">Instagram Business yoki Creator akkaunt bo'lishi va Facebook sahifaga bog'langan bo'lishi kerak</small>`)}
      ${card("facebook", "Facebook Reels", !n.facebook.configured ? notSet : "")}
      ${n.facebook.configured ? `<div class="soc-meta">${meta
        ? `<button type="button" class="btn sm" data-off="meta">Instagram va Facebook'ni uzish</button>
           <a class="btn sm" href="/api/social/meta/connect">Boshqa sahifa tanlash</a>`
        : `<a class="btn btn-primary sm" href="/api/social/meta/connect">Facebook orqali ulash (Instagram + Facebook)</a>`}</div>` : ""}
      <div id="metaPick"></div>`;
    $("#tgForm", el)?.addEventListener("submit", (e) => {
      e.preventDefault();
      withBusy(e.submitter, async () => {
        try { d.networks = await post("/api/social/telegram", { channel: e.target.channel.value.trim() }); draw(); toast("Kanal ulandi!"); }
        catch (ex) { toast(ex.message); }
      });
    });
  };
  try { d = await api("/api/social"); } catch (ex) { el.innerHTML = `<div class="hint">${esc(ex.message)}</div>`; return; }
  draw();
  el.addEventListener("click", async (e) => {
    const off = e.target.closest("[data-off]");
    if (off) {
      if (!confirm("Uzilsinmi? Keyin qaytadan ulash mumkin.")) return;
      try { d.networks = await api("/api/social/" + off.dataset.off, { method: "DELETE" }); draw(); } catch (ex) { toast(ex.message); }
    }
    const pick = e.target.closest("[data-page]");
    if (pick) {
      try {
        d.networks = await post("/api/social/meta/pick", { state: pick.dataset.state, pageId: pick.dataset.page });
        draw(); toast("Ulandi!");
      } catch (ex) { toast(ex.message); }
    }
  });
  // several Facebook pages: let the seller choose which one (and its Instagram) to use
  if (back === "meta-pick" && q.get("state")) {
    const st = q.get("state");
    try {
      const pages = await api("/api/social/meta/pages?state=" + encodeURIComponent(st));
      $("#metaPick", el).innerHTML = `<div class="soc-pick"><b>Qaysi sahifaga joylansin?</b>
        ${pages.map((p) => `<button type="button" class="soc-page" data-page="${esc(p.id)}" data-state="${esc(st)}">
          <b translate="no">${esc(p.name)}</b><small translate="no">${p.instagram ? "Instagram: " + esc(p.instagram) : ""}</small></button>`).join("")}</div>`;
    } catch (ex) { toast(ex.message); }
  }
}

/* ================================================================ add video */
page(/^\/add$/, async (m, params) => {
  const cats = state.categories;
  const shop = state.me.shop;
  const editId = Number(params?.get("edit")) || 0;   // /add?edit=ID — the same form edits a video
  const [myItems, social, mine] = await Promise.all([
    shop ? api("/api/seller/items").catch(() => []) : [],
    shop && !editId ? api("/api/social").catch(() => null) : null,
    editId ? api("/api/seller/videos").catch(() => []) : [],
  ]);
  const ev = editId ? mine.find((v) => v.id === editId) : null;
  if (editId && !ev) return renderMessage("🎬", "Video topilmadi");
  const evThumb = ev && (ev.poster || (ev.source === "youtube" ? `https://i.ytimg.com/vi/${ev.videoId}/hqdefault.jpg` : ""));
  const maxMb = social?.maxMb || 300;
  const vs = state.config.videoSources || { upload: true, instagram: true, youtube: true };
  const links = [vs.instagram && "Instagram Reels", vs.youtube && "YouTube Shorts"].filter(Boolean);
  if (!ev && !vs.upload && !links.length) return renderMessage("🎬", "Video qo'shish vaqtincha o'chirilgan");
  app.innerHTML = `
  <div class="form-wrap">
    <h1>${ev ? "Videoni tahrirlash" : "Video qo'shish"}</h1>
    <p>${ev ? "Sarlavha, tavsif, kategoriya va videodagi mahsulotlarni o'zgartiring. Videoning o'zi almashmaydi." : (vs.upload && links.length === 2 ? "Videoni myshop.uz'ga yuklang yoki Instagram Reels / YouTube Shorts havolasini qo'ying va videodagi mahsulotlarni ko'rsating." : "Video qo'shing va videodagi mahsulotlarni ko'rsating.")}</p>
    <form class="form" id="addForm" novalidate>
      <section class="fsec">
        <h2>Video</h2>
        ${ev ? `<div class="vedit-cur">
          <span class="vedit-th">${evThumb ? `<img src="${esc(evThumb)}" alt="" referrerpolicy="no-referrer">` : icon("feed", 28)}</span>
          <span class="vedit-t"><b>${esc({ myshop: "myshop.uz video", youtube: "YouTube Shorts", instagram: "Instagram Reels" }[ev.source] || ev.source)}</b>
            <small>${tr("Video almashtirib bo'lmaydi — kerak bo'lsa, yangi video qo'shing")}</small>
            <a href="/v/${ev.id}" data-link>${tr("Videoni ko'rish")} ›</a></span></div>` : ""}
        <div ${ev ? "hidden" : ""}>
        <div class="seg" id="vmode" ${vs.upload && links.length ? "" : 'style="display:none"'}><button type="button" data-m="file" class="on">Fayl yuklash</button><button type="button" data-m="link">Havola</button></div>
        <div class="field" id="fileBox">
          <label class="vdrop" id="vdrop">
            <input type="file" id="vfile" accept="video/mp4,video/quicktime,video/webm,.mp4,.mov,.webm" hidden>
            <span class="vdrop-ic">${icon("upload", 28)}</span>
            <b>Videoni tanlang yoki shu yerga tashlang</b>
            <small>MP4 yoki MOV · ${maxMb} MB gacha · tik (9:16) video eng yaxshi ko'rinadi</small>
          </label>
          <div class="vup" id="vup" hidden>
            <video id="vprev" muted playsinline controls preload="metadata"></video>
            <div class="vup-info">
              <b id="vname"></b>
              <small id="vmeta" translate="no"></small>
              <small id="vwarn" class="vwarn"></small>
              <div class="vbar"><i id="vbarFill"></i></div>
              <small id="vstatus"></small>
              <button type="button" class="btn sm" id="vchange">Boshqa video</button>
            </div>
          </div>
        </div>
        <div class="field" id="linkBox" hidden>
          <label for="videoUrl">Video havolasi *</label>
          <input id="videoUrl" name="videoUrl" type="url" placeholder="${[vs.instagram && "https://www.instagram.com/reel/…", vs.youtube && "https://youtube.com/shorts/…"].filter(Boolean).join(" yoki ")}">
          ${links.length < 2 ? `<small class="hint">${tr("Faqat {x} havolasi qabul qilinadi").replace("{x}", links[0])}</small>` : ""}
          <div class="preview" id="preview"></div>
        </div>
        </div>
        <div class="field"><label for="title">Video sarlavhasi *</label>
          <input id="title" name="title" maxlength="120" required placeholder="Masalan: Yangi yil uchun kechki obrazlar"></div>
        <div class="field"><label>Muallif</label><input name="author" maxlength="60" value="${esc(state.me.shop?.name || state.me.name)}"></div>
        <div class="row2">${catFields()}</div>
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

      ${shop && !ev ? `<section class="fsec" id="pubSec">
        <h2>Ijtimoiy tarmoqlarga ham joylash <span class="hint">bir marta yuklab, hammasiga</span></h2>
        <div class="pub-nets" id="pubNets"></div>
        <div class="field"><label for="caption">Post matni</label>
          <textarea id="caption" maxlength="2200" rows="6"></textarea>
          <small class="hint">Telegram'da 1024 belgigacha ko'rinadi. YouTube sarlavhasi — video sarlavhasi + #Shorts</small></div>
      </section>` : ""}

      <div class="form-error" id="formError"></div>
      <div class="vedit-acts">${ev ? `<a class="btn big" href="/seller/videos" data-link>Bekor qilish</a>` : ""}
        <button class="btn btn-primary big" type="submit" id="submitBtn">${ev ? "Saqlash" : "Joylashtirish"}</button></div>
    </form>
  </div>`;

  /* myshop products picker: search + 10 per page; selection survives paging and search */
  const PICK_PER = 10;
  const picked = new Set();
  let pickQ = "", pickPage = 0;
  const drawPick = () => {
    if (!$("#pickList")) return;
    const found = myItems.filter((it) => !pickQ || `${it.id} ${it.title} ${it.titleRu} ${it.sku}`.toLowerCase().includes(pickQ));
    const pages = Math.max(1, Math.ceil(found.length / PICK_PER));
    pickPage = Math.min(pickPage, pages - 1);
    const slice = found.slice(pickPage * PICK_PER, (pickPage + 1) * PICK_PER);
    $("#pickList").innerHTML = slice.length ? slice.map((it) => `<label class="pick ${it.active ? "" : "off"}">
        <input type="checkbox" value="${it.id}" ${picked.has(it.id) ? "checked" : ""} ${it.active ? "" : "disabled"}>
        <span class="timg">${it.images[0] ? `<img src="${esc(it.images[0])}" alt="" referrerpolicy="no-referrer">` : I.image}</span>
        <span class="pick-t"><b>${esc(itemTitle(it))}</b><small>${fmtPrice(it.price)} · ${it.active ? it.stock + " dona" : "yashirin"}</small><small>SKU ${esc(it.sku || "—")}</small></span>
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
  bindCatFields($("#addForm"));
  if (ev) {   // fill the form with the video being edited
    const f = $("#addForm");
    f.title.value = ev.title || "";
    f.author.value = ev.author || "";
    f.description.value = ev.description || "";
    if (cats.includes(ev.category)) {
      f.category.value = ev.category;
      f.category.dispatchEvent(new Event("change"));
      f.subcategory.value = ev.subcategory || "";
    }
    for (const p of ev.products || []) {
      if (p.kind === "myshop" && p.itemId) { picked.add(p.itemId); continue; }
      addProd();
      const c = $$(".pcard", list).at(-1);
      c.querySelector(".p-url").value = p.url || "";
      c.querySelector(".p-title").value = p.title || "";
      c.querySelector(".p-shop").value = p.shop || "";
      c.querySelector(".p-price").value = p.price ? fmtMoney(p.price) : "";
      c.querySelector(".p-old").value = p.oldPrice ? fmtMoney(p.oldPrice) : "";
      c.querySelector(".p-image").value = p.image || "";
      c.querySelector(".p-url").dispatchEvent(new Event("input", { bubbles: true }));
    }
    drawPick();
  } else if (!state.me.shop || !myItems.length) addProd();
  $("#addProd").addEventListener("click", addProd);
  list.addEventListener("click", (e) => {
    if (!e.target.closest(".rm")) return;
    e.target.closest(".pcard").remove();
    renumber();
  });
  list.addEventListener("input", (e) => {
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

  /* ---------- own video file: upload with progress, cover from a frame (made in the browser) */
  let mode = "file", upload = null, poster = "", uploading = null;
  const setMode = (m) => {
    mode = m;
    $$("#vmode button").forEach((b) => b.classList.toggle("on", b.dataset.m === m));
    $("#fileBox").hidden = m !== "file";
    $("#linkBox").hidden = m !== "link";
    if ($("#pubSec")) $("#pubSec").hidden = m !== "file";
  };
  $("#vmode").addEventListener("click", (e) => { const b = e.target.closest("[data-m]"); if (b) setMode(b.dataset.m); });
  if (!ev && !vs.upload) setMode("link");

  const fmtDur = (s) => `${Math.floor(s / 60)}:${String(Math.round(s % 60)).padStart(2, "0")}`;
  const makePoster = (vid) => new Promise((resolve) => {
    const draw = () => {
      try {
        const w = Math.min(720, vid.videoWidth), h = Math.round(vid.videoHeight * w / vid.videoWidth);
        const cv = document.createElement("canvas");
        cv.width = w; cv.height = h;
        cv.getContext("2d").drawImage(vid, 0, 0, w, h);
        cv.toBlob((b) => resolve(b), "image/jpeg", 0.82);
      } catch { resolve(null); }
    };
    if (vid.readyState >= 2 && Math.abs(vid.currentTime - Math.min(0.5, vid.duration / 2)) < 0.05) return draw();
    vid.addEventListener("seeked", draw, { once: true });
    vid.currentTime = Math.min(0.5, (vid.duration || 1) / 2);
  });
  const pickVideo = (file) => {
    if (!file) return;
    const fail = (m) => { toast(m); };
    if (!/^video\/(mp4|quicktime|webm)$/.test(file.type) && !/\.(mp4|mov|webm)$/i.test(file.name)) return fail("Faqat MP4, MOV yoki WEBM video");
    if (file.size > maxMb * 1024 * 1024) return fail(`Video ${maxMb} MB dan oshmasin`);
    uploading?.abort();
    upload = null; poster = "";
    $("#vdrop").hidden = true;
    $("#vup").hidden = false;
    $("#vname").textContent = file.name;
    $("#vbarFill").style.width = "0%";
    $("#vup").classList.remove("done", "bad");
    const vid = $("#vprev");
    URL.revokeObjectURL(vid.src);
    vid.src = URL.createObjectURL(file);
    vid.onloadedmetadata = () => {
      const vert = vid.videoHeight > vid.videoWidth;
      $("#vmeta").textContent = `${fmtDur(vid.duration)} · ${vid.videoWidth}×${vid.videoHeight} · ${(file.size / 1048576).toFixed(1)} MB`;
      const warn = [vert ? "" : "Gorizontal video lentada kesilib ko'rinadi", vid.duration > 180 ? "YouTube Shorts 3 daqiqagacha bo'ladi" : ""].filter(Boolean);
      $("#vwarn").textContent = warn.join(". ");
      makePoster(vid).then(async (b) => {
        if (!b) return;
        try { poster = await uploadImage(new File([b], "poster.jpg", { type: "image/jpeg" })); } catch { /* no cover: the feed shows a frame */ }
      });
    };
    const xhr = uploading = new XMLHttpRequest();
    xhr.open("POST", "/api/upload/video");
    xhr.setRequestHeader("Content-Type", "application/octet-stream");
    xhr.upload.onprogress = (e) => {
      if (!e.lengthComputable) return;
      const p = Math.round(e.loaded / e.total * 100);
      $("#vbarFill").style.width = p + "%";
      $("#vstatus").textContent = p < 100 ? `Yuklanmoqda… ${p}%` : "Qayta ishlanmoqda…";
    };
    xhr.onload = () => {
      uploading = null;
      let r = {};
      try { r = JSON.parse(xhr.responseText); } catch { /* not JSON */ }
      if (xhr.status >= 200 && xhr.status < 300 && r.url) {
        upload = r.url;
        $("#vup").classList.add("done");
        $("#vbarFill").style.width = "100%";
        $("#vstatus").textContent = "✓ Video yuklandi";
      } else {
        $("#vup").classList.add("bad");
        $("#vstatus").textContent = r.error || "Video yuklanmadi. Qaytadan urinib ko'ring";
      }
    };
    xhr.onerror = () => {
      uploading = null;
      $("#vup").classList.add("bad");
      $("#vstatus").textContent = "Internet aloqasi uzildi. Qaytadan urinib ko'ring";
    };
    xhr.send(file);
  };
  $("#vfile").addEventListener("change", (e) => pickVideo(e.target.files[0]));
  $("#vchange").addEventListener("click", () => $("#vfile").click());
  const drop = $("#vdrop");
  drop.addEventListener("dragover", (e) => { e.preventDefault(); drop.classList.add("over"); });
  drop.addEventListener("dragleave", () => drop.classList.remove("over"));
  drop.addEventListener("drop", (e) => { e.preventDefault(); drop.classList.remove("over"); pickVideo(e.dataTransfer.files[0]); });

  /* ---------- cross-posting: networks connected in Settings */
  const NET_IC = { telegram: "telegram", youtube: "youtube", instagram: "instagram", facebook: "facebook" };
  if ($("#pubNets")) {
    const nets = social?.networks || {};
    $("#pubNets").innerHTML = Object.entries(nets).map(([k, n]) => `<label class="pub-net ${n.connected ? "" : "na"}">
        <input type="checkbox" value="${k}" ${n.connected ? "checked" : "disabled"}>
        <span class="pn-ic kind-${k}">${I[NET_IC[k]] || icon("share", 18)}</span>
        <span class="pn-t"><b translate="no">${esc(n.name)}</b><small>${n.connected ? `<span translate="no">${esc(n.account)}</span>`
          : n.configured ? `<a href="/seller/settings#social" data-link>Ulash</a>` : "Hali sozlanmagan"}</small></span>
      </label>`).join("");
    let edited = false;
    const cap = $("#caption");
    const autoCap = () => {
      if (edited) return;
      const f = $("#addForm");
      const tags = ["#" + (f.category.value || "").toLowerCase().replace(/[^a-zа-яё0-9ʻ'ʼ]+/gi, ""), "#myshopuz"].filter((t) => t.length > 1);
      cap.value = [f.title.value.trim(), f.description.value.trim(), "🛒 myshop.uz/s/" + (shop.slug || ""), tags.join(" ")].filter(Boolean).join("\n\n");
    };
    cap.addEventListener("input", () => { edited = true; });
    $("#addForm").addEventListener("input", (e) => { if (e.target !== cap) autoCap(); });
    $("#addForm").category.addEventListener("change", autoCap);
    autoCap();
  }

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
      title: f.title.value.trim(), category: f.category.value, subcategory: f.subcategory.value,
      description: f.description.value.trim(), author: f.author.value.trim(), products,
    };
    if (ev) {
      if (payload.title.length < 3) return fail("Video sarlavhasini kiriting");
      if (!products.length) return fail("Kamida bitta mahsulotni belgilang yoki havola qo'shing");
      return withBusy($("#submitBtn"), async () => {
        try {
          const v = await api("/api/videos/" + ev.id, { method: "PUT", body: JSON.stringify(payload) });
          toast(v.moderation === "pending" ? "Saqlandi. Video qayta tekshiruvga yuborildi" : "Video saqlandi");
          state.feed = []; state.grid = []; state.home = [];
          navigate("/seller/videos");
        } catch (ex) { fail(ex.message); }
      });
    }
    if (mode === "file") {
      if (uploading) return fail("Video hali yuklanmoqda. Biroz kuting");
      if (!upload) return fail("Video faylini tanlang");
      Object.assign(payload, { upload, poster,
        publish: $$("#pubNets input:checked").map((i) => i.value), caption: $("#caption")?.value.trim() || "" });
    } else {
      payload.videoUrl = f.videoUrl.value.trim();
      const pv = parseVideo(payload.videoUrl);
      if (!pv) return fail("Video havolasi YouTube Shorts yoki Instagram Reels bo'lishi kerak");
      if (vs[pv.source] === false) return fail(`${pv.source === "youtube" ? "YouTube Shorts" : "Instagram Reels"} vaqtincha o'chirilgan`);
    }
    if (payload.title.length < 3) return fail("Video sarlavhasini kiriting");
    if (!products.length) return fail("Kamida bitta mahsulotni belgilang yoki havola qo'shing");
    withBusy($("#submitBtn"), async () => {
      try {
        const v = await post("/api/videos", payload);
        toast(v.moderation === "pending" ? "Video tekshiruvga yuborildi. Moderator tasdiqlagach, lentada chiqadi"
          : payload.publish?.length ? "Video joylashtirildi! Tarmoqlarga yuborilmoqda…" : "Video joylashtirildi!");
        state.feed = []; state.grid = []; state.home = [];
        navigate("/v/" + v.id);
      } catch (ex) { fail(ex.message); }
    });
  });
}, { auth: true });
