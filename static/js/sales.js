"use strict";
/* ================================================================ seller tools on top of the CRM
   quick replies · payment details card + receipt · rating after delivery · waiting buyers
   CRM settings · segments + a message to a segment · reports · Excel export */

const TPL_IC = '<svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M4 5h16v11H9l-5 4z"/><path d="M8 9h8M8 12.5h5"/></svg>';
const REPLY_HOURS = [[0, "O'chirilgan"], [1, "1 soatdan keyin"], [2, "2 soatdan keyin"], [4, "4 soatdan keyin"], [12, "12 soatdan keyin"], [24, "24 soatdan keyin"]];
const REPEAT_DAYS = [[0, "O'chirilgan"], [7, "7 kun"], [14, "14 kun"], [30, "30 kun"], [60, "60 kun"], [90, "90 kun"]];
const fmtCard = (c) => String(c || "").replace(/(\d{4})(?=\d)/g, "$1 ");
const starsHtml = (n, cls = "") => `<span class="stars ${cls}" aria-label="${n} / 5">${[1, 2, 3, 4, 5].map((i) => `<i class="${i <= n ? "on" : ""}">★</i>`).join("")}</span>`;

/* «2 soat», «35 daq», «3 kun» — how long a buyer has been waiting */
function waitText(since) {
  const s = nowSec() - since;
  return s < 3600 ? Math.max(1, Math.floor(s / 60)) + " daq" : s < 86400 ? Math.floor(s / 3600) + " soat" : Math.floor(s / 86400) + " kun";
}
const nowSec = () => Math.floor(Date.now() / 1000);

/* {ism}, {dokon}, {karta} in a quick reply */
function fillTemplate(text, vars) {
  return text.replace(/\{(ism|dokon|karta)\}/g, (all, k) => vars[k] || all);
}

/* ---------- quick replies */
let tplCache = null;
async function loadTemplates(force) {
  if (!tplCache || force) {
    const [list, prefs] = await Promise.all([api("/api/crm/templates"), api("/api/crm/prefs")]);
    tplCache = { list, card: prefs.payment.card ? fmtCard(prefs.payment.card) : "" };
  }
  return tplCache;
}

function templatePicker(q, put) {
  const m = modal(`<h2>Tayyor javoblar</h2>
    <label class="psearch">${SEARCH_IC}<input type="search" id="tpQ" placeholder="Qidirish" value="${esc(q)}"></label>
    <div class="tp-list" id="tpList"><div class="skeleton" style="height:160px;border-radius:12px"></div></div>
    ${canManageCrm() ? `<div class="modal-foot"><button type="button" class="btn" id="tpManage">${icon("edit", 16)} Boshqarish</button></div>` : ""}`);
  let data = null;
  const draw = () => {
    const qq = $("#tpQ", m).value.trim().toLowerCase();
    const list = data.list.filter((t) => !qq || (t.title + " " + t.text).toLowerCase().includes(qq));
    $("#tpList", m).innerHTML = list.length ? list.map((t) => `<button type="button" class="tp-row" data-tp="${t.id}">
        ${t.title ? `<b translate="no">${esc(t.title)}</b>` : ""}<span translate="no">${esc(t.text)}</span></button>`).join("")
      : `<p class="muted">${data.list.length ? "Hech narsa topilmadi" : "Tayyor javoblar yo'q. «Boshqarish» orqali qo'shing."}</p>`;
  };
  loadTemplates().then((d) => { data = d; draw(); }).catch((e) => { $("#tpList", m).innerHTML = `<p class="form-error show">${esc(e.message)}</p>`; });
  $("#tpQ", m).addEventListener("input", () => data && draw());
  $("#tpList", m).addEventListener("click", (e) => {
    const b = e.target.closest("[data-tp]");
    if (!b) return;
    const t = data.list.find((x) => x.id === Number(b.dataset.tp));
    m.close();
    put(fillTemplate(t.text, { karta: data.card }));
  });
  $("#tpManage", m).addEventListener("click", () => { m.close(); templatesManager(() => templatePicker("", put)); });
  setTimeout(() => $("#tpQ", m)?.focus(), 50);
}

