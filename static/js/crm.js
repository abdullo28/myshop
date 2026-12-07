"use strict";
/* ================================================================ seller CRM (amoCRM / Pipedrive style)
   /seller/crm                — funnel: deals by stage (drag a card; on a phone — stage tabs)
   /seller/crm?view=tasks     — tasks: overdue / today / tomorrow / later
   /seller/crm?view=clients   — clients
   /seller/crm?deal=ID        — opens a deal
   Every open deal should have a next step (a task). Deals without one, overdue and stale ones stand out. */

const CRM_STAGES = [
  ["new", "Yangi"], ["talking", "Gaplashilmoqda"], ["agreed", "Kelishildi"],
  ["shipping", "Yetkazilmoqda"], ["won", "Sotildi"], ["lost", "Bekor qilindi"], ["returned", "Qaytarildi"],
];
const CRM_CLOSED = ["won", "lost", "returned"];
const crmOpen = (d) => !CRM_CLOSED.includes(d.stage);
const CRM_OPEN = CRM_STAGES.slice(0, 4);
const CRM_STAGE = Object.fromEntries(CRM_STAGES);
const CRM_SOURCE = { chat: "Chat", call: "Qo'ng'iroq", telegram: "Telegram", manual: "Qo'lda" };
const CRM_LOST = { price: "Qimmat tuyuldi", no_answer: "Javob bermay qo'ydi", elsewhere: "Boshqa joydan oldi",
  no_stock: "Tovar qolmadi", changed: "Fikridan qaytdi", other: "Boshqa sabab" };
const CRM_RETURN = { defect: "Nuqsonli / buzilgan", wrong: "Boshqa mahsulot keldi", size: "O'lcham yoki rang to'g'ri kelmadi",
  quality: "Sifati yoqmadi", late: "Kechikib keldi", changed: "Fikridan qaytdi", other: "Boshqa sabab" };
const CRM_PAY = { paid: ["paid", "💳 To'langan"], refunded: ["refunded", "💸 Pul qaytarilgan"] };
const CRM_TASK = { call: "Qo'ng'iroq qilish", write: "Yozish", meet: "Uchrashuv", deliver: "Yetkazish", other: "Boshqa" };
const CRM_TASK_IC = { call: "phone", write: "chat", meet: "users", deliver: "box", other: "clock" };
const CRM_CALL = { talked: "Gaplashildi", no_answer: "Ko'tarmadi", busy: "Band", callback: "Qayta qo'ng'iroq so'radi" };
const CRM_STALE = 3;
const telHref = (p) => "tel:" + String(p || "").replace(/[^\d+]/g, "");
const nowS = () => Math.floor(Date.now() / 1000);
const crmHM = (ts) => { const d = new Date(ts * 1000); return String(d.getHours()).padStart(2, "0") + ":" + String(d.getMinutes()).padStart(2, "0"); };
const dayStart = (ts) => { const d = new Date(ts * 1000); d.setHours(0, 0, 0, 0); return d.getTime() / 1000; };
const daysIn = (ts) => Math.max(0, Math.floor((nowS() - ts) / 86400));

/* «Bugun 15:00», «Ertaga 10:00», «Muddati o'tdi · 2 kun» */
function dueText(ts) {
  const today = dayStart(nowS()), dd = dayStart(ts);
  if (ts < nowS()) {
    const late = nowS() - ts;
    return { cls: "late", text: "Muddati o'tdi · " + (late < 3600 ? Math.max(1, Math.floor(late / 60)) + " daq" : late < 86400 ? Math.floor(late / 3600) + " soat" : Math.floor(late / 86400) + " kun") };
  }
  if (dd === today) return { cls: "today", text: "Bugun " + crmHM(ts) };
  if (dd === today + 86400) return { cls: "", text: "Ertaga " + crmHM(ts) };
  const d = new Date(ts * 1000);
  return { cls: "", text: `${String(d.getDate()).padStart(2, "0")}.${String(d.getMonth() + 1).padStart(2, "0")} ${crmHM(ts)}` };
}
const toLocalInput = (ts) => { const d = new Date(ts * 1000 - new Date().getTimezoneOffset() * 60000); return d.toISOString().slice(0, 16); };
const fromLocalInput = (v) => Math.floor(new Date(v).getTime() / 1000);
function duePresets() {
  const n = new Date(), at = (days, h) => { const d = new Date(); d.setDate(d.getDate() + days); d.setHours(h, 0, 0, 0); return d.getTime() / 1000; };
  const out = [["1 soatdan keyin", nowS() + 3600]];
  if (n.getHours() < 17) out.push(["Bugun 18:00", at(0, 18)]);
  out.push(["Ertaga 10:00", at(1, 10)], ["3 kundan keyin", at(3, 10)], ["Bir haftadan keyin", at(7, 10)]);
  return out;
}

