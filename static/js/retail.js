/* ================================================================ retail: Kassa (POS), Ombor (stock), Moliya (finance)
   Server: pos.py, warehouse.py, finance.py. All names here start with rt / pos / stk / fin (one global scope). */
const RT_PAY = { cash: "Naqd", card: "Karta", qr: "QR (Click / Payme)", debt: "Nasiya" };
const RT_DOC = { receipt: "Kirim", writeoff: "Hisobdan chiqarish", count: "Inventarizatsiya", return: "Yetkazuvchiga qaytarish" };
const RT_MOVE = { receipt: "Kirim", writeoff: "Hisobdan chiqarish", count: "Inventarizatsiya", return: "Yetkazuvchiga qaytarish",
  sale: "Kassa savdosi", sale_return: "Kassaga qaytarildi", online: "Onlayn savdo", online_return: "Onlayn qaytarish" };
const RT_SUP_PAY = { cash: "Naqd", card: "Karta", bank: "Bank o'tkazmasi" };
const rtNum = (v) => Number(digits(v));
const rtMoneyIn = (name, val, extra = "") => `<input name="${name}" data-money inputmode="numeric" autocomplete="off" value="${val ? fmtMoney(val) : ""}" ${extra}>`;
const rtImg = (src) => src ? `<img class="rt-img" src="${esc(src)}" alt="" loading="lazy">` : `<span class="rt-img rt-noimg">${icon("box", 18)}</span>`;
const rtName = (l) => `<b translate="no">${esc(l.title)}</b>${l.variant ? ` <span class="rt-var" translate="no">${esc(l.variant)}</span>` : ""}`;
const rtSigned = (n) => (n > 0 ? "+" : "") + fmtMoney(n);


/* a period picker: Bugun / 7 kun / 30 kun / Shu oy / Tanlash -> {from, to} (YYYY-MM-DD) */
const rtIso = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
function rtRange(key) {
  const t = new Date(), to = rtIso(t);
  if (key === "all") return { from: "", to: "" };
  if (key === "today") return { from: to, to };
  if (key === "month") return { from: rtIso(new Date(t.getFullYear(), t.getMonth(), 1)), to };
  const n = key === "7" ? 6 : key === "90" ? 89 : 29;
  return { from: rtIso(new Date(t.getTime() - n * 86400000)), to };
}
const RT_KEYS = [["today", "Bugun"], ["7", "7 kun"], ["30", "30 kun"], ["month", "Shu oy"], ["90", "90 kun"]];
/* opts.keys: other period chips; opts.datesFirst: the date fields before the chips */
function rtRangeBar(cur, onChange, { keys = RT_KEYS, datesFirst = false } = {}) {
  const el = document.createElement("div");
  el.className = "rt-range";
  const chips = `<div class="chips">${keys.map(([k, l]) => `<button type="button" class="chip ${cur.key === k ? "active" : ""}" data-rk="${k}">${l}</button>`).join("")}</div>`;
  const field = (k, label) => `<button type="button" class="dp-field ${cur[k] ? "on" : ""}" data-rd="${k}" aria-haspopup="dialog" aria-label="${tr(label)}">
      ${icon("calendar", 16)}<span>${cur[k] ? dpText(cur[k]) : tr(label)}</span></button>`;
  const dates = `<div class="rt-dates">${field("from", "Dan")}<i>—</i>${field("to", "Gacha")}</div>`;
  el.innerHTML = datesFirst ? dates + chips : chips + dates;
  el.addEventListener("click", (e) => {
    const b = e.target.closest("[data-rk]");
    if (b) return onChange({ key: b.dataset.rk, ...rtRange(b.dataset.rk) });
    const f = e.target.closest("[data-rd]");
    if (f) dpOpen(f, cur, (v) => {
      const r = { key: "", from: cur.from, to: cur.to, [f.dataset.rd]: v };
      if (r.from && r.to && r.from > r.to) [r.from, r.to] = [r.to, r.from];
      onChange(r);
    });
  });
  return el;
}

/* the calendar of a date field: the site's own look instead of the browser's (it can't be styled) */
const DP_UZ = { months: ["Yanvar", "Fevral", "Mart", "Aprel", "May", "Iyun", "Iyul", "Avgust", "Sentabr", "Oktabr", "Noyabr", "Dekabr"],
                days: ["Du", "Se", "Ch", "Pa", "Ju", "Sh", "Ya"] };
const dpLocale = () => ({ ru: "ru-RU", en: "en-GB" }[LANG]);
const dpMonth = (y, m) => dpLocale()
  ? new Date(y, m, 1).toLocaleDateString(dpLocale(), { month: "long", year: "numeric" }).replace(/^./, (c) => c.toUpperCase()).replace(" г.", "")
  : `${DP_UZ.months[m]} ${y}`;
const dpDays = () => dpLocale()
  ? [...Array(7)].map((_, i) => new Date(2024, 0, 1 + i).toLocaleDateString(dpLocale(), { weekday: "short" }).replace(".", "").slice(0, 2))
  : DP_UZ.days;   // 1 Jan 2024 was a Monday
const dpText = (iso) => iso.split("-").reverse().join(".");
function dpOpen(btn, cur, onPick) {
  document.querySelector(".dp-pop")?.remove();
  const which = btn.dataset.rd, value = cur[which], today = rtIso(new Date());
  const start = new Date((value || today) + "T00:00");
  let y = start.getFullYear(), m = start.getMonth();
  const pop = document.createElement("div");
  pop.className = "dp-pop";
  pop.setAttribute("role", "dialog");
  pop.setAttribute("translate", "no");
  const draw = () => {
    const first = (new Date(y, m, 1).getDay() + 6) % 7, n = new Date(y, m + 1, 0).getDate();
    const cells = [...Array(42)].map((_, i) => new Date(y, m, i - first + 1));
    pop.innerHTML = `<div class="dp-head"><b>${dpMonth(y, m)}</b>
        <button type="button" class="dp-nav" data-dm="-1" aria-label="${tr("Oldingi")}">‹</button><button type="button" class="dp-nav" data-dm="1" aria-label="${tr("Keyingi")}">›</button></div>
      <div class="dp-grid">${dpDays().map((d) => `<span class="dp-wd">${d}</span>`).join("")}
        ${cells.slice(0, Math.ceil((first + n) / 7) * 7).map((d) => {
          const iso = rtIso(d), inRange = cur.from && cur.to && iso > cur.from && iso < cur.to;
          const cls = [d.getMonth() !== m && "out", iso === today && "today", iso === value && "sel",
                       (iso === cur.from || iso === cur.to) && iso !== value && "edge", inRange && "in"].filter(Boolean).join(" ");
          return `<button type="button" class="dp-day ${cls}" data-dd="${iso}">${d.getDate()}</button>`;
        }).join("")}</div>
      <div class="dp-foot"><button type="button" data-dd="${today}">${tr("Bugun")}</button>${value ? `<button type="button" data-dd="">${tr("Tozalash")}</button>` : ""}</div>`;
  };
  const close = () => { pop.remove(); btn.removeAttribute("aria-expanded"); document.removeEventListener("pointerdown", outside, true); document.removeEventListener("keydown", esc, true); btn.focus(); };
  const outside = (e) => { if (!pop.contains(e.target) && !btn.contains(e.target)) close(); };
  const esc = (e) => { if (e.key === "Escape") { e.stopPropagation(); close(); } };
  pop.addEventListener("click", (e) => {
    e.stopPropagation();   // the bar under it must not see these clicks
    const nav = e.target.closest("[data-dm]");
    if (nav) { m += Number(nav.dataset.dm); if (m < 0) { m = 11; y--; } if (m > 11) { m = 0; y++; } return draw(); }
    const d = e.target.closest("[data-dd]");
    if (d) { close(); onPick(d.dataset.dd); }
  });
  draw();
  btn.parentElement.append(pop);
  btn.setAttribute("aria-expanded", "true");
  pop.style.left = Math.max(0, Math.min(btn.offsetLeft, btn.parentElement.clientWidth - pop.offsetWidth)) + "px";
  document.addEventListener("pointerdown", outside, true);
  document.addEventListener("keydown", esc, true);
  (pop.querySelector(".dp-day.sel") || pop.querySelector(".dp-day.today") || pop.querySelector(".dp-day"))?.focus();
}
const rtQs = (r) => `from=${r.from}&to=${r.to}`;

function rtTabs(tabs, cur) {
  return `<div class="seg rt-tabs">${tabs.map(([k, l]) => `<button type="button" data-rt-v="${k}" class="${k === cur ? "on" : ""}">${l}</button>`).join("")}</div>`;
}
function rtSetView(v) {
  const u = new URL(location.href);
  if (v) u.searchParams.set("v", v); else u.searchParams.delete("v");
  history.replaceState(history.state, "", u.pathname + u.search);
}

/* ================================================================ printing a receipt (58 / 80 mm printers) */
function rtPrint(html, title) {
  const w = window.open("", "_blank", "width=420,height=640");
  if (!w) return toast("Brauzer yangi oynani to'sib qo'ydi — ruxsat bering");
  w.document.write(`<!doctype html><html><head><meta charset="utf-8"><title>${esc(title)}</title><style>
    body{font:13px/1.35 ui-monospace,Menlo,Consolas,monospace;margin:0;padding:8px;width:72mm;color:#000}
    h1{font-size:16px;text-align:center;margin:0 0 2px} .c{text-align:center} .r{text-align:right}
    table{width:100%;border-collapse:collapse} td{vertical-align:top;padding:1px 0} hr{border:0;border-top:1px dashed #000;margin:6px 0}
    .big td{font-size:15px;font-weight:700} small{color:#333}
    @media print{@page{margin:0;size:80mm auto}}</style></head><body>${html}
    <script>window.onload=()=>{window.print();setTimeout(()=>window.close(),300)}<\/script></body></html>`);
  w.document.close();
}
function rtReceiptHtml(s) {
  const rows = s.lines.map((l) => `<tr><td colspan="2">${esc(l.title)}${l.variant ? " (" + esc(l.variant) + ")" : ""}</td></tr>
    <tr><td><small>${l.qty} × ${fmtMoney(l.price)}${l.discount ? ` − ${fmtMoney(l.discount)}` : ""}</small></td><td class="r">${fmtMoney(l.sum)}</td></tr>`).join("");
  const pays = s.kind === "sale" ? ["cash", "card", "qr", "debt"].filter((k) => s[k]).map((k) => `<tr><td>${tr(RT_PAY[k])}</td><td class="r">${fmtMoney(k === "cash" ? s.received : s[k])}</td></tr>`).join("")
    : `<tr><td>${tr("Qaytarildi")}</td><td class="r">${fmtMoney(s.total)}</td></tr>`;
  return `<h1>${esc(s.shop?.name || "")}</h1>
    <div class="c"><small>${esc([s.shop?.address, s.shop?.phone].filter(Boolean).join(" · "))}</small></div><hr>
    <div>${s.kind === "return" ? tr("Qaytarish") : tr("Chek")} #${s.number}<br>${fmtDate(s.at)}<br>${tr("Kassir")}: ${esc(s.user)}${s.client ? `<br>${tr("Mijoz")}: ${esc(s.client)}` : ""}</div><hr>
    <table>${rows}</table><hr>
    <table>${s.lines.reduce((a, l) => a + l.sum, 0) > s.total ? `<tr><td>${tr("Chegirma")}</td><td class="r">−${fmtMoney(s.lines.reduce((a, l) => a + l.sum, 0) - s.total)}</td></tr>` : ""}
      <tr class="big"><td>${tr("Jami")}</td><td class="r">${fmtMoney(s.total)}</td></tr>${pays}
      ${s.change ? `<tr><td>${tr("Qaytim")}</td><td class="r">${fmtMoney(s.change)}</td></tr>` : ""}</table><hr>
    <div class="c">${tr("Xaridingiz uchun rahmat!")}<br><small>myshop.uz</small></div>`;
}

