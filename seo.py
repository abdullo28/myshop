"""SEO: sayt sarlavhasi, tavsif, Open Graph, qidiruv tizimlari tasdiqlash kodlari, robots.txt, sitemap.xml.

Sozlamalar admin panelda (Tizim → SEO) kiritiladi va app_settings jadvalida (kalit «seo») saqlanadi.
Sayt bitta sahifali ilova (SPA), shuning uchun server index.html ni berishdan oldin <head> ga
meta teglarni o'zi yozadi: qidiruv botlari va Telegram / Facebook havola ko'rinishi JavaScript'ni
kutmasdan sarlavha, tavsif va rasmni ko'radi. Mahsulot (/p/ID), do'kon (/s/slug) va video (/v/ID)
sahifalari o'z nomi, tavsifi va rasmi bilan chiqadi.

Ruscha versiya: har bir sahifaning ?lang=ru manzili ruscha sarlavha / tavsif bilan beriladi va
hreflang teglari Google'ga ikkala versiyani ko'rsatadi (brauzerda ?lang=ru tilni rusga o'tkazadi).
"""

import html
import json
import os
import re
import threading

import audit
import db
import maintenance   # creates the app_settings table
from web import fail, route, s

KEY = "seo"
DEFAULTS = {
    "siteName": "myshop.uz",
    "title": "myshop.uz — videolar orqali xarid",
    "description": "myshop.uz — Instagram Reels va YouTube Shorts videolaridagi mahsulotlarni toping va "
                   "to'g'ridan-to'g'ri buyurtma bering.",
    "keywords": "",
    "titleRu": "myshop.uz — покупки через видео",
    "descriptionRu": "myshop.uz — находите товары из видео Instagram Reels и YouTube Shorts и заказывайте "
                     "напрямую у продавца.",
    "keywordsRu": "",
    "ogImage": "",
    "index": True,          # let search engines index the site
    "googleVerify": "",
    "yandexVerify": "",
}
STATE = dict(DEFAULTS)
LIMITS = {"siteName": 60, "title": 120, "description": 300, "keywords": 300,
          "titleRu": 120, "descriptionRu": 300, "keywordsRu": 300, "ogImage": 500,
          "googleVerify": 100, "yandexVerify": 100}
# pages people should not land on from a search engine
PRIVATE_PATHS = ("/admin", "/seller", "/profile", "/orders", "/chats", "/cart", "/checkout", "/login",
                 "/add", "/saved", "/subscriptions", "/open-shop", "/api/")
STATIC_DIR = os.path.join(os.path.dirname(os.path.abspath(__file__)), "static")
_TPL = {"mtime": None, "text": ""}
_LOCK = threading.Lock()
SEO_BLOCK = re.compile(r"<!--seo-->.*?<!--/seo-->", re.S)
LANGS = ("uz", "ru")     # languages with their own address for search engines (?lang=ru)


def init():
    c = db.connect()
    try:
        r = c.execute("SELECT value FROM app_settings WHERE key=?", (KEY,)).fetchone()
        if r:
            try:
                STATE.update({k: v for k, v in json.loads(r["value"]).items() if k in DEFAULTS})
            except ValueError:
                pass
    finally:
        c.close()


def public():
    return {"siteName": STATE["siteName"], "title": STATE["title"], "titleRu": STATE["titleRu"]}


def base_url():
    import social
    return (social.PUBLIC_URL or "").rstrip("/")


def _abs(url):
    if not url:
        return ""
    return url if re.match(r"https?://", url) else base_url() + url


# ---------------------------------------------------------------- per-page data
def _clip(text, n=160):
    text = re.sub(r"\s+", " ", text or "").strip()
    return text if len(text) <= n else text[: n - 1].rsplit(" ", 1)[0] + "…"


def _price(n, lang="uz"):
    return f"{n:,}".replace(",", " ") + (" сум" if lang == "ru" else " so'm")


def _t(key, lang):
    """a site text in this language (falls back to Uzbek)"""
    return (STATE.get(key + "Ru") if lang == "ru" else "") or STATE[key]


def lang_url(path, lang):
    return base_url() + path + ("?lang=ru" if lang == "ru" else "")


