"use strict";
/* core: helpers, icons, state, auth, cart, router, page chrome */

/* ================================================================ helpers */
const $ = (sel, root = document) => root.querySelector(sel);
const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];
const debounce = (fn, ms = 250) => { let t; return (...a) => { clearTimeout(t); t = setTimeout(() => fn(...a), ms); }; };
const app = $("#app");

const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({
  "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;",
}[c]));
const fmtMoney = (n) => String(n).replace(/\B(?=(\d{3})+(?!\d))/g, " ");
const digits = (v) => String(v ?? "").replace(/\D/g, "").slice(0, 11);
/* money inputs (.money / [data-money]) show «1 250 000» while typing */
document.addEventListener("input", (e) => { if (e.target.matches?.(".money, [data-money]")) { const d = digits(e.target.value); e.target.value = d ? fmtMoney(Number(d)) : ""; } });
const fmtPrice = (n) => n == null ? "" : fmtMoney(n) + " so'm";
const fmtNum = (n) => n >= 1e6 ? (n / 1e6).toFixed(1) + "M" : n >= 1000 ? (n / 1000).toFixed(n >= 10000 ? 0 : 1) + "K" : String(n);
const fmtDate = (t) => new Date(t * 1000).toLocaleString("ru-RU", { day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit" });
const fmtDay = (iso) => { const [y, m, d] = iso.split("-"); return `${d}.${m}.${y}`; };
const timeAgo = (t) => {
  const d = Math.max(0, Date.now() / 1000 - t);
  if (d < 60) return "hozirgina";
  if (d < 3600) return Math.floor(d / 60) + " daq oldin";
  if (d < 86400) return Math.floor(d / 3600) + " soat oldin";
  return Math.floor(d / 86400) + " kun oldin";
};

async function api(path, opts = {}) {
  const res = await fetch(path, {
    ...opts,
    headers: opts.body instanceof Blob ? opts.headers : { "Content-Type": "application/json", ...(opts.headers || {}) },
  });
  const data = await res.json().catch(() => ({}));
  if (res.status === 401 && state.me) { state.me = null; renderChrome(); }
  if (res.status === 503 && !isStaff() && !state.config?.maintenance?.on) location.reload();   // the site was just closed for maintenance
  if (!res.ok) throw new Error(data.error || "Xatolik yuz berdi");
  return data;
}
const post = (path, body, method = "POST") => api(path, { method, body: JSON.stringify(body || {}) });

async function uploadImage(file) {
  if (!file) return null;
  if (file.size > 5 * 1024 * 1024) throw new Error("Rasm 5 MB dan oshmasin");
  const r = await api("/api/upload", { method: "POST", body: file, headers: { "Content-Type": file.type || "application/octet-stream" } });
  return r.url;
}

let toastTimer;
function toast(msg) {
  const t = $("#toast");
  t.textContent = msg;
  t.classList.add("show");
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => t.classList.remove("show"), 2400);
}

const store = {
  get(k, d) { try { return JSON.parse(localStorage.getItem(k)) ?? d; } catch { return d; } },
  set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch {} },
};

function avatarHtml(name, img = "", cls = "avatar") {
  if (img) return `<img class="${cls}" src="${esc(img)}" alt="" referrerpolicy="no-referrer">`;
  const n = (name || "?").replace(/^@/, "");
  let h = 0;
  for (const ch of n) h = (h * 31 + ch.charCodeAt(0)) % 360;
  return `<span class="${cls}" style="background:hsl(${h} 55% 45%)">${esc(n[0]?.toUpperCase() || "?")}</span>`;
}

function formError(form, msg) {
  let box = form.querySelector(".form-error");
  if (!box) { box = document.createElement("div"); box.className = "form-error"; form.appendChild(box); }
  box.textContent = msg;
  box.classList.toggle("show", !!msg);
  if (msg) box.scrollIntoView({ block: "center", behavior: "smooth" });
}

async function withBusy(btn, fn) {
  const label = btn.innerHTML;
  btn.disabled = true;
  btn.textContent = "Kuting…";
  try { return await fn(); } finally { btn.disabled = false; btn.innerHTML = label; }
}

function copyText(text) {
  navigator.clipboard?.writeText(text).then(() => toast("Nusxalandi"), () => toast(text));
}

/* simple modal on <dialog> */
function modal(html, { wide = false, drawer = false, sheet = false } = {}) {
  const d = document.createElement("dialog");
  d.className = "modal" + (wide ? " wide" : "") + (drawer ? " drawer" : "") + (sheet ? " sheet" : "");
  d.innerHTML = `<button class="modal-x" aria-label="Yopish" value="close">${I.close}</button>${html}`;
  document.body.appendChild(d);
  d.querySelector(".modal-x").addEventListener("click", () => d.close());
  d.addEventListener("close", () => d.remove());
  d.addEventListener("click", (e) => { if (e.target === d || e.target.closest("[data-x]")) d.close(); });   // backdrop or any «Bekor qilish» [data-x]
  d.showModal();
  return d;
}