/* ================================================================ KASSA */
async function sellerPos(box, params) {
  let view = ["sales", "debts", "shifts"].includes(params.get("v")) ? params.get("v") : "sell";
  const tabs = [["sell", "Savdo"], ["sales", "Cheklar"], ["debts", "Qarzdorlar"], ["shifts", "Smenalar"]];
  box.innerHTML = `${rtTabs(tabs, view)}<div id="rtBody" class="rt-body"></div>`;
  const body = $("#rtBody", box);
  const draw = () => {
    $$(".rt-tabs button", box).forEach((b) => b.classList.toggle("on", b.dataset.rtV === view));
    rtSetView(view === "sell" ? "" : view);
    ({ sell: posSell, sales: posSales, debts: posDebts, shifts: posShifts }[view])(body);
  };
  $(".rt-tabs", box).addEventListener("click", (e) => {
    const b = e.target.closest("[data-rt-v]");
    if (b) { view = b.dataset.rtV; draw(); }
  });
  draw();
}

const posCartKey = () => "pos-cart-" + (state.me?.shop?.id || 0);
const posCartLoad = () => { try { return JSON.parse(localStorage.getItem(posCartKey())) || { lines: [], discount: 0, client: null }; } catch { return { lines: [], discount: 0, client: null }; } };
const posCartSave = (c) => localStorage.setItem(posCartKey(), JSON.stringify(c));

async function posSell(body) {
  body.innerHTML = '<div class="skeleton" style="height:320px;border-radius:16px"></div>';
  let st;
  try { st = await api("/api/pos/state"); } catch (e) { body.innerHTML = `<p class="form-error show">${esc(e.message)}</p>`; return; }
  if (!st.shift) return posOpenShift(body);
  const sh = st.shift;
  const cart = posCartLoad();
  body.innerHTML = `<div class="pos-shift"><div><b>${tr("Smena")} #${sh.number}</b> · <span translate="no">${esc(sh.user)}</span> · ${fmtDate(sh.openedAt)}
      <small>${tr("Kassada naqd")}: <b>${fmtPrice(sh.totals.expectedCash)}</b> · ${tr("Savdo")}: <b>${fmtPrice(sh.totals.net)}</b> · ${tr("Cheklar")}: ${sh.totals.sales}</small></div>
      <div class="pos-shift-acts"><button type="button" class="btn sm" id="posCash">± ${tr("Kirim / chiqim")}</button>
      <button type="button" class="btn sm" id="posReturn">↩ ${tr("Qaytarish")}</button>
      <button type="button" class="btn sm danger-o" id="posClose">${tr("Smenani yopish")}</button></div></div>
    <div class="pos">
      <section class="pos-left">
        <label class="psearch pos-q">${SEARCH_IC}<input id="posQ" type="search" placeholder="Nomi, SKU yoki shtrix-kod — Enter" autocomplete="off" autofocus></label>
        <div id="posRes" class="pos-res"></div>
      </section>
      <section class="pos-cart">
        <button type="button" class="pos-client" id="posClient"></button>
        <div id="posLines" class="pos-lines"></div>
        <div class="pos-sum">
          <label class="pos-disc">${tr("Chekka chegirma")} ${rtMoneyIn("disc", cart.discount, 'placeholder="0"')}</label>
          <div id="posTot"></div>
          <button type="button" class="btn btn-primary pos-pay" id="posPay"></button>
          <button type="button" class="link pos-clear" id="posClear">${tr("Savatchani tozalash")}</button>
        </div>
      </section>
    </div>`;
  const q = $("#posQ", body);
  const totals = () => {
    const sub = cart.lines.reduce((a, l) => a + l.qty * l.price, 0), ld = cart.lines.reduce((a, l) => a + (l.discount || 0), 0);
    return { sub, disc: ld + (cart.discount || 0), total: Math.max(0, sub - ld - (cart.discount || 0)), n: cart.lines.reduce((a, l) => a + l.qty, 0) };
  };
  const paint = () => {
    posCartSave(cart);
    $("#posClient", body).innerHTML = cart.client ? `👤 <b translate="no">${esc(cart.client.name || cart.client.phone)}</b>${cart.client.debt > 0 ? ` <span class="rt-debt">${tr("qarz")}: ${fmtMoney(cart.client.debt)}</span>` : ""} <span class="pos-x" data-unclient>✕</span>`
      : `👤 ${tr("Mijozni tanlash (ixtiyoriy)")}`;
    $("#posLines", body).innerHTML = cart.lines.length ? cart.lines.map((l, i) => `<div class="pos-line">
        <div class="pos-ln">${rtName(l)}<small>${fmtMoney(l.price)}${l.discount ? ` · ${tr("chegirma")} ${fmtMoney(l.discount)}` : ""}${l.stock != null ? ` · ${tr("qoldiq")} ${l.stock}` : ""}</small></div>
        <div class="pos-qty"><button type="button" data-dec="${i}" aria-label="−">−</button><input data-qty="${i}" inputmode="numeric" value="${l.qty}"><button type="button" data-inc="${i}" aria-label="+">+</button></div>
        <b class="pos-lsum">${fmtMoney(l.qty * l.price - (l.discount || 0))}</b>
        <div class="pos-lacts"><button type="button" class="icon-btn sm" data-ldisc="${i}" title="${tr("Chegirma")}" aria-label="${tr("Chegirma")}">%</button>
        <button type="button" class="icon-btn sm" data-rm="${i}" aria-label="${tr("O'chirish")}">${icon("trash", 15)}</button></div></div>`).join("")
      : `<div class="pos-empty">${icon("box", 28)}<p>${tr("Mahsulotni qidiring yoki shtrix-kodni skanerlang")}</p></div>`;
    const t = totals();
    $("#posTot", body).innerHTML = `<div><span>${tr("Mahsulotlar")} (${t.n})</span><b>${fmtMoney(t.sub)}</b></div>
      ${t.disc ? `<div><span>${tr("Chegirma")}</span><b>−${fmtMoney(t.disc)}</b></div>` : ""}
      <div class="pos-big"><span>${tr("Jami")}</span><b>${fmtPrice(t.total)}</b></div>`;
    $("#posPay", body).textContent = tr("To'lash") + (t.total ? " · " + fmtPrice(t.total) : "");
    $("#posPay", body).disabled = !cart.lines.length;
  };
  const add = (l) => {
    const i = cart.lines.findIndex((x) => x.itemId === l.itemId && (x.variantId || null) === (l.variantId || null));
    if (i >= 0) cart.lines[i].qty += 1;
    else cart.lines.unshift({ itemId: l.itemId, variantId: l.variantId, title: l.title, variant: l.variant, price: l.price, qty: 1, discount: 0, stock: l.stock });
    if (l.stock != null && l.stock <= 0) toast(tr("Diqqat: omborda qolmagan"));
    paint();
  };
  let results = [], timer;
  const search = async (enter) => {
    const v = q.value.trim();
    let r;
    try { r = await api("/api/pos/lookup?q=" + encodeURIComponent(v)); } catch (e) { return toast(e.message); }
    results = r.lines;
    if (enter && v && (r.exact || results.length === 1)) { add(results[0]); q.value = ""; return search(false); }
    $("#posRes", body).innerHTML = results.length ? results.map((l, i) => `<button type="button" class="pos-item ${l.stock <= 0 ? "out" : ""}" data-add="${i}">
        ${rtImg(l.image)}<span class="pos-it">${rtName(l)}<small>${esc(l.sku || "")}${l.barcode ? " · " + esc(l.barcode) : ""}</small></span>
        <span class="pos-ip"><b>${fmtMoney(l.price)}</b><small>${l.stock <= 0 ? tr("tugagan") : l.stock + " " + tr("dona")}</small></span></button>`).join("")
      : `<p class="muted pos-none">${v ? tr("Hech narsa topilmadi") : tr("Hali mahsulot yo'q")}</p>`;
  };
  q.addEventListener("input", () => { clearTimeout(timer); timer = setTimeout(() => search(false), 200); });
  q.addEventListener("keydown", (e) => { if (e.key === "Enter") { e.preventDefault(); clearTimeout(timer); search(true); } });
  $("#posRes", body).addEventListener("click", (e) => { const b = e.target.closest("[data-add]"); if (b) { add(results[+b.dataset.add]); q.focus(); } });
  $("#posLines", body).addEventListener("click", (e) => {
    const t = e.target.closest("button");
    if (!t) return;
    if (t.dataset.inc) { cart.lines[+t.dataset.inc].qty++; paint(); }
    else if (t.dataset.dec) { const l = cart.lines[+t.dataset.dec]; if (l.qty > 1) l.qty--; else cart.lines.splice(+t.dataset.dec, 1); paint(); }
    else if (t.dataset.rm) { cart.lines.splice(+t.dataset.rm, 1); paint(); }
    else if (t.dataset.ldisc) {
      const l = cart.lines[+t.dataset.ldisc];
      const v = prompt(tr("Qatorga chegirma (so'm yoki foiz, masalan 10%)"), l.discount ? String(l.discount) : "");
      if (v == null) return;
      const sum = l.qty * l.price;
      const d = /%\s*$/.test(v) ? Math.round(sum * Math.min(100, parseFloat(v) || 0) / 100) : rtNum(v);
      l.discount = Math.min(sum, d);
      paint();
    }
  });
  $("#posLines", body).addEventListener("change", (e) => {
    const i = e.target.dataset.qty;
    if (i == null) return;
    const n = rtNum(e.target.value);
    if (n > 0) cart.lines[+i].qty = n; else cart.lines.splice(+i, 1);
    paint();
  });
  $("[name=disc]", body).addEventListener("input", (e) => { cart.discount = rtNum(e.target.value); paint(); });
  $("#posClear", body).addEventListener("click", () => { if (cart.lines.length && !confirm(tr("Savatcha tozalansinmi?"))) return; cart.lines = []; cart.discount = 0; cart.client = null; $("[name=disc]", body).value = ""; paint(); });
  $("#posClient", body).addEventListener("click", (e) => {
    if (e.target.closest("[data-unclient]")) { cart.client = null; return paint(); }
    posPickClient((c) => { cart.client = c; paint(); });
  });
  $("#posPay", body).addEventListener("click", () => posPayForm(cart, totals().total, (sale) => {
    cart.lines = []; cart.discount = 0; cart.client = null; posCartSave(cart);
    posReceiptModal(sale, () => posSell(body));
    posSell(body);
  }));
  $("#posCash", body).addEventListener("click", () => posCashForm(() => posSell(body)));
  $("#posClose", body).addEventListener("click", () => posCloseForm(sh, () => posSell(body)));
  $("#posReturn", body).addEventListener("click", async () => {
    const n = prompt(tr("Chek raqamini kiriting"));
    if (!n) return;
    try { posReturnForm(await api("/api/pos/receipt/" + rtNum(n)), () => posSell(body)); } catch (err) { toast(err.message); }
  });
  paint();
  search(false);
  q.focus();
}

