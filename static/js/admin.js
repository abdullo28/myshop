"use strict";
/* admin panel */

const ADMIN_TABS = [
  ["", "Statistika", "chart"], ["users", "Foydalanuvchilar", "users"], ["shops", "Do'konlar", "store"],
  ["orders", "Buyurtmalar", "orders"], ["videos", "Videolar", "feed"],
];

page(/^\/admin(?:\/(\w+))?$/, (m) => {
  const tab = m[1] || "";
  app.innerHTML = `<div class="page cabinet">
    <div class="cab-head"><div class="cab-shop">${avatarHtml("A", "", "avatar")}<div><b>Admin panel</b><small>myshop.uz boshqaruvi</small></div></div></div>
    <nav class="ptabs">${ADMIN_TABS.map(([t, l, ic]) => `<a href="/admin${t ? "/" + t : ""}" data-link class="${t === tab ? "active" : ""}">${icon(ic, 18)} ${l}</a>`).join("")}</nav>
    <div id="admBody"><div class="skeleton" style="height:200px;border-radius:18px"></div></div>
  </div>`;
  const fn = { "": adminStats, users: adminUsers, shops: adminShops, orders: adminOrders, videos: adminVideos }[tab] || adminStats;
  fn($("#admBody")).catch((err) => { $("#admBody").innerHTML = `<div class="form-error show">${esc(err.message)}</div>`; });
}, { auth: true, role: "admin" });

async function adminStats(box) {
  const s = await api("/api/admin/stats");
  box.innerHTML = `<div class="stats">
    <a class="stat" href="/admin/users" data-link><small>Foydalanuvchilar</small><b>${s.users}</b><em>+${s.newUsers7d} so'nggi 7 kunda</em></a>
    <a class="stat" href="/admin/users?role=seller" data-link><small>Sotuvchilar</small><b>${s.sellers}</b></a>
    <a class="stat" href="/admin/shops" data-link><small>Do'konlar</small><b>${s.shops}</b></a>
    <div class="stat"><small>Mahsulotlar</small><b>${s.items}</b></div>
    <a class="stat" href="/admin/videos" data-link><small>Videolar</small><b>${s.videos}</b></a>
    <a class="stat" href="/admin/orders" data-link><small>Buyurtmalar</small><b>${s.orders}</b></a>
    <a class="stat accent" href="/admin/orders?status=new" data-link><small>Yangi buyurtmalar</small><b>${s.ordersNew}</b></a>
    <div class="stat"><small>Aylanma (yetkazilgan)</small><b>${fmtPrice(s.revenue)}</b></div>
    <div class="stat"><small>Administratorlar</small><b>${s.admins}</b></div>
    <div class="stat"><small>Bloklangan</small><b>${s.blocked}</b></div>
  </div>`;
}

async function adminUsers(box) {
  const params = new URLSearchParams(location.search);
  box.innerHTML = `<div class="bar">
      <input class="bar-search" id="uq" placeholder="Ism, pochta, telefon, @username…" value="${esc(params.get("q") || "")}">
      <select id="urole"><option value="">Barcha rollar</option>${Object.entries(ROLE_NAME).map(([k, l]) => `<option value="${k}" ${params.get("role") === k ? "selected" : ""}>${l}</option>`).join("")}</select>
    </div><div id="uList"></div>`;
  const load = async () => {
    const q = new URLSearchParams();
    if ($("#uq").value.trim()) q.set("q", $("#uq").value.trim());
    if ($("#urole").value) q.set("role", $("#urole").value);
    const users = await api("/api/admin/users?" + q);
    $("#uList").innerHTML = `<div class="tbl-wrap"><table class="tbl">
      <thead><tr><th>Foydalanuvchi</th><th>Kirish</th><th>Telefon</th><th>Do'kon</th><th>Rol</th><th>Holat</th></tr></thead>
      <tbody>${users.map((u) => `<tr data-id="${u.id}">
        <td><div class="ucell">${avatarHtml(u.name, u.avatar, "avatar sm")}<div><b>${esc(u.name || "—")}</b><small>#${u.id} · ${fmtDate(u.createdAt).split(",")[0]}</small></div></div></td>
        <td>${u.email ? `<div>${esc(u.email)}</div>` : ""}${u.hasTelegram ? `<div class="muted">Telegram${u.tgUsername ? " @" + esc(u.tgUsername) : ""}</div>` : ""}</td>
        <td>${esc(u.phone || "—")}</td>
        <td>${u.shop ? `<a href="/s/${esc(u.shop.slug)}" data-link>${esc(u.shop.name)}</a>` : "—"}</td>
        <td><select data-do="role" ${u.id === state.me.id ? "disabled" : ""}>${Object.entries(ROLE_NAME).map(([k, l]) => `<option value="${k}" ${u.role === k ? "selected" : ""}>${l}</option>`).join("")}</select></td>
        <td>${u.id === state.me.id ? '<span class="muted">Siz</span>'
          : `<button class="btn sm ${u.blocked ? "" : "danger"}" data-do="block">${u.blocked ? "Blokdan chiqarish" : "Bloklash"}</button>`}</td>
      </tr>`).join("")}</tbody></table></div>
      ${users.length ? "" : '<div class="empty"><p>Hech kim topilmadi</p></div>'}`;
    return users;
  };
  let users = await load();
  let t;
  $("#uq").addEventListener("input", () => { clearTimeout(t); t = setTimeout(async () => { users = await load(); }, 300); });
  $("#urole").addEventListener("change", async () => { users = await load(); });
  $("#uList").addEventListener("change", async (e) => {
    if (e.target.dataset.do !== "role") return;
    const id = Number(e.target.closest("tr").dataset.id);
    try { await post(`/api/admin/users/${id}`, { role: e.target.value }); toast("Rol o'zgartirildi"); }
    catch (err) { toast(err.message); users = await load(); }
  });
  $("#uList").addEventListener("click", async (e) => {
    const b = e.target.closest('[data-do="block"]');
    if (!b) return;
    const id = Number(b.closest("tr").dataset.id);
    const u = users.find((x) => x.id === id);
    if (!u.blocked && !confirm(`${u.name} bloklansinmi? U tizimdan chiqariladi.`)) return;
    try { await post(`/api/admin/users/${id}`, { blocked: !u.blocked }); toast(u.blocked ? "Blokdan chiqarildi" : "Bloklandi"); users = await load(); }
    catch (err) { toast(err.message); }
  });
}

