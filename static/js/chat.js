/* ================================================================ chat: buyer <-> seller
   /chats?c=ID            — all conversations in one list: personal ones (with shops)
                            and, for a shop member, the shop's ones (with buyers); ?f=shop|user filters
   /seller/chats?c=ID     — only the shop's conversations, inside the seller cabinet
   Message kinds: text, image, item (product card), order (order card, the seller accepts it here),
   receipt (payment check: photo + amount, the seller confirms it), status (system line). */

const CHAT_POLL_MS = 3000;
const UNREAD_POLL_MS = 20000;
let chatTimers = [];

function teardownChat() {
  state.openChat = 0;
  voiceStop();
  recCancel?.();
  chatTimers.forEach(clearInterval);
  chatTimers = [];
}

/* ---------- unread badges (top bar, menus, seller cabinet) */
function paintUnread() {
  const u = state.unread || { user: 0, shop: 0 };
  $$("[data-badge]").forEach((b) => {
    const n = { chats: u.shop, mychats: u.user, allchats: u.user + u.shop, orders: state.sellerNew, reports: u.reports,
      moderation: u.moderation, verify: u.verify, staff: (u.reports || 0) + (u.moderation || 0) + (u.verify || 0) }[b.dataset.badge];
    if (n === undefined) return;
    b.textContent = n > 99 ? "99+" : n || "";
    b.hidden = !n;
  });
  /* unread count in the tab title: "(3) myshop.uz" */
  const total = (u.user || 0) + (u.shop || 0);
  const base = document.title.replace(/^\(\d+\+?\)\s*/, "");
  document.title = total ? `(${total > 99 ? "99+" : total}) ${base}` : base;
}
function refreshUnread() {
  if (!state.me) return;
  api("/api/chats/unread").then((u) => {
    const prev = state.unread;
    state.unread = u;
    paintUnread();
    const was = prev ? prev.user + prev.shop : null, now = u.user + u.shop;
    if (was !== null && now > was && u.latest) newMessageAlert(u.latest);
  }).catch(() => {});
}
/* keeps polling in a background tab too (slower), so the sound / notification still comes */
setInterval(() => { if (!document.hidden || Date.now() - (state.lastBgPoll || 0) > UNREAD_POLL_MS * 2) { state.lastBgPoll = Date.now(); refreshUnread(); } }, UNREAD_POLL_MS);
document.addEventListener("visibilitychange", () => { if (!document.hidden) refreshUnread(); });

/* ---------- new message alert: sound + browser notification */
const chatPrefs = () => ({ sound: localStorage.getItem("chatSound") !== "0" });
let beepCtx = null;
function chatBeep() {
  if (!chatPrefs().sound) return;
  try {
    beepCtx ||= new (window.AudioContext || window.webkitAudioContext)();
    if (beepCtx.state === "suspended") beepCtx.resume();
    const t = beepCtx.currentTime;
    [[880, 0], [1320, 0.12]].forEach(([f, d]) => {
      const o = beepCtx.createOscillator(), g = beepCtx.createGain();
      o.type = "sine";
      o.frequency.value = f;
      g.gain.setValueAtTime(0.0001, t + d);
      g.gain.exponentialRampToValueAtTime(0.18, t + d + 0.02);
      g.gain.exponentialRampToValueAtTime(0.0001, t + d + 0.22);
      o.connect(g).connect(beepCtx.destination);
      o.start(t + d);
      o.stop(t + d + 0.25);
    });
  } catch { /* no audio */ }
}
/* the audio context may start only after a user gesture */
["pointerdown", "keydown"].forEach((ev) => addEventListener(ev, () => { if (beepCtx?.state === "suspended") beepCtx.resume(); }, { passive: true }));

function newMessageAlert(c) {
  const here = state.openChat === c.id && !document.hidden;
  if (here) return;                       // it's on the screen already
  chatBeep();
  const url = (c.side === "shop" && location.pathname.startsWith("/seller") ? "/seller/chats" : "/chats") + "?c=" + c.id;
  if (document.hidden && "Notification" in window && Notification.permission === "granted") {
    try {
      const n = new Notification(c.name, { body: c.text || "Yangi xabar", tag: "chat-" + c.id, renotify: true });
      n.onclick = () => { focus(); navigate(url); n.close(); };
    } catch { /* notifications not supported here (e.g. some mobile browsers) */ }
  } else if (!document.hidden) {
    toast(`💬 ${c.name}: ${c.text || "Yangi xabar"}`);
  }
}
function notifBanner() {
  if (!("Notification" in window) || Notification.permission !== "default" || localStorage.getItem("notifAsked")) return "";
  return `<div class="chat-notif" id="chatNotif">${icon("soundOn", 18)}<span>Yangi xabarlar haqida bildirishnoma oling</span>
    <button type="button" class="btn sm btn-primary" data-notif="on">Yoqish</button>
    <button type="button" class="cc-ic" data-notif="x" aria-label="Yopish" title="Yopish">${icon("close", 16)}</button></div>`;
}
document.addEventListener("click", async (e) => {
  const b = e.target.closest("[data-notif]");
  if (!b) return;
  localStorage.setItem("notifAsked", "1");
  if (b.dataset.notif === "on") {
    const p = await Notification.requestPermission().catch(() => "denied");
    toast(p === "granted" ? "Bildirishnomalar yoqildi" : "Brauzer bildirishnomaga ruxsat bermadi");
  }
  $("#chatNotif")?.remove();
});

/* ---------- "write to the seller" / "write to the buyer" buttons anywhere on the site */
document.addEventListener("click", async (e) => {
  const b = e.target.closest("[data-chat-shop], [data-chat-order], [data-chat-item]");
  if (!b) return;
  e.preventDefault();
  e.stopPropagation();
  if (!state.me) return loginRedirect();
  try {
    const onFeed = location.pathname === "/" || location.pathname.startsWith("/v/");
    if (b.dataset.chatItem && !b.dataset.chatOrder) {   // about a product: pick color / size first, then ask
      const it = await api("/api/items/" + b.dataset.chatItem);
      if (it.shop.isOwner) return toast("Bu sizning mahsulotingiz");
      return askAbout(it, async (body) => {
        const r = await post("/api/chats/open", { shopId: it.shop.id });
        await post(`/api/chats/${r.id}/messages`, body);
        $$("dialog[open]").forEach((x) => x.close());   // the question form and the product sheet under it
        if (onFeed) return chatSheet(it.shop.id, 0);
        navigate(`/chats?c=${r.id}`);
      });
    }
    if (onFeed && !b.dataset.chatOrder) return chatSheet(Number(b.dataset.chatShop), Number(b.dataset.chatItem) || 0);
    if (b.dataset.chatOrder && b.dataset.chatSide === "shop") {   // seller -> buyer of an order
      const r = await post("/api/chats/open", { orderId: Number(b.dataset.chatOrder) });
      document.querySelector("dialog[open]")?.close();
      return navigate(`/seller/chats?c=${r.id}`);
    }
    const r = await post("/api/chats/open", { shopId: Number(b.dataset.chatShop) });
    const extra = b.dataset.chatItem ? `&item=${b.dataset.chatItem}` : b.dataset.chatOrder ? `&order=${b.dataset.chatOrder}` : "";
    navigate(`/chats?c=${r.id}${extra}`);
  } catch (err) { toast(err.message); }
});

/* ---------- chat over the feed: the video stays where it is */
async function chatSheet(shopId, itemId) {
  let r;
  try { r = await post("/api/chats/open", { shopId }); } catch (err) { return toast(err.message); }
  const d = modal(`<div class="chat-main chat-sheet" id="csBox"></div>`, { drawer: true });
  d.classList.add("chat-dlg");
  d.addEventListener("close", () => { teardownChat(); refreshUnread(); });
  conversation($("#csBox", d), r.id, new URLSearchParams(itemId ? { item: itemId } : {}),
    { onBack: () => d.close(), onActivity: () => {}, inline: true });
}

/* ---------- pages */
page(/^\/chats$/, (m, params) => {
  app.innerHTML = `<div class="page chat-page"><div id="chatBox"></div></div>`;
  chatView($("#chatBox"), params);
}, { auth: true });

/** box: container. Personal chats and (for a shop member) the shop's chats with buyers, in one list;
    shopOnly: the seller cabinet's «Xabarlar» — only the shop's chats */