function posOpenShift(body) {
  body.innerHTML = `<form class="pos-open" id="posOpen" novalidate>
      <div class="big">🧾</div><h2>${tr("Smena yopiq")}</h2>
      <p class="muted">${tr("Savdoni boshlash uchun smenani oching. Kassadagi naqd pulni kiriting — smena yopilganda u sanalgan pul bilan solishtiriladi.")}</p>
      <div class="field"><label>${tr("Kassadagi naqd pul")}</label>${rtMoneyIn("cash", 0, 'placeholder="0"')}</div>
      <button class="btn btn-primary">${tr("Smenani ochish")}</button>
    </form>`;
  const f = $("#posOpen", body);
  f.addEventListener("submit", (e) => {
    e.preventDefault();
    withBusy($("button", f), async () => {
      try { await post("/api/pos/shift/open", { openingCash: rtNum(f.cash.value) }); posSell(body); }
      catch (err) { formError(f, err.message); }
    });
  });
}

function posPickClient(done) {
  const m = modal(`<h2>${tr("Mijoz")}</h2>
    <label class="psearch">${SEARCH_IC}<input type="search" id="pcQ" placeholder="Ism yoki telefon" autocomplete="off"></label>
    <div id="pcList" class="pc-list"></div>
    <details class="pc-new"><summary>+ ${tr("Yangi mijoz")}</summary>
      <form class="form" id="pcForm" novalidate><div class="row2">
        <div class="field"><label>${tr("Ism")}</label><input name="name" maxlength="80"></div>
        <div class="field"><label>${tr("Telefon")}</label><input name="phone" maxlength="30" inputmode="tel" placeholder="+998"></div></div>
        <button class="btn btn-primary">${tr("Qo'shish")}</button></form></details>`);
  let list = [];
  const load = async () => {
    try { list = await api("/api/pos/clients?q=" + encodeURIComponent($("#pcQ", m).value.trim())); } catch (e) { return toast(e.message); }
    $("#pcList", m).innerHTML = list.length ? list.map((c, i) => `<button type="button" class="pc-row" data-pc="${i}"><b translate="no">${esc(c.name || "—")}</b>
      <span translate="no">${esc(c.phone || "")}</span>${c.debt > 0 ? `<em class="rt-debt">${tr("qarz")}: ${fmtMoney(c.debt)}</em>` : ""}</button>`).join("")
      : `<p class="muted">${tr("Mijoz topilmadi")}</p>`;
  };
  $("#pcQ", m).addEventListener("input", debounce(load, 200));
  $("#pcList", m).addEventListener("click", (e) => { const b = e.target.closest("[data-pc]"); if (b) { done(list[+b.dataset.pc]); m.close(); } });
  const f = $("#pcForm", m);
  f.addEventListener("submit", (e) => {
    e.preventDefault();
    withBusy($("button", f), async () => {
      try {
        const c = await post("/api/crm/clients", { name: f.name.value.trim(), phone: f.phone.value.trim() });
        done({ id: c.id, name: c.name, phone: c.phone, debt: 0 }); m.close();
      } catch (err) { formError(f, err.message); }
    });
  });
  load();
  $("#pcQ", m).focus();
}

function posPayForm(cart, total, done) {
  const m = modal(`<h2>${tr("To'lov")}</h2>
    <div class="pay-total"><span>${tr("To'lanadi")}</span><b>${fmtPrice(total)}</b></div>
    <form class="form pay-form" id="payForm" novalidate>
      <div class="pay-quick"><button type="button" class="chip" data-all="cash">${tr("Hammasi naqd")}</button><button type="button" class="chip" data-all="card">${tr("Hammasi karta")}</button><button type="button" class="chip" data-all="qr">${tr("Hammasi QR")}</button>${cart.client ? `<button type="button" class="chip" data-all="debt">${tr("Hammasi nasiya")}</button>` : ""}</div>
      <div class="row2"><div class="field"><label>💵 ${tr("Naqd (berilgan pul)")}</label>${rtMoneyIn("cash", total)}</div>
        <div class="field"><label>💳 ${tr("Karta")}</label>${rtMoneyIn("card", 0, 'placeholder="0"')}</div></div>
      <div class="row2"><div class="field"><label>📱 ${tr("QR (Click / Payme)")}</label>${rtMoneyIn("qr", 0, 'placeholder="0"')}</div>
        <div class="field"><label>📒 ${tr("Nasiya")}</label>${rtMoneyIn("debt", 0, cart.client ? 'placeholder="0"' : `disabled placeholder="${tr("mijoz tanlanmagan")}"`)}</div></div>
      <div class="pay-left" id="payLeft"></div>
      <div class="field"><label>${tr("Izoh")}</label><input name="note" maxlength="200"></div>
      <div class="form-error"></div>
      <div class="modal-foot"><button type="button" class="btn" data-x>${tr("Bekor qilish")}</button><button class="btn btn-primary">${tr("Sotish")}</button></div>
    </form>`);
  const f = $("#payForm", m);
  const calc = () => {
    const cash = rtNum(f.cash.value), other = rtNum(f.card.value) + rtNum(f.qr.value) + rtNum(f.debt.value);
    const left = total - cash - other;
    $("#payLeft", m).innerHTML = other > total ? `<span class="rt-bad">${tr("Karta, QR va nasiya summasi chekdan oshib ketdi")}</span>`
      : left > 0 ? `<span class="rt-bad">${tr("Yana kerak")}: <b>${fmtPrice(left)}</b></span>`
      : `<span class="rt-good">${tr("Qaytim")}: <b>${fmtPrice(-left)}</b></span>`;
  };
  f.addEventListener("input", calc);
  $(".pay-quick", m).addEventListener("click", (e) => {
    const b = e.target.closest("[data-all]");
    if (!b) return;
    for (const k of ["cash", "card", "qr", "debt"]) f[k].value = k === b.dataset.all ? fmtMoney(total) : "";
    calc();
  });
  f.addEventListener("submit", (e) => {
    e.preventDefault();
    withBusy(e.submitter || $(".btn-primary", f), async () => {
      try {
        const sale = await post("/api/pos/sales", {
          clientId: cart.client?.id || null, discount: cart.discount || 0, note: f.note.value.trim(),
          lines: cart.lines.map((l) => ({ itemId: l.itemId, variantId: l.variantId, qty: l.qty, discount: l.discount || 0 })),
          pay: { cash: rtNum(f.cash.value), card: rtNum(f.card.value), qr: rtNum(f.qr.value), debt: rtNum(f.debt.value) } });
        m.close(); done(sale);
      } catch (err) { formError(f, err.message); }
    });
  });
  calc();
  f.cash.select();
}

function posReceiptModal(s, after) {
  const m = modal(`<h2>${s.kind === "return" ? `↩ ${tr("Qaytarish")}` : `✅ ${tr("Chek")}`} #${s.number}</h2>
    <div class="rcpt">${rtReceiptHtml(s)}</div>
    <div class="modal-foot">${s.kind === "sale" && s.lines.some((l) => l.qty > l.returned) ? `<button type="button" class="btn" data-ret>↩ ${tr("Qaytarish")}</button>` : ""}
      <button type="button" class="btn" data-print>🖨 ${tr("Chop etish")}</button><button type="button" class="btn btn-primary" data-x>${tr("Yopish")}</button></div>`);
  $("[data-print]", m).addEventListener("click", () => rtPrint(rtReceiptHtml(s), `${tr("Chek")} #${s.number}`));
  $("[data-ret]", m)?.addEventListener("click", () => { m.close(); posReturnForm(s, after); });
}

function posReturnForm(s, done) {
  const lines = s.lines.filter((l) => l.qty > l.returned);
  if (!lines.length) return toast(tr("Bu chekdagi hamma mahsulot qaytarilgan"));
  const m = modal(`<h2>↩ ${tr("Qaytarish")} · ${tr("chek")} #${s.number}</h2>
    <form class="form" id="retForm" novalidate>
      <p class="muted">${fmtDate(s.at)}${s.client ? ` · <span translate="no">${esc(s.client)}</span>` : ""} · ${tr("Jami")} ${fmtPrice(s.total)}</p>
      <div class="ret-lines">${lines.map((l) => `<label class="ret-line"><span>${rtName(l)}<small>${l.qty - l.returned} ${tr("dona")} · ${fmtMoney(Math.round(l.sum / l.qty))}</small></span>
        <input type="number" min="0" max="${l.qty - l.returned}" value="0" data-rl="${l.id}"></label>`).join("")}</div>
      <div class="field"><label>${tr("Pul qanday qaytariladi")}</label><select name="method">
        <option value="cash">${tr("Naqd")}</option><option value="card">${tr("Karta")}</option><option value="qr">${tr("QR (Click / Payme)")}</option>${s.debt ? `<option value="debt">${tr("Qarzdan ayirish")}</option>` : ""}</select></div>
      <div class="field"><label>${tr("Sabab")}</label><input name="note" maxlength="200" placeholder="${tr("Masalan: o'lchami to'g'ri kelmadi")}"></div>
      <div class="form-error"></div>
      <div class="modal-foot"><button type="button" class="btn" data-x>${tr("Bekor qilish")}</button><button class="btn btn-primary">${tr("Qaytarish")}</button></div>
    </form>`);
  const f = $("#retForm", m);
  f.addEventListener("submit", (e) => {
    e.preventDefault();
    const pick = $$("[data-rl]", f).map((i) => ({ id: +i.dataset.rl, qty: +i.value || 0 })).filter((x) => x.qty > 0);
    if (!pick.length) return formError(f, tr("Qaytariladigan sonini kiriting"));
    withBusy($(".btn-primary", f), async () => {
      try {
        const r = await post(`/api/pos/sales/${s.id}/return`, { lines: pick, method: f.method.value, note: f.note.value.trim() });
        m.close(); toast(tr("Qaytarildi") + ": " + fmtPrice(r.total)); posReceiptModal(r); done?.();
      } catch (err) { formError(f, err.message); }
    });
  });
}

function posCashForm(done) {
  const m = modal(`<h2>${tr("Kassa: kirim / chiqim")}</h2>
    <form class="form" id="cashForm" novalidate>
      <div class="seg pc-kind"><button type="button" class="on" data-k="out">− ${tr("Chiqim")}</button><button type="button" data-k="in">+ ${tr("Kirim")}</button></div>
      <div class="field"><label>${tr("Summa")}</label>${rtMoneyIn("amount", 0)}</div>
      <div class="field"><label>${tr("Izoh")}</label><input name="note" maxlength="200" placeholder="${tr("Masalan: inkassatsiya, maydalash uchun pul")}"></div>
      <p class="muted">${tr("Xarajat (ijara, yetkazish va h.k.) bo'lsa — uni «Moliya → Xarajatlar»da «Kassadan» deb kiriting.")}</p>
      <div class="form-error"></div>
      <div class="modal-foot"><button type="button" class="btn" data-x>${tr("Bekor qilish")}</button><button class="btn btn-primary">${tr("Saqlash")}</button></div>
    </form>`);
  const f = $("#cashForm", m);
  let kind = "out";
  $(".pc-kind", m).addEventListener("click", (e) => {
    const b = e.target.closest("[data-k]");
    if (!b) return;
    kind = b.dataset.k;
    $$(".pc-kind button", m).forEach((x) => x.classList.toggle("on", x === b));
  });
  f.addEventListener("submit", (e) => {
    e.preventDefault();
    withBusy($(".btn-primary", f), async () => {
      try { await post("/api/pos/cash", { kind, amount: rtNum(f.amount.value), note: f.note.value.trim() }); m.close(); toast(tr("Saqlandi")); done(); }
      catch (err) { formError(f, err.message); }
    });
  });
}