/* ================================================================ icons */
const I = {
  feed: '<svg viewBox="0 0 24 24" fill="currentColor"><path d="M6 3h12a1 1 0 0 1 0 2H6a1 1 0 0 1 0-2zM5 7h14a3 3 0 0 1 3 3v9a3 3 0 0 1-3 3H5a3 3 0 0 1-3-3v-9a3 3 0 0 1 3-3zm5 4.3v6.4c0 .4.4.6.7.4l5-3.2a.5.5 0 0 0 0-.8l-5-3.2a.5.5 0 0 0-.7.4z"/></svg>',
  explore: '<svg viewBox="0 0 24 24" fill="currentColor"><path d="M4 3h6a1 1 0 0 1 1 1v6a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1zm10 0h6a1 1 0 0 1 1 1v6a1 1 0 0 1-1 1h-6a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1zM4 13h6a1 1 0 0 1 1 1v6a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1v-6a1 1 0 0 1 1-1zm10 0h6a1 1 0 0 1 1 1v6a1 1 0 0 1-1 1h-6a1 1 0 0 1-1-1v-6a1 1 0 0 1 1-1z"/></svg>',
  star: '<svg viewBox="0 0 24 24" fill="currentColor"><path d="m12 2.8 2.8 5.8 6.3.9-4.6 4.4 1.1 6.3L12 17.2l-5.6 3 1.1-6.3L2.9 9.5l6.3-.9z"/></svg>',
  bookmark: '<svg viewBox="0 0 24 24" fill="currentColor"><path d="M6 2h12a2 2 0 0 1 2 2v17.2a.8.8 0 0 1-1.3.6L12 17l-6.7 4.8a.8.8 0 0 1-1.3-.6V4a2 2 0 0 1 2-2z"/></svg>',
  plus: '<svg viewBox="0 0 24 24" fill="currentColor"><path d="M12 2a10 10 0 1 1 0 20 10 10 0 0 1 0-20zm0 5a1 1 0 0 0-1 1v3H8a1 1 0 0 0 0 2h3v3a1 1 0 0 0 2 0v-3h3a1 1 0 0 0 0-2h-3V8a1 1 0 0 0-1-1z"/></svg>',
  heart: '<svg viewBox="0 0 24 24" fill="currentColor"><path d="M12 21s-7.5-4.6-9.6-9.2C.9 8.4 3 4.5 6.8 4.5c2.1 0 3.6 1.2 5.2 3 1.6-1.8 3.1-3 5.2-3 3.8 0 5.9 3.9 4.4 7.3C19.5 16.4 12 21 12 21z"/></svg>',
  chat: '<svg viewBox="0 0 24 24" fill="currentColor"><path d="M5 3h14a3 3 0 0 1 3 3v9a3 3 0 0 1-3 3h-6.6l-4.8 3.6A1 1 0 0 1 6 21v-3H5a3 3 0 0 1-3-3V6a3 3 0 0 1 3-3zm2.5 6.5a1.5 1.5 0 1 0 0 3 1.5 1.5 0 0 0 0-3zm4.5 0a1.5 1.5 0 1 0 0 3 1.5 1.5 0 0 0 0-3zm4.5 0a1.5 1.5 0 1 0 0 3 1.5 1.5 0 0 0 0-3z"/></svg>',
  comment: '<svg viewBox="0 0 24 24" fill="currentColor"><path d="M12 3c5 0 9 3.6 9 8s-4 8-9 8c-1 0-2-.1-2.9-.4L4.5 20.5c-.5.2-1-.2-.9-.7l.9-3.4A7.6 7.6 0 0 1 3 11c0-4.4 4-8 9-8z"/></svg>',
  share: '<svg viewBox="0 0 24 24" fill="currentColor"><path d="M13 4.6V8C6.5 8.5 3.5 13 3 19.4c0 .5.6.7.9.3C6.2 16.6 9 15.3 13 15.2v3.2c0 .6.7.9 1.2.5l7.2-6.5c.3-.3.3-.8 0-1.1l-7.2-7.2c-.5-.4-1.2-.1-1.2.5z"/></svg>',
  more: '<svg viewBox="0 0 24 24" fill="currentColor"><circle cx="5" cy="12" r="2.2"/><circle cx="12" cy="12" r="2.2"/><circle cx="19" cy="12" r="2.2"/></svg>',
  up: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><path d="M12 19V5M5 12l7-7 7 7"/></svg>',
  down: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><path d="M12 5v14M5 12l7 7 7-7"/></svg>',
  soundOff: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round" stroke-linecap="round"><path d="M4 9h3.5L12 5v14l-4.5-4H4z" fill="currentColor" fill-opacity=".15"/><path d="m16 9.5 5 5m0-5-5 5"/></svg>',
  soundOn: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round" stroke-linecap="round"><path d="M4 9h3.5L12 5v14l-4.5-4H4z" fill="currentColor" fill-opacity=".15"/><path d="M16 8.5a5 5 0 0 1 0 7M18.8 6a8.5 8.5 0 0 1 0 12"/></svg>',
  cart: '<svg viewBox="0 0 24 24" fill="currentColor"><path d="M2.5 3h2.1c.7 0 1.3.5 1.5 1.2L6.4 6H20a1 1 0 0 1 1 1.2l-1.4 7A2 2 0 0 1 17.6 16H8.5a2 2 0 0 1-2-1.6L4.4 5H2.5a1 1 0 0 1 0-2zM9 18a2 2 0 1 1 0 4 2 2 0 0 1 0-4zm8 0a2 2 0 1 1 0 4 2 2 0 0 1 0-4z"/></svg>',
  cartPlus: '<svg viewBox="0 0 24 24" fill="currentColor"><path d="M2.5 3h2.1c.7 0 1.3.5 1.5 1.2L6.4 6H20a1 1 0 0 1 1 1.2l-1.4 7A2 2 0 0 1 17.6 16H8.5a2 2 0 0 1-2-1.6L4.4 5H2.5a1 1 0 0 1 0-2zM9 18a2 2 0 1 1 0 4 2 2 0 0 1 0-4zm8 0a2 2 0 1 1 0 4 2 2 0 0 1 0-4zm-4.5-9.5a.8.8 0 0 0-.8.8v1.4h-1.4a.8.8 0 0 0 0 1.6h1.4v1.4a.8.8 0 0 0 1.6 0v-1.4h1.4a.8.8 0 0 0 0-1.6h-1.4V9.3a.8.8 0 0 0-.8-.8z"/></svg>',
  ext: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M14 4h6v6M20 4l-9 9M18 14v5a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1h5"/></svg>',
  bag: '<svg viewBox="0 0 24 24" fill="currentColor"><path d="M8 7V6a4 4 0 1 1 8 0v1h3a1 1 0 0 1 1 1l-1 12a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2L4 8a1 1 0 0 1 1-1zm2 0h4V6a2 2 0 1 0-4 0z"/></svg>',
  check: '<svg viewBox="0 0 24 24" fill="currentColor"><path d="M12 1.5 14.6 3l3-.2 1.3 2.7 2.7 1.3-.2 3L23 12l-1.5 2.6.2 3-2.7 1.3-1.3 2.7-3-.2L12 22.5 9.4 21l-3 .2-1.3-2.7-2.7-1.3.2-3L1 12l1.5-2.6-.2-3 2.7-1.3L6.4 2.8l3 .2zm4.3 7.3a1 1 0 0 0-1.4 0L11 12.7 9.1 10.8a1 1 0 1 0-1.4 1.4l2.6 2.6a1 1 0 0 0 1.4 0l4.6-4.6a1 1 0 0 0 0-1.4z"/></svg>',
  search: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"><circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5"/></svg>',
  close: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round"><path d="M6 6l12 12M18 6 6 18"/></svg>',
  sun: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><circle cx="12" cy="12" r="4.5" fill="currentColor"/><path d="M12 1.5v2.5M12 20v2.5M1.5 12H4M20 12h2.5M4.6 4.6l1.8 1.8M17.6 17.6l1.8 1.8M4.6 19.4l1.8-1.8M17.6 6.4l1.8-1.8"/></svg>',
  moon: '<svg viewBox="0 0 24 24" fill="currentColor"><path d="M20.5 14.5A8.5 8.5 0 0 1 9.5 3.5a8.5 8.5 0 1 0 11 11z"/></svg>',
  user: '<svg viewBox="0 0 24 24" fill="currentColor"><circle cx="12" cy="8" r="4.5"/><path d="M3.5 21c.6-4.4 4.1-7 8.5-7s7.9 2.6 8.5 7a1 1 0 0 1-1 1h-15a1 1 0 0 1-1-1z"/></svg>',
  staff: '<svg viewBox="0 0 24 24" fill="currentColor"><path d="M9 3h6a2 2 0 0 1 2 2v1h3a2 2 0 0 1 2 2v4.5H2V8a2 2 0 0 1 2-2h3V5a2 2 0 0 1 2-2zm0 3h6V5H9z"/><path d="M2 14h8v1.5a1 1 0 0 0 1 1h2a1 1 0 0 0 1-1V14h8v5a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2z" opacity=".6"/></svg>',
  users: '<svg viewBox="0 0 24 24" fill="currentColor"><circle cx="9" cy="8" r="4"/><path d="M1.5 20c.5-3.8 3.6-6 7.5-6s7 2.2 7.5 6a1 1 0 0 1-1 1h-13a1 1 0 0 1-1-1z"/><circle cx="17" cy="7" r="3" opacity=".6"/><path d="M17.5 12c2.8.3 4.6 2.2 5 5a1 1 0 0 1-1 1h-3a8 8 0 0 0-2.8-5.6c.6-.3 1.2-.4 1.8-.4z" opacity=".6"/></svg>',
  store: '<svg viewBox="0 0 24 24" fill="currentColor"><path d="M4.2 3h15.6l2 5.5a3 3 0 0 1-5.4 2.3 3 3 0 0 1-4.4 0 3 3 0 0 1-4.4 0 3 3 0 0 1-5.4-2.3zM4 13a5 5 0 0 0 1 .2V20a1 1 0 0 0 1 1h4v-5h4v5h4a1 1 0 0 0 1-1v-6.8a5 5 0 0 0 1-.2v7a3 3 0 0 1-3 3H7a3 3 0 0 1-3-3z"/></svg>',
  pos: '<svg viewBox="0 0 24 24" fill="currentColor"><path d="M5 2h14a2 2 0 0 1 2 2v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2zm2 3a1 1 0 0 0 0 2h6a1 1 0 0 0 0-2z"/><path d="M4 14h16l1.6 5.6A2 2 0 0 1 19.7 22H4.3a2 2 0 0 1-1.9-2.4zm4 2.5a1 1 0 0 0 0 2h8a1 1 0 0 0 0-2z" opacity=".6"/></svg>',
  stock: '<svg viewBox="0 0 24 24" fill="currentColor"><path d="M12 2 22 7v14a1 1 0 0 1-1 1h-2V11H5v11H3a1 1 0 0 1-1-1V7z" opacity=".6"/><path d="M7 13h4v4H7zm6 0h4v4h-4zm-3 5h4v4h-4zm-3 0h2v4H7zm8 0h2v4h-2z"/></svg>',
  money: '<svg viewBox="0 0 24 24" fill="currentColor"><path d="M3 6h18a1 1 0 0 1 1 1v10a1 1 0 0 1-1 1H3a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1z" opacity=".6"/><circle cx="12" cy="12" r="3.2"/><path d="M5 8.5h2v2H5zm12 5h2v2h-2z"/></svg>',
  box: '<svg viewBox="0 0 24 24" fill="currentColor"><path d="M12 1.8 21 6.3v11.4l-9 4.5-9-4.5V6.3zM5.2 7.4 12 10.8l6.8-3.4L12 4zM5 9v7.4l6 3V12.6zm8 3.6v6.8l6-3V9z"/></svg>',
  orders: '<svg viewBox="0 0 24 24" fill="currentColor"><path d="M7 2h10a3 3 0 0 1 3 3v15a2 2 0 0 1-3 1.7l-1.5-1-1.5 1a2 2 0 0 1-2 0l-1.5-1-1.5 1a2 2 0 0 1-2 0l-1.5-1-1.5 1A2 2 0 0 1 4 20V5a3 3 0 0 1 3-3zm1 5a1 1 0 0 0 0 2h8a1 1 0 0 0 0-2zm0 4a1 1 0 0 0 0 2h8a1 1 0 0 0 0-2zm0 4a1 1 0 0 0 0 2h5a1 1 0 0 0 0-2z"/></svg>',
  shield: '<svg viewBox="0 0 24 24" fill="currentColor"><path d="M12 1.5 20.5 5v6.2c0 5.3-3.6 9.9-8.5 11.3-4.9-1.4-8.5-6-8.5-11.3V5zm3.8 7.3a1 1 0 0 0-1.4 0L11 12.2 9.6 10.8a1 1 0 0 0-1.4 1.4l2.1 2.1a1 1 0 0 0 1.4 0l4.1-4.1a1 1 0 0 0 0-1.4z"/></svg>',
  chart: '<svg viewBox="0 0 24 24" fill="currentColor"><path d="M4 3a1 1 0 0 1 1 1v15h15a1 1 0 0 1 0 2H4a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1zm4 9a1 1 0 0 1 1 1v3a1 1 0 0 1-2 0v-3a1 1 0 0 1 1-1zm4-4a1 1 0 0 1 1 1v7a1 1 0 0 1-2 0V9a1 1 0 0 1 1-1zm4-3a1 1 0 0 1 1 1v10a1 1 0 0 1-2 0V6a1 1 0 0 1 1-1zm4 5a1 1 0 0 1 1 1v5a1 1 0 0 1-2 0v-5a1 1 0 0 1 1-1z"/></svg>',
  gear: '<svg viewBox="0 0 24 24" fill="currentColor"><path d="M10.3 2h3.4l.5 2.6c.6.2 1.2.5 1.7.9l2.5-.9 1.7 2.9-2 1.8a7 7 0 0 1 0 1.9l2 1.7-1.7 3-2.5-.9c-.5.4-1.1.7-1.7.9l-.5 2.6h-3.4l-.5-2.6c-.6-.2-1.2-.5-1.7-.9l-2.5.9-1.7-3 2-1.7a7 7 0 0 1 0-1.9l-2-1.8 1.7-2.9 2.5.9c.5-.4 1.1-.7 1.7-.9zM12 8.5a3.5 3.5 0 1 0 0 7 3.5 3.5 0 0 0 0-7z"/></svg>',
  logout: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M15 4h3a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2h-3M10 17l-5-5 5-5M5 12h11"/></svg>',
  phone: '<svg viewBox="0 0 24 24" fill="currentColor"><path d="M6.6 2.5 9 2l2 4.6-2.2 1.8a11 11 0 0 0 6.8 6.8l1.8-2.2L22 15l-.5 2.4a3 3 0 0 1-3 2.6C10.5 20 4 13.5 4 5.5a3 3 0 0 1 2.6-3z"/></svg>',
  pin: '<svg viewBox="0 0 24 24" fill="currentColor"><path d="M12 2a7.5 7.5 0 0 1 7.5 7.5c0 5.2-6 11.4-6.8 12.1a1 1 0 0 1-1.4 0C10.5 20.9 4.5 14.7 4.5 9.5A7.5 7.5 0 0 1 12 2zm0 4.5a3 3 0 1 0 0 6 3 3 0 0 0 0-6z"/></svg>',
  calendar: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="5" width="18" height="16" rx="3"/><path d="M8 3v4M16 3v4M3 10h18"/></svg>',
  clock: '<svg viewBox="0 0 24 24" fill="currentColor"><path d="M12 2a10 10 0 1 1 0 20 10 10 0 0 1 0-20zm0 4a1 1 0 0 0-1 1v5c0 .3.1.5.3.7l3 3a1 1 0 0 0 1.4-1.4L13 11.6V7a1 1 0 0 0-1-1z"/></svg>',
  trash: '<svg viewBox="0 0 24 24" fill="currentColor"><path d="M9 2h6a1 1 0 0 1 1 1v1h4a1 1 0 0 1 0 2h-1l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6H4a1 1 0 0 1 0-2h4V3a1 1 0 0 1 1-1zm1 7a1 1 0 0 0-1 1v7a1 1 0 0 0 2 0v-7a1 1 0 0 0-1-1zm4 0a1 1 0 0 0-1 1v7a1 1 0 0 0 2 0v-7a1 1 0 0 0-1-1z"/></svg>',
  edit: '<svg viewBox="0 0 24 24" fill="currentColor"><path d="M15.6 3.4a2 2 0 0 1 2.8 0l2.2 2.2a2 2 0 0 1 0 2.8L9 20H4v-5zM3 22h18a1 1 0 0 1 0 2H3a1 1 0 0 1 0-2z"/></svg>',
  link: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"><path d="M10 14a4.5 4.5 0 0 0 6.4 0l3.2-3.2a4.5 4.5 0 0 0-6.4-6.4L12 5.6M14 10a4.5 4.5 0 0 0-6.4 0l-3.2 3.2a4.5 4.5 0 0 0 6.4 6.4l1.2-1.2"/></svg>',
  image: '<svg viewBox="0 0 24 24" fill="currentColor"><path d="M5 3h14a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2zm3.5 4a2 2 0 1 0 0 4 2 2 0 0 0 0-4zM19 15.6l-4.3-4.3a1 1 0 0 0-1.4 0L7 17.6V19h12z"/></svg>',
  // platforms
  myshop: '<svg viewBox="0 0 24 24" fill="#fff"><path d="M8 5.5v13l10.5-6.5z"/></svg>',
  uzum: '<svg viewBox="0 0 24 24" fill="#fff"><path d="M5 4h3.5v9.2a3.5 3.5 0 0 0 7 0V4H19v9.2A7 7 0 0 1 5 13.2z"/></svg>',
  instagram: '<svg viewBox="0 0 24 24" fill="none" stroke="#fff" stroke-width="2"><rect x="3" y="3" width="18" height="18" rx="5"/><circle cx="12" cy="12" r="4"/><circle cx="17.5" cy="6.5" r="1" fill="#fff"/></svg>',
  telegram: '<svg viewBox="0 0 24 24" fill="#fff"><path d="M21.5 4.2 2.9 11.4c-1 .4-1 1.6 0 1.9l4.6 1.5 1.8 5.6c.2.7 1.1.9 1.6.4l2.6-2.4 4.7 3.5c.7.5 1.6.1 1.8-.7l3-15.6c.2-1-.8-1.8-1.7-1.4zM9.6 14.3l8.2-7.2-6.4 8.3-.3 3-1.5-4.1z"/></svg>',
  youtube: '<svg viewBox="0 0 24 24" fill="#fff"><path d="M21.6 7.2a2.5 2.5 0 0 0-1.8-1.8C18.2 5 12 5 12 5s-6.2 0-7.8.4A2.5 2.5 0 0 0 2.4 7.2 26 26 0 0 0 2 12a26 26 0 0 0 .4 4.8 2.5 2.5 0 0 0 1.8 1.8C5.8 19 12 19 12 19s6.2 0 7.8-.4a2.5 2.5 0 0 0 1.8-1.8A26 26 0 0 0 22 12a26 26 0 0 0-.4-4.8zM10 15V9l5.2 3z"/></svg>',
  facebook: '<svg viewBox="0 0 24 24" fill="#fff"><path d="M14 8.5V6.8c0-.8.2-1.3 1.4-1.3H17V2.2C16.6 2.1 15.4 2 14.1 2 11.3 2 10 3.6 10 6.4v2.1H7V12h3v10h4V12h2.8l.4-3.5z"/></svg>',
  upload: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 16V4m0 0-4.5 4.5M12 4l4.5 4.5M4 15v3a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-3"/></svg>',
  website: '<svg viewBox="0 0 24 24" fill="none" stroke="#fff" stroke-width="2"><circle cx="12" cy="12" r="9"/><path d="M3 12h18M12 3a14 14 0 0 1 0 18M12 3a14 14 0 0 0 0 18"/></svg>',
  google: '<svg viewBox="0 0 24 24"><path fill="#4285F4" d="M22.5 12.3c0-.8-.1-1.5-.2-2.3H12v4.3h5.9a5 5 0 0 1-2.2 3.3v2.8h3.6c2-1.9 3.2-4.7 3.2-8.1z"/><path fill="#34A853" d="M12 23c3 0 5.5-1 7.3-2.7l-3.6-2.8c-1 .7-2.2 1.1-3.7 1.1-2.9 0-5.3-1.9-6.2-4.5H2.1v2.9A11 11 0 0 0 12 23z"/><path fill="#FBBC05" d="M5.8 14.1a6.6 6.6 0 0 1 0-4.2V7H2.1a11 11 0 0 0 0 10z"/><path fill="#EA4335" d="M12 5.4c1.6 0 3.1.6 4.2 1.7l3.2-3.2A11 11 0 0 0 2.1 7l3.7 2.9C6.7 7.3 9.1 5.4 12 5.4z"/></svg>',
};
const KIND_NAME = { myshop: "myshop.uz", uzum: "Uzum Market", instagram: "Instagram", telegram: "Telegram", website: "Sayt" };
const ROLE_NAME = { user: "Foydalanuvchi", seller: "Sotuvchi", moderator: "Moderator", admin: "Administrator" };
const isAdmin = () => state.me?.role === "admin";
const isStaff = () => state.me?.role === "admin" || state.me?.role === "moderator";   // admin panel access
const icon = (name, size = 20) => I[name].replace("<svg", `<svg width="${size}" height="${size}"`);

