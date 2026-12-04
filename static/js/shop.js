"use strict";
/* login, profile, shop page, item page, cart, checkout, my orders */

/* ================================================================ login */
page(/^\/login$/, (m, params) => {
  const next = params.get("next") || "/";
  if (state.me) return navigate(next, true);
  const cfg = state.config;
  const none = !cfg.googleClientId && !cfg.telegramBot && !cfg.devLogin;
  app.innerHTML = `<div class="auth-wrap"><div class="auth-card">
    <span class="logo-mark big">${I.myshop}</span>
    <h1>myshop.uz ga kirish</h1>
    <p class="sub">Buyurtma berish, do'konlarga obuna bo'lish va o'z do'koningizni ochish uchun kiring.</p>
    <div class="auth-btns">
      ${cfg.telegramBot ? '<div id="tgLogin" class="tg-slot"></div>' : ""}
      ${cfg.googleClientId ? '<div id="gLogin" class="g-slot"></div>' : ""}
    </div>
    ${cfg.devLogin ? `<form class="form dev-login" id="devForm">
        <div class="dev-note">Sinov rejimi (--dev): parolsiz kirish</div>
        <div class="field"><label>Pochta</label><input name="email" type="email" required placeholder="siz@gmail.com"></div>
        <div class="field"><label>Ism</label><input name="name" maxlength="60" placeholder="Ismingiz"></div>
        <button class="btn btn-primary">Kirish</button>
      </form>` : ""}
    ${none ? `<p class="form-error show">Kirish usullari hali sozlanmagan. Administrator README.md bo'yicha GOOGLE_CLIENT_ID va TELEGRAM_BOT_TOKEN ni o'rnatishi kerak.</p>` : ""}
    <p class="fine">Kirish orqali siz foydalanish shartlariga rozilik bildirasiz.</p>
  </div></div>`;

  const done = (r) => {
    state.me = r.user;
    toast(`Xush kelibsiz, ${r.user.name}!`);
    navigate(next, true);
  };

  if (cfg.telegramBot) {
    window.onTelegramAuth = (user) => post("/api/auth/telegram", user).then(done).catch((err) => toast(err.message));
    const sc = document.createElement("script");
    sc.async = true;
    sc.src = "https://telegram.org/js/telegram-widget.js?22";
    sc.dataset.telegramLogin = cfg.telegramBot;
    sc.dataset.size = "large";
    sc.dataset.radius = "12";
    sc.dataset.requestAccess = "write"; // so the bot can send order notifications
    sc.dataset.onauth = "onTelegramAuth(user)";
    sc.dataset.lang = LANG;
    $("#tgLogin").appendChild(sc);
  }
  if (cfg.googleClientId) {
    const init = () => {
      google.accounts.id.initialize({
        client_id: cfg.googleClientId,
        callback: (resp) => post("/api/auth/google", { credential: resp.credential }).then(done).catch((err) => toast(err.message)),
      });
      google.accounts.id.renderButton($("#gLogin"), { theme: "filled_black", size: "large", shape: "pill", text: "signin_with", width: 280, locale: LANG === "ru" ? "ru" : "uz" });
    };
    if (window.google?.accounts) init();
    else {
      const sc = document.createElement("script");
      sc.src = "https://accounts.google.com/gsi/client";
      sc.async = true;
      sc.onload = init;
      document.head.appendChild(sc);
    }
  }
  $("#devForm")?.addEventListener("submit", (e) => {
    e.preventDefault();
    const f = e.target;
    withBusy(f.querySelector("button"), () =>
      post("/api/auth/dev", { email: f.email.value, name: f.name.value }).then(done).catch((err) => formError(f, err.message)));
  });
});