function posZHtml(s) {
  const t = s.totals;
  const row = (l, v) => `<tr><td>${tr(l)}</td><td class="r">${v}</td></tr>`;
  return `<h1>${tr("Smena")} #${s.number}</h1><div class="c"><small>${esc(s.user)} · ${fmtDate(s.openedAt)}${s.closedAt ? " — " + fmtDate(s.closedAt) : ""}</small></div><hr>
    <table>${row("Cheklar", t.sales)}${row("Savdo", fmtMoney(t.revenue))}${row("Chegirmalar", fmtMoney(t.discount))}
      ${row("Qaytarishlar", `${t.returns} · ${fmtMoney(t.returnTotal)}`)}${row("Sof savdo", fmtMoney(t.net))}</table><hr>
    <table>${row("Naqd", fmtMoney(t.cash))}${row("Karta", fmtMoney(t.card))}${row("QR (Click / Payme)", fmtMoney(t.qr))}${row("Nasiya", fmtMoney(t.debt))}
      ${row("Qarz to'lovlari", fmtMoney(t.debtPaid))}</table><hr>
    <table>${row("Boshida kassada", fmtMoney(s.openingCash))}${row("Kirim", fmtMoney(t.cashIn))}${row("Chiqim", fmtMoney(t.cashOut))}
      ${row("Naqd qaytarildi", fmtMoney(t.returnCash))}<tr class="big"><td>${tr("Kassada bo'lishi kerak")}</td><td class="r">${fmtMoney(s.expectedCash)}</td></tr>
      ${s.closedAt ? `${row("Sanalgan", fmtMoney(s.countedCash))}<tr class="big"><td>${tr("Farq")}</td><td class="r">${rtSigned(s.diff)}</td></tr>` : ""}</table>
    ${s.note ? `<hr><div>${esc(s.note)}</div>` : ""}`;
}

function posCloseForm(sh, done) {
  const m = modal(`<h2>${tr("Smenani yopish")}</h2>
    <form class="form" id="closeForm" novalidate>
      <div class="rcpt">${posZHtml(sh)}</div>
      <div class="field"><label>${tr("Kassadagi naqd pulni sanang")}</label>${rtMoneyIn("counted", sh.totals.expectedCash)}</div>
      <div class="pay-left" id="clDiff"></div>
      <div class="field"><label>${tr("Izoh")}</label><input name="note" maxlength="300"></div>
      <div class="form-error"></div>
      <div class="modal-foot"><button type="button" class="btn" data-x>${tr("Bekor qilish")}</button><button class="btn btn-primary">${tr("Yopish")}</button></div>
    </form>`);
  const f = $("#closeForm", m);
  const diff = () => {
    const d = rtNum(f.counted.value) - sh.totals.expectedCash;
    $("#clDiff", m).innerHTML = !d ? `<span class="rt-good">✓ ${tr("Kassa to'g'ri")}</span>` : `<span class="rt-bad">${d < 0 ? tr("Kamomad") : tr("Ortiqcha")}: <b>${fmtPrice(Math.abs(d))}</b></span>`;
  };
  f.counted.addEventListener("input", diff);
  diff();
  f.addEventListener("submit", (e) => {
    e.preventDefault();
    withBusy($(".btn-primary", f), async () => {
      try {
        const z = await post("/api/pos/shift/close", { countedCash: rtNum(f.counted.value), note: f.note.value.trim() });
        m.close(); done(); posZModal(z);
      } catch (err) { formError(f, err.message); }
    });
  });
}

function posZModal(z) {
  const m = modal(`<h2>${tr("Smena hisoboti")}</h2><div class="rcpt">${posZHtml(z)}</div>
    <div class="modal-foot"><button type="button" class="btn" data-print>🖨 ${tr("Chop etish")}</button><button type="button" class="btn btn-primary" data-x>${tr("Yopish")}</button></div>`);
  $("[data-print]", m).addEventListener("click", () => rtPrint(posZHtml(z), `${tr("Smena")} #${z.number}`));
}

async function posSales(body) {
  let range = { key: "7", ...rtRange("7") }, q = "";
  body.innerHTML = `<div class="rt-bar"><div id="psRange"></div><label class="psearch">${SEARCH_IC}<input id="psQ" type="search" placeholder="Chek raqami yoki mijoz"></label></div><div id="psList"></div>`;
  const load = async () => {
    $("#psRange", body).replaceChildren(rtRangeBar(range, (r) => { range = r; load(); }));
    let list;
    try { list = await api(`/api/pos/sales?${rtQs(range)}&q=${encodeURIComponent(q)}`); } catch (e) { return toast(e.message); }
    const sum = list.reduce((a, x) => a + (x.kind === "return" ? -x.total : x.total), 0);
    $("#psList", body).innerHTML = list.length ? `<p class="muted rt-sum">${tr("Cheklar")}: ${list.length} · ${tr("sof savdo")} <b>${fmtPrice(sum)}</b></p>
      <div class="tbl-wrap"><table class="tbl rt-tbl"><thead><tr><th>${tr("Chek")}</th><th>${tr("Vaqt")}</th><th>${tr("Kassir")}</th><th>${tr("Mijoz")}</th><th>${tr("To'lov")}</th><th class="num">${tr("Summa")}</th></tr></thead><tbody>
      ${list.map((x) => `<tr class="click ${x.kind === "return" ? "rt-ret" : ""}" data-sale="${x.id}"><td><b>#${x.number}</b>${x.kind === "return" ? ` <span class="chip-s rt-bad">↩ ${tr("qaytarish")}</span>` : ""}</td>
        <td>${fmtDate(x.at)}</td><td translate="no">${esc(x.user)}</td><td translate="no">${esc(x.client || "—")}</td>
        <td>${["cash", "card", "qr", "debt"].filter((k) => x[k]).map((k) => tr(RT_PAY[k])).join(", ") || "—"}</td>
        <td class="num"><b>${x.kind === "return" ? "−" : ""}${fmtMoney(x.total)}</b></td></tr>`).join("")}</tbody></table></div>`
      : `<div class="empty"><div class="big">🧾</div><p>${tr("Bu davrda chek yo'q")}</p></div>`;
  };
  $("#psQ", body).addEventListener("input", debounce((e) => { q = e.target.value.trim(); load(); }, 300));
  $("#psList", body).addEventListener("click", async (e) => {
    const r = e.target.closest("[data-sale]");
    if (!r) return;
    try { posReceiptModal(await api("/api/pos/sales/" + r.dataset.sale), load); } catch (err) { toast(err.message); }
  });
  load();
}

async function posDebts(body) {
  const load = async () => {
    let list;
    try { list = await api("/api/pos/debts"); } catch (e) { body.innerHTML = `<p class="form-error show">${esc(e.message)}</p>`; return; }
    const sum = list.reduce((a, x) => a + x.debt, 0);
    body.innerHTML = list.length ? `<div class="crm-kpis"><div class="ck"><small>${tr("Mijozlar qarzi")}</small><b>${fmtPrice(sum)}</b><em>${tr("Qarzdorlar")}: ${list.length}</em></div></div>
      <div class="tbl-wrap"><table class="tbl rt-tbl"><thead><tr><th>${tr("Mijoz")}</th><th>${tr("Telefon")}</th><th>${tr("Oxirgi nasiya")}</th><th class="num">${tr("Qarz")}</th></tr></thead><tbody>
      ${list.map((x) => `<tr class="click" data-cl="${x.clientId}"><td translate="no"><b>${esc(x.name || "—")}</b></td><td translate="no">${esc(x.phone || "")}</td><td>${fmtDate(x.lastAt)}</td><td class="num"><b class="rt-debt">${fmtMoney(x.debt)}</b></td></tr>`).join("")}
      </tbody></table></div>`
      : `<div class="empty"><div class="big">📒</div><p>${tr("Qarzdor mijozlar yo'q")}</p></div>`;
  };
  body.addEventListener("click", (e) => { const r = e.target.closest("[data-cl]"); if (r) posDebtModal(+r.dataset.cl, load); });
  load();
}