/* ================================================================ state */
const state = {
  config: null,
  me: null,
  categories: [], catTree: [],   // catTree: [[key, name, [[sub key, sub name], ...]], ...]
  feed: [], grid: [], home: [],   // home = recommendations of the main feed
  category: "", sub: "", q: "",
  current: null, tab: "products",
  muted: store.get("muted", false), // sound is on by default; the choice is remembered
  liked: new Set(store.get("liked", [])),
  saved: store.get("saved", []),
  cart: store.get("cart", []),   // [{itemId, qty}]
};

/* ================================================================ categories (two levels) */
/* the server sends [{key, name, ru, en, subs: [...]}] (edited in the admin panel); kept as [key, name, [[key, name]]] in the UI language */
const catLoc = (n) => (LANG === "ru" && n.ru) || (LANG === "en" && n.en) || n.name;
const setCatTree = (tree) => { state.catTree = (tree || []).map((c) => [c.key, catLoc(c), c.subs.map((x) => [x.key, catLoc(x)])]); };
const refreshCats = async () => setCatTree(await api("/api/categories"));
const catNode = (k) => state.catTree.find((c) => c[0] === k);
const catName = (k) => catNode(k)?.[1] || k || "";
const subName = (k, sub) => catNode(k)?.[2].find((x) => x[0] === sub)?.[1] || "";
/** a horizontal row of chips with ‹ › buttons and faded edges while it overflows; wire with bindChipRows */
const CHEV = (d) => `<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><path d="${d}"/></svg>`;
const chipRow = (html, cls = "") => `<div class="chips-wrap">
    <button type="button" class="chips-arr l" aria-label="Chapga" hidden>${CHEV("m15 18-6-6 6-6")}</button>
    <div class="chips ${cls}">${html}</div>
    <button type="button" class="chips-arr r" aria-label="O'ngga" hidden>${CHEV("m9 18 6-6-6-6")}</button></div>`;
