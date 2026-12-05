"use strict";
/* ================================================================ seller CRM
   /seller/crm              — funnel (kanban): deals by stage, drag a card to another column
   /seller/crm?view=clients — client list
   Leads appear by themselves: a buyer writes in the chat or presses "Call" / "Telegram". */

const CRM_STAGES = [
  ["new", "Yangi"], ["talking", "Gaplashilmoqda"], ["agreed", "Kelishildi"],
  ["shipping", "Yetkazilmoqda"], ["won", "Sotildi"], ["lost", "Bekor qilindi"],
];
const CRM_STAGE = Object.fromEntries(CRM_STAGES);
const CRM_SOURCE = { chat: "Chat", call: "Qo'ng'iroq", telegram: "Telegram", manual: "Qo'lda" };
const telHref = (p) => "tel:" + String(p || "").replace(/[^\d+]/g, "");

/* ---------- cabinet home in the classifieds mode */
async function crmOverview(box) {
  const [s, st] = await Promise.all([api("/api/crm/stats"), api("/api/seller/stats")]);
  box.innerHTML = `
    <div class="stats">
      <a class="stat accent" href="/seller/crm" data-link><small>Yangi lidlar</small><b>${s.leadsNew}</b></a>
      <a class="stat" href="/seller/crm" data-link><small>Ochiq kelishuvlar</small><b>${s.open}</b></a>
      <div class="stat"><small>Sotildi (30 kun)</small><b>${s.won30}</b></div>
      <div class="stat"><small>Tushum (30 kun)</small><b>${fmtPrice(s.revenue30)}</b></div>
      <a class="stat" href="/seller/crm?view=clients" data-link><small>Mijozlar</small><b>${s.clients}</b></a>
      <a class="stat" href="/seller/items" data-link><small>Mahsulotlar</small><b>${st.items}</b></a>
      <a class="stat" href="/seller/videos" data-link><small>Videolar</small><b>${st.videos}</b></a>
      <div class="stat"><small>Video ko'rishlar</small><b>${fmtNum(st.views)}</b></div>
    </div>
    <section class="fsec howto">
      <h2>Qanday ishlaydi?</h2>
      <ol>
        <li><a href="/seller/items" data-link>Mahsulot qo'shing</a> va <a href="/add" data-link>video joylang</a>, videoga mahsulotlaringizni belgilang.</li>
        <li>Xaridor videoni ko'rib, sizga chatda yozadi yoki «Qo'ng'iroq» / «Telegram» tugmasini bosadi.</li>
        <li>U avtomatik <a href="/seller/crm" data-link>CRM</a>'ga «Yangi» lid bo'lib tushadi: kim, qaysi mahsulot bo'yicha va qayerdan.</li>
        <li>Narx, yetkazish va to'lovni xaridor bilan o'zingiz kelishasiz, kelishuvni bosqichma-bosqich surasiz: Gaplashilmoqda → Kelishildi → Yetkazilmoqda → Sotildi.</li>
        <li>Telefon orqali kelgan mijozlarni ham «Kelishuv qo'shish» tugmasi bilan qo'lda kiritishingiz mumkin.</li>
      </ol>
    </section>`;
}