async function chatView(box, params, shopOnly = false) {
  const base = shopOnly ? "/seller/chats" : "/chats";
  const both = !shopOnly && shopChats();
  let list = [];
  let cid = Number(params.get("c")) || 0;
  let filt = both && ["shop", "user"].includes(params.get("f")) ? params.get("f") : "";
  const FILTERS = [["", "Hammasi"], ["shop", "Do'kon"], ["user", "Shaxsiy"]];
  box.innerHTML = `<div class="chat-wrap ${cid ? "open" : ""}">
      <aside class="chat-list"><div class="chat-list-h"><h2>Xabarlar</h2>
        ${both ? `<div class="chat-filt" role="tablist">${FILTERS.map(([k, l]) => `<button type="button" role="tab" data-cf="${k}" class="${k === filt ? "on" : ""}">${tr(l)}<b data-cfn="${k}" hidden></b></button>`).join("")}</div>` : ""}
        <label class="chat-search">${icon("search", 16)}<input type="search" id="chatQ" placeholder="${tr("Ism, telefon yoki xabar")}" autocomplete="off" aria-label="${tr("Xabarlarda qidirish")}"><button type="button" class="cs-x" id="chatQx" hidden aria-label="${tr("Tozalash")}">${icon("close", 14)}</button></label>
      </div>${notifBanner()}<div id="chatItems"><div class="skeleton" style="height:64px;margin:10px;border-radius:12px"></div></div></aside>
      <section class="chat-main" id="chatMain"></section>
    </div>`;
  const wrap = $(".chat-wrap", box);
  /* the chat fills the screen down to the bottom (above the phone tab bar) */
  const fit = () => {
    if (!wrap.isConnected) return removeEventListener("resize", fit);
    const nav = $("#bottomNav");
    const below = nav && getComputedStyle(nav).display !== "none" ? nav.offsetHeight : 0;
    const top = wrap.getBoundingClientRect().top + app.scrollTop;   // as if the page were not scrolled
    wrap.style.height = Math.max(380, innerHeight - top - below - (below ? 8 : 20)) + "px";
  };
  fit();
  addEventListener("resize", fit);

  let q = "", hits = new Map();   // search: conv id -> the newest message that matched
  const low = (x) => String(x || "").toLocaleLowerCase();
  const mark = (text) => {          // escaped text with the query highlighted
    const t = String(text || ""), i = q ? low(t).indexOf(low(q)) : -1;
    if (i < 0) return esc(t);
    const from = Math.max(0, i - 24);   // keep the match visible in a one-line preview
    return (from ? "…" : "") + esc(t.slice(from, i)) + `<mark>${esc(t.slice(i, i + q.length))}</mark>` + esc(t.slice(i + q.length));
  };
  const drawList = () => {
    const el = $("#chatItems", box);
    if (!el) return;
    let shown = filt ? list.filter((c) => c.side === filt) : list;
    if (q) {
      const lq = low(q), digits = q.replace(/\D/g, "");
      shown = shown.filter((c) => low(c.peer.name).includes(lq) || low(c.last).includes(lq) || hits.has(c.id)
        || (digits.length >= 3 && String(c.peer.phone || "").replace(/\D/g, "").includes(digits)));
    }
    for (const [k] of FILTERS) {   // unread count on each filter button
      const b = $(`[data-cfn="${k}"]`, box);
      if (!b) continue;
      const n = list.filter((c) => !k || c.side === k).reduce((a, c) => a + (c.unread || 0), 0);
      b.textContent = n > 99 ? "99+" : n;
      b.hidden = !n;
    }
    el.innerHTML = shown.length ? shown.map((c) => `<a class="chat-item ${c.id === cid ? "active" : ""}" href="${base}?c=${c.id}" data-cid="${c.id}">
        ${avatarHtml(c.peer.name, c.peer.avatar)}
        <div class="ci-t"><span class="ci-n"><b translate="no">${mark(c.peer.name)}</b>${both && !filt ? `<em class="ci-side ${c.side}">${tr(c.side === "shop" ? "Do'kon" : "Shaxsiy")}</em>` : ""}</span><small>${q && !low(c.last).includes(low(q)) && hits.has(c.id) ? mark(hits.get(c.id).text) : mark(c.last)}</small></div>
        <div class="ci-r"><small>${chatTime(c.at)}</small>${c.unread ? `<b class="ci-badge">${c.unread}</b>` : ""}${c.waitingSince ? `<em class="ci-wait" title="Javob kutmoqda">⏳ ${waitText(c.waitingSince)}</em>` : ""}</div>
      </a>`).join("")
      : q ? `<div class="chat-none">${tr("Hech narsa topilmadi")}</div>`
      : `<div class="chat-none">${tr(filt === "shop" || shopOnly ? "Hali xaridorlardan xabar yo'q." : "Hali suhbatlar yo'q. Mahsulot sahifasida «Sotuvchiga savol berish» tugmasini bosing.")}</div>`;
  };
  const loadList = async () => {
    const tag = (side) => (rows) => rows.map((c) => ({ ...c, side }));
    const [mine, shop] = await Promise.all([
      shopOnly ? api("/api/chats?as=shop").then(tag("shop")).catch(() => null) : api("/api/chats").then(tag("user")).catch(() => null),
      both ? api("/api/chats?as=shop").then(tag("shop")).catch(() => null) : [],
    ]);
    if (mine && shop) {
      const seen = new Set();
      list = [...shop, ...mine].filter((c) => !seen.has(c.id) && seen.add(c.id)).sort((a, b) => (b.at || 0) - (a.at || 0));
    }
    drawList();
    refreshUnread();
  };
  const qIn = $("#chatQ", box), qX = $("#chatQx", box);
  const searchMsgs = debounce(async (val) => {
    const found = val.length >= 2 ? await api("/api/chats/search?" + new URLSearchParams({ q: val })).catch(() => []) : [];
    if (val !== q) return;          // the query changed meanwhile
    hits = new Map(found.map((h) => [h.id, h]));
    drawList();
  }, 300);
  const setQ = (val) => {
    q = val.trim();
    qX.hidden = !val;
    if (!q) hits = new Map();
    drawList();
    searchMsgs(q);
  };
  qIn.addEventListener("input", () => setQ(qIn.value));
  qIn.addEventListener("keydown", (e) => { if (e.key === "Escape" && qIn.value) { e.stopPropagation(); qIn.value = ""; setQ(""); } });
  qX.addEventListener("click", () => { qIn.value = ""; setQ(""); qIn.focus(); });
  $(".chat-filt", box)?.addEventListener("click", (e) => {
    const b = e.target.closest("[data-cf]");
    if (!b) return;
    filt = b.dataset.cf;
    $$("[data-cf]", box).forEach((x) => x.classList.toggle("on", x === b));
    history.replaceState({}, "", base + "?" + new URLSearchParams({ ...(cid ? { c: cid } : {}), ...(filt ? { f: filt } : {}) }));
    drawList();
  });

  $("#chatItems", box).addEventListener("click", (e) => {
    const a = e.target.closest("[data-cid]");
    if (!a) return;
    e.preventDefault();
    cid = Number(a.dataset.cid);
    history.pushState({}, "", `${base}?c=${cid}`);
    openConv();
  });

  const openConv = () => {
    teardownChat();
    chatTimers.push(setInterval(() => { if (!document.hidden) loadList(); }, CHAT_POLL_MS * 4));
    wrap.classList.toggle("open", !!cid);
    drawList();
    if (!cid) {
      $("#chatMain", box).innerHTML = `<div class="chat-empty">${icon("comment", 48)}<p>Suhbatni tanlang</p></div>`;
      return;
    }
    conversation($("#chatMain", box), cid, params, {
      onBack: () => { cid = 0; history.pushState({}, "", base); openConv(); },
      onActivity: loadList,
    });
    params = new URLSearchParams();   // ?item= / ?order= are used only once
  };
  await loadList();
  openConv();
}

const chatTime = (t) => {
  if (!t) return "";
  const d = new Date(t * 1000), now = new Date();
  return d.toDateString() === now.toDateString()
    ? d.toLocaleTimeString("ru-RU", { hour: "2-digit", minute: "2-digit" })
    : d.toLocaleDateString("ru-RU", { day: "2-digit", month: "2-digit" });
};
const hhmm = (t) => new Date(t * 1000).toLocaleTimeString("ru-RU", { hour: "2-digit", minute: "2-digit" });
const dayLabel = (t) => {
  const d = new Date(t * 1000), today = new Date();
  const y = new Date(); y.setDate(today.getDate() - 1);
  if (d.toDateString() === today.toDateString()) return "Bugun";
  if (d.toDateString() === y.toDateString()) return "Kecha";
  return d.toLocaleDateString("ru-RU", { day: "2-digit", month: "2-digit", year: "numeric" });
};