function bindChipRows(root) {
  root.querySelectorAll(".chips-wrap").forEach((w) => {
    const row = w.querySelector(".chips"), [l, r] = w.querySelectorAll(".chips-arr");
    const upd = () => {
      const max = row.scrollWidth - row.clientWidth, a = row.scrollLeft > 4, b = row.scrollLeft < max - 4;
      l.hidden = !a; r.hidden = !b;
      w.classList.toggle("can-l", a); w.classList.toggle("can-r", b);
    };
    const by = (k) => row.scrollBy({ left: k * Math.max(200, row.clientWidth * 0.7), behavior: "smooth" });
    l.addEventListener("click", () => by(-1));
    r.addEventListener("click", () => by(1));
    row.addEventListener("scroll", upd, { passive: true });
    new ResizeObserver(upd).observe(row);
    const act = row.querySelector(".active");   // keep the chosen chip in sight
    if (act && act.offsetLeft + act.offsetWidth > row.clientWidth) row.scrollLeft = act.offsetLeft - row.clientWidth / 2 + act.offsetWidth / 2;
    upd();
  });
}

/** /explore link for a category / section (keeps the search text) */
const exploreHref = (c = "", sub = "", q = "") => {
  const p = new URLSearchParams();
  if (c) p.set("c", c);
  if (c && sub) p.set("s", sub);
  if (q) p.set("q", q);
  return "/explore" + (p.size ? "?" + p : "");
};
const catLabel = (v) => [catName(v.category), subName(v.category, v.subcategory)].filter(Boolean).join(" · ");

/** the category + section selects of a form (name="category" / name="subcategory"); wire with bindCatFields */
function catFields(cat = "", sub = "") {
  return `<div class="field"><label>Kategoriya</label><select name="category">${state.catTree.map(([k, n]) =>
      `<option value="${esc(k)}" ${k === cat ? "selected" : ""}>${esc(n)}</option>`).join("")}</select></div>
    <div class="field"><label>Bo'lim</label><select name="subcategory" data-sub="${esc(sub)}"></select></div>`;
}
function bindCatFields(f) {
  const fill = (val) => {
    const subs = catNode(f.category.value)?.[2] || [];
    f.subcategory.innerHTML = `<option value="">${subs.length ? "Bo'limni tanlang" : "—"}</option>`
      + subs.map(([k, n]) => `<option value="${esc(k)}">${esc(n)}</option>`).join("");
    f.subcategory.value = subs.some((x) => x[0] === val) ? val : "";
    f.subcategory.disabled = !subs.length;
  };
  f.category.addEventListener("change", () => fill(""));
  fill(f.subcategory.dataset.sub);
}

/* ================================================================ localized product data */
/** pick the Russian text in Russian mode when the seller filled it in */
const L = (uz, ru) => (LANG === "ru" && ru ? ru : uz) || "";
const itemTitle = (it) => L(it.title, it.titleRu);
/** "Qora, M" (or "Чёрный, M") for a variant of an item with options */
function variantLabel(item, v) {
  if (!v) return "";
  return v.values.map((val, i) => {
    const o = item.options?.[i];
    const hit = o?.values.find((x) => x.uz === val);
    return hit ? L(hit.uz, hit.ru) : val;
  }).join(", ");
}