/* ---------- cabinet home in the classifieds mode */
async function crmOverview(box) {
  const [s, st, tk] = await Promise.all([api("/api/crm/stats"), api("/api/seller/stats"), api("/api/crm/tasks").catch(() => ({ tasks: [] }))]);
  const due = tk.tasks.filter((t) => !t.doneAt && t.dueAt <= (tk.dayEnd || nowS())).slice(0, 6);
  const lost = Object.entries(s.lostReasons || {}).sort((a, b) => b[1] - a[1]);
  const lostTotal = lost.reduce((a, [, n]) => a + n, 0);
  box.innerHTML = `
    <div class="stats">
      <a class="stat ${s.overdue ? "danger" : "accent"}" href="/seller/crm?view=tasks" data-link><small>Bugungi vazifalar</small><b>${s.today + s.overdue}</b>${s.overdue ? `<em>${s.overdue} tasi muddati o'tgan</em>` : ""}</a>
      <a class="stat" href="/seller/crm" data-link><small>Yangi lidlar</small><b>${s.leadsNew}</b></a>
      <a class="stat" href="/seller/crm" data-link><small>Ochiq kelishuvlar</small><b>${s.open}</b>${s.openSum ? `<em>${fmtPrice(s.openSum)}</em>` : ""}</a>
      <div class="stat"><small>Sotildi (30 kun)</small><b>${s.won30}</b>${s.revenue30 ? `<em>${fmtPrice(s.revenue30)}</em>` : ""}</div>
      <div class="stat"><small>Konversiya (30 kun)</small><b>${s.winRate === null ? "—" : s.winRate + "%"}</b><em>sotildi / yopilgan</em></div>
      <div class="stat"><small>O'rtacha kelishuv</small><b>${s.avgDeal ? fmtPrice(s.avgDeal) : "—"}</b></div>
      <a class="stat" href="/seller/crm?view=clients" data-link><small>Mijozlar</small><b>${s.clients}</b></a>
      <div class="stat"><small>Video ko'rishlar</small><b>${fmtNum(st.views)}</b></div>
    </div>
    ${s.noTask || s.stale ? `<div class="notice warn">${icon("clock", 18)} ${s.noTask ? `${s.noTask} ta kelishuvda keyingi qadam yo'q. ` : ""}${s.stale ? `${s.stale} tasi ${CRM_STALE} kundan beri qotib turibdi. ` : ""}<a href="/seller/crm?f=attention" data-link>Ko'rish</a></div>` : ""}
    <div class="crm-home">
      <section class="fsec"><h2>Bugun nima qilish kerak</h2>
        ${due.length ? `<div class="tk-list">${due.map(taskRow).join("")}</div><a href="/seller/crm?view=tasks" data-link>Barcha vazifalar →</a>`
          : '<p class="muted">Bugunga vazifa yo\'q 🎉</p>'}</section>
      <section class="fsec"><h2>Nega bekor bo'ldi <small class="muted">30 kun</small></h2>
        ${lost.length ? `<div class="lr-list">${lost.map(([k, n]) => `<div class="lr-row"><span>${CRM_LOST[k] || "Sabab ko'rsatilmagan"}</span>
          <div class="fn-track"><div class="fn-bar" style="width:${Math.max(4, (n / lostTotal) * 100)}%"></div></div><b>${n}</b></div>`).join("")}</div>`
          : '<p class="muted">Bekor bo\'lgan kelishuv yo\'q</p>'}</section>
    </div>
    <details class="fsec howto"><summary><b>CRM qanday ishlaydi?</b></summary>
      <ol>
        <li><a href="/seller/items" data-link>Mahsulot qo'shing</a> va <a href="/add" data-link>video joylang</a>, videoga mahsulotlaringizni belgilang.</li>
        <li>Xaridor chatda yozsa yoki «Qo'ng'iroq» / «Telegram» tugmasini bossa, u CRM'ga «Yangi» lid bo'lib tushadi va sizga «1 soat ichida javob bering» vazifasi qo'yiladi.</li>
        <li>Har bir kelishuvda keyingi qadamni belgilang: kimga, nima, qachon. Vaqti kelganda Telegram'ga eslatma keladi.</li>
        <li>Kelishuvni bosqichma-bosqich suring: Gaplashilmoqda → Kelishildi → Yetkazilmoqda → Sotildi. Bekor bo'lsa — sababini belgilang, shunda nega sotuv yo'qotilayotganini ko'rasiz.</li>
      </ol>
    </details>`;
  if (!box.dataset.crmBound) {
    box.dataset.crmBound = "1";
    box.addEventListener("click", (e) => crmTaskClick(e, () => crmOverview(box)));
  }
}

/* who a deal can be given to: a «Sotuvchi» only takes a free deal for themself (or gives theirs back) */
const whoLocked = (d) => shopRole() === "seller" && d.assignedTo && d.assignedTo !== state.me.id;
const whoOptions = (d) => (shopRole() === "seller" && !whoLocked(d) ? d.team.filter((t) => t.id === state.me.id) : d.team);

/* ---------- CRM page */
async function sellerCrm(box, params) {
  const views = ["tasks", "clients", ...(canManageCrm() ? ["segments", "report", "reviews"] : [])];
  let view = views.includes(params.get("view")) ? params.get("view") : "board";
  let seg = params.get("s") || "", repDays = Number(params.get("days")) || 30;
  let filter = params.get("f") || "";
  $("#spActs").innerHTML = `${!canManageCrm() ? "" : '<button class="icon-btn" id="crmSettings" aria-label="CRM sozlamalari" title="CRM sozlamalari">⚙</button>'}
    <button class="btn" id="crmNewClient">${icon("user", 18)} <span>Mijoz</span></button>
    <button class="btn btn-primary" id="crmNewDeal">${icon("plus", 18)} <span>Kelishuv</span></button>`;
  box.innerHTML = `<div class="crm-kpis" id="crmKpis"></div>
    <div class="crm-top">
      <div class="seg" id="crmView"><button type="button" data-view="board">Voronka</button><button type="button" data-view="tasks">Vazifalar <b class="tab-badge" id="crmTaskBadge" hidden></b></button><button type="button" data-view="clients">Mijozlar</button>${canManageCrm() ? '<button type="button" data-view="segments">Segmentlar</button><button type="button" data-view="report">Hisobot</button><button type="button" data-view="reviews">Baholar</button>' : ""}</div>
      <label class="psearch crm-q">${SEARCH_IC}<input id="crmQ" type="search" placeholder="Ism, telefon, mahsulot yoki teg"></label>
    </div>
    <div class="chips crm-filters" id="crmFilters"></div>
    <div id="crmBody"><div class="skeleton" style="height:300px;border-radius:16px"></div></div>`;
  let q = "", deals = [], clients = [], tasks = [], dayEnd = 0, stats = null, tag = "";
  const CF0 = () => ({ kind: "", sort: "recent", range: { key: "", from: "", to: "" } });
  let cf = CF0();
  const picked = new Set();   // the client list: filters and ticked rows
  let mStage = localStorage.getItem("crmStage") || "new";   // the column shown on a phone
  const body = $("#crmBody", box);

  const attention = (d) => !CRM_STAGES.slice(4).some(([k]) => k === d.stage) && (!d.nextTask || d.nextTask.dueAt < nowS() || daysIn(d.activityAt) >= CRM_STALE);
  let team = [];
  const FILTERS = () => [["", "Ochiq"], ...(team.length > 1 || isShopMember() ? [["mine", "Menga biriktirilgan"]] : []), ["attention", "E'tibor kerak"], ["notask", "Vazifasiz"], ["late", "Muddati o'tgan"], ["stale", "Qotib qolgan"], ["closed", "Yopilgan (30 kun)"]];
  const fOk = (d) => {
    const open = crmOpen(d);
    if (filter === "closed") return !open;
    if (!open) return false;
    if (filter === "attention") return attention(d);
    if (filter === "notask") return !d.nextTask;
    if (filter === "late") return d.nextTask && d.nextTask.dueAt < nowS();
    if (filter === "stale") return daysIn(d.activityAt) >= CRM_STALE;
    if (filter === "mine") return d.assignedTo === state.me.id;
    return true;
  };
  const matchDeal = (d) => !q || [d.client.name, d.client.phone, d.client.phone.replace(/\D/g, ""), d.note, ...d.client.tags, ...d.items.map((i) => i.title)]
    .join(" ").toLowerCase().includes(q);

  const drawKpis = () => {
    if (!stats) return;
    $("#crmKpis", box).innerHTML = `
      <button type="button" class="ck ${stats.overdue ? "late" : ""}" data-go="tasks"><small>Bugungi vazifalar</small><b>${stats.today + stats.overdue}</b>${stats.overdue ? `<em>${stats.overdue} muddati o'tgan</em>` : "<em>&nbsp;</em>"}</button>
      <button type="button" class="ck" data-go="open"><small>Ochiq kelishuvlar</small><b>${stats.open}</b><em>${fmtPrice(stats.openSum)}</em></button>
      <button type="button" class="ck ${stats.noTask + stats.stale ? "warn" : ""}" data-go="attention"><small>E'tibor kerak</small><b>${deals.filter(attention).length}</b><em>vazifasiz / qotib qolgan</em></button>
      ${stats.waiting ? `<a class="ck late" href="/seller/chats" data-link><small>Javob kutmoqda</small><b>${stats.waiting}</b><em>xaridor yozgan, javob yo'q</em></a>` : ""}
      <div class="ck"><small>Sotildi · 30 kun</small><b>${fmtPrice(stats.revenue30)}</b><em>${stats.won30} ta${stats.winRate !== null ? ` · konversiya ${stats.winRate}%` : ""}</em></div>`;
    const tb = $("#crmTaskBadge", box);
    tb.textContent = stats.overdue + stats.today;
    tb.hidden = !(stats.overdue + stats.today);
  };
  const drawFilters = () => {
    const f = $("#crmFilters", box);
    if (view === "board") {
      f.innerHTML = FILTERS().map(([k, l]) => { const n = deals.filter((d) => { const o = filter; filter = k; const r = fOk(d); filter = o; return r; }).length;
        return `<button type="button" class="chip ${k === filter ? "active" : ""}" data-f="${k}">${l}${n ? ` <span class="cnt-s">${n}</span>` : ""}</button>`; }).join("");
    } else if (view === "clients") {
      const tags = [...new Set(clients.flatMap((c) => c.tags))].slice(0, 20);
      f.innerHTML = tags.length ? [`<button type="button" class="chip ${!tag ? "active" : ""}" data-tag="">Hammasi</button>`,
        ...tags.map((t) => `<button type="button" class="chip ${t === tag ? "active" : ""}" data-tag="${esc(t)}" translate="no">#${esc(t)}</button>`)].join("") : "";
    } else f.innerHTML = "";
  };

  const drawBoard = () => {
    const list = deals.filter(fOk).filter(matchDeal);
    const cols = filter === "closed" ? CRM_STAGES.slice(4) : CRM_OPEN;
    if (!cols.some(([k]) => k === mStage)) mStage = cols[0][0];
    body.innerHTML = `
      <div class="kb-tabs">${cols.map(([k, l]) => `<button type="button" class="st-${k} ${k === mStage ? "on" : ""}" data-mstage="${k}">${l} <i>${list.filter((d) => d.stage === k).length}</i></button>`).join("")}</div>
      <div class="kb">${cols.map(([k, label]) => {
        const col = list.filter((d) => d.stage === k);
        const sum = col.reduce((a, d) => a + d.total, 0);
        return `<section class="kb-col st-${k} ${k === mStage ? "on" : ""}" data-stage="${k}">
          <header><div><b>${label}</b><i>${col.length}</i></div><small>${sum ? fmtPrice(sum) : "&nbsp;"}</small></header>
          ${k === "new" && filter !== "closed" ? `<button type="button" class="kb-quick" data-quick>+ Tezkor qo'shish</button>` : ""}
          <div class="kb-cards">${col.map(dealCard).join("") || `<div class="kb-none">${q || filter ? "—" : k === "new" ? "Yangi murojaatlar shu yerga tushadi" : "Kartani shu yerga suring"}</div>`}</div>
        </section>`;
      }).join("")}</div>
      ${filter === "closed" ? "" : `<div class="kb-drop"><div class="kb-col st-won" data-stage="won">✓ Sotildi</div><div class="kb-col st-lost" data-stage="lost">✕ Bekor qilindi</div></div>`}`;
  };

  const drawTasks = () => {
    const open = tasks.filter((t) => !t.doneAt && (!q || matchTask(t)));
    const today = dayStart(nowS());
    const groups = [
      ["late", "Muddati o'tgan", (t) => t.dueAt < nowS()],
      ["today", "Bugun", (t) => t.dueAt >= nowS() && t.dueAt < today + 86400],
      ["tomorrow", "Ertaga", (t) => t.dueAt >= today + 86400 && t.dueAt < today + 2 * 86400],
      ["week", "Shu hafta", (t) => t.dueAt >= today + 2 * 86400 && t.dueAt < today + 7 * 86400],
      ["later", "Keyinroq", (t) => t.dueAt >= today + 7 * 86400],
    ];
    const done = tasks.filter((t) => t.doneAt);
    body.innerHTML = open.length || done.length ? (open.length ? "" : `<p class="muted tk-clear">✅ Hamma vazifalar bajarilgan. Ochiq kelishuvlarga keyingi qadam qo'yishni unutmang.</p>`) + groups.map(([k, l, f]) => {
      const g = open.filter(f);
      return g.length ? `<section class="tk-group tg-${k}"><h3>${l} <span>${g.length}</span></h3><div class="tk-list">${g.map(taskRow).join("")}</div></section>` : "";
    }).join("") + (done.length ? `<section class="tk-group tg-done"><h3>Bugun bajarilgan <span>${done.length}</span></h3><div class="tk-list">${done.map(taskRow).join("")}</div></section>` : "")
      : `<div class="empty"><div class="big">✅</div><p>Vazifalar yo'q. Kelishuv kartochkasida «Keyingi qadam» qo'shing.</p></div>`;
  };
  const matchTask = (t) => [t.text, t.deal?.client.name, t.deal?.client.phone, ...(t.deal?.items || []).map((i) => i.title)].join(" ").toLowerCase().includes(q);

  const CL_KIND = { bought: (c) => c.wonCount > 0, never: (c) => !c.wonCount, open: (c) => c.openDeals > 0,
                    site: (c) => c.fromSite, manual: (c) => !c.fromSite };
  const dayTs = (iso) => new Date(iso + "T00:00").getTime() / 1000;   // a local day's start
  const inRange = (c) => (!cf.range.from || c.updatedAt >= dayTs(cf.range.from)) && (!cf.range.to || c.updatedAt < dayTs(cf.range.to) + 86400);
  const clFiltered = () => !!(q || tag || cf.kind || cf.range.from || cf.range.to || cf.sort !== "recent");
  const CL_SORT = { recent: (a, b) => b.updatedAt - a.updatedAt, won: (a, b) => b.wonTotal - a.wonTotal || b.wonCount - a.wonCount,
                    name: (a, b) => a.name.localeCompare(b.name), added: (a, b) => b.createdAt - a.createdAt };
  const shownClients = () => clients.filter((c) => (!tag || c.tags.includes(tag)) && (!cf.kind || CL_KIND[cf.kind](c)) && inRange(c))
    .sort(CL_SORT[cf.sort]);
  const opt = (k, v, l) => `<option value="${v}" ${cf[k] === v ? "selected" : ""}>${l}</option>`;
  const drawClients = () => {
    const list = shownClients(), bulk = canManageCrm();
    for (const id of [...picked]) if (!list.some((c) => c.id === id)) picked.delete(id);
    const sel = list.filter((c) => picked.has(c.id));
    const tools = `<div class="cl-tools"><div class="cl-range" title="Oxirgi faollik"></div>
        <select data-cf="kind" aria-label="Mijozlar">${opt("kind", "", "Barcha mijozlar")}${opt("kind", "bought", "Sotib olganlar")}${opt("kind", "never", "Hali sotib olmaganlar")}${opt("kind", "open", "Ochiq kelishuvi bor")}${opt("kind", "site", "myshop.uz'dan kelganlar")}${opt("kind", "manual", "Qo'lda qo'shilganlar")}</select>
        <select data-cf="sort" aria-label="Saralash">${opt("sort", "recent", "Oxirgi faollik bo'yicha")}${opt("sort", "won", "Ko'p sotib olganlar")}${opt("sort", "name", "Ism bo'yicha")}${opt("sort", "added", "Yangi qo'shilganlar")}</select>
        ${clFiltered() ? `<button type="button" class="btn sm" data-creset>✕ Tozalash</button>` : ""}
      </div>
      ${list.length ? `<div class="so-bar">${bulk ? `<label class="so-all"><input type="checkbox" id="clAll" ${sel.length && sel.length === list.length ? "checked" : ""}> ${sel.length ? `${sel.length} ta tanlandi` : "Hammasini belgilash"}</label>` : ""}
        ${sel.length ? `<button type="button" class="btn sm" data-cbulk="tag">🏷 Teg qo'shish</button>
          ${sel.some((c) => c.tags.length) ? `<button type="button" class="btn sm" data-cbulk="untag">Tegni olib tashlash</button>` : ""}
          <button type="button" class="btn sm btn-primary" data-cbulk="msg">📣 Xabar (${sel.filter((c) => c.convId).length})</button>
          <button type="button" class="btn sm" data-cbulk="xls">⬇ Excel (${sel.length})</button>
          <button type="button" class="btn sm danger" data-cbulk="del">${icon("trash", 14)} O'chirish</button>
          <button type="button" class="btn sm" data-cbulk="none">Bekor</button>`
        : `<span class="muted">${list.length} ta mijoz · ${fmtPrice(list.reduce((a, c) => a + c.wonTotal, 0))}</span>`}</div>` : ""}`;
    body.innerHTML = tools + (list.length ? `<div class="tbl-wrap flat"><table class="tbl crm-tbl">
      <thead><tr>${bulk ? "<th class=\"cl-ck\"></th>" : ""}<th>Mijoz</th><th>Teglar</th><th>Kelishuvlar</th><th>Sotib olgan</th><th>Oxirgi faollik</th><th></th></tr></thead>
      <tbody>${list.map((c) => `<tr data-client="${c.id}">
        ${bulk ? `<td class="cl-ck"><input type="checkbox" data-cpick aria-label="Belgilash" ${picked.has(c.id) ? "checked" : ""}></td>` : ""}
        <td><div class="ucell">${avatarHtml(c.name, "", "avatar sm")}<div><b translate="no">${esc(c.name)}</b><small>${esc(c.phone || "—")}${c.fromSite ? " · myshop.uz" : ""}</small></div></div></td>
        <td>${c.tags.map((t) => `<span class="crm-tag" translate="no">${esc(t)}</span>`).join(" ") || "—"}</td>
        <td>${c.deals}${c.openDeals ? ` <small class="muted">(${c.openDeals} ochiq)</small>` : ""}</td>
        <td>${c.wonTotal ? `<b>${fmtPrice(c.wonTotal)}</b><small class="muted"> · ${c.wonCount} marta</small>` : "—"}</td>
        <td>${timeAgo(c.updatedAt)}</td>
        <td class="acts">${c.phone ? `<a class="icon-btn sm" href="${telHref(c.phone)}" title="Qo'ng'iroq" aria-label="Qo'ng'iroq">${icon("phone", 16)}</a>` : ""}</td>
      </tr>`).join("")}</tbody></table></div>`
      : `<div class="empty"><div class="big">👥</div><p>${clFiltered() ? "Hech narsa topilmadi" : "Hali mijozlar yo'q. Xaridor chatda yozsa yoki qo'ng'iroq tugmasini bossa, shu yerda paydo bo'ladi."}</p></div>`);
    $(".cl-range", body).replaceChildren(rtRangeBar(cf.range, (r) => { cf.range = r; picked.clear(); drawClients(); },
      { keys: [["today", "Bugun"], ["7", "1 hafta"], ["30", "30 kun"]], datesFirst: true }));
  };
  /* the bulk buttons above the client list; true when the click was theirs */
  const clientsClick = (e) => {
    if (e.target.closest("[data-creset]")) {   // every filter back to the start, the search too
      const hadQ = q;
      cf = CF0(); tag = q = ""; picked.clear();
      $("#crmQ", box).value = "";
      hadQ ? reload() : draw();
      return true;
    }
    if (e.target.closest("[data-cpick], .cl-ck, .so-all, .cl-tools")) return true;
    const b = e.target.closest("[data-cbulk]");
    if (!b) return false;
    const act = b.dataset.cbulk, sel = shownClients().filter((c) => picked.has(c.id)), ids = sel.map((c) => c.id);
    const run = (payload, msg) => withBusy(b, async () => {
      try { await post("/api/crm/clients/bulk", { ids, ...payload }); toast(msg); picked.clear(); await load(); }
      catch (err) { toast(err.message); }
    });
    if (act === "none") { picked.clear(); drawClients(); }
    else if (act === "xls") location.href = `/api/crm/export?ids=${ids.join(",")}`;
    else if (act === "msg") broadcastForm({ key: "picked", label: tr("Tanlangan mijozlar"), reachable: sel.filter((c) => c.convId).length }, null, () => { picked.clear(); reload(); }, ids);
    else if (act === "del") { if (confirm(tr("{} ta mijoz va ularning kelishuvlari o'chirilsinmi?").replace("{}", ids.length))) run({ action: "delete" }, tr("O'chirildi")); }
    else askTag(act === "untag" ? [...new Set(sel.flatMap((c) => c.tags))] : null).then((t) => t && run({ action: act, tag: t }, tr("Saqlandi")));
    return true;
  };

  const draw = () => {
    drawKpis();
    drawFilters();
    $(".crm-q", box).style.display = ["segments", "report", "reviews"].includes(view) ? "none" : "";
    body.onclick = null;
    const extra = {   // sales.js
      segments: () => crmSegmentsView(body, seg, (s2) => { seg = s2; setQuery("s", seg); draw(); }),
      report: () => crmReportView(body, repDays, (d) => { repDays = d; setQuery("days", d === 30 ? "" : String(d)); draw(); }),
      reviews: () => crmReviewsView(body),
    }[view];
    if (extra) extra().catch((err) => { body.innerHTML = `<div class="form-error show">${esc(err.message)}</div>`; });
    else ({ board: drawBoard, tasks: drawTasks, clients: drawClients })[view]();
    $$("#crmView button", box).forEach((b) => b.classList.toggle("on", b.dataset.view === view));
  };
  const load = async () => {
    const [st] = await Promise.all([
      api("/api/crm/stats"),
      view === "board" ? api("/api/crm/board").then((r) => { deals = r.deals; team = r.team || []; deals.forEach((d) => { d.assignee = team.find((t) => t.id === d.assignedTo); }); }) : null,
      view === "tasks" ? api("/api/crm/tasks").then((r) => { tasks = r.tasks; dayEnd = r.dayEnd; }) : null,
      view === "clients" ? api("/api/crm/clients" + (q ? "?q=" + encodeURIComponent(q) : "")).then((r) => { clients = r; }) : null,
    ]);
    stats = st;
    if (view !== "board" && !deals.length) deals = (await api("/api/crm/board")).deals;   // the KPI «attention» count
    draw();
    refreshSellerBadge();
  };
  const reload = () => load().catch((err) => toast(err.message));
  await load();
  const openDeal = Number(params.get("deal"));
  if (openDeal) { setQuery("deal", ""); dealView(openDeal, reload); }

  $("#crmView", box).addEventListener("click", (e) => {
    const b = e.target.closest("[data-view]");
    if (!b || b.dataset.view === view) return;
    view = b.dataset.view;
    setQuery("view", view === "board" ? "" : view);
    setQuery("s", ""); setQuery("days", ""); seg = ""; repDays = 30;
    reload();
  });
  $("#crmKpis", box).addEventListener("click", (e) => {
    const b = e.target.closest("[data-go]");
    if (!b) return;
    const g = b.dataset.go;
    if (g === "tasks") view = "tasks";
    else { view = "board"; filter = g === "attention" ? "attention" : ""; setQuery("f", filter); }
    setQuery("view", view === "board" ? "" : view);
    reload();
  });
  $("#crmFilters", box).addEventListener("click", (e) => {
    const b = e.target.closest("[data-f]");
    if (b) { filter = b.dataset.f; setQuery("f", filter); return draw(); }
    const t = e.target.closest("[data-tag]");
    if (t) { tag = t.dataset.tag; picked.clear(); draw(); }
  });
  let tmr;
  $("#crmQ", box).addEventListener("input", (e) => {
    q = e.target.value.trim().toLowerCase();
    clearTimeout(tmr);
    tmr = setTimeout(() => (view === "clients" ? reload() : draw()), view === "clients" ? 300 : 0);
  });
  $("#crmNewDeal").addEventListener("click", () => newDealDrawer(reload));
  $("#crmSettings")?.addEventListener("click", () => crmSettings(reload));
  $("#crmNewClient").addEventListener("click", () => clientDrawer(null, reload));
  body.addEventListener("click", (e) => {
    if (["segments", "report", "reviews"].includes(view)) return;   // these views handle their own clicks (sales.js)
    if (e.target.closest("a[href^='tel:'], a[data-link]")) return;
    if (crmTaskClick(e, reload)) return;
    const ms = e.target.closest("[data-mstage]");
    if (ms) { mStage = ms.dataset.mstage; localStorage.setItem("crmStage", mStage); return drawBoard(); }
    if (e.target.closest("[data-quick]")) return quickAdd(e.target.closest(".kb-col"), reload);
    const card = e.target.closest("[data-deal]");
    if (card) return dealView(Number(card.dataset.deal), reload);
    if (view === "clients" && clientsClick(e)) return;
    const row = e.target.closest("[data-client]");
    if (row) clientDrawer(Number(row.dataset.client), reload);
  });
  body.addEventListener("change", (e) => {
    if (view !== "clients") return;
    const f = e.target.dataset.cf;
    if (f) { cf[f] = e.target.value; picked.clear(); return drawClients(); }
    if (e.target.id === "clAll") { picked.clear(); if (e.target.checked) shownClients().forEach((c) => picked.add(c.id)); return drawClients(); }
    if (e.target.matches("[data-cpick]")) {
      const id = Number(e.target.closest("[data-client]").dataset.client);
      if (e.target.checked) picked.add(id); else picked.delete(id);
      drawClients();
    }
  });

  /* drag & drop between the columns (and onto «Sotildi» / «Bekor qilindi» below) */
  body.addEventListener("dragstart", (e) => {
    const card = e.target.closest("[data-deal]");
    if (!card) return;
    e.dataTransfer.setData("text/plain", card.dataset.deal);
    e.dataTransfer.effectAllowed = "move";
    card.classList.add("dragging");
    body.classList.add("dragging-on");
  });
  body.addEventListener("dragend", () => { body.classList.remove("dragging-on"); $$(".dragging, .drop", body).forEach((x) => x.classList.remove("dragging", "drop")); });
  body.addEventListener("dragover", (e) => {
    const col = e.target.closest("[data-stage]");
    if (!col) return;
    e.preventDefault();
    $$(".drop", body).forEach((x) => x !== col && x.classList.remove("drop"));
    col.classList.add("drop");
  });
  body.addEventListener("drop", async (e) => {
    const col = e.target.closest("[data-stage]");
    if (!col) return;
    e.preventDefault();
    const d = deals.find((x) => x.id === Number(e.dataTransfer.getData("text/plain")));
    if (!d || d.stage === col.dataset.stage) return drawBoard();
    await moveStage(d, col.dataset.stage, (nd) => { Object.assign(d, nd); draw(); refreshSellerBadge(); api("/api/crm/stats").then((s) => { stats = s; drawKpis(); }); });
    drawBoard();
  });
}