/* ================================================================ profile */
page(/^\/profile$/, () => {
  const me = state.me;
  app.innerHTML = `<div class="form-wrap">
    <h1>Profil</h1>
    <p>${esc(ROLE_NAME[me.role])} · ro'yxatdan o'tgan: ${fmtDate(me.createdAt).split(",")[0]}</p>
    <form class="form" id="profForm">
      <section class="fsec">
        <div class="prof-head">${avatarHtml(me.name, me.avatar, "avatar lg")}<div>
          ${me.email ? `<div class="acc">${icon("google", 18)} ${esc(me.email)}</div>` : ""}
          ${me.hasTelegram ? `<div class="acc"><span class="dot kind-telegram">${I.telegram}</span> Telegram${me.tgUsername ? " · @" + esc(me.tgUsername) : ""}</div>` : ""}
        </div></div>
        <div class="row2">
          <div class="field"><label>Ism</label><input name="name" maxlength="60" value="${esc(me.name)}" required></div>
          <div class="field"><label>Telefon</label><input name="phone" inputmode="tel" value="${esc(me.phone)}" placeholder="+998 90 123 45 67"></div>
        </div>
        <button class="btn btn-primary">Saqlash</button>
      </section>
    </form>
    <section class="fsec" style="margin-top:18px">
      <div class="quick-links">
        <a class="btn" href="/orders" data-link>${icon("orders")} Buyurtmalarim</a>
        <a class="btn" href="/subscriptions" data-link>${icon("users")} Obunalarim</a>
        ${me.shop ? `<a class="btn" href="/seller" data-link>${icon("store")} Sotuvchi kabineti</a>` : `<a class="btn" href="/open-shop" data-link>${icon("store")} Do'kon ochish</a>`}
        ${me.role === "admin" ? `<a class="btn" href="/admin" data-link>${icon("shield")} Admin panel</a>` : ""}
        <button class="btn danger" id="logoutBtn">${icon("logout")} Chiqish</button>
      </div>
    </section>
  </div>`;
  $("#logoutBtn").addEventListener("click", logout);
  $("#profForm").addEventListener("submit", (e) => {
    e.preventDefault();
    const f = e.target;
    withBusy(f.querySelector("button"), async () => {
      try {
        const r = await post("/api/me", { name: f.name.value, phone: f.phone.value });
        state.me = r.user;
        f.phone.value = r.user.phone;
        formError(f, "");
        renderChrome();
        toast("Saqlandi");
      } catch (err) { formError(f, err.message); }
    });
  });
}, { auth: true });

/* ================================================================ shop page */
function itemCardHtml(it) {
  const img = it.images[0];
  const off = it.oldPrice ? Math.round((1 - it.price / it.oldPrice) * 100) : 0;
  return `<div class="icard">
    <a class="icard-img" href="/p/${it.id}" data-link>
      ${img ? `<img src="${esc(img)}" alt="" loading="lazy" referrerpolicy="no-referrer">` : `<span class="noimg">${I.image}</span>`}
      ${off > 0 ? `<span class="off">−${off}%</span>` : ""}
    </a>
    <div class="icard-body">
      <div class="price">${fmtPrice(it.price)}${it.oldPrice ? `<s>${fmtMoney(it.oldPrice)}</s>` : ""}</div>
      <a class="ititle" href="/p/${it.id}" data-link>${esc(it.title)}</a>
      ${it.stock > 0 ? `<button class="btn btn-primary sm" data-act="add-cart" data-item="${it.id}">${icon("cartPlus", 18)} Savatga</button>`
                     : `<button class="btn sm" disabled>Tugagan</button>`}
    </div>
  </div>`;
}

page(/^\/s\/([a-z0-9_-]+)$/, async (m) => {
  app.innerHTML = '<div class="page"><div class="shop-hero skeleton" style="height:180px"></div></div>';
  let d;
  try { d = await api("/api/shops/" + m[1]); } catch (err) { return renderMessage("🏪", err.message); }
  const sh = d.shop;
  state.grid = d.videos;
  app.innerHTML = `<div class="page">
    ${sh.status !== "active" ? '<div class="form-error show">Bu do\'kon administrator tomonidan bloklangan va boshqalarga ko\'rinmaydi.</div>' : ""}
    <section class="shop-hero">
      ${avatarHtml(sh.name, sh.logo, "avatar xl")}
      <div class="shop-main">
        <h1>${esc(sh.name)} <span class="verified">${I.check}</span></h1>
        <div class="handle">@${esc(sh.slug)} · <b data-subs="${sh.id}">${fmtNum(sh.subscribers)}</b> obunachi · ${d.items.length} mahsulot</div>
        ${sh.description ? `<p class="shop-desc">${esc(sh.description)}</p>` : ""}
        <div class="contacts">
          ${sh.phone ? `<a href="tel:${esc(sh.phone.replace(/\s/g, ""))}">${icon("phone", 16)} ${esc(sh.phone)}</a>` : ""}
          ${sh.telegram ? `<a href="https://t.me/${esc(sh.telegram)}" target="_blank" rel="noopener">${icon("telegram", 16)} @${esc(sh.telegram)}</a>` : ""}
          ${sh.instagram ? `<a href="https://instagram.com/${esc(sh.instagram)}" target="_blank" rel="noopener">${icon("instagram", 16)} @${esc(sh.instagram)}</a>` : ""}
          ${sh.address ? `<span>${icon("pin", 16)} ${esc(sh.address)}</span>` : ""}
        </div>
      </div>
      <div class="shop-cta">
        ${sh.isOwner ? `<a class="btn" href="/seller/settings" data-link>${icon("edit", 18)} Tahrirlash</a>`
          : `<button class="btn btn-primary follow-big ${sh.subscribed ? "on" : ""}" data-act="subscribe" data-shop="${sh.id}">${sh.subscribed ? "Obunadasiz" : "Obuna bo'lish"}</button>`}
        <button class="btn" id="shareShop">${icon("share", 18)}</button>
      </div>
    </section>
    <div class="ptabs" id="shopTabs">
      <button data-t="items" class="active">Mahsulotlar (${d.items.length})</button>
      <button data-t="videos">Videolar (${d.videos.length})</button>
    </div>
    <div id="shopBody"></div>
  </div>`;
  const show = (t) => {
    $$("#shopTabs button").forEach((b) => b.classList.toggle("active", b.dataset.t === t));
    $("#shopBody").innerHTML = t === "items"
      ? (d.items.length ? `<div class="igrid">${d.items.map(itemCardHtml).join("")}</div>` : '<div class="empty"><div class="big">📦</div><p>Hali mahsulotlar yo\'q</p></div>')
      : (d.videos.length ? `<div class="grid">${d.videos.map(cardHtml).join("")}</div>` : '<div class="empty"><div class="big">🎬</div><p>Hali videolar yo\'q</p></div>');
  };
  show("items");
  $("#shopTabs").addEventListener("click", (e) => { const b = e.target.closest("button"); if (b) show(b.dataset.t); });
  $("#shareShop").addEventListener("click", () => copyText(location.origin + "/s/" + sh.slug));
});

/* ================================================================ item page */
page(/^\/p\/(\d+)$/, async (m) => {
  app.innerHTML = '<div class="page"><div class="skeleton" style="height:420px;border-radius:20px"></div></div>';
  let it;
  try { it = await api("/api/items/" + m[1]); } catch (err) { return renderMessage("📦", err.message); }
  const sh = it.shop;
  const off = it.oldPrice ? Math.round((1 - it.price / it.oldPrice) * 100) : 0;
  const imgs = it.images.length ? it.images : [""];
  state.grid = it.videos;
  app.innerHTML = `<div class="page item-page">
    ${!it.active ? '<div class="form-error show">Bu mahsulot yashirilgan — xaridorlarga ko\'rinmaydi.</div>' : ""}
    <div class="item-grid">
      <div class="gallery">
        <div class="gmain">${imgs[0] ? `<img id="gMain" src="${esc(imgs[0])}" alt="" referrerpolicy="no-referrer">` : `<span class="noimg">${I.image}</span>`}
          ${off > 0 ? `<span class="off">−${off}%</span>` : ""}</div>
        ${imgs.length > 1 ? `<div class="gthumbs">${imgs.map((u, i) => `<button class="${i ? "" : "active"}" data-src="${esc(u)}"><img src="${esc(u)}" alt="" referrerpolicy="no-referrer"></button>`).join("")}</div>` : ""}
      </div>
      <div class="item-info">
        <h1>${esc(it.title)}</h1>
        <div class="big-price">${fmtPrice(it.price)}${it.oldPrice ? `<s>${fmtPrice(it.oldPrice)}</s>` : ""}</div>
        <div class="stock ${it.stock > 0 ? "in" : "out"}">${it.stock > 0 ? `Sotuvda: ${it.stock} dona` : "Hozircha tugagan"}</div>
        ${it.stock > 0 ? `
        <div class="buy-row">
          <div class="qty"><button data-q="-1">−</button><input id="qty" value="1" inputmode="numeric"><button data-q="1">+</button></div>
          <button class="btn btn-primary" id="addBtn">${icon("cartPlus", 20)} Savatga</button>
          <button class="btn btn-light" id="buyBtn">Hoziroq xarid</button>
        </div>` : ""}
        <div class="deliv">${icon("clock", 18)} Yetkazib berish sana va vaqtini buyurtmada tanlaysiz · To'lov qabul qilganda</div>
        <a class="seller-card" href="/s/${esc(sh.slug)}" data-link>
          ${avatarHtml(sh.name, sh.logo)}
          <div><b>${esc(sh.name)}</b><small>@${esc(sh.slug)} · ${fmtNum(sh.subscribers)} obunachi</small></div>
          ${sh.isOwner ? "" : `<button class="follow ${sh.subscribed ? "on" : ""}" data-act="subscribe" data-shop="${sh.id}">${sh.subscribed ? "Obunadasiz" : "Obuna bo'lish"}</button>`}
        </a>
        ${it.description ? `<h3>Tavsif</h3><p class="item-desc">${esc(it.description)}</p>` : ""}
      </div>
    </div>
    ${it.videos.length ? `<h2 class="sec-title">Ushbu mahsulot videolarda</h2><div class="grid">${it.videos.map(cardHtml).join("")}</div>` : ""}
  </div>`;

  $(".gthumbs")?.addEventListener("click", (e) => {
    const b = e.target.closest("button");
    if (!b) return;
    $("#gMain").src = b.dataset.src;
    $$(".gthumbs button").forEach((x) => x.classList.toggle("active", x === b));
  });
  const qty = $("#qty");
  if (!qty) return;
  const clamp = () => { qty.value = Math.max(1, Math.min(it.stock, parseInt(qty.value.replace(/\D/g, "")) || 1)); };
  $(".qty").addEventListener("click", (e) => {
    const b = e.target.closest("button");
    if (!b) return;
    qty.value = (parseInt(qty.value) || 1) + Number(b.dataset.q);
    clamp();
  });
  qty.addEventListener("change", clamp);
  $("#addBtn").addEventListener("click", () => { clamp(); cartAdd(it.id, Number(qty.value)); });
  $("#buyBtn").addEventListener("click", () => { clamp(); cartAdd(it.id, Number(qty.value), true); navigate("/cart"); });
});

/* ================================================================ cart */
page(/^\/cart$/, async () => {
  app.innerHTML = '<div class="page narrow"><h1>Savat</h1><div id="cartBody"><div class="skeleton" style="height:200px;border-radius:18px"></div></div></div>';
  await renderCart();
});

async function loadCartItems() {
  if (!state.cart.length) return [];
  const items = await api("/api/items/batch", { method: "POST", body: JSON.stringify({ ids: state.cart.map((l) => l.itemId) }) });
  const byId = Object.fromEntries(items.map((i) => [i.id, i]));
  // drop lines whose item was deleted entirely
  state.cart = state.cart.filter((l) => byId[l.itemId]);
  saveCart();
  return state.cart.map((l) => ({ ...l, item: byId[l.itemId] }));
}

async function renderCart() {
  const body = $("#cartBody");
  let lines;
  try { lines = await loadCartItems(); } catch (err) { body.innerHTML = `<div class="form-error show">${esc(err.message)}</div>`; return; }
  if (!lines.length) {
    body.innerHTML = `<div class="empty"><div class="big">🛒</div><p>Savat bo'sh. Videolardagi myshop.uz mahsulotlarini savatga qo'shing.</p>
      <a class="btn btn-primary" href="/" data-link>Lentaga o'tish</a></div>`;
    return;
  }
  const groups = {};
  for (const l of lines) (groups[l.item.shop.id] ||= { shop: l.item.shop, lines: [] }).lines.push(l);
  const ok = (l) => l.item.available && l.item.stock >= l.qty;
  const total = lines.filter(ok).reduce((a, l) => a + l.item.price * l.qty, 0);
  const count = lines.filter(ok).reduce((a, l) => a + l.qty, 0);
  body.innerHTML = `<div class="cart-grid">
    <div class="cart-list">${Object.values(groups).map((g) => `
      <section class="fsec cart-shop">
        <a class="cart-shop-head" href="/s/${esc(g.shop.slug)}" data-link>${avatarHtml(g.shop.name, g.shop.logo, "avatar sm")}<b>${esc(g.shop.name)}</b></a>
        ${g.lines.map((l) => {
          const it = l.item;
          const problem = !it.available ? "Sotuvda yo'q" : it.stock < l.qty ? (it.stock ? `Faqat ${it.stock} dona qolgan` : "Tugagan") : "";
          return `<div class="cline ${problem ? "bad" : ""}" data-item="${it.id}">
            <a class="cimg" href="/p/${it.id}" data-link>${it.images[0] ? `<img src="${esc(it.images[0])}" alt="" referrerpolicy="no-referrer">` : I.image}</a>
            <div class="cinfo"><a href="/p/${it.id}" data-link>${esc(it.title)}</a>
              <div class="price">${fmtPrice(it.price)}</div>
              ${problem ? `<div class="warn">${problem}</div>` : ""}</div>
            <div class="qty sm"><button data-cq="-1">−</button><span>${l.qty}</span><button data-cq="1">+</button></div>
            <button class="icon-btn" data-crm aria-label="O'chirish">${I.trash}</button>
          </div>`;
        }).join("")}
      </section>`).join("")}
    </div>
    <aside class="fsec summary">
      <h2>Buyurtma</h2>
      <div class="sum-row"><span>Mahsulotlar (${count})</span><b>${fmtPrice(total)}</b></div>
      <div class="sum-row"><span>Yetkazib berish</span><span>Sotuvchi bilan kelishiladi</span></div>
      <div class="sum-row total"><span>Jami</span><b>${fmtPrice(total)}</b></div>
      <button class="btn btn-primary wide" id="toCheckout" ${count ? "" : "disabled"}>Rasmiylashtirish</button>
      ${Object.keys(groups).length > 1 ? `<p class="fine">Har bir do'kon uchun alohida buyurtma yaratiladi.</p>` : ""}
    </aside>
  </div>`;
  body.onclick = (e) => {
    const line = e.target.closest(".cline");
    if (!line) return;
    const id = Number(line.dataset.item);
    const l = state.cart.find((x) => x.itemId === id);
    if (e.target.closest("[data-crm]")) state.cart = state.cart.filter((x) => x.itemId !== id);
    else if (e.target.closest("[data-cq]")) {
      l.qty += Number(e.target.closest("[data-cq]").dataset.cq);
      if (l.qty < 1) state.cart = state.cart.filter((x) => x.itemId !== id);
    } else return;
    saveCart();
    renderCart();
  };
  $("#toCheckout").addEventListener("click", () => navigate("/checkout"));
}

/* ================================================================ checkout */
page(/^\/checkout$/, async () => {
  const lines = (await loadCartItems().catch(() => [])).filter((l) => l.item.available && l.item.stock >= l.qty);
  if (!lines.length) return navigate("/cart", true);
  const cfg = state.config, me = state.me;
  const total = lines.reduce((a, l) => a + l.item.price * l.qty, 0);
  const today = new Date(Date.now() + 5 * 3600e3).toISOString().slice(0, 10); // Tashkent date
  const max = new Date(Date.now() + 5 * 3600e3 + 30 * 86400e3).toISOString().slice(0, 10);
  const tomorrow = new Date(Date.now() + 5 * 3600e3 + 86400e3).toISOString().slice(0, 10);
  const last = store.get("lastAddress", {});
  app.innerHTML = `<div class="page narrow"><h1>Buyurtmani rasmiylashtirish</h1>
    <div class="cart-grid">
      <form class="form" id="coForm" novalidate>
        <section class="fsec">
          <h2>Qabul qiluvchi</h2>
          <div class="row2">
            <div class="field"><label>Ism-familiya *</label><input name="name" maxlength="60" value="${esc(last.name || me.name)}" required></div>
            <div class="field"><label>Telefon *</label><input name="phone" inputmode="tel" value="${esc(last.phone || me.phone)}" placeholder="+998 90 123 45 67" required></div>
          </div>
        </section>
        <section class="fsec">
          <h2>Yetkazib berish manzili</h2>
          <div class="field"><label>Viloyat *</label><select name="region" required><option value="">Tanlang…</option>${cfg.regions.map((r) => `<option ${r === last.region ? "selected" : ""}>${esc(r)}</option>`).join("")}</select></div>
          <div class="field"><label>Manzil *</label><textarea name="address" maxlength="300" placeholder="Tuman, ko'cha, uy, xonadon, mo'ljal" required>${esc(last.address || "")}</textarea></div>
        </section>
        <section class="fsec">
          <h2>Yetkazib berish vaqti</h2>
          <div class="field"><label>Sana *</label><input name="deliveryDate" type="date" min="${today}" max="${max}" value="${tomorrow}" required></div>
          <div class="field"><label>Vaqt oralig'i *</label>
            <div class="slots">${cfg.slots.map((s, i) => `<label class="slot"><input type="radio" name="deliveryTime" value="${esc(s)}" ${i === 1 ? "checked" : ""}><span>${esc(s)}</span></label>`).join("")}</div></div>
          <div class="field"><label>Izoh</label><textarea name="comment" maxlength="500" placeholder="Masalan: qo'ng'iroq qilib keling"></textarea></div>
        </section>
        <section class="fsec pay-note">${icon("box", 22)}<div><b>To'lov — mahsulotni qabul qilganda</b><br><small>Naqd pul yoki karta orqali kuryerga to'laysiz.</small></div></section>
      </form>
      <aside class="fsec summary">
        <h2>Mahsulotlar</h2>
        ${lines.map((l) => `<div class="sum-item"><span>${esc(l.item.title)} × ${l.qty}</span><b>${fmtPrice(l.item.price * l.qty)}</b></div>`).join("")}
        <div class="sum-row total"><span>Jami</span><b>${fmtPrice(total)}</b></div>
        <button class="btn btn-primary wide" id="placeBtn">Buyurtma berish</button>
        <div class="form-error" id="coErr"></div>
      </aside>
    </div></div>`;

  $("#placeBtn").addEventListener("click", () => {
    const f = $("#coForm");
    const payload = {
      name: f.name.value.trim(), phone: f.phone.value.trim(), region: f.region.value,
      address: f.address.value.trim(), deliveryDate: f.deliveryDate.value,
      deliveryTime: f.deliveryTime.value, comment: f.comment.value.trim(),
      items: lines.map((l) => ({ itemId: l.item.id, qty: l.qty })),
    };
    const err = $("#coErr");
    const show = (m) => { err.textContent = m; err.classList.add("show"); };
    if (payload.name.length < 2) return show("Ism-familiyangizni kiriting");
    if (payload.phone.replace(/\D/g, "").length < 9) return show("Telefon raqamini kiriting");
    if (!payload.region) return show("Viloyatni tanlang");
    if (payload.address.length < 5) return show("Manzilni to'liq yozing");
    withBusy($("#placeBtn"), async () => {
      try {
        const r = await post("/api/orders", payload);
        store.set("lastAddress", { name: payload.name, phone: payload.phone, region: payload.region, address: payload.address });
        const ordered = new Set(payload.items.map((i) => i.itemId));
        state.cart = state.cart.filter((l) => !ordered.has(l.itemId));
        saveCart();
        toast(r.orders.length > 1 ? `${r.orders.length} ta buyurtma qabul qilindi!` : "Buyurtma qabul qilindi!");
        navigate("/orders?new=" + r.orders.join(","));
      } catch (e) { show(e.message); }
    });
  });
}, { auth: true });

/* ================================================================ my orders */
const statusBadge = (o) => `<span class="status st-${o.status}">${esc(o.statusLabel)}</span>`;

function timelineHtml(o) {
  return `<ol class="timeline">${o.events.map((e) => `<li class="st-${e.status}"><b>${esc(e.label)}</b>
    <small>${fmtDate(e.createdAt)}${e.actor === "seller" ? " · sotuvchi" : e.actor === "admin" ? " · admin" : ""}</small>
    ${e.note ? `<div class="note">${esc(e.note)}</div>` : ""}</li>`).join("")}</ol>`;
}

function orderItemsHtml(o) {
  return o.items.map((i) => `<div class="oitem">
    <span class="oimg">${i.image ? `<img src="${esc(i.image)}" alt="" referrerpolicy="no-referrer">` : I.image}</span>
    <span class="otitle">${i.itemId ? `<a href="/p/${i.itemId}" data-link>${esc(i.title)}</a>` : esc(i.title)}</span>
    <span class="oqty">${i.qty} × ${fmtMoney(i.price)}</span><b>${fmtPrice(i.price * i.qty)}</b></div>`).join("");
}

page(/^\/orders$/, async (m, params) => {
  const fresh = new Set((params.get("new") || "").split(",").map(Number));
  app.innerHTML = '<div class="page narrow"><h1>Buyurtmalarim</h1><div id="ordersBody"><div class="skeleton" style="height:200px;border-radius:18px"></div></div></div>';
  const load = async () => {
    const orders = await api("/api/orders").catch((e) => { toast(e.message); return []; });
    const body = $("#ordersBody");
    if (!body) return;
    if (!orders.length) {
      body.innerHTML = `<div class="empty"><div class="big">📦</div><p>Hali buyurtmalar yo'q.</p><a class="btn btn-primary" href="/" data-link>Xarid qilish</a></div>`;
      return;
    }
    body.innerHTML = orders.map((o) => `<article class="order fsec ${fresh.has(o.id) ? "fresh" : ""}">
      <header class="order-head">
        <div><b>Buyurtma #${o.id}</b> ${statusBadge(o)}<small>${fmtDate(o.createdAt)}</small></div>
        <a class="order-shop" href="/s/${esc(o.shop.slug)}" data-link>${esc(o.shop.name)}</a>
      </header>
      ${orderItemsHtml(o)}
      <div class="order-meta">
        <span>${icon("pin", 16)} ${esc(o.customer.region)}, ${esc(o.customer.address)}</span>
        <span>${icon("clock", 16)} ${fmtDay(o.deliveryDate)}, ${esc(o.deliveryTime)}</span>
        <span>${icon("phone", 16)} ${esc(o.customer.phone)}</span>
      </div>
      <div class="order-foot">
        <div class="order-total">Jami: <b>${fmtPrice(o.total)}</b></div>
        ${o.shop.phone ? `<a class="btn sm" href="tel:${esc(o.shop.phone.replace(/\s/g, ""))}">${icon("phone", 16)} Sotuvchi</a>` : ""}
        ${o.shop.telegram ? `<a class="btn sm" href="https://t.me/${esc(o.shop.telegram)}" target="_blank" rel="noopener">${icon("telegram", 16)} Yozish</a>` : ""}
        ${o.status === "new" ? `<button class="btn sm danger" data-cancel="${o.id}">Bekor qilish</button>` : ""}
      </div>
      <details><summary>Buyurtma tarixi</summary>${timelineHtml(o)}</details>
    </article>`).join("");
  };
  await load();
  $("#ordersBody").addEventListener("click", async (e) => {
    const b = e.target.closest("[data-cancel]");
    if (!b || !confirm("Buyurtmani bekor qilasizmi?")) return;
    try { await post(`/api/orders/${b.dataset.cancel}/cancel`); toast("Buyurtma bekor qilindi"); load(); }
    catch (err) { toast(err.message); }
  });
}, { auth: true });