async function adminShops(box) {
  const load = async () => {
    const shops = await api("/api/admin/shops");
    box.innerHTML = shops.length ? `<div class="tbl-wrap"><table class="tbl">
      <thead><tr><th>Do'kon</th><th>Egasi</th><th>Mahsulot</th><th>Buyurtma</th><th>Aylanma</th><th>Obunachi</th><th>Holat</th></tr></thead>
      <tbody>${shops.map((sh) => `<tr data-id="${sh.id}">
        <td><a class="ucell" href="/s/${esc(sh.slug)}" data-link>${avatarHtml(sh.name, sh.logo, "avatar sm")}<div><b>${esc(sh.name)}</b><small>@${esc(sh.slug)} · ${esc(sh.phone || "")}</small></div></a></td>
        <td>${esc(sh.owner.name)}<small class="muted" style="display:block">${esc(sh.owner.email || (sh.owner.tg ? "@" + sh.owner.tg : ""))}</small></td>
        <td>${sh.items}</td><td>${sh.orders}</td><td>${fmtPrice(sh.revenue)}</td><td>${sh.subscribers}</td>
        <td><button class="btn sm ${sh.status === "active" ? "danger" : ""}" data-do="toggle" data-st="${sh.status}">${sh.status === "active" ? "Bloklash" : "Faollashtirish"}</button></td>
      </tr>`).join("")}</tbody></table></div>` : '<div class="empty"><div class="big">🏪</div><p>Hali do\'konlar yo\'q</p></div>';
  };
  await load();
  box.addEventListener("click", async (e) => {
    const b = e.target.closest('[data-do="toggle"]');
    if (!b) return;
    const next = b.dataset.st === "active" ? "blocked" : "active";
    if (next === "blocked" && !confirm("Do'kon bloklansinmi? Uning videolari va mahsulotlari yashiriladi.")) return;
    try { await post(`/api/admin/shops/${b.closest("tr").dataset.id}`, { status: next }); toast("Saqlandi"); load(); }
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
  const load = async () => {
    const vids = await api("/api/admin/videos");
    state.grid = vids;
    box.innerHTML = vids.length ? `<div class="grid">${vids.map((v) => `<div class="card-wrap">${cardHtml(v)}
      <button class="icon-btn del-video" data-vid="${v.id}" title="O'chirish">${I.trash}</button></div>`).join("")}</div>`
      : '<div class="empty"><div class="big">🎬</div><p>Videolar yo\'q</p></div>';
  };
  await load();
  box.addEventListener("click", async (e) => {
    const b = e.target.closest(".del-video");
    if (!b || !confirm("Video o'chirilsinmi?")) return;
    try { await api(`/api/videos/${b.dataset.vid}`, { method: "DELETE" }); toast("O'chirildi"); load(); }
    catch (err) { toast(err.message); }
  });
}