/* ---------- one conversation */
async function conversation(el, cid, params, { onBack, onActivity, inline = false }) {
  el.innerHTML = `<div class="chat-empty"><div class="skeleton" style="width:60%;height:40px;border-radius:12px"></div></div>`;
  let r;
  try { r = await api(`/api/chats/${cid}`); } catch (err) { el.innerHTML = `<div class="chat-empty"><p>${esc(err.message)}</p></div>`; return; }
  const chat = r.chat, side = chat.side;
  let msgs = r.messages;
  let editing = null, replying = null;   // composer modes: editing my message / replying to a message
  let since = r.now;   // server clock: edits / deletions after this moment come with the next poll
  const lastId = () => (msgs.length ? msgs[msgs.length - 1].id : 0);
  const peer = chat.peer;
  state.openChat = cid;
  el.innerHTML = `
    <header class="chat-head">
      ${inline ? `<button class="icon-btn chat-back" data-back aria-label="Yopish" title="Yopish">${icon("close", 20)}</button>`
        : `<button class="icon-btn chat-back" data-back aria-label="Orqaga">‹</button>`}
      ${side === "shop" ? `<button type="button" class="ch-peer" data-client title="Xaridor haqida">${avatarHtml(peer.name, peer.avatar, "avatar sm")}
        <span class="ch-t"><b translate="no">${esc(peer.name)}</b><small>${esc(peer.phone || "Xaridor")} · <u>ma'lumot</u></small></span></button>`
      : `${avatarHtml(peer.name, peer.avatar, "avatar sm")}
      <div class="ch-t"><b translate="no">${esc(peer.name)}</b>
        <small><a href="/s/${esc(peer.slug)}" data-link>@${esc(peer.slug)}</a></small></div>`}
      <button type="button" class="icon-btn ch-sound" id="chSound"></button>
      ${side === "user" && classifieds() ? `<button type="button" class="btn sm btn-primary ch-deal" id="chDeal" title="Kelishuv taklifini yuborish">🤝 <span>Kelishish</span></button>` : ""}
      ${side === "shop" && peer.phone ? `<a class="icon-btn" href="tel:${esc(peer.phone.replace(/\s/g, ""))}" title="Qo'ng'iroq qilish">${icon("phone", 18)}</a>` : ""}
    </header>
    ${classifieds() ? `<div class="ch-dealbar" id="chDealBar" hidden></div>` : ""}
    <div class="chat-msgs" id="msgs"></div>
    ${side === "user" ? `<div class="cc-quick" id="ccQuick" hidden>${QUICK_ASK.map((q) => `<button type="button" data-quick="${esc(q)}">${esc(q)}</button>`).join("")}</div>` : ""}
    <div class="cc-edit" id="ccEdit" hidden>
      <span class="cce-ic" id="ccBarIc">${icon("edit", 18)}</span>
      <div class="cce-t"><b id="ccBarT">Tahrirlash</b><small id="ccEditTxt" translate="no"></small></div>
      <button type="button" class="cc-ic" id="ccEditX" aria-label="Bekor qilish" title="Bekor qilish">${icon("close", 20)}</button>
    </div>
    <form class="chat-compose" id="compose" autocomplete="off">
      <div class="cc-attach">
        <button type="button" class="cc-ic" id="ccPlus" aria-label="Biriktirish" title="Biriktirish">${CLIP_IC}</button>
        <div class="dd-menu cc-menu" id="ccMenu" hidden>
          <button type="button" data-att="image">${icon("image", 18)} Rasm</button>
          <button type="button" data-att="item">${icon("bag", 18)} Mahsulot</button>
          ${classifieds() ? "" : `<button type="button" data-att="order">${icon("orders", 18)} Buyurtma</button>`}
          ${side === "user" && !classifieds() ? `<button type="button" data-att="receipt">${RECEIPT_IC} To'lov cheki</button>` : ""}
          ${side === "shop" && classifieds() ? `<button type="button" data-att="payreq">💳 To'lov rekvizitlari</button>` : ""}
          ${side === "user" && classifieds() ? `<button type="button" data-att="paycheck">${RECEIPT_IC} To'lov cheki</button>` : ""}
        </div>
      </div>
      ${side === "shop" ? `<button type="button" class="cc-ic cc-tpl" id="ccTpl" aria-label="Tayyor javoblar" title="Tayyor javoblar (yoki «/» yozing)">${TPL_IC}</button>` : ""}
      <textarea id="ccText" rows="1" maxlength="2000" placeholder="${side === "shop" ? "Xabar yozing… «/» — tayyor javoblar" : "Xabar yozing…"}"></textarea>
      <div class="cc-emo-wrap" id="ccEmoWrap">
        <button type="button" class="cc-ic" id="ccEmo" aria-label="Emoji" title="Emoji">${SMILE_IC}</button>
        <div class="cc-emo" id="ccEmoBox" hidden>${EMOJI.map((e) => `<button type="button" data-emo="${e}">${e}</button>`).join("")}</div>
      </div>
      <div class="cc-rec" id="ccRec" hidden>
        <button type="button" class="cc-ic" id="recDel" aria-label="Bekor qilish" title="Bekor qilish">${icon("trash", 20)}</button>
        <span class="rec-dot"></span><b class="rec-time" id="recTime">0:00</b><span class="rec-hint">Ovoz yozilmoqda…</span>
      </div>
      <button type="button" class="cc-ic cc-mic" id="ccMic" aria-label="Ovozli xabar" title="Ovozli xabar">${MIC_IC}</button>
      <button class="cc-ic cc-send" id="ccSend" aria-label="Yuborish" title="Yuborish" hidden>${SEND_IC}</button>
      <input type="file" id="ccImg" accept="image/*" hidden>
    </form>`;
  const sndBtn = $("#chSound", el);
  const paintSnd = () => {
    const on = chatPrefs().sound;
    sndBtn.innerHTML = icon(on ? "soundOn" : "soundOff", 18);
    sndBtn.title = on ? "Ovozni o'chirish" : "Ovozni yoqish";
    sndBtn.setAttribute("aria-label", sndBtn.title);
  };
  paintSnd();
  sndBtn.addEventListener("click", () => {
    const on = !chatPrefs().sound;
    localStorage.setItem("chatSound", on ? "1" : "0");
    paintSnd();
    toast(on ? "Yangi xabar ovozi yoqildi" : "Yangi xabar ovozi o'chirildi");
    if (on) chatBeep();
  });
  const box = $("#msgs", el);
  const nearBottom = () => box.scrollHeight - box.scrollTop - box.clientHeight < 120;
  const draw = (stick = true) => {
    let day = "";
    box.innerHTML = msgs.length ? msgs.map((m) => {
      const d = dayLabel(m.createdAt);
      const sep = d !== day ? `<div class="cm-day"><span>${d}</span></div>` : "";
      day = d;
      return sep + msgHtml(m, side, peer.name);
    }).join("") : `<div class="chat-hello">${icon("comment", 40)}<p>${side === "user"
      ? "Sotuvchiga savolingizni yozing: mahsulot, o'lcham, yetkazib berish yoki to'lov haqida."
      : "Xaridorga birinchi bo'lib yozing."}</p></div>`;
    if (stick) box.scrollTop = box.scrollHeight;
    voicePaint();
  };
  draw();
  $$("img", box).forEach((im) => im.addEventListener("load", () => { box.scrollTop = box.scrollHeight; }, { once: true }));

  const send = async (body) => {
    if (replying) body = { ...body, replyTo: replying.id };
    const m = await post(`/api/chats/${cid}/messages`, body);
    stopReply();
    if (!msgs.some((x) => x.id === m.id)) msgs.push(m);
    draw();
    onActivity();
    return m;
  };

  /* auto-attach the product / order the user came from (once, if it's not already among the last messages) */
  const recent = msgs.slice(-8);
  const fromItem = Number(params.get("item")), fromOrder = Number(params.get("order"));
  if (fromItem && !recent.some((m) => m.kind === "item" && m.data.itemId === fromItem)) send({ kind: "item", itemId: fromItem }).catch(() => {});
  if (fromOrder && !recent.some((m) => m.kind === "order" && m.data.orderId === fromOrder)) send({ kind: "order", orderId: fromOrder }).catch(() => {});
  if (!inline) history.replaceState({}, "", location.pathname + `?c=${cid}`);
  onActivity();

  /* polling: new messages + fresh state of order cards / receipts */
  let sig = "";
  const poll = async () => {
    if (document.hidden || !box.isConnected) return;
    const x = await api(`/api/chats/${cid}?after=${lastId()}&since=${since}`).catch(() => null);
    if (!x || !box.isConnected) return;
    if (x.now) since = x.now;
    let edited = false;
    (x.changes || []).forEach((ch) => {
      const i = msgs.findIndex((m) => m.id === ch.id);
      if (i < 0) return;
      if (ch.deleted) { msgs.splice(i, 1); edited = true; if (editing?.id === ch.id) stopEdit(); }
      else if (msgs[i].text !== ch.text || msgs[i].edited !== ch.edited) { msgs[i].text = ch.text; msgs[i].edited = ch.edited; edited = true; }
    });
    const s2 = JSON.stringify([x.orders, x.receipts]);
    const changed = x.messages.length || edited || (sig && s2 !== sig);
    sig = s2;
    if (!changed) return;
    const stick = nearBottom();
    x.messages.forEach((m) => { if (!msgs.some((y) => y.id === m.id)) msgs.push(m); });
    msgs.forEach((m) => {
      if (m.data.orderId && x.orders?.[m.data.orderId] && (m.kind === "order" || m.kind === "receipt")) m.data.order = x.orders[m.data.orderId];
      if (m.kind === "receipt" && x.receipts?.[m.id]) m.data.status = x.receipts[m.id];
    });
    draw(stick);
    if (x.messages.length) { onActivity(); loadBar(); }   // a new message may open a deal or change it
  };
  chatTimers.push(setInterval(poll, CHAT_POLL_MS));

  /* buyer: ready-made questions until the first message of their own; "Kelishish" -> deal offer form */
  const quick = $("#ccQuick", el);
  const syncQuick = () => { if (quick) quick.hidden = msgs.some((m) => m.mine && (m.kind === "text" || m.kind === "voice" || m.kind === "deal" || (m.kind === "item" && m.text))); };
  syncQuick();
  quick?.addEventListener("click", (e) => {
    const b = e.target.closest("[data-quick]");
    if (!b) return;
    quick.hidden = true;
    send({ kind: "text", text: b.dataset.quick }).catch((err) => { toast(err.message); syncQuick(); });
  });
  /* the CRM deal of this chat: the seller runs it from here, the buyer sees where the order is */
  const bar = $("#chDealBar", el);
  let dealInfo = null, pickedDeal = 0;   // pickedDeal: an older order chosen in the bar (0 = the current one)
  const loadBar = async () => {
    if (!bar || !bar.isConnected) return;
    dealInfo = await api(`/api/chats/${cid}/deal${pickedDeal ? "?dealId=" + pickedDeal : ""}`).catch(() => null);
    paintDealBar(bar, dealInfo, side);
  };
  loadBar();
  const pickDeal = (id) => {
    if (!bar) return;
    pickedDeal = id === dealInfo?.deals?.[0]?.id ? 0 : id;
    loadBar();
  };
  const runAction = async (action, body = {}) => {
    const dealId = action === "accept" && dealInfo.deal && CRM_CLOSED.includes(dealInfo.deal.stage) ? null : dealInfo.deal?.id;
    const r = await post(`/api/chats/${cid}/deal`, { action, dealId, ...body });
    if (!msgs.some((x) => x.id === r.message.id)) msgs.push(r.message);
    draw();
    onActivity();
    dealInfo.deal = r.deal;
    dealInfo.deals = r.deals;
    pickedDeal = r.deal.id === r.deals[0]?.id ? 0 : r.deal.id;
    paintDealBar(bar, dealInfo, side);
    toast(CHAT_ACTION[action][1]);
  };
  /* payment details, receipt, rating cards */
  box.addEventListener("click", (e) => {
    const cp = e.target.closest("[data-copy]");
    if (cp) return copyText(cp.dataset.copy);
    const pc = e.target.closest("[data-paycheck]");
    if (pc) return paycheckForm({ dealId: Number(pc.dataset.paycheck) || null, amount: Number(pc.dataset.amount) || 0 }, (b) => send(b));
    const ok = e.target.closest("[data-confirm-pay]");
    if (ok) {   // seller: the receipt is real -> "payment confirmed" on that deal
      const dealId = Number(ok.dataset.confirmPay) || null;
      if (!dealInfo?.enabled) return;
      pickedDeal = dealId && dealId !== dealInfo.deals?.[0]?.id ? dealId : 0;
      return dealActionForm("paid", { ...dealInfo, deal: { ...(dealInfo.deals?.find((x) => x.id === dealId) || dealInfo.deal), total: Number(ok.dataset.amount) || dealInfo.deal?.total } },
        (a, b) => runAction(a, { ...b, dealId }));
    }
    const rt = e.target.closest("[data-rate]");
    if (rt) {
      const m = msgs.find((x) => x.id === Number(rt.closest("[data-mid]")?.dataset.mid));
      return rateForm(Number(rt.dataset.rate), m?.data || {}, (r) => { if (m) { m.data.rating = r.rating; m.data.text = r.text; draw(); } });
    }
  });
  /* a status card in the chat -> show that order in the bar */
  box.addEventListener("click", (e) => {
    const c = e.target.closest("[data-crm-deal]");
    if (!c || e.target.closest("[data-full]")) return;
    if (side === "shop") pickDeal(Number(c.dataset.crmDeal));
    else navigate("/orders#d" + c.dataset.crmDeal);
  });
  bar?.addEventListener("click", async (e) => {
    const b = e.target.closest("[data-ca], [data-ca-menu], [data-deal-open], [data-deal-list]");
    if (!b || !dealInfo) return;
    if (b.dataset.dealList !== undefined) return dealListMenu(dealInfo, side, pickDeal);
    if (b.dataset.dealOpen !== undefined) return dealView(Number(b.dataset.dealOpen), loadBar);
    if (b.dataset.caMenu !== undefined) return dealActionsMenu(dealInfo, (a) => dealActionForm(a, dealInfo, runAction));
    const a = b.dataset.ca;
    if (ACTION_FORM.has(a)) return dealActionForm(a, dealInfo, runAction);   // needs an amount or a reason
    withBusy(b, () => runAction(a).catch((err) => toast(err.message)));
  });
  $("#chDeal", el)?.addEventListener("click", () => {
    const last = [...msgs].reverse().find((m) => (m.kind === "item" || m.kind === "deal") && m.data.itemId);
    dealOffer(cid, fromItem || last?.data.itemId || 0, (body) => send(body).then(() => { syncQuick(); }), last?.data);
  });

  /* composer */
  const ta = $("#ccText", el);
  const grow = () => { ta.style.height = "auto"; ta.style.height = Math.min(ta.scrollHeight + 2, 140) + "px"; ta.style.overflowY = ta.scrollHeight > 140 ? "auto" : "hidden"; };
  const micBtn = $("#ccMic", el), sendBtn = $("#ccSend", el);
  const syncBtns = () => { const typed = !!ta.value.trim(); micBtn.hidden = typed || recording; sendBtn.hidden = !typed && !recording; };
  ta.addEventListener("input", () => { grow(); syncBtns(); });
  if (side === "shop") {   // quick replies: the button or «/» at the start of the message
    const put = (text) => {
      ta.value = fillTemplate(text, { ism: (peer.name || "").split(" ")[0], dokon: state.me?.shop?.name || "" });
      ta.focus(); grow(); syncBtns();
    };
    $("#ccTpl", el).addEventListener("click", () => templatePicker("", put));
    ta.addEventListener("input", () => { if (ta.value === "/") { ta.value = ""; syncBtns(); templatePicker("", put); } });
  }
  ta.addEventListener("keydown", (e) => {
    if (e.key === "Enter" && !e.shiftKey && !e.isComposing) { e.preventDefault(); $("#compose", el).requestSubmit(); }
  });
  /* editing one of my text messages */

  const editBar = $("#ccEdit", el);
  const startEdit = (m) => {
    stopReply();
    editing = m;
    editBar.hidden = false;
    $("#ccBarIc", el).innerHTML = icon("edit", 18);
    $("#ccBarT", el).textContent = "Tahrirlash";
    $("#ccEditTxt", el).textContent = m.text;
    ta.value = m.text;
    grow();
    syncBtns();
    ta.focus();
    ta.setSelectionRange(ta.value.length, ta.value.length);
  };
  const stopEdit = () => {
    if (!editing) return;
    editing = null;
    editBar.hidden = true;
    ta.value = "";
    grow();
    syncBtns();
  };
  /* replying to a message (any message except system lines) */

  const startReply = (m) => {
    stopEdit();
    replying = m;
    editBar.hidden = false;
    editBar.classList.add("reply");
    $("#ccBarIc", el).innerHTML = REPLY_IC;
    $("#ccBarT", el).textContent = m.mine ? "Javob: Siz" : `Javob: ${peer.name}`;
    $("#ccEditTxt", el).textContent = msgSnippet(m);
    ta.focus();
  };
  function stopReply() {
    if (!replying) return;
    replying = null;
    editBar.hidden = true;
    editBar.classList.remove("reply");
  }
  $("#ccEditX", el).addEventListener("click", () => (editing ? stopEdit() : stopReply()));
  ta.addEventListener("keydown", (e) => {
    if (e.key !== "Escape" || !(editing || replying)) return;
    e.preventDefault();
    editing ? stopEdit() : stopReply();
  });
  $("#compose", el).addEventListener("submit", async (e) => {
    e.preventDefault();
    const text = ta.value.trim();
    if (!text) return;
    if (editing) {
      const m = editing;
      if (text === m.text) return stopEdit();
      try {
        const u = await api(`/api/chats/${cid}/messages/${m.id}`, { method: "PUT", body: JSON.stringify({ text }) });
        Object.assign(m, { text: u.text, edited: u.edited });
        stopEdit();
        draw(nearBottom());
        onActivity();
      } catch (err) { toast(err.message); }
      return;
    }
    ta.value = "";
    grow();
    syncBtns();
    try { await send({ kind: "text", text }); } catch (err) { ta.value = text; syncBtns(); toast(err.message); }
    ta.focus();
  });

  /* voice messages: tap the mic -> recording; trash cancels, the send button sends */
  let recording = false;
  const recUi = (on) => {
    recording = on;
    $("#compose", el).classList.toggle("recording", on);
    $("#ccRec", el).hidden = !on;
    ta.hidden = on;
    syncBtns();
  };
  micBtn.addEventListener("click", async () => {
    try {
      await recStart((sec) => { const t = $("#recTime", el); if (t) t.textContent = fmtDur(sec); });
      recUi(true);
    } catch (err) { toast(err.message); }
  });
  $("#recDel", el).addEventListener("click", () => { recCancel?.(); recUi(false); });
  const sendVoice = async () => {
    const r = await recFinish();
    recUi(false);
    if (!r) return;
    if (r.duration < 1) return toast("Ovozli xabar juda qisqa");
    try {
      const up = await api("/api/upload/audio", { method: "POST", body: r.blob, headers: { "Content-Type": "application/octet-stream" } });
      await send({ kind: "voice", audio: up.url, duration: r.duration });
    } catch (err) { toast(err.message); }
  };
  sendBtn.addEventListener("click", (e) => { if (recording) { e.preventDefault(); withBusy(sendBtn, sendVoice); } });
  recAutoSend = () => { if (recording) withBusy(sendBtn, sendVoice); };

  const emoBox = $("#ccEmoBox", el);
  $("#ccEmo", el).addEventListener("click", (e) => { e.stopPropagation(); emoBox.hidden = !emoBox.hidden; });
  emoBox.addEventListener("click", (e) => {
    const b = e.target.closest("[data-emo]");
    if (!b) return;
    e.stopPropagation();
    const s = ta.selectionStart ?? ta.value.length, en = ta.selectionEnd ?? s;
    ta.value = ta.value.slice(0, s) + b.dataset.emo + ta.value.slice(en);
    ta.selectionStart = ta.selectionEnd = s + b.dataset.emo.length;
    ta.dispatchEvent(new Event("input"));
    ta.focus();
  });
  el.addEventListener("click", (e) => { if (!e.target.closest("#ccEmoWrap")) emoBox.hidden = true; });
  const menu = $("#ccMenu", el);
  $("#ccPlus", el).addEventListener("click", (e) => { e.stopPropagation(); menu.hidden = !menu.hidden; });
  el.addEventListener("click", (e) => { if (!e.target.closest(".cc-attach")) menu.hidden = true; });
  menu.addEventListener("click", (e) => {
    const b = e.target.closest("[data-att]");
    if (!b) return;
    menu.hidden = true;
    const k = b.dataset.att;
    if (k === "image") return $("#ccImg", el).click();
    if (k === "item") return pickItem(cid, (id) => send({ kind: "item", itemId: id }));
    if (k === "order") return pickOrder(cid, (id) => send({ kind: "order", orderId: id }));
    if (k === "receipt") return receiptForm(cid, (body) => send(body));
    if (k === "payreq") return payreqForm(dealInfo?.deal, (body) => send(body));
    if (k === "paycheck") return paycheckForm(null, (body) => send(body));
  });
  $("#ccImg", el).addEventListener("change", async (e) => {
    const f = e.target.files[0];
    e.target.value = "";
    if (!f) return;
    try { toast("Yuklanmoqda…"); const url = await uploadImage(f); await send({ kind: "image", image: url }); }
    catch (err) { toast(err.message); }
  });

  /* message actions */
  const closePop = () => $$(".cm-pop", el).forEach((p) => p.remove());
  const openPop = (cm, x, y) => {
    closePop();
    const m = msgs.find((q) => q.id === Number(cm.dataset.mid));
    if (!m) return;
    const items = [
      m.kind !== "status" && `<button type="button" data-pop="reply">${REPLY_IC} Javob berish</button>`,
      m.canEdit && `<button type="button" data-pop="edit">${icon("edit", 16)} Tahrirlash</button>`,
      m.kind === "text" && `<button type="button" data-pop="copy">${icon("link", 16)} Nusxalash</button>`,
      m.canDelete && `<button type="button" data-pop="delete" class="danger">${icon("trash", 16)} O'chirish</button>`,
      !m.mine && (m.sender === "user" || m.sender === "shop") && `<button type="button" data-pop="report" class="danger">${FLAG_IC} Shikoyat qilish</button>`,
    ].filter(Boolean);
    if (!items.length) return;
    const pop = document.createElement("div");
    pop.className = "cm-pop";
    pop.innerHTML = items.join("");
    el.appendChild(pop);
    const r = el.getBoundingClientRect();
    pop.style.left = Math.max(8, Math.min(x - r.left, r.width - pop.offsetWidth - 8)) + "px";
    pop.style.top = Math.max(8, Math.min(y - r.top, r.height - pop.offsetHeight - 8)) + "px";
    pop.addEventListener("click", async (e) => {
      const b = e.target.closest("[data-pop]");
      if (!b) return;
      closePop();
      if (b.dataset.pop === "reply") return startReply(m);
      if (b.dataset.pop === "edit") return startEdit(m);
      if (b.dataset.pop === "copy") { copyText(m.text); return; }
      if (b.dataset.pop === "report") return reportForm(cid, m);
      if (!confirm("Xabar o'chirilsinmi? U ikkala tomonda ham o'chadi.")) return;
      try {
        await api(`/api/chats/${cid}/messages/${m.id}`, { method: "DELETE" });
        msgs = msgs.filter((q) => q.id !== m.id);
        if (editing?.id === m.id) stopEdit();
        if (voice.mid === m.id) voiceStop();
        draw(false);
        onActivity();
      } catch (err) { toast(err.message); }
    });
  };
  el.addEventListener("click", (e) => { if (!e.target.closest(".cm-pop, [data-mmenu]")) closePop(); });
  box.addEventListener("scroll", closePop);
  box.addEventListener("dblclick", (e) => {
    const cm = e.target.closest(".cm[data-mid]");
    if (!cm || e.target.closest("button, a, img, .vmsg")) return;
    const m = msgs.find((x) => x.id === Number(cm.dataset.mid));
    if (m) { getSelection()?.removeAllRanges(); startReply(m); }
  });
  box.addEventListener("contextmenu", (e) => {
    const cm = e.target.closest(".cm[data-mid]");
    if (!cm || e.target.closest("a, img")) return;
    e.preventDefault();
    openPop(cm, e.clientX, e.clientY);
  });
  let press;
  box.addEventListener("touchstart", (e) => {
    const cm = e.target.closest(".cm[data-mid]");
    if (!cm) return;
    const t = e.touches[0];
    press = setTimeout(() => { navigator.vibrate?.(15); openPop(cm, t.clientX, t.clientY); }, 500);
  }, { passive: true });
  ["touchend", "touchmove", "touchcancel"].forEach((ev) => box.addEventListener(ev, () => clearTimeout(press), { passive: true }));

  box.addEventListener("click", async (e) => {
    const mm = e.target.closest("[data-mmenu]");
    if (mm) { const r = mm.getBoundingClientRect(); return openPop(mm.closest(".cm"), r.left - 150, r.bottom + 4); }
    const q = e.target.closest("[data-goto]");
    if (q) {
      const t = $(`.cm[data-mid="${q.dataset.goto}"]`, box);
      if (!t) return toast("Asl xabar topilmadi");
      t.scrollIntoView({ block: "center", behavior: "smooth" });
      t.classList.remove("flash");
      void t.offsetWidth;
      t.classList.add("flash");
      return;
    }
    const vp = e.target.closest("[data-vplay]");
    if (vp) return voiceToggle(vp.closest(".vmsg"));
    const vb = e.target.closest(".vbars");
    if (vb) return voiceSeek(vb.closest(".vmsg"), (e.clientX - vb.getBoundingClientRect().left) / vb.offsetWidth);
    const img = e.target.closest("[data-full]");
    if (img) return modal(`<img class="chat-full" src="${esc(img.dataset.full)}" alt="">`, { wide: true });
    const pick = e.target.closest("[data-pick]");
    if (pick) return variantSheet(Number(pick.dataset.pick));
    const a = e.target.closest("[data-mact]");
    if (!a) return;
    const [act, mid] = a.dataset.mact.split(":");
    const m = msgs.find((x) => x.id === Number(mid));
    const what = m.kind === "order" ? `Buyurtma #${m.data.orderId}` : "To'lov cheki";
    if (act === "reject" && !confirm(`${what}: rad etilsinmi?`)) return;
    withBusy(a, async () => {
      try {
        const x = await post(`/api/chats/${cid}/messages/${mid}/${act}`);
        msgs = x.messages;
        draw(nearBottom());
        onActivity();
        toast(act === "accept" ? (m.kind === "order" ? "Buyurtma qabul qilindi" : "To'lov tasdiqlandi") : "Rad etildi");
        if (typeof refreshSellerBadge === "function") refreshSellerBadge();
      } catch (err) { toast(err.message); }
    });
  });
  el.addEventListener("click", async (e) => {
    if (e.target.closest("[data-back]")) return onBack();
    const who = e.target.closest("[data-client]");
    if (who) {   // seller: the buyer's CRM card (contacts, purchases, deals, notes)
      try { const { id } = await api(`/api/chats/${cid}/client`, { method: "POST" }); clientDrawer(id, () => loadBar()); }
      catch (err) { toast(err.message); }
    }
  });
  if (matchMedia("(min-width: 901px)").matches) ta.focus();
}

