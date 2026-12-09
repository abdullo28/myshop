"use strict";
/* feed (reels), catalog grids */

function detectKind(url) {
  if (/^\/p\/\d+/.test(url) || /myshop\.uz\/p\/\d+/i.test(url)) return "myshop";
  let host = "";
  try { host = new URL(/^https?:\/\//i.test(url) ? url : "https://" + url).hostname.toLowerCase(); } catch {}
  if (host === "uzum.uz" || host.endsWith(".uzum.uz")) return "uzum";
  if (host === "t.me" || host === "telegram.me" || host.endsWith(".t.me")) return "telegram";
  if (host === "instagram.com" || host.endsWith(".instagram.com")) return "instagram";
  return "website";
}
function shopFromUrl(url) {
  try {
    const u = new URL(/^https?:\/\//i.test(url) ? url : "https://" + url);
    const kind = detectKind(url);
    const first = u.pathname.split("/").filter(Boolean)[0];
    if ((kind === "telegram" || kind === "instagram") && first) return "@" + first;
    if (kind === "uzum") return "Uzum Market";
    return u.hostname.replace(/^www\./, "");
  } catch { return ""; }
}
function parseVideo(url) {
  url = url.trim();
  if (!/^https?:\/\//i.test(url)) url = "https://" + url;
  let m = url.match(/^https?:\/\/(?:www\.|m\.)?youtube\.com\/shorts\/([\w-]{11})/i)
       || url.match(/^https?:\/\/(?:www\.|m\.)?youtube\.com\/watch\?(?:.*&)?v=([\w-]{11})/i)
       || url.match(/^https?:\/\/youtu\.be\/([\w-]{11})/i);
  if (m) return { source: "youtube", id: m[1] };
  m = url.match(/^https?:\/\/(?:www\.)?instagram\.com\/(?:[\w.]+\/)?(?:reel|reels|p)\/([\w-]+)/i);
  if (m) return { source: "instagram", id: m[1] };
  return null;
}
const thumb = (v) => v.source === "youtube" ? `https://i.ytimg.com/vi/${encodeURIComponent(v.videoId)}/hqdefault.jpg`
  : v.source === "myshop" ? v.poster || null : null;
/* an uploaded video without a cover: the browser shows its first frames */
const framePoster = (v, cls) => `<video class="${cls}" src="${esc(v.videoUrl)}#t=0.5" muted playsinline preload="metadata"></video>`;
const SOURCE_LABEL = { youtube: "Shorts", instagram: "Reels", myshop: "myshop" };
function embedUrl(v) {
  const id = encodeURIComponent(v.videoId);
  if (v.source === "youtube") {
    // always start muted so autoplay is never blocked, then turn the sound on via the player API (applySound)
    return `https://www.youtube-nocookie.com/embed/${id}?autoplay=1&mute=1&loop=1&playlist=${id}` +
      `&playsinline=1&rel=0&modestbranding=1&enablejsapi=1&origin=${encodeURIComponent(location.origin)}`;
  }
  return `https://www.instagram.com/reel/${id}/embed/`;
}

/* ================================================================ reels feed */
let observer;
const viewed = new Set();

page(/^\/$/, () => renderFeed(null));
/* a video's address: /v/CK-4GDdiVHI (11 characters, like YouTube); old /v/123 links still open */
page(/^\/v\/(\d+|[A-Za-z0-9_-]{11})$/, (m) => renderFeed(m[1]));

async function renderFeed(start) {
  let startId = null;
  if (start) {
    const known = [...state.grid, ...state.home].find((v) => v.slug === start || String(v.id) === start);
    if (known) startId = known.id;
    else {
      try {
        const v = await api("/api/videos/" + encodeURIComponent(start));
        startId = v.id;
        state.opened = v;
      } catch (err) { toast(err.message); }
    }
  }
  app.innerHTML = `<div class="lenta">
    <div class="stage"><div class="track" id="track"></div></div>
    <aside class="info" id="info"></aside>
  </div>`;
  /* "Lenta" (/) always plays the recommendations; a video opened from a grid page
     (saved, catalog, shop, product…) plays inside that list */
  let list;
  if (startId && state.grid.some((v) => v.id === startId)) list = state.grid;
  else {
    if (!state.home.length) state.home = await api("/api/videos?sort=foryou").catch(() => []);
    list = state.home;
    if (startId && !list.some((v) => v.id === startId)) {
      const v = state.opened?.id === startId ? state.opened : await api("/api/videos/" + startId).catch((err) => { toast(err.message); });
      if (v) list = [v, ...list];
    }
  }
  state.feed = list;
  const track = $("#track");
  if (!track) return;
  if (!list.length) {
    $(".lenta").innerHTML = `<div class="empty" style="flex:1"><div class="big">🎬</div>
      <p>Hali videolar yo'q. Birinchi bo'ling!</p>
      <a class="btn btn-primary" href="/add" data-link>${icon("plus")} Video qo'shish</a></div>`;
    return;
  }
  track.innerHTML = list.map(slideHtml).join("");
  observer = new IntersectionObserver(onSlideVisible, { root: track, threshold: 0.6 });
  $$(".slide", track).forEach((s) => observer.observe(s));
  const idx = Math.max(0, list.findIndex((v) => v.id === startId));
  track.children[idx].scrollIntoView({ behavior: "instant", block: "start" });
  showInfo(list[idx]);
}

function teardownFeed() {
  observer?.disconnect();
  observer = null;
  closeSheet();
}

function slideHtml(v) {
  const t = thumb(v);
  const liked = state.liked.has(v.id);
  const saved = state.saved.includes(v.id);
  return `<section class="slide" data-id="${v.id}">
    <div class="vbox">
      ${t ? `<img class="poster" src="${esc(t)}" alt="">` : v.source === "myshop" ? framePoster(v, "poster") : `<div class="ig-poster">${I.instagram}</div>`}
      <div class="caption">
        <div class="t">${esc(v.title)}</div>
        <div class="v">${fmtNum(v.views)} ko'rish</div>
        ${vprodHtml(v)}
      </div>
    </div>
    <div class="rail">
      <button class="rbtn" data-act="sound" ${v.source === "instagram" ? "disabled title=\"Instagram videosida ovoz video ichida boshqariladi\"" : ""} aria-label="Ovoz">${soundOn() ? I.soundOn : I.soundOff}</button>
      <div class="spacer"></div>
      <button class="rbtn ${liked ? "on-like" : ""}" data-act="like" aria-label="Yoqdi">${I.heart}</button>
      <div class="rcount" data-c="likes">${fmtNum(v.likes)}</div>
      <button class="rbtn" data-act="comments" aria-label="Izohlar">${I.comment}</button>
      <div class="rcount" data-c="comments">${fmtNum(v.comments)}</div>
      <button class="rbtn ${saved ? "on-save" : ""}" data-act="save" aria-label="Saqlash">${I.bookmark}</button>
      <div class="rcount" data-c="saves">${fmtNum(v.saves)}</div>
      <button class="rbtn" data-act="share" aria-label="Ulashish">${I.share}</button>
      <div class="rcount"></div>
      <a class="rbtn" ${v.source === "myshop" ? "hidden" : ""} href="${esc(v.videoUrl)}" target="_blank" rel="noopener noreferrer" title="Asl videoni ochish" aria-label="Asl video">${I.more}</a>
      <div class="spacer"></div>
      <button class="rbtn nav-arrow" data-act="prev" aria-label="Oldingi">${I.up}</button>
      <div class="spacer nav-arrow" style="height:8px"></div>
      <button class="rbtn nav-arrow" data-act="next" aria-label="Keyingi">${I.down}</button>
    </div>
  </section>`;
}

/* ---------- sound: on by default. Browsers only allow sound after the visitor has interacted with the page,
   so until the first click / tap / key press the video plays muted, then the sound comes on by itself. */
let gestured = navigator.userActivation?.hasBeenActive ?? false;
const soundOn = () => !state.muted && gestured;
function applySound(f) {
  if (f.tagName === "VIDEO") {   // a video uploaded to myshop.uz: a plain <video>
    f.muted = !soundOn();
    f.play?.().catch(() => { if (!f.muted) { f.muted = true; f.play().catch(() => {}); } });
    return;
  }
  const cmd = (func, args = []) => f.contentWindow?.postMessage(JSON.stringify({ event: "command", func, args }), "*");
  if (soundOn()) { cmd("unMute"); cmd("setVolume", [100]); } else cmd("mute");
}
function applySoundAll() {
  $$('[data-act="sound"]:not([disabled])').forEach((b) => { b.innerHTML = soundOn() ? I.soundOn : I.soundOff; });
  $$(".vbox iframe, .vbox video.vmain").forEach(applySound);
  $$(".vbox video.vmain").forEach((f) => f.dispatchEvent(new Event("volumechange")));
}
function toggleSound() {
  state.muted = soundOn(); // flip what the user actually hears
  gestured = true;
  store.set("muted", state.muted);
  applySoundAll();
}

/* ---------- the player of videos uploaded to myshop.uz: play / pause, seek bar, time, volume */
const PI = {
  play: '<svg viewBox="0 0 24 24"><path d="M8 5.5v13l10.5-6.5z" fill="currentColor"/></svg>',
  pause: '<svg viewBox="0 0 24 24"><rect x="6.5" y="5" width="4" height="14" rx="1.2" fill="currentColor"/><rect x="13.5" y="5" width="4" height="14" rx="1.2" fill="currentColor"/></svg>',
  back: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M3 12a9 9 0 1 0 3-6.7L3 8"/><path d="M3 3v5h5"/><text x="12" y="15.5" text-anchor="middle" font-size="7.5" font-weight="700" fill="currentColor" stroke="none" font-family="Arial">5</text></svg>',
  fwd: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M21 12a9 9 0 1 1-3-6.7L21 8"/><path d="M21 3v5h-5"/><text x="12" y="15.5" text-anchor="middle" font-size="7.5" font-weight="700" fill="currentColor" stroke="none" font-family="Arial">5</text></svg>',
};
const fmtTime = (s) => {
  s = Math.max(0, Math.floor(s || 0));
  const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), x = String(s % 60).padStart(2, "0");
  return h ? `${h}:${String(m).padStart(2, "0")}:${x}` : `${m}:${x}`;
};
function mountPlayer(box, v) {
  box.querySelector(".caption").insertAdjacentHTML("beforebegin",
    `<video class="vmain" src="${esc(v.videoUrl)}" ${v.poster ? `poster="${esc(v.poster)}"` : ""} playsinline loop muted autoplay preload="auto"></video>
    <div class="vflash" aria-hidden="true"></div>
    <div class="vctl">
      <input class="vseek" type="range" min="0" max="1000" step="1" value="0" aria-label="Video vaqti">
      <div class="vctl-row">
        <button type="button" class="vcb" data-vc="play" aria-label="Pauza">${PI.pause}</button>
        <button type="button" class="vcb vskip" data-vc="back" aria-label="5 soniya orqaga">${PI.back}</button>
        <button type="button" class="vcb vskip" data-vc="fwd" aria-label="5 soniya oldinga">${PI.fwd}</button>
        <span class="vtime" translate="no">0:00 / 0:00</span>
        <span class="vgap"></span>
        <div class="vvol">
          <button type="button" class="vcb" data-vc="mute" aria-label="Ovoz">${soundOn() ? I.soundOn : I.soundOff}</button>
          <input class="vvol-r" type="range" min="0" max="1" step="0.05" aria-label="Ovoz balandligi">
        </div>
      </div>
    </div>`);
  box.classList.add("has-player");
  const f = box.querySelector("video.vmain");
  const seek = box.querySelector(".vseek"), time = box.querySelector(".vtime");
  const playBtn = box.querySelector('[data-vc="play"]'), muteBtn = box.querySelector('[data-vc="mute"]');
  const vol = box.querySelector(".vvol-r"), flash = box.querySelector(".vflash");
  f.volume = store.get("volume", 1);
  let dragging = false;

  const paint = () => {
    const d = f.duration || 0;
    const p = d ? f.currentTime / d : 0;
    if (!dragging) seek.value = Math.round(p * 1000);
    seek.style.setProperty("--p", (dragging ? seek.value / 10 : p * 100) + "%");
    time.textContent = `${fmtTime(dragging ? (seek.value / 1000) * d : f.currentTime)} / ${fmtTime(d)}`;
  };
  const loop = () => { if (!f.isConnected) return; if (!f.paused) paint(); requestAnimationFrame(loop); };
  requestAnimationFrame(loop);
  const syncPlay = () => {
    playBtn.innerHTML = f.paused ? PI.play : PI.pause;
    playBtn.setAttribute("aria-label", tr(f.paused ? "Ijro etish" : "Pauza"));
    box.classList.toggle("paused", f.paused);
    if (f.paused) flash.innerHTML = PI.play;
  };
  const syncVol = () => {
    const on = !f.muted && f.volume > 0;
    muteBtn.innerHTML = on ? I.soundOn : I.soundOff;
    vol.value = f.muted ? 0 : f.volume;
    vol.style.setProperty("--p", (f.muted ? 0 : f.volume * 100) + "%");
  };
  const showFlash = (html) => {
    flash.innerHTML = html;
    flash.classList.remove("go");
    void flash.offsetWidth;   // restart the animation
    flash.classList.add("go");
  };
  const toggle = () => {
    if (f.paused) f.play().catch(() => {}); else f.pause();
    showFlash(PI.play);   // while paused the big play sign stays (CSS); on play it fades out
  };
  const skip = (sec) => {
    if (!f.duration) return;
    f.currentTime = Math.min(Math.max(0, f.currentTime + sec), f.duration - 0.1);
    if (!f.paused) showFlash(sec < 0 ? PI.back : PI.fwd);
    paint();
  };
  box._player = { toggle, skip };

  f.addEventListener("loadedmetadata", () => {
    box.classList.toggle("wide", f.videoWidth > f.videoHeight * 1.05);   // landscape: shown whole, not cropped
    paint();
  });
  ["play", "pause"].forEach((ev) => f.addEventListener(ev, syncPlay));
  f.addEventListener("timeupdate", paint);
  f.addEventListener("volumechange", syncVol);
  f.addEventListener("click", toggle);
  playBtn.addEventListener("click", toggle);
  box.querySelector('[data-vc="back"]').addEventListener("click", () => skip(-5));
  box.querySelector('[data-vc="fwd"]').addEventListener("click", () => skip(5));
  muteBtn.addEventListener("click", toggleSound);
  seek.addEventListener("pointerdown", () => { dragging = true; });
  seek.addEventListener("input", () => {
    dragging = true;
    if (f.duration) f.currentTime = (seek.value / 1000) * f.duration;
    paint();
  });
  const release = () => { dragging = false; paint(); };
  seek.addEventListener("change", release);
  seek.addEventListener("pointerup", release);
  seek.addEventListener("pointercancel", release);
  vol.addEventListener("input", () => {
    const x = Number(vol.value);
    if (x > 0) { f.volume = x; store.set("volume", x); }
    if ((x > 0) !== soundOn()) toggleSound(); else syncVol();
  });
  // a swipe on the controls must not scroll the feed to the next video
  box.querySelector(".vctl").addEventListener("touchmove", (e) => e.stopPropagation(), { passive: true });
  syncPlay();
  syncVol();
  applySound(f);
}
for (const ev of ["pointerdown", "pointerup", "touchend", "keydown", "click"]) {
  document.addEventListener(ev, (e) => {
    if (gestured || e.target.closest?.('[data-act="sound"]')) return; // the sound button handles itself
    if (navigator.userActivation && !navigator.userActivation.isActive) return; // e.g. a swipe: not a real tap yet
    gestured = true;
    if (!state.muted) applySoundAll();
  }, { capture: true });
}

/* ---------- Instagram: its embed is a whole post card (profile header, likes, comment box).
   The card is loaded at a fixed 400px width, where the video sits at a known place
   (a 400x500 frame under the 54px header, the 9:16 video centred in it), and is then
   scaled and shifted so that only the video fills the slide. */
const IG = { w: 400, h: 1000, vx: 200, vy: 54 + 250, vw: 281.25, vh: 500 };
function fitInstagram(box) {
  const f = box.querySelector("iframe.ig");
  if (!f) return;
  const B = box.clientWidth, H = box.clientHeight;
  const s = Math.max(B / IG.vw, H / IG.vh);
  f.style.transform = `translate(${B / 2 - IG.vx * s}px, ${H / 2 - IG.vy * s}px) scale(${s})`;
}
const igResize = new ResizeObserver((entries) => entries.forEach((e) => fitInstagram(e.target)));

/* phone: the video's products on top of it; several products -> swipe or ‹ › buttons */
const VP_HIDE = `<button type="button" class="vp-hide" data-act="prod-hide" aria-label="Mahsulotni yashirish">Yashirish <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"><path d="m6 9 6 6 6-6"/></svg></button>`;
function vprodHtml(v) {
  const n = v.products.length;
  if (!n) return "";
  // hidden card -> a small "Mahsulotlar" chip in the corner brings it back (body.prod-hidden, for all videos)
  const show = `<button type="button" class="vp-show" data-act="prod-show">${I.bag} Mahsulotlar (${n})</button>`;
  if (n === 1) return `<div class="vprod">${VP_HIDE}${productHtml(v.products[0])}</div>${show}`;
  return `<div class="vprod multi">${VP_HIDE}
    <div class="vp-track">${v.products.map((p) => `<div class="vp-slide">${productHtml(p)}</div>`).join("")}</div>
    <button type="button" class="vp-arrow prev" data-vp="-1" aria-label="Oldingi mahsulot" hidden>${I.up}</button>
    <button type="button" class="vp-arrow next" data-vp="1" aria-label="Keyingi mahsulot">${I.up}</button>
    <div class="vp-dots">${v.products.map((_, i) => `<i class="${i ? "" : "on"}"></i>`).join("")}<span>1/${n}</span></div>
  </div>${show}`;
}
function vprodSync(track) {
  const box = track.closest(".vprod");
  const n = track.children.length;
  const i = Math.round(track.scrollLeft / Math.max(1, track.clientWidth));
  box.querySelectorAll(".vp-dots i").forEach((d, j) => d.classList.toggle("on", j === i));
  box.querySelector(".vp-dots span").textContent = `${i + 1}/${n}`;
  box.querySelector(".vp-arrow.prev").hidden = i <= 0;
  box.querySelector(".vp-arrow.next").hidden = i >= n - 1;
}
document.addEventListener("scroll", (e) => {
  if (e.target.classList?.contains("vp-track")) vprodSync(e.target);
}, { capture: true, passive: true });

function onSlideVisible(entries) {
  for (const e of entries) {
    const box = e.target.querySelector(".vbox");
    if (e.isIntersecting) {
      const id = Number(e.target.dataset.id);
      const v = state.feed.find((x) => x.id === id);
      if (location.pathname !== vurl(v)) history.replaceState({}, "", vurl(v) + location.search);
      if (v.source === "myshop") {
        if (!box.querySelector("video.vmain")) mountPlayer(box, v);
      } else if (!box.querySelector("iframe")) {
        const ig = v.source === "instagram";
        box.querySelector(".caption").insertAdjacentHTML("beforebegin",
          `<iframe src="${esc(embedUrl(v))}" ${ig ? 'class="ig" scrolling="no"' : ""} allow="autoplay; encrypted-media; picture-in-picture; clipboard-write" allowfullscreen title="Video"></iframe>`);
        const f = box.querySelector("iframe");
        if (ig) { fitInstagram(box); igResize.observe(box); }
        else f.addEventListener("load", () => { applySound(f); setTimeout(() => applySound(f), 700); setTimeout(() => applySound(f), 1600); });
      }
      if (state.current?.id !== id) showInfo(v);
      if (!viewed.has(id)) {
        viewed.add(id);
        post(`/api/videos/${id}/view`).then((r) => { v.views = r.views; }).catch(() => {});
      }
    } else {
      box.querySelector("iframe")?.remove();
      box.querySelectorAll("video.vmain, .vflash, .vctl").forEach((el) => el.remove());
      box.classList.remove("has-player", "paused", "wide");
      delete box._player;
      igResize.unobserve(box);
    }
  }
}

/* ---------- info panel: shop / author + products / comments */
function showInfo(v) {
  state.current = v;
  state.tab = "products";
  const info = $("#info");
  if (!info || !v) return;
  const sh = v.shop;
  const head = sh
    ? `<a href="/s/${esc(sh.slug)}" data-link class="who-link">${avatarHtml(sh.name, sh.logo)}
        <div class="who"><div class="name"><span>${esc(sh.name)}</span>${vmark(sh, "sm")}</div>
        <div class="handle">@${esc(sh.slug)} · <span data-subs="${sh.id}">${fmtNum(sh.subscribers)}</span> obunachi</div></div></a>
       ${sh.subscribed !== undefined ? subscribeBtn(sh) : ""}`
    : `<div class="who-link">${avatarHtml(v.author || "?")}
        <div class="who"><div class="name"><span>${esc(v.author || "Mehmon")}</span></div>
        <div class="handle">${esc(catLabel(v))}</div></div></div>`;
  info.innerHTML = `
    <div class="author">${head}${state.me && v.userId === state.me.id ? "" : reportBtn("video", v.id, v.title, "icon-btn sm report-ic")}<button class="sheet-close" data-act="close-sheet" aria-label="Yopish">${I.close}</button></div>
    <div class="box">
      <div class="tabs">
        <button data-tab="products" class="active">Mahsulotlar (${v.products.length})</button>
        <button data-tab="comments">Izohlar (<span id="cmtCount">${v.comments}</span>)</button>
      </div>
      <div class="tab-body" id="tabBody"></div>
      <div id="tabFoot"></div>
    </div>`;
  renderTab();
}

function subscribeBtn(sh) {
  if (state.me?.shop?.id === sh.id) return `<a class="follow" href="/seller" data-link>Kabinet</a>`;
  return `<button class="follow ${sh.subscribed ? "on" : ""}" data-act="subscribe" data-shop="${sh.id}">${sh.subscribed ? "Obunadasiz" : "Obuna bo'lish"}</button>`;
}

async function toggleSubscribe(btn, shopId) {
  if (!state.me) return loginRedirect();
  const undo = btn.classList.contains("on");
  try {
    const r = await post(`/api/shops/${shopId}/subscribe`, { undo });
    $$(`[data-act="subscribe"][data-shop="${shopId}"]`).forEach((b) => {
      b.classList.toggle("on", r.subscribed);
      b.textContent = r.subscribed ? "Obunadasiz" : "Obuna bo'lish";
    });
    $$(`[data-subs="${shopId}"]`).forEach((x) => { x.textContent = fmtNum(r.subscribers); });
    for (const v of [...state.feed, ...state.grid]) if (v.shop?.id === shopId) Object.assign(v.shop, r);
    toast(r.subscribed ? "Do'konga obuna bo'ldingiz" : "Obuna bekor qilindi");
    return r;
  } catch (err) { toast(err.message); }
}

function renderTab() {
  const v = state.current;
  const body = $("#tabBody"), foot = $("#tabFoot");
  if (!body || !v) return;
  $$(".tabs button").forEach((b) => b.classList.toggle("active", b.dataset.tab === state.tab));
  if (state.tab === "products") {
    foot.innerHTML = "";
    body.innerHTML = (v.products.map(productHtml).join("") || '<div class="muted-note">Mahsulotlar yo\'q</div>') +
      (v.description ? `<div class="desc">${esc(v.description)}</div>` : "");
    return;
  }
  body.innerHTML = '<div class="muted-note">Yuklanmoqda…</div>';
  foot.innerHTML = state.me
    ? `<form class="cmt-form" id="cmtForm"><input name="text" maxlength="500" placeholder="Izoh yozing…" autocomplete="off" required><button>Yuborish</button></form>`
    : `<div class="cmt-form"><a class="btn btn-primary" style="flex:1" href="/login" data-link>Izoh yozish uchun kiring</a></div>`;
  const vid = v.id;
  api(`/api/videos/${vid}/comments`).then((list) => {
    if (state.current?.id !== vid || state.tab !== "comments") return;
    body.innerHTML = list.length ? list.map(commentHtml).join("") : '<div class="muted-note">Hali izohlar yo\'q. Birinchi bo\'lib yozing!</div>';
  }).catch((err) => { body.innerHTML = `<div class="muted-note">${esc(err.message)}</div>`; });
}

function productHtml(p) {
  const shop = p.shop || shopFromUrl(p.url) || KIND_NAME[p.kind];
  const internal = p.kind === "myshop";
  const linkAttrs = internal ? `href="${esc(p.url)}" data-link data-act="quick-view" data-item="${p.itemId}"` : `href="${esc(p.url)}" target="_blank" rel="noopener noreferrer nofollow"`;
  const img = p.image
    ? `<img src="${esc(p.image)}" alt="" loading="lazy" referrerpolicy="no-referrer" onerror="this.parentNode.classList.add('kind-${p.kind}');this.outerHTML=I['${p.kind}']">`
    : I[p.kind];
  const soldOut = internal && p.stock <= 0;
  return `<div class="prod">
    <a class="pimg ${p.image ? "" : "kind-" + p.kind}" ${linkAttrs}>${img}</a>
    <a class="pbody" ${linkAttrs}>
      ${p.price != null ? `<div class="price">${p.hasVariants ? "dan " : ""}${fmtPrice(p.price)}${p.oldPrice ? `<s>${fmtMoney(p.oldPrice)} so'm</s>` : ""}</div>` : ""}
      <div class="shop"><span class="dot kind-${p.kind}">${I[p.kind]}</span>${esc(shop)}</div>
      <div class="ptitle">${esc(L(p.title, p.titleRu) || KIND_NAME[p.kind] + " sahifasida ko'rish")}</div>
    </a>
    ${internal && classifieds()
      ? `<button class="cart" data-chat-item="${p.itemId}" title="Sotuvchiga yozish" aria-label="Sotuvchiga yozish">${I.chat}</button>`
      : internal
      ? (soldOut ? `<span class="soldout">Tugagan</span>`
        : p.hasVariants ? `<button class="cart" data-act="pick-variant" data-item="${p.itemId}" title="Variantni tanlang" aria-label="Variantni tanlang">${I.cartPlus}</button>`
        : `<button class="cart" data-act="add-cart" data-item="${p.itemId}" title="Savatga qo'shish" aria-label="Savatga qo'shish">${I.cartPlus}</button>`)
      : `<a class="cart ext" ${linkAttrs} title="${esc(KIND_NAME[p.kind])}da ochish" aria-label="Do'konda ochish">${I.ext}</a>`}
  </div>`;
}

function commentHtml(c) {
  return `<div class="cmt">${avatarHtml(c.name)}<div>
    <b>${esc(c.name)}</b><time>${timeAgo(c.createdAt)}</time>
    <p>${esc(c.text)}</p></div></div>`;
}

/* ---------- mobile bottom sheet */
function openSheet(tab) {
  if (tab) { state.tab = tab; renderTab(); }
  const info = $("#info");
  if (!info || matchMedia("(min-width: 901px)").matches) return;
  info.classList.add("open");
  if (!$(".scrim")) {
    const s = document.createElement("div");
    s.className = "scrim";
    s.addEventListener("click", closeSheet);
    document.body.appendChild(s);
  }
}
function closeSheet() {
  $("#info")?.classList.remove("open");
  $(".scrim")?.remove();
}

/* ---------- product quick view: slides over the info panel, the video keeps playing */
async function quickView(itemId) {
  const info = $("#info");
  if (!info) return navigate("/p/" + itemId);
  let it;
  try { it = await api("/api/items/" + itemId); } catch (err) { return toast(err.message); }
  closeQuickView();
  const phone = matchMedia("(max-width: 900px)").matches;
  const fromCard = phone && !info.classList.contains("open");
  if (phone) openSheet();
  const imgs = it.images.length ? it.images : [""];
  const sh = it.shop;
  const desc = L(it.description, it.descriptionRu);
  const off = it.oldPrice ? Math.round((1 - it.price / it.oldPrice) * 100) : 0;
  const qv = document.createElement("div");
  qv.className = "qv";
  qv.id = "qv";
  if (fromCard) qv.dataset.fromCard = "1";
  qv.innerHTML = `
    <button type="button" class="qv-x" data-qv-close aria-label="Yopish">${I.close}</button>
    <div class="qv-scroll">
      <div class="qv-gal">
        <div class="qv-track">${imgs.map((u) => u
          ? `<div class="qv-slide"><img src="${esc(u)}" alt="" referrerpolicy="no-referrer"></div>`
          : `<div class="qv-slide noimg">${I.image}</div>`).join("")}</div>
        ${off > 0 && !it.options.length ? `<span class="off">−${off}%</span>` : ""}
        ${imgs.length > 1 ? `<div class="qv-dots">${imgs.map((_, i) => `<i class="${i ? "" : "on"}"></i>`).join("")}</div>` : ""}
      </div>
      <div class="qv-body">
        <div class="qv-price" data-price></div>
        ${imgs.length > 1 ? `<div class="qv-thumbs">${imgs.map((u, i) => `<button type="button" class="${i ? "" : "on"}" data-to="${i}"><img src="${esc(u)}" alt="" referrerpolicy="no-referrer"></button>`).join("")}</div>` : ""}
        <h3 class="qv-title">${esc(itemTitle(it))}</h3>
        <small class="stock" data-stock></small>
        ${vOptsHtml(it)}
        <a class="qv-shop" href="/s/${esc(sh.slug)}" data-link>${avatarHtml(sh.name, sh.logo)}<div><b>${esc(sh.name)} ${vmark(sh, "sm")}</b><small>@${esc(sh.slug)}</small></div></a>
        ${desc ? `<div class="qv-desc"><h4>Tavsif</h4><p>${esc(desc)}</p></div>` : ""}
        <a class="qv-more" href="/p/${it.id}" data-link>Mahsulot sahifasini ochish ›</a>
      </div>
    </div>
    <div class="qv-foot">${it.stock > 0 || classifieds() ? buyRowHtml(it) : `<button class="btn wide" disabled>Hozircha tugagan</button>`}</div>`;
  info.appendChild(qv);
  void qv.offsetWidth; // start the slide-in transition
  qv.classList.add("show");

  const track = qv.querySelector(".qv-track");
  const go = (i) => track.scrollTo({ left: i * track.clientWidth, behavior: "smooth" });
  track.addEventListener("scroll", () => {
    const i = Math.round(track.scrollLeft / Math.max(1, track.clientWidth));
    qv.querySelectorAll(".qv-dots i").forEach((d, j) => d.classList.toggle("on", j === i));
    qv.querySelectorAll(".qv-thumbs button").forEach((b, j) => b.classList.toggle("on", j === i));
  }, { passive: true });
  qv.addEventListener("click", (e) => {
    if (e.target.closest("[data-qv-close]")) return closeQuickView();
    const t = e.target.closest("[data-to]");
    if (t) go(Number(t.dataset.to));
  });
  bindBuyBox(qv, it, closeQuickView);
}
function closeQuickView() {
  const qv = $("#qv");
  if (!qv) return;
  qv.id = "";
  if (qv.dataset.fromCard) closeSheet();
  qv.classList.remove("show");
  setTimeout(() => qv.remove(), 250);
}
document.addEventListener("keydown", (e) => { if (e.key === "Escape" && $("#qv") && !$("dialog[open]")) closeQuickView(); });

/* ---------- interactions (delegated on #app; other pages reuse some actions) */
app.addEventListener("click", async (e) => {
  const tabBtn = e.target.closest(".info .tabs button");
  if (tabBtn) { state.tab = tabBtn.dataset.tab; return renderTab(); }

  const vpBtn = e.target.closest("[data-vp]");
  if (vpBtn) {
    const track = vpBtn.closest(".vprod").querySelector(".vp-track");
    track.scrollBy({ left: Number(vpBtn.dataset.vp) * track.clientWidth, behavior: "smooth" });
    return;
  }

  const el = e.target.closest("[data-act]");
  if (!el) return;
  const act = el.dataset.act;
  if (act === "prod-hide" || act === "prod-show") {
    document.body.classList.toggle("prod-hidden", act === "prod-hide");
    return;
  }

  if (act === "add-cart") {
    // feed product row or catalog card: take the name and picture from it for the pop-up
    const card = el.closest(".prod, .icard");
    const title = card?.querySelector(".ptitle, .ititle")?.textContent.trim();
    const image = card?.querySelector("img")?.getAttribute("src");
    cartAdd(Number(el.dataset.item), 1, false, null, title ? { title, image } : null);
    return;
  }
  if (act === "quick-view") {
    if (e.ctrlKey || e.metaKey || e.shiftKey) return; // let the browser open the page in a new tab
    e.preventDefault();
    e.stopPropagation(); // keep the router from navigating away from the feed
    quickView(Number(el.dataset.item));
    return;
  }
  if (act === "pick-variant") { e.preventDefault(); variantSheet(Number(el.dataset.item)); return; }
  if (act === "subscribe") {
    e.preventDefault();
    e.stopPropagation(); // the button may sit inside a data-link card
    toggleSubscribe(el, Number(el.dataset.shop));
    return;
  }

  const slide = el.closest(".slide");
  const v = slide ? state.feed.find((x) => x.id === Number(slide.dataset.id)) : state.current;
  const track = $("#track");
  if (!v) return;

  if (act === "prev" || act === "next") {
    track.scrollBy({ top: (act === "next" ? 1 : -1) * track.clientHeight, behavior: "smooth" });
  } else if (act === "sound") {
    toggleSound();
  } else if (act === "like" || act === "save") {
    const isLike = act === "like";
    const undo = isLike ? state.liked.has(v.id) : state.saved.includes(v.id);
    el.disabled = true;
    try {
      const r = await post(`/api/videos/${v.id}/${act}`, { undo });
      Object.assign(v, { likes: r.likes, saves: r.saves });
      if (isLike) {
        undo ? state.liked.delete(v.id) : state.liked.add(v.id);
        store.set("liked", [...state.liked]);
      } else {
        state.saved = undo ? state.saved.filter((x) => x !== v.id) : [v.id, ...state.saved];
        store.set("saved", state.saved);
        toast(undo ? "Saqlanganlardan olib tashlandi" : "Saqlanganlarga qo'shildi");
      }
      el.classList.toggle(isLike ? "on-like" : "on-save", !undo);
      slide.querySelector(`[data-c="${isLike ? "likes" : "saves"}"]`).textContent = fmtNum(isLike ? r.likes : r.saves);
    } catch (err) { toast(err.message); }
    el.disabled = false;
  } else if (act === "comments") {
    if (state.current?.id !== v.id) showInfo(v);
    state.tab = "comments";
    renderTab();
    openSheet();
  } else if (act === "sheet") {
    if (state.current?.id !== v.id) showInfo(v);
    openSheet("products");
  } else if (act === "close-sheet") {
    closeSheet();
  } else if (act === "share") {
    const url = location.origin + vurl(v);
    if (navigator.share) navigator.share({ title: v.title, url }).catch(() => {});
    else copyText(url);
  }
});

app.addEventListener("submit", async (e) => {
  if (e.target.id !== "cmtForm") return;
  e.preventDefault();
  const v = state.current;
  const input = e.target.text;
  const text = input.value.trim();
  if (!text) return;
  try {
    const c = await post(`/api/videos/${v.id}/comments`, { text });
    input.value = "";
    v.comments += 1;
    $("#cmtCount").textContent = v.comments;
    const counter = $(`.slide[data-id="${v.id}"] [data-c="comments"]`);
    if (counter) counter.textContent = fmtNum(v.comments);
    const body = $("#tabBody");
    if (body.querySelector(".muted-note")) body.innerHTML = "";
    body.insertAdjacentHTML("afterbegin", commentHtml(c));
  } catch (err) { toast(err.message); }
});

document.addEventListener("keydown", (e) => {
  const track = $("#track");
  if (!track || /INPUT|TEXTAREA|SELECT/.test(document.activeElement?.tagName)) return;
  if (e.key === "ArrowDown" || e.key === "ArrowUp") {
    e.preventDefault();
    track.scrollBy({ top: (e.key === "ArrowDown" ? 1 : -1) * track.clientHeight, behavior: "smooth" });
  }
  if (e.key === "Escape") closeSheet();
  // the visible uploaded video: space / k — play or pause, ← → — 5 seconds back / forward, m — sound
  const box = [...$$(".vbox.has-player")].find((b) => { const r = b.getBoundingClientRect(); return r.top < innerHeight / 2 && r.bottom > innerHeight / 2; });
  if (!box?._player || e.ctrlKey || e.metaKey || e.altKey) return;
  if (e.key === " " || e.key === "k") { e.preventDefault(); box._player.toggle(); }
  else if (e.key === "ArrowLeft" || e.key === "ArrowRight") { e.preventDefault(); box._player.skip(e.key === "ArrowLeft" ? -5 : 5); }
  else if (e.key === "m") toggleSound();
});

/* ================================================================ grid pages */
page(/^\/explore$/, (m, params) => {
  state.category = params.get("c") || "";
  state.sub = state.category && params.get("s") || "";
  state.q = params.get("q") || "";
  $("#searchInput").value = state.q;
  renderChrome();
  renderGrid({ title: state.q ? `"${state.q}" bo'yicha natijalar`
      : state.category ? catLabel({ category: state.category, subcategory: state.sub }) : "Katalog",
    sub: "Videolardagi mahsulotlarni kategoriya bo'yicha ko'ring", chips: true, sort: "new" });
});
page(/^\/popular$/, () => {
  state.category = state.sub = ""; state.q = "";
  renderGrid({ title: "Mashhur", sub: "Eng ko'p yoqtirilgan va saqlangan videolar", sort: "popular" });
});
page(/^\/saved$/, () => {
  state.category = state.sub = ""; state.q = "";
  renderGrid({ title: "Saqlanganlar", sub: "Siz saqlagan videolar shu qurilmada turadi", saved: true });
});
page(/^\/subscriptions$/, async () => {
  state.category = state.sub = ""; state.q = "";
  await renderGrid({ title: "Obunalar", sub: "Siz obuna bo'lgan do'konlarning videolari", subscribed: true });
  const shops = await api("/api/subscriptions").catch(() => []);
  const box = $("#shopStrip");
  if (box) box.innerHTML = shops.length
    ? shops.map((sh) => `<a class="shop-chip" href="/s/${esc(sh.slug)}" data-link>${avatarHtml(sh.name, sh.logo, "avatar sm")}<span>${esc(sh.name)}</span></a>`).join("")
    : "";
}, { auth: true });

async function renderGrid(opts) {
  app.innerHTML = `<div class="page">
    <h1>${esc(opts.title)}</h1>
    <p class="sub">${esc(opts.sub)}</p>
    ${opts.subscribed ? '<div class="shop-strip" id="shopStrip"></div>' : ""}
    ${opts.chips ? '<div id="chipsBox"></div>' : '<div style="height:14px"></div>'}
    <div class="grid" id="grid">${Array.from({ length: 10 }, () => '<div class="card skeleton"></div>').join("")}</div>
    <div class="more" id="more"></div>
  </div>`;
  if (opts.chips) {
    const subs = catNode(state.category)?.[2] || [];
    $("#chipsBox").innerHTML = chipRow([["", "Hammasi"], ...state.catTree]
      .map(([v, l]) => `<a class="chip${v === state.category ? " active" : ""}" data-link href="${exploreHref(v, "", state.q)}">${esc(l)}</a>`).join(""))
      + (subs.length ? chipRow([["", "Hammasi"], ...subs]
        .map(([v, l]) => `<a class="chip${v === state.sub ? " active" : ""}" data-link href="${exploreHref(state.category, v, state.q)}">${esc(l)}</a>`).join(""), "sub-chips") : "");
    bindChipRows($("#chipsBox"));
  }
  state.grid = [];
  await loadGrid(opts, true);
}

async function loadGrid(opts, reset) {
  const params = new URLSearchParams({ offset: reset ? 0 : state.grid.length, sort: opts.sort || "new" });
  if (state.category) params.set("category", state.category);
  if (state.sub) params.set("sub", state.sub);
  if (state.q) params.set("q", state.q);
  if (opts.saved) params.set("ids", state.saved.join(","));
  if (opts.subscribed) params.set("subscribed", "1");
  let items = [];
  try { items = await api("/api/videos?" + params); } catch (err) { toast(err.message); }
  const grid = $("#grid");
  if (!grid) return;
  if (opts.saved) items.sort((a, b) => state.saved.indexOf(a.id) - state.saved.indexOf(b.id));
  if (reset) grid.innerHTML = "";
  state.grid.push(...items);
  grid.insertAdjacentHTML("beforeend", items.map(cardHtml).join(""));
  if (!state.grid.length) {
    const msg = opts.saved ? ["🔖", "Hali hech narsa saqlamagansiz.", "/", "Lentaga o'tish"]
      : opts.subscribed ? ["🏪", "Hali hech bir do'konga obuna bo'lmagansiz. Videoni ko'rayotganda «Obuna bo'lish» tugmasini bosing.", "/", "Lentaga o'tish"]
      : state.q && state.category ? ["🔎", "Bu kategoriyada hech narsa topilmadi.", exploreHref("", "", state.q), "Barcha kategoriyalarda qidirish"]
      : ["🎬", state.q || state.category ? "Hech narsa topilmadi." : "Hali videolar yo'q.", "/add", "Video qo'shish"];
    grid.innerHTML = `<div class="empty" style="grid-column:1/-1"><div class="big">${msg[0]}</div><p>${esc(msg[1])}</p>
      <a class="btn btn-primary" href="${msg[2]}" data-link>${msg[3]}</a></div>`;
  }
  const more = $("#more");
  more.innerHTML = items.length < 60 || opts.saved ? "" : '<button class="btn" id="moreBtn">Yana ko\'rsatish</button>';
  $("#moreBtn")?.addEventListener("click", () => loadGrid(opts, false));
}

function cardHtml(v) {
  const t = thumb(v);
  const minPrice = Math.min(...v.products.map((p) => p.price ?? Infinity));
  return `<a class="card" href="${vurl(v)}" data-link>
    ${t ? `<img src="${esc(t)}" alt="" loading="lazy">` : v.source === "myshop" ? framePoster(v, "vthumb") : `<div class="ph">${I.instagram}</div>`}
    <span class="from" translate="no">${SOURCE_LABEL[v.source] || ""}</span>
    <span class="tag">🛍 ${v.products.length}</span>
    <div class="shade">
      ${v.shop ? `<div class="card-shop">${esc(v.shop.name)}</div>` : ""}
      <div class="title">${esc(v.title)}</div>
      ${isFinite(minPrice) ? `<div style="font-weight:700;margin-top:4px">${v.products.length > 1 ? "dan " : ""}${fmtPrice(minPrice)}</div>` : ""}
      <div class="meta"><span>♥ ${fmtNum(v.likes)}</span><span>👁 ${fmtNum(v.views)}</span></div>
    </div>
  </a>`;
}