def page_meta(c, path, lang="uz"):
    """title / description / image / extra JSON-LD for one page; None = the site defaults"""
    m = re.fullmatch(r"/p/(\d+)", path)
    if m:
        r = c.execute("""SELECT i.*, s.name AS shop_name FROM items i JOIN shops s ON s.id = i.shop_id
                         WHERE i.id=? AND i.active=1 AND i.moderation='approved' AND s.status='active'""",
                      (int(m.group(1)),)).fetchone()
        if r:
            try:
                images = [x for x in json.loads(r["images"] or "[]") if isinstance(x, str)]
            except ValueError:
                images = []
            ru = lang == "ru"
            name = (ru and r["title_ru"]) or r["title"]
            about = (ru and r["description_ru"]) or r["description"]
            desc = _clip(f"{_price(r['price'], lang)} · {r['shop_name']}. {about}")
            ld = {"@context": "https://schema.org", "@type": "Product", "name": name,
                  "description": _clip(about, 500) or name,
                  "image": [_abs(x) for x in images[:5]],
                  "brand": {"@type": "Brand", "name": r["shop_name"]},
                  "offers": {"@type": "Offer", "price": r["price"], "priceCurrency": "UZS",
                             "availability": "https://schema.org/InStock" if (r["stock"] or 0) > 0
                             else "https://schema.org/OutOfStock", "url": lang_url(path, lang)}}
            return {"title": name, "description": desc, "image": images[0] if images else "",
                    "type": "product", "ld": ld}
    m = re.fullmatch(r"/s/([a-z0-9_-]+)", path)
    if m:
        r = c.execute("SELECT * FROM shops WHERE slug=? AND status='active'", (m.group(1),)).fetchone()
        if r:
            fallback = (f"Магазин {r['name']} на {STATE['siteName']}" if lang == "ru"
                        else f"{r['name']} — {STATE['siteName']} do'koni")
            return {"title": r["name"], "description": _clip(r["description"]) or fallback,
                    "image": r["logo"], "type": "website"}
    m = re.fullmatch(r"/v/(\d+|[A-Za-z0-9_-]{11})", path)
    if m:
        key = m.group(1)
        r = c.execute(f"""SELECT v.* FROM videos v LEFT JOIN shops s ON s.id = v.shop_id
                         WHERE {"v.id" if key.isdigit() else "v.slug"}=? AND v.hidden=0 AND v.moderation='approved'
                         AND (v.shop_id IS NULL OR s.status='active')""", (int(key) if key.isdigit() else key,)).fetchone()
        if r:
            image = r["poster"] or (f"https://i.ytimg.com/vi/{r['video_id']}/hqdefault.jpg" if r["source"] == "youtube" else "")
            return {"title": r["title"], "description": _clip(r["description"]) or f"{r['author']} · {STATE['siteName']}",
                    "image": image, "type": "video.other", "path": f"/v/{r['slug']}"}
    return None


# ---------------------------------------------------------------- <head>
def _private(path):
    return any(path == p.rstrip("/") or path.startswith(p.rstrip("/") + "/") for p in PRIVATE_PATHS)


def head_html(path, meta=None, lang="uz"):
    e = lambda v: html.escape(str(v), quote=True)  # noqa: E731
    st = STATE
    if meta:
        title = f"{meta['title']} — {st['siteName']}"
        description, image, kind = meta["description"], meta.get("image") or st["ogImage"], meta["type"]
    else:
        title, description, image, kind = _t("title", lang), _t("description", lang), st["ogImage"], "website"
    private = _private(path)
    if meta and meta.get("path"):
        path = meta["path"]
    robots = "index, follow" if st["index"] and not private else "noindex, nofollow"
    out = [f"<title>{e(title)}</title>",
           f'<meta name="description" content="{e(description)}">',
           f'<meta name="robots" content="{robots}">']
    keywords = _t("keywords", lang)
    if keywords:
        out.append(f'<meta name="keywords" content="{e(keywords)}">')
    if base_url():
        out.append(f'<link rel="canonical" href="{e(lang_url(path, lang))}">')
        out.append(f'<meta property="og:url" content="{e(lang_url(path, lang))}">')
        if not private:
            for code in LANGS:
                out.append(f'<link rel="alternate" hreflang="{code}" href="{e(lang_url(path, code))}">')
            out.append(f'<link rel="alternate" hreflang="x-default" href="{e(lang_url(path, "uz"))}">')
    out += [f'<meta property="og:site_name" content="{e(st["siteName"])}">',
            f'<meta property="og:type" content="{e(kind)}">',
            f'<meta property="og:title" content="{e(meta["title"] if meta else title)}">',
            f'<meta property="og:description" content="{e(description)}">',
            f'<meta property="og:locale" content="{"ru_RU" if lang == "ru" else "uz_UZ"}">',
            f'<meta name="twitter:card" content="{"summary_large_image" if image else "summary"}">']
    if image:
        out.append(f'<meta property="og:image" content="{e(_abs(image))}">')
    if st["googleVerify"]:
        out.append(f'<meta name="google-site-verification" content="{e(st["googleVerify"])}">')
    if st["yandexVerify"]:
        out.append(f'<meta name="yandex-verification" content="{e(st["yandexVerify"])}">')
    if meta and meta.get("ld"):
        out.append('<script type="application/ld+json">'
                   + json.dumps(meta["ld"], ensure_ascii=False).replace("</", "<\\/") + "</script>")
    return "\n  ".join(out)


def _template():
    path = os.path.join(STATIC_DIR, "index.html")
    mtime = os.path.getmtime(path)
    with _LOCK:
        if _TPL["mtime"] != mtime:
            with open(path, encoding="utf-8") as f:
                _TPL.update(mtime=mtime, text=f.read())
        return _TPL["text"]