/* stage change; «Bekor qilindi» asks for the reason. Returns true when saved */
async function moveStage(d, stage, done) {
  let lostReason = "", returnReason = "";
  if (stage === "lost") {
    lostReason = await askLostReason();
    if (!lostReason) return false;
  }
  if (stage === "returned") {
    returnReason = await askLostReason(CRM_RETURN, "Nega qaytarildi?", "Vozvrat");
    if (!returnReason) return false;
  }
  try {
    const nd = await api(`/api/crm/deals/${d.id}`, { method: "PUT", body: JSON.stringify({ stage, lostReason, returnReason }) });
    toast(nd.notified ? "Xaridorga chatda xabar yuborildi" : stage === "won" ? "🎉 Sotildi!" : CRM_STAGE[stage]);
    done?.(nd);
    return true;
  } catch (err) { toast(err.message); return false; }
}
function askLostReason(reasons = CRM_LOST, title = "Nega bekor bo'ldi?", okLabel = "Bekor qilish") {
  return new Promise((resolve) => {
    let out = "";
    const dlg = modal(`<form class="form" id="lrForm"><h2>${title}</h2>
      <p class="muted">Sababni belgilasangiz, qayerda sotuv yo'qotilayotganini statistikada ko'rasiz.</p>
      <div class="rp-list">${Object.entries(reasons).map(([k, l], i) => `<label class="rp-opt"><input type="radio" name="r" value="${k}" ${i ? "" : "checked"}><span><b>${l}</b></span></label>`).join("")}</div>
      <div class="modal-foot"><button type="button" class="btn" data-x>Orqaga</button><button class="btn danger">${okLabel}</button></div></form>`);
    const f = $("#lrForm", dlg);
    f.addEventListener("submit", (e) => { e.preventDefault(); out = f.r.value; dlg.close(); });
    dlg.addEventListener("close", () => resolve(out));
  });
}
/* a tag for the ticked clients: typed (to add) or one of theirs (to remove) */
function askTag(existing = null) {
  return new Promise((resolve) => {
    let out = "";
    const dlg = modal(`<form class="form" id="tgForm"><h2>${existing ? "Qaysi tegni olib tashlash?" : "Teg qo'shish"}</h2>
      ${existing ? `<div class="rp-list">${existing.map((t, i) => `<label class="rp-opt"><input type="radio" name="t" value="${esc(t)}" ${i ? "" : "checked"}><span><b translate="no">#${esc(t)}</b></span></label>`).join("")}</div>`
        : `<div class="field"><input name="t" maxlength="24" placeholder="doimiy, VIP, ulgurji" required></div>`}
      <div class="modal-foot"><button type="button" class="btn" data-x>Orqaga</button><button class="btn btn-primary">${existing ? "Olib tashlash" : "Qo'shish"}</button></div></form>`);
    const f = $("#tgForm", dlg);
    f.addEventListener("submit", (e) => { e.preventDefault(); out = (f.t.value || "").trim(); dlg.close(); });
    dlg.addEventListener("close", () => resolve(out));
  });
}