async function posDebtModal(cid, done) {
  let d;
  try { d = await api("/api/pos/debts/" + cid); } catch (e) { return toast(e.message); }
  const m = modal(`<h2 translate="no">${esc(d.name || d.phone)}</h2>
    <div class="pay-total"><span>${tr("Qarz")}</span><b class="rt-debt">${fmtPrice(d.debt)}</b></div>
    ${d.debt > 0 ? `<form class="form" id="dpForm" novalidate><div class="row2"><div class="field"><label>${tr("To'lov summasi")}</label>${rtMoneyIn("amount", d.debt)}</div>
      <div class="field"><label>${tr("Usul")}</label><select name="method"><option value="cash">${tr("Naqd")}</option><option value="card">${tr("Karta")}</option><option value="qr">${tr("QR (Click / Payme)")}</option></select></div></div>
      <div class="form-error"></div><button class="btn btn-primary">${tr("To'lovni qabul qilish")}</button></form>` : ""}
    <h3 class="rt-h3">${tr("Tarix")}</h3>
    <div class="rt-hist">${[...d.sales.filter((x) => x.debt).map((x) => ({ at: x.at, t: `${x.kind === "return" ? tr("Qaytarish") : tr("Nasiya")} · ${tr("chek")} #${x.number}`, n: x.kind === "return" ? -x.debt : x.debt })),
      ...d.payments.map((p) => ({ at: p.at, t: `${tr("To'lov")} · ${tr(RT_PAY[p.method] || p.method)}`, n: -p.amount }))]
      .sort((a, b) => b.at - a.at).map((x) => `<div><span>${esc(x.t)}<small>${fmtDate(x.at)}</small></span><b class="${x.n > 0 ? "rt-debt" : "rt-good"}">${rtSigned(x.n)}</b></div>`).join("") || `<p class="muted">—</p>`}</div>`);
  const f = $("#dpForm", m);
  f?.addEventListener("submit", (e) => {
    e.preventDefault();
    withBusy($("button", f), async () => {
      try { await post(`/api/pos/debts/${cid}/pay`, { amount: rtNum(f.amount.value), method: f.method.value }); m.close(); toast(tr("To'lov qabul qilindi")); done?.(); }
      catch (err) { formError(f, err.message); }
    });
  });
}

async function posShifts(body) {
  let range = { key: "30", ...rtRange("30") };
  body.innerHTML = `<div id="shRange"></div><div id="shList"></div>`;
  const load = async () => {
    $("#shRange", body).replaceChildren(rtRangeBar(range, (r) => { range = r; load(); }));
    let list;
    try { list = await api("/api/pos/shifts?" + rtQs(range)); } catch (e) { return toast(e.message); }
    $("#shList", body).innerHTML = list.length ? `<div class="tbl-wrap"><table class="tbl rt-tbl"><thead><tr><th>${tr("Smena")}</th><th>${tr("Kassir")}</th><th>${tr("Ochildi")}</th><th>${tr("Yopildi")}</th><th class="num">${tr("Sof savdo")}</th><th class="num">${tr("Farq")}</th></tr></thead><tbody>
      ${list.map((s) => `<tr class="click" data-sh="${s.id}"><td><b>#${s.number}</b></td><td translate="no">${esc(s.user)}</td><td>${fmtDate(s.openedAt)}</td>
        <td>${s.closedAt ? fmtDate(s.closedAt) : `<span class="chip-s rt-good">${tr("ochiq")}</span>`}</td><td class="num">${fmtMoney(s.totals.net)}</td>
        <td class="num ${s.diff < 0 ? "rt-bad" : s.diff > 0 ? "rt-good" : ""}">${s.diff == null ? "—" : rtSigned(s.diff)}</td></tr>`).join("")}</tbody></table></div>`
      : `<div class="empty"><div class="big">🗂</div><p>${tr("Bu davrda smena yo'q")}</p></div>`;
  };
  $("#shList", body).addEventListener("click", async (e) => {
    const r = e.target.closest("[data-sh]");
    if (r) try { posZModal(await api("/api/pos/shifts/" + r.dataset.sh)); } catch (err) { toast(err.message); }
  });
  load();
}

/* ================================================================ OMBOR */
async function sellerStock(box, params) {
  const tabs = [["stock", "Qoldiqlar"], ["receipt", "Kirim"], ["writeoff", "Hisobdan chiqarish"], ["count", "Inventarizatsiya"], ["return", "Qaytarish"], ["suppliers", "Yetkazib beruvchilar"], ["moves", "Tarix"]];
  let view = tabs.some(([k]) => k === params.get("v")) ? params.get("v") : "stock";
  box.innerHTML = `<div class="rt-tabs-wrap">${rtTabs(tabs, view)}</div><div id="rtBody" class="rt-body"></div>`;
  const body = $("#rtBody", box);
  const draw = () => {
    $$(".rt-tabs button", box).forEach((b) => b.classList.toggle("on", b.dataset.rtV === view));
    rtSetView(view === "stock" ? "" : view);
    if (view === "stock") stkLines(body, params.get("f") || "");
    else if (view === "suppliers") stkSuppliers(body);
    else if (view === "moves") stkMoves(body);
    else stkDocs(body, view);
  };
  $(".rt-tabs", box).addEventListener("click", (e) => { const b = e.target.closest("[data-rt-v]"); if (b) { view = b.dataset.rtV; draw(); } });
  draw();
}

async function stkLines(body, filter) {
  let q = "", f = filter;
  body.innerHTML = `<div id="skK"></div><div class="rt-bar"><div class="chips" id="skF"></div>
    <label class="psearch">${SEARCH_IC}<input id="skQ" type="search" placeholder="Nomi, SKU yoki shtrix-kod"></label></div><div id="skList"></div>`;
  const load = async () => {
    let r;
    try { r = await api(`/api/stock?q=${encodeURIComponent(q)}&f=${f}`); } catch (e) { return toast(e.message); }
    const s = r.sums;
    $("#skK", body).innerHTML = `<div class="crm-kpis">
      <div class="ck"><small>${tr("Ombor qiymati (tannarxda)")}</small><b>${fmtPrice(s.costValue)}</b><em>${fmtMoney(s.units)} ${tr("dona")}</em></div>
      <div class="ck"><small>${tr("Sotuv narxida")}</small><b>${fmtPrice(s.retailValue)}</b><em>${tr("kutilayotgan foyda")} ${fmtMoney(s.retailValue - s.costValue)}</em></div>
      <div class="ck ${s.low ? "late" : ""}"><small>${tr("Kam qolgan")}</small><b>${s.low}</b><em>${tr("qoldiq")} ≤ ${r.lowStock}</em></div>
      <div class="ck ${s.out ? "late" : ""}"><small>${tr("Tugagan")}</small><b>${s.out}</b><em>&nbsp;</em></div>
      <div class="ck"><small>${tr("Tannarxi kiritilmagan")}</small><b>${s.noCost}</b><em>${tr("foyda hisobi uchun kerak")}</em></div></div>`;
    $("#skF", body).innerHTML = [["", "Hammasi"], ["low", "Kam qolgan"], ["out", "Tugagan"], ["nocost", "Tannarxsiz"]]
      .map(([k, l]) => `<button type="button" class="chip ${f === k ? "active" : ""}" data-f="${k}">${tr(l)}</button>`).join("");
    $("#skList", body).innerHTML = r.lines.length ? `<div class="tbl-wrap"><table class="tbl rt-tbl sk-tbl"><thead><tr><th>${tr("Mahsulot")}</th><th>${tr("SKU")}</th><th>${tr("Shtrix-kod")}</th>
      <th class="num">${tr("Tannarx")}</th><th class="num">${tr("Narx")}</th><th class="num">${tr("Marja")}</th><th class="num">${tr("Qoldiq")}</th><th class="num">${tr("Qiymati")}</th><th></th></tr></thead><tbody>
      ${r.lines.map((l, i) => `<tr class="${l.active ? "" : "rt-off"}" data-i="${i}"><td><div class="sk-name">${rtImg(l.image)}<span>${rtName(l)}</span></div></td>
        <td translate="no">${esc(l.sku)}</td>
        <td><input class="sk-in" data-bc value="${esc(l.barcode)}" placeholder="—" maxlength="40" translate="no"></td>
        <td class="num"><input class="sk-in num" data-cost data-money inputmode="numeric" value="${l.cost ? fmtMoney(l.cost) : ""}" placeholder="0"></td>
        <td class="num">${fmtMoney(l.price)}</td>
        <td class="num ${l.cost && l.price <= l.cost ? "rt-bad" : ""}">${l.cost && l.price ? Math.round(((l.price - l.cost) * 100) / l.price) + "%" : "—"}</td>
        <td class="num"><b class="${l.stock <= 0 ? "rt-bad" : l.stock <= r.lowStock ? "rt-warn" : ""}">${l.stock}</b></td>
        <td class="num">${l.cost ? fmtMoney(Math.max(0, l.stock) * l.cost) : "—"}</td>
        <td class="acts"><button type="button" class="icon-btn sm" data-hist title="${tr("Harakatlar tarixi")}" aria-label="${tr("Harakatlar tarixi")}">${icon("clock", 16)}</button></td></tr>`).join("")}
      </tbody></table></div>` : `<div class="empty"><div class="big">📦</div><p>${tr("Mahsulot topilmadi")}</p></div>`;
    $("#skList", body)._lines = r.lines;
  };
  $("#skF", body).addEventListener("click", (e) => { const b = e.target.closest("[data-f]"); if (b) { f = b.dataset.f; load(); } });
  $("#skQ", body).addEventListener("input", debounce((e) => { q = e.target.value.trim(); load(); }));
  $("#skList", body).addEventListener("change", async (e) => {
    const tr_ = e.target.closest("tr[data-i]");
    if (!tr_) return;
    const l = $("#skList", body)._lines[+tr_.dataset.i];
    const bodyJ = e.target.hasAttribute("data-cost") ? { cost: rtNum(e.target.value) } : { barcode: e.target.value.trim() };
    try { await api("/api/stock/line", { method: "PUT", body: JSON.stringify({ itemId: l.itemId, variantId: l.variantId, ...bodyJ }) }); toast(tr("Saqlandi")); load(); }
    catch (err) { toast(err.message); load(); }
  });
  $("#skList", body).addEventListener("click", (e) => {
    const b = e.target.closest("[data-hist]");
    if (!b) return;
    const l = $("#skList", body)._lines[+b.closest("tr").dataset.i];
    stkMovesModal(l);
  });
  load();
}

const stkMoveRow = (x, withName) => `<tr>${withName ? `<td>${rtName(x)}</td>` : ""}<td>${fmtDate(x.at)}</td><td>${tr(RT_MOVE[x.kind] || x.kind)}${x.ref ? `<small>${esc(tr(x.ref) !== x.ref ? tr(x.ref) : x.ref.replace(/^(.*?) #(\d+)$/, (_, a, n) => tr(a) + " #" + n))}</small>` : ""}</td>
  <td class="num"><b class="${x.qty < 0 ? "rt-bad" : "rt-good"}">${rtSigned(x.qty)}</b></td><td class="num">${x.balance}</td><td class="num">${fmtMoney(x.cost)}</td><td translate="no">${esc(x.user || "")}</td></tr>`;

async function stkMovesModal(l) {
  let list;
  try { list = await api(`/api/stock/moves?itemId=${l.itemId}${l.variantId ? "&variantId=" + l.variantId : ""}`); } catch (e) { return toast(e.message); }
  modal(`<h2>${rtName(l)}</h2><p class="muted">${tr("Qoldiq")}: <b>${l.stock}</b> · ${tr("Tannarx")}: ${fmtMoney(l.cost)}</p>
    ${list.length ? `<div class="tbl-wrap"><table class="tbl rt-tbl"><thead><tr><th>${tr("Sana")}</th><th>${tr("Amal")}</th><th class="num">${tr("Soni")}</th><th class="num">${tr("Qoldiq")}</th><th class="num">${tr("Tannarx")}</th><th>${tr("Kim")}</th></tr></thead>
      <tbody>${list.map((x) => stkMoveRow(x, false)).join("")}</tbody></table></div>` : `<p class="muted">${tr("Hali harakat yo'q")}</p>`}`, { wide: true });
}

async function stkMoves(body) {
  let kind = "";
  const load = async () => {
    let list;
    try { list = await api("/api/stock/moves" + (kind ? "?kind=" + kind : "")); } catch (e) { return toast(e.message); }
    body.innerHTML = `<div class="chips">${[["", "Hammasi"], ...Object.entries(RT_MOVE)].map(([k, l]) => `<button type="button" class="chip ${kind === k ? "active" : ""}" data-k="${k}">${tr(l)}</button>`).join("")}</div>
      ${list.length ? `<div class="tbl-wrap"><table class="tbl rt-tbl"><thead><tr><th>${tr("Mahsulot")}</th><th>${tr("Sana")}</th><th>${tr("Amal")}</th><th class="num">${tr("Soni")}</th><th class="num">${tr("Qoldiq")}</th><th class="num">${tr("Tannarx")}</th><th>${tr("Kim")}</th></tr></thead>
        <tbody>${list.map((x) => stkMoveRow(x, true)).join("")}</tbody></table></div>` : `<div class="empty"><div class="big">🔄</div><p>${tr("Hali harakat yo'q")}</p></div>`}`;
  };
  body.addEventListener("click", (e) => { const b = e.target.closest("[data-k]"); if (b) { kind = b.dataset.k; load(); } });
  load();
}

const STK_HINT = {
  receipt: "Yetkazib beruvchidan kelgan tovar: soni qo'shiladi, tannarx o'rtacha hisoblanadi, yetkazuvchiga qarz yoziladi.",
  writeoff: "Brak, yo'qolgan yoki buzilgan tovar: ombordan ayiriladi va moliyada yo'qotish bo'lib hisoblanadi.",
  count: "Ombordagi haqiqiy sonni kiriting — tizim farqni (kamomad yoki ortiqcha) o'zi hisoblab, qoldiqni tuzatadi.",
  return: "Yetkazib beruvchiga qaytarilgan tovar: ombordan ayiriladi va unga bo'lgan qarz kamayadi.",
};

async function stkDocs(body, kind) {
  const load = async () => {
    let list;
    try { list = await api("/api/stock/docs?kind=" + kind); } catch (e) { return toast(e.message); }
    body.innerHTML = `<div class="rt-bar"><p class="muted rt-hint">${tr(STK_HINT[kind])}</p><button type="button" class="btn btn-primary" id="skNew">${icon("plus", 18)} ${tr("Yangi")}: ${tr(RT_DOC[kind])}</button></div>
      ${list.length ? `<div class="tbl-wrap"><table class="tbl rt-tbl"><thead><tr><th>№</th><th>${tr("Sana")}</th>${kind === "receipt" || kind === "return" ? `<th>${tr("Yetkazib beruvchi")}</th>` : ""}<th>${tr("Izoh")}</th><th class="num">${tr("Qatorlar")}</th><th class="num">${tr("Summa")}</th><th>${tr("Kim")}</th></tr></thead><tbody>
        ${list.map((d) => `<tr class="click" data-doc="${d.id}"><td><b>#${d.number}</b></td><td>${fmtDate(d.at)}</td>${kind === "receipt" || kind === "return" ? `<td translate="no">${esc(d.supplier || "—")}</td>` : ""}
          <td translate="no">${esc(d.note || "")}</td><td class="num">${d.lines}</td><td class="num"><b class="${kind === "count" ? (d.total < 0 ? "rt-bad" : d.total > 0 ? "rt-good" : "") : ""}">${kind === "count" ? rtSigned(d.total) : fmtMoney(d.total)}</b></td><td translate="no">${esc(d.user)}</td></tr>`).join("")}
        </tbody></table></div>` : `<div class="empty"><div class="big">📄</div><p>${tr("Hali hujjat yo'q")}</p></div>`}`;
    $("#skNew", body).addEventListener("click", () => stkDocForm(kind, load));
  };
  body.addEventListener("click", async (e) => {
    const r = e.target.closest("[data-doc]");
    if (!r) return;
    let d;
    try { d = await api("/api/stock/docs/" + r.dataset.doc); } catch (err) { return toast(err.message); }
    modal(`<h2>${tr(d.kindLabel)} #${d.number}</h2><p class="muted">${fmtDate(d.at)} · <span translate="no">${esc(d.user)}</span>${d.supplier ? ` · <span translate="no">${esc(d.supplier)}</span>` : ""}${d.paid ? ` · ${tr("to'langan")} ${fmtMoney(d.paid)}` : ""}</p>
      ${d.note ? `<p translate="no">${esc(d.note)}</p>` : ""}
      <div class="tbl-wrap"><table class="tbl rt-tbl"><thead><tr><th>${tr("Mahsulot")}</th><th class="num">${tr("Soni")}</th><th class="num">${tr("Narx")}</th><th class="num">${tr("Qoldiq")}</th></tr></thead>
      <tbody>${d.moves.map((x) => `<tr><td>${rtName(x)}</td><td class="num"><b class="${x.qty < 0 ? "rt-bad" : "rt-good"}">${rtSigned(x.qty)}</b></td><td class="num">${fmtMoney(x.cost)}</td><td class="num">${x.balance}</td></tr>`).join("")}</tbody></table></div>
      <p class="rt-total">${tr("Jami")}: <b>${d.kind === "count" ? rtSigned(d.total) : fmtPrice(d.total)}</b></p>`, { wide: true });
  });
  load();
}

async function stkDocForm(kind, done) {
  const withSup = kind === "receipt" || kind === "return";
  let sups = [];
  if (withSup) try { sups = (await api("/api/suppliers")).filter((x) => x.active); } catch (e) { return toast(e.message); }
  const lines = [];
  const m = modal(`<h2>${tr("Yangi")}: ${tr(RT_DOC[kind])}</h2>
    <form class="form" id="sdForm" novalidate>
      ${withSup ? `<div class="field"><label>${tr("Yetkazib beruvchi")}${kind === "return" ? " *" : ""}</label><div class="sd-sup"><select name="supplier"><option value="">— ${tr("tanlanmagan")}</option>${sups.map((x) => `<option value="${x.id}">${esc(x.name)}</option>`).join("")}</select>
        <button type="button" class="btn sm" id="sdSupNew">+ ${tr("Yangi")}</button></div></div>` : ""}
      <div class="sd-add"><label class="psearch">${SEARCH_IC}<input id="sdQ" type="search" placeholder="Mahsulot qo'shish: nomi, SKU yoki shtrix-kod — Enter" autocomplete="off"></label>
        ${kind === "count" ? `<button type="button" class="btn sm" id="sdAll">${tr("Hamma mahsulotni qo'shish")}</button>` : ""}
        <div id="sdRes" class="sd-res"></div></div>
      <div class="tbl-wrap"><table class="tbl rt-tbl sd-tbl"><thead><tr><th>${tr("Mahsulot")}</th>${kind === "count" ? `<th class="num">${tr("Tizimda")}</th><th class="num">${tr("Haqiqiy")}</th><th class="num">${tr("Farq")}</th>`
        : `<th class="num">${tr("Qoldiq")}</th><th class="num">${tr("Soni")}</th>${kind === "writeoff" ? "" : `<th class="num">${kind === "receipt" ? tr("Kirim narxi") : tr("Narx")}</th>`}<th class="num">${tr("Summa")}</th>`}<th></th></tr></thead>
        <tbody id="sdLines"></tbody></table></div>
      <p class="rt-total" id="sdTotal"></p>
      ${kind === "receipt" ? `<div class="row2"><div class="field"><label>${tr("Hozir to'landi")}</label>${rtMoneyIn("paid", 0, 'placeholder="0"')}<div class="hint">${tr("Qolgani yetkazib beruvchiga qarz bo'lib yoziladi")}</div></div>
        <div class="field"><label>${tr("Usul")}</label><select name="method">${Object.entries(RT_SUP_PAY).map(([k, l]) => `<option value="${k}">${tr(l)}</option>`).join("")}</select></div></div>` : ""}
      <div class="field"><label>${tr("Izoh")}${kind === "writeoff" ? " *" : ""}</label><input name="note" maxlength="300" placeholder="${kind === "writeoff" ? tr("Sabab: brak, yo'qolgan…") : ""}"></div>
      <div class="form-error"></div>
      <div class="modal-foot"><button type="button" class="btn" data-x>${tr("Bekor qilish")}</button><button class="btn btn-primary">${tr("Saqlash")}</button></div>
    </form>`, { wide: true });
  const f = $("#sdForm", m);
  const paint = () => {
    $("#sdLines", m).innerHTML = lines.length ? lines.map((l, i) => `<tr data-i="${i}"><td>${rtName(l)}</td>
      ${kind === "count" ? `<td class="num">${l.stock}</td><td class="num"><input class="sk-in num" data-q type="number" min="0" value="${l.qty}"></td><td class="num"><b class="${l.qty - l.stock < 0 ? "rt-bad" : l.qty - l.stock > 0 ? "rt-good" : ""}">${rtSigned(l.qty - l.stock)}</b></td>`
        : `<td class="num">${l.stock}</td><td class="num"><input class="sk-in num" data-q type="number" min="1" value="${l.qty}"></td>${kind === "writeoff" ? "" : `<td class="num"><input class="sk-in num" data-c data-money inputmode="numeric" value="${l.cost ? fmtMoney(l.cost) : ""}" placeholder="0"></td>`}
        <td class="num">${fmtMoney(l.qty * l.cost)}</td>`}
      <td class="acts"><button type="button" class="icon-btn sm" data-rm aria-label="${tr("O'chirish")}">${icon("trash", 15)}</button></td></tr>`).join("")
      : `<tr><td colspan="6" class="muted">${tr("Mahsulot qo'shing")}</td></tr>`;
    const tot = kind === "count" ? lines.reduce((a, l) => a + (l.qty - l.stock) * l.cost, 0) : lines.reduce((a, l) => a + l.qty * l.cost, 0);
    $("#sdTotal", m).innerHTML = lines.length ? `${tr("Jami")}: <b>${kind === "count" ? rtSigned(tot) : fmtPrice(tot)}</b> · ${tr("Qatorlar")}: ${lines.length}` : "";
  };
  const addLine = (l) => {
    if (lines.some((x) => x.itemId === l.itemId && x.variantId === l.variantId)) return toast(tr("Bu mahsulot allaqachon qo'shilgan"));
    lines.push({ ...l, qty: kind === "count" ? Math.max(0, l.stock) : 1 });
    paint();
  };
  let res = [], t;
  const search = async (enter) => {
    const v = $("#sdQ", m).value.trim();
    if (!v) { $("#sdRes", m).innerHTML = ""; return; }
    try { res = (await api("/api/stock?q=" + encodeURIComponent(v))).lines.slice(0, 12); } catch (e) { return toast(e.message); }
    const exact = res.filter((x) => [x.barcode, x.sku].map((s) => (s || "").toLowerCase()).includes(v.toLowerCase()));
    if (enter && (exact.length === 1 || res.length === 1)) { addLine(exact[0] || res[0]); $("#sdQ", m).value = ""; $("#sdRes", m).innerHTML = ""; return; }
    $("#sdRes", m).innerHTML = res.map((x, i) => `<button type="button" data-r="${i}">${rtImg(x.image)}<span>${rtName(x)}<small>${esc(x.sku)} · ${tr("qoldiq")} ${x.stock}</small></span></button>`).join("") || `<p class="muted">${tr("Hech narsa topilmadi")}</p>`;
  };
  $("#sdQ", m).addEventListener("input", () => { clearTimeout(t); t = setTimeout(() => search(false), 200); });
  $("#sdQ", m).addEventListener("keydown", (e) => { if (e.key === "Enter") { e.preventDefault(); clearTimeout(t); search(true); } });
  $("#sdRes", m).addEventListener("click", (e) => { const b = e.target.closest("[data-r]"); if (b) { addLine(res[+b.dataset.r]); $("#sdQ", m).value = ""; $("#sdRes", m).innerHTML = ""; $("#sdQ", m).focus(); } });
  $("#sdAll", m)?.addEventListener("click", async () => {
    try { (await api("/api/stock")).lines.forEach((l) => { if (!lines.some((x) => x.itemId === l.itemId && x.variantId === l.variantId)) lines.push({ ...l, qty: Math.max(0, l.stock) }); }); paint(); }
    catch (e) { toast(e.message); }
  });
  $("#sdLines", m).addEventListener("input", (e) => {
    const r = e.target.closest("tr[data-i]");
    if (!r) return;
    const l = lines[+r.dataset.i];
    if (e.target.hasAttribute("data-q")) l.qty = Math.max(0, parseInt(e.target.value, 10) || 0);
    if (e.target.hasAttribute("data-c")) l.cost = rtNum(e.target.value);
    const tot = kind === "count" ? lines.reduce((a, x) => a + (x.qty - x.stock) * x.cost, 0) : lines.reduce((a, x) => a + x.qty * x.cost, 0);
    $("#sdTotal", m).innerHTML = `${tr("Jami")}: <b>${kind === "count" ? rtSigned(tot) : fmtPrice(tot)}</b> · ${tr("Qatorlar")}: ${lines.length}`;
  });
  $("#sdLines", m).addEventListener("change", () => paint());
  $("#sdLines", m).addEventListener("click", (e) => { const b = e.target.closest("[data-rm]"); if (b) { lines.splice(+b.closest("tr").dataset.i, 1); paint(); } });
  $("#sdSupNew", m)?.addEventListener("click", () => stkSupplierForm(null, (x) => {
    f.supplier.insertAdjacentHTML("beforeend", `<option value="${x.id}">${esc(x.name)}</option>`);
    f.supplier.value = x.id;
  }));
  f.addEventListener("submit", (e) => {
    e.preventDefault();
    if (!lines.length) return formError(f, tr("Kamida bitta mahsulot qo'shing"));
    withBusy($(".btn-primary", f), async () => {
      try {
        const d = await post("/api/stock/docs", { kind, supplierId: f.supplier?.value || null, note: f.note.value.trim(),
          paid: f.paid ? rtNum(f.paid.value) : 0, method: f.method?.value,
          lines: lines.map((l) => ({ itemId: l.itemId, variantId: l.variantId, qty: l.qty, cost: l.cost })) });
        m.close(); toast(`${tr(RT_DOC[kind])} #${d.number} ${tr("saqlandi")}`); done();
      } catch (err) { formError(f, err.message); }
    });
  });
  paint();
  $("#sdQ", m).focus();
}