def render(path, lang="uz"):
    """index.html with this page's <head> tags in this language"""
    lang = lang if lang in LANGS else "uz"
    meta = None
    if re.fullmatch(r"/(p|s|v)/[A-Za-z0-9_-]+", path):
        c = db.connect()
        try:
            meta = page_meta(c, path, lang)
        finally:
            c.close()
    block = "<!--seo-->\n  " + head_html(path, meta, lang) + "\n  <!--/seo-->"
    page = SEO_BLOCK.sub(lambda _: block, _template(), count=1)
    return page.replace('<html lang="uz"', f'<html lang="{lang}"', 1).encode("utf-8")


# ---------------------------------------------------------------- robots.txt, sitemap.xml
def robots_txt():
    if not STATE["index"]:
        return "User-agent: *\nDisallow: /\n"
    lines = ["User-agent: *", "Allow: /"] + [f"Disallow: {p}" for p in PRIVATE_PATHS]
    if base_url():
        lines.append(f"Sitemap: {base_url()}/sitemap.xml")
    return "\n".join(lines) + "\n"


def sitemap_xml():
    base = base_url()
    c = db.connect()
    try:
        urls = [("/", None), ("/explore", None), ("/popular", None)]
        urls += [(f"/s/{r['slug']}", None) for r in c.execute("SELECT slug FROM shops WHERE status='active' ORDER BY id")]
        urls += [(f"/p/{r['id']}", r["updated"]) for r in c.execute(
            """SELECT i.id, i.created_at AS updated FROM items i JOIN shops s ON s.id=i.shop_id
               WHERE i.active=1 AND i.moderation='approved' AND s.status='active' ORDER BY i.id DESC LIMIT 20000""")]
        urls += [(f"/v/{r['slug']}", r["created_at"]) for r in c.execute(
            """SELECT v.slug, v.created_at FROM videos v LEFT JOIN shops s ON s.id=v.shop_id
               WHERE v.hidden=0 AND v.moderation='approved' AND (v.shop_id IS NULL OR s.status='active')
               ORDER BY v.id DESC LIMIT 20000""")]
    finally:
        c.close()
    import datetime
    out = ['<?xml version="1.0" encoding="UTF-8"?>',
           '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9" xmlns:xhtml="http://www.w3.org/1999/xhtml">']
    for path, ts in urls:
        lastmod = f"<lastmod>{datetime.date.fromtimestamp(ts).isoformat()}</lastmod>" if ts else ""
        alt = "".join(f'<xhtml:link rel="alternate" hreflang="{code}" href="{html.escape(lang_url(path, code))}"/>'
                      for code in LANGS)
        for code in LANGS:   # each language version is its own entry, both point to each other
            out.append(f"<url><loc>{html.escape(lang_url(path, code))}</loc>{lastmod}{alt}</url>")
    out.append("</urlset>")
    return "\n".join(out) + "\n"


# ---------------------------------------------------------------- admin
@route("GET", r"/api/admin/seo", role="admin")
def get_state(req):
    return {**STATE, "defaults": DEFAULTS, "publicUrl": base_url()}


@route("PUT", r"/api/admin/seo", role="admin")
def set_state(req):
    import api
    d = req.body if isinstance(req.body, dict) else {}
    new = dict(STATE)
    for k, limit in LIMITS.items():
        if k in d:
            new[k] = s(d.get(k), limit)
    if "index" in d:
        new["index"] = bool(d["index"])
    for k in ("siteName", "title", "description", "titleRu", "descriptionRu"):
        if len(new[k]) < 2:
            new[k] = DEFAULTS[k]
    if new["ogImage"] and not re.fullmatch(r"(https://[^\s\"'<>]+|/uploads/[A-Za-z0-9_-]+\.(jpg|png|webp|gif))", new["ogImage"]):
        fail("Rasm manzili https://… yoki yuklangan rasm bo'lishi kerak")
    for k in ("googleVerify", "yandexVerify"):
        v = new[k]
        m = re.search(r'content=["\']([^"\']+)["\']', v)   # the whole <meta …> tag pasted: take the code
        new[k] = (m.group(1) if m else v).strip()
        if new[k] and not re.fullmatch(r"[A-Za-z0-9_\-]{6,100}", new[k]):
            fail("Tasdiqlash kodi noto'g'ri. Faqat content=\"…\" ichidagi kodni qo'ying")
    req.c.execute("""INSERT INTO app_settings (key, value, updated_at, updated_by) VALUES (?,?,?,?)
                     ON CONFLICT(key) DO UPDATE SET value=excluded.value, updated_at=excluded.updated_at,
                     updated_by=excluded.updated_by""", (KEY, json.dumps(new), api.now(), req.user["id"]))
    changed = [k for k in DEFAULTS if new[k] != STATE[k]]
    if changed:
        audit.log(req, "seo.update", "site", None, "", fields=changed)
    req.c.commit()
    STATE.update(new)
    return get_state(req)


init()