function dealCard(d) {
  const first = d.items[0];
  const what = first ? `<span translate="no">${esc(first.title)}</span>` + (d.items.length > 1 ? ` <small>+${d.items.length - 1}</small>` : "") : '<span class="muted">Mahsulot tanlanmagan</span>';
  const open = crmOpen(d);
  const t = d.nextTask, due = t && dueText(t.dueAt);
  const idle = daysIn(d.activityAt), inStage = daysIn(d.stageAt);
  const task = !open ? (d.stage === "lost" ? `<div class="kc-task muted">${CRM_LOST[d.lostReason] || "Bekor qilindi"}</div>`
    : d.stage === "returned" ? `<div class="kc-task muted">↩ ${CRM_RETURN[d.returnReason] || "Qaytarildi"}</div>` : "")
    : t ? `<div class="kc-task ${due.cls}" title="${esc(CRM_TASK[t.kind])}">${icon(CRM_TASK_IC[t.kind] || "clock", 14)} <span>${due.text}</span>${t.text ? ` · <span class="kc-tt">${esc(t.text)}</span>` : ""}</div>`
    : '<div class="kc-task none">⚠ Keyingi qadam yo\'q</div>';
  return `<article class="kc ${open && idle >= CRM_STALE ? "stale" : ""}" draggable="true" data-deal="${d.id}">
    <div class="kc-top"><b translate="no">${esc(d.client.name)}</b>${d.total ? `<span class="kc-sum">${fmtPrice(d.total)}</span>` : ""}</div>
    ${d.assignee && !d.assignee.owner ? `<small class="kc-who" translate="no">👤 ${esc(d.assignee.name)}</small>` : ""}
    <div class="kc-what">${what}</div>
    ${task}${CRM_PAY[d.payment] ? `<span class="dbar-pay ${CRM_PAY[d.payment][0]}">${CRM_PAY[d.payment][1]}</span>` : ""}
    <div class="kc-bot"><span class="crm-src src-${d.source}">${CRM_SOURCE[d.source] || d.source}</span>
      ${d.client.tags.slice(0, 2).map((x) => `<span class="crm-tag" translate="no">${esc(x)}</span>`).join("")}
      <small class="kc-age" title="Shu bosqichda">${open ? (inStage ? `${inStage} kun` : "bugun") : ""}${open && idle >= CRM_STALE ? " · qotib qolgan" : ""}</small>
      <span class="kc-acts">${d.client.phone ? `<a href="${telHref(d.client.phone)}" title="Qo'ng'iroq" aria-label="Qo'ng'iroq">${icon("phone", 15)}</a>` : ""}
        ${d.client.convId ? `<a href="/seller/chats?c=${d.client.convId}" data-link title="Chat" aria-label="Chat">${icon("chat", 15)}</a>` : ""}</span></div>
  </article>`;
}

function taskRow(t) {
  const d = t.deal, due = dueText(t.dueAt);
  return `<div class="tk ${t.doneAt ? "done" : ""}" data-task="${t.id}" data-deal="${t.dealId || ""}">
    <button type="button" class="tk-chk" data-tdone="${t.id}" aria-label="${t.doneAt ? "Qaytarish" : "Bajarildi"}" title="${t.doneAt ? "Qaytarish" : "Bajarildi"}">${t.doneAt ? "✓" : ""}</button>
    <span class="tk-ic">${icon(CRM_TASK_IC[t.kind] || "clock", 16)}</span>
    <div class="tk-main"><b><span>${CRM_TASK[t.kind] || "Vazifa"}</span>${t.text ? `: <span translate="no">${esc(t.text)}</span>` : ""}</b>
      ${d ? `<small><span translate="no">${esc(d.client.name)}</span>${d.items[0] ? ` · <span translate="no">${esc(d.items[0].title)}</span>` : ""}${d.total ? " · " + fmtPrice(d.total) : ""}</small>` : ""}</div>
    <span class="tk-due ${t.doneAt ? "" : due.cls}">${t.doneAt ? "Bajarildi" : due.text}</span>
    ${d?.client.phone && !t.doneAt ? `<a class="icon-btn sm" href="${telHref(d.client.phone)}" title="Qo'ng'iroq" aria-label="Qo'ng'iroq">${icon("phone", 16)}</a>` : ""}
  </div>`;
}
/* the check box of a task row: done / undo. Returns true when it handled the click */
function crmTaskClick(e, after) {
  const b = e.target.closest("[data-tdone]");
  if (b) {
    const done = !b.closest(".tk").classList.contains("done");
    api(`/api/crm/tasks/${b.dataset.tdone}`, { method: "PUT", body: JSON.stringify(done ? { done: true } : { undo: true }) })
      .then(() => { toast(done ? "Bajarildi ✓" : "Qaytarildi"); after?.(); refreshSellerBadge(); })
      .catch((err) => toast(err.message));
    return true;
  }
  const row = e.target.closest(".tk[data-deal]");
  if (row && row.dataset.deal && !e.target.closest("a")) { dealView(Number(row.dataset.deal), after); return true; }
  return false;
}

/* «+ Tezkor qo'shish» in the «Yangi» column: name + phone -> a deal with a call task in an hour */
function quickAdd(col, after) {
  if ($(".kb-qform", col)) return $(".kb-qform input", col).focus();
  const f = document.createElement("form");
  f.className = "kb-qform";
  f.innerHTML = `<input name="name" maxlength="80" placeholder="Mijoz ismi *" required>
    <input name="phone" inputmode="tel" placeholder="Telefon">
    <input name="what" maxlength="120" placeholder="Nima so'radi? (ixtiyoriy)">
    <div class="kb-qacts"><button type="button" class="btn sm" data-qx>Bekor</button><button class="btn sm btn-primary">Qo'shish</button></div>
    <div class="form-error"></div>`;
  $(".kb-quick", col).after(f);
  f.name.focus();
  f.querySelector("[data-qx]").addEventListener("click", () => f.remove());
  f.addEventListener("submit", (e) => {
    e.preventDefault();
    const payload = { client: { name: f.name.value.trim(), phone: f.phone.value.trim() }, source: "call",
      items: f.what.value.trim() ? [{ title: f.what.value.trim(), qty: 1, price: 0 }] : [],
      task: { kind: "call", text: "Qayta qo'ng'iroq qilish", dueAt: nowS() + 3600 } };
    withBusy(e.submitter, async () => {
      try { await post("/api/crm/deals", payload); toast("Qo'shildi"); after(); }
      catch (err) { formError(f, err.message); }
    });
  });
}