/* ---------- voice: recording */
const REPLY_IC = '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M9 14 4 9l5-5"/><path d="M4 9h10.5A5.5 5.5 0 0 1 20 14.5v0a5.5 5.5 0 0 1-5.5 5.5H11"/></svg>';
const FLAG_IC = '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M5 21V4"/><path d="M5 4h11l-2 4 2 4H5"/></svg>';
const CLIP_IC = '<svg viewBox="0 0 24 24" width="24" height="24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="m20.5 11.4-8.3 8.3a5.4 5.4 0 0 1-7.7-7.7l8.6-8.6a3.6 3.6 0 0 1 5.1 5.1l-8.6 8.6a1.8 1.8 0 0 1-2.6-2.6l7.9-7.9"/></svg>';
const SMILE_IC = '<svg viewBox="0 0 24 24" width="24" height="24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><circle cx="12" cy="12" r="9.2"/><path d="M8.2 14.2a4.6 4.6 0 0 0 7.6 0"/><circle cx="9" cy="9.8" r=".6" fill="currentColor"/><circle cx="15" cy="9.8" r=".6" fill="currentColor"/></svg>';
const EMOJI = ["😀", "😂", "😊", "😍", "🥰", "😘", "😉", "😎", "🤔", "😅", "😢", "😭", "😡", "😱", "🙏", "👍",
  "👎", "👌", "👏", "🤝", "💪", "❤️", "🔥", "✨", "🎉", "🎁", "💯", "✅", "❌", "⭐", "📦", "🚚",
  "💳", "💵", "🛍", "👗", "👟", "📱", "⏰", "📍"];