/* classifieds board mode (default): no cart / checkout, the buyer contacts the seller (chat, phone, Telegram) */
const classifieds = () => !state.config?.checkout;
const tgUser = (t) => String(t || "").trim().replace(/^@/, "").replace(/^(https?:\/\/)?(t\.me|telegram\.me)\//i, "").replace(/[^\w]/g, "");
/** "Yozish" / "Qo'ng'iroq" / Telegram buttons of a shop (itemId: the product the buyer asks about) */
function contactBtns(shop, itemId = 0) {
  if (!shop || shop.isOwner) return "";
  const tel = (shop.phone || "").replace(/[^\d+]/g, "");
  const tg = tgUser(shop.telegram);
  const meta = `data-shop="${shop.id}" data-item="${itemId || ""}"`;
  return `<div class="contact-row">
    <button type="button" class="btn btn-primary" data-chat-shop="${shop.id}" ${itemId ? `data-chat-item="${itemId}"` : ""}>${icon("chat", 18)} Yozish</button>
    ${tel ? `<a class="btn" href="tel:${esc(tel)}" data-contact="call" ${meta}>${icon("phone", 18)} Qo'ng'iroq</a>` : ""}
    ${tg ? `<a class="btn tg" href="https://t.me/${esc(tg)}" target="_blank" rel="noopener" data-contact="telegram" ${meta} title="Telegram">${I.telegram}<span>Telegram</span></a>` : ""}
  </div>`;
}
/* a call / Telegram click becomes a lead in the shop's CRM (only for signed-in buyers) */
document.addEventListener("click", (e) => {
  const a = e.target.closest("[data-contact]");
  if (!a || !state.me) return;
  post("/api/crm/contact", { kind: a.dataset.contact, shopId: Number(a.dataset.shop), itemId: Number(a.dataset.item) || 0 }).catch(() => {});
});
const SAFETY_NOTE = `<div class="safety">${icon("shield", 18)}<span><b>Xavfsizlik:</b> mahsulotni ko'rmasdan oldindan pul o'tkazmang. Shubhali xabar bo'lsa, chatda «Shikoyat qilish» tugmasini bosing.</span></div>`;

/* ---------- buy box: variant picker + qty + "Savatga", shared by the pop-up sheet and the feed quick view */
function vOptsHtml(it) {
  if (!it.options.length) return "";
  return `<div class="vopts">${it.options.map((o, i) => `<div class="vopt" data-i="${i}">
      <div class="vopt-h">${esc(L(o.name.uz, o.name.ru))}: <b data-selname></b></div>
      <div class="vvals">${o.values.map((v) => `<button type="button" class="vval" data-v="${esc(v.uz)}">${esc(L(v.uz, v.ru))}</button>`).join("")}</div>
    </div>`).join("")}</div>`;
}
const buyRowHtml = (it) => classifieds() ? contactBtns(it?.shop, it?.id) : `<div class="vs-foot">
    <div class="qty"><button type="button" data-q="-1">−</button><input data-qty value="1" inputmode="numeric"><button type="button" data-q="1">+</button></div>
    <button type="button" class="btn btn-primary" data-add>${icon("cartPlus", 20)} Savatga</button>
  </div>`;
/** wires [data-price] [data-stock] .vopt [data-qty] [data-add] inside root; onAdded() runs after the cart add */
function bindBuyBox(root, it, onAdded) {
  const $r = (s) => root.querySelector(s);
  const hasV = it.options.length > 0;
  const vars = it.variants || [];
  const sel = it.options.map((o) => (o.values.length === 1 ? o.values[0].uz : null));
  const current = () => (hasV && sel.every(Boolean) ? vars.find((v) => v.values.every((x, i) => x === sel[i])) : null);
  const canBuy = (v) => v && v.active && v.stock > 0;
  const qty = $r("[data-qty]");
  const maxQty = () => Math.max(1, current()?.stock ?? it.stock);
  const clamp = () => { if (qty) qty.value = Math.max(1, Math.min(maxQty(), parseInt(String(qty.value).replace(/\D/g, "")) || 1)); };
  const update = () => {
    const v = current();
    const price = $r("[data-price]");
    if (price) {
      const live = vars.filter((x) => x.active).map((x) => x.price);
      if (v || !hasV) {
        const p = v || it;
        price.innerHTML = `${fmtPrice(p.price)}${p.oldPrice ? `<s>${fmtPrice(p.oldPrice)}</s>` : ""}`;
      } else {
        const lo = live.length ? Math.min(...live) : it.price, hi = live.length ? Math.max(...live) : it.price;
        price.textContent = lo === hi ? fmtPrice(lo) : `dan ${fmtPrice(lo)}`;
      }
    }
    const st = $r("[data-stock]");
    if (st) {
      const n = v ? (v.active ? v.stock : 0) : it.stock;
      st.className = "stock " + (hasV && !v ? "muted" : n > 0 ? "in" : "out");
      st.textContent = hasV && !v ? (it.stock > 0 ? "Variantni tanlang" : "Hozircha tugagan")
        : n > 0 ? `Sotuvda: ${n} dona` : (hasV ? "Bu variant tugagan" : "Hozircha tugagan");
      if (v && canBuy(v)) st.insertAdjacentHTML("beforeend", ` <span class="muted">· SKU ${esc(v.sku)}</span>`);
    }
    root.querySelectorAll(".vopt").forEach((box) => {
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
    const add = $r("[data-add]");
    if (add) add.disabled = it.stock <= 0 || (!!v && !canBuy(v));
    clamp();
  };
  root.addEventListener("click", (e) => {
    const b = e.target.closest(".vval");
    if (b) {
      const i = Number(b.closest(".vopt").dataset.i);
      sel[i] = sel[i] === b.dataset.v ? null : b.dataset.v;
      return update();
    }
    const q = e.target.closest("[data-q]");
    if (q && qty) { qty.value = (parseInt(qty.value) || 1) + Number(q.dataset.q); clamp(); return; }
    if (!e.target.closest("[data-add]")) return;
    let v = null;
    if (hasV) {
      const missing = it.options.filter((o, i) => !sel[i]).map((o) => L(o.name.uz, o.name.ru));
      if (missing.length) return toast(`Tanlang: ${missing.join(", ")}`);
      v = current();
      if (!canBuy(v)) return toast("Bu variant tugagan");
    } else if (it.stock <= 0) return toast("Hozircha tugagan");
    clamp();
    onAdded?.();
    cartAdd(it.id, Number(qty?.value || 1), false, v?.id ?? null,
      { title: itemTitle(it), image: it.images[0], variant: v ? variantLabel(it, v) : "" });
  });
  qty?.addEventListener("change", clamp);
  update();
}

/* pop-up variant picker (feed, cards): choose colour / size and add to cart without leaving the page */
async function variantSheet(itemId) {
  let it;
  try { it = await api("/api/items/" + itemId); } catch (err) { return toast(err.message); }
  if (!it.options.length) return cartAdd(it.id, 1, false, null, { title: itemTitle(it), image: it.images[0] });
  const d = modal(`<div class="vsheet">
    <div class="vs-head">
      <div class="vs-img">${it.images[0] ? `<img src="${esc(it.images[0])}" alt="" referrerpolicy="no-referrer">` : icon("image", 28)}</div>
      <div class="vs-t"><b>${esc(itemTitle(it))}</b><div class="vs-price" data-price></div><small class="stock" data-stock></small></div>
    </div>
    ${vOptsHtml(it)}
    ${buyRowHtml()}
  </div>`, { sheet: true });
  bindBuyBox(d, it, () => d.close());
}

/* ================================================================ cart */
function saveCart() {
  store.set("cart", state.cart);
  const n = state.cart.reduce((a, l) => a + l.qty, 0);
  $$(".cart-badge").forEach((b) => { b.textContent = n; b.hidden = !n; });
}
/** info: { title, image, variant } — shown in the "added to cart" pop-up */
function cartAdd(itemId, qty = 1, silent = false, variantId = null, info = null) {
  const line = state.cart.find((l) => l.itemId === itemId && (l.variantId || null) === variantId);
  if (line) line.qty = Math.min(999, line.qty + qty);
  else state.cart.push(variantId ? { itemId, variantId, qty } : { itemId, qty });
  saveCart();
  if (!silent) {
    cartPop(info, qty);
    fetch("/api/track", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ event: "cart_add", itemId }) }).catch(() => {});
  }
}

/* pop-up card "Savatga qo'shildi" with the product and a link to the cart */
let cartPopTimer;
function cartPop(info, qty = 1) {
  let el = document.getElementById("cartPop");
  if (!el) {
    el = document.createElement("div");
    el.id = "cartPop";
    el.className = "cart-pop";
    el.setAttribute("role", "status");
    document.body.appendChild(el);
    el.addEventListener("click", (e) => {
      if (e.target.closest("[data-go]")) { e.preventDefault(); hide(); navigate("/cart"); }
      else if (e.target.closest("[data-close]")) hide();
    });
    el.addEventListener("mouseenter", () => clearTimeout(cartPopTimer));
    el.addEventListener("mouseleave", () => { cartPopTimer = setTimeout(hide, 2000); });
  }
  function hide() { el.classList.remove("show"); }
  const n = state.cart.reduce((a, l) => a + l.qty, 0);
  el.innerHTML = `<div class="cp-head">${icon("check", 20)}<b>Savatga qo'shildi</b>
      <button type="button" class="cp-x" data-close aria-label="Yopish">${I.close}</button></div>
    ${info ? `<div class="cp-item">
      <div class="cp-img">${info.image ? `<img src="${esc(info.image)}" alt="" referrerpolicy="no-referrer">` : I.bag}</div>
      <div class="cp-t"><span>${esc(info.title || "")}</span>${info.variant ? `<small>${esc(info.variant)}</small>` : ""}${qty > 1 ? `<small>${qty} dona</small>` : ""}</div>
    </div>` : ""}
    <a class="btn btn-primary" href="/cart" data-go>Savatga o'tish <span class="cp-n">${n}</span></a>`;
  el.classList.remove("show");
  void el.offsetWidth; // restart the animation
  el.classList.add("show");
  clearTimeout(cartPopTimer);
  cartPopTimer = setTimeout(hide, 2000);
}

/* ================================================================ router */
const PAGES = [];
/** page(/^\/x$/, fn, { auth: true, role: "seller" | "admin" }) */
function page(re, fn, opts = {}) { PAGES.push({ re, fn, ...opts }); }

function navigate(path, replace = false) {
  history[replace ? "replaceState" : "pushState"]({}, "", path);
  route();
}
/* ---------- trust: «verified seller» mark and complaints about a listing (item / video / shop) */
const vmark = (sh, size = "") => sh?.verified ? `<span class="verified ${size}" title="${tr("Tasdiqlangan sotuvchi")}" aria-label="${tr("Tasdiqlangan sotuvchi")}">${I.check}</span>` : "";
const FLAG_SVG = '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M5 21V4"/><path d="M5 4h11l-2 4 2 4H5"/></svg>';
const LISTING_REASONS = [
  ["fake", "Qalbaki yoki soxta tovar", "Brend nusxasi, rasmdagidan boshqa tovar"],
  ["prohibited", "Taqiqlangan tovar", "Dori, qurol, kontrabanda va h.k."],
  ["fraud", "Firibgarlik", "Oldindan pul so'rash, tovar yubormaslik"],
  ["wrong", "Narx yoki tavsif noto'g'ri", "Narx aldamchi, tavsif tovarga mos emas"],
  ["offensive", "Haqoratli yoki nomaqbul", "Odobsiz rasm yoki matn"],
  ["other", "Boshqa sabab", "Sababni izohda yozing"],
];
const REPORT_WHAT = { item: "Mahsulot", video: "Video", shop: "Do'kon" };
const reportBtn = (type, id, title, cls = "btn sm ghost") =>
  `<button type="button" class="${cls} report-btn" data-report="${type}" data-rid="${id}" data-rtitle="${esc(title || "")}">${FLAG_SVG} <span>Shikoyat qilish</span></button>`;