/* ---------- deal card: stage, next step, history, products */
async function dealView(id, onChange) {
  const dlg = modal(`<div class="drawer-body dv" id="dvBody"><div class="skeleton" style="height:300px;border-radius:16px"></div></div>`, { drawer: true });
  const body = $("#dvBody", dlg);
  const [items] = await Promise.all([api("/api/seller/items").catch(() => [])]);
  let deal, lines, editing = false, composer = "note", callRes = "", taskForm = false;
  try { deal = await api("/api/crm/deals/" + id); } catch (e) { body.innerHTML = `<div class="form-error show">${esc(e.message)}</div>`; return; }
  const changed = () => onChange?.();

  const render = () => {
    const c = deal.client, open = crmOpen(deal);
    lines = lines && editing ? lines : deal.items.map((i) => ({ ...i }));
    const si = CRM_OPEN.findIndex(([k]) => k === deal.stage);
    body.innerHTML = `
      <header class="dr-head">
        <h2><button type="button" class="link dv-client" data-open-client="${c.id}" translate="no">${esc(c.name)}</button></h2>
        <div class="dr-meta"><span class="crm-src src-${deal.source}">${CRM_SOURCE[deal.source] || deal.source}</span>
          <small>№ ${deal.id} · ${fmtDate(deal.createdAt)}</small>${CRM_PAY[deal.payment] ? `<span class="dbar-pay ${CRM_PAY[deal.payment][0]}">${CRM_PAY[deal.payment][1]}${deal.payment === "paid" ? ` · ${fmtPrice(deal.paidAmount)}` : ` · ${fmtPrice(deal.refundAmount)}`}</span>` : ""}${c.tags.map((t) => `<span class="crm-tag" translate="no">${esc(t)}</span>`).join("")}</div>
        <div class="dv-total">${fmtPrice(deal.total)}</div>
        ${deal.team?.length > 1 ? `<label class="dv-who">👤 Mas'ul: <select id="dvWho" ${whoLocked(deal) ? "disabled" : ""}>${[["", "— tanlanmagan"], ...whoOptions(deal).map((t) => [t.id, t.name + (t.owner ? " (ega)" : "")])]
          .map(([v, l]) => `<option value="${v}" ${String(v) === String(deal.assignedTo || "") ? "selected" : ""}>${esc(l)}</option>`).join("")}</select></label>` : ""}
      </header>
      <div class="dr-acts dv-contact">
        ${c.phone ? `<a class="btn sm" href="${telHref(c.phone)}">${icon("phone", 16)} ${esc(c.phone)}</a>` : `<button type="button" class="btn sm" data-open-client="${c.id}">${icon("phone", 16)} Telefon qo'shish</button>`}
        ${c.convId ? `<a class="btn sm" href="/seller/chats?c=${c.convId}" data-link data-close-modal>${icon("chat", 16)} Chat</a>` : ""}
      </div>
      <section class="dv-stages">
        <div class="dv-steps">${CRM_OPEN.map(([k, l], i) => `<button type="button" class="st-${k} ${i <= si ? "past" : ""} ${k === deal.stage ? "on" : ""}" data-stage="${k}">${l}</button>`).join("")}</div>
        <div class="dv-close">${deal.stage === "won" ? '<span class="dv-res won">✓ Sotildi</span> <button type="button" class="btn sm" data-stage="returned">↩ Vozvrat</button> <button type="button" class="btn sm" data-stage="agreed">Qayta ochish</button>'
          : deal.stage === "returned" ? `<span class="dv-res lost">↩ Qaytarildi: ${CRM_RETURN[deal.returnReason] || "—"}</span> <button type="button" class="btn sm" data-stage="won">Qayta ochish</button>`
          : deal.stage === "lost" ? `<span class="dv-res lost">✕ Bekor qilindi: ${CRM_LOST[deal.lostReason] || "—"}</span> <button type="button" class="btn sm" data-stage="talking">Qayta ochish</button>`
          : `<button type="button" class="btn sm won" data-stage="won">✓ Sotildi</button><button type="button" class="btn sm lost" data-stage="lost">✕ Bekor qilindi</button>`}</div>
        ${c.convId ? `<small class="dv-hint">💬 Bosqich o'zgarsa, xaridorga chatda xabar boradi</small>` : ""}
      </section>
      ${deal.delivery || ["shipping", "won"].includes(deal.stage) ? `<section class="dr-sec"><h3 class="dv-h">Yetkazib berish
        ${["shipping", "won"].includes(deal.stage) ? `<button type="button" class="btn sm" id="dvDlv">📝 ${deal.delivery ? "Tahrirlash" : "Qo'shish"}</button>` : ""}</h3>
        ${deal.delivery ? deliveryHtml(deal.delivery) : '<p class="muted">Kuryer xizmati va trek raqam hali kiritilmagan.</p>'}</section>` : ""}
      ${open ? `<section class="dr-sec dv-next ${deal.tasks.length ? "" : "empty"}">
        <h3>Keyingi qadam ${deal.tasks.length ? "" : '<span class="warn-t">⚠ belgilanmagan</span>'}</h3>
        ${deal.tasks.map((t) => { const due = dueText(t.dueAt); return `<div class="dv-task ${due.cls}" data-tid="${t.id}">
          <span class="tk-ic">${icon(CRM_TASK_IC[t.kind] || "clock", 16)}</span>
          <div><b><span>${CRM_TASK[t.kind]}</span>${t.text ? `: <span translate="no">${esc(t.text)}</span>` : ""}</b><small>${due.text}</small></div>
          <div class="dv-task-acts"><button type="button" class="btn sm btn-primary" data-tdo="done">✓ Bajarildi</button>
            <button type="button" class="icon-btn sm" data-tdo="tomorrow" title="Ertaga 10:00 ga ko'chirish" aria-label="Ertaga 10:00 ga ko'chirish">⏭</button>
            <button type="button" class="icon-btn sm" data-tdo="del" title="O'chirish" aria-label="O'chirish">${I.trash}</button></div></div>`; }).join("")}
        ${taskForm ? taskFormHtml() : `<button type="button" class="btn sm" id="dvAddTask">${icon("plus", 16)} ${deal.tasks.length ? "Yana vazifa" : "Vazifa qo'yish"}</button>`}
      </section>` : ""}
      <section class="dr-sec dv-compose">
        <div class="seg sm" id="dvMode"><button type="button" data-mode="note" class="${composer === "note" ? "on" : ""}">Izoh</button><button type="button" data-mode="call" class="${composer === "call" ? "on" : ""}">Qo'ng'iroq natijasi</button></div>
        ${composer === "call" ? `<div class="chips">${Object.entries(CRM_CALL).map(([k, l]) => `<button type="button" class="chip ${k === callRes ? "active" : ""}" data-res="${k}">${l}</button>`).join("")}</div>` : ""}
        <textarea id="dvText" rows="2" maxlength="2000" placeholder="${composer === "call" ? "Nima kelishildi? (ixtiyoriy)" : "Izoh yozing: nima gaplashildi, mijoz nimani xohlaydi…"}"></textarea>
        <button type="button" class="btn sm btn-primary" id="dvPost">Qo'shish</button>
      </section>
      <section class="dr-sec">
        <h3>Mahsulotlar va shartlar ${editing ? "" : `<button type="button" class="btn sm" id="dvEdit">${icon("edit", 14)} Tahrirlash</button>`}</h3>
        ${editing ? `<div id="dlLines">${linesHtml(lines)}</div>
          <div class="dl-add"><select id="dlPick"><option value="">+ Mahsulotlarimdan qo'shish</option>${pickOptions(items)}</select>
            <button type="button" class="btn sm" id="dlCustom">+ Boshqa</button></div>
          <div class="dr-total"><span>Jami</span><b id="dlTotal">${fmtPrice(linesTotal(lines))}</b></div>
          <div class="field"><label>Yetkazish sanasi</label><input type="date" id="dlDate" value="${esc(deal.deliveryDate || "")}"></div>
          <div class="field"><label>Shartlar</label><textarea id="dlNote" rows="3" maxlength="2000" placeholder="Manzil, to'lov usuli, kelishilgan shartlar…">${esc(deal.note || "")}</textarea></div>
          <div class="form-error" id="dlErr"></div>
          <div class="dr-acts"><button type="button" class="btn sm" id="dvCancel">Bekor</button><button type="button" class="btn sm btn-primary" id="dvSave">Saqlash</button></div>`
        : `${deal.items.length ? deal.items.map((l) => `<div class="dv-line">${sthumb(l.image)}<span translate="no">${esc(l.title)}</span><small>${l.qty} × ${fmtPrice(l.price)}</small></div>`).join("") : '<div class="muted">Mahsulot qo\'shilmagan</div>'}
          ${deal.deliveryDate ? `<div class="dv-kv"><span>Yetkazish</span><b>${fmtDay(deal.deliveryDate)}</b></div>` : ""}
          ${deal.note ? `<div class="dv-kv col"><span>Shartlar</span><p translate="no">${esc(deal.note)}</p></div>` : ""}`}
      </section>
      <section class="dv-feed"><h3>Tarix</h3>${crmFeedHtml(deal.timeline)}</section>
      <div class="dr-acts dl-foot"><button type="button" class="btn sm danger" id="dvDel">${icon("trash", 16)} Kelishuvni o'chirish</button></div>`;
  };

  const save = async (payload) => {
    deal = await api(`/api/crm/deals/${deal.id}`, { method: "PUT", body: JSON.stringify(payload) });
    render();
    changed();
  };
  render();

  body.addEventListener("change", async (e) => {   // who is responsible for the deal (a shop with a team)
    if (e.target.id !== "dvWho") return;
    try {
      deal = await api(`/api/crm/deals/${deal.id}/assign`, { method: "PUT", body: JSON.stringify({ userId: Number(e.target.value) || null }) });
      toast("Mas'ul belgilandi"); render(); changed();
    } catch (err) { toast(err.message); render(); }
  });
  body.addEventListener("click", async (e) => {
    const t = e.target;
    if (t.closest("[data-close-modal]")) return dlg.close();
    const oc = t.closest("[data-open-client]");
    if (oc) { dlg.close(); return clientDrawer(Number(oc.dataset.openClient), onChange); }
    if (t.closest("#dvDlv")) {
      return editDelivery(deal, async () => { deal = await api("/api/crm/deals/" + id); render(); changed(); });
    }
    const st = t.closest("[data-stage]");
    if (st && st.dataset.stage !== deal.stage) {
      return moveStage(deal, st.dataset.stage, (nd) => {
        deal = nd; render(); changed();
        if (crmOpen(nd) && !nd.tasks.length) { taskForm = true; render(); }   // keep a next step
      });
    }
    const td = t.closest("[data-tdo]");
    if (td) {
      const tid = td.closest("[data-tid]").dataset.tid, a = td.dataset.tdo;
      try {
        if (a === "done") { await api(`/api/crm/tasks/${tid}`, { method: "PUT", body: JSON.stringify({ done: true }) }); toast("Bajarildi ✓"); }
        else if (a === "tomorrow") { const d = new Date(); d.setDate(d.getDate() + 1); d.setHours(10, 0, 0, 0); await api(`/api/crm/tasks/${tid}`, { method: "PUT", body: JSON.stringify({ dueAt: d.getTime() / 1000 }) }); }
        else if (confirm(tr("Vazifa o'chirilsinmi?"))) await api(`/api/crm/tasks/${tid}`, { method: "DELETE" });
        else return;
        deal = await api("/api/crm/deals/" + deal.id);
        if (a === "done" && !deal.tasks.length) taskForm = true;   // Pipedrive: done -> plan the next one
        render(); changed(); refreshSellerBadge();
      } catch (err) { toast(err.message); }
      return;
    }
    if (t.closest("#dvAddTask")) { taskForm = true; render(); return $("#tfText", body)?.focus(); }
    if (t.closest("#tfCancel")) { taskForm = false; return render(); }
    const kind = t.closest("[data-tk]");
    if (kind) { $$("[data-tk]", body).forEach((x) => x.classList.toggle("active", x === kind)); return; }
    const pre = t.closest("[data-due]");
    if (pre) { $("#tfDue", body).value = toLocalInput(Number(pre.dataset.due)); $$("[data-due]", body).forEach((x) => x.classList.toggle("active", x === pre)); return; }
    if (t.closest("#tfSave")) {
      const due = $("#tfDue", body).value;
      if (!due) return toast(tr("Vazifa vaqtini tanlang"));
      return withBusy(t.closest("#tfSave"), async () => {
        try {
          await post("/api/crm/tasks", { dealId: deal.id, kind: $("[data-tk].active", body)?.dataset.tk || "call", text: $("#tfText", body).value.trim(), dueAt: fromLocalInput(due) });
          taskForm = false;
          deal = await api("/api/crm/deals/" + deal.id); render(); changed(); toast("Vazifa qo'yildi");
        } catch (err) { toast(err.message); }
      });
    }
    const md = t.closest("[data-mode]");
    if (md) { composer = md.dataset.mode; callRes = ""; return render(); }
    const rs = t.closest("[data-res]");
    if (rs) { callRes = rs.dataset.res; $$("[data-res]", body).forEach((x) => x.classList.toggle("active", x === rs)); return; }
    if (t.closest("#dvPost")) {
      const text = $("#dvText", body).value.trim();
      return withBusy(t.closest("#dvPost"), async () => {
        try {
          deal = await post(`/api/crm/deals/${deal.id}/events`, { kind: composer, text, result: callRes });
          callRes = ""; render(); changed();
          if (composer === "call" && !deal.tasks.length && crmOpen(deal)) { taskForm = true; render(); }
        } catch (err) { toast(err.message); }
      });
    }
    if (t.closest("#dvEdit")) { editing = true; lines = deal.items.map((i) => ({ ...i })); return render(); }
    if (t.closest("#dvCancel")) { editing = false; return render(); }
    if (t.closest("#dlCustom")) { lines.push({ itemId: null, title: "", qty: 1, price: 0, image: "" }); redraw(); return $$(".dl-title", body).at(-1)?.focus(); }
    const l = lineOf(t);
    if (l && t.closest("[data-drm]")) { lines.splice(lines.indexOf(l), 1); return redraw(); }
    const qb = t.closest("[data-dq]");
    if (l && qb) { l.qty = Math.max(1, l.qty + Number(qb.dataset.dq)); return redraw(); }
    if (t.closest("#dvSave")) {
      return withBusy(t.closest("#dvSave"), async () => {
        try {
          editing = false;
          await save({ items: lines.map(({ itemId, variantId, title, qty, price }) => ({ itemId, variantId, title, qty, price })), deliveryDate: $("#dlDate", body).value, note: $("#dlNote", body).value.trim() });
          toast("Saqlandi");
        } catch (err) { editing = true; const x = $("#dlErr", body); if (x) { x.textContent = err.message; x.classList.add("show"); } }
      });
    }
    if (t.closest("#dvDel")) {
      if (!confirm(tr("Kelishuv o'chirilsinmi? Tarixi ham o'chadi."))) return;
      try { await api(`/api/crm/deals/${deal.id}`, { method: "DELETE" }); dlg.close(); toast("O'chirildi"); changed(); }
      catch (err) { toast(err.message); }
    }
  });
  const lineOf = (el) => lines?.[Number(el.closest?.("[data-i]")?.dataset.i)];
  const redraw = () => { $("#dlLines", body).innerHTML = linesHtml(lines); $("#dlTotal", body).textContent = fmtPrice(linesTotal(lines)); };
  body.addEventListener("change", (e) => {
    if (e.target.id === "dlPick") {
      pickLine(items, lines, e.target.value);
      e.target.value = "";
      return redraw();
    }
    if (e.target.dataset.f === "price" || e.target.dataset.f === "qty") redraw();
  });
  body.addEventListener("input", (e) => {
    const l = lineOf(e.target);
    if (!l) return;
    const f = e.target.dataset.f;
    if (f === "title") l.title = e.target.value;
    if (f === "qty") l.qty = Math.max(1, parseInt(e.target.value.replace(/\D/g, "")) || 1);
    if (f === "price") l.price = parseInt(e.target.value.replace(/\D/g, "")) || 0;
    $("#dlTotal", body).textContent = fmtPrice(linesTotal(lines));
  });
}

function taskFormHtml(kind = "call") {
  return `<div class="dv-tform">
    <div class="chips">${Object.entries(CRM_TASK).map(([k, l]) => `<button type="button" class="chip ${k === kind ? "active" : ""}" data-tk="${k}">${icon(CRM_TASK_IC[k], 14)} ${l}</button>`).join("")}</div>
    <input id="tfText" maxlength="300" placeholder="Nima qilish kerak? Masalan: narxni aytish, manzilni aniqlash">
    <div class="chips">${duePresets().map(([l, ts]) => `<button type="button" class="chip" data-due="${ts}">${l}</button>`).join("")}</div>
    <input type="datetime-local" id="tfDue">
    <div class="dr-acts"><button type="button" class="btn sm" id="tfCancel">Bekor</button><button type="button" class="btn sm btn-primary" id="tfSave">Vazifa qo'yish</button></div>
  </div>`;
}

/* product picker of a deal: a product with variants is picked by variant, so the sold one leaves the stock */
const activeVariants = (it) => (it.variants || []).filter((v) => v.active);
const pickOptions = (items) => items.map((it) => activeVariants(it).length
  ? `<optgroup label="${esc(it.title)}">${activeVariants(it).map((v) => `<option value="${it.id}:${v.id}">${esc(it.title)} (${esc(v.values.join(", "))}) — ${fmtPrice(v.price)}</option>`).join("")}</optgroup>`
  : `<option value="${it.id}">${esc(it.title)} — ${fmtPrice(it.price)}</option>`).join("");