function templatesManager(onClose) {
  const m = modal(`<h2>Tayyor javoblar</h2>
    <p class="sub">Chatda ${TPL_IC.replace('width="22" height="22"', 'width="16" height="16"')} tugmasi yoki «/» bilan qo'yiladi. O'zgaruvchilar: <code>{ism}</code> — xaridor ismi, <code>{dokon}</code> — do'kon nomi, <code>{karta}</code> — karta raqamingiz.</p>
    <div id="tmList" class="tm-list"></div>
    <form class="form tm-form" id="tmForm" novalidate>
      <input type="hidden" name="id">
      <div class="field"><label for="tmTitle">Nomi</label><input id="tmTitle" name="title" maxlength="40" placeholder="Masalan: Yetkazish"></div>
      <div class="field"><label for="tmText">Matn *</label><textarea id="tmText" name="text" rows="3" maxlength="1000" placeholder="Toshkent bo'ylab yetkazish 1 kun ichida…"></textarea></div>
      <div class="form-error"></div>
      <div class="modal-foot"><button type="button" class="btn" id="tmCancel" hidden>Bekor qilish</button><button class="btn btn-primary" id="tmSave">Qo'shish</button></div>
    </form>`);
  const f = $("#tmForm", m);
  let list = [];
  const reset = () => { f.reset(); f.id.value = ""; $("#tmSave", m).textContent = tr("Qo'shish"); $("#tmCancel", m).hidden = true; };
  const draw = () => {
    $("#tmList", m).innerHTML = list.length ? list.map((t) => `<div class="tm-row"><div>${t.title ? `<b translate="no">${esc(t.title)}</b>` : ""}<span translate="no">${esc(t.text)}</span></div>
      <button type="button" class="icon-btn sm" data-tm-edit="${t.id}" aria-label="Tahrirlash" title="Tahrirlash">${icon("edit", 16)}</button>
      <button type="button" class="icon-btn sm" data-tm-del="${t.id}" aria-label="O'chirish" title="O'chirish">${icon("trash", 16)}</button></div>`).join("")
      : '<p class="muted">Hali tayyor javoblar yo\'q.</p>';
  };
  api("/api/crm/templates").then((l) => { list = l; draw(); }).catch((e) => toast(e.message));
  $("#tmList", m).addEventListener("click", async (e) => {
    const ed = e.target.closest("[data-tm-edit]"), del = e.target.closest("[data-tm-del]");
    if (ed) {
      const t = list.find((x) => x.id === Number(ed.dataset.tmEdit));
      f.id.value = t.id; f.title.value = t.title; f.text.value = t.text;
      $("#tmSave", m).textContent = tr("Saqlash"); $("#tmCancel", m).hidden = false; f.text.focus();
    }
    if (del && confirm(tr("Tayyor javob o'chirilsinmi?"))) {
      try { await api("/api/crm/templates/" + del.dataset.tmDel, { method: "DELETE" }); list = list.filter((x) => x.id !== Number(del.dataset.tmDel)); draw(); tplCache = null; }
      catch (err) { toast(err.message); }
    }
  });
  $("#tmCancel", m).addEventListener("click", reset);
  f.addEventListener("submit", (e) => {
    e.preventDefault();
    withBusy($("#tmSave", m), async () => {
      try {
        const body = JSON.stringify({ title: f.title.value.trim(), text: f.text.value.trim() });
        const t = f.id.value ? await api("/api/crm/templates/" + f.id.value, { method: "PUT", body }) : await api("/api/crm/templates", { method: "POST", body });
        list = f.id.value ? list.map((x) => (x.id === t.id ? t : x)) : [...list, t];
        tplCache = null; draw(); reset();
      } catch (err) { formError(f, err.message); }
    });
  });
  m.addEventListener("close", () => onClose?.());
}