function stkSupplierForm(sup, done) {
  const m = modal(`<h2>${sup ? tr("Yetkazib beruvchini tahrirlash") : tr("Yangi yetkazib beruvchi")}</h2>
    <form class="form" id="spForm" novalidate>
      <div class="field"><label>${tr("Nomi")} *</label><input name="name" maxlength="80" value="${esc(sup?.name || "")}"></div>
      <div class="field"><label>${tr("Telefon")}</label><input name="phone" maxlength="30" inputmode="tel" value="${esc(sup?.phone || "")}" placeholder="+998"></div>
      <div class="field"><label>${tr("Izoh")}</label><input name="note" maxlength="300" value="${esc(sup?.note || "")}"></div>
      <div class="form-error"></div>
      <div class="modal-foot"><button type="button" class="btn" data-x>${tr("Bekor qilish")}</button><button class="btn btn-primary">${tr("Saqlash")}</button></div>
    </form>`);
  const f = $("#spForm", m);
  f.addEventListener("submit", (e) => {
    e.preventDefault();
    withBusy($(".btn-primary", f), async () => {
      try {
        const body = { name: f.name.value.trim(), phone: f.phone.value.trim(), note: f.note.value.trim() };
        const x = sup ? await api("/api/suppliers/" + sup.id, { method: "PUT", body: JSON.stringify(body) }) : await post("/api/suppliers", body);
        m.close(); done(x);
      } catch (err) { formError(f, err.message); }
    });
  });
}