function pickLine(items, lines, value) {
  const [iid, vid] = String(value).split(":").map(Number);
  const it = items.find((x) => x.id === iid);
  if (!it) return;
  const v = vid ? it.variants.find((x) => x.id === vid) : null;
  const same = lines.find((x) => x.itemId === it.id && (x.variantId || null) === (v?.id || null));
  if (same) same.qty++;
  else lines.push({ itemId: it.id, variantId: v?.id || null, title: v ? `${it.title} (${v.values.join(", ")})` : it.title, qty: 1, price: v ? v.price : it.price, image: it.images[0] || "" });
}
const linesTotal = (lines) => lines.reduce((a, l) => a + l.qty * (l.price || 0), 0);
function linesHtml(lines) {
  return lines.length ? lines.map((l, i) => `<div class="dl-line" data-i="${i}">
      ${sthumb(l.image)}
      <input class="dl-title" data-f="title" value="${esc(l.title)}" maxlength="120" placeholder="Mahsulot nomi" ${l.itemId ? "readonly" : ""}>
      <div class="qty sm"><button type="button" data-dq="-1">−</button><input data-f="qty" value="${l.qty}" inputmode="numeric"><button type="button" data-dq="1">+</button></div>
      <input class="dl-price" data-f="price" value="${l.price ? fmtMoney(l.price) : ""}" inputmode="numeric" placeholder="Narx">
      <button type="button" class="icon-btn" data-drm title="Olib tashlash" aria-label="Olib tashlash">${I.trash}</button>
    </div>`).join("") : '<div class="muted">Mahsulot qo\'shilmagan</div>';
}