/* ---------- CRM settings: payment details, reminders, rating, repeat sales, quick replies */
async function crmSettings(onSaved) {
  const m = modal(`<h2>CRM sozlamalari</h2><div id="csBody"><div class="skeleton" style="height:300px;border-radius:12px"></div></div>`, { drawer: true });
  let p;
  try { p = await api("/api/crm/prefs"); } catch (e) { $("#csBody", m).innerHTML = `<p class="form-error show">${esc(e.message)}</p>`; return; }
  const opt = (list, cur) => list.map(([v, l]) => `<option value="${v}" ${v === cur ? "selected" : ""}>${l}</option>`).join("");
  const own = !isShopMember();   // payment details and staff: the owner only
  $("#csBody", m).innerHTML = `<form class="form" id="csForm" novalidate>
    ${own ? `<section class="dr-sec"><h3>💳 To'lov rekvizitlari</h3>
      <p class="muted">Chatda «📎 → To'lov rekvizitlari» bilan xaridorga bir bosishda yuboriladi.</p>
      <div class="row2"><div class="field"><label for="csCard">Karta raqami</label><input id="csCard" name="card" inputmode="numeric" maxlength="19" value="${esc(fmtCard(p.payment.card))}" placeholder="8600 0000 0000 0000" translate="no"></div>
        <div class="field"><label for="csHolder">Karta egasi</label><input id="csHolder" name="holder" maxlength="60" value="${esc(p.payment.holder)}" placeholder="Ism Familiya" translate="no"></div></div>
      <div class="row2"><div class="field"><label for="csClick">Click havolasi</label><input id="csClick" name="click" maxlength="200" value="${esc(p.payment.click)}" placeholder="https://my.click.uz/…" translate="no"></div>
        <div class="field"><label for="csPayme">Payme havolasi</label><input id="csPayme" name="payme" maxlength="200" value="${esc(p.payment.payme)}" placeholder="https://payme.uz/…" translate="no"></div></div>
      <div class="field"><label for="csNote">Izoh</label><input id="csNote" name="note" maxlength="200" value="${esc(p.payment.note)}" placeholder="Masalan: to'lov izohiga buyurtma raqamini yozing"></div>
    </section>` : ""}
    <section class="dr-sec"><h3>⏳ Javob kutayotgan xaridorlar</h3>
      <div class="field"><label for="csReply">Telegram'ga eslatma yuborish</label><select id="csReply" name="replyHours">${opt(REPLY_HOURS, p.replyHours)}</select>
        <div class="hint">Xaridor yozib, siz shu vaqt ichida javob bermasangiz — Telegram'ga xabar keladi. Chatlar ro'yxatida ⏳ belgisi doim ko'rinadi.</div></div>
    </section>
    <section class="dr-sec"><h3>⭐ Baho so'rash</h3>
      <label class="switch"><input type="checkbox" name="reviewAsk" ${p.reviewAsk ? "checked" : ""}><span></span> «Yetkazildi»dan keyin xaridordan do'konni baholashni so'rash</label>
      <div class="hint">Baholar do'kon sahifasida reyting bo'lib ko'rinadi.</div>
    </section>
    <section class="dr-sec"><h3>🔁 Qayta sotuv</h3>
      <div class="field"><label for="csRepeat">Sotuvdan keyin «Qayta sotuv» vazifasi</label><select id="csRepeat" name="repeatDays">${opt(REPEAT_DAYS, p.repeatDays)}</select>
        <div class="hint">Mijozga yangi mahsulotlarni taklif qilish vaqti kelganini eslatadi.</div></div>
    </section>
    <section class="dr-sec"><h3>💬 Tayyor javoblar</h3><button type="button" class="btn sm" id="csTpl">${icon("edit", 16)} Tayyor javoblarni boshqarish</button></section>
    ${own ? `<section class="dr-sec"><h3>👥 Xodimlar</h3>
      <p class="muted">Xodim qo'shish va rollar (menejer, sotuvchi) — «Xodimlar» bo'limida.</p>
      <button type="button" class="btn sm" id="csStaff">${icon("staff", 16)} Xodimlar bo'limi</button>
    </section>` : ""}
    <div class="form-error"></div>
    <div class="modal-foot"><button type="button" class="btn" data-x>Yopish</button><button class="btn btn-primary">Saqlash</button></div>
  </form>`;
  const f = $("#csForm", m);
  f.card?.addEventListener("input", () => { f.card.value = fmtCard(f.card.value.replace(/\D/g, "").slice(0, 16)); });
  $("#csTpl", m).addEventListener("click", () => templatesManager());
  $("#csStaff", m)?.addEventListener("click", () => { m.close(); navigate("/seller/staff"); });
  f.addEventListener("submit", (e) => {
    e.preventDefault();
    withBusy(e.submitter, async () => {
      try {
        await api("/api/crm/prefs", { method: "PUT", body: JSON.stringify({
          ...(own ? { payment: { card: f.card.value, holder: f.holder.value.trim(), click: f.click.value.trim(), payme: f.payme.value.trim(), note: f.note.value.trim() } } : {}),
          replyHours: Number(f.replyHours.value), reviewAsk: f.reviewAsk.checked, repeatDays: Number(f.repeatDays.value) }) });
        tplCache = null;
        toast("Saqlandi");
        m.close();
        onSaved?.();
      } catch (err) { formError(f, err.message); }
    });
  });
}

/* ---------- payment details in the chat */
function payreqForm(deal, send) {
  const m = modal(`<h2>💳 To'lov rekvizitlari</h2>
    <form class="form" id="prForm" novalidate>
      <p class="muted">Xaridorga karta raqami va to'lov havolalari bilan karta boradi. U to'lagach, chek rasmini shu chatga yuboradi.</p>
      <div class="field"><label for="prAmt">To'lov summasi</label><input id="prAmt" inputmode="numeric" value="${deal?.total ? fmtMoney(deal.total) : ""}" placeholder="0"></div>
      <div class="form-error"></div>
      <div class="modal-foot">${isShopMember() ? "" : '<button type="button" class="btn" id="prSet">⚙ Rekvizitlar</button>'}<button class="btn btn-primary">Yuborish</button></div>
    </form>`);
  const f = $("#prForm", m);
  $("#prSet", m)?.addEventListener("click", () => { m.close(); crmSettings(); });
  f.addEventListener("submit", (e) => {
    e.preventDefault();
    withBusy(e.submitter, async () => {
      try { await send({ kind: "payreq", amount: $("#prAmt", f).value.replace(/\s/g, ""), dealId: deal?.id || null }); m.close(); }
      catch (err) { formError(f, err.message); }
    });
  });
}