function reportListing(type, id, title) {
  if (!state.me) return loginRedirect();
  const d = modal(`<h2>Shikoyat qilish</h2>
    <p class="muted rp-sub">${REPORT_WHAT[type]}: <b translate="no">${esc(title)}</b></p>
    <form class="form" id="lrf">
      <div class="rp-list">${LISTING_REASONS.map(([k, l, h], i) => `<label class="rp-opt">
        <input type="radio" name="reason" value="${k}" ${i ? "" : "checked"}><span><b>${l}</b><small>${h}</small></span></label>`).join("")}</div>
      <div class="field"><label>Izoh</label><textarea name="comment" rows="3" maxlength="500" placeholder="Nima bo'ldi? (ixtiyoriy)"></textarea></div>
      <div class="form-error"></div>
      <p class="muted rp-note">Shikoyat moderatorga yuboriladi. Sotuvchi kim yuborganini bilmaydi.</p>
      <div class="modal-foot"><button type="button" class="btn" data-x>Bekor qilish</button><button class="btn danger">Yuborish</button></div>
    </form>`);
  const f = $("#lrf", d);
  f.addEventListener("submit", (e) => {
    e.preventDefault();
    withBusy(e.submitter, async () => {
      try {
        await post("/api/report", { type, id, reason: f.reason.value, comment: f.comment.value.trim() });
        d.close();
        toast("Shikoyatingiz yuborildi. Rahmat!");
      } catch (err) { formError(f, err.message); }
    });
  });
}
document.addEventListener("click", (e) => {
  const b = e.target.closest("[data-report]");
  if (!b) return;
  e.preventDefault();
  e.stopPropagation();
  reportListing(b.dataset.report, Number(b.dataset.rid), b.dataset.rtitle);
}, true);

function loginRedirect() {
  const admin = location.pathname.startsWith("/admin");
  navigate((admin ? "/admin/login" : "/login") + "?next=" + encodeURIComponent(location.pathname + location.search));
}

document.addEventListener("click", (e) => {
  const a = e.target.closest("a[data-link]");
  if (a && !e.metaKey && !e.ctrlKey && !e.shiftKey && a.origin === location.origin) {
    e.preventDefault();
    closeMenus();
    navigate(a.getAttribute("href"));
  }
});
window.addEventListener("popstate", () => route());

/* ☰ folds the left menu into an icon rail (remembered on this device) */
const sideTitle = () => {
  const b = document.getElementById("sideToggle");
  if (!b) return;
  const t = document.documentElement.classList.contains("side-mini") ? "Menyuni ochish" : "Menyuni yig'ish";
  b.title = t; b.setAttribute("aria-label", t);
};
sideTitle();
document.getElementById("sideToggle")?.addEventListener("click", () => {
  store.set("sideMini", document.documentElement.classList.toggle("side-mini"));
  sideTitle();
});

async function boot() {
  if (state.config) return;
  const [config, me] = await Promise.all([api("/api/config"), api("/api/me").catch(() => ({ user: null }))]);
  state.config = config;
  state.categories = config.categories;
  setCatTree(config.categoryTree);
  state.me = me.user;
  if (state.me && typeof refreshUnread === "function") refreshUnread();
}

/* the tab title: a page's own name + the site name, or the site title (admin panel → Tizim → SEO) */
function setTitle(name) {
  const seo = state.config?.seo || {};
  const unread = (document.title.match(/^\(\d+\+?\)\s*/) || [""])[0];   // chat.js keeps its (3) prefix
  const home = (LANG === "ru" && seo.titleRu) || seo.title || "myshop.uz";
  document.title = unread + (name ? `${name} — ${seo.siteName || "myshop.uz"}` : home);
}

/* a video's public address: /v/ + its 11-character code (older data: the number) */
const vurl = (v) => "/v/" + (v.slug || v.id);

async function route() {
  try { await boot(); } catch { app.innerHTML = '<div class="empty"><div class="big">⚠️</div><p>Server bilan aloqa yo\'q</p></div>'; return; }
  const path = location.pathname;
  const params = new URLSearchParams(location.search);
  if (typeof teardownFeed === "function") teardownFeed();
  if (typeof teardownChat === "function") teardownChat();
  const closed = state.config.maintenance?.on && !isStaff();
  // while the site is closed only staff may sign in: /login is the admin sign-in (it also lets a user switch accounts)
  if (closed && path === "/login") return navigate("/admin/login" + location.search, true);
  const signIn = path === "/admin/login";
  if (closed && !state.me && path.startsWith("/admin") && !signIn) return loginRedirect();   // staff reach the panel while it is closed
  document.body.classList.toggle("maint-mode", !!closed || path === "/admin/login");   // a bare page: no site menus
  if (closed && !signIn) return renderMaintenance();
  renderChrome();
  maintBar();
  setTitle();
  app.scrollTop = 0;
  for (const p of PAGES) {
    const m = path.match(p.re);
    if (!m) continue;
    if (p.auth && !state.me) return loginRedirect();
    if (p.role === "admin" && state.me?.role !== "admin") return renderMessage("🔒", "Bu sahifa faqat administratorlar uchun.");
    if (p.role === "staff" && !isStaff()) return renderMessage("🔒", "Bu sahifa faqat administrator va moderatorlar uchun.");
    if (p.role === "seller" && !state.me?.shop) return navigate("/open-shop", true);
    return p.fn(m, params);
  }
  renderMessage("🤷", "Sahifa topilmadi.", '<a class="btn btn-primary" href="/" data-link>Bosh sahifaga</a>');
}

/* ================================================================ maintenance mode (Tizim → Texnik xizmat) */
function renderMaintenance() {
  const m = state.config.maintenance;
  const until = m.until ? new Date(m.until) : null;
  app.innerHTML = `<div class="maint">
    <div class="maint-ic">🛠</div>
    <h1>Texnik ishlar</h1>
    <p class="maint-msg">${esc(m.message)}</p>
    ${until && !isNaN(until) ? `<p class="maint-until"><span>Taxminan shu vaqtgacha:</span> <b>${[until.getDate(), until.getMonth() + 1].map((n) => String(n).padStart(2, "0")).join(".")}.${until.getFullYear()}, ${String(until.getHours()).padStart(2, "0")}:${String(until.getMinutes()).padStart(2, "0")}</b></p>` : ""}
    <button class="btn btn-primary" type="button" onclick="location.reload()">Yangilash</button>
  </div>`;
}
/* staff see the site while it is closed: a bar reminds them */
function maintBar() {
  const on = state.config.maintenance?.on && isStaff();
  let bar = document.getElementById("maintBar");
  if (!on) return bar?.remove();
  if (!bar) {
    bar = document.createElement("div");
    bar.id = "maintBar"; bar.className = "maint-bar";
    document.querySelector(".shell").prepend(bar);
  }
  bar.innerHTML = `🛠 <span>Sayt texnik xizmat rejimida — foydalanuvchilar uchun yopiq.</span>${isAdmin() ? ` <a href="/admin/system" data-link>Boshqarish</a>` : ""}`;
}

function renderMessage(emoji, text, extra = "") {
  app.innerHTML = `<div class="empty"><div class="big">${emoji}</div><p>${esc(text)}</p>${extra}</div>`;
}

/* ================================================================ chrome */
const NAV = [
  { path: "/", label: "Lenta", icon: "feed" },
  { path: "/explore", label: "Katalog", icon: "explore" },
  { path: "/popular", label: "Mashhur", icon: "star" },
  { path: "/subscriptions", label: "Obunalar", icon: "users" },
  { path: "/saved", label: "Saqlanganlar", icon: "bookmark" },
];

const SELLER_NAV = [
  { path: "/seller", label: "Bosh sahifa", icon: "chart" },
  { path: "/seller/crm", label: "Mijozlar (CRM)", icon: "users", badge: "orders", when: () => classifieds() },
  { path: "/seller/orders", label: "Buyurtmalar", icon: "orders", badge: "orders", when: () => !classifieds() },
  { path: "/seller/orders", label: "Buyurtmalar", icon: "orders", when: () => classifieds() },
  { path: "/seller/chats", label: "Xabarlar", icon: "chat", badge: "chats" },
  { path: "/seller/pos", label: "Savdo va ombor", icon: "pos", also: ["/seller/items", "/seller/stock", "/seller/finance"] },
  { path: "/seller/items", label: "Mahsulotlar", icon: "box", when: () => !retailOn() },
  { path: "/seller/videos", label: "Videolar", icon: "feed" },
  { path: "/seller/staff", label: "Xodimlar", icon: "staff" },
  { path: "/seller/settings", label: "Sozlamalar", icon: "gear" },
  { path: "/seller/verify", label: "Do'konni tasdiqlash", icon: "check" },
];