async function stkSuppliers(body) {
  const load = async () => {
    let list;
    try { list = await api("/api/suppliers"); } catch (e) { return toast(e.message); }
    const debt = list.reduce((a, x) => a + Math.max(0, x.debt), 0);
    body.innerHTML = `<div class="rt-bar"><div class="crm-kpis rt-k1"><div class="ck"><small>${tr("Yetkazib beruvchilarga qarz")}</small><b>${fmtPrice(debt)}</b><em>${tr("Yetkazib beruvchilar")}: ${list.length}</em></div></div>
      <button type="button" class="btn btn-primary" id="spNew">${icon("plus", 18)} ${tr("Yetkazib beruvchi")}</button></div>
      ${list.length ? `<div class="tbl-wrap"><table class="tbl rt-tbl"><thead><tr><th>${tr("Nomi")}</th><th>${tr("Telefon")}</th><th>${tr("Oxirgi kirim")}</th><th class="num">${tr("Jami kirim")}</th><th class="num">${tr("Qarz")}</th></tr></thead><tbody>
        ${list.map((x) => `<tr class="click ${x.active ? "" : "rt-off"}" data-sp="${x.id}"><td translate="no"><b>${esc(x.name)}</b></td><td translate="no">${esc(x.phone)}</td><td>${x.lastAt ? fmtDate(x.lastAt) : "—"}</td>
          <td class="num">${fmtMoney(x.received)}</td><td class="num"><b class="${x.debt > 0 ? "rt-debt" : ""}">${fmtMoney(x.debt)}</b></td></tr>`).join("")}</tbody></table></div>`
      : `<div class="empty"><div class="big">🚚</div><p>${tr("Hali yetkazib beruvchi yo'q")}</p></div>`}`;
    $("#spNew", body).addEventListener("click", () => stkSupplierForm(null, load));
  };
  body.addEventListener("click", (e) => { const r = e.target.closest("[data-sp]"); if (r) stkSupplierModal(+r.dataset.sp, load); });
  load();
}