/* ---------- CRM page */
async function sellerCrm(box, params) {
  let view = params.get("view") === "clients" ? "clients" : "board";
  $("#spActs").innerHTML = `<button class="btn" id="crmNewClient">${icon("user", 18)} Mijoz qo'shish</button>
    <button class="btn btn-primary" id="crmNewDeal">${icon("plus", 18)} Kelishuv qo'shish</button>`;
  box.innerHTML = `<div class="crm-top">
      <div class="seg" id="crmView"><button type="button" data-view="board">Voronka</button><button type="button" data-view="clients">Mijozlar</button></div>
      <label class="psearch crm-q">${SEARCH_IC}<input id="crmQ" type="search" placeholder="Ism, telefon, mahsulot yoki teg"></label>
    </div>
    <div id="crmBody"><div class="skeleton" style="height:300px;border-radius:16px"></div></div>`;
  let q = "", deals = [], clients = [];
  const body = $("#crmBody", box);

  const matchDeal = (d) => !q || [d.client.name, d.client.phone, d.client.phone.replace(/\D/g, ""), d.note, ...d.items.map((i) => i.title)]
    .join(" ").toLowerCase().includes(q);
  const drawBoard = () => {
    const list = deals.filter(matchDeal);
    body.innerHTML = `<div class="crm-board">${CRM_STAGES.map(([k, label]) => {
      const col = list.filter((d) => d.stage === k);
      const sum = col.reduce((a, d) => a + d.total, 0);
      return `<section class="crm-col st-${k}" data-stage="${k}">
        <header><b>${label}</b><i>${col.length}</i>${sum ? `<small>${fmtPrice(sum)}</small>` : ""}</header>
        <div class="crm-cards">${col.map(dealCard).join("") || `<div class="crm-none">—</div>`}</div>
      </section>`;
    }).join("")}</div>
    ${["won", "lost"].some((k) => list.some((d) => d.stage === k)) ? '<p class="muted crm-hint">«Sotildi» va «Bekor qilindi» ustunlarida so\'nggi 30 kunlik kelishuvlar ko\'rinadi. Hammasi mijoz kartochkasida.</p>' : ""}`;
  };
  const drawClients = () => {
    body.innerHTML = clients.length ? `<div class="tbl-wrap flat"><table class="tbl crm-tbl">
      <thead><tr><th>Mijoz</th><th>Teglar</th><th>Kelishuvlar</th><th>Sotib olgan</th><th>Oxirgi faollik</th></tr></thead>
      <tbody>${clients.map((c) => `<tr data-client="${c.id}">
        <td><div class="ucell">${avatarHtml(c.name, "", "avatar sm")}<div><b translate="no">${esc(c.name)}</b><small>${esc(c.phone || "—")}${c.fromSite ? " · myshop.uz" : ""}</small></div></div></td>
        <td>${c.tags.map((t) => `<span class="crm-tag" translate="no">${esc(t)}</span>`).join(" ") || "—"}</td>
        <td>${c.deals}${c.openDeals ? ` <small class="muted">(${c.openDeals} ochiq)</small>` : ""}</td>
        <td>${c.wonTotal ? fmtPrice(c.wonTotal) : "—"}</td>
        <td>${fmtDate(c.updatedAt)}</td>
      </tr>`).join("")}</tbody></table></div>`
      : `<div class="empty"><div class="big">👥</div><p>${q ? "Hech narsa topilmadi" : "Hali mijozlar yo'q. Xaridor chatda yozsa yoki qo'ng'iroq tugmasini bossa, shu yerda paydo bo'ladi."}</p></div>`;
  };
  const load = async () => {
    if (view === "board") { deals = (await api("/api/crm/board")).deals; drawBoard(); }
    else { clients = await api("/api/crm/clients" + (q ? "?q=" + encodeURIComponent(q) : "")); drawClients(); }
    $$("#crmView button", box).forEach((b) => b.classList.toggle("on", b.dataset.view === view));
    refreshSellerBadge();
  };
  const reload = () => load().catch((err) => toast(err.message));
  await load();
  /* /seller/crm?deal=ID — opened from a deal offer in the chat */
  const openDeal = Number(params.get("deal"));
  if (openDeal) {
    setQuery("deal", "");
    const dd = deals.find((x) => x.id === openDeal);
    if (dd) dealDrawer(dd, reload); else toast("Kelishuv topilmadi");
  }

  $("#crmView", box).addEventListener("click", (e) => {
    const b = e.target.closest("[data-view]");
    if (!b || b.dataset.view === view) return;
    view = b.dataset.view;
    setQuery("view", view === "clients" ? "clients" : "");
    reload();
  });
  let t;
  $("#crmQ", box).addEventListener("input", (e) => {
    q = e.target.value.trim().toLowerCase();
    clearTimeout(t);
    t = setTimeout(() => (view === "board" ? drawBoard() : reload()), view === "board" ? 0 : 300);
  });
  $("#crmNewDeal").addEventListener("click", () => dealDrawer(null, reload));
  $("#crmNewClient").addEventListener("click", () => clientDrawer(null, reload));
  body.addEventListener("click", (e) => {
    const card = e.target.closest("[data-deal]");
    if (card && !e.target.closest("a")) return dealDrawer(deals.find((d) => d.id === Number(card.dataset.deal)), reload);
    const row = e.target.closest("[data-client]");
    if (row) clientDrawer(Number(row.dataset.client), reload);
  });

  /* drag & drop between the columns */
  body.addEventListener("dragstart", (e) => {
    const card = e.target.closest("[data-deal]");
    if (!card) return;
    e.dataTransfer.setData("text/plain", card.dataset.deal);
    e.dataTransfer.effectAllowed = "move";
    card.classList.add("dragging");
  });
  body.addEventListener("dragend", () => $$(".dragging, .drop", body).forEach((x) => x.classList.remove("dragging", "drop")));
  body.addEventListener("dragover", (e) => {
    const col = e.target.closest(".crm-col");
    if (!col) return;
    e.preventDefault();
    $$(".crm-col.drop", body).forEach((x) => x !== col && x.classList.remove("drop"));
    col.classList.add("drop");
  });
  body.addEventListener("drop", async (e) => {
    const col = e.target.closest(".crm-col");
    if (!col) return;
    e.preventDefault();
    const d = deals.find((x) => x.id === Number(e.dataTransfer.getData("text/plain")));
    if (!d || d.stage === col.dataset.stage) return drawBoard();
    const prev = d.stage;
    d.stage = col.dataset.stage;
    drawBoard();
    try { Object.assign(d, await api(`/api/crm/deals/${d.id}`, { method: "PUT", body: JSON.stringify({ stage: d.stage }) })); refreshSellerBadge(); }
    catch (err) { d.stage = prev; drawBoard(); toast(err.message); }
  });
}