/* «Savdo va ombor»: one menu entry, these are its tabs */
const RETAIL_TABS = [
  { path: "/seller/pos", label: "Kassa", icon: "pos" },
  { path: "/seller/items", label: "Mahsulotlar", icon: "box" },
  { path: "/seller/stock", label: "Ombor", icon: "stock" },
  { path: "/seller/finance", label: "Moliya", icon: "money" },
];
const SELLER_PATHS =["/seller/crm", "/seller/orders", "/seller/chats", "/seller/pos"];   // what a «Sotuvchi» works in
const OWNER_PATHS = ["/seller/staff", "/seller/verify"];                     // never for staff
const isShopMember = () => !!state.me?.shop?.member;
const retailOn = () => state.me?.shop?.retail !== 0;   // the shop may turn «Savdo va ombor» off in Sozlamalar
const RETAIL_OFF = ["/seller/pos", "/seller/stock", "/seller/finance"];
/* staff roles: what a «Menejer» and a «Sotuvchi» may do (the server checks the same in team.py) */
const STAFF_ROLES = {
  manager: ["Menejer", "Do'kon egasi kabi hammasi: mahsulotlar, ombor, kassa, moliya, videolar, do'kon sozlamalari, CRM, buyurtmalar va xabarlar. Faqat to'lov rekvizitlari, hujjatlar va xodimlar — egasida."],
  seller: ["Sotuvchi", "Kassada sotish, xabarlar, buyurtmalar, lid va kelishuvlar, vazifalar va mijozlar. Bo'sh kelishuvni o'ziga oladi."],
};
const shopRole = () => (isShopMember() ? (STAFF_ROLES[state.me.shop.memberRole] ? state.me.shop.memberRole : "seller") : "owner");
const canManageCrm = () => shopRole() !== "seller";   // owner or manager: reports, segments, bulk messages, export
const memberMay = (path) => (!retailOn() && RETAIL_OFF.includes(path) ? false : shopRole() === "owner" ? true : shopRole() === "manager" ? !OWNER_PATHS.includes(path) : SELLER_PATHS.includes(path));
/* one «Xabarlar» page: personal chats + the shop's chats with buyers (if this member may answer them) */
const shopChats = () => !!state.me?.shop && memberMay("/seller/chats");
const sellerNav = () => SELLER_NAV.filter((n) => (!n.when || n.when()) && memberMay(n.path))
  .map((n) => (n.also && shopRole() === "seller" ? { ...n, label: "Kassa" } : n));   // a «Sotuvchi» has only the Kassa tab

/* admin panel: a separate workspace with its own menu (like the seller cabinet) */
const ADMIN_NAV = [
  { path: "/admin", label: "Statistika", icon: "chart" },
  { path: "/admin/users", label: "Foydalanuvchilar", icon: "users" },
  { path: "/admin/shops", label: "Do'konlar", icon: "store" },
  { path: "/admin/orders", label: "Buyurtmalar", icon: "orders", when: () => !classifieds() && isAdmin() },
  { path: "/admin/items", label: "Mahsulotlar", icon: "box" },
  { path: "/admin/videos", label: "Videolar", icon: "feed" },
  { path: "/admin/catalog", label: "Katalog", icon: "explore", when: isAdmin },
  { path: "/admin/moderation", label: "Moderatsiya", icon: "check", badge: "moderation" },
  { path: "/admin/reports", label: "Shikoyatlar", icon: "shield", badge: "reports" },
  { path: "/admin/verify", label: "Tasdiqlash arizalari", icon: "store", badge: "verify" },
  { path: "/admin/log", label: "Jurnal", icon: "clock", when: isAdmin },
  { path: "/admin/system", label: "Tizim", icon: "gear", when: isAdmin },
];
const adminNav = () => ADMIN_NAV.filter((n) => !n.when || n.when());

function cabinetLinks() {
  const me = state.me;
  if (!me) return [];
  const out = [{ path: "/chats", label: "Xabarlar", icon: "chat", badge: "allchats" }];
  out.unshift({ path: "/orders", label: "Buyurtmalarim", icon: "orders" });
  out.push(me.shop ? { path: "/seller", label: "Sotuvchi kabineti", icon: "store" }
                   : { path: "/open-shop", label: "Do'kon ochish", icon: "store" });
  if (isStaff()) out.push({ path: "/admin", label: isAdmin() ? "Admin panel" : "Moderator paneli", icon: "shield", badge: "staff" });
  return out;
}

function renderChrome() {
  const path = location.pathname;
  const active = (p) => p === "/" ? (path === "/" || path.startsWith("/v/")) : path === p || path.startsWith(p + "/");
  const link = (n) => `<a href="${n.path}" data-link class="${active(n.path) ? "active" : ""}" title="${n.label}">${I[n.icon]}<span>${n.label}</span>${n.badge ? `<b class="nav-badge" data-badge="${n.badge}" hidden></b>` : ""}</a>`;
  const cab = cabinetLinks();
  const sellerMode = !!(state.me?.shop && /^\/seller(\/|$)/.test(path));
  const adminMode = isStaff() && /^\/admin(\/|$)/.test(path);
  document.body.classList.toggle("seller-mode", sellerMode || adminMode);   // the same cabinet layout
  document.body.classList.toggle("admin-mode", adminMode);
  if (adminMode) {
    const on = (p) => path === p || (p !== "/admin" && path.startsWith(p + "/"));
    const al = (n) => `<a href="${n.path}" data-link class="${on(n.path) ? "active" : ""}" title="${n.label}">${I[n.icon]}<span>${n.label}</span>${n.badge ? `<b class="nav-badge" data-badge="${n.badge}" hidden></b>` : ""}</a>`;
    $("#nav").innerHTML = `<a class="shop-switch adm-switch" href="/admin" data-link title="Admin panel">
        <span class="adm-mark">${I.shield}</span>
        <span class="ss-t"><b>${isAdmin() ? "Admin panel" : "Moderator paneli"}</b><small>myshop.uz boshqaruvi</small></span></a>`
      + adminNav().map(al).join("")
      + `<div class="nav-sep"></div>` + al({ path: "/", label: "Saytga qaytish", icon: "feed" });
  } else if (sellerMode) {
    const sh = state.me.shop;
    const on = (p) => path === p || (p !== "/seller" && path.startsWith(p + "/"));
    const sl = (n) => `<a href="${n.path}" data-link class="${on(n.path) || n.also?.some(on) ? "active" : ""}" title="${n.label}">${I[n.icon]}<span>${n.label}</span>${n.badge ? `<b class="nav-badge" data-badge="${n.badge}" hidden></b>` : ""}</a>`;
    $("#nav").innerHTML = `<a class="shop-switch" href="/s/${esc(sh.slug)}" data-link title="Do'konni ko'rish">${avatarHtml(sh.name, sh.logo, "avatar sm")}
        <span class="ss-t"><b>${esc(sh.name)}</b><small>Do'konni ko'rish</small></span>${I.ext}</a>`
      + sellerNav().map(sl).join("")
      + `<div class="nav-sep"></div>` + sl({ path: "/", label: "Saytga qaytish", icon: "feed" });
  } else {
    $("#nav").innerHTML = NAV.map(link).join("") + (cab.length ? `<div class="nav-sep"></div>` + cab.map(link).join("") : "");
  }
  $("#sideCats").innerHTML = "<h4>Kategoriyalar</h4>" + state.catTree.map(([k, name, subs]) => {
    const on = path === "/explore" && state.category === k;
    return `<a href="${exploreHref(k)}" data-link class="${on ? "active" : ""}">${esc(name)}</a>`
      + (on && subs.length ? `<div class="side-subs">${subs.map(([sk, sn]) =>
        `<a href="${exploreHref(k, sk)}" data-link class="${state.sub === sk ? "active" : ""}">${esc(sn)}</a>`).join("")}</div>` : "");
  }).join("")
    + `<div class="legal-links"><a href="/terms" data-link>Foydalanuvchi shartnomasi</a><a href="/privacy" data-link>Maxfiylik siyosati</a></div>`;

  const cartN = state.cart.reduce((a, l) => a + l.qty, 0);
  const me = state.me;
  $("#topRight").innerHTML = `
    <a class="top-btn create" href="/add" data-link>${I.plus}<span>Yaratish</span></a>
    ${me ? `<a class="top-btn icon chat-btn" href="/chats" data-link aria-label="Xabarlar" title="Xabarlar">${I.chat}<b class="cart-badge" data-badge="allchats" hidden></b></a>` : ""}
    ${classifieds() ? "" : `<a class="top-btn icon cart-btn" href="/cart" data-link aria-label="Savat">${I.cart}<b class="cart-badge" ${cartN ? "" : "hidden"}>${cartN}</b></a>`}
    <button class="top-btn lang-btn" id="langBtn" translate="no" title="${{ uz: "Tilni almashtirish", ru: "Сменить язык", en: "Change language" }[LANG]}">${LANGS.find(([c]) => c === LANG)[1]}</button>
    <button class="top-btn icon" id="themeBtn" aria-label="Mavzuni almashtirish">${document.documentElement.dataset.theme === "light" ? I.moon : I.sun}</button>
    ${me ? `<button class="me-btn" id="meBtn" aria-label="Profil">${avatarHtml(me.name, me.avatar, "avatar sm")}</button>`
         : `<a class="btn btn-light login-btn" href="/login" data-link>Kirish</a>`}`;

  const bottom = [NAV[0], NAV[1], { path: "/add", label: "Yaratish", icon: "plus" },
    classifieds() ? { path: "/chats", label: "Xabarlar", icon: "chat", badge: "allchats" } : { path: "/cart", label: "Savat", icon: "cart" },
    { path: me ? "/profile" : "/login", label: me ? "Profil" : "Kirish", icon: "user" }];
  $("#bottomNav").innerHTML = bottom.map((n) => `<a href="${n.path}" data-link class="${active(n.path) ? "active" : ""}">${I[n.icon]}<span>${n.label}</span>${n.path === "/cart" ? `<b class="cart-badge" ${cartN ? "" : "hidden"}>${cartN}</b>` : ""}${n.badge ? `<b class="cart-badge" data-badge="${n.badge}" hidden></b>` : ""}</a>`).join("");
  if (typeof paintUnread === "function") paintUnread();
}