const MIC_IC = '<svg viewBox="0 0 24 24" width="24" height="24" fill="currentColor"><path d="M12 2a3.5 3.5 0 0 1 3.5 3.5v6a3.5 3.5 0 0 1-7 0v-6A3.5 3.5 0 0 1 12 2zM6 11a1 1 0 0 1 1 1 5 5 0 0 0 10 0 1 1 0 1 1 2 0 7 7 0 0 1-6 6.9V21h2a1 1 0 1 1 0 2H9a1 1 0 1 1 0-2h2v-2.1A7 7 0 0 1 5 12a1 1 0 0 1 1-1z"/></svg>';
const PLAY_IC = '<svg viewBox="0 0 24 24" width="18" height="18" fill="currentColor"><path d="M8 5.1v13.8a1 1 0 0 0 1.5.9l11-6.9a1 1 0 0 0 0-1.8l-11-6.9A1 1 0 0 0 8 5.1z"/></svg>';
const PAUSE_IC = '<svg viewBox="0 0 24 24" width="18" height="18" fill="currentColor"><rect x="6" y="5" width="4" height="14" rx="1.2"/><rect x="14" y="5" width="4" height="14" rx="1.2"/></svg>';
const VOICE_MAX = 300;   // seconds, same limit as the server
const fmtDur = (s) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, "0")}`;
let recCancel = null, recFinish = null, recAutoSend = null;

async function recStart(onTick) {
  if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === "undefined")
    throw new Error("Brauzeringiz ovoz yozishni qo'llab-quvvatlamaydi");
  let stream;
  try { stream = await navigator.mediaDevices.getUserMedia({ audio: true }); }
  catch { throw new Error("Mikrofonga ruxsat berilmadi. Brauzer sozlamalarida mikrofonni yoqing"); }
  voiceStop();
  const type = ["audio/webm;codecs=opus", "audio/webm", "audio/mp4", "audio/ogg;codecs=opus"].find((t) => MediaRecorder.isTypeSupported?.(t));
  const rec = new MediaRecorder(stream, type ? { mimeType: type } : undefined);
  const chunks = [];
  const t0 = Date.now();
  rec.ondataavailable = (e) => { if (e.data.size) chunks.push(e.data); };
  rec.start(250);
  const timer = setInterval(() => {
    const sec = (Date.now() - t0) / 1000;
    onTick(sec);
    if (sec >= VOICE_MAX) recAutoSend?.();
  }, 250);
  const stop = () => new Promise((res) => {
    clearInterval(timer);
    recCancel = recFinish = null;
    if (rec.state === "inactive") return res();
    rec.onstop = () => { stream.getTracks().forEach((t) => t.stop()); res(); };
    rec.stop();
  });
  recCancel = () => { stop(); };
  recFinish = async () => {
    const duration = Math.min(VOICE_MAX, Math.round((Date.now() - t0) / 1000));
    await stop();
    return { blob: new Blob(chunks, { type: rec.mimeType || type || "audio/webm" }), duration };
  };
}

/* ---------- voice: player (one shared <audio>, works across re-renders) */
const voice = { audio: null, mid: 0 };
function voiceBars(id) {   // decorative waveform, stable per message
  let x = id * 9301 + 49297;
  return Array.from({ length: 32 }, (_, i) => {
    x = (x * 9301 + 49297) % 233280;
    const h = 22 + Math.round((x / 233280) * 70 * (0.55 + 0.45 * Math.sin(i / 3)));
    return `<i style="height:${Math.max(18, h)}%"></i>`;
  }).join("");
}
function voiceHtml(m) {
  const playing = voice.mid === m.id && voice.audio && !voice.audio.paused;
  return `<div class="vmsg" data-mid="${m.id}" data-src="${esc(m.data.audio)}" data-dur="${m.data.duration || 0}">
    <button type="button" class="vplay" data-vplay aria-label="Tinglash">${playing ? PAUSE_IC : PLAY_IC}</button>
    <div class="vbars">${voiceBars(m.id)}</div>
    <small class="vtime">${fmtDur(m.data.duration || 0)}</small>
  </div>`;
}
const voiceEl = (mid) => document.querySelector(`.vmsg[data-mid="${mid}"]`);
function voicePaint() {
  const v = voiceEl(voice.mid), a = voice.audio;
  if (!v || !a) return;
  const dur = Number(v.dataset.dur) || a.duration || 1;
  const p = Math.min(1, a.currentTime / dur);
  const bars = $$(".vbars i", v);
  bars.forEach((b, i) => b.classList.toggle("on", i / bars.length < p));
  $(".vtime", v).textContent = fmtDur(a.paused && !a.currentTime ? dur : a.currentTime);
  $(".vplay", v).innerHTML = a.paused ? PLAY_IC : PAUSE_IC;
}
function voiceStop() {
  if (!voice.audio) return;
  const old = voice.mid;
  voice.audio.pause();
  voice.audio.currentTime = 0;
  voicePaint();
  const v = voiceEl(old);
  if (v) { $$(".vbars i", v).forEach((b) => b.classList.remove("on")); $(".vtime", v).textContent = fmtDur(Number(v.dataset.dur)); }
}
function voiceToggle(v) {
  const mid = Number(v.dataset.mid);
  if (voice.mid !== mid || !voice.audio) {
    voiceStop();
    voice.audio = new Audio(v.dataset.src);
    voice.mid = mid;
    voice.audio.addEventListener("timeupdate", voicePaint);
    voice.audio.addEventListener("play", voicePaint);
    voice.audio.addEventListener("pause", voicePaint);
    voice.audio.addEventListener("ended", () => { voice.audio.currentTime = 0; voicePaint(); const e = voiceEl(mid); if (e) $$(".vbars i", e).forEach((b) => b.classList.remove("on")); });
    voice.audio.addEventListener("error", () => toast("Ovozli xabarni ochib bo'lmadi"));
  }
  if (voice.audio.paused) voice.audio.play().catch(() => {});
  else voice.audio.pause();
}
function voiceSeek(v, ratio) {
  if (voice.mid !== Number(v.dataset.mid) || !voice.audio) voiceToggle(v);
  const dur = Number(v.dataset.dur) || voice.audio.duration;
  if (dur && isFinite(dur)) voice.audio.currentTime = Math.max(0, Math.min(1, ratio)) * dur;
  voicePaint();
}

const SEND_IC = '<svg viewBox="0 0 24 24" width="24" height="24" fill="currentColor"><path d="M3.4 20.4 21 12.9a1 1 0 0 0 0-1.8L3.4 3.6a.8.8 0 0 0-1.1.9L4 11l9 1-9 1-1.7 6.5a.8.8 0 0 0 1.1.9z"/></svg>';
const RECEIPT_IC = '<svg viewBox="0 0 24 24" width="18" height="18" fill="currentColor"><path d="M6 2h12a2 2 0 0 1 2 2v17.3a.7.7 0 0 1-1.1.6L16.5 20l-2.3 1.9a.7.7 0 0 1-.9 0L12 20.4l-1.3 1.5a.7.7 0 0 1-.9 0L7.5 20l-2.4 1.9a.7.7 0 0 1-1.1-.6V4a2 2 0 0 1 2-2zm2 5a1 1 0 0 0 0 2h8a1 1 0 0 0 0-2zm0 4a1 1 0 0 0 0 2h8a1 1 0 0 0 0-2zm0 4a1 1 0 0 0 0 2h4a1 1 0 0 0 0-2z"/></svg>';
const PAY_LABEL = { pending: "Tekshirilmoqda", accepted: "To'lov tasdiqlandi", rejected: "Chek rad etildi" };

function orderMini(o, mid, side, title) {
  if (!o) return `<div class="cm-card"><b>${title}</b><small>Buyurtma topilmadi</small></div>`;
  const shown = o.items.slice(0, 3);
  return `<div class="cm-card cm-order">
    <div class="cmo-h"><b>${title}</b>${statusBadge(o)}</div>
    ${shown.map((i) => `<div class="cmo-i">${i.image ? `<img src="${esc(i.image)}" alt="" loading="lazy">` : `<span class="noimg"></span>`}
      <span>${esc(L(i.title, i.titleRu))}${i.variant ? ` <small>(${esc(L(i.variant, i.variantRu))})</small>` : ""}</span><small>× ${i.qty}</small></div>`).join("")}
    ${o.items.length > 3 ? `<small class="muted">+ yana ${o.items.length - 3} ta mahsulot</small>` : ""}
    <div class="cmo-f"><span>Jami: <b>${fmtPrice(o.total)}</b></span><small>${icon("clock", 14)} ${fmtDay(o.deliveryDate)}, ${esc(o.deliveryTime)}</small></div>
    ${side === "shop" && o.status === "new" && mid ? `<div class="cm-acts">
        <button class="btn btn-primary sm" data-mact="accept:${mid}">${icon("check", 16)} Qabul qilish</button>
        <button class="btn sm danger" data-mact="reject:${mid}">Rad etish</button></div>` : ""}
    <a class="cm-link" href="${side === "shop" ? `/seller/orders?open=${o.id}` : "/orders"}" data-link>Buyurtmani ochish ›</a>
  </div>`;
}

function msgSnippet(m) {
  const d = m.data || {};
  return { text: m.text, voice: "🎤 Ovozli xabar", image: "📷 Rasm", item: "🛍 " + L(d.title, d.titleRu),
           order: `📦 Buyurtma #${d.orderId}`, receipt: "🧾 To'lov cheki", deal: "🤝 Kelishuv taklifi" }[m.kind] || m.text || "";
}

function quoteHtml(r, peerName) {
  if (!r) return "";
  const who = r.mine ? "Siz" : peerName;
  return `<div class="cm-quote" data-goto="${r.id}">${r.image ? `<img src="${esc(r.image)}" alt="" referrerpolicy="no-referrer">` : ""}
    <div><b translate="no">${esc(who)}</b><small ${r.kind === "text" ? 'translate="no"' : ""}>${r.deleted ? "Xabar o'chirilgan" : esc(r.text)}</small></div></div>`;
}