const EVENT_IC = { created: "✨", lead: "📩", offer: "🛍", stage: "➜", note: "📝", call: "📞", task: "✅", payment: "💳", delivery: "🚚", receipt: "🧾", review: "⭐", assign: "👤" };
function crmFeedHtml(list) {
  if (!list.length) return '<p class="muted">Hali hech narsa yo\'q</p>';
  return `<ol class="feed">${list.map((e) => {
    const d = e.data || {};
    let what = "";
    if (e.kind === "created") what = `<b>Kelishuv ochildi</b>${d.source ? ` · ${CRM_SOURCE[d.source] || d.source}` : ""}${e.text ? ` · <span translate="no">${esc(e.text)}</span>` : ""}`;
    else if (e.kind === "lead") what = `<b>Yana murojaat qildi</b> · <span translate="no">${esc(e.text)}</span>`;
    else if (e.kind === "offer") what = `<b>Chatda taklif yubordi</b> · <span translate="no">${esc(e.text)}</span>${d.price ? ` · ${d.qty} × ${fmtPrice(d.price)}` : ""}`;
    else if (e.kind === "stage") what = `<b>${CRM_STAGE[d.old] || d.old} → ${CRM_STAGE[d.new] || d.new}</b>${d.reason ? ` · ${(d.new === "returned" ? CRM_RETURN : CRM_LOST)[d.reason] || d.reason}` : ""}`;
    else if (e.kind === "payment") what = `<b>${d.status === "refunded" ? "Pul qaytarildi" : "To'lov tasdiqlandi"}</b> · ${fmtPrice(d.amount)}`;
    else if (e.kind === "delivery") what = `<b>Kuryer ma'lumoti</b>${[d.service, d.tracking].filter(Boolean).map((x) => ` · <span translate="no">${esc(x)}</span>`).join("")}${d.fee ? ` · ${fmtPrice(d.fee)}` : ""}`;
    else if (e.kind === "assign") what = e.text ? `<b>Mas'ul: <span translate="no">${esc(e.text)}</span></b>` : "<b>Mas'ul olib tashlandi</b>";
    else if (e.kind === "receipt") what = `<b>Xaridor to'lov chekini yubordi</b>${d.amount ? ` · ${fmtPrice(d.amount)}` : ""}<img class="fe-img" src="${esc(d.image)}" data-full="${esc(d.image)}" alt="" loading="lazy">`;
    else if (e.kind === "review") what = `<b>Xaridor baho qo'ydi</b> ${starsHtml(d.rating)}${e.text ? `<p translate="no">${esc(e.text)}</p>` : ""}`;
    else if (e.kind === "call") what = `<b>Qo'ng'iroq: ${CRM_CALL[d.result] || ""}</b>${e.text ? `<p translate="no">${esc(e.text)}</p>` : ""}`;
    else if (e.kind === "task") what = `<b>Bajarildi: ${CRM_TASK[d.tkind] || ""}</b>${d.task ? ` · <span translate="no">${esc(d.task)}</span>` : ""}${e.text ? `<p translate="no">${esc(e.text)}</p>` : ""}`;
    else what = `<p translate="no">${esc(e.text)}</p>`;
    return `<li class="fe-${e.kind}"><span class="fe-ic">${EVENT_IC[e.kind] || "•"}</span><div>${what}<small>${fmtDate(e.createdAt)}${d.by ? ` · <span translate="no">${esc(d.by)}</span>` : ""}</small></div></li>`;
  }).join("")}</ol>`;
}

/* ---------- a new deal: client (existing or new), products, the first step.
   preset.order: «Buyurtma qabul qilish» — the deal starts at «Kelishildi», the number (#id) is given automatically */
async function newDealDrawer(onChange, preset = {}) {
  const order = !!preset.order;
  const dlg = modal(`<div class="drawer-body" id="ndBody"><div class="skeleton" style="height:300px;border-radius:16px"></div></div>`, { drawer: true });
  const body = $("#ndBody", dlg);
  const [items, clients] = await Promise.all([api("/api/seller/items").catch(() => []), preset.clientId ? [] : api("/api/crm/clients").catch(() => [])]);
  let lines = [];
  body.innerHTML = `
    <header class="dr-head"><h2>${order ? "✅ Buyurtma qabul qilish" : "Yangi kelishuv"}</h2>
      ${order ? `<div class="dr-meta"><span class="nd-num">${icon("orders", 14)} ${tr("Buyurtma raqami avtomatik beriladi")}</span></div>` : ""}</header>
    <section class="dr-sec"><h3>Mijoz</h3>
      ${preset.clientId ? `<div class="dl-client"><b translate="no">${esc(preset.clientName || "")}</b></div>`
        : `<div class="field"><select id="ndClient"><option value="">+ Yangi mijoz</option>${clients.map((c) => `<option value="${c.id}">${esc(c.name)}${c.phone ? " · " + esc(c.phone) : ""}</option>`).join("")}</select></div>
        <div class="row2" id="ndNew"><div class="field"><label>Ism *</label><input id="ndName" maxlength="80" placeholder="Mijoz ismi"></div>
          <div class="field"><label>Telefon</label><input id="ndPhone" inputmode="tel" placeholder="+998 90 123 45 67"></div></div>`}
      <div class="field"><label>Qayerdan keldi</label><select id="ndSrc">${Object.entries(CRM_SOURCE).filter(([k]) => k !== "chat").map(([k, l]) => `<option value="${k}" ${k === (order ? "manual" : "call") ? "selected" : ""}>${l}</option>`).join("")}</select></div>
    </section>
    <section class="dr-sec"><h3>Mahsulotlar</h3>
      <div id="dlLines">${linesHtml(lines)}</div>
      <div class="dl-add"><select id="dlPick"><option value="">+ Mahsulotlarimdan qo'shish</option>${pickOptions(items)}</select>
        <button type="button" class="btn sm" id="dlCustom">+ Boshqa</button></div>
      <div class="dr-total"><span>Jami</span><b id="dlTotal">${fmtPrice(0)}</b></div>
    </section>
    ${order ? `<section class="dr-sec"><h3>Yetkazish</h3>
      <div class="row2"><div class="field"><label>Yetkazish sanasi</label><input type="date" id="ndDate"></div>
        <div class="field"><label>Izoh</label><input id="ndNote" maxlength="300" placeholder="Manzil, rang, qachon qo'ng'iroq qilish…"></div></div>
      <p class="muted">Xaridor saytda chat orqali yozgan bo'lsa, unga «Buyurtma qabul qilindi» xabari boradi.</p></section>`
    : `<section class="dr-sec"><h3>Birinchi qadam</h3>${taskFormHtml().replace('<div class="dr-acts"><button type="button" class="btn sm" id="tfCancel">Bekor</button><button type="button" class="btn sm btn-primary" id="tfSave">Vazifa qo\'yish</button></div>', "")}</section>`}
    <div class="form-error" id="ndErr"></div>
    <div class="dr-acts dl-foot"><button type="button" class="btn" data-x>Bekor qilish</button><button type="button" class="btn btn-primary" id="ndSave">${order ? "✅ Buyurtmani qabul qilish" : "Kelishuvni ochish"}</button></div>`;
  const first = duePresets()[0];
  if (!order) {
    $("#tfDue", body).value = toLocalInput(first[1]);
    $(`[data-due="${first[1]}"]`, body)?.classList.add("active");
  }
  const redraw = () => { $("#dlLines", body).innerHTML = linesHtml(lines); $("#dlTotal", body).textContent = fmtPrice(linesTotal(lines)); };
  const lineOf = (el) => lines[Number(el.closest?.("[data-i]")?.dataset.i)];
  $("#ndClient", body)?.addEventListener("change", (e) => { $("#ndNew", body).hidden = !!e.target.value; });
  body.addEventListener("change", (e) => {
    if (e.target.id === "dlPick") {
      pickLine(items, lines, e.target.value);
      e.target.value = "";
      redraw();
    }
  });
  body.addEventListener("input", (e) => {
    const l = lineOf(e.target);
    if (!l) return;
    const f = e.target.dataset.f;
    if (f === "title") l.title = e.target.value;
    if (f === "qty") l.qty = Math.max(1, parseInt(e.target.value.replace(/\D/g, "")) || 1);
    if (f === "price") l.price = parseInt(e.target.value.replace(/\D/g, "")) || 0;
    $("#dlTotal", body).textContent = fmtPrice(linesTotal(lines));
  });
  body.addEventListener("click", (e) => {
    const t = e.target;
    if (t.closest("[data-x]")) return dlg.close();
    if (t.closest("#dlCustom")) { lines.push({ itemId: null, title: "", qty: 1, price: 0, image: "" }); redraw(); return $$(".dl-title", body).at(-1)?.focus(); }
    const l = lineOf(t);
    if (l && t.closest("[data-drm]")) { lines.splice(lines.indexOf(l), 1); return redraw(); }
    const qb = t.closest("[data-dq]");
    if (l && qb) { l.qty = Math.max(1, l.qty + Number(qb.dataset.dq)); return redraw(); }
    const kind = t.closest("[data-tk]");
    if (kind) return $$("[data-tk]", body).forEach((x) => x.classList.toggle("active", x === kind));
    const pre = t.closest("[data-due]");
    if (pre) { $("#tfDue", body).value = toLocalInput(Number(pre.dataset.due)); return $$("[data-due]", body).forEach((x) => x.classList.toggle("active", x === pre)); }
    if (t.closest("#ndSave")) {
      const payload = { items: lines.map(({ itemId, variantId, title, qty, price }) => ({ itemId, variantId, title, qty, price })), source: $("#ndSrc", body).value };
      const fail = (msg) => { const x = $("#ndErr", body); x.textContent = tr(msg); x.classList.add("show"); };
      if (order) {
        if (!payload.items.some((i) => i.itemId || i.title.trim())) return fail("Kamida bitta mahsulot qo'shing");
        Object.assign(payload, { stage: "agreed", deliveryDate: $("#ndDate", body).value, note: $("#ndNote", body).value.trim() });
      }
      const due = !order && $("#tfDue", body).value;
      if (due) payload.task = { kind: $("[data-tk].active", body)?.dataset.tk || "call", text: $("#tfText", body).value.trim(), dueAt: fromLocalInput(due) };
      if (preset.clientId) payload.clientId = preset.clientId;
      else if ($("#ndClient", body).value) payload.clientId = Number($("#ndClient", body).value);
      else payload.client = { name: $("#ndName", body).value.trim(), phone: $("#ndPhone", body).value.trim() };
      withBusy(t.closest("#ndSave"), async () => {
        try {
          const d = await post("/api/crm/deals", payload);
          dlg.close();
          toast(order ? `${tr("Buyurtma #{} qabul qilindi").replace("{}", d.id)}${d.notified ? " · " + tr("xaridorga chatda xabar bordi") : ""}` : "Kelishuv ochildi");
          onChange?.();
          dealView(d.id, onChange);
        }
        catch (err) { const x = $("#ndErr", body); x.textContent = err.message; x.classList.add("show"); }
      });
    }
  });
}

/* ---------- client card */
async function clientDrawer(id, onChange) {
  const d = modal(`<div class="drawer-body" id="clBody"><div class="skeleton" style="height:300px;border-radius:16px"></div></div>`, { drawer: true });
  const body = $("#clBody", d);
  let c = null, edit = !id;
  if (id) {
    try { c = await api("/api/crm/clients/" + id); } catch (e) { body.innerHTML = `<div class="form-error show">${esc(e.message)}</div>`; return; }
  }
  const render = () => {
    body.innerHTML = `
      <header class="dr-head">
        <h2>${c ? `<span translate="no">${esc(c.name)}</span>` : "Yangi mijoz"}</h2>
        ${c ? `<div class="dr-meta">${c.fromSite ? '<span class="crm-src src-chat">myshop.uz</span>' : ""}<small>Mijoz: ${fmtDate(c.createdAt).split(",")[0]} dan</small>
          ${c.tags.map((t) => `<span class="crm-tag" translate="no">${esc(t)}</span>`).join("")}</div>` : ""}
      </header>
      ${c ? `<div class="cl-kpis"><div><small>Sotib olgan</small><b>${fmtPrice(c.wonTotal)}</b></div><div><small>Xaridlar</small><b>${c.wonCount}</b></div><div><small>Ochiq</small><b>${c.openDeals}</b></div></div>
        <div class="dr-acts">
        ${c.phone ? `<a class="btn sm" href="${telHref(c.phone)}">${icon("phone", 16)} ${esc(c.phone)}</a>` : ""}
        ${c.convId ? `<a class="btn sm" href="/seller/chats?c=${c.convId}" data-link data-close-modal>${icon("chat", 16)} Chat</a>` : ""}
        <button type="button" class="btn sm btn-primary" id="clOrder">✅ Buyurtma qabul qilish</button>
        <button type="button" class="btn sm" id="clNewDeal">${icon("plus", 16)} Yangi kelishuv</button>
        ${edit ? "" : `<button type="button" class="btn sm" id="clEdit">${icon("edit", 14)} Tahrirlash</button>`}
      </div>` : ""}
      ${edit ? `<form class="dr-sec form" id="clForm">
        <div class="row2">
          <div class="field"><label>Ism *</label><input name="name" maxlength="80" value="${esc(c?.name || "")}" required></div>
          <div class="field"><label>Telefon</label><input name="phone" inputmode="tel" value="${esc(c?.phone || "")}" placeholder="+998 90 123 45 67"></div>
        </div>
        <div class="field"><label>Manzil</label><input name="address" maxlength="200" value="${esc(c?.address || "")}" placeholder="Shahar, tuman, ko'cha"></div>
        <div class="field"><label>Teglar</label><input name="tags" maxlength="200" value="${esc((c?.tags || []).join(", "))}" placeholder="doimiy, VIP, ulgurji"><div class="hint">Vergul bilan ajrating</div></div>
        <div class="field"><label>Izoh</label><textarea name="note" rows="3" maxlength="2000" placeholder="O'lchami, afzal ko'rgan rangi, qachon qo'ng'iroq qilish…">${esc(c?.note || "")}</textarea></div>
        <div class="form-error"></div>
        <div class="dr-acts">${c ? `<button type="button" class="btn sm" id="clCancel">Bekor</button>` : ""}<button class="btn btn-primary">Saqlash</button></div>
      </form>` : `${c.address || c.note ? `<section class="dr-sec">${c.address ? `<div class="dv-kv"><span>Manzil</span><b translate="no">${esc(c.address)}</b></div>` : ""}
          ${c.note ? `<div class="dv-kv col"><span>Izoh</span><p translate="no">${esc(c.note)}</p></div>` : ""}</section>` : ""}`}
      ${c ? `<section class="dr-sec">
        <h3>Kelishuvlar <span>${c.dealList.length} ta</span></h3>
        ${c.dealList.length ? c.dealList.map((x) => `<button type="button" class="cl-deal" data-deal="${x.id}">
            <span class="crm-pill st-${x.stage}">${CRM_STAGE[x.stage]}</span>
            <span class="cl-deal-t" translate="no">${esc(x.items.map((i) => i.title).join(", ") || "—")}</span>
            <b>${x.total ? fmtPrice(x.total) : ""}</b><small>${fmtDate(x.createdAt).split(",")[0]}</small></button>`).join("")
          : '<div class="muted">Hali kelishuv yo\'q</div>'}
      </section>
      ${c.posSales.length ? `<section class="dr-sec">
        <h3>Kassadan xaridlar <span>${c.posSales.length} ta</span></h3>
        ${c.posDebt ? `<a class="notice warn" href="/seller/pos?v=debts" data-link data-close-modal>${icon("money", 16)} Nasiya qarzi: <b>${fmtPrice(c.posDebt)}</b></a>` : ""}
        ${c.posSales.map((x) => `<div class="cl-deal">
            <span class="crm-pill ${x.kind === "return" ? "st-returned" : "st-won"}">${x.kind === "return" ? "Qaytarish" : "Chek"} #${x.number}</span>
            <span class="cl-deal-t">${x.debt > 0 && x.kind === "sale" ? `Nasiya: ${fmtPrice(x.debt)}` : ""}</span>
            <b>${fmtPrice(x.total)}</b><small>${fmtDate(x.createdAt).split(",")[0]}</small></div>`).join("")}
      </section>` : ""}
      <section class="dv-feed"><h3>Tarix</h3>${crmFeedHtml(c.timeline || [])}</section>
      <div class="dr-acts dl-foot"><button type="button" class="btn sm danger" id="clDel">${icon("trash", 16)} Mijozni o'chirish</button></div>` : ""}`;
    const f = $("#clForm", body);
    f?.addEventListener("submit", (e) => {
      e.preventDefault();
      const data = { name: f.name.value.trim(), phone: f.phone.value.trim(), address: f.address.value.trim(), note: f.note.value.trim(),
                     tags: f.tags.value.split(",").map((x) => x.trim()).filter(Boolean) };
      withBusy(f.querySelector("button.btn-primary"), async () => {
        try {
          c = c ? await api(`/api/crm/clients/${c.id}`, { method: "PUT", body: JSON.stringify(data) }) : await post("/api/crm/clients", data);
          edit = false; toast("Saqlandi"); render(); onChange?.();
        } catch (x) { formError(f, x.message); }
      });
    });
  };
  render();
  body.addEventListener("click", async (e) => {
    const t = e.target;
    if (t.closest("[data-close-modal]")) return d.close();
    if (t.closest("#clEdit")) { edit = true; return render(); }
    if (t.closest("#clCancel")) { edit = false; return render(); }
    if (t.closest("#clNewDeal")) { d.close(); return newDealDrawer(onChange, { clientId: c.id, clientName: c.name }); }
    if (t.closest("#clOrder")) { d.close(); return newDealDrawer(onChange, { clientId: c.id, clientName: c.name, order: true }); }
    if (t.closest("#clDel")) {
      if (!confirm(tr("Mijoz va uning barcha kelishuvlari o'chirilsinmi?"))) return;
      try { await api(`/api/crm/clients/${c.id}`, { method: "DELETE" }); d.close(); toast("O'chirildi"); onChange?.(); }
      catch (x) { toast(x.message); }
      return;
    }
    const b = t.closest("[data-deal]");
    if (b) { d.close(); dealView(Number(b.dataset.deal), onChange); }
  });
}

/* ================================================================ orders (classifieds mode): deals accepted in the chat */
const DEAL_STEPS = [["agreed", "Qabul qilindi"], ["shipping", "Yo'lda"], ["won", "Yetkazildi"]];
const DEAL_TABS = [["active", "Jarayonda"], ["won", "Yetkazilgan"], ["lost", "Bekor qilingan"], ["returned", "Qaytarilgan"], ["", "Hammasi"]];

function orderHistHtml(o, side) {
  if (!o.history.length) return "";
  return `<details class="dord-hist"><summary>Buyurtma tarixi</summary><ol class="feed">${o.history.map((h) => {
    const [ic, label] = h.key === "offer" ? ["🤝", side === "user" ? "Siz buyurtma taklifini yubordingiz" : "Xaridor taklif yubordi"] : CHAT_ACTION[h.key] || ["•", ""];
    return `<li><span class="fe-ic">${ic}</span><div><b>${label}</b>${h.amount ? ` · ${fmtPrice(h.amount)}` : ""}${h.reason ? ` · ${esc(h.reason)}` : ""}<small>${fmtDate(h.at)}</small></div></li>`;
  }).join("")}</ol></details>`;
}

function orderStepsHtml(o) {
  if (!["new", "talking", "agreed", "shipping", "won"].includes(o.stage)) return "";
  const at = DEAL_STEPS.findIndex(([k]) => k === o.stage);
  return `<div class="dord-steps">${DEAL_STEPS.map(([k, l], i) => `<span class="${i <= at ? "done" : ""} ${i === at ? "now" : ""}">${l}</span>`).join("")}</div>`;
}

function orderCardHtml(o, side) {
  const pay = CRM_PAY[o.payment];
  const head = side === "user"
    ? `<a class="order-shop" href="/s/${esc(o.shop.slug)}" data-link translate="no">${esc(o.shop.name)}</a>`
    : `<button type="button" class="link order-shop" data-open-client="${o.client.id}" translate="no">${esc(o.client.name)}</button>
       ${o.client.phone ? `<a class="muted" href="${telHref(o.client.phone)}">${esc(o.client.phone)}</a>` : ""}`;
  return `<article class="order fsec dord" id="d${o.id}" data-oid="${o.id}">
    <header class="order-head">
      <div>${side === "shop" ? `<input type="checkbox" class="so-pick" data-pick aria-label="Belgilash">` : ""}<b>Buyurtma #${o.id}</b> <span class="dbar-st st-${esc(o.stage)}">${esc(side === "user" ? o.buyerLabel : o.stageLabel)}</span>
        ${pay ? `<span class="dbar-pay ${pay[0]}">${pay[1]}</span>` : ""}<small>${fmtDate(o.orderedAt || o.createdAt)}</small></div>
      <div class="dord-who">${head}</div>
    </header>
    ${orderStepsHtml(o)}
    <div class="dord-items">${o.items.length ? o.items.map((i) => `<div class="dv-line">${sthumb(i.image)}
      ${i.itemId ? `<a href="/p/${i.itemId}" data-link translate="no">${esc(i.title)}</a>` : `<span translate="no">${esc(i.title)}</span>`}
      <small>${i.qty} × ${fmtPrice(i.price)}</small></div>`).join("") : '<div class="muted">Mahsulot qo\'shilmagan</div>'}</div>
    ${o.delivery ? deliveryHtml(o.delivery) : ""}
    ${o.stage === "returned" && o.returnReason ? `<div class="note">↩ Qaytarildi: ${esc(o.returnReason)}</div>` : ""}
    ${side === "shop" && o.stage === "lost" && o.lostReason ? `<div class="note">✕ Bekor qilindi: ${esc(o.lostReason)}</div>` : ""}
    ${o.payment === "refunded" ? `<div class="note">💸 Pul qaytarildi: ${fmtPrice(o.refundAmount)}</div>` : ""}
    <div class="order-foot">
      <div class="order-total">Jami: <b>${fmtPrice(o.total)}</b>${o.delivery?.fee && o.delivery.payer === "buyer" ? ` <small class="muted">+ yetkazish ${fmtPrice(o.delivery.fee)}</small>` : ""}${o.payment === "paid" && o.paidAmount !== o.total ? ` <small class="muted">· to'langan ${fmtPrice(o.paidAmount)}</small>` : ""}</div>
      ${side === "user"
        ? (o.convId ? `<a class="btn sm btn-primary" href="/chats?c=${o.convId}" data-link>${icon("chat", 16)} Sotuvchiga yozish</a>` : "")
        : `${o.nextActions.map((a) => `<button type="button" class="btn sm btn-primary" data-ostage="${a === "shipping" ? "shipping" : "won"}"><span>${CHAT_ACTION[a][0]}</span> <span>${CHAT_ACTION[a][2]}</span></button>`).join("")}
           ${["shipping", "won"].includes(o.stage) ? `<button type="button" class="btn sm" data-odlv>📝 <span>${o.delivery?.tracking ? "Kuryer" : "Trek raqam"}</span></button>` : ""}
           ${o.client.convId ? `<a class="btn sm" href="/seller/chats?c=${o.client.convId}" data-link>${icon("chat", 16)} Chat</a>` : ""}
           <button type="button" class="btn sm" data-oopen>Batafsil</button>`}
    </div>
    ${orderHistHtml(o, side)}
  </article>`;
}

/* buyer: /orders */
async function buyerDeals() {
  app.innerHTML = `<div class="page narrow"><h1>Buyurtmalarim</h1><div class="chips" id="bdTabs"></div><div id="ordersBody"><div class="skeleton" style="height:200px;border-radius:18px"></div></div></div>`;
  const list = await api("/api/my/deals").catch((e) => { toast(e.message); return []; });
  const body = $("#ordersBody");
  if (!body) return;
  if (!list.length) {
    body.innerHTML = `<div class="empty"><div class="big">📦</div><p>Hali buyurtmalar yo'q. Mahsulotni tanlab, sotuvchiga yozing — u qabul qilgan buyurtmalar shu yerda ko'rinadi.</p><a class="btn btn-primary" href="/" data-link>Xarid qilish</a></div>`;
    return;
  }
  let tab = "";
  const inTab = (o) => !tab || (tab === "active" ? !CRM_CLOSED.includes(o.stage) : o.stage === tab);
  const draw = () => {
    $("#bdTabs").innerHTML = DEAL_TABS.filter(([k]) => !k || list.some((o) => (k === "active" ? !CRM_CLOSED.includes(o.stage) : o.stage === k)))
      .map(([k, l]) => `<button type="button" class="chip ${k === tab ? "active" : ""}" data-tab="${k}">${l}</button>`).join("");
    const shown = list.filter(inTab);
    body.innerHTML = shown.length ? shown.map((o) => orderCardHtml(o, "user")).join("") : '<p class="muted">Bu yerda buyurtma yo\'q</p>';
  };
  draw();
  $("#bdTabs").addEventListener("click", (e) => { const b = e.target.closest("[data-tab]"); if (b) { tab = b.dataset.tab; draw(); } });
  const target = location.hash && $(location.hash);   // came from a status card in the chat
  if (target) { target.classList.add("fresh"); target.scrollIntoView({ block: "center" }); target.querySelector("details")?.setAttribute("open", ""); }
}

/* seller: /seller/orders */
async function sellerDealOrders(box, params) {
  let status = params.get("status") ?? "active", q = "", pay = "", sort = "new", stage = "";
  let range = { key: "", from: "", to: "" };
  const picked = new Set();
  box.innerHTML = `<div class="chips" id="soTabs"></div>
    <label class="psearch so-q">${SEARCH_IC}<input type="search" id="soQ" placeholder="Raqam, mijoz, telefon yoki mahsulot"></label>
    <div class="so-filters"><div id="soRange"></div>
      <select id="soStage" aria-label="Holat"><option value="">Holat: hammasi</option>${CRM_STAGES.map(([k, l]) => `<option value="${k}">${l}</option>`).join("")}</select>
      <select id="soPay" aria-label="To'lov"><option value="">To'lov: hammasi</option><option value="paid">To'langan</option><option value="unpaid">To'lanmagan</option><option value="refunded">Pul qaytarilgan</option></select>
      <select id="soSort" aria-label="Saralash"><option value="new">Avval yangilari</option><option value="old">Avval eskilari</option><option value="sum">Summa bo'yicha</option></select>
      <button type="button" class="btn sm so-reset" id="soReset" hidden>✕ Tozalash</button>
      ${canManageCrm() ? `<button type="button" class="btn sm" id="soXls">⬇ Excel</button>` : ""}</div>
    <p class="muted so-hint">Chatda yoki CRM'da qabul qilingan kelishuvlar va xaridorlar yuborgan takliflar. Holat o'zgarsa, xaridorga chatda xabar boradi.</p>
    <div class="so-bar" id="soBar"></div>
    <div id="soList"><div class="skeleton" style="height:160px;border-radius:18px"></div></div>`;
  const acts = $("#spActs");
  if (acts) {
    acts.innerHTML = `<button type="button" class="btn btn-primary" id="soNew">✅ ${tr("Buyurtma qabul qilish")}</button>`;
    $("#soNew", acts).addEventListener("click", () => newDealDrawer(() => reload(), { order: true }));
  }
  let data = { orders: [], counts: {} };
  const qs = () => `status=${status}&stage=${stage}&q=${encodeURIComponent(q)}&pay=${pay}&sort=${sort}&from=${range.from}&to=${range.to}`;
  const sel = () => data.orders.filter((o) => picked.has(o.id));
  const can = (o, a) => o.nextActions.includes(a);
  const drawBar = () => {
    const s = sel(), n = data.orders.length;
    const ship = s.filter((o) => can(o, "shipping")).length, done = s.filter((o) => can(o, "delivered")).length;
    $("#soBar", box).innerHTML = n ? `<label class="so-all"><input type="checkbox" id="soAll" ${s.length === n ? "checked" : ""}> ${s.length ? `${s.length} ta tanlandi` : "Hammasini belgilash"}</label>
      ${s.length ? `${ship ? `<button type="button" class="btn sm btn-primary" data-bulk="shipping">🚚 Yo'lga chiqarish (${ship})</button>` : ""}
        ${done ? `<button type="button" class="btn sm btn-primary" data-bulk="won">📦 Yetkazildi (${done})</button>` : ""}
        ${canManageCrm() ? `<button type="button" class="btn sm" data-bulk="xls">⬇ Excel (${s.length})</button>` : ""}
        <button type="button" class="btn sm" data-bulk="none">Bekor</button>`
      : `<span class="muted">${n} ta buyurtma · ${fmtPrice(data.orders.reduce((a, o) => a + o.total, 0))}</span>`}` : "";
    $$("[data-pick]", box).forEach((c) => { c.checked = picked.has(Number(c.closest("[data-oid]").dataset.oid)); });
  };
  const load = async () => {
    data = await api(`/api/crm/orders?${qs()}`);
    for (const id of [...picked]) if (!data.orders.some((o) => o.id === id)) picked.delete(id);
    $("#soTabs", box).innerHTML = DEAL_TABS.map(([k, l]) => `<button type="button" class="chip ${k === status ? "active" : ""}" data-st="${k}">${l}${k && data.counts[k] ? ` <b class="cnt">${data.counts[k]}</b>` : ""}</button>`).join("");
    const filtered = q || pay || stage || range.from || range.to;
    $("#soReset", box).hidden = !(filtered || sort !== "new");
    $("#soList", box).innerHTML = data.orders.length ? data.orders.map((o) => orderCardHtml(o, "shop")).join("")
      : `<div class="empty"><div class="big">📦</div><p>${filtered ? "Hech narsa topilmadi" : status === "active" ? "Jarayondagi buyurtmalar yo'q. Chatda «Buyurtmani qabul qilish» bosilgan kelishuvlar shu yerga tushadi." : "Bu yerda buyurtma yo'q"}</p></div>`;
    drawBar();
  };
  const reload = () => load().catch((err) => toast(err.message));
  const drawRange = () => $("#soRange", box).replaceChildren(rtRangeBar(range, (r) => { range = r; drawRange(); reload(); },
    { keys: [["today", "Bugun"], ["7", "1 hafta"], ["30", "30 kun"]], datesFirst: true }));
  drawRange();
  await load();
  $("#soQ", box).addEventListener("input", debounce((e) => { q = e.target.value.trim(); reload(); }, 300));
  $("#soPay", box).addEventListener("change", (e) => { pay = e.target.value; reload(); });
  $("#soStage", box).addEventListener("change", (e) => {   // one exact status: look through every tab
    stage = e.target.value;
    if (stage) { status = ""; setQuery("status", status); }
    reload();
  });
  $("#soReset", box).addEventListener("click", () => {
    q = pay = stage = ""; sort = "new"; range = { key: "", from: "", to: "" };
    $("#soQ", box).value = $("#soPay", box).value = $("#soStage", box).value = "";
    $("#soSort", box).value = "new";
    drawRange(); reload();
  });
  $("#soSort", box).addEventListener("change", (e) => { sort = e.target.value; reload(); });
  $("#soXls", box)?.addEventListener("click", () => { location.href = `/api/crm/orders/export?${qs()}`; });
  box.addEventListener("change", (e) => {
    if (e.target.id === "soAll") { picked.clear(); if (e.target.checked) data.orders.forEach((o) => picked.add(o.id)); return drawBar(); }
    if (e.target.matches("[data-pick]")) {
      const id = Number(e.target.closest("[data-oid]").dataset.oid);
      if (e.target.checked) picked.add(id); else picked.delete(id);
      drawBar();
    }
  });
  box.addEventListener("click", async (e) => {
    const t = e.target.closest("[data-st]");
    if (t) { status = t.dataset.st; stage = ""; $("#soStage", box).value = ""; picked.clear(); setQuery("status", status === "active" ? "" : status); return reload(); }
    const bk = e.target.closest("[data-bulk]");
    if (bk) {
      const act = bk.dataset.bulk, s = sel();
      if (act === "none") { picked.clear(); return drawBar(); }
      if (act === "xls") { location.href = `/api/crm/orders/export?ids=${s.map((o) => o.id).join(",")}`; return; }
      const list = s.filter((o) => can(o, act === "shipping" ? "shipping" : "delivered"));
      if (!confirm(tr(`${list.length} ta buyurtma «${act === "shipping" ? "Yo'lda" : "Yetkazildi"}» holatiga o'tkazilsinmi? Har bir xaridorga chatda xabar boradi.`))) return;
      await withBusy(bk, async () => {
        let ok = 0;
        for (const o of list) {   // one by one: each buyer gets their own chat message
          try { await api(`/api/crm/deals/${o.id}`, { method: "PUT", body: JSON.stringify({ stage: act }) }); ok++; }
          catch (err) { toast(`#${o.id}: ${err.message}`); }
        }
        picked.clear();
        toast(`${ok} ta buyurtma yangilandi`);
        await reload();
      });
      return;
    }
    const card = e.target.closest("[data-oid]");
    if (!card || e.target.matches("[data-pick]")) return;
    const id = Number(card.dataset.oid);
    const oc = e.target.closest("[data-open-client]");
    if (oc) return clientDrawer(Number(oc.dataset.openClient), load);
    if (e.target.closest("[data-oopen]")) return dealView(id, load);
    if (e.target.closest("[data-odlv]")) return editDelivery(data.orders.find((x) => x.id === id), load);
    const b = e.target.closest("[data-ostage]");
    if (b) {
      const o = data.orders.find((x) => x.id === id);
      await withBusy(b, () => moveStage(o, b.dataset.ostage, () => load()));
    }
  });
}