function closeMenus() { $$(".menu").forEach((m) => m.remove()); }

document.addEventListener("click", (e) => {
  const langPick = e.target.closest("[data-lang]");
  if (langPick) { closeMenus(); return langPick.dataset.lang === LANG ? null : setLang(langPick.dataset.lang); }
  if (e.target.closest("#langBtn")) {
    if ($(".menu")) return closeMenus();
    const m = document.createElement("div");
    m.className = "menu lang-menu";
    m.setAttribute("translate", "no");
    m.innerHTML = LANGS.map(([c, short, name]) => `<button data-lang="${c}" class="${c === LANG ? "on" : ""}"><b>${short}</b> ${name}${c === LANG ? " " + I.check : ""}</button>`).join("");
    document.body.appendChild(m);
    return;
  }
  if (e.target.closest("#themeBtn")) {
    const next = document.documentElement.dataset.theme === "light" ? "dark" : "light";
    document.documentElement.dataset.theme = next;
    store.set("theme", next);
    return renderChrome();
  }
  if (e.target.closest("#meBtn")) {
    if ($(".menu")) return closeMenus();
    const me = state.me;
    const m = document.createElement("div");
    m.className = "menu";
    m.innerHTML = `
      <div class="menu-head">${avatarHtml(me.name, me.avatar)}<div><b>${esc(me.name)}</b><small>${esc(ROLE_NAME[me.role])}</small></div></div>
      <a href="/profile" data-link>${I.user} Profil</a>
      ${cabinetLinks().map((n) => `<a href="${n.path}" data-link>${I[n.icon]} ${n.label}${n.badge ? ` <b class="nav-badge" data-badge="${n.badge}" hidden></b>` : ""}</a>`).join("")}
      <button data-act="logout">${I.logout} Chiqish</button>`;
    document.body.appendChild(m);
    if (typeof paintUnread === "function") paintUnread();
    return;
  }
  if (e.target.closest('.menu [data-act="logout"]')) { closeMenus(); return logout(); }
  if (!e.target.closest(".menu")) closeMenus();
});

async function logout() {
  await post("/api/auth/logout").catch(() => {});
  state.me = null;
  toast("Tizimdan chiqdingiz");
  navigate("/");
}

/* ================================================================ search box: suggestions while typing, recent searches */
(() => {
  const form = $("#searchForm"), input = $("#searchInput");
  const box = document.createElement("div");
  box.className = "sugg"; box.id = "sugg"; box.hidden = true; box.setAttribute("role", "listbox");
  form.appendChild(box);
  input.setAttribute("aria-controls", "sugg"); input.setAttribute("aria-autocomplete", "list"); input.setAttribute("aria-expanded", "false");
  const LOUPE = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"><circle cx="11" cy="11" r="7"/><path d="m20 20-4-4"/></svg>';
  let timer = 0, seq = 0, sel = -1;
  const recent = () => store.get("recentQ", []);
  const remember = (q) => store.set("recentQ", [q, ...recent().filter((x) => x.toLowerCase() !== q.toLowerCase())].slice(0, 8));
  const hl = (t, q) => {   // the typed part in bold
    const i = q ? t.toLowerCase().indexOf(q.toLowerCase()) : -1;
    return i < 0 ? esc(t) : esc(t.slice(0, i)) + "<b>" + esc(t.slice(i, i + q.length)) + "</b>" + esc(t.slice(i + q.length));
  };
  const items = () => [...box.querySelectorAll(".sg-item")];
  const show = (html) => {
    box.innerHTML = html; box.hidden = !html; sel = -1;
    input.setAttribute("aria-expanded", String(!!html));
  };
  const renderRecent = () => {
    const r = recent();
    show(r.length ? `<div class="sg-head"><span>Oxirgi qidiruvlar</span><button type="button" class="sg-clear" data-clear>Tozalash</button></div>`
      + r.map((q) => `<div class="sg-row"><button type="button" class="sg-item" data-q="${esc(q)}">${I.clock}<span translate="no">${esc(q)}</span></button>
          <button type="button" class="sg-rm" data-rm="${esc(q)}" aria-label="O'chirish" title="O'chirish">${I.close}</button></div>`).join("") : "");
  };
  const load = async () => {
    const q = input.value.trim();
    if (!q) return renderRecent();
    const my = ++seq;
    let d;
    try { d = await api("/api/search/suggest?q=" + encodeURIComponent(q)); } catch { return; }
    if (my !== seq || document.activeElement !== input) return;
    const parts = [];
    parts.push(...(d.texts.length ? d.texts : [q]).map((t) =>
      `<button type="button" class="sg-item" data-q="${esc(t)}">${LOUPE}<span translate="no">${hl(t, q)}</span></button>`));
    if (d.cats.length) parts.push(`<div class="sg-head"><span>Kategoriyalar</span></div>` + d.cats.map((c) =>
      `<a class="sg-item" href="${exploreHref(c.key, c.sub)}" data-link>${I.explore}<span>${hl(catLoc(c), q)}${c.parent ? ` <small>· ${esc(catLoc(c.parent))}</small>` : ""}</span></a>`).join(""));
    if (d.shops.length) parts.push(`<div class="sg-head"><span>Do'konlar</span></div>` + d.shops.map((s) =>
      `<a class="sg-item" href="/s/${esc(s.slug)}" data-link>${avatarHtml(s.name, s.logo, "avatar sm")}<span translate="no">${hl(s.name, q)}</span>${vmark(s, "sm")}</a>`).join(""));
    show(parts.join(""));
  };
  const close = () => { clearTimeout(timer); seq++; show(""); };
  const go = (q) => {
    input.value = q;
    remember(q);
    close(); input.blur();
    // inside a category the search stays in it (a chip «Hammasi» widens it)
    navigate(location.pathname === "/explore" && state.category ? exploreHref(state.category, state.sub, q) : exploreHref("", "", q));
  };
  input.addEventListener("input", () => { clearTimeout(timer); timer = setTimeout(load, 150); });
  input.addEventListener("focus", load);
  input.addEventListener("blur", () => setTimeout(() => { if (document.activeElement !== input) close(); }, 150));
  input.addEventListener("keydown", (e) => {
    const list = items();
    if (e.key === "Escape") { close(); return; }
    if ((e.key === "ArrowDown" || e.key === "ArrowUp") && list.length) {
      e.preventDefault();
      sel = e.key === "ArrowDown" ? (sel + 1 >= list.length ? -1 : sel + 1) : (sel < 0 ? list.length - 1 : sel - 1);
      list.forEach((x, i) => x.classList.toggle("on", i === sel));
      if (sel >= 0) list[sel].scrollIntoView({ block: "nearest" });
      return;
    }
    if (e.key === "Enter" && sel >= 0 && list[sel]) { e.preventDefault(); list[sel].click(); }
  });
  box.addEventListener("mousedown", (e) => e.preventDefault());   // keep the focus in the box while clicking
  box.addEventListener("click", (e) => {
    const b = e.target.closest("button, a");
    if (!b) return;
    if ("clear" in b.dataset) { store.set("recentQ", []); return renderRecent(); }
    if (b.dataset.rm) { store.set("recentQ", recent().filter((x) => x !== b.dataset.rm)); return renderRecent(); }
    if (b.dataset.q) return go(b.dataset.q);
    if (b.tagName === "A") { remember(input.value.trim() || b.textContent.trim()); close(); input.blur(); }   // the router follows the link
  });
  form.addEventListener("submit", (e) => {
    e.preventDefault();
    const q = input.value.trim();
    if (q) go(q); else { close(); navigate("/explore"); }
  });
})();