function msgHtml(m, side, peerName = "") {
  const d = m.data || {};
  if (m.kind === "status") {
    let t;
    if (d.payment) t = d.payment === "accepted" ? `✅ To'lov tasdiqlandi${d.amount ? " — " + fmtPrice(d.amount) : ""}${d.orderId ? ` (buyurtma #${d.orderId})` : ""}` : "❌ To'lov cheki rad etildi";
    else t = `📦 Buyurtma #${d.orderId}: ${esc(d.label || "")}`;
    return `<div class="cm-sys"><span>${t}</span><small>${hhmm(m.createdAt)}</small></div>`;
  }
  let body = "";
  if (m.kind === "text") body = `<div class="cm-text" translate="no">${esc(m.text)}</div>`;
  else if (m.kind === "voice") body = voiceHtml(m);
  else if (m.kind === "image") body = `<img class="cm-img" src="${esc(d.image)}" data-full="${esc(d.image)}" alt="" loading="lazy">`;
  else if (m.kind === "item") {
    body = `<div class="cm-card cm-item">
      <a href="/p/${d.itemId}" data-link class="cmi-top">${d.image ? `<img src="${esc(d.image)}" alt="" loading="lazy" referrerpolicy="no-referrer">` : `<span class="noimg"></span>`}
        <div><b>${esc(L(d.title, d.titleRu))}</b>
          ${d.opts?.length ? `<div class="cmi-opts">${d.opts.map((o) => `<span translate="no">${esc(o.value)}</span>`).join("")}${d.qty > 1 ? `<span>${d.qty} dona</span>` : ""}</div>` : d.qty > 1 ? `<div class="cmi-opts"><span>${d.qty} dona</span></div>` : ""}
          <span class="cmi-p">${fmtPrice(d.price)}${d.oldPrice > d.price ? ` <s>${fmtPrice(d.oldPrice)}</s>` : ""}</span>
          ${d.inStock === false ? '<small class="warn">Bu variant hozir yo\'q</small>' : ""}${d.sku ? `<small>SKU: ${esc(d.sku)}</small>` : ""}</div></a>
      ${side === "user" && !classifieds() ? `<button class="btn btn-primary sm" data-pick="${d.itemId}">${icon("cartPlus", 16)} Savatga</button>` : ""}
    </div>`;
  } else if (m.kind === "deal") {
    body = `<div class="cm-card cm-item cm-deal">
      <div class="cmo-h"><b>🤝 Kelishuv taklifi</b></div>
      <a href="/p/${d.itemId}" data-link class="cmi-top">${d.image ? `<img src="${esc(d.image)}" alt="" loading="lazy" referrerpolicy="no-referrer">` : `<span class="noimg"></span>`}
        <div><b>${esc(L(d.title, d.titleRu))}</b>${d.variant ? `<small translate="no">${esc(d.variant)}</small>` : ""}
          <small>${d.qty} × ${fmtPrice(d.price)}</small><span class="cmi-p">${fmtPrice(d.qty * d.price)}</span></div></a>
      <div class="cmd-info">${d.phone ? `<div>📞 <a href="tel:${esc(d.phone.replace(/\s/g, ""))}">${esc(d.phone)}</a></div>` : ""}
        ${d.address ? `<div>📍 <span translate="no">${esc(d.address)}</span></div>` : ""}
        ${d.note ? `<div>💬 <span translate="no">${esc(d.note)}</span></div>` : ""}</div>
      ${side === "shop" && d.dealId ? `<a class="btn btn-primary sm" href="/seller/crm?deal=${d.dealId}" data-link>${icon("users", 16)} CRM'da ochish</a>` : ""}
    </div>`;
  } else if (m.kind === "crm") {
    const [ic, label] = CHAT_ACTION[d.action] || ["•", ""];
    body = `<div class="cm-card cm-crmc ca-${esc(d.action)}" data-crm-deal="${d.dealId}" role="button" tabindex="0" title="Buyurtmani ko'rish"><span class="cmc-ic">${ic}</span>
      <div class="cmc-t"><b>${label}</b>
        ${d.amount ? `<span class="cmi-p">${fmtPrice(d.amount)}</span>` : ""}
        ${d.reasonLabel ? `<small>Sabab: ${esc(d.reasonLabel)}</small>` : ""}
        ${d.items?.length ? `<small translate="no">${d.items.map((i) => esc(i.title) + (i.qty > 1 ? ` × ${i.qty}` : "")).join(", ")}</small>` : ""}
        <small>Kelishuv #${d.dealId}${d.total && !d.amount ? ` · ${fmtPrice(d.total)}` : ""}</small></div>
      ${d.delivery ? deliveryHtml(d.delivery) : ""}</div>`;
  } else if (m.kind === "payreq") body = payreqCard(d, side);
  else if (m.kind === "paycheck") body = paycheckCard(d, side);
  else if (m.kind === "review") body = reviewCard(d, side);
  else if (m.kind === "order") body = orderMini(d.order, m.id, side, `📦 Buyurtma #${d.orderId}`);
  else if (m.kind === "receipt") {
    body = `<div class="cm-card cm-receipt">
      <div class="cmo-h"><b>🧾 To'lov cheki</b><span class="pay-st pay-${d.status}">${PAY_LABEL[d.status] || ""}</span></div>
      <img class="cm-img" src="${esc(d.image)}" data-full="${esc(d.image)}" alt="" loading="lazy">
      ${d.amount ? `<div>Summa: <b>${fmtPrice(d.amount)}</b></div>` : ""}
      ${d.orderId ? `<small>Buyurtma #${d.orderId}${d.order ? " · " + fmtPrice(d.order.total) : ""}</small>` : ""}
      ${side === "shop" && d.status === "pending" ? `<div class="cm-acts">
        <button class="btn btn-primary sm" data-mact="accept:${m.id}">${icon("check", 16)} Tasdiqlash</button>
        <button class="btn sm danger" data-mact="reject:${m.id}">Rad etish</button></div>` : ""}
    </div>`;
  }
  const cap = m.text && m.kind !== "text" ? `<div class="cm-text" translate="no">${esc(m.text)}</div>` : "";
  const menu = `<button type="button" class="cm-more" data-mmenu aria-label="Amallar" title="Amallar">⌄</button>`;
  return `<div class="cm ${m.mine ? "mine" : ""} cm-${m.kind}" data-mid="${m.id}">${menu}${quoteHtml(m.reply, peerName)}${body}${cap}<small class="cm-time">${m.edited ? "tahrirlangan · " : ""}${hhmm(m.createdAt)}</small></div>`;
}

const QUICK_ASK = ["Assalomu alaykum! Bu mahsulot bormi?", "Oxirgi narxi qancha?", "Yetkazib berish bormi?", "Qanday o'lcham va ranglari bor?"];

/* buyer -> seller: what exactly they want to take (product, variant, quantity) and how to reach them */
async function dealOffer(cid, itemId, done, pre = null) {
  const { items } = await api(`/api/chats/${cid}/attach`).catch(() => ({ items: [] }));
  if (!items.length) return toast("Bu do'konda hozircha mahsulot yo'q");
  let it = items.find((x) => x.id === itemId) || items[0];
  const d = modal(`<h2>🤝 Kelishuv taklifi</h2>
    <p class="sub">Sotuvchiga nimani olmoqchi ekaningizni yuboring. Narx, to'lov va yetkazishni u bilan chatda kelishasiz.</p>
    <form class="form" id="dof" novalidate>
      <div class="field"><label>Mahsulot</label><select name="item">${items.map((x) => `<option value="${x.id}" ${x.id === it.id ? "selected" : ""}>${esc(itemTitle(x))}</option>`).join("")}</select></div>
      <div id="dofItem"></div>
      <div class="field"><label>Telefon *</label><input name="phone" inputmode="tel" value="${esc(state.me?.phone || "")}" placeholder="+998 90 123 45 67"></div>
      <div class="field"><label>Manzil</label><input name="address" maxlength="200" placeholder="Shahar, tuman, ko'cha"></div>
      <div class="field"><label>Izoh</label><input name="note" maxlength="500" placeholder="Masalan: ertaga kechqurun olib ketaman"></div>
      <div class="form-error"></div>
      <div class="modal-foot"><button type="button" class="btn" data-x>Bekor qilish</button><button class="btn btn-primary">Yuborish</button></div>
    </form>`);
  const f = $("#dof", d);
  let sel = [], qty = 1;
  const variant = () => (it.options.length && sel.every(Boolean)
    ? (it.variants || []).find((v) => v.active && v.values.every((x, i) => x === sel[i])) : null);
  const price = () => variant()?.price ?? it.price;
  const paint = () => {
    const v = variant();
    const miss = it.options.length && sel.every(Boolean) && !v;
    $("#dofItem", d).innerHTML = `<div class="dof-item">
        ${sthumbImg(it.images[0])}
        <div class="dof-t"><b>${esc(itemTitle(it))}</b>
          <span class="cmi-p">${fmtPrice(price())}</span>${miss ? '<small class="warn">Bunday variant yo\'q</small>' : ""}</div>
      </div>
      ${it.options.map((o, i) => `<div class="field"><label>${esc(L(o.name.uz, o.name.ru))}</label>
        <select data-opt="${i}"><option value="">Tanlang</option>${o.values.map((x) => `<option value="${esc(x.uz)}" ${sel[i] === x.uz ? "selected" : ""}>${esc(L(x.uz, x.ru))}</option>`).join("")}</select></div>`).join("")}
      <div class="dof-qty"><span>Soni</span>
        <div class="qty sm"><button type="button" data-dq="-1">−</button><span>${qty}</span><button type="button" data-dq="1">+</button></div>
        <b>${fmtPrice(price() * qty)}</b></div>`;
  };
  const pickItem = () => { sel = it.options.map((o) => (o.values.length === 1 ? o.values[0].uz : "")); qty = 1; paint(); };
  pickItem();
  if (pre && pre.itemId === it.id) {   // what the buyer already picked when asking about this product
    (pre.opts || []).forEach((o) => { const i = it.options.findIndex((x) => x.name.uz === o.name); if (i >= 0) sel[i] = o.value; });
    qty = pre.qty || 1;
    paint();
  }
  f.item.addEventListener("change", () => { it = items.find((x) => x.id === Number(f.item.value)); pickItem(); });
  $("#dofItem", d).addEventListener("change", (e) => { const s = e.target.closest("[data-opt]"); if (s) { sel[Number(s.dataset.opt)] = s.value; paint(); } });
  $("#dofItem", d).addEventListener("click", (e) => { const b = e.target.closest("[data-dq]"); if (b) { qty = Math.max(1, Math.min(999, qty + Number(b.dataset.dq))); paint(); } });
  f.addEventListener("submit", (e) => {
    e.preventDefault();
    if (it.options.length && !variant()) return formError(f, "Variantni tanlang (rang, o'lcham…)");
    withBusy(e.submitter, async () => {
      try {
        await done({ kind: "deal", itemId: it.id, variantId: variant()?.id || null, qty,
                     phone: f.phone.value.trim(), address: f.address.value.trim(), note: f.note.value.trim() });
        d.close();
        toast("Taklif yuborildi. Sotuvchi javobini shu chatda kutib turing.");
      } catch (err) { formError(f, err.message); }
    });
  });
}
/* ---------- CRM commands in the chat (classifieds mode) */
const CHAT_ACTION = {
  accept: ["✅", "Buyurtma qabul qilindi", "Buyurtmani qabul qilish", "Kelishuv «Kelishildi» bosqichiga o'tadi"],
  paid: ["💳", "To'lov tasdiqlandi", "To'lovni tasdiqlash", "Summa xaridorga chek sifatida boradi"],
  shipping: ["🚚", "Buyurtma yo'lga chiqdi", "Yo'lga chiqarish", "Bosqich: Yetkazilmoqda"],
  delivered: ["📦", "Buyurtma yetkazildi", "Yetkazildi", "Kelishuv «Sotildi» bo'ladi"],
  cancel: ["❌", "Buyurtma bekor qilindi", "Bekor qilish", "Sabab CRM statistikasida ko'rinadi"],
  returned: ["↩️", "Vozvrat qabul qilindi", "Vozvrat", "Mahsulot qaytarildi — sababi bilan"],
  refunded: ["💸", "Pul qaytarildi", "Pulni qaytarish", "To'lov qaytarilgani belgilanadi"],
  delivery: ["📝", "Yetkazish ma'lumoti yangilandi", "Kuryer ma'lumotini tahrirlash", "Trek raqam, narx yoki chek rasmini qo'shish / o'zgartirish"],
};
const ACTION_FORM = new Set(["paid", "shipping", "cancel", "returned", "refunded", "delivery"]);
const COURIERS = ["Yandex Dostavka", "Express24", "BTS Express", "Fargo", "UzPost", "Starex", "O'z kuryerimiz"];
const DLV_PAYER = { buyer: "Xaridor to'laydi", seller: "Sotuvchi to'laydi" };
/* courier info of a shipped order: chat card, order pages, CRM drawer */
function deliveryHtml(v) {
  if (!v) return "";
  const fee = v.payer === "seller" ? (v.fee ? `${fmtPrice(v.fee)} · sotuvchi to'laydi` : "Bepul — sotuvchi to'laydi")
    : v.fee ? `${fmtPrice(v.fee)} · xaridor to'laydi` : v.payer === "buyer" ? "Xaridor to'laydi" : "";
  return `<div class="dlv">
    ${v.photo ? `<img class="dlv-ph" src="${esc(v.photo)}" data-full="${esc(v.photo)}" alt="Yetkazish cheki" loading="lazy">` : ""}
    <div class="dlv-t">${v.service ? `<div>🚚 <b translate="no">${esc(v.service)}</b></div>` : ""}
      ${v.tracking ? `<div><span>Trek raqam:</span> <b translate="no">${esc(v.tracking)}</b></div>` : ""}
      ${fee ? `<div><span>Yetkazish:</span> <b>${fee}</b></div>` : ""}</div></div>`;
}
/* the courier fields: the "on the way" command, and editing them later (tracking number known later, a typo) */
function deliveryFieldsHtml(v = {}) {
  const payer = v.payer || "buyer";
  return `<div class="field"><label for="caSvc">Yetkazib berish xizmati</label>
      <div class="ask-quick">${COURIERS.map((c) => `<button type="button" data-svc="${esc(c)}">${esc(c)}</button>`).join("")}</div>
      <input id="caSvc" maxlength="60" value="${esc(v.service || "")}" placeholder="Masalan: BTS Express" translate="no"></div>
    <div class="field"><label for="caTrack">Trek / yuk xati raqami</label><input id="caTrack" maxlength="60" value="${esc(v.tracking || "")}" placeholder="Masalan: BTS-123456" translate="no"></div>
    <div class="field"><label for="caFee">Yetkazish narxi</label><input id="caFee" inputmode="numeric" value="${v.fee ? fmtMoney(v.fee) : ""}" placeholder="0 — bepul bo'lsa bo'sh qoldiring"></div>
    <div class="field"><label>Yetkazishni kim to'laydi?</label><div class="dlv-pay">${Object.entries(DLV_PAYER).map(([k, l]) =>
      `<label class="rp-opt"><input type="radio" name="payer" value="${k}" ${k === payer ? "checked" : ""}><span><b>${l}</b></span></label>`).join("")}</div></div>
    <div class="field"><label>Chek yoki yuk xati rasmi</label>
      <label class="btn sm dlv-up"><input type="file" id="caPhoto" accept="image/*" hidden>📷 <span>${v.photo ? "Rasmni almashtirish" : "Rasm biriktirish"}</span></label>
      <div id="caPhPrev" class="dlv-prev" hidden></div></div>`;
}
/* wires the fields of deliveryFieldsHtml inside form f -> a function that reads them */
function bindDelivery(f, v = {}) {
  let photo = v.photo || "";
  const prev = $("#caPhPrev", f);
  const show = () => {
    prev.hidden = !photo;
    prev.innerHTML = photo ? `<img src="${esc(photo)}" alt=""><button type="button" class="icon-btn sm" data-ph-x aria-label="Olib tashlash">${icon("close", 16)}</button>` : "";
  };
  show();
  f.addEventListener("click", (e) => {
    const b = e.target.closest("[data-svc]");
    if (b) $("#caSvc", f).value = b.dataset.svc;
    if (e.target.closest("[data-ph-x]")) { photo = ""; $("#caPhoto", f).value = ""; show(); }
  });
  $("#caPhoto", f).addEventListener("change", async (e) => {
    prev.hidden = false;
    prev.innerHTML = '<div class="skeleton" style="width:72px;height:72px;border-radius:10px"></div>';
    try { photo = await uploadImage(e.target.files[0]); } catch (err) { formError(f, err.message); }
    show();
  });
  return () => ({ service: $("#caSvc", f).value.trim(), tracking: $("#caTrack", f).value.trim(),
    fee: $("#caFee", f).value.replace(/\s/g, ""), payer: $("input[name=payer]:checked", f)?.value || "", photo });
}
/* CRM drawer / orders page: edit the courier info -> the buyer gets a line in the chat */
function editDelivery(deal, done) {
  const m = modal(`<h2>📝 Kuryer ma'lumoti</h2>
    <form class="form" id="caF" novalidate>${deliveryFieldsHtml(deal.delivery || {})}
      <p class="muted">Saqlangach, xaridorga chatda yangilangan ma'lumot boradi.</p>
      <div class="form-error"></div>
      <div class="modal-foot"><button type="button" class="btn" data-x>Bekor qilish</button><button class="btn btn-primary">Saqlash</button></div>
    </form>`);
  const f = $("#caF", m);
  const read = bindDelivery(f, deal.delivery || {});
  f.addEventListener("submit", (e) => {
    e.preventDefault();
    withBusy(e.submitter, async () => {
      try {
        const r = await api(`/api/crm/deals/${deal.id}/delivery`, { method: "PUT", body: JSON.stringify(read()) });
        m.close();
        toast(r.notified ? "Saqlandi — xaridorga chatda xabar yuborildi" : "Saqlandi");
        done?.(r.delivery);
      } catch (err) { formError(f, err.message); }
    });
  });
}
const PAY_BADGE = { paid: ["paid", "💳 To'langan"], refunded: ["refunded", "💸 Pul qaytarilgan"] };
const NOTE_HINT = {
  accept: "Masalan: ertaga 14:00 gacha tayyor bo'ladi", paid: "Masalan: Click orqali qabul qilindi",
  shipping: "Masalan: kuryer bugun 18:00 gacha yetkazadi", delivered: "Masalan: xaridingiz uchun rahmat!",
  delivery: "Masalan: trek raqam qo'shildi",
  cancel: "Xaridorga qisqa tushuntirish", returned: "Masalan: pul 3 kun ichida qaytariladi", refunded: "Masalan: kartangizga qaytarildi",
};

function paintDealBar(bar, info, side) {
  if (!bar) return;
  const d = info?.deal;
  if (!info?.enabled || (side === "user" && (!d || ["new", "talking"].includes(d.stage) && !d.payment))) { bar.hidden = true; return; }
  bar.hidden = false;
  const n = info.deals?.length || 0;
  const list = n > 1 ? `<button type="button" class="btn sm dbar-list" data-deal-list title="Barcha buyurtmalar">📋 <span>${n}</span></button>` : "";
  if (side === "user") {   // the buyer: just where the order is
    bar.innerHTML = `<div class="dbar dbar-user"><span class="dbar-st st-${esc(d.stage)}">${esc(d.stageLabel)}</span>
      <span class="dbar-t">Buyurtma #${d.id}${d.total ? ` · <b>${fmtPrice(d.total)}</b>` : ""}</span>
      ${PAY_BADGE[d.payment] ? `<span class="dbar-pay ${PAY_BADGE[d.payment][0]}">${PAY_BADGE[d.payment][1]}</span>` : ""}
      <a class="btn sm" href="/orders#d${d.id}" data-link>Buyurtmalarim</a></div>`;
    return;
  }
  if (!d) {
    bar.innerHTML = `<div class="dbar"><span class="dbar-t muted">CRM'da kelishuv yo'q</span>
      <button type="button" class="btn sm btn-primary" data-ca="accept">✅ Buyurtmani qabul qilish</button></div>`;
    return;
  }
  const what = d.items.length ? d.items.map((i) => i.title + (i.qty > 1 ? ` × ${i.qty}` : "")).join(", ") : "Mahsulot tanlanmagan";
  const p = d.primary;
  bar.innerHTML = `<div class="dbar">
    <button type="button" class="dbar-main" data-deal-open="${d.id}" title="Kelishuvni ochish">
      <span class="dbar-l1"><span class="dbar-st st-${esc(d.stage)}">${esc(info.stages[d.stage] || d.stage)}</span>
        <b>${fmtPrice(d.total)}</b>${PAY_BADGE[d.payment] ? `<span class="dbar-pay ${PAY_BADGE[d.payment][0]}">${PAY_BADGE[d.payment][1]}</span>` : ""}</span>
      <small><span>#${d.id}</span> · <span translate="no">${esc(what)}</span></small></button>
    ${list}${d.actions.includes("delivery") ? `<button type="button" class="icon-btn dbar-more" data-ca="delivery" aria-label="Kuryer ma'lumoti" title="${d.delivery?.tracking ? "Kuryer ma'lumotini tahrirlash" : "Trek raqam qo'shish"}">📝</button>` : ""}${p ? `<button type="button" class="btn sm btn-primary dbar-next" data-ca="${p}">${CHAT_ACTION[p][0]} <span>${CHAT_ACTION[p][2]}</span></button>` : ""}
    <button type="button" class="icon-btn dbar-more" data-ca-menu aria-label="Barcha amallar" title="Barcha amallar">⚡</button>
  </div>`;
}

function dealListMenu(info, side, pick) {
  const cur = info.deal?.id;
  const m = modal(`<h2>Buyurtmalar</h2>
    <p class="sub">Shu xaridorning barcha kelishuvlari. Tanlang — panel va buyruqlar o'sha buyurtma uchun ishlaydi.</p>
    <div class="ca-list">${info.deals.map((x) => `<button type="button" class="ca-row dl-row ${x.id === cur ? "on" : ""}" data-id="${x.id}">
      <span class="dbar-st st-${esc(x.stage)}">${esc(side === "shop" ? x.stageLabel : x.buyerLabel)}</span>
      <span class="dl-t"><b>#${x.id} · ${fmtPrice(x.total)}</b>${PAY_BADGE[x.payment] ? ` <span class="dbar-pay ${PAY_BADGE[x.payment][0]}">${PAY_BADGE[x.payment][1]}</span>` : ""}
        <small translate="no">${esc(x.items.join(", ") || "—")}</small><small>${fmtDate(x.createdAt)}</small></span></button>`).join("")}</div>`);
  $(".ca-list", m).addEventListener("click", (e) => {
    const b = e.target.closest("[data-id]");
    if (!b) return;
    m.close();
    pick(Number(b.dataset.id));
  });
}

function dealActionsMenu(info, pick) {
  const can = new Set(info.deal ? info.deal.actions : ["accept"]);
  const m = modal(`<h2>Buyurtma bo'yicha amallar</h2>
    <p class="sub">Har bir amal CRM'dagi kelishuvni o'zgartiradi va xaridorga chatda xabar bo'lib boradi.</p>
    <div class="ca-list">${Object.entries(CHAT_ACTION).map(([k, [ic, , verb, hint]]) => `<button type="button" class="ca-row" data-a="${k}" ${can.has(k) ? "" : "disabled"}>
      <span class="ca-ic">${ic}</span><span><b>${verb}</b><small>${hint}</small></span></button>`).join("")}</div>`);
  $(".ca-list", m).addEventListener("click", (e) => {
    const b = e.target.closest("[data-a]");
    if (!b || b.disabled) return;
    m.close();
    pick(b.dataset.a);
  });
}

function dealActionForm(a, info, run) {
  const d = info.deal || { total: 0, paidAmount: 0 };
  const [ic, , verb] = CHAT_ACTION[a];
  const reasons = a === "cancel" ? info.lostReasons : a === "returned" ? info.returnReasons : null;
  const amount = a === "paid" ? d.total : a === "refunded" ? d.paidAmount : 0;
  const m = modal(`<h2>${ic} ${verb}</h2>
    <form class="form" id="caF" novalidate>
      ${a === "paid" || a === "refunded" ? `<div class="field"><label for="caAmt">${a === "paid" ? "Qabul qilingan summa" : "Qaytarilgan summa"} *</label>
        <input id="caAmt" inputmode="numeric" value="${amount ? fmtMoney(amount) : ""}" placeholder="0"></div>` : ""}
      ${a === "shipping" || a === "delivery" ? deliveryFieldsHtml(a === "delivery" ? d.delivery || {} : {}) : ""}
      ${reasons ? `<div class="field"><label>Sabab *</label><div class="rp-list">${Object.entries(reasons).map(([k, l], i) =>
        `<label class="rp-opt"><input type="radio" name="r" value="${k}" ${i ? "" : "checked"}><span><b>${l}</b></span></label>`).join("")}</div></div>` : ""}
      <div class="field"><label for="caNote">Xaridorga izoh</label>
        <input id="caNote" maxlength="500" placeholder="${NOTE_HINT[a]}"></div>
      ${a === "cancel" ? '<p class="muted">Xaridor sababni ko\'rmaydi — faqat izohingizni.</p>' : ""}
      <div class="form-error"></div>
      <div class="modal-foot"><button type="button" class="btn" data-x>Bekor qilish</button><button class="btn btn-primary">${a === "delivery" ? "Saqlash" : "Yuborish"}</button></div>
    </form>`);
  const f = $("#caF", m);
  const readDelivery = a === "shipping" || a === "delivery" ? bindDelivery(f, a === "delivery" ? d.delivery || {} : {}) : null;
  f.addEventListener("submit", (e) => {
    e.preventDefault();
    withBusy(e.submitter, async () => {
      try {
        await run(a, { amount: $("#caAmt", f)?.value.replace(/\s/g, "") || "", reason: $("input[name=r]:checked", f)?.value || "", note: $("#caNote", f).value.trim(),
          ...(readDelivery ? { delivery: readDelivery() } : {}) });
        m.close();
      } catch (err) { formError(f, err.message); }
    });
  });
}

/* buyer: "write to the seller" on a product -> pick what exactly they mean (color, size, quantity) and ask */
const ITEM_ASK = ["Assalomu alaykum! Bu mahsulot bormi?", "Oxirgi narxi qancha?", "Yetkazib berish bormi?", "Boshqa ranglari bormi?", "O'lchami to'g'ri keladimi?"];
function askAbout(it, send) {
  const opts = it.options || [];
  const sel = opts.map((o) => (o.values.length === 1 ? o.values[0].uz : ""));
  let qty = 1;
  const d = modal(`<h2>Sotuvchiga savol</h2>
    <form class="form ask-form" id="askF" novalidate>
      <div id="askItem"></div>
      ${opts.map((o, i) => `<div class="ask-opt"><label>${esc(L(o.name.uz, o.name.ru))}</label>
        <div class="ask-vals">${o.values.map((x) => `<button type="button" class="ask-v ${sel[i] === x.uz ? "on" : ""}" data-o="${i}" data-v="${esc(x.uz)}" aria-pressed="${sel[i] === x.uz}">${esc(L(x.uz, x.ru))}</button>`).join("")}</div></div>`).join("")}
      <div class="dof-qty"><span>Soni</span>
        <div class="qty sm"><button type="button" data-dq="-1" aria-label="Kamaytirish">−</button><span id="askQty">1</span><button type="button" data-dq="1" aria-label="Ko'paytirish">+</button></div></div>
      <div class="field"><label for="askText">Savolingiz</label>
        <div class="ask-quick">${ITEM_ASK.map((q) => `<button type="button" data-q="${esc(tr(q))}">${esc(q)}</button>`).join("")}</div>
        <textarea id="askText" rows="3" maxlength="1000">${esc(tr(ITEM_ASK[0]))}</textarea></div>
      <div class="form-error"></div>
      <div class="modal-foot"><button type="button" class="btn" data-x>Bekor qilish</button>
        <button class="btn btn-primary">${icon("chat", 18)} Chatga yuborish</button></div>
    </form>`);
  const f = $("#askF", d);
  const variant = () => (opts.length && sel.every(Boolean)
    ? (it.variants || []).find((v) => v.values.every((x, i) => x === sel[i])) : null);
  const paint = () => {
    const v = variant(), price = v?.price ?? it.price, old = v ? v.oldPrice : it.oldPrice;
    const gone = opts.length && sel.every(Boolean) && (!v || !v.active || v.stock <= 0);
    const chosen = sel.filter(Boolean).join(", ");
    $("#askItem", d).innerHTML = `<div class="dof-item">${sthumbImg(it.images[0])}
      <div class="dof-t"><b translate="no">${esc(itemTitle(it))}</b>
        <span class="cmi-p">${fmtPrice(price * qty)}${old && old > price ? ` <s>${fmtPrice(old * qty)}</s>` : ""}</span>
        ${chosen || qty > 1 ? `<small>${chosen ? `<span translate="no">${esc(chosen)}</span>` : ""}${chosen && qty > 1 ? " · " : ""}${qty > 1 ? `<span>${qty} dona</span>` : ""}</small>` : ""}
        ${gone ? '<small class="warn">Bu variant hozir yo\'q — sotuvchidan so\'rab ko\'ring</small>' : ""}</div></div>`;
    $("#askQty", d).textContent = qty;
  };
  paint();
  f.addEventListener("click", (e) => {
    const v = e.target.closest("[data-v]");
    if (v) {
      const i = Number(v.dataset.o);
      sel[i] = sel[i] === v.dataset.v ? "" : v.dataset.v;   // tap again to unselect: the question may be about one option only
      $$(`[data-o="${i}"]`, f).forEach((x) => { const on = x.dataset.v === sel[i]; x.classList.toggle("on", on); x.setAttribute("aria-pressed", on); });
      return paint();
    }
    const q = e.target.closest("[data-dq]");
    if (q) { qty = Math.max(1, Math.min(999, qty + Number(q.dataset.dq))); return paint(); }
    const t = e.target.closest("[data-q]");
    if (t) { const ta = $("#askText", f); ta.value = t.dataset.q; ta.focus(); }
  });
  f.addEventListener("submit", (e) => {
    e.preventDefault();
    withBusy(e.submitter, async () => {
      try { await send({ kind: "item", itemId: it.id, opts: sel, qty, text: $("#askText", f).value.trim() }); }
      catch (err) { formError(f, err.message); }
    });
  });
}
const sthumbImg = (src) => `<span class="dof-img">${src ? `<img src="${esc(src)}" alt="" referrerpolicy="no-referrer">` : I.image}</span>`;

/* ---------- attach pickers */
async function pickItem(cid, done) {
  const d = modal(`<h2>Mahsulot yuborish</h2>
    <input class="pick-q" id="pq" type="search" placeholder="Nomi yoki SKU bo'yicha qidirish">
    <div class="pick-list" id="pl"><div class="skeleton" style="height:60px;border-radius:12px"></div></div>`, { wide: true });
  const { items } = await api(`/api/chats/${cid}/attach`);
  const draw = (q = "") => {
    const ws = q.toLowerCase().split(/\s+/).filter(Boolean);
    const list = items.filter((it) => ws.every((w) => [it.title, it.titleRu, it.sku].join(" ").toLowerCase().includes(w)));
    $("#pl", d).innerHTML = list.length ? list.map((it) => `<button type="button" class="pick-row" data-id="${it.id}">
        ${it.images[0] ? `<img src="${esc(it.images[0])}" alt="">` : `<span class="noimg"></span>`}
        <span><b>${esc(itemTitle(it))}</b><small>SKU: ${esc(it.sku)} · ${it.stock} dona</small></span><b>${fmtPrice(it.price)}</b></button>`).join("")
      : `<div class="uempty">Mahsulot topilmadi</div>`;
  };
  draw();
  $("#pq", d).addEventListener("input", (e) => draw(e.target.value));
  $("#pl", d).addEventListener("click", (e) => {
    const b = e.target.closest("[data-id]");
    if (!b) return;
    d.close();
    done(Number(b.dataset.id)).catch?.((err) => toast(err.message));
  });
}

async function pickOrder(cid, done) {
  const d = modal(`<h2>Buyurtma yuborish</h2><div class="pick-list" id="pl"><div class="skeleton" style="height:60px;border-radius:12px"></div></div>`, { wide: true });
  const { orders } = await api(`/api/chats/${cid}/attach`);
  $("#pl", d).innerHTML = orders.length ? orders.map((o) => `<button type="button" class="pick-row" data-id="${o.id}">
      ${o.items[0]?.image ? `<img src="${esc(o.items[0].image)}" alt="">` : `<span class="noimg"></span>`}
      <span><b>Buyurtma #${o.id}</b><small>${o.items.length} ta mahsulot · ${fmtDay(o.deliveryDate)}</small></span>
      <span class="pr-r"><b>${fmtPrice(o.total)}</b>${statusBadge(o)}</span></button>`).join("")
    : `<div class="uempty">Bu do'kon bilan hali buyurtmalar yo'q</div>`;
  $("#pl", d).addEventListener("click", (e) => {
    const b = e.target.closest("[data-id]");
    if (!b) return;
    d.close();
    done(Number(b.dataset.id)).catch?.((err) => toast(err.message));
  });
}

/* complaint about the other side's message -> goes to the admins */
const REPORT_REASONS = [
  ["spam", "Spam yoki reklama", "Keraksiz reklama, bir xil xabarlar"],
  ["insult", "Haqorat yoki qo'pollik", "So'kinish, tahdid, kamsitish"],
  ["fraud", "Firibgarlik", "Oldindan pul so'rash, soxta chek, aldov"],
  ["other", "Boshqa sabab", "Sababni izohda yozing"],
];
function reportForm(cid, m) {
  const d = modal(`<h2>Shikoyat qilish</h2>
    <p class="muted rp-sub">Xabar: <span translate="${m.kind === "text" ? "no" : "yes"}">${esc(msgSnippet(m).slice(0, 120))}</span></p>
    <form class="form" id="rpf">
      <div class="rp-list">${REPORT_REASONS.map(([k, l, h], i) => `<label class="rp-opt">
        <input type="radio" name="reason" value="${k}" ${i ? "" : "checked"}><span><b>${l}</b><small>${h}</small></span></label>`).join("")}</div>
      <div class="field"><label>Izoh</label><textarea name="comment" rows="3" maxlength="500" placeholder="Nima bo'ldi? (ixtiyoriy)"></textarea></div>
      <div class="form-error" id="rpErr"></div>
      <p class="muted rp-note">Shikoyat administratorga yuboriladi. Suhbatdoshingiz bu haqda bilmaydi.</p>
      <div class="modal-foot"><button type="button" class="btn" data-x>Bekor qilish</button><button class="btn danger">Yuborish</button></div>
    </form>`);
  const f = $("#rpf", d);
  f.addEventListener("submit", (e) => {
    e.preventDefault();
    withBusy(e.submitter, async () => {
      try {
        await post(`/api/chats/${cid}/messages/${m.id}/report`, { reason: f.reason.value, comment: f.comment.value.trim() });
        d.close();
        toast("Shikoyatingiz yuborildi. Rahmat!");
      } catch (err) { formError(f, err.message); }
    });
  });
}

async function receiptForm(cid, done) {
  const { orders } = await api(`/api/chats/${cid}/attach`).catch(() => ({ orders: [] }));
  const open = orders.filter((o) => o.status !== "cancelled");
  const d = modal(`<h2>To'lov chekini yuborish</h2>
    <form class="form" id="rf">
      <label class="rc-drop" id="rcDrop">
        <input type="file" accept="image/*" id="rcFile" hidden>
        <span class="rc-ph">${RECEIPT_IC}<b>Chek rasmini tanlang</b><small>Click, Payme, Uzum yoki bank ilovasidagi skrinshot</small></span>
        <img id="rcPrev" hidden alt="">
      </label>
      ${open.length ? `<div class="field"><label>Buyurtma</label><select name="orderId">
          ${open.map((o) => `<option value="${o.id}">#${o.id} — ${fmtPrice(o.total)}</option>`).join("")}<option value="">Buyurtmasiz</option></select></div>` : ""}
      <div class="field"><label>To'langan summa, so'm</label><input name="amount" inputmode="numeric" placeholder="Masalan: 150 000" value="${open[0] ? open[0].total : ""}"></div>
      <div class="field"><label>Izoh</label><input name="text" maxlength="300" placeholder="Ixtiyoriy"></div>
      <div class="form-error" id="rfErr"></div>
      <div class="modal-foot"><button type="button" class="btn" data-x>Bekor qilish</button><button class="btn btn-primary">Yuborish</button></div>
    </form>`);
  let file = null;
  const f = $("#rf", d);
  f.orderId?.addEventListener("change", () => {
    const o = open.find((x) => x.id === Number(f.orderId.value));
    if (o) f.amount.value = o.total;
  });
  $("#rcFile", d).addEventListener("change", (e) => {
    file = e.target.files[0];
    if (!file) return;
    const p = $("#rcPrev", d);
    p.src = URL.createObjectURL(file);
    p.hidden = false;
    $(".rc-ph", d).hidden = true;
  });
  f.addEventListener("submit", (e) => {
    e.preventDefault();
    const btn = $(".btn-primary", f);
    withBusy(btn, async () => {
      if (!file) return formError(f, "Chek rasmini tanlang");
      try {
        const image = await uploadImage(file);
        await done({ kind: "receipt", image, amount: f.amount.value, orderId: f.orderId?.value ? Number(f.orderId.value) : null, text: f.text.value });
        d.close();
      } catch (err) { formError(f, err.message); }
    });
  });
}