function payreqCard(d, side) {
  return `<div class="cm-card cm-pay"><div class="cmp-h">💳 <b>To'lov rekvizitlari</b>${d.amount ? `<span class="cmi-p">${fmtPrice(d.amount)}</span>` : ""}</div>
    ${d.card ? `<div class="cmp-card"><span translate="no">${fmtCard(d.card)}</span><button type="button" class="btn sm" data-copy="${esc(d.card)}">Nusxalash</button></div>
      ${d.holder ? `<small translate="no">${esc(d.holder)}</small>` : ""}` : ""}
    ${d.click || d.payme ? `<div class="cmp-links">${d.click ? `<a class="btn sm" href="${esc(d.click)}" target="_blank" rel="noopener noreferrer">Click orqali</a>` : ""}${d.payme ? `<a class="btn sm" href="${esc(d.payme)}" target="_blank" rel="noopener noreferrer">Payme orqali</a>` : ""}</div>` : ""}
    ${d.note ? `<small class="muted">${esc(d.note)}</small>` : ""}
    ${side === "user" ? `<button type="button" class="btn sm btn-primary" data-paycheck="${d.dealId || ""}" data-amount="${d.amount || 0}">${RECEIPT_IC} Chekni yuborish</button>` : ""}
  </div>`;
}

/* the buyer sends the receipt photo */
function paycheckForm(pre, send) {
  const m = modal(`<h2>🧾 To'lov cheki</h2>
    <form class="form" id="pcForm" novalidate>
      <div class="field"><label>Chek rasmi *</label>
        <label class="btn sm dlv-up"><input type="file" id="pcFile" accept="image/*" hidden>📷 <span>Rasm tanlash</span></label>
        <div id="pcPrev" class="dlv-prev" hidden></div></div>
      <div class="field"><label for="pcAmt">To'langan summa</label><input id="pcAmt" inputmode="numeric" value="${pre?.amount ? fmtMoney(pre.amount) : ""}" placeholder="0"></div>
      <div class="form-error"></div>
      <div class="modal-foot"><button type="button" class="btn" data-x>Bekor qilish</button><button class="btn btn-primary">Yuborish</button></div>
    </form>`);
  const f = $("#pcForm", m);
  let image = "";
  $("#pcFile", f).addEventListener("change", async (e) => {
    const prev = $("#pcPrev", f);
    prev.hidden = false;
    prev.innerHTML = '<div class="skeleton" style="width:72px;height:72px;border-radius:10px"></div>';
    try { image = await uploadImage(e.target.files[0]); prev.innerHTML = `<img src="${esc(image)}" alt="">`; }
    catch (err) { image = ""; prev.hidden = true; formError(f, err.message); }
  });
  f.addEventListener("submit", (e) => {
    e.preventDefault();
    if (!image) return formError(f, tr("Chek rasmini yuklang"));
    withBusy(e.submitter, async () => {
      try { await send({ kind: "paycheck", image, amount: $("#pcAmt", f).value.replace(/\s/g, ""), dealId: pre?.dealId || null }); m.close(); }
      catch (err) { formError(f, err.message); }
    });
  });
}