function dealCard(d) {
  const first = d.items[0];
  const what = first ? esc(first.title) + (d.items.length > 1 ? ` <small>+${d.items.length - 1}</small>` : "") : '<span class="muted">Mahsulot tanlanmagan</span>';
  return `<article class="crm-card" draggable="true" data-deal="${d.id}">
    <div class="cc-top"><b translate="no">${esc(d.client.name)}</b><span class="crm-src src-${d.source}">${CRM_SOURCE[d.source] || d.source}</span></div>
    <div class="cc-what" translate="no">${what}</div>
    <div class="cc-bot">${d.total ? `<b>${fmtPrice(d.total)}</b>` : "<span></span>"}
      <small>${d.deliveryDate ? `🚚 ${fmtDay(d.deliveryDate)}` : timeAgo(d.updatedAt)}</small></div>
  </article>`;
}

/* ---------- deal: create / edit */
async function dealDrawer(deal, onChange, preset = {}) {
  const d = modal(`<div class="drawer-body" id="dlBody"><div class="skeleton" style="height:300px;border-radius:16px"></div></div>`, { drawer: true });
  const body = $("#dlBody", d);
  const [items, clients] = await Promise.all([
    api("/api/seller/items").catch(() => []),
    deal || preset.clientId ? Promise.resolve([]) : api("/api/crm/clients").catch(() => []),
  ]);
  let lines = (deal?.items || []).map((i) => ({ ...i }));
  let stage = deal?.stage || "new";
  const client = deal?.client || (preset.clientId ? { id: preset.clientId, name: preset.clientName || "" } : null);

  const linesHtml = () => lines.length ? lines.map((l, i) => `<div class="dl-line" data-i="${i}">
      ${sthumb(l.image)}
      <input class="dl-title" data-f="title" value="${esc(l.title)}" maxlength="120" placeholder="Mahsulot nomi" ${l.itemId ? "readonly" : ""}>
      <div class="qty sm"><button type="button" data-dq="-1">−</button><input data-f="qty" value="${l.qty}" inputmode="numeric"><button type="button" data-dq="1">+</button></div>
      <input class="dl-price" data-f="price" value="${l.price ? fmtMoney(l.price) : ""}" inputmode="numeric" placeholder="Narx">
      <button type="button" class="icon-btn" data-drm title="Olib tashlash" aria-label="Olib tashlash">${I.trash}</button>
    </div>`).join("") : '<div class="muted">Mahsulot qo\'shilmagan</div>';
  const total = () => lines.reduce((a, l) => a + l.qty * (l.price || 0), 0);

  body.innerHTML = `
    <header class="dr-head">
      <h2>${deal ? `Kelishuv № ${deal.id}` : "Yangi kelishuv"}</h2>
      ${deal ? `<div class="dr-meta"><span class="crm-src src-${deal.source}">${CRM_SOURCE[deal.source] || deal.source}</span><small>${fmtDate(deal.createdAt)}</small></div>` : ""}
    </header>
    <section class="dr-sec">
      <h3>Mijoz</h3>
      ${client ? `<div class="dl-client"><b translate="no">${esc(client.name)}</b>${client.phone ? `<a href="${telHref(client.phone)}">${icon("phone", 16)} ${esc(client.phone)}</a>` : ""}</div>
        <div class="dr-acts">${deal ? `<button type="button" class="btn sm" data-open-client="${client.id}">${icon("user", 16)} Mijoz kartochkasi</button>` : ""}
          ${client.convId ? `<a class="btn sm" href="/seller/chats?c=${client.convId}" data-link data-close-modal>${icon("chat", 16)} Chatni ochish</a>` : ""}</div>`
      : `<div class="field"><select id="dlClient"><option value="">+ Yangi mijoz</option>${clients.map((c) => `<option value="${c.id}">${esc(c.name)}${c.phone ? " · " + esc(c.phone) : ""}</option>`).join("")}</select></div>
        <div class="row2" id="dlNewClient">
          <div class="field"><label>Ism *</label><input id="dlName" maxlength="80" placeholder="Mijoz ismi"></div>
          <div class="field"><label>Telefon</label><input id="dlPhone" inputmode="tel" placeholder="+998 90 123 45 67"></div>
        </div>`}
    </section>
    <section class="dr-sec">
      <h3>Bosqich</h3>
      <div class="crm-stages" id="dlStages">${CRM_STAGES.map(([k, l]) => `<button type="button" class="st-${k} ${k === stage ? "on" : ""}" data-stage="${k}">${l}</button>`).join("")}</div>
    </section>
    <section class="dr-sec">
      <h3>Mahsulotlar</h3>
      <div id="dlLines">${linesHtml()}</div>
      <div class="dl-add">
        <select id="dlPick"><option value="">+ Mahsulotlarimdan qo'shish</option>${items.map((it) => `<option value="${it.id}">${esc(it.title)} — ${fmtPrice(it.price)}</option>`).join("")}</select>
        <button type="button" class="btn sm" id="dlCustom">+ Boshqa</button>
      </div>
      <div class="dr-total"><span>Jami</span><b id="dlTotal">${fmtPrice(total())}</b></div>
    </section>
    <section class="dr-sec">
      <div class="field"><label>Yetkazish sanasi</label><input type="date" id="dlDate" value="${esc(deal?.deliveryDate || "")}"></div>
      <div class="field"><label>Izoh</label><textarea id="dlNote" rows="3" maxlength="2000" placeholder="Manzil, to'lov usuli, kelishilgan shartlar…">${esc(deal?.note || "")}</textarea></div>
    </section>
    <div class="form-error" id="dlErr"></div>
    <div class="dr-acts dl-foot">
      ${deal ? `<button type="button" class="btn danger" id="dlDel">${icon("trash", 16)} O'chirish</button>` : ""}
      <button type="button" class="btn" data-x>Bekor qilish</button>
      <button type="button" class="btn btn-primary" id="dlSave">Saqlash</button>
    </div>`;

  const err = (m) => { const e = $("#dlErr", d); e.textContent = m; e.classList.toggle("show", !!m); };
  const redrawLines = () => { $("#dlLines", d).innerHTML = linesHtml(); $("#dlTotal", d).textContent = fmtPrice(total()); };
  const sel = $("#dlClient", d);
  sel?.addEventListener("change", () => { $("#dlNewClient", d).hidden = !!sel.value; });
  $("#dlStages", d).addEventListener("click", (e) => {
    const b = e.target.closest("[data-stage]");
    if (!b) return;
    stage = b.dataset.stage;
    $$("#dlStages button", d).forEach((x) => x.classList.toggle("on", x === b));
  });
  $("#dlPick", d).addEventListener("change", (e) => {
    const it = items.find((x) => x.id === Number(e.target.value));
    e.target.value = "";
    if (!it) return;
    const same = lines.find((l) => l.itemId === it.id);
    if (same) same.qty++;
    else lines.push({ itemId: it.id, title: it.title, qty: 1, price: it.price, image: it.images[0] || "" });
    redrawLines();
  });
  $("#dlCustom", d).addEventListener("click", () => { lines.push({ itemId: null, title: "", qty: 1, price: 0, image: "" }); redrawLines(); $$(".dl-title", d).at(-1)?.focus(); });
  const lineOf = (el) => lines[Number(el.closest("[data-i]")?.dataset.i)];
  $("#dlLines", d).addEventListener("input", (e) => {
    const l = lineOf(e.target);
    if (!l) return;
    const f = e.target.dataset.f;
    if (f === "title") l.title = e.target.value;
    if (f === "qty") l.qty = Math.max(1, parseInt(e.target.value.replace(/\D/g, "")) || 1);
    if (f === "price") l.price = parseInt(e.target.value.replace(/\D/g, "")) || 0;
    $("#dlTotal", d).textContent = fmtPrice(total());
  });
  $("#dlLines", d).addEventListener("change", (e) => { if (e.target.dataset.f === "price" || e.target.dataset.f === "qty") redrawLines(); });
  $("#dlLines", d).addEventListener("click", (e) => {
    const l = lineOf(e.target);
    if (!l) return;
    if (e.target.closest("[data-drm]")) { lines.splice(lines.indexOf(l), 1); return redrawLines(); }
    const q = e.target.closest("[data-dq]");
    if (q) { l.qty = Math.max(1, l.qty + Number(q.dataset.dq)); redrawLines(); }
  });
  $("[data-x]", d).addEventListener("click", () => d.close());
  d.addEventListener("click", (e) => {
    if (e.target.closest("[data-close-modal]")) d.close();
    const oc = e.target.closest("[data-open-client]");
    if (oc) { d.close(); clientDrawer(Number(oc.dataset.openClient), onChange); }
  });
  $("#dlDel", d)?.addEventListener("click", async () => {
    if (!confirm("Kelishuv o'chirilsinmi?")) return;
    try { await api(`/api/crm/deals/${deal.id}`, { method: "DELETE" }); d.close(); toast("O'chirildi"); onChange?.(); }
    catch (e) { err(e.message); }
  });
  $("#dlSave", d).addEventListener("click", (e) => withBusy(e.currentTarget, async () => {
    const payload = { stage, items: lines.map(({ itemId, title, qty, price }) => ({ itemId, title, qty, price })),
                      deliveryDate: $("#dlDate", d).value, note: $("#dlNote", d).value.trim() };
    try {
      if (deal) await api(`/api/crm/deals/${deal.id}`, { method: "PUT", body: JSON.stringify(payload) });
      else {
        if (client) payload.clientId = client.id;
        else if (sel.value) payload.clientId = Number(sel.value);
        else payload.client = { name: $("#dlName", d).value.trim(), phone: $("#dlPhone", d).value.trim() };
        await post("/api/crm/deals", payload);
      }
      d.close();
      toast("Saqlandi");
      onChange?.();
    } catch (x) { err(x.message); }
  }));
}

/* ---------- client card */
async function clientDrawer(id, onChange) {
  const d = modal(`<div class="drawer-body" id="clBody"><div class="skeleton" style="height:300px;border-radius:16px"></div></div>`, { drawer: true });
  const body = $("#clBody", d);
  let c = null;
  if (id) {
    try { c = await api("/api/crm/clients/" + id); } catch (e) { body.innerHTML = `<div class="form-error show">${esc(e.message)}</div>`; return; }
  }
  const render = () => {
    body.innerHTML = `
      <header class="dr-head">
        <h2>${c ? `<span translate="no">${esc(c.name)}</span>` : "Yangi mijoz"}</h2>
        ${c ? `<div class="dr-meta">${c.fromSite ? '<span class="crm-src src-chat">myshop.uz</span>' : ""}<small>Qo'shilgan: ${fmtDate(c.createdAt)}</small></div>` : ""}
      </header>
      ${c ? `<div class="dr-acts">
        ${c.phone ? `<a class="btn sm" href="${telHref(c.phone)}">${icon("phone", 16)} Qo'ng'iroq</a>` : ""}
        ${c.convId ? `<a class="btn sm" href="/seller/chats?c=${c.convId}" data-link data-close-modal>${icon("chat", 16)} Chat</a>` : ""}
        <button type="button" class="btn sm btn-primary" id="clNewDeal">${icon("plus", 16)} Yangi kelishuv</button>
      </div>` : ""}
      <form class="dr-sec form" id="clForm">
        <div class="row2">
          <div class="field"><label>Ism *</label><input name="name" maxlength="80" value="${esc(c?.name || "")}" required></div>
          <div class="field"><label>Telefon</label><input name="phone" inputmode="tel" value="${esc(c?.phone || "")}" placeholder="+998 90 123 45 67"></div>
        </div>
        <div class="field"><label>Manzil</label><input name="address" maxlength="200" value="${esc(c?.address || "")}" placeholder="Shahar, tuman, ko'cha"></div>
        <div class="field"><label>Teglar</label><input name="tags" maxlength="200" value="${esc((c?.tags || []).join(", "))}" placeholder="doimiy, VIP, ulgurji"><div class="hint">Vergul bilan ajrating</div></div>
        <div class="field"><label>Izoh</label><textarea name="note" rows="3" maxlength="2000" placeholder="O'lchami, afzal ko'rgan rangi, qachon qo'ng'iroq qilish…">${esc(c?.note || "")}</textarea></div>
        <div class="form-error"></div>
        <div class="dr-acts">${c ? `<button type="button" class="btn danger" id="clDel">${icon("trash", 16)} O'chirish</button>` : ""}
          <button class="btn btn-primary">Saqlash</button></div>
      </form>
      ${c ? `<section class="dr-sec">
        <h3>Kelishuvlar <span>${c.dealList.length} ta${c.wonTotal ? " · " + fmtPrice(c.wonTotal) : ""}</span></h3>
        ${c.dealList.length ? c.dealList.map((x) => `<button type="button" class="cl-deal" data-deal="${x.id}">
            <span class="crm-pill st-${x.stage}">${CRM_STAGE[x.stage]}</span>
            <span class="cl-deal-t" translate="no">${esc(x.items.map((i) => i.title).join(", ") || "—")}</span>
            <b>${x.total ? fmtPrice(x.total) : ""}</b><small>${fmtDate(x.createdAt).split(",")[0]}</small></button>`).join("")
          : '<div class="muted">Hali kelishuv yo\'q</div>'}
      </section>` : ""}`;
    const f = $("#clForm", d);
    f.addEventListener("submit", (e) => {
      e.preventDefault();
      const data = { name: f.name.value.trim(), phone: f.phone.value.trim(), address: f.address.value.trim(), note: f.note.value.trim(),
                     tags: f.tags.value.split(",").map((x) => x.trim()).filter(Boolean) };
      withBusy(f.querySelector("button.btn-primary"), async () => {
        try {
          c = c ? await api(`/api/crm/clients/${c.id}`, { method: "PUT", body: JSON.stringify(data) }) : await post("/api/crm/clients", data);
          toast("Saqlandi");
          render();
          onChange?.();
        } catch (x) { formError(f, x.message); }
      });
    });
    $("#clDel", d)?.addEventListener("click", async () => {
      if (!confirm("Mijoz va uning barcha kelishuvlari o'chirilsinmi?")) return;
      try { await api(`/api/crm/clients/${c.id}`, { method: "DELETE" }); d.close(); toast("O'chirildi"); onChange?.(); }
      catch (x) { formError(f, x.message); }
    });
    $("#clNewDeal", d)?.addEventListener("click", () => { d.close(); dealDrawer(null, onChange, { clientId: c.id, clientName: c.name }); });
  };
  render();
  d.addEventListener("click", (e) => {
    if (e.target.closest("[data-close-modal]")) return d.close();
    const b = e.target.closest("[data-deal]");
    if (!b) return;
    const deal = c.dealList.find((x) => x.id === Number(b.dataset.deal));
    d.close();
    dealDrawer(deal, onChange);
  });
}
