"use strict";
/* login, profile, shop page, item page, cart, checkout, my orders */

/* ================================================================ login */
page(/^\/login$/, (m, params) => loginPage(params));
/* the admin panel's own sign-in address: works while the site is closed for maintenance, lets in staff only */
page(/^\/admin\/login$/, (m, params) => loginPage(params, true));

function loginPage(params, admin = false) {
  const next = params.get("next") || (admin ? "/admin" : "/");
  if (state.me && (!admin || isStaff())) return navigate(next, true);
  const cfg = state.config;
  const social = cfg.googleClientId || cfg.telegramBot;
  if (admin && state.me) {   // signed in, but not as staff
    app.innerHTML = `<div class="auth-wrap"><div class="auth-card admin-auth">
      <span class="logo-mark big adm">${I.shield}</span>
      <h1>Admin panel</h1>
      <p class="form-error show">Bu hisobda admin paneliga kirish huquqi yo'q.</p>
      <p class="sub" translate="no">${esc(state.me.name || state.me.email || "")}</p>
      <button class="btn btn-primary" id="otherAcc">Boshqa hisob bilan kirish</button>
    </div></div>`;
    $("#otherAcc").addEventListener("click", async () => { await post("/api/auth/logout").catch(() => {}); state.me = null; route(); });
    return;
  }
  app.innerHTML = `<div class="auth-wrap"><div class="auth-card ${admin ? "admin-auth" : ""}">
    ${admin ? `<span class="logo-mark big adm">${I.shield}</span>
    <h1>Admin panelga kirish</h1>
    <p class="sub">Faqat administrator va moderatorlar uchun.</p>` : `<span class="logo-mark big">${I.myshop}</span>
    <h1>myshop.uz ga kirish</h1>
    <p class="sub">Buyurtma berish, do'konlarga obuna bo'lish va o'z do'koningizni ochish uchun kiring.</p>`}
    ${admin ? "" : `<div class="seg auth-seg"><button type="button" data-mode="login" class="on">Kirish</button><button type="button" data-mode="register">Ro'yxatdan o'tish</button></div>`}
    <form class="form auth-form" id="authForm" data-mode="login">
      <div class="field reg-only"><label>Ism</label><input name="name" maxlength="60" autocomplete="name" placeholder="Ismingiz"></div>
      <div class="field"><label>Pochta</label><input name="email" type="email" required maxlength="120" autocomplete="email" placeholder="siz@gmail.com"></div>
      <div class="field"><label>Parol</label><input name="password" type="password" required maxlength="200" autocomplete="current-password"></div>
      <p class="hint reg-only">Kamida 8 belgi, harf va raqam aralash. Pochtangizga tasdiqlash kodi yuboriladi.</p>
      <button class="btn btn-primary" type="submit">Kirish</button>
      <button type="button" class="link auth-forgot log-only" id="forgotBtn">Parolni unutdingizmi?</button>
    </form>
    ${social ? `<div class="auth-or"><span>yoki</span></div>
    <div class="auth-btns">
      ${cfg.googleClientId ? '<div id="gLogin" class="g-slot"></div>' : ""}
      ${cfg.telegramBot ? '<div id="tgLogin" class="tg-slot"></div>' : ""}
    </div>` : ""}
    ${admin ? "" : `<p class="fine">Kirish orqali siz <a href="/terms" data-link>Foydalanuvchi shartnomasi</a> va <a href="/privacy" data-link>Maxfiylik siyosati</a>ga rozilik bildirasiz.</p>`}
  </div></div>`;

  const done = (r) => {
    state.me = r.user;
    if (admin && !isStaff()) return route();   // «no access» card above
    toast(`Xush kelibsiz, ${r.user.name}!`);
    navigate(next, true);
  };

  const form = $("#authForm");
  const setMode = (mode) => {
    form.dataset.mode = mode;
    form.name.required = mode === "register";
    form.password.autocomplete = mode === "register" ? "new-password" : "current-password";
    form.querySelector("button[type=submit]").textContent = mode === "register" ? "Ro'yxatdan o'tish" : "Kirish";
    $$(".auth-seg button").forEach((b) => b.classList.toggle("on", b.dataset.mode === mode));
    formError(form, "");
  };
  $$(".auth-seg button").forEach((b) => b.addEventListener("click", () => setMode(b.dataset.mode)));
  if (!admin && params.get("mode") === "register") setMode("register");
  form.addEventListener("submit", (e) => {
    e.preventDefault();
    const reg = form.dataset.mode === "register";
    const body = { email: form.email.value.trim(), password: form.password.value };
    if (reg) body.name = form.name.value.trim();
    withBusy(form.querySelector("button[type=submit]"), () =>
      post(reg ? "/api/auth/register" : "/api/auth/login", body)
        .then((r) => (r.pending ? codeStep({ purpose: "register", email: r.email, wait: r.resendIn, resend: () => post("/api/auth/register", body) }) : done(r)))
        .catch((err) => formError(form, err.message)));
  });
  $("#forgotBtn").addEventListener("click", () => resetStep(form.email.value.trim()));

  /* the card's body is swapped for one step: e-mail code, forgotten password */
  const card = $(".auth-card");
  const stepView = (html) => {
    $$(".auth-card > :not(.logo-mark):not(h1):not(.auth-step)").forEach((el) => { el.dataset.stepHid = "1"; el.style.display = "none"; });
    card.insertAdjacentHTML("beforeend", `<div class="auth-step">${html}
      <button type="button" class="link auth-back">← Orqaga</button></div>`);
    const step = $(".auth-step", card);
    $(".auth-back", step).addEventListener("click", () => {
      step.remove();
      $$(".auth-card > [data-step-hid]").forEach((el) => { delete el.dataset.stepHid; el.style.display = ""; });
    });
    return step;
  };

  function resetStep(email) {
    const step = stepView(`<p class="sub">Pochtangizni kiriting — unga parolni tiklash kodi yuboriladi.</p>
      <form class="form auth-form" id="resetForm" novalidate>
        <div class="field"><label>Pochta</label><input name="email" type="email" required maxlength="120" autocomplete="email" placeholder="siz@gmail.com" value="${esc(email)}"></div>
        <div class="form-error"></div>
        <button class="btn btn-primary" type="submit">Kod yuborish</button>
      </form>`);
    const f = $("#resetForm", step);
    f.email.focus();
    f.addEventListener("submit", (e) => {
      e.preventDefault();
      const body = { email: f.email.value.trim() };
      withBusy(f.querySelector("button[type=submit]"), () => post("/api/auth/reset", body)
        .then((r) => { step.remove(); codeStep({ purpose: "reset", email: r.email, wait: r.resendIn, resend: () => post("/api/auth/reset", body) }); })
        .catch((err) => formError(f, err.message)));
    });
  }

  function codeStep({ purpose, email, wait, resend }) {
    $(".auth-step", card)?.remove();
    const reset = purpose === "reset";
    const step = stepView(`<p class="sub"><b translate="no">${esc(email)}</b> manziliga 6 xonali kod yuborildi.
        Xat kelmasa, «Spam» papkasini ham tekshiring.</p>
      <form class="form auth-form" id="codeForm" novalidate>
        <div class="field"><label>Tasdiqlash kodi</label>
          <input name="code" class="code-input" inputmode="numeric" autocomplete="one-time-code" maxlength="6" pattern="[0-9]{6}" placeholder="••••••" required></div>
        ${reset ? `<div class="field"><label>Yangi parol</label><input name="password" type="password" required maxlength="200" autocomplete="new-password"></div>
        <p class="hint">Kamida 8 belgi, harf va raqam aralash.</p>` : ""}
        <div class="form-error"></div>
        <button class="btn btn-primary" type="submit">${reset ? "Parolni saqlash" : "Tasdiqlash"}</button>
        <button type="button" class="link auth-resend" disabled></button>
      </form>`);
    const f = $("#codeForm", step);
    const again = $(".auth-resend", f);
    let timer;
    const countdown = (sec) => {
      clearInterval(timer);
      const tick = () => {
        if (!step.isConnected) return clearInterval(timer);
        again.disabled = sec > 0;
        again.textContent = sec > 0 ? `${tr("Kodni qayta yuborish")} (${sec})` : tr("Kodni qayta yuborish");
        if (sec-- <= 0) clearInterval(timer);
      };
      tick();
      timer = setInterval(tick, 1000);
    };
    countdown(wait || 60);
    again.addEventListener("click", () => withBusy(again, () => resend()
      .then((r) => { toast("Yangi kod yuborildi"); formError(f, ""); setTimeout(() => countdown(r.resendIn || 60)); })
      .catch((err) => formError(f, err.message))));
    f.code.focus();
    f.code.addEventListener("input", () => {
      f.code.value = f.code.value.replace(/\D/g, "").slice(0, 6);
      if (!reset && f.code.value.length === 6) f.requestSubmit();
    });
    f.addEventListener("submit", (e) => {
      e.preventDefault();
      if (f.code.value.length !== 6) return formError(f, "6 xonali kodni kiriting");
      const body = { email, code: f.code.value };
      if (reset) body.password = f.password.value;
      withBusy(f.querySelector("button[type=submit]"), () =>
        post(reset ? "/api/auth/reset/confirm" : "/api/auth/register/verify", body)
          .then((r) => { clearInterval(timer); if (reset) toast("Parol yangilandi"); done(r); })
          .catch((err) => formError(f, err.message)));
    });
  }

  if (cfg.telegramBot && social) {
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
  if (cfg.googleClientId && social) {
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
}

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
    ${me.email ? `<form class="form" id="pwForm" style="margin-top:18px">
      <section class="fsec">
        <h3>${me.hasPassword ? "Parolni o'zgartirish" : "Parol o'rnatish"}</h3>
        ${me.hasPassword ? "" : `<p class="hint">Parol o'rnatsangiz, pochta va parol bilan ham kira olasiz.</p>`}
        <input type="email" name="username" value="${esc(me.email)}" autocomplete="username" hidden>
        <div class="row2">
          ${me.hasPassword ? `<div class="field"><label>Joriy parol</label><input name="current" type="password" required autocomplete="current-password"></div>` : ""}
          <div class="field"><label>Yangi parol</label><input name="password" type="password" required autocomplete="new-password"></div>
        </div>
        <p class="hint">Kamida 8 belgi, harf va raqam aralash.</p>
        <button class="btn btn-primary">Saqlash</button>
      </section>
    </form>` : ""}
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
  $("#pwForm")?.addEventListener("submit", (e) => {
    e.preventDefault();
    const f = e.target;
    withBusy(f.querySelector("button"), async () => {
      try {
        await post("/api/me/password", { current: f.current?.value || "", password: f.password.value });
        const first = !state.me.hasPassword;
        state.me.hasPassword = true;
        toast(first ? "Parol o'rnatildi" : "Parol o'zgartirildi");
        if (first) route(); else { f.reset(); formError(f, ""); }
      } catch (err) { formError(f, err.message); }
    });
  });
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
      <div class="price">${it.options?.length ? "dan " : ""}${fmtPrice(it.price)}${it.oldPrice ? `<s>${fmtMoney(it.oldPrice)}</s>` : ""}</div>
      <a class="ititle" href="/p/${it.id}" data-link>${esc(itemTitle(it))}</a>
      ${classifieds() ? `<button class="btn btn-primary sm" data-chat-item="${it.id}">${icon("chat", 18)} Yozish</button>`
        : it.stock <= 0 ? `<button class="btn sm" disabled>Tugagan</button>`
        : it.options?.length ? `<button class="btn btn-primary sm" data-act="pick-variant" data-item="${it.id}">${icon("cartPlus", 18)} Tanlash</button>`
        : `<button class="btn btn-primary sm" data-act="add-cart" data-item="${it.id}">${icon("cartPlus", 18)} Savatga</button>`}
    </div>
  </div>`;
}

page(/^\/s\/([a-z0-9_-]+)$/, async (m) => {
  app.innerHTML = '<div class="page"><div class="shop-hero skeleton" style="height:180px"></div></div>';
  let d;
  try { d = await api("/api/shops/" + m[1]); } catch (err) { return renderMessage("🏪", err.message); }
  const sh = d.shop;
  setTitle(sh.name);
  state.grid = d.videos;
  app.innerHTML = `<div class="page">
    ${sh.status !== "active" ? '<div class="form-error show">Bu do\'kon administrator tomonidan bloklangan va boshqalarga ko\'rinmaydi.</div>' : ""}
    <section class="shop-hero">
      ${avatarHtml(sh.name, sh.logo, "avatar xl")}
      <div class="shop-main">
        <h1>${esc(sh.name)} ${vmark(sh)}</h1>
        ${sh.verified ? '<div class="vbadge">Tasdiqlangan sotuvchi — hujjatlari moderator tomonidan tekshirilgan</div>' : ""}
        <div class="handle">@${esc(sh.slug)} · <b data-subs="${sh.id}">${fmtNum(sh.subscribers)}</b> obunachi · ${d.items.length} mahsulot
          ${sh.rating?.count ? `· <button type="button" class="link shop-rate">★ <b>${sh.rating.avg}</b> <span>(${sh.rating.count} baho)</span></button>` : ""}</div>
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
          : `<button class="btn btn-primary follow-big ${sh.subscribed ? "on" : ""}" data-act="subscribe" data-shop="${sh.id}">${sh.subscribed ? "Obunadasiz" : "Obuna bo'lish"}</button>
             <button class="btn" data-chat-shop="${sh.id}">${icon("chat", 18)} Yozish</button>`}
        <button class="btn" id="shareShop">${icon("share", 18)}</button>
        ${sh.isOwner ? "" : reportBtn("shop", sh.id, sh.name, "btn icon-only")}
      </div>
    </section>
    <div class="ptabs" id="shopTabs">
      <button data-t="items" class="active">Mahsulotlar (${d.items.length})</button>
      <button data-t="videos">Videolar (${d.videos.length})</button>
      ${sh.rating?.count ? `<button data-t="reviews">Baholar (${sh.rating.count})</button>` : ""}
    </div>
    <div id="shopBody"></div>
  </div>`;
  const show = async (t) => {
    $$("#shopTabs button").forEach((b) => b.classList.toggle("active", b.dataset.t === t));
    if (t === "reviews") {   // buyers' ratings after delivery
      $("#shopBody").innerHTML = '<div class="skeleton" style="height:160px;border-radius:16px"></div>';
      const r = await api(`/api/shops/${sh.id}/reviews`).catch(() => ({ reviews: [] }));
      $("#shopBody").innerHTML = `<div class="rv-sum">${starsHtml(Math.round(r.rating?.avg || 0), "big")} <b>${r.rating?.avg || "—"}</b> <span class="muted">${r.rating?.count || 0} ta baho</span></div>
        <div class="rv-list">${r.reviews.map((v) => `<article class="rv"><header>${starsHtml(v.rating)} <b translate="no">${esc(v.user)}</b><small>${fmtDate(v.createdAt).split(",")[0]}</small></header>
          ${v.text ? `<p translate="no">${esc(v.text)}</p>` : ""}${v.reply ? `<div class="rv-reply"><b>Sotuvchi javobi</b><p translate="no">${esc(v.reply)}</p></div>` : ""}</article>`).join("")}</div>`;
      return;
    }
    $("#shopBody").innerHTML = t === "items"
      ? (d.items.length ? `<div class="igrid">${d.items.map(itemCardHtml).join("")}</div>` : '<div class="empty"><div class="big">📦</div><p>Hali mahsulotlar yo\'q</p></div>')
      : (d.videos.length ? `<div class="grid">${d.videos.map(cardHtml).join("")}</div>` : '<div class="empty"><div class="big">🎬</div><p>Hali videolar yo\'q</p></div>');
  };
  show("items");
  $("#shopTabs").addEventListener("click", (e) => { const b = e.target.closest("button"); if (b) show(b.dataset.t); });
  $(".shop-rate")?.addEventListener("click", () => { show("reviews"); $("#shopTabs").scrollIntoView({ behavior: "smooth" }); });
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
  const hasV = it.options.length > 0;
  const vars = it.variants || [];
  const sel = it.options.map((o) => (o.values.length === 1 ? o.values[0].uz : null));
  const desc = L(it.description, it.descriptionRu);
  setTitle(L(it.title, it.titleRu));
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
        <h1>${esc(itemTitle(it))}</h1>
        <div class="big-price" id="bigPrice"></div>
        <div class="stock" id="stockLine"></div>
        ${hasV ? `<div class="vopts" id="vopts">${it.options.map((o, i) => `<div class="vopt" data-i="${i}">
            <div class="vopt-h">${esc(L(o.name.uz, o.name.ru))}: <b data-selname></b></div>
            <div class="vvals">${o.values.map((v) => `<button type="button" class="vval" data-v="${esc(v.uz)}">${esc(L(v.uz, v.ru))}</button>`).join("")}</div>
          </div>`).join("")}</div>` : ""}
        ${classifieds() ? `${contactBtns(sh, it.id)}
        <div class="deliv">${icon("clock", 18)} Narx, yetkazib berish va to'lovni sotuvchi bilan o'zingiz kelishasiz</div>` : ""}
        ${!classifieds() && it.stock > 0 ? `
        <div class="buy-row">
          <div class="qty"><button data-q="-1">−</button><input id="qty" value="1" inputmode="numeric"><button data-q="1">+</button></div>
          <button class="btn btn-primary" id="addBtn">${icon("cartPlus", 20)} Savatga</button>
          <button class="btn btn-light" id="buyBtn">Hoziroq xarid</button>
        </div>` : ""}
        ${classifieds() ? "" : `<div class="deliv">${icon("clock", 18)} Yetkazib berish sana va vaqtini buyurtmada tanlaysiz · To'lov qabul qilganda</div>`}
        <a class="seller-card" href="/s/${esc(sh.slug)}" data-link>
          ${avatarHtml(sh.name, sh.logo)}
          <div><b>${esc(sh.name)} ${vmark(sh, "sm")}</b><small>@${esc(sh.slug)} · ${fmtNum(sh.subscribers)} obunachi</small></div>
          ${sh.isOwner ? "" : `<button class="follow ${sh.subscribed ? "on" : ""}" data-act="subscribe" data-shop="${sh.id}">${sh.subscribed ? "Obunadasiz" : "Obuna bo'lish"}</button>`}
        </a>
        ${sh.isOwner || classifieds() ? "" : `<button class="btn chat-ask" data-chat-shop="${sh.id}" data-chat-item="${it.id}">${icon("chat", 18)} Sotuvchiga savol berish</button>`}
        ${classifieds() && !sh.isOwner ? SAFETY_NOTE : ""}
        ${desc ? `<h3>Tavsif</h3><p class="item-desc">${esc(desc)}</p>` : ""}
        ${sh.isOwner ? "" : `<div class="report-row">${reportBtn("item", it.id, itemTitle(it))}</div>`}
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
  /* variants: pick a value per characteristic -> price / stock / SKU of that variant */
  const current = () => (hasV && sel.every(Boolean) ? vars.find((v) => v.values.every((x, i) => x === sel[i])) : null);
  const canBuy = (v) => v && v.active && v.stock > 0;
  const update = () => {
    const v = current();
    const live = vars.filter((x) => x.active);
    let priceHtml;
    if (v) priceHtml = `${fmtPrice(v.price)}${v.oldPrice ? `<s>${fmtPrice(v.oldPrice)}</s>` : ""}`;
    else if (hasV && live.length) {
      const lo = Math.min(...live.map((x) => x.price)), hi = Math.max(...live.map((x) => x.price));
      priceHtml = lo === hi ? fmtPrice(lo) : `dan ${fmtPrice(lo)}`;
    } else priceHtml = `${fmtPrice(it.price)}${it.oldPrice ? `<s>${fmtPrice(it.oldPrice)}</s>` : ""}`;
    $("#bigPrice").innerHTML = priceHtml;
    const stock = v ? (v.active ? v.stock : 0) : it.stock;
    const line = $("#stockLine");
    line.className = "stock " + (stock > 0 ? "in" : "out");
    line.textContent = hasV && !v ? (it.stock > 0 ? "Variantni tanlang" : "Hozircha tugagan")
      : stock > 0 ? `Sotuvda: ${stock} dona` : (hasV ? "Bu variant tugagan" : "Hozircha tugagan");
    if (v) line.insertAdjacentHTML("beforeend", ` <small class="muted">· SKU ${esc(v.sku)}</small>`);
    $$(".vopt").forEach((box) => {
      const i = Number(box.dataset.i);
      const o = it.options[i];
      box.querySelector("[data-selname]").textContent = sel[i] ? L(sel[i], o.values.find((x) => x.uz === sel[i])?.ru) : "";
      box.querySelectorAll(".vval").forEach((b) => {
        const val = b.dataset.v;
        const ok = vars.some((x) => canBuy(x) && x.values[i] === val && x.values.every((y, j) => j === i || !sel[j] || sel[j] === y));
        b.classList.toggle("on", sel[i] === val);
        b.classList.toggle("na", !ok);
      });
    });
    const q = $("#qty");
    if (q) q.value = Math.max(1, Math.min(v ? v.stock : it.stock, parseInt(q.value) || 1));
  };
  $("#vopts")?.addEventListener("click", (e) => {
    const b = e.target.closest(".vval");
    if (!b) return;
    const i = Number(b.closest(".vopt").dataset.i);
    sel[i] = sel[i] === b.dataset.v ? null : b.dataset.v;
    update();
  });
  update();

  const qty = $("#qty");
  if (!qty) return;
  const maxQty = () => (current()?.stock ?? it.stock);
  const clamp = () => { qty.value = Math.max(1, Math.min(maxQty(), parseInt(qty.value.replace(/\D/g, "")) || 1)); };
  const pick = () => {
    if (!hasV) return { id: null };
    const missing = it.options.filter((o, i) => !sel[i]).map((o) => L(o.name.uz, o.name.ru));
    if (missing.length) { toast(`Tanlang: ${missing.join(", ")}`); return null; }
    const v = current();
    if (!canBuy(v)) { toast("Bu variant tugagan"); return null; }
    return v;
  };
  $(".qty").addEventListener("click", (e) => {
    const b = e.target.closest("button");
    if (!b) return;
    qty.value = (parseInt(qty.value) || 1) + Number(b.dataset.q);
    clamp();
  });
  qty.addEventListener("change", clamp);
  $("#addBtn").addEventListener("click", () => { const v = pick(); if (!v) return; clamp(); cartAdd(it.id, Number(qty.value), false, v.id, { title: itemTitle(it), image: it.images[0], variant: v.id ? variantLabel(it, v) : "" }); });
  $("#buyBtn").addEventListener("click", () => { const v = pick(); if (!v) return; clamp(); cartAdd(it.id, Number(qty.value), true, v.id); navigate("/cart"); });
});

/* ================================================================ cart */
page(/^\/cart$/, async () => {
  if (classifieds()) return navigate("/", true);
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
  return state.cart.map((l) => cartLine({ ...l, item: byId[l.itemId] }));
}

/** price / stock / availability of a cart line (respecting the chosen variant) */
function cartLine(l) {
  const it = l.item;
  const needsV = it.options?.length > 0;
  const v = l.variantId ? (it.variants || []).find((x) => x.id === l.variantId) : null;
  return {
    ...l, v, key: `${l.itemId}:${l.variantId || 0}`,
    price: v ? v.price : it.price,
    stock: v ? v.stock : it.stock,
    available: it.available && (!needsV || (v && v.active)),
    label: v ? variantLabel(it, v) : "",
    needsChoice: needsV && !v,
  };
}
const sameLine = (a, b) => a.itemId === b.itemId && (a.variantId || 0) === (b.variantId || 0);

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
  const ok = (l) => l.available && l.stock >= l.qty;
  const total = lines.filter(ok).reduce((a, l) => a + l.price * l.qty, 0);
  const count = lines.filter(ok).reduce((a, l) => a + l.qty, 0);
  body.innerHTML = `<div class="cart-grid">
    <div class="cart-list">${Object.values(groups).map((g) => `
      <section class="fsec cart-shop">
        <div class="cart-shop-top">
          <a class="cart-shop-head" href="/s/${esc(g.shop.slug)}" data-link>${avatarHtml(g.shop.name, g.shop.logo, "avatar sm")}<b>${esc(g.shop.name)}</b></a>
          <button type="button" class="cart-clear" data-cclear="${g.shop.id}">${I.trash}<span>Barchasini o'chirish</span></button>
        </div>
        ${g.lines.map((l) => {
          const it = l.item;
          const problem = l.needsChoice ? "Variantni tanlang" : !l.available ? "Sotuvda yo'q"
            : l.stock < l.qty ? (l.stock ? `Faqat ${l.stock} dona qolgan` : "Tugagan") : "";
          return `<div class="cline ${problem ? "bad" : ""}" data-key="${l.key}">
            <a class="cimg" href="/p/${it.id}" data-link>${it.images[0] ? `<img src="${esc(it.images[0])}" alt="" referrerpolicy="no-referrer">` : I.image}</a>
            <div class="cinfo"><a href="/p/${it.id}" data-link>${esc(itemTitle(it))}</a>
              ${l.label ? `<div class="vlabel">${esc(l.label)}</div>` : ""}
              <div class="price">${fmtPrice(l.price)}</div>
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
    const clear = e.target.closest("[data-cclear]");
    if (clear) {
      const shopId = Number(clear.dataset.cclear);
      const ids = new Set(lines.filter((l) => l.item.shop.id === shopId).map((l) => l.itemId));
      const n = state.cart.filter((x) => ids.has(x.itemId)).length;
      const d = modal(`<h2>Savatni tozalash</h2>
        <p class="sub">Bu do'kondagi ${n} ta mahsulot savatdan o'chiriladi.</p>
        <div class="modal-foot"><button type="button" class="btn" data-x>Bekor qilish</button>
          <button type="button" class="btn btn-danger" data-ok>O'chirish</button></div>`);
      d.addEventListener("click", (ev) => {
        if (ev.target.closest("[data-x]")) return d.close();
        if (!ev.target.closest("[data-ok]")) return;
        state.cart = state.cart.filter((x) => !ids.has(x.itemId));
        saveCart();
        d.close();
        renderCart();
      });
      return;
    }
    const line = e.target.closest(".cline");
    if (!line) return;
    const [itemId, variantId] = line.dataset.key.split(":").map(Number);
    const key = { itemId, variantId };
    const l = state.cart.find((x) => sameLine(x, key));
    if (e.target.closest("[data-crm]")) state.cart = state.cart.filter((x) => !sameLine(x, key));
    else if (e.target.closest("[data-cq]")) {
      l.qty += Number(e.target.closest("[data-cq]").dataset.cq);
      if (l.qty < 1) state.cart = state.cart.filter((x) => !sameLine(x, key));
    } else return;
    saveCart();
    renderCart();
  };
  $("#toCheckout").addEventListener("click", () => navigate("/checkout"));
}

/* ================================================================ checkout */
page(/^\/checkout$/, async () => {
  if (classifieds()) return navigate("/", true);
  const lines = (await loadCartItems().catch(() => [])).filter((l) => l.available && l.stock >= l.qty);
  if (!lines.length) return navigate("/cart", true);
  const cfg = state.config, me = state.me;
  const total = lines.reduce((a, l) => a + l.price * l.qty, 0);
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
          <div class="field"><label>Viloyat *</label><select name="region" required><option value="">Tanlang…</option>${cfg.regions.map((r) => `<option value="${esc(r)}" ${r === last.region ? "selected" : ""}>${esc(r)}</option>`).join("")}</select></div>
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
        ${lines.map((l) => `<div class="sum-item"><span>${esc(itemTitle(l.item))}${l.label ? ` (${esc(l.label)})` : ""} × ${l.qty}</span><b>${fmtPrice(l.price * l.qty)}</b></div>`).join("")}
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
      items: lines.map((l) => ({ itemId: l.item.id, variantId: l.variantId || null, qty: l.qty })),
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
        state.cart = state.cart.filter((l) => !payload.items.some((i) => sameLine(i, l)));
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
    <span class="otitle">${i.itemId ? `<a href="/p/${i.itemId}" data-link>${esc(L(i.title, i.titleRu))}</a>` : esc(L(i.title, i.titleRu))}
      ${i.variant ? `<small class="vlabel">${esc(L(i.variant, i.variantRu))}</small>` : ""}</span>
    <span class="oqty">${i.qty} × ${fmtMoney(i.price)}</span><b>${fmtPrice(i.price * i.qty)}</b></div>`).join("");
}

page(/^\/orders$/, async (m, params) => {
  if (classifieds()) return buyerDeals();   // orders are the deals agreed in the chat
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
    const made = orders.filter((o) => fresh.has(o.id));
    body.innerHTML = (made.length > 1 ? `<div class="note split-note"><span>🛍 Har bir do'kon uchun alohida buyurtma yaratildi, har birining o'z raqami va holati bor:</span>
      ${made.map((o) => `<b>#${o.id}</b> — ${esc(o.shop.name)}`).join(", ")}</div>` : "") + orders.map((o) => `<article class="order fsec ${fresh.has(o.id) ? "fresh" : ""}">
      <header class="order-head">
        <div><b>Buyurtma #${o.id}</b> ${statusBadge(o)}<small>${fmtDate(o.createdAt)}</small></div>
        <a class="order-shop" href="/s/${esc(o.shop.slug)}" data-link>${esc(o.shop.name)}</a>
      </header>
      ${orderItemsHtml(o)}
      ${o.edited ? `<div class="note edited-note">✏️ Sotuvchi buyurtmani o'zgartirdi (ba'zi mahsulotlar mavjud emas edi). Tafsilotlar «Buyurtma tarixi»da.</div>` : ""}
      <div class="order-meta">
        <span>${icon("pin", 16)} ${esc(o.customer.region)}, ${esc(o.customer.address)}</span>
        <span>${icon("clock", 16)} ${fmtDay(o.deliveryDate)}, ${esc(o.deliveryTime)}</span>
        <span>${icon("phone", 16)} ${esc(o.customer.phone)}</span>
      </div>
      <div class="order-foot">
        <div class="order-total">Jami: <b>${fmtPrice(o.total)}</b></div>
        ${o.shop.phone ? `<a class="btn sm" href="tel:${esc(o.shop.phone.replace(/\s/g, ""))}">${icon("phone", 16)} Sotuvchi</a>` : ""}
        <button class="btn sm btn-primary" data-chat-shop="${o.shop.id}" data-chat-order="${o.id}">${icon("chat", 16)} Sotuvchiga yozish</button>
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