function paycheckCard(d, side) {
  return `<div class="cm-card cm-pay"><div class="cmp-h">🧾 <b>To'lov cheki</b>${d.amount ? `<span class="cmi-p">${fmtPrice(d.amount)}</span>` : ""}</div>
    <img class="cm-img" src="${esc(d.image)}" data-full="${esc(d.image)}" alt="" loading="lazy">
    ${side === "shop" ? `<button type="button" class="btn sm btn-primary" data-confirm-pay="${d.dealId || ""}" data-amount="${d.amount || 0}">✅ To'lovni tasdiqlash</button>` : ""}
  </div>`;
}

/* ---------- rating after delivery */
function reviewCard(d, side) {
  const what = d.items?.length ? `<small translate="no">${d.items.map((i) => esc(i.title)).join(", ")}</small>` : "";
  if (d.rating) {
    return `<div class="cm-card cm-review"><b>${side === "user" ? "Bahoyingiz uchun rahmat!" : "Xaridor baho qo'ydi"}</b>${what}
      ${starsHtml(d.rating)}${d.text ? `<p translate="no">${esc(d.text)}</p>` : ""}
      ${side === "user" ? `<button type="button" class="link" data-rate="${d.rating}">O'zgartirish</button>` : ""}</div>`;
  }
  return `<div class="cm-card cm-review"><b>⭐ Buyurtmangizni baholang</b>${what}
    ${side === "user" ? `<div class="stars pick">${[1, 2, 3, 4, 5].map((i) => `<button type="button" data-rate="${i}" aria-label="${i} / 5">★</button>`).join("")}</div>`
      : '<small class="muted">Xaridordan baho so\'raldi</small>'}</div>`;
}

function rateForm(rating, d, done) {
  const m = modal(`<h2>Do'konni baholang</h2>
    <form class="form" id="rtForm" novalidate>
      <div class="stars pick big" id="rtStars">${[1, 2, 3, 4, 5].map((i) => `<button type="button" data-r="${i}" class="${i <= rating ? "on" : ""}" aria-label="${i} / 5">★</button>`).join("")}</div>
      <div class="field"><label for="rtText">Fikringiz</label><textarea id="rtText" rows="3" maxlength="1000" placeholder="Mahsulot, yetkazish, sotuvchi haqida">${esc(d.text || "")}</textarea></div>
      <div class="form-error"></div>
      <div class="modal-foot"><button type="button" class="btn" data-x>Bekor qilish</button><button class="btn btn-primary">Yuborish</button></div>
    </form>`);
  const f = $("#rtForm", m);
  $("#rtStars", m).addEventListener("click", (e) => {
    const b = e.target.closest("[data-r]");
    if (!b) return;
    rating = Number(b.dataset.r);
    $$("#rtStars [data-r]", m).forEach((x) => x.classList.toggle("on", Number(x.dataset.r) <= rating));
  });
  f.addEventListener("submit", (e) => {
    e.preventDefault();
    withBusy(e.submitter, async () => {
      try {
        const r = await api(`/api/deals/${d.dealId}/review`, { method: "POST", body: JSON.stringify({ rating, text: $("#rtText", f).value.trim() }) });
        m.close(); toast("Rahmat! Bahoyingiz saqlandi"); done?.(r);
      } catch (err) { formError(f, err.message); }
    });
  });
}

/* a receipt photo in the CRM history opens full size */
document.addEventListener("click", (e) => {
  const im = e.target.closest(".fe-img[data-full]");
  if (im) modal(`<img class="chat-full" src="${esc(im.dataset.full)}" alt="">`, { wide: true });
});

/* ================================================================ CRM views: segments, report, reviews */
const SEG_HINT = {
  vip: (r) => `${fmtPrice(r.vipSum)} dan ko'p yoki ${r.vipCount} martadan ko'p xarid qilganlar`,
  regular: () => "Kamida 2 marta xarid qilganlar",
  sleeping: (r) => `Xarid qilgan, lekin ${r.sleepDays} kundan beri olmaganlar — qaytarish vaqti`,
  asked: () => "Qiziqqan, lekin olmagan: bekor qilingan yoki javobsiz qolgan murojaatlar",
  new: () => "Hali bironta xarid qilmaganlar",
  all: () => "Barcha mijozlar",
};

async function crmSegmentsView(body, seg, setSeg) {
  const r = await api("/api/crm/segments" + (seg ? "?s=" + seg : ""));
  const cur = r.segments.find((x) => x.key === seg);
  body.innerHTML = `<div class="seg-grid">${r.segments.map((x) => `<button type="button" class="seg-card ${x.key === seg ? "on" : ""}" data-seg="${x.key}">
      <b>${x.label}</b><span class="seg-n">${x.count}</span><small>${SEG_HINT[x.key](r.rules)}</small></button>`).join("")}</div>
    ${cur ? `<section class="fsec seg-sel">
      <header class="seg-head"><h3>${cur.label} · ${cur.count}</h3>
        ${!canManageCrm() ? "" : `<button type="button" class="btn btn-primary sm" id="segSend" ${cur.reachable ? "" : "disabled"}>📣 Xabar yuborish (${cur.reachable})</button>`}</header>
      ${cur.reachable < cur.count ? `<p class="muted">Xabar faqat sizga chatda yozgan ${cur.reachable} ta mijozga boradi — boshqalariga qo'ng'iroq qiling.</p>` : ""}
      ${r.clients.length ? `<div class="tbl-wrap"><table class="otbl"><thead><tr><th>Mijoz</th><th>Xaridlar</th><th>Jami</th><th>Oxirgi xarid</th><th></th></tr></thead><tbody>
        ${r.clients.map((c) => `<tr data-client="${c.id}"><td><b translate="no">${esc(c.name)}</b><small class="muted">${esc(c.phone || "")}</small></td>
          <td>${c.wonCount}</td><td>${fmtPrice(c.wonSum)}</td><td>${c.lastWon ? fmtDate(c.lastWon).split(",")[0] : "—"}</td>
          <td class="acts">${c.convId ? `<a class="icon-btn sm" href="/seller/chats?c=${c.convId}" data-link title="Chat" aria-label="Chat">${icon("chat", 16)}</a>` : ""}
            ${c.phone ? `<a class="icon-btn sm" href="${telHref(c.phone)}" title="Qo'ng'iroq" aria-label="Qo'ng'iroq">${icon("phone", 16)}</a>` : ""}</td></tr>`).join("")}
      </tbody></table></div>` : '<p class="muted">Bu segmentda mijoz yo\'q.</p>'}
    </section>` : '<p class="muted seg-pick">Segmentni tanlang — mijozlar ro\'yxati va ularga xabar yuborish chiqadi.</p>'}
    ${r.broadcasts.length ? `<section class="fsec"><h3>Yuborilgan xabarlar</h3><ol class="feed">${r.broadcasts.map((b) => `<li><span class="fe-ic">📣</span><div>
      <b>${(r.segments.find((x) => x.key === b.segment) || {}).label || (b.segment === "picked" ? "Tanlangan mijozlar" : b.segment)} · ${b.sent} ta mijozga</b><p translate="no">${esc(b.text)}</p><small>${fmtDate(b.at)}</small></div></li>`).join("")}</ol></section>` : ""}`;
  body.onclick = (e) => {
    const sc = e.target.closest("[data-seg]");
    if (sc) return setSeg(sc.dataset.seg === seg ? "" : sc.dataset.seg);
    if (e.target.closest("#segSend")) return broadcastForm(cur, r.nextAt, () => setSeg(seg));
    if (e.target.closest("a")) return;
    const row = e.target.closest("[data-client]");
    if (row) clientDrawer(Number(row.dataset.client), () => setSeg(seg));
  };
}

function broadcastForm(seg, nextAt, done, ids = null) {   // ids: the clients ticked in the list instead of a segment
  const m = modal(`<h2>📣 ${esc(seg.label)}: xabar</h2>
    <form class="form" id="bcForm" novalidate>
      <p class="muted">Xabar ${seg.reachable} ta mijozga chat orqali boradi. <code>{ism}</code> — har bir mijozning ismi bilan almashtiriladi.
        Spam bo'lmasligi uchun ommaviy xabar 6 soatda bir marta yuboriladi.</p>
      ${nextAt ? `<div class="form-error show">Keyingi ommaviy xabar: ${fmtDate(nextAt)} dan keyin</div>` : ""}
      <div class="field"><label for="bcText">Xabar *</label><textarea id="bcText" rows="5" maxlength="1000" placeholder="Assalomu alaykum, {ism}! Yangi kolleksiya keldi — sizga 10% chegirma…"></textarea></div>
      <div class="form-error"></div>
      <div class="modal-foot"><button type="button" class="btn" data-x>Bekor qilish</button><button class="btn btn-primary" ${nextAt ? "disabled" : ""}>Yuborish</button></div>
    </form>`);
  const f = $("#bcForm", m);
  f.addEventListener("submit", (e) => {
    e.preventDefault();
    if (!confirm(tr("{} ta mijozga xabar yuborilsinmi?").replace("{}", seg.reachable))) return;
    withBusy(e.submitter, async () => {
      try {
        const text = $("#bcText", f).value.trim();
        const r = await post("/api/crm/broadcast", ids ? { ids, text } : { segment: seg.key, text });
        m.close(); toast(tr("Yuborildi: {} ta mijozga").replace("{}", r.sent)); done?.();
      } catch (err) { formError(f, err.message); }
    });
  });
}

/* ---------- report */
const fmtWait = (s) => (s == null ? "—" : s < 60 ? s + " son" : s < 3600 ? Math.round(s / 60) + " daq" : s < 86400 ? (s / 3600).toFixed(1).replace(".0", "") + " soat" : Math.round(s / 86400) + " kun");
const REPORT_DAYS = [[7, "7 kun"], [30, "30 kun"], [90, "90 kun"], [365, "1 yil"]];

function barsHtml(rows, total) {
  const max = Math.max(1, ...rows.map((x) => x.n));
  return `<div class="hbars">${rows.map((x) => `<div class="hb"><span class="hb-l">${esc(x.label)}</span>
    <span class="hb-t"><i style="width:${Math.max(2, (x.n / max) * 100)}%"></i></span><b>${x.n}${total ? ` <small>${Math.round((x.n * 100) / total)}%</small>` : ""}</b></div>`).join("")}</div>`;
}

async function crmReportView(body, days, setDays) {
  const r = await api("/api/crm/report?days=" + days);
  const max = Math.max(1, ...r.series.map((x) => x.sum));
  const lostT = r.lostReasons.reduce((a, x) => a + x.n, 0), retT = r.returnReasons.reduce((a, x) => a + x.n, 0);
  body.innerHTML = `<div class="rep-top"><div class="chips">${REPORT_DAYS.map(([d, l]) => `<button type="button" class="chip ${d === days ? "active" : ""}" data-days="${d}">${l}</button>`).join("")}</div>
      ${!canManageCrm() ? "" : `<a class="btn sm" href="/api/crm/export" download>⬇ Excel'ga yuklab olish</a>`}</div>
    <div class="crm-kpis">
      <div class="ck"><small>Daromad</small><b>${fmtPrice(r.revenue)}</b><em>${r.won} ta sotuv</em></div>
      <div class="ck"><small>O'rtacha chek</small><b>${fmtPrice(r.avgCheck)}</b><em>&nbsp;</em></div>
      <div class="ck"><small>Konversiya</small><b>${r.conversion == null ? "—" : r.conversion + "%"}</b><em>${r.leads} ta murojaat · ${r.lost} bekor</em></div>
      <div class="ck"><small>Javob berish vaqti</small><b>${fmtWait(r.responseMedian)}</b><em>o'rtacha (mediana)</em></div>
      <div class="ck"><small>Reyting</small><b>${r.rating.avg ? "★ " + r.rating.avg : "—"}</b><em>${r.rating.count} ta baho</em></div>
    </div>
    <section class="fsec"><h3>Kunlik daromad</h3>
      ${r.revenue ? `<div class="vbars" role="img" aria-label="Kunlik daromad">${r.series.map((x) => `<div class="vb" tabindex="0"><i style="height:${x.sum ? Math.max(3, (x.sum / max) * 100) : 0}%"></i>
        <span class="vb-tip"><b>${fmtPrice(x.sum)}</b>${fmtDate(x.day).split(",")[0]}</span></div>`).join("")}</div>
        <div class="vb-axis"><span>${fmtDate(r.series[0].day).split(",")[0]}</span><span>${fmtDate(r.series[r.series.length - 1].day).split(",")[0]}</span></div>`
        : '<p class="muted">Bu davrda sotuv yo\'q.</p>'}
    </section>
    <section class="fsec"><h3>Mahsulotlar: so'ralgan va sotilgan</h3>
      ${r.products.length ? `<div class="tbl-wrap"><table class="otbl"><thead><tr><th>Mahsulot</th><th>So'ralgan</th><th>Sotilgan</th><th>Konversiya</th></tr></thead><tbody>
        ${r.products.map((p) => `<tr><td><a href="/p/${p.itemId}" data-link translate="no">${esc(p.title)}</a></td><td>${p.asked}</td><td>${p.sold}</td>
          <td>${p.asked ? `<span class="${p.sold / p.asked < 0.2 && p.asked >= 3 ? "warn-t" : ""}">${Math.round(Math.min(100, (p.sold * 100) / p.asked))}%</span>` : "—"}</td></tr>`).join("")}
      </tbody></table></div><p class="muted">Ko'p so'ralib, kam sotilayotgan mahsulot — narxi, rasmi yoki tavsifini qayta ko'rib chiqing.</p>` : '<p class="muted">Ma\'lumot yo\'q.</p>'}
    </section>
    <div class="rep-2">
      <section class="fsec"><h3>Bekor qilish sabablari</h3>${lostT ? barsHtml(r.lostReasons, lostT) : '<p class="muted">Bekor qilingan kelishuv yo\'q 🎉</p>'}</section>
      <section class="fsec"><h3>Vozvrat sabablari</h3>${retT ? barsHtml(r.returnReasons, retT) : '<p class="muted">Vozvrat yo\'q 🎉</p>'}</section>
    </div>
    <section class="fsec"><h3>Murojaatlar manbasi</h3>${r.sources.length ? barsHtml(r.sources.map((x) => ({ label: CRM_SOURCE[x.key] || x.key, n: x.n })), r.leads) : '<p class="muted">Ma\'lumot yo\'q.</p>'}</section>`;
  body.onclick = (e) => { const b = e.target.closest("[data-days]"); if (b) setDays(Number(b.dataset.days)); };
}

/* ---------- reviews: the seller reads and answers */
async function crmReviewsView(body) {
  const r = await api("/api/crm/reviews");
  body.innerHTML = `<div class="rv-sum">${starsHtml(Math.round(r.rating.avg || 0), "big")} <b>${r.rating.avg || "—"}</b> <span class="muted">${r.rating.count} ta baho</span></div>
    ${r.reviews.length ? `<div class="rv-list">${r.reviews.map((v) => `<article class="rv" data-rv="${v.id}"><header>${starsHtml(v.rating)}
        ${v.clientId ? `<button type="button" class="link" data-client="${v.clientId}" translate="no">${esc(v.user)}</button>` : `<b translate="no">${esc(v.user)}</b>`}
        <small>Buyurtma #${v.dealId} · ${fmtDate(v.createdAt).split(",")[0]}</small></header>
      ${v.text ? `<p translate="no">${esc(v.text)}</p>` : ""}
      ${v.reply ? `<div class="rv-reply"><b>Sizning javobingiz</b><p translate="no">${esc(v.reply)}</p></div>` : ""}
      <div><button type="button" class="btn sm" data-reply="${v.id}">${v.reply ? "Javobni tahrirlash" : "Javob yozish"}</button></div></article>`).join("")}</div>`
      : '<div class="empty"><div class="big">⭐</div><p>Hali baholar yo\'q. «Yetkazildi» bosilgach, xaridordan chatda baho so\'raladi.</p></div>'}`;
  body.onclick = (e) => {
    const cl = e.target.closest("[data-client]");
    if (cl) return clientDrawer(Number(cl.dataset.client));
    const b = e.target.closest("[data-reply]");
    if (!b) return;
    const v = r.reviews.find((x) => x.id === Number(b.dataset.reply));
    const m = modal(`<h2>Baho javobi</h2><form class="form" id="rrForm" novalidate>
      <div class="field"><label for="rrText">Javobingiz (do'kon sahifasida ko'rinadi)</label><textarea id="rrText" rows="4" maxlength="1000">${esc(v.reply)}</textarea></div>
      <div class="form-error"></div><div class="modal-foot"><button type="button" class="btn" data-x>Bekor qilish</button><button class="btn btn-primary">Saqlash</button></div></form>`);
    const f = $("#rrForm", m);
    f.addEventListener("submit", (ev) => {
      ev.preventDefault();
      withBusy(ev.submitter, async () => {
        try { await api("/api/crm/reviews/" + v.id, { method: "PUT", body: JSON.stringify({ reply: $("#rrText", f).value.trim() }) }); m.close(); toast("Saqlandi"); crmReviewsView(body); }
        catch (err) { formError(f, err.message); }
      });
    });
  };
}


/* ---------- «Xodimlar»: the owner adds staff by e-mail and gives each a role (Menejer / Sotuvchi) */
async function sellerStaff(box) {
  const roleOpts = (cur) => Object.entries(STAFF_ROLES).map(([k, [l]]) => `<option value="${k}" ${k === cur ? "selected" : ""}>${l}</option>`).join("");
  const ROLE_IC = { manager: "users", seller: "pos", owner: "store" };
  const roleCard = (k, l, h) => `<div class="st-role st-${k}"><div class="st-role-h"><span class="st-role-ic">${icon(ROLE_IC[k] || "user", 18)}</span><b>${l}</b></div><p>${h}</p></div>`;
  box.innerHTML = `<div class="st-roles">${Object.entries(STAFF_ROLES).map(([k, [l, h]]) => roleCard(k, l, h)).join("")}
      ${roleCard("owner", "Do'kon egasi (siz)", "Hammasi: mahsulotlar, videolar, do'kon sozlamalari, hujjatlar, rekvizitlar va xodimlar.")}</div>
    <form class="st-add" id="stAdd" novalidate>
      <h3>${icon("plus", 18)} Xodim qo'shish</h3>
      <div class="st-add-row">
        <label class="st-in">${icon("user", 18)}<input type="text" name="who" maxlength="120" placeholder="E-pochta yoki @telegram" autocomplete="off" autocapitalize="off" spellcheck="false" required aria-label="E-pochta yoki Telegram username"></label>
        <select name="role" class="st-sel" aria-label="Rol">${roleOpts("seller")}</select>
        <button class="btn btn-primary">${icon("plus", 18)} Qo'shish</button>
      </div>
      <p class="muted">Faqat myshop.uz'da ro'yxatdan o'tgan foydalanuvchini qo'shish mumkin — uning e-pochtasi yoki Telegram @username'ini yozing. Xodim saytga kirganda «Sotuvchi kabineti» ochiladi. Ko'pi bilan 10 ta xodim.</p>
    </form>
    <div id="stList" class="st-list"><div class="skeleton" style="height:120px;border-radius:14px"></div></div>`;
  const draw = (list) => {
    $("#stList", box).innerHTML = `<div class="st-row st-me"><span class="avatar sm">${esc((state.me.name || "?")[0].toUpperCase())}</span>
        <div class="st-who"><b translate="no">${esc(state.me.name)}</b><small translate="no">${esc(state.me.email || "")}</small></div>
        <span class="st-owner-tag">${icon("store", 14)} Egasi</span></div>
      ${list.map((t) => `<div class="st-row" data-sid="${t.id}"><span class="avatar sm">${esc((t.name || t.email)[0].toUpperCase())}</span>
        <div class="st-who"><b translate="no">${esc(t.name || t.email)}</b><small><span translate="no">${esc(t.email)}</span> · ${t.joined ? (t.lastSeen ? `faol: ${timeAgo(t.lastSeen)}` : "kirgan") : `<em class="st-wait">hali kirmagan</em>`}</small></div>
        <div class="st-stats"><span title="Ochiq kelishuvlar"><b>${t.openDeals}</b> ochiq</span><span title="Sotildi · 30 kun"><b>${t.won30}</b> sotuv · ${fmtPrice(t.revenue30)}</span></div>
        <select class="st-sel st-rolesel" data-role="${t.id}" aria-label="Rol">${roleOpts(t.role)}</select>
        <button type="button" class="icon-btn sm" data-st-rm="${t.id}" aria-label="Olib tashlash" title="Olib tashlash">${icon("trash", 16)}</button></div>`).join("")}
      ${list.length ? "" : '<p class="muted st-empty">Hozircha faqat siz. Yuqorida xodimning e-pochtasini kiriting va rolini tanlang.</p>'}`;
  };
  const load = () => api("/api/crm/team").then(draw).catch((e) => { $("#stList", box).innerHTML = `<p class="form-error show">${esc(e.message)}</p>`; });
  load();
  const f = $("#stAdd", box);
  f.addEventListener("submit", (e) => {
    e.preventDefault();
    withBusy($("button", f), async () => {
      try { draw(await post("/api/crm/team", { who: f.who.value.trim(), role: f.role.value })); f.who.value = ""; toast("Xodim qo'shildi"); }
      catch (err) { toast(err.message); }
    });
  });
  $("#stList", box).addEventListener("change", async (e) => {
    const sel = e.target.closest("[data-role]");
    if (!sel) return;
    try { draw(await api("/api/crm/team/" + sel.dataset.role, { method: "PUT", body: JSON.stringify({ role: sel.value }) })); toast("Rol o'zgartirildi"); }
    catch (err) { toast(err.message); load(); }
  });
  $("#stList", box).addEventListener("click", async (e) => {
    const b = e.target.closest("[data-st-rm]");
    if (!b || !confirm(tr("Xodim jamoadan chiqarilsinmi? Unga biriktirilgan kelishuvlar sizga qaytadi."))) return;
    try { draw(await api("/api/crm/team/" + b.dataset.stRm, { method: "DELETE" })); } catch (err) { toast(err.message); }
  });
}