async function stkSupplierModal(id, done) {
  let x;
  try { x = await api("/api/suppliers/" + id); } catch (e) { return toast(e.message); }
  const m = modal(`<h2 translate="no">${esc(x.name)}</h2><p class="muted" translate="no">${esc([x.phone, x.note].filter(Boolean).join(" · "))}</p>
    <div class="pay-total"><span>${tr("Qarzimiz")}</span><b class="${x.debt > 0 ? "rt-debt" : ""}">${fmtPrice(x.debt)}</b></div>
    <form class="form" id="spPay" novalidate><div class="row2"><div class="field"><label>${tr("To'lov summasi")}</label>${rtMoneyIn("amount", Math.max(0, x.debt))}</div>
      <div class="field"><label>${tr("Usul")}</label><select name="method">${Object.entries(RT_SUP_PAY).map(([k, l]) => `<option value="${k}">${tr(l)}</option>`).join("")}</select></div></div>
      <div class="form-error"></div><div class="modal-foot"><button type="button" class="btn" data-edit>${icon("edit", 16)} ${tr("Tahrirlash")}</button><button class="btn btn-primary">${tr("To'lash")}</button></div></form>
    <h3 class="rt-h3">${tr("Tarix")}</h3>
    <div class="rt-hist">${[...x.docs.map((d) => ({ at: d.at, t: `${tr(d.kindLabel)} #${d.number}`, n: d.kind === "return" ? -d.total : d.total })),
      ...x.payments.map((p) => ({ at: p.at, t: `${tr("To'lov")} · ${tr(RT_SUP_PAY[p.method] || p.method)}`, n: -p.amount }))]
      .sort((a, b) => b.at - a.at).map((h) => `<div><span>${esc(h.t)}<small>${fmtDate(h.at)}</small></span><b class="${h.n > 0 ? "rt-debt" : "rt-good"}">${rtSigned(h.n)}</b></div>`).join("") || `<p class="muted">—</p>`}</div>`);
  const f = $("#spPay", m);
  $("[data-edit]", m).addEventListener("click", () => { m.close(); stkSupplierForm(x, done); });
  f.addEventListener("submit", (e) => {
    e.preventDefault();
    withBusy($(".btn-primary", f), async () => {
      try { await post(`/api/suppliers/${id}/pay`, { amount: rtNum(f.amount.value), method: f.method.value }); m.close(); toast(tr("To'lov saqlandi")); done(); }
      catch (err) { formError(f, err.message); }
    });
  });
}

/* ================================================================ MOLIYA */
async function sellerFinance(box, params) {
  const tabs = [["summary", "Umumiy"], ["expenses", "Xarajatlar"], ["products", "Mahsulotlar"], ["staff", "Xodimlar"]];
  let view = tabs.some(([k]) => k === params.get("v")) ? params.get("v") : "summary";
  let range = { key: "30", ...rtRange("30") };
  $("#spActs").innerHTML = `<a class="btn" id="finXls" download>⬇ Excel</a>`;
  box.innerHTML = `${rtTabs(tabs, view)}<div id="finRange"></div><div id="rtBody" class="rt-body"></div>`;
  const body = $("#rtBody", box);
  const draw = () => {
    $$(".rt-tabs button", box).forEach((b) => b.classList.toggle("on", b.dataset.rtV === view));
    rtSetView(view === "summary" ? "" : view);
    $("#finXls").href = "/api/finance/export?" + rtQs(range);
    $("#finRange", box).replaceChildren(rtRangeBar(range, (r) => { range = r; draw(); }));
    body.innerHTML = '<div class="skeleton" style="height:260px;border-radius:16px"></div>';
    ({ summary: finSummary, expenses: finExpenses, products: finProducts, staff: finStaff }[view])(body, range).catch((e) => { body.innerHTML = `<p class="form-error show">${esc(e.message)}</p>`; });
  };
  $(".rt-tabs", box).addEventListener("click", (e) => { const b = e.target.closest("[data-rt-v]"); if (b) { view = b.dataset.rtV; draw(); } });
  draw();
}

async function finSummary(body, range) {
  const r = await api("/api/finance/report?" + rtQs(range));
  const max = Math.max(1, ...r.series.map((x) => Math.abs(x.revenue)));
  const payT = r.payments.cash + r.payments.card + r.payments.qr + r.payments.debt + r.payments.online;
  const pl = (l, v, cls = "") => `<tr class="${cls}"><td>${tr(l)}</td><td class="num">${v}</td></tr>`;
  body.innerHTML = `<div class="crm-kpis">
      <div class="ck"><small>${tr("Tushum")}</small><b>${fmtPrice(r.revenue)}</b><em>${tr("kassa")} ${fmtMoney(r.posRevenue)} · ${tr("onlayn")} ${fmtMoney(r.onlineRevenue)}</em></div>
      <div class="ck"><small>${tr("Yalpi foyda")}</small><b>${fmtPrice(r.gross)}</b><em>${tr("marja")} ${r.margin == null ? "—" : r.margin + "%"}</em></div>
      <div class="ck"><small>${tr("Xarajatlar")}</small><b>${fmtPrice(r.expenses + r.losses)}</b><em>${r.losses ? `${tr("yo'qotishlar")} ${fmtMoney(r.losses)}` : "&nbsp;"}</em></div>
      <div class="ck ${r.net < 0 ? "late" : ""}"><small>${tr("Sof foyda")}</small><b class="${r.net < 0 ? "rt-bad" : "rt-good"}">${fmtPrice(r.net)}</b><em>&nbsp;</em></div>
      <div class="ck"><small>${tr("Cheklar")}</small><b>${r.checks}</b><em>${tr("o'rtacha chek")} ${fmtMoney(r.avgCheck)}</em></div>
      <div class="ck"><small>${tr("Qaytarishlar")}</small><b>${r.returns}</b><em>${fmtMoney(r.returnTotal)}</em></div></div>
    <section class="fsec"><h3>${tr("Kunlik tushum va foyda")}</h3>
      ${r.revenue || r.series.some((x) => x.revenue) ? `<div class="vbars fin-bars" role="img" aria-label="${tr("Kunlik tushum")}">${r.series.map((x) => `<div class="vb" tabindex="0"><i style="height:${x.revenue > 0 ? Math.max(3, (x.revenue / max) * 100) : 0}%"></i>
        <em style="height:${x.profit > 0 ? Math.max(2, (x.profit / max) * 100) : 0}%"></em><span class="vb-tip"><b>${fmtPrice(x.revenue)}</b>${tr("foyda")} ${fmtMoney(x.profit)}<br>${fmtDay(x.day)}</span></div>`).join("")}</div>
        <div class="vb-axis"><span>${fmtDay(r.series[0].day)}</span><span class="fin-legend"><i></i>${tr("Tushum")} <i class="p"></i>${tr("Yalpi foyda")}</span><span>${fmtDay(r.series[r.series.length - 1].day)}</span></div>`
        : `<p class="muted">${tr("Bu davrda sotuv yo'q.")}</p>`}
    </section>
    <div class="rep-2">
      <section class="fsec"><h3>${tr("Foyda va zarar")}</h3><div class="tbl-wrap"><table class="tbl fin-pl"><tbody>
        ${pl("Tushum", fmtMoney(r.revenue), "b")}${pl("  kassa", fmtMoney(r.posRevenue), "sub")}${pl("  onlayn", fmtMoney(r.onlineRevenue), "sub")}
        ${pl("Tovar tannarxi", "−" + fmtMoney(r.cogs))}${pl("Yalpi foyda", fmtMoney(r.gross), "b")}
        ${r.expenseByCat.map((x) => pl(x.label, "−" + fmtMoney(x.n), "sub")).join("")}
        ${r.losses ? pl("Yo'qotishlar (hisobdan chiqarish, kamomad)", (r.losses > 0 ? "−" : "+") + fmtMoney(Math.abs(r.losses)), "sub") : ""}
        ${pl("Sof foyda", `<span class="${r.net < 0 ? "rt-bad" : "rt-good"}">${fmtMoney(r.net)}</span>`, "b big")}</tbody></table></div>
        ${r.stock.noCost ? `<p class="notice warn">${icon("box", 18)} ${tr("Tannarxi kiritilmagan mahsulotlar")}: ${r.stock.noCost} — ${tr("foyda to'liq hisoblanmaydi.")} <a href="/seller/stock?f=nocost" data-link>${tr("Kiritish")}</a></p>` : ""}
      </section>
      <section class="fsec"><h3>${tr("To'lov turlari")}</h3>
        ${payT ? barsHtml([["cash", "Naqd"], ["card", "Karta"], ["qr", "QR (Click / Payme)"], ["debt", "Nasiya"], ["online", "Onlayn"]].filter(([k]) => r.payments[k] > 0).map(([k, l]) => ({ label: tr(l), n: r.payments[k] })), payT)
          .replace(/<b>(\d+)/g, (_, n) => `<b>${fmtMoney(n)}`) : `<p class="muted">—</p>`}
        <h3 class="rt-h3">${tr("Qarzlar va ombor")}</h3>
        <div class="fin-debts">
          <a href="/seller/pos?v=debts" data-link class="ck"><small>${tr("Mijozlar bizga qarz")}</small><b>${fmtPrice(r.receivable)}</b></a>
          <a href="/seller/stock?v=suppliers" data-link class="ck"><small>${tr("Biz yetkazuvchilarga qarz")}</small><b>${fmtPrice(r.payable)}</b></a>
          <a href="/seller/stock" data-link class="ck"><small>${tr("Ombor (tannarxda)")}</small><b>${fmtPrice(r.stock.cost)}</b><em>${fmtMoney(r.stock.units)} ${tr("dona")} · ${tr("sotuv narxida")} ${fmtMoney(r.stock.retail)}</em></a>
        </div></section>
    </div>`;
}

async function finExpenses(body, range) {
  const r = await api("/api/finance/expenses?" + rtQs(range));
  const sum = r.list.reduce((a, x) => a + x.amount, 0);
  const byCat = {};
  r.list.forEach((x) => { byCat[x.categoryLabel] = (byCat[x.categoryLabel] || 0) + x.amount; });
  body.innerHTML = `<form class="fin-add" id="exForm" novalidate>
      <select name="category" aria-label="${tr("Xarajat turi")}">${Object.entries(r.categories).map(([k, l]) => `<option value="${k}">${tr(l)}</option>`).join("")}</select>
      ${rtMoneyIn("amount", 0, `placeholder="${tr("Summa")}" aria-label="${tr("Summa")}"`)}
      <select name="method" aria-label="${tr("Usul")}">${Object.entries(r.methods).map(([k, l]) => `<option value="${k}">${tr(l)}</option>`).join("")}</select>
      <input type="date" name="day" value="${rtIso(new Date())}" aria-label="${tr("Sana")}">
      <input name="note" maxlength="300" placeholder="${tr("Izoh")}" aria-label="${tr("Izoh")}">
      <button class="btn btn-primary">${icon("plus", 18)} ${tr("Qo'shish")}</button>
    </form>
    <div class="rep-2">
      <section class="fsec"><h3>${tr("Xarajatlar")} · ${fmtPrice(sum)}</h3>
        ${r.list.length ? `<div class="tbl-wrap"><table class="tbl rt-tbl"><thead><tr><th>${tr("Sana")}</th><th>${tr("Turi")}</th><th>${tr("Izoh")}</th><th>${tr("Usul")}</th><th class="num">${tr("Summa")}</th><th></th></tr></thead><tbody>
          ${r.list.map((x) => `<tr><td>${fmtDay(x.day)}</td><td>${tr(x.categoryLabel)}</td><td translate="no">${esc(x.note)}</td><td>${tr(r.methods[x.method] || x.method)}</td><td class="num"><b>${fmtMoney(x.amount)}</b></td>
            <td class="acts"><button type="button" class="icon-btn sm" data-del="${x.id}" aria-label="${tr("O'chirish")}">${icon("trash", 15)}</button></td></tr>`).join("")}</tbody></table></div>`
          : `<p class="muted">${tr("Bu davrda xarajat yo'q")}</p>`}</section>
      <section class="fsec"><h3>${tr("Turlari bo'yicha")}</h3>${sum ? barsHtml(Object.entries(byCat).sort((a, b) => b[1] - a[1]).map(([l, n]) => ({ label: tr(l), n })), sum).replace(/<b>(\d+)/g, (_, n) => `<b>${fmtMoney(n)}`) : `<p class="muted">—</p>`}</section>
    </div>`;
  const f = $("#exForm", body);
  f.addEventListener("submit", (e) => {
    e.preventDefault();
    withBusy($(".btn-primary", f), async () => {
      try {
        await post("/api/finance/expenses", { category: f.category.value, amount: rtNum(f.amount.value), method: f.method.value, day: f.day.value, note: f.note.value.trim() });
        toast(tr("Xarajat qo'shildi")); finExpenses(body, range);
      } catch (err) { toast(err.message); }
    });
  });
  body.querySelectorAll("[data-del]").forEach((b) => b.addEventListener("click", async () => {
    if (!confirm(tr("Xarajat o'chirilsinmi?"))) return;
    try { await api("/api/finance/expenses/" + b.dataset.del, { method: "DELETE" }); finExpenses(body, range); } catch (err) { toast(err.message); }
  }));
}

async function finProducts(body, range) {
  const r = await api("/api/finance/products?" + rtQs(range));
  const tot = r.rows.reduce((a, x) => a + Math.max(0, x.revenue), 0);
  body.innerHTML = `<div class="crm-kpis">${["A", "B", "C"].map((k) => `<div class="ck"><small>${tr("Guruh")} ${k} · ${k === "A" ? tr("tushumning 80%") : k === "B" ? tr("keyingi 15%") : tr("qolgan 5%")}</small>
      <b>${tr("Mahsulotlar")}: ${r.abc[k].n}</b><em>${fmtMoney(r.abc[k].revenue)}${tot ? ` · ${Math.round((r.abc[k].revenue * 100) / tot)}%` : ""}</em></div>`).join("")}</div>
    <p class="muted rt-hint">${tr("ABC tahlil: A — asosiy daromad keltiradigan mahsulotlar (doim omborda bo'lsin), C — kam sotiladiganlar (zaxirasini kamaytiring).")}</p>
    <section class="fsec"><h3>${tr("Sotuv va foyda")}</h3>
      ${r.rows.length ? `<div class="tbl-wrap"><table class="tbl rt-tbl"><thead><tr><th>${tr("Mahsulot")}</th><th class="num">${tr("Soni")}</th><th class="num">${tr("Tushum")}</th><th class="num">${tr("Tannarx")}</th><th class="num">${tr("Foyda")}</th><th class="num">${tr("Marja")}</th><th>ABC</th></tr></thead><tbody>
        ${r.rows.map((x) => `<tr><td translate="no">${x.itemId ? `<a href="/p/${x.itemId}" data-link>${esc(x.title)}</a>` : esc(x.title)}</td><td class="num">${x.qty}</td><td class="num">${fmtMoney(x.revenue)}</td>
          <td class="num">${x.cost ? fmtMoney(x.cost) : "—"}</td><td class="num"><b class="${x.profit < 0 ? "rt-bad" : ""}">${fmtMoney(x.profit)}</b></td><td class="num">${x.margin == null ? "—" : x.margin + "%"}</td>
          <td><span class="abc abc-${x.abc}">${x.abc}</span></td></tr>`).join("")}</tbody></table></div>` : `<p class="muted">${tr("Bu davrda sotuv yo'q.")}</p>`}
    </section>
    <section class="fsec"><h3>${tr("Sotilmayotgan qoldiq")} <small class="muted">${tr("— bu davrda bironta ham sotilmagan, lekin omborda bor")}</small></h3>
      ${r.dead.length ? `<div class="tbl-wrap"><table class="tbl rt-tbl"><thead><tr><th>${tr("Mahsulot")}</th><th class="num">${tr("Qoldiq")}</th><th class="num">${tr("Qiymati")}</th><th>${tr("Oxirgi sotuv")}</th></tr></thead><tbody>
        ${r.dead.map((x) => `<tr><td>${rtName(x)}</td><td class="num">${x.stock}</td><td class="num">${x.value ? fmtMoney(x.value) : "—"}</td><td>${x.lastSale ? fmtDate(x.lastSale) : tr("hech qachon")}</td></tr>`).join("")}</tbody></table></div>`
        : `<p class="muted">${tr("Hammasi sotilyapti 🎉")}</p>`}
    </section>`;
}

async function finStaff(body, range) {
  const r = await api("/api/finance/staff?" + rtQs(range));
  body.innerHTML = r.rows.length ? `<div class="tbl-wrap"><table class="tbl rt-tbl"><thead><tr><th>${tr("Kassir")}</th><th class="num">${tr("Cheklar")}</th><th class="num">${tr("Qaytarishlar")}</th><th class="num">${tr("Savdo")}</th><th class="num">${tr("O'rtacha chek")}</th><th class="num">${tr("Yalpi foyda")}</th></tr></thead><tbody>
    ${r.rows.map((x) => `<tr><td translate="no"><b>${esc(x.name)}</b></td><td class="num">${x.checks}</td><td class="num">${x.returns}</td><td class="num">${fmtMoney(x.revenue)}</td><td class="num">${fmtMoney(x.avgCheck)}</td><td class="num">${fmtMoney(x.profit)}</td></tr>`).join("")}
    </tbody></table></div>` : `<div class="empty"><div class="big">🧑‍💼</div><p>${tr("Bu davrda kassa savdosi yo'q")}</p></div>`;
}
