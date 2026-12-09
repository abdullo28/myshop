"""myshop.uz API: videolar, do'konlar, mahsulotlar, buyurtmalar, admin."""

import datetime as dt
import html
import itertools
import json
import os
import re
import secrets
import shutil
import subprocess
import time
from urllib.parse import urlparse

import audit
import catalog
import auth
import db

from web import fail, money, own, route, s, to_int


def _team():   # lazy: team.py needs the CRM tables, created after this module is imported
    import team
    return team

BASE_DIR = os.path.dirname(os.path.abspath(__file__))
UPLOAD_DIR = os.environ.get("UPLOAD_DIR", os.path.join(BASE_DIR, "uploads"))
MAX_VIDEO_BYTES = int(os.environ.get("MAX_VIDEO_MB", "300")) * 1024 * 1024
FFMPEG = shutil.which(os.environ.get("FFMPEG", "ffmpeg"))

REGIONS = [
    "Toshkent shahri", "Toshkent viloyati", "Andijon", "Buxoro", "Farg'ona", "Jizzax",
    "Xorazm", "Namangan", "Navoiy", "Qashqadaryo", "Qoraqalpog'iston", "Samarqand",
    "Sirdaryo", "Surxondaryo",
]
DELIVERY_SLOTS = ["09:00–12:00", "12:00–15:00", "15:00–18:00", "18:00–21:00"]
RESERVED_SLUGS = {"admin", "api", "seller", "shop", "uploads", "login", "orders", "cart", "myshop", "support"}
MAX_PRODUCTS = 12
TZ = dt.timezone(dt.timedelta(hours=5))  # Asia/Tashkent


def now():
    return int(time.time())


# ================================================================ validation helpers
YT_PATTERNS = [
    r"(?:www\.|m\.)?youtube\.com/shorts/([A-Za-z0-9_-]{11})",
    r"(?:www\.|m\.)?youtube\.com/watch\?(?:.*&)?v=([A-Za-z0-9_-]{11})",
    r"youtu\.be/([A-Za-z0-9_-]{11})",
]
IG_PATTERN = r"(?:www\.)?instagram\.com/(?:[A-Za-z0-9_.]+/)?(?:reel|reels|p)/([A-Za-z0-9_-]+)"


def parse_video_url(url):
    url = url.strip()
    if not re.match(r"^https?://", url, re.I):
        url = "https://" + url
    for p in YT_PATTERNS:
        m = re.search(r"^https?://" + p, url, re.I)
        if m:
            return "youtube", m.group(1), f"https://www.youtube.com/shorts/{m.group(1)}"
    m = re.search(r"^https?://" + IG_PATTERN, url, re.I)
    if m:
        return "instagram", m.group(1), f"https://www.instagram.com/reel/{m.group(1)}/"
    return None


def detect_link_kind(url):
    host = (urlparse(url).hostname or "").lower()
    if host == "uzum.uz" or host.endswith(".uzum.uz"):
        return "uzum"
    if host in ("t.me", "telegram.me") or host.endswith(".t.me"):
        return "telegram"
    if host == "instagram.com" or host.endswith(".instagram.com"):
        return "instagram"
    return "website"


def clean_url(url):
    url = (url or "").strip()
    if not url:
        return None
    if not re.match(r"^https?://", url, re.I):
        url = "https://" + url
    p = urlparse(url)
    if p.scheme.lower() not in ("http", "https") or not p.hostname or "." not in p.hostname or len(url) > 1000:
        return None
    return url


def clean_image(url):
    """Uploaded file (/uploads/x.jpg) or an external http(s) image URL."""
    url = (url or "").strip()
    if re.fullmatch(r"/uploads/[A-Za-z0-9_-]+\.(jpg|png|webp|gif)", url):
        return url
    return clean_url(url)


def myshop_item_id(url):
    """https://myshop.uz/p/12 or /p/12 -> 12"""
    m = re.search(r"(?:^|myshop\.uz|localhost(?::\d+)?|127\.0\.0\.1(?::\d+)?)/p/(\d+)/?$", (url or "").strip(), re.I)
    return int(m.group(1)) if m else None


def norm_phone(v):
    d = re.sub(r"\D", "", str(v or ""))
    if len(d) == 9:
        d = "998" + d
    if len(d) != 12 or not d.startswith("998"):
        return None
    return f"+998 {d[3:5]} {d[5:8]} {d[8:10]} {d[10:12]}"


def money_field(v, label):
    try:
        return money(v)
    except ValueError:
        fail(f"{label} faqat raqam bo'lishi kerak")


# ================================================================ serializers
def user_json(c, u):
    if u is None:
        return None
    shop = c.execute("SELECT id, slug, name, logo, status, retail FROM shops WHERE owner_id=?", (u["id"],)).fetchone()
    member, mrole = False, None
    if not shop:   # staff of someone else's shop
        import team
        m = team.membership(c, u)
        if m:
            shop = c.execute("SELECT id, slug, name, logo, status, retail FROM shops WHERE id=?", (m["shop_id"],)).fetchone()
            member = bool(shop)
            mrole = team.role_of(c, u)
    return {
        "id": u["id"], "name": u["name"], "email": u["email"], "tgUsername": u["tg_username"],
        "hasTelegram": u["tg_id"] is not None, "avatar": u["avatar"], "phone": u["phone"],
        "role": u["role"], "blocked": bool(u["blocked"]), "createdAt": u["created_at"],
        "hasPassword": bool(u["password_hash"]),
        "shop": {**dict(shop), "member": member, "memberRole": mrole} if shop else None,
    }


def shop_json(c, row, viewer=None):
    subs = c.execute("SELECT COUNT(*) FROM subscriptions WHERE shop_id=?", (row["id"],)).fetchone()[0]
    subscribed = bool(viewer and c.execute(
        "SELECT 1 FROM subscriptions WHERE shop_id=? AND user_id=?", (row["id"], viewer["id"])).fetchone())
    return {
        "id": row["id"], "slug": row["slug"], "name": row["name"], "description": row["description"],
        "logo": row["logo"], "phone": row["phone"], "telegram": row["telegram"],
        "instagram": row["instagram"], "address": row["address"], "status": row["status"],
        "createdAt": row["created_at"], "subscribers": subs, "subscribed": subscribed,
        "isOwner": bool(viewer and (viewer["id"] == row["owner_id"] or _team().manages_shop(c, viewer, row["id"]))),
        "verified": bool(row["verified"]),
        "rating": shop_rating(c, row["id"]),
    }


def shop_rating(c, shop_id):
    """buyers' ratings after delivery (table of the sales module)"""
    try:
        r = c.execute("SELECT COUNT(*), AVG(rating) FROM shop_reviews WHERE shop_id=? AND hidden=0", (shop_id,)).fetchone()
    except Exception:   # the table isn't created yet
        return {"count": 0, "avg": None}
    return {"count": r[0], "avg": round(r[1], 1) if r[1] else None}


def item_json(row, shop=None, c=None):
    """c given -> variants are included"""
    out = {
        "id": row["id"], "shopId": row["shop_id"], "title": row["title"], "titleRu": row["title_ru"],
        "description": row["description"], "descriptionRu": row["description_ru"],
        "options": json.loads(row["options"] or "[]"),
        "price": row["price"], "oldPrice": row["old_price"], "images": json.loads(row["images"] or "[]"),
        "moderation": row["moderation"] if "moderation" in row.keys() else "approved",
        "modReason": row["mod_reason"] if "mod_reason" in row.keys() else "",
        "stock": row["stock"], "active": bool(row["active"]), "createdAt": row["created_at"],
        "sku": row["sku"],
    }
    if c is not None:
        out["variants"] = [variant_json(v) for v in c.execute(
            "SELECT * FROM item_variants WHERE item_id=? ORDER BY id", (row["id"],))]
    if shop is not None:
        out["shop"] = {"id": shop["id"], "slug": shop["slug"], "name": shop["name"], "logo": shop["logo"],
                       "verified": bool(shop["verified"]) if "verified" in shop.keys() else False}
    return out


def variant_json(v):
    return {"id": v["id"], "values": v["vkey"].split("|"), "sku": v["sku"], "price": v["price"],
            "oldPrice": v["old_price"], "stock": v["stock"], "active": bool(v["active"])}


def order_json(c, o, with_user=False):
    items = c.execute(
        """SELECT oi.*, it.sku AS cur_sku FROM order_items oi LEFT JOIN items it ON it.id = oi.item_id
           WHERE oi.order_id=? ORDER BY oi.id""", (o["id"],)).fetchall()
    events = c.execute("SELECT * FROM order_events WHERE order_id=? ORDER BY id", (o["id"],)).fetchall()
    shop = c.execute("SELECT id, slug, name, phone, telegram FROM shops WHERE id=?", (o["shop_id"],)).fetchone()
    out = {
        "id": o["id"], "status": o["status"], "statusLabel": db.ORDER_STATUSES.get(o["status"], o["status"]),
        "next": list(db.ORDER_FLOW.get(o["status"], ())),
        "shop": dict(shop) if shop else None,
        "customer": {"name": o["customer_name"], "phone": o["phone"], "region": o["region"], "address": o["address"]},
        "deliveryDate": o["delivery_date"], "deliveryTime": o["delivery_time"], "comment": o["comment"],
        "total": o["total"], "createdAt": o["created_at"], "updatedAt": o["updated_at"],
        "editable": o["status"] in db.EDITABLE_STATUSES,
        "edited": any(e["status"] == "edited" for e in events),
        "items": [{"id": i["id"], "itemId": i["item_id"], "title": i["title"], "price": i["price"], "qty": i["qty"],
                   "image": i["image"], "sku": i["sku"] or i["cur_sku"] or "", "titleRu": i["title_ru"],
                   "variantId": i["variant_id"], "variant": i["variant"], "variantRu": i["variant_ru"]}
                  for i in items],
        "events": [{"status": e["status"], "label": db.EVENT_LABELS.get(e["status"], e["status"]),
                    "actor": e["actor"], "note": e["note"], "createdAt": e["created_at"]} for e in events],
    }
    if with_user:
        u = c.execute("SELECT id, name, email, tg_username FROM users WHERE id=?", (o["user_id"],)).fetchone()
        out["user"] = dict(u) if u else None
    return out


# ================================================================ videos
def fetch_videos(c, where=(), params=(), order="v.id DESC", limit=60, offset=0, viewer=None, public=True):
    where = list(where)
    if public:
        where.append("(v.shop_id IS NULL OR s.status = 'active')")
        where.append("v.hidden = 0")
        where.append("v.moderation = 'approved'")
    w = ("WHERE " + " AND ".join(where)) if where else ""
    rows = c.execute(
        f"""SELECT v.*, s.slug AS s_slug, s.name AS s_name, s.logo AS s_logo, s.verified AS s_verified,
                   (SELECT COUNT(*) FROM comments m WHERE m.video_id = v.id) AS comment_count,
                   (SELECT COUNT(*) FROM subscriptions x WHERE x.shop_id = v.shop_id) AS s_subs
            FROM videos v LEFT JOIN shops s ON s.id = v.shop_id {w}
            ORDER BY {order} LIMIT ? OFFSET ?""",
        (*params, limit, offset),
    ).fetchall()
    if not rows:
        return []
    ids = [r["id"] for r in rows]
    qs = ",".join("?" * len(ids))
    prods = {}
    for p in c.execute(
        f"""SELECT p.*, i.title AS i_title, i.title_ru AS i_title_ru, i.options AS i_options, i.price AS i_price, i.old_price AS i_old, i.images AS i_images,
                   i.stock AS i_stock, i.active AS i_active, i.moderation AS i_mod, sh.name AS i_shop, sh.status AS i_shop_status
            FROM products p LEFT JOIN items i ON i.id = p.item_id LEFT JOIN shops sh ON sh.id = i.shop_id
            WHERE p.video_id IN ({qs}) ORDER BY p.id""", ids):
        if p["kind"] == "myshop":
            if p["i_title"] is None or not p["i_active"] or p["i_mod"] != "approved" or p["i_shop_status"] != "active":
                continue
            imgs = json.loads(p["i_images"] or "[]")
            entry = {"kind": "myshop", "itemId": p["item_id"], "url": f"/p/{p['item_id']}", "title": p["i_title"],
                     "shop": p["i_shop"], "price": p["i_price"], "oldPrice": p["i_old"],
                     "image": imgs[0] if imgs else "", "stock": p["i_stock"], "titleRu": p["i_title_ru"],
                     "hasVariants": (p["i_options"] or "[]") != "[]"}
        else:
            entry = {"kind": p["kind"], "url": p["url"], "title": p["title"], "shop": p["shop"],
                     "price": p["price"], "oldPrice": p["old_price"], "image": p["image"]}
        prods.setdefault(p["video_id"], []).append(entry)
    subscribed = set()
    if viewer:
        subscribed = {r[0] for r in c.execute("SELECT shop_id FROM subscriptions WHERE user_id=?", (viewer["id"],))}
    out = []
    for r in rows:
        out.append({
            "id": r["id"], "source": r["source"], "videoId": r["video_id"], "videoUrl": r["video_url"], "poster": r["poster"],
            "title": r["title"], "description": r["description"], "author": r["author"],
            "category": r["category"], "subcategory": r["subcategory"], "likes": r["likes"], "saves": r["saves"], "views": r["views"],
            "comments": r["comment_count"], "createdAt": r["created_at"], "userId": r["user_id"], "hidden": bool(r["hidden"]),
            "moderation": r["moderation"], "modReason": r["mod_reason"],
            "shop": {"id": r["shop_id"], "slug": r["s_slug"], "name": r["s_name"], "logo": r["s_logo"], "verified": bool(r["s_verified"]),
                     "subscribers": r["s_subs"], "subscribed": r["shop_id"] in subscribed} if r["shop_id"] else None,
            "products": prods.get(r["id"], []),
        })
    return out


# E'lonlar doskasi rejimi (standart): savat, checkout va buyurtmalar o'chiq, xaridor sotuvchi bilan
# chat / telefon orqali bog'lanadi, sotuvchi savdoni CRM'da yuritadi. MYSHOP_CHECKOUT=1 — eski marketpleys rejimi.
CHECKOUT = os.environ.get("MYSHOP_CHECKOUT") == "1"


@route("GET", r"/api/config")
def config(req):
    return {
        "googleClientId": auth.GOOGLE_CLIENT_ID, "telegramBot": auth.TELEGRAM_BOT_USERNAME,
        "devLogin": auth.DEV_LOGIN, "categories": catalog.keys(),
        "categoryTree": catalog.public(), "maintenance": _maintenance(), "regions": REGIONS,
        "videoSources": _sources().public(), "seo": _seo().public(),
        "slots": DELIVERY_SLOTS, "statuses": db.ORDER_STATUSES, "checkout": CHECKOUT,
    }


def _seo():
    import seo
    return seo


def _sources():
    import sources
    return sources


def _maintenance():
    import maintenance
    return maintenance.public()


@route("GET", r"/api/categories")
def categories(req):
    return catalog.public()


@route("GET", r"/api/videos")
def list_videos(req):
    where, params = [], []
    cat = req.q("category")
    if cat in catalog.keys():
        where.append("v.category = ?")
        params.append(cat)
        sub = req.q("sub")
        if sub and sub in catalog.sub_keys(cat):
            where.append("v.subcategory = ?")
            params.append(sub)
    import search
    found = search.condition(req.q("q"))   # every word somewhere in the video, its shop, products or category
    if found:
        where.append(found[0])
        params += found[1]
    if "ids" in req.query:
        ids = [int(x) for x in req.q("ids").split(",") if x.isdigit()][:200]
        if not ids:
            return []
        where.append(f"v.id IN ({','.join('?' * len(ids))})")
        params += ids
    if req.q("shop").isdigit():
        where.append("v.shop_id = ?")
        params.append(int(req.q("shop")))
    if req.q("subscribed") == "1":
        if not req.user:
            return []
        where.append("v.shop_id IN (SELECT shop_id FROM subscriptions WHERE user_id = ?)")
        params.append(req.user["id"])
    order = {"popular": "(v.likes * 3 + v.saves * 4 + v.views) DESC, v.id DESC"}.get(req.q("sort"), "v.id DESC")
    if req.q("sort") == "foryou":
        # recommendations: engagement, cooled down by age (hours); shops the viewer follows count double
        age = "((strftime('%s','now') - v.created_at) / 3600.0 + 2)"
        boost = (f"(CASE WHEN v.shop_id IN (SELECT shop_id FROM subscriptions WHERE user_id = {int(req.user['id'])}) "
                 "THEN 2.0 ELSE 1.0 END)") if req.user else "1.0"
        order = f"((v.likes * 3 + v.saves * 4 + v.views + 5) * {boost} / {age}) DESC, v.id DESC"
    elif found and req.q("sort") != "popular":   # best matches first: title, then shop / category, then the rest
        order = f"{found[2]} DESC, (v.likes * 3 + v.saves * 4 + v.views) DESC, v.id DESC"
        params += found[3]
    return fetch_videos(req.c, where, params, order, 60, to_int(req.q("offset"), 0, 0), viewer=req.user)


@route("GET", r"/api/videos/(\d+)")
def get_video(req, vid):
    items = fetch_videos(req.c, ["v.id = ?"], (int(vid),), limit=1, viewer=req.user)
    if not items and req.user:
        own = fetch_videos(req.c, ["v.id = ?"], (int(vid),), limit=1, viewer=req.user, public=False)
        if own and (own[0]["userId"] == req.user["id"] or req.user["role"] in ("admin", "moderator")
                    or (own[0]["shop"] and _team().manages_shop(req.c, req.user, own[0]["shop"]["id"]))):
            items = own
    if not items:
        fail("Video topilmadi", 404)
    return items[0]


def video_kind(path):
    """container of an uploaded video file by its first bytes"""
    with open(path, "rb") as f:
        head = f.read(16)
    if head[4:8] == b"ftyp":
        return "mov" if head[8:12] == b"qt  " else "mp4"
    if head.startswith(b"\x1aE\xdf\xa3"):
        return "webm"
    return None


@route("POST", r"/api/upload/video", role="user", raw="file")
def upload_video(req):
    """a video file of the seller (shown in the feed, posted to Telegram / YouTube / Instagram / Facebook).
    With ffmpeg on the server it is converted to MP4 (H.264 + AAC, at most 1080 px wide, fast start) —
    the format every network accepts. Without ffmpeg an MP4 / MOV is kept as it is."""
    _sources().require("upload")
    tmp = req.raw
    size = os.path.getsize(tmp) if tmp and os.path.exists(tmp) else 0
    if size < 1024:
        fail("Video fayli bo'sh")
    kind = video_kind(tmp)
    if not kind:
        fail("Faqat MP4, MOV yoki WEBM video yuklash mumkin")
    name = secrets.token_urlsafe(12)
    converted = False
    if FFMPEG:
        out = os.path.join(UPLOAD_DIR, name + ".mp4")
        cmd = [FFMPEG, "-y", "-loglevel", "error", "-i", tmp, "-c:v", "libx264", "-preset", "veryfast", "-crf", "23",
               "-vf", "scale='min(1080,iw)':-2", "-pix_fmt", "yuv420p", "-c:a", "aac", "-b:a", "128k",
               "-movflags", "+faststart", out]
        try:
            subprocess.run(cmd, check=True, timeout=900, capture_output=True)
            converted = True
        except (subprocess.SubprocessError, OSError):
            if os.path.exists(out):
                os.remove(out)
            fail("Videoni o'qib bo'lmadi. Boshqa faylni sinab ko'ring")
    else:
        if kind == "webm":
            fail("WEBM videoni qabul qilish uchun serverda ffmpeg o'rnatilishi kerak. MP4 yuklang")
        os.replace(tmp, os.path.join(UPLOAD_DIR, name + ".mp4"))   # MOV (H.264) plays as MP4
    url = f"/uploads/{name}.mp4"
    return 201, {"url": url, "size": os.path.getsize(os.path.join(UPLOAD_DIR, name + ".mp4")), "converted": converted}


@route("POST", r"/api/videos", role="user")
def create_video(req):
    d = req.body
    upload = str(d.get("upload") or "")
    poster = ""
    if upload:
        # own video file uploaded to myshop.uz
        _sources().require("upload")
        if not re.fullmatch(r"/uploads/[A-Za-z0-9_-]+\.mp4", upload) or not os.path.isfile(os.path.join(UPLOAD_DIR, upload.rsplit("/", 1)[1])):
            fail("Videoni qaytadan yuklang")
        poster = clean_image(d.get("poster")) if d.get("poster") else ""
        if poster and not poster.startswith("/uploads/"):
            poster = ""
        source, video_id, video_url = "myshop", upload.rsplit("/", 1)[1].split(".")[0], upload
    else:
        parsed = parse_video_url(s(d.get("videoUrl"), 500))
        if not parsed:
            fail("Video havolasi YouTube Shorts yoki Instagram Reels bo'lishi kerak")
        source, video_id, video_url = parsed
        _sources().require(source)
    title = s(d.get("title"), 120)
    if len(title) < 3:
        fail("Video sarlavhasi kamida 3 ta belgidan iborat bo'lsin")
    category, subcategory = catalog.clean(d)
    shop = _team().managed_shop(req.c, req.user)   # the owner's or a manager's shop
    if shop and shop["status"] != "active":
        fail("Do'koningiz bloklangan", 403)
    products = video_products(req, d, shop)

    author = s(d.get("author"), 60) or (shop["name"] if shop else req.user["name"])
    import moderation
    mod, flags = moderation.decide(req, [title, d.get("description"), author])
    cur = req.c.execute(
        """INSERT INTO videos (source, video_id, video_url, title, description, author, category, subcategory,
           created_at, user_id, shop_id, poster, moderation, mod_flags) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)""",
        (source, video_id, video_url, title, s(d.get("description"), 1000), author, category, subcategory, now(),
         req.user["id"], shop["id"] if shop else None, poster, mod, flags),
    )
    vid = cur.lastrowid
    if upload and shop and d.get("publish"):
        import social   # cross-posting to the seller's networks (Telegram / YouTube / Instagram / Facebook)
        social.queue(req.c, vid, shop["id"], d.get("publish"), s(d.get("caption"), 2200))
    req.c.executemany(
        """INSERT INTO products (video_id, kind, url, title, shop, price, old_price, image, item_id)
           VALUES (?,?,?,?,?,?,?,?,?)""", [(vid, *p) for p in products])
    return 201, fetch_videos(req.c, ["v.id = ?"], (vid,), limit=1, public=False)[0]


@route("PUT", r"/api/videos/(\d+)", role="user")
def update_video(req, vid):
    """the shop edits its video: title, description, author, category and the products in it (not the video itself)"""
    v = req.c.execute("SELECT * FROM videos WHERE id=?", (int(vid),)).fetchone()
    if not v:
        fail("Video topilmadi", 404)
    if not (v["user_id"] == req.user["id"] or _team().manages_shop(req.c, req.user, v["shop_id"])):
        fail("Ruxsat yo'q", 403)
    d = req.body
    title = s(d.get("title"), 120)
    if len(title) < 3:
        fail("Video sarlavhasi kamida 3 ta belgidan iborat bo'lsin")
    category, subcategory = catalog.clean(d)
    shop = req.c.execute("SELECT * FROM shops WHERE id=?", (v["shop_id"],)).fetchone() if v["shop_id"] else None
    if shop and shop["status"] != "active":
        fail("Do'koningiz bloklangan", 403)
    products = video_products(req, d, shop)
    description = s(d.get("description"), 1000)
    author = s(d.get("author"), 60) or v["author"]
    # new texts (or a rejected video being fixed) go through moderation again
    if v["moderation"] == "rejected" or [v["title"], v["description"], v["author"]] != [title, description, author]:
        import moderation
        moderation.mark(req, "videos", v["id"], *moderation.decide(req, [title, description, author]))
    req.c.execute("UPDATE videos SET title=?, description=?, author=?, category=?, subcategory=? WHERE id=?",
                  (title, description, author, category, subcategory, v["id"]))
    req.c.execute("DELETE FROM products WHERE video_id=?", (v["id"],))
    req.c.executemany(
        """INSERT INTO products (video_id, kind, url, title, shop, price, old_price, image, item_id)
           VALUES (?,?,?,?,?,?,?,?,?)""", [(v["id"], *p) for p in products])
    return fetch_videos(req.c, ["v.id = ?"], (v["id"],), limit=1, public=False)[0]


def video_products(req, d, shop):
    """products of a video from the request -> rows for the products table (without video_id)"""
    items_in = d.get("products") or []
    if not isinstance(items_in, list):
        fail("Mahsulotlar ro'yxati noto'g'ri")
    products = []
    for i, p in enumerate(items_in[:MAX_PRODUCTS], 1):
        if not isinstance(p, dict):
            continue
        item_id = to_int(p.get("itemId"), 0) or myshop_item_id(p.get("url"))
        if item_id:
            row = req.c.execute(
                """SELECT i.id FROM items i JOIN shops sh ON sh.id = i.shop_id
                   WHERE i.id=? AND i.active=1 AND sh.status='active' AND (i.moderation='approved' OR sh.id=?)""",
                (item_id, shop["id"] if shop else 0)).fetchone()
            if not row:
                fail(f"{i}-mahsulot: myshop.uz da bunday faol mahsulot yo'q")
            products.append(("myshop", f"/p/{item_id}", "", "", None, None, "", item_id))
            continue
        url = clean_url(p.get("url"))
        if not url:
            if s(p.get("url"), 10):
                fail(f"{i}-mahsulot havolasi noto'g'ri")
            continue
        image = s(p.get("image"), 1000)
        if image and not (image := clean_image(image)):
            fail(f"{i}-mahsulot rasmi havolasi noto'g'ri")
        price, old = money_field(p.get("price"), f"{i}-mahsulot narxi"), money_field(p.get("oldPrice"), "Eski narx")
        if price is None or (old is not None and old <= price):
            old = None
        products.append((detect_link_kind(url), url, s(p.get("title"), 120), s(p.get("shop"), 60),
                         price, old, image or "", None))
    if not products:
        fail("Kamida bitta mahsulot qo'shing")
    return products


@route("DELETE", r"/api/videos/(\d+)", role="user")
def delete_video(req, vid):
    v = req.c.execute("SELECT user_id, shop_id FROM videos WHERE id=?", (int(vid),)).fetchone()
    if not v:
        fail("Video topilmadi", 404)
    shop_side = v["user_id"] == req.user["id"] or _team().manages_shop(req.c, req.user, v["shop_id"])
    if not shop_side and req.user["role"] not in ("admin", "moderator"):
        fail("Ruxsat yo'q", 403)
    if not shop_side:
        t = req.c.execute("SELECT title FROM videos WHERE id=?", (int(vid),)).fetchone()
        audit.log(req, "video.delete", "video", int(vid), t["title"] if t else "")
    files = _own_files(req.c, [int(vid)])
    req.c.execute("DELETE FROM videos WHERE id=?", (int(vid),))
    req.c.commit()
    _forget(files)
    return {"ok": True}


def _own_files(c, ids):
    """file names of uploaded (myshop) videos among these ids"""
    qs = ",".join("?" * len(ids))
    return [r["video_url"].rsplit("/", 1)[1] for r in
            c.execute(f"SELECT video_url FROM videos WHERE source='myshop' AND id IN ({qs})", ids)]


def _forget(files):
    import storage
    for name in files:
        storage.forget(name)


@route("POST", r"/api/videos/(\d+)/(like|save|view)")
def bump(req, vid, what):
    col = {"like": "likes", "save": "saves", "view": "views"}[what]
    undo = what != "view" and bool(req.body.get("undo"))
    req.c.execute(f"UPDATE videos SET {col} = MAX(0, {col} + ?) WHERE id = ?", (-1 if undo else 1, int(vid)))
    row = req.c.execute("SELECT likes, saves, views, shop_id FROM videos WHERE id=?", (int(vid),)).fetchone()
    if not row:
        fail("Video topilmadi", 404)
    if what == "view":
        import analytics
        analytics.bump(req.c, "video_view", row["shop_id"])
    return {"likes": row["likes"], "saves": row["saves"], "views": row["views"]}


@route("GET", r"/api/videos/(\d+)/comments")
def list_comments(req, vid):
    rows = req.c.execute(
        "SELECT id, name, text, created_at FROM comments WHERE video_id=? ORDER BY id DESC LIMIT 200",
        (int(vid),)).fetchall()
    return [{"id": r["id"], "name": r["name"], "text": r["text"], "createdAt": r["created_at"]} for r in rows]


@route("POST", r"/api/videos/(\d+)/comments", role="user")
def create_comment(req, vid):
    text = s(req.body.get("text"), 500)
    if not text:
        fail("Izoh bo'sh bo'lmasin")
    import moderation
    moderation.guard(req, text)
    if not req.c.execute("SELECT 1 FROM videos WHERE id=?", (int(vid),)).fetchone():
        fail("Video topilmadi", 404)
    name = req.user["name"] or "Foydalanuvchi"
    cur = req.c.execute("INSERT INTO comments (video_id, user_id, name, text, created_at) VALUES (?,?,?,?,?)",
                        (int(vid), req.user["id"], name, text, now()))
    return 201, {"id": cur.lastrowid, "name": name, "text": text, "createdAt": now()}


# ================================================================ auth / profile
def login_response(req, user):
    token = auth.create_session(req.c, user["id"], req.ip, req.headers.get("User-Agent") or "")
    req.set_cookies.append(auth.session_cookie(token))
    return {"user": user_json(req.c, user)}


def _login(req, **kw):
    try:
        return login_response(req, auth.upsert_user(req.c, **kw))
    except auth.AuthError as e:
        fail(str(e), 403)


@route("GET", r"/api/me")
def me(req):
    return {"user": user_json(req.c, req.user)}


@route("POST", r"/api/me", role="user")
def update_me(req):
    name = s(req.body.get("name"), 60)
    if len(name) < 2:
        fail("Ismingizni kiriting")
    phone = s(req.body.get("phone"), 30)
    if phone and not (phone := norm_phone(phone)):
        fail("Telefon raqami noto'g'ri. Namuna: +998 90 123 45 67")
    req.c.execute("UPDATE users SET name=?, phone=? WHERE id=?", (name, phone or "", req.user["id"]))
    return {"user": user_json(req.c, req.c.execute("SELECT * FROM users WHERE id=?", (req.user["id"],)).fetchone())}


@route("POST", r"/api/auth/google")
def login_google(req):
    try:
        info = auth.verify_google(s(req.body.get("credential"), 4096))
    except auth.AuthError as e:
        fail(str(e), 403)
    return _login(req, key="google_sub", value=info["sub"], email=info["email"], name=info["name"],
                  avatar=info["avatar"])


@route("POST", r"/api/auth/telegram")
def login_telegram(req):
    try:
        info = auth.verify_telegram(req.body)
    except auth.AuthError as e:
        fail(str(e), 403)
    return _login(req, key="tg_id", value=info["tg_id"], name=info["name"], avatar=info["avatar"],
                  tg_username=info["username"])


EMAIL_RE = re.compile(r"[^@\s]+@[^@\s]+\.[a-z]{2,}")


@route("POST", r"/api/auth/register")
def register(req):
    name = s(req.body.get("name"), 60)
    email = s(req.body.get("email"), 120).lower()
    password = str(req.body.get("password") or "")
    if len(name) < 2:
        fail("Ismingizni kiriting")
    if not EMAIL_RE.fullmatch(email):
        fail("Pochta manzili noto'g'ri")
    if (problem := auth.password_problem(password)):
        fail(problem)
    if auth.too_many_fails("reg:" + req.ip):
        fail("Juda ko'p urinish. 15 daqiqadan keyin qayta urinib ko'ring.", 429)
    if req.c.execute("SELECT 1 FROM users WHERE email=?", (email,)).fetchone():
        auth.note_fail("reg:" + req.ip)
        fail("Bu pochta allaqachon ro'yxatdan o'tgan. «Kirish» bo'limidan foydalaning.", 409)
    user = auth.upsert_user(req.c, key="email", value=email, email=email, name=name)
    req.c.execute("UPDATE users SET password_hash=? WHERE id=?", (auth.hash_password(password), user["id"]))
    return 201, login_response(req, req.c.execute("SELECT * FROM users WHERE id=?", (user["id"],)).fetchone())


@route("POST", r"/api/auth/login")
def login_password(req):
    email = s(req.body.get("email"), 120).lower()
    password = str(req.body.get("password") or "")
    keys = ("ip:" + req.ip, "em:" + email)
    if auth.too_many_fails(*keys):
        fail("Juda ko'p noto'g'ri urinish. 15 daqiqadan keyin qayta urinib ko'ring.", 429)
    row = req.c.execute("SELECT * FROM users WHERE email=?", (email,)).fetchone() if email else None
    if row is not None and not row["password_hash"]:
        ways = " yoki ".join(w for w, on in (("Google", auth.GOOGLE_CLIENT_ID), ("Telegram", auth.TELEGRAM_BOT_TOKEN)) if on)
        fail(f"Bu hisobga parol o'rnatilmagan. {ways} orqali kiring." if ways
             else "Bu hisobga hali parol o'rnatilmagan. Administratorga murojaat qiling.", 403)
    if row is None or not auth.check_password(row["password_hash"], password[:200]):
        auth.note_fail(*keys)
        fail("Pochta yoki parol noto'g'ri", 403)
    auth.clear_fails(*keys)
    return _login(req, key="email", value=email, email=email)


@route("POST", r"/api/me/password", role="user")
def change_password(req):
    current = str(req.body.get("current") or "")
    password = str(req.body.get("password") or "")
    u = req.user
    if not u["email"]:
        fail("Parol o'rnatish uchun hisobda pochta manzili bo'lishi kerak")
    if u["password_hash"]:
        keys = ("pw:" + str(u["id"]),)
        if auth.too_many_fails(*keys):
            fail("Juda ko'p noto'g'ri urinish. 15 daqiqadan keyin qayta urinib ko'ring.", 429)
        if not auth.check_password(u["password_hash"], current[:200]):
            auth.note_fail(*keys)
            fail("Joriy parol noto'g'ri", 403)
    if (problem := auth.password_problem(password)):
        fail(problem)
    req.c.execute("UPDATE users SET password_hash=? WHERE id=?", (auth.hash_password(password), u["id"]))
    auth.end_sessions(req.c, u["id"], keep=req.cookies.get(auth.SESSION_COOKIE))   # a thief's session goes too
    return {"ok": True}


@route("POST", r"/api/auth/dev")
def login_dev(req):
    if not auth.DEV_LOGIN:
        fail("Topilmadi", 404)
    email = s(req.body.get("email"), 120).lower()
    if not EMAIL_RE.fullmatch(email):
        fail("Pochta manzili noto'g'ri")
    return _login(req, key="email", value=email, email=email, name=s(req.body.get("name"), 60) or email.split("@")[0])


@route("POST", r"/api/auth/logout")
def logout(req):
    token = req.cookies.get(auth.SESSION_COOKIE)
    if token:
        auth.destroy_session(req.c, token)
    req.set_cookies.append(auth.session_cookie("", 0))
    return {"ok": True}


# ================================================================ uploads
MAGIC = {b"\xff\xd8\xff": "jpg", b"\x89PNG\r\n\x1a\n": "png", b"GIF87a": "gif", b"GIF89a": "gif"}


@route("POST", r"/api/upload", role="user", raw=True)
def upload(req):
    data = req.raw or b""
    if not data:
        fail("Fayl bo'sh")
    if len(data) > 5 * 1024 * 1024:
        fail("Rasm 5 MB dan oshmasin")
    ext = next((e for sig, e in MAGIC.items() if data.startswith(sig)), None)
    if not ext and data[:4] == b"RIFF" and data[8:12] == b"WEBP":
        ext = "webp"
    if not ext:
        fail("Faqat JPG, PNG, WEBP yoki GIF rasm yuklash mumkin")
    os.makedirs(UPLOAD_DIR, exist_ok=True)
    name = f"{secrets.token_urlsafe(12)}.{ext}"
    with open(os.path.join(UPLOAD_DIR, name), "wb") as f:
        f.write(data)
    return 201, {"url": f"/uploads/{name}"}


def audio_ext(data):
    if data.startswith(b"\x1aE\xdf\xa3"):
        return "webm"
    if data.startswith(b"OggS"):
        return "ogg"
    if data[4:8] == b"ftyp":
        return "m4a"
    if data.startswith(b"ID3") or data[:2] in (b"\xff\xfb", b"\xff\xf3", b"\xff\xf2"):
        return "mp3"
    return None


@route("POST", r"/api/upload/audio", role="user", raw=True)
def upload_audio(req):
    """voice messages recorded in the browser (webm / ogg / mp4 / mp3)"""
    data = req.raw or b""
    if len(data) < 100:
        fail("Ovozli xabar juda qisqa")
    if len(data) > 5 * 1024 * 1024:
        fail("Ovozli xabar 5 MB dan oshmasin")
    ext = audio_ext(data)
    if not ext:
        fail("Bu formatdagi ovozli xabarni yuklab bo'lmaydi")
    os.makedirs(UPLOAD_DIR, exist_ok=True)
    name = f"{secrets.token_urlsafe(12)}.{ext}"
    with open(os.path.join(UPLOAD_DIR, name), "wb") as f:
        f.write(data)
    return 201, {"url": f"/uploads/{name}"}


# ================================================================ shops
def validate_shop(d, creating):
    out = {
        "name": s(d.get("name"), 60),
        "description": s(d.get("description"), 1000),
        "phone": s(d.get("phone"), 30),
        "telegram": s(d.get("telegram"), 60).lstrip("@").replace("https://t.me/", ""),
        "instagram": s(d.get("instagram"), 60).lstrip("@").replace("https://instagram.com/", "").strip("/"),
        "address": s(d.get("address"), 200),
        "logo": s(d.get("logo"), 500),
    }
    if len(out["name"]) < 2:
        fail("Do'kon nomini kiriting")
    if out["phone"]:
        out["phone"] = norm_phone(out["phone"])
        if not out["phone"]:
            fail("Telefon raqami noto'g'ri. Namuna: +998 90 123 45 67")
    if out["logo"]:
        out["logo"] = clean_image(out["logo"])
        if not out["logo"]:
            fail("Logotip havolasi noto'g'ri")
    for k in ("telegram", "instagram"):
        if out[k] and not re.fullmatch(r"[A-Za-z0-9_.]{3,40}", out[k]):
            fail(f"{k.capitalize()} foydalanuvchi nomi noto'g'ri")
    if creating:
        slug = s(d.get("slug"), 30).lower()
        if not re.fullmatch(r"[a-z0-9][a-z0-9_-]{2,29}", slug) or slug in RESERVED_SLUGS:
            fail("Do'kon manzili 3–30 ta lotin harfi, raqam, '-' yoki '_' dan iborat bo'lsin")
        out["slug"] = slug
    return out


SLUG_RE = r"[a-z0-9][a-z0-9_-]{2,29}"


@route("GET", r"/api/slug-check")
def slug_check(req):
    """live check of a shop address while the seller types it"""
    slug = s(req.query.get("slug"), 30).lower()
    if not re.fullmatch(SLUG_RE, slug):
        return {"ok": False, "error": "Do'kon manzili 3–30 ta lotin harfi, raqam, '-' yoki '_' dan iborat bo'lsin"}
    if slug in RESERVED_SLUGS or req.c.execute("SELECT 1 FROM shops WHERE slug=?", (slug,)).fetchone():
        return {"ok": False, "error": "Bu manzil band, boshqasini tanlang"}
    return {"ok": True}


@route("POST", r"/api/shops", role="user")
def create_shop(req):
    if req.c.execute("SELECT 1 FROM shops WHERE owner_id=?", (req.user["id"],)).fetchone():
        fail("Sizda allaqachon do'kon bor")
    if req.c.execute("SELECT 1 FROM shop_members WHERE user_id=?", (req.user["id"],)).fetchone():
        fail("Siz boshqa do'konda xodimsiz — o'z do'koningizni ochish uchun avval jamoadan chiqing")
    d = validate_shop(req.body, creating=True)
    if req.c.execute("SELECT 1 FROM shops WHERE slug=?", (d["slug"],)).fetchone():
        fail("Bu manzil band, boshqasini tanlang")
    req.c.execute(
        """INSERT INTO shops (owner_id, slug, name, description, logo, phone, telegram, instagram, address, created_at)
           VALUES (?,?,?,?,?,?,?,?,?,?)""",
        (req.user["id"], d["slug"], d["name"], d["description"], d["logo"], d["phone"], d["telegram"],
         d["instagram"], d["address"], now()))
    if req.user["role"] == "user":
        req.c.execute("UPDATE users SET role='seller' WHERE id=?", (req.user["id"],))
    user = req.c.execute("SELECT * FROM users WHERE id=?", (req.user["id"],)).fetchone()
    return 201, {"user": user_json(req.c, user)}


@route("PUT", r"/api/seller/shop", role="seller")
def update_shop(req):
    d = validate_shop(req.body, creating=False)
    req.c.execute(
        """UPDATE shops SET name=?, description=?, logo=?, phone=?, telegram=?, instagram=?, address=?
           WHERE id=?""",
        (d["name"], d["description"], d["logo"], d["phone"], d["telegram"], d["instagram"], d["address"],
         req.shop["id"]))
    return shop_json(req.c, req.c.execute("SELECT * FROM shops WHERE id=?", (req.shop["id"],)).fetchone(), req.user)


@route("PUT", r"/api/seller/retail", role="seller")
def set_retail(req):
    """turn the «Savdo va ombor» section (Kassa, Ombor, Moliya) on or off; its data stays"""
    if req.member and req.member_role != "manager":
        fail("Faqat do'kon egasi yoki menejer o'zgartiradi", 403)
    on = 1 if req.body.get("on") else 0
    req.c.execute("UPDATE shops SET retail=? WHERE id=?", (on, req.shop["id"]))
    return {"retail": bool(on)}


@route("GET", r"/api/shops/([a-z0-9_-]+)")
def get_shop(req, slug):
    row = req.c.execute("SELECT * FROM shops WHERE slug=?", (slug,)).fetchone()
    runs = bool(row and _team().manages_shop(req.c, req.user, row["id"]))   # owner or manager
    viewer_is_staff = req.user and (req.user["role"] == "admin" or runs)
    if not row or (row["status"] != "active" and not viewer_is_staff):
        fail("Do'kon topilmadi", 404)
    items = req.c.execute(
        "SELECT * FROM items WHERE shop_id=? AND active=1 AND moderation='approved' ORDER BY id DESC", (row["id"],)).fetchall()
    return {
        "shop": shop_json(req.c, row, req.user),
        "items": [item_json(i) for i in items],
        "videos": fetch_videos(req.c, ["v.shop_id = ?"], (row["id"],), viewer=req.user,
                               public=not (req.user and (runs or req.user["role"] in ("admin", "moderator")))),
    }


@route("POST", r"/api/shops/(\d+)/subscribe", role="user")
def subscribe(req, shop_id):
    shop_id = int(shop_id)
    if not req.c.execute("SELECT 1 FROM shops WHERE id=? AND status='active'", (shop_id,)).fetchone():
        fail("Do'kon topilmadi", 404)
    if req.body.get("undo"):
        req.c.execute("DELETE FROM subscriptions WHERE user_id=? AND shop_id=?", (req.user["id"], shop_id))
    else:
        req.c.execute("INSERT OR IGNORE INTO subscriptions (user_id, shop_id, created_at) VALUES (?,?,?)",
                      (req.user["id"], shop_id, now()))
    subs = req.c.execute("SELECT COUNT(*) FROM subscriptions WHERE shop_id=?", (shop_id,)).fetchone()[0]
    return {"subscribed": not req.body.get("undo"), "subscribers": subs}


@route("GET", r"/api/subscriptions", role="user")
def my_subscriptions(req):
    rows = req.c.execute(
        """SELECT sh.* FROM subscriptions x JOIN shops sh ON sh.id = x.shop_id
           WHERE x.user_id=? AND sh.status='active' ORDER BY x.created_at DESC""", (req.user["id"],)).fetchall()
    return [shop_json(req.c, r, req.user) for r in rows]


# ================================================================ items (myshop products)
MAX_OPTIONS, MAX_VALUES, MAX_VARIANTS = 3, 60, 200


def clean_sku(v, n=40):
    sku = s(v, n).upper().replace(" ", "-")
    if sku and not re.fullmatch(r"[A-Z0-9][A-Z0-9_.\-/]*", sku):
        fail("SKU faqat lotin harflari, raqamlar va - _ . / belgilaridan iborat bo'lsin")
    return sku


def sku_part(value):
    return re.sub(r"[^A-Z0-9]+", "", value.upper().replace("'", "").replace("ʻ", ""))[:12] or "X"


def validate_options(raw):
    if not isinstance(raw, list) or len(raw) > MAX_OPTIONS:
        fail("Ko'pi bilan 3 ta xususiyat qo'shish mumkin")
    out, seen_names = [], set()
    for o in raw:
        o = o if isinstance(o, dict) else {}
        name = o.get("name") if isinstance(o.get("name"), dict) else {}
        uz, ru = s(name.get("uz"), 40), s(name.get("ru"), 40)
        if not uz or not ru:
            fail("Xususiyat nomini o'zbek va rus tilida kiriting")
        if uz.lower() in seen_names:
            fail(f"«{uz}» xususiyati ikki marta qo'shilgan")
        seen_names.add(uz.lower())
        vals, seen = [], set()
        for v in (o.get("values") or [])[:MAX_VALUES]:
            v = v if isinstance(v, dict) else {}
            vuz = s(v.get("uz"), 40).replace("|", "/")
            vru = s(v.get("ru"), 40).replace("|", "/") or vuz
            if not vuz or vuz.lower() in seen:
                continue
            seen.add(vuz.lower())
            vals.append({"uz": vuz, "ru": vru})
        if not vals:
            fail(f"«{uz}» xususiyati uchun kamida bitta qiymat qo'shing")
        item = {"name": {"uz": uz, "ru": ru}, "values": vals}
        preset = s(o.get("preset"), 20)
        if preset:
            item["preset"] = preset
        out.append(item)
    return out


def validate_variants(options, raw):
    combos = list(itertools.product(*[[v["uz"] for v in o["values"]] for o in options]))
    if len(combos) > MAX_VARIANTS:
        fail(f"Variantlar juda ko'p ({len(combos)}). Ko'pi bilan {MAX_VARIANTS} ta bo'lishi mumkin")
    given = {}
    for v in raw if isinstance(raw, list) else []:
        if isinstance(v, dict) and isinstance(v.get("values"), list):
            given["|".join(s(x, 40) for x in v["values"])] = v
    out, skus = [], set()
    for combo in combos:
        key = "|".join(combo)
        label = ", ".join(combo)
        v = given.get(key) or {}
        price = money_field(v.get("price"), "Narx")
        if not price:
            fail(f"«{label}» varianti uchun narx kiriting")
        old = money_field(v.get("oldPrice"), "Eski narx")
        if old is not None and old <= price:
            fail(f"«{label}»: eski narx hozirgi narxdan katta bo'lishi kerak")
        stock = to_int(v.get("stock"), -1)
        if not 0 <= stock <= 1_000_000:
            fail(f"«{label}» varianti uchun ombordagi sonini kiriting")
        sku = clean_sku(v.get("sku"), 60)
        if sku:
            if sku in skus:
                fail(f"«{sku}» SKU bir nechta variantda takrorlangan")
            skus.add(sku)
        out.append({"key": key, "values": combo, "sku": sku, "price": price, "old_price": old, "stock": stock,
                    "active": 1 if v.get("active", True) else 0})
    return out


def validate_item(d):
    title = s(d.get("title"), 120)
    if len(title) < 2:
        fail("Mahsulot nomini kiriting")
    title_ru = s(d.get("titleRu"), 120)
    if len(title_ru) < 2:
        fail("Mahsulot nomini rus tilida ham kiriting")
    options = validate_options(d.get("options") or [])
    variants = validate_variants(options, d.get("variants")) if options else []
    if variants:
        live = [v for v in variants if v["active"]] or variants
        cheapest = min(live, key=lambda v: v["price"])
        price, old = cheapest["price"], cheapest["old_price"]
        stock = sum(v["stock"] for v in variants if v["active"])
    else:
        price = money_field(d.get("price"), "Narx")
        if not price:
            fail("Narxni kiriting")
        old = money_field(d.get("oldPrice"), "Eski narx")
        if old is not None and old <= price:
            fail("Eski narx hozirgi narxdan katta bo'lishi kerak")
        stock = None
    images = d.get("images") or []
    if not isinstance(images, list):
        fail("Rasmlar ro'yxati noto'g'ri")
    clean = []
    for url in images[:8]:
        u = clean_image(s(url, 1000))
        if not u:
            fail("Rasm havolasi noto'g'ri")
        clean.append(u)
    if stock is None:
        stock = to_int(d.get("stock"), -1)
        if not 0 <= stock <= 1_000_000:
            fail("Ombordagi sonini kiriting (0 yoki ko'proq)")
    sku = clean_sku(d.get("sku"))
    return {"title": title, "title_ru": title_ru, "sku": sku, "description": s(d.get("description"), 3000),
            "description_ru": s(d.get("descriptionRu"), 3000), "price": price, "old_price": old,
            "images": json.dumps(clean), "stock": stock, "active": 1 if d.get("active", True) else 0,
            "options": json.dumps(options, ensure_ascii=False), "variants": variants}


def save_variants(req, item_id, base_sku, variants):
    """upsert by value combination so variant ids (referenced by orders) stay stable"""
    existing = {r["vkey"]: r["id"] for r in req.c.execute(
        "SELECT id, vkey FROM item_variants WHERE item_id=?", (item_id,))}
    keep = set()
    for v in variants:
        sku = v["sku"] or (base_sku + "-" + "-".join(sku_part(x) for x in v["values"]))[:60]
        if req.c.execute("""SELECT 1 FROM item_variants iv JOIN items i ON i.id = iv.item_id
                            WHERE i.shop_id=? AND iv.sku=? AND iv.item_id<>?""",
                         (req.shop["id"], sku, item_id)).fetchone():
            fail(f"«{sku}» SKU boshqa mahsulotda bor. Boshqa SKU kiriting.")
        if v["key"] in existing:
            vid = existing[v["key"]]
            req.c.execute("UPDATE item_variants SET sku=?, price=?, old_price=?, stock=?, active=? WHERE id=?",
                          (sku, v["price"], v["old_price"], v["stock"], v["active"], vid))
        else:
            vid = req.c.execute(
                """INSERT INTO item_variants (item_id, vkey, sku, price, old_price, stock, active)
                   VALUES (?,?,?,?,?,?,?)""",
                (item_id, v["key"], sku, v["price"], v["old_price"], v["stock"], v["active"])).lastrowid
        keep.add(vid)
    for key, vid in existing.items():
        if vid not in keep:
            req.c.execute("DELETE FROM item_variants WHERE id=?", (vid,))


@route("GET", r"/api/items/(\d+)")
def get_item(req, item_id):
    row = req.c.execute("SELECT * FROM items WHERE id=?", (int(item_id),)).fetchone()
    shop = row and req.c.execute("SELECT * FROM shops WHERE id=?", (row["shop_id"],)).fetchone()
    owner = req.user and shop and (req.user["role"] in ("admin", "moderator") or _team().manages_shop(req.c, req.user, shop["id"]))
    if not row or ((not row["active"] or row["moderation"] != "approved" or shop["status"] != "active") and not owner):
        fail("Mahsulot topilmadi", 404)
    if not owner:
        import analytics
        analytics.bump(req.c, "item_view", shop["id"])
    out = item_json(row, shop, req.c)
    out["shop"] = shop_json(req.c, shop, req.user)
    out["videos"] = fetch_videos(
        req.c, ["v.id IN (SELECT video_id FROM products WHERE item_id = ?)"], (row["id"],), limit=12, viewer=req.user)
    return out


@route("POST", r"/api/items/batch")
def items_batch(req):
    """Live data for cart items: {ids:[...]}"""
    ids = [to_int(x) for x in (req.body.get("ids") or [])][:100]
    if not ids:
        return []
    rows = req.c.execute(
        f"""SELECT i.*, sh.id AS sid, sh.slug, sh.name, sh.logo, sh.status AS sstatus FROM items i
            JOIN shops sh ON sh.id = i.shop_id WHERE i.id IN ({','.join('?' * len(ids))})""", ids).fetchall()
    out = []
    for r in rows:
        j = item_json(r, {"id": r["sid"], "slug": r["slug"], "name": r["name"], "logo": r["logo"]}, req.c)
        j["available"] = bool(r["active"]) and r["moderation"] == "approved" and r["sstatus"] == "active"
        out.append(j)
    return out


@route("GET", r"/api/seller/items", role="seller")
def seller_items(req):
    rows = req.c.execute(
        """SELECT i.*, (SELECT COALESCE(SUM(oi.qty), 0) FROM order_items oi JOIN orders o ON o.id = oi.order_id
                        WHERE oi.item_id = i.id AND o.status != 'cancelled') AS sold
           FROM items i WHERE shop_id=? ORDER BY id DESC""", (req.shop["id"],)).fetchall()
    return [dict(item_json(r, c=req.c), sold=r["sold"]) for r in rows]   # variants: a CRM deal picks one


def check_sku(req, sku, item_id=0):
    if sku and req.c.execute("SELECT 1 FROM items WHERE shop_id=? AND sku=? AND id<>?",
                             (req.shop["id"], sku, item_id)).fetchone():
        fail(f"«{sku}» SKU boshqa mahsulotda bor. Boshqa SKU kiriting.")


@route("POST", r"/api/seller/items", role="seller")
def create_item(req):
    d = validate_item(req.body)
    check_sku(req, d["sku"])
    iid = insert_item(req, d)
    return 201, item_json(req.c.execute("SELECT * FROM items WHERE id=?", (iid,)).fetchone(), c=req.c)


def item_texts(d):
    return [d["title"], d["title_ru"], d["description"], d["description_ru"]]


def insert_item(req, d, strict=True):
    """d: output of validate_item -> new item id (also used by the Excel import, strict=False)"""
    import moderation
    mod, flags = moderation.decide(req, item_texts(d), strict)
    cur = req.c.execute(
        """INSERT INTO items (shop_id, title, title_ru, sku, description, description_ru, price, old_price, images,
           stock, active, options, created_at, updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)""",
        (req.shop["id"], d["title"], d["title_ru"], d["sku"], d["description"], d["description_ru"], d["price"],
         d["old_price"], d["images"], d["stock"], d["active"], d["options"], now(), now()))
    iid = cur.lastrowid
    moderation.mark(req, "items", iid, mod, flags)
    sku = d["sku"] or f"MS-{iid:05d}"
    if not d["sku"]:
        req.c.execute("UPDATE items SET sku=? WHERE id=?", (sku, iid))
    save_variants(req, iid, sku, d["variants"])
    return iid


def own_item(req, item_id):
    return own(req, "items", item_id, "Mahsulot topilmadi")


@route("PUT", r"/api/seller/items/(\d+)", role="seller")
def update_item(req, item_id):
    old = own_item(req, item_id)
    d = validate_item(req.body)
    # new texts (or a rejected item being fixed) go through moderation again; price / stock changes do not
    if old["moderation"] == "rejected" or [old["title"], old["title_ru"], old["description"], old["description_ru"]] != item_texts(d):
        import moderation
        moderation.mark(req, "items", old["id"], *moderation.decide(req, item_texts(d)))
    d["sku"] = d["sku"] or f"MS-{int(item_id):05d}"
    check_sku(req, d["sku"], int(item_id))
    req.c.execute(
        """UPDATE items SET title=?, title_ru=?, sku=?, description=?, description_ru=?, price=?, old_price=?,
           images=?, stock=?, active=?, options=?, updated_at=? WHERE id=?""",
        (d["title"], d["title_ru"], d["sku"], d["description"], d["description_ru"], d["price"], d["old_price"],
         d["images"], d["stock"], d["active"], d["options"], now(), int(item_id)))
    save_variants(req, int(item_id), d["sku"], d["variants"])
    return item_json(req.c.execute("SELECT * FROM items WHERE id=?", (int(item_id),)).fetchone(), c=req.c)


@route("DELETE", r"/api/seller/items/(\d+)", role="seller")
def delete_item(req, item_id):
    own_item(req, item_id)
    req.c.execute("DELETE FROM products WHERE item_id=?", (int(item_id),))
    req.c.execute("DELETE FROM items WHERE id=?", (int(item_id),))
    return {"ok": True}


# ================================================================ orders
def restore_stock(c, order_id):
    import warehouse   # the move goes to the stock ledger too (warehouse imports api)
    shop_id = c.execute("SELECT shop_id FROM orders WHERE id=?", (order_id,)).fetchone()["shop_id"]
    for it in c.execute("SELECT item_id, variant_id, qty FROM order_items WHERE order_id=?", (order_id,)).fetchall():
        if it["variant_id"]:
            c.execute("UPDATE item_variants SET stock = stock + ? WHERE id=?", (it["qty"], it["variant_id"]))
        if it["item_id"]:
            c.execute("UPDATE items SET stock = stock + ? WHERE id=?", (it["qty"], it["item_id"]))
        warehouse.log_move(c, shop_id, it["item_id"], it["variant_id"], it["qty"], "online_return", f"Buyurtma #{order_id}")


def add_event(c, order_id, status, actor, note=""):
    c.execute("INSERT INTO order_events (order_id, status, actor, note, created_at) VALUES (?,?,?,?,?)",
              (order_id, status, actor, note, now()))


@route("POST", r"/api/orders", role="user")
def create_order(req):
    import warehouse   # stock ledger (warehouse imports api)
    if not CHECKOUT:
        fail("Saytda buyurtma berish o'chirilgan. Sotuvchi bilan chat yoki telefon orqali bog'laning.")
    d = req.body
    name = s(d.get("name"), 60)
    if len(name) < 2:
        fail("Ism-familiyangizni kiriting")
    phone = norm_phone(d.get("phone"))
    if not phone:
        fail("Telefon raqami noto'g'ri. Namuna: +998 90 123 45 67")
    region = s(d.get("region"), 40)
    if region not in REGIONS:
        fail("Viloyatni tanlang")
    address = s(d.get("address"), 300)
    if len(address) < 5:
        fail("Yetkazib berish manzilini to'liq yozing (tuman, ko'cha, uy)")
    today = dt.datetime.now(TZ).date()
    try:
        ddate = dt.date.fromisoformat(s(d.get("deliveryDate"), 10))
    except ValueError:
        fail("Yetkazib berish sanasini tanlang")
    if not today <= ddate <= today + dt.timedelta(days=30):
        fail("Yetkazib berish sanasi bugundan 30 kungacha bo'lishi kerak")
    slot = s(d.get("deliveryTime"), 20)
    if slot not in DELIVERY_SLOTS:
        fail("Yetkazib berish vaqtini tanlang")
    comment = s(d.get("comment"), 500)

    lines = d.get("items") or []
    if not isinstance(lines, list) or not lines:
        fail("Savat bo'sh")
    wanted = {}
    for ln in lines[:50]:
        iid, vid, qty = to_int(ln.get("itemId")), to_int(ln.get("variantId"), 0), to_int(ln.get("qty"), 0)
        if iid <= 0 or not 1 <= qty <= 999:
            fail("Mahsulot soni noto'g'ri")
        wanted[(iid, vid)] = wanted.get((iid, vid), 0) + qty

    by_shop = {}
    for (iid, vid), qty in wanted.items():
        it = req.c.execute(
            """SELECT i.*, sh.owner_id, sh.status AS sstatus FROM items i JOIN shops sh ON sh.id = i.shop_id
               WHERE i.id=?""", (iid,)).fetchone()
        if not it or not it["active"] or it["moderation"] != "approved" or it["sstatus"] != "active":
            fail("Savatdagi mahsulotlardan biri endi sotuvda yo'q. Savatni yangilang.")
        if it["owner_id"] == req.user["id"]:
            fail("O'z do'koningizdan buyurtma bera olmaysiz")
        options = json.loads(it["options"] or "[]")
        line = {"item": it, "qty": qty, "price": it["price"], "sku": it["sku"], "variant_id": None,
                "variant": "", "variant_ru": ""}
        if options:
            v = req.c.execute("SELECT * FROM item_variants WHERE id=? AND item_id=?", (vid, iid)).fetchone()
            if not v:
                fail(f"«{it['title']}»: variantni (rang, o'lcham…) tanlang")
            values = v["vkey"].split("|")
            line["variant"] = ", ".join(values)
            ru = {x["uz"]: x["ru"] for o in options for x in o["values"]}
            line["variant_ru"] = ", ".join(ru.get(x, x) for x in values)
            label = f"{it['title']} ({line['variant']})"
            if not v["active"]:
                fail(f"«{label}» endi sotuvda yo'q. Savatni yangilang.")
            cur = req.c.execute("UPDATE item_variants SET stock = stock - ? WHERE id=? AND stock >= ?", (qty, vid, qty))
            if cur.rowcount == 0:
                fail(f"«{label}» omborda faqat {v['stock']} dona qolgan")
            req.c.execute("UPDATE items SET stock = MAX(stock - ?, 0) WHERE id=?", (qty, iid))
            line.update(price=v["price"], sku=v["sku"], variant_id=v["id"])
        else:
            cur = req.c.execute("UPDATE items SET stock = stock - ? WHERE id=? AND stock >= ?", (qty, iid, qty))
            if cur.rowcount == 0:
                fail(f"«{it['title']}» omborda faqat {it['stock']} dona qolgan")
        by_shop.setdefault(it["shop_id"], []).append(line)

    created = []
    for shop_id, its in by_shop.items():
        total = sum(ln["price"] * ln["qty"] for ln in its)
        cur = req.c.execute(
            """INSERT INTO orders (user_id, shop_id, customer_name, phone, region, address, delivery_date,
               delivery_time, comment, total, created_at, updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)""",
            (req.user["id"], shop_id, name, phone, region, address, ddate.isoformat(), slot, comment, total,
             now(), now()))
        oid = cur.lastrowid
        for ln in its:
            it = ln["item"]
            imgs = json.loads(it["images"] or "[]")
            req.c.execute(
                """INSERT INTO order_items (order_id, item_id, title, title_ru, price, qty, image, sku, variant_id,
                   variant, variant_ru) VALUES (?,?,?,?,?,?,?,?,?,?,?)""",
                (oid, it["id"], it["title"], it["title_ru"], ln["price"], ln["qty"], imgs[0] if imgs else "",
                 ln["sku"], ln["variant_id"], ln["variant"], ln["variant_ru"]))
            warehouse.log_move(req.c, shop_id, it["id"], ln["variant_id"], -ln["qty"], "online", f"Buyurtma #{oid}")
        add_event(req.c, oid, "new", "customer", comment)
        created.append(oid)
        chat.order_posted(req.c, oid)
        owner = req.c.execute(
            "SELECT u.tg_id FROM shops sh JOIN users u ON u.id = sh.owner_id WHERE sh.id=?", (shop_id,)).fetchone()
        e = html.escape
        lines_txt = "\n".join(
            f"• {e(ln['item']['title'])}{' (' + e(ln['variant']) + ')' if ln['variant'] else ''} × {ln['qty']}"
            for ln in its)
        auth.notify_telegram(owner["tg_id"] if owner else None,
                             f"🛍 <b>Yangi buyurtma #{oid}</b>\n{lines_txt}\n"
                             f"Jami: {total:,} so'm\n".replace(",", " ") +
                             f"{e(name)}, {phone}\n{region}, {e(address)}\n{ddate.isoformat()} {slot}")
    if not req.user["phone"]:
        req.c.execute("UPDATE users SET phone=? WHERE id=?", (phone, req.user["id"]))
    return 201, {"orders": created}


@route("GET", r"/api/orders", role="user")
def my_orders(req):
    rows = req.c.execute("SELECT * FROM orders WHERE user_id=? ORDER BY id DESC LIMIT 200",
                         (req.user["id"],)).fetchall()
    return [order_json(req.c, o) for o in rows]


@route("POST", r"/api/orders/(\d+)/cancel", role="user")
def cancel_my_order(req, oid):
    o = req.c.execute("SELECT * FROM orders WHERE id=? AND user_id=?", (int(oid), req.user["id"])).fetchone()
    if not o:
        fail("Buyurtma topilmadi", 404)
    if o["status"] != "new":
        fail("Faqat yangi (tasdiqlanmagan) buyurtmani bekor qilish mumkin. Sotuvchi bilan bog'laning.")
    req.c.execute("UPDATE orders SET status='cancelled', updated_at=? WHERE id=?", (now(), o["id"]))
    restore_stock(req.c, o["id"])
    add_event(req.c, o["id"], "cancelled", "customer", s(req.body.get("reason"), 200))
    chat.order_changed(req.c, o["id"], "cancelled", "customer")
    return order_json(req.c, req.c.execute("SELECT * FROM orders WHERE id=?", (o["id"],)).fetchone())


@route("GET", r"/api/seller/orders", role="seller")
def seller_orders(req):
    status = req.q("status")
    where, params = "shop_id=?", [req.shop["id"]]
    if status in db.ORDER_STATUSES:
        where += " AND status=?"
        params.append(status)
    rows = req.c.execute(f"SELECT * FROM orders WHERE {where} ORDER BY id DESC LIMIT 300", params).fetchall()
    counts = {r["status"]: r["n"] for r in req.c.execute(
        "SELECT status, COUNT(*) AS n FROM orders WHERE shop_id=? GROUP BY status", (req.shop["id"],))}
    return {"orders": [order_json(req.c, o) for o in rows], "counts": counts}


def set_order_status(req, o, status, actor):
    if status not in db.ORDER_FLOW.get(o["status"], ()):
        fail(f"«{db.ORDER_STATUSES[o['status']]}» holatidan bu holatga o'tkazib bo'lmaydi")
    req.c.execute("UPDATE orders SET status=?, updated_at=? WHERE id=?", (status, now(), o["id"]))
    if status == "cancelled":
        restore_stock(req.c, o["id"])
    add_event(req.c, o["id"], status, actor, s(req.body.get("note"), 300))
    chat.order_changed(req.c, o["id"], status, actor)
    cust = req.c.execute("SELECT tg_id FROM users WHERE id=?", (o["user_id"],)).fetchone()
    auth.notify_telegram(cust["tg_id"] if cust else None,
                         f"📦 Buyurtma #{o['id']}: <b>{db.ORDER_STATUSES[status]}</b>")
    return order_json(req.c, req.c.execute("SELECT * FROM orders WHERE id=?", (o["id"],)).fetchone())


@route("POST", r"/api/seller/orders/(\d+)/edit", role="seller")
def seller_order_edit(req, oid):
    """the seller lowers quantities / removes lines that turned out to be unavailable.
    body: {"items": [{"id": <order item id>, "qty": <new qty, 0 = remove>}], "note": "..."}"""
    o = own(req, "orders", oid, "Buyurtma topilmadi")
    if o["status"] not in db.EDITABLE_STATUSES:
        fail("Faqat yangi yoki tasdiqlangan buyurtmani o'zgartirish mumkin")
    rows = {r["id"]: r for r in req.c.execute("SELECT * FROM order_items WHERE order_id=?", (o["id"],))}
    new_qty = {}
    for ln in (req.body.get("items") or [])[:100]:
        iid, q = to_int(ln.get("id")), to_int(ln.get("qty"), -1)
        if iid not in rows:
            fail("Buyurtmadagi mahsulot topilmadi")
        if not 0 <= q <= rows[iid]["qty"]:
            fail("Sonini faqat kamaytirish mumkin")
        new_qty[iid] = q
    changes = {iid: q for iid, q in new_qty.items() if q != rows[iid]["qty"]}
    if not changes:
        fail("Hech narsa o'zgartirilmadi")
    if all(new_qty.get(iid, r["qty"]) == 0 for iid, r in rows.items()):
        fail("Barcha mahsulotlarni olib tashlab bo'lmaydi — buyurtmani bekor qiling")

    notes = []
    for iid, q in changes.items():
        r = rows[iid]
        back = r["qty"] - q                      # put the freed pieces back on the shelf
        if r["variant_id"]:
            req.c.execute("UPDATE item_variants SET stock = stock + ? WHERE id=?", (back, r["variant_id"]))
        if r["item_id"]:
            req.c.execute("UPDATE items SET stock = stock + ? WHERE id=?", (back, r["item_id"]))
        import warehouse   # stock ledger (warehouse imports api)
        warehouse.log_move(req.c, o["shop_id"], r["item_id"], r["variant_id"], back, "online_return", f"Buyurtma #{o['id']}")
        name = r["title"] + (f" ({r['variant']})" if r["variant"] else "")
        if q == 0:
            req.c.execute("DELETE FROM order_items WHERE id=?", (iid,))
            notes.append(f"«{name}» olib tashlandi")
        else:
            req.c.execute("UPDATE order_items SET qty=? WHERE id=?", (q, iid))
            notes.append(f"«{name}»: {r['qty']} → {q} dona")
    total = req.c.execute("SELECT COALESCE(SUM(price * qty), 0) FROM order_items WHERE order_id=?",
                          (o["id"],)).fetchone()[0]
    req.c.execute("UPDATE orders SET total=?, updated_at=? WHERE id=?", (total, now(), o["id"]))
    reason = s(req.body.get("note"), 300)
    note = "; ".join(notes) + (f". Sabab: {reason}" if reason else "")
    add_event(req.c, o["id"], "edited", "seller", note)
    chat.order_changed(req.c, o["id"], "edited", "seller")
    cust = req.c.execute("SELECT tg_id FROM users WHERE id=?", (o["user_id"],)).fetchone()
    auth.notify_telegram(cust["tg_id"] if cust else None,
                         f"✏️ Buyurtma #{o['id']} o'zgartirildi\n{html.escape(note)}\n"
                         f"Yangi summa: {f'{total:,}'.replace(',', ' ')} so'm")
    return order_json(req.c, req.c.execute("SELECT * FROM orders WHERE id=?", (o["id"],)).fetchone())


@route("POST", r"/api/seller/orders/(\d+)/status", role="seller")
def seller_order_status(req, oid):
    o = own(req, "orders", oid, "Buyurtma topilmadi")
    return set_order_status(req, o, s(req.body.get("status"), 20), "seller")


@route("GET", r"/api/seller/stats", role="seller")
def seller_stats(req):
    sid = req.shop["id"]
    one = lambda sql, *p: req.c.execute(sql, p).fetchone()[0]
    return {
        "shop": shop_json(req.c, req.c.execute("SELECT * FROM shops WHERE id=?", (sid,)).fetchone(), req.user),
        "items": one("SELECT COUNT(*) FROM items WHERE shop_id=?", sid),
        "videos": one("SELECT COUNT(*) FROM videos WHERE shop_id=?", sid),
        "views": one("SELECT COALESCE(SUM(views), 0) FROM videos WHERE shop_id=?", sid),
        "ordersNew": one("SELECT COUNT(*) FROM orders WHERE shop_id=? AND status='new'", sid),
        "ordersActive": one("SELECT COUNT(*) FROM orders WHERE shop_id=? AND status IN ('confirmed','shipping')", sid),
        "ordersDone": one("SELECT COUNT(*) FROM orders WHERE shop_id=? AND status='delivered'", sid),
        "revenue": one("SELECT COALESCE(SUM(total), 0) FROM orders WHERE shop_id=? AND status='delivered'", sid),
        "lowStock": one("SELECT COUNT(*) FROM items WHERE shop_id=? AND active=1 AND stock <= 3", sid),
        "leadsNew": one("SELECT COUNT(*) FROM crm_deals WHERE shop_id=? AND stage='new'", sid),
        "crmOverdue": one("SELECT COUNT(*) FROM crm_tasks WHERE shop_id=? AND done_at IS NULL AND due_at < ?", sid, now()),
    }


@route("GET", r"/api/seller/videos", role="seller")
def seller_videos(req):
    return fetch_videos(req.c, ["(v.shop_id = ? OR v.user_id = ?)"], (req.shop["id"], req.shop["owner_id"]), limit=200, public=False)


# ================================================================ admin
@route("GET", r"/api/admin/stats", role="staff")
def admin_stats(req):
    one = lambda sql, *p: req.c.execute(sql, p).fetchone()[0]
    return {
        "users": one("SELECT COUNT(*) FROM users"),
        "sellers": one("SELECT COUNT(*) FROM users WHERE role='seller'"),
        "admins": one("SELECT COUNT(*) FROM users WHERE role='admin'"),
        "moderators": one("SELECT COUNT(*) FROM users WHERE role='moderator'"),
        "hiddenVideos": one("SELECT COUNT(*) FROM videos WHERE hidden=1"),
        "pending": one("SELECT (SELECT COUNT(*) FROM videos WHERE moderation='pending') + (SELECT COUNT(*) FROM items WHERE moderation='pending')"),
        "blocked": one("SELECT COUNT(*) FROM users WHERE blocked=1"),
        "shops": one("SELECT COUNT(*) FROM shops"),
        "items": one("SELECT COUNT(*) FROM items"),
        "videos": one("SELECT COUNT(*) FROM videos"),
        "orders": one("SELECT COUNT(*) FROM orders"),
        "ordersNew": one("SELECT COUNT(*) FROM orders WHERE status='new'"),
        "revenue": one("SELECT COALESCE(SUM(total), 0) FROM orders WHERE status='delivered'"),
        "newUsers7d": one("SELECT COUNT(*) FROM users WHERE created_at > ?", now() - 7 * 86400),
        "reportsNew": one("SELECT COUNT(*) FROM reports WHERE status='new'")
                      + one("SELECT COUNT(*) FROM (SELECT 1 FROM listing_reports WHERE status='new' GROUP BY target_type, target_id)"),
        "verifyPending": one("SELECT COUNT(*) FROM shops WHERE verify_status='pending'"),
        "verifiedShops": one("SELECT COUNT(*) FROM shops WHERE verified=1"),
    }


@route("GET", r"/api/admin/users", role="staff")
def admin_users(req):
    q = req.q("q").strip()[:60]
    where, params = "", []
    if q:
        where = "WHERE u.name LIKE ? OR u.email LIKE ? OR u.tg_username LIKE ? OR u.phone LIKE ?"
        params = [f"%{q}%"] * 4
    if req.q("role") in db.ROLES:
        where += (" AND " if where else "WHERE ") + "u.role = ?"
        params.append(req.q("role"))
    rows = req.c.execute(f"SELECT u.* FROM users u {where} ORDER BY u.id DESC LIMIT 300", params).fetchall()
    return [user_json(req.c, u) for u in rows]


def change_user(req, u, role=None, blocked=None, reason="", bulk=False):
    """the rules for an admin / moderator changing a user (each change goes to the log). Returns an error text or None"""
    if u["id"] == req.user["id"]:
        return "O'z rolingizni yoki holatingizni o'zgartira olmaysiz"
    me_admin = req.user["role"] == "admin"
    if not me_admin and u["role"] in ("admin", "moderator"):
        return "Moderator administrator va moderatorlarni o'zgartira olmaydi"
    if role is not None and role != u["role"]:
        if not me_admin:
            return "Rolni faqat administrator o'zgartiradi"
        if role not in db.ROLES:
            return "Noto'g'ri rol"
        req.c.execute("UPDATE users SET role=? WHERE id=?", (role, u["id"]))
        audit.log(req, "user.role", "user", u["id"], u["name"] or u["email"] or "", old=u["role"], new=role, bulk=bulk)
    if blocked is not None and bool(blocked) != bool(u["blocked"]):
        reason = (reason or "").strip()[:300]
        req.c.execute("UPDATE users SET blocked=?, block_reason=? WHERE id=?", (1 if blocked else 0, reason if blocked else "", u["id"]))
        if blocked:   # signed out everywhere (sessions are kept as history)
            req.c.execute("UPDATE sessions SET expires_at=? WHERE user_id=? AND expires_at > ?", (now(), u["id"], now()))
        audit.log(req, "user.block" if blocked else "user.unblock", "user", u["id"], u["name"] or u["email"] or "",
                  reason=reason, bulk=bulk)
    return None


@route("POST", r"/api/admin/users/(\d+)", role="staff")
def admin_update_user(req, uid):
    uid = int(uid)
    u = req.c.execute("SELECT * FROM users WHERE id=?", (uid,)).fetchone()
    if not u:
        fail("Foydalanuvchi topilmadi", 404)
    err = change_user(req, u, req.body.get("role"), req.body.get("blocked"), s(req.body.get("reason"), 300))
    if err:
        fail(err, 403)
    return user_json(req.c, req.c.execute("SELECT * FROM users WHERE id=?", (uid,)).fetchone())


@route("GET", r"/api/admin/users/(\d+)/card", role="staff")
def admin_user_card(req, uid):
    """everything about one user on one screen: profile, shop, activity, devices / IPs (and who else used them),
    complaints, and the admin log about them"""
    c = req.c
    u = c.execute("SELECT * FROM users WHERE id=?", (to_int(uid),)).fetchone()
    if not u:
        fail("Foydalanuvchi topilmadi", 404)
    uid = u["id"]
    one = lambda sql, *p: c.execute(sql, p).fetchone()[0]
    out = user_json(c, u)
    out.update(blockReason=u["block_reason"], lastLogin=u["last_login"])
    t = now()
    sessions = c.execute("""SELECT ip, ua, created_at, last_seen, expires_at FROM sessions WHERE user_id=?
                            ORDER BY COALESCE(last_seen, created_at) DESC LIMIT 20""", (uid,)).fetchall()
    out["sessions"] = [{"ip": x["ip"], "ua": x["ua"], "createdAt": x["created_at"], "lastSeen": x["last_seen"],
                        "active": x["expires_at"] > t} for x in sessions]
    ips = sorted({x["ip"] for x in c.execute("SELECT DISTINCT ip FROM sessions WHERE user_id=? AND ip != ''", (uid,))})
    same = []
    if ips:
        qs = ",".join("?" * len(ips))
        for r in c.execute(f"""SELECT u.id, u.name, u.email, u.role, u.blocked, GROUP_CONCAT(DISTINCT s.ip) AS ips
                               FROM sessions s JOIN users u ON u.id = s.user_id
                               WHERE s.ip IN ({qs}) AND s.user_id != ? GROUP BY u.id ORDER BY u.id DESC LIMIT 20""", (*ips, uid)):
            same.append({"id": r["id"], "name": r["name"], "email": r["email"], "role": r["role"],
                         "blocked": bool(r["blocked"]), "ips": r["ips"].split(",")})
    out["ips"], out["sameIp"] = ips, same
    shop = c.execute("SELECT * FROM shops WHERE owner_id=?", (uid,)).fetchone()
    sid = shop["id"] if shop else -1
    out["stats"] = {
        "videos": one("SELECT COUNT(*) FROM videos WHERE user_id=?", uid),
        "comments": one("SELECT COUNT(*) FROM comments WHERE user_id=?", uid),
        "chats": one("SELECT COUNT(*) FROM conversations WHERE user_id=?", uid),
        "reportsBy": one("SELECT COUNT(*) FROM reports WHERE reporter_id=?", uid),
    }
    if shop:
        out["shopInfo"] = {**shop_json(c, shop),
                           "items": one("SELECT COUNT(*) FROM items WHERE shop_id=?", sid),
                           "chats": one("SELECT COUNT(*) FROM conversations WHERE shop_id=?", sid),
                           "deals": one("SELECT COUNT(*) FROM crm_deals WHERE shop_id=?", sid),
                           "won": one("SELECT COUNT(*) FROM crm_deals WHERE shop_id=? AND stage='won'", sid)}
    out["videos"] = fetch_videos(c, ["v.user_id = ?"], (uid,), limit=6, public=False)
    # complaints about this person's messages (as a buyer or as the shop)
    rep = c.execute("""SELECT r.* FROM reports r JOIN conversations cv ON cv.id = r.conv_id
                       WHERE (cv.user_id = ? AND json_extract(r.snapshot, '$.sender') = 'user')
                          OR (cv.shop_id = ? AND json_extract(r.snapshot, '$.sender') = 'shop')
                       ORDER BY r.id DESC LIMIT 20""", (uid, sid)).fetchall()
    out["stats"]["reportsAgainst"] = len(rep)
    out["reports"] = [{"id": r["id"], "reason": r["reason"], "status": r["status"], "action": r["action"],
                       "text": (json.loads(r["snapshot"] or "{}").get("text") or "")[:200], "createdAt": r["created_at"]}
                      for r in rep]
    out["log"] = audit.entries(c, ["((target_type='user' AND target_id=?) OR (target_type='shop' AND target_id=?))"], (uid, sid), limit=30)
    if u["role"] in ("admin", "moderator") and req.user["role"] == "admin":
        out["actions"] = audit.entries(c, ["actor_id = ?"], (uid,), limit=20)   # what this staff member did
    return out


def bulk_ids(req):
    ids = req.body.get("ids")
    if not isinstance(ids, list) or not ids:
        fail("Hech narsa tanlanmagan")
    ids = list(dict.fromkeys(to_int(i) for i in ids[:500]))
    return [i for i in ids if i > 0]


@route("POST", r"/api/admin/users/bulk", role="staff")
def admin_bulk_users(req):
    """{ids, action: block | unblock | role, role} -> {done, skipped: [{id, name, error}]}"""
    action = req.body.get("action")
    if action not in ("block", "unblock", "role"):
        fail("Noto'g'ri amal")
    role = req.body.get("role") if action == "role" else None
    if action == "role" and role not in db.ROLES:
        fail("Noto'g'ri rol")
    done, skipped = 0, []
    for uid in bulk_ids(req):
        u = req.c.execute("SELECT * FROM users WHERE id=?", (uid,)).fetchone()
        if not u:
            continue
        err = change_user(req, u, role, {"block": True, "unblock": False}.get(action), s(req.body.get("reason"), 300), bulk=True)
        if err:
            skipped.append({"id": uid, "name": u["name"], "error": err})
        else:
            done += 1
    return {"done": done, "skipped": skipped}


@route("GET", r"/api/admin/shops", role="staff")
def admin_shops(req):
    rows = req.c.execute(
        """SELECT sh.*, u.name AS owner_name, u.email AS owner_email, u.tg_username AS owner_tg,
                  (SELECT COUNT(*) FROM items i WHERE i.shop_id = sh.id) AS items,
                  (SELECT COUNT(*) FROM orders o WHERE o.shop_id = sh.id) AS orders,
                  (SELECT COALESCE(SUM(total), 0) FROM orders o WHERE o.shop_id = sh.id AND o.status='delivered') AS revenue
           FROM shops sh JOIN users u ON u.id = sh.owner_id ORDER BY sh.id DESC""").fetchall()
    out = []
    for r in rows:
        j = shop_json(req.c, r)
        j.update(owner={"id": r["owner_id"], "name": r["owner_name"], "email": r["owner_email"], "tg": r["owner_tg"]},
                 items=r["items"], orders=r["orders"], revenue=r["revenue"])
        out.append(j)
    return out


@route("POST", r"/api/admin/shops/(\d+)", role="staff")
def admin_update_shop(req, sid):
    status = req.body.get("status")
    if status not in ("active", "blocked"):
        fail("Noto'g'ri holat")
    sh = req.c.execute("SELECT * FROM shops WHERE id=?", (int(sid),)).fetchone()
    if not sh:
        fail("Do'kon topilmadi", 404)
    if sh["status"] != status:
        req.c.execute("UPDATE shops SET status=? WHERE id=?", (status, sh["id"]))
        audit.log(req, "shop.block" if status == "blocked" else "shop.activate", "shop", sh["id"], sh["name"])
    return {"ok": True, "status": status}


@route("POST", r"/api/admin/shops/bulk", role="staff")
def admin_bulk_shops(req):
    """{ids, action: block | activate}"""
    status = {"block": "blocked", "activate": "active"}.get(req.body.get("action"))
    if not status:
        fail("Noto'g'ri amal")
    ids = bulk_ids(req)
    rows = req.c.execute(f"SELECT id, name FROM shops WHERE status != ? AND id IN ({','.join('?' * len(ids))})", (status, *ids)).fetchall()
    for sh in rows:
        req.c.execute("UPDATE shops SET status=? WHERE id=?", (status, sh["id"]))
        audit.log(req, "shop.block" if status == "blocked" else "shop.activate", "shop", sh["id"], sh["name"], bulk=True)
    return {"done": len(rows), "skipped": []}


@route("GET", r"/api/admin/videos", role="staff")
def admin_videos(req):
    return fetch_videos(req.c, limit=500, public=False)


@route("PUT", r"/api/admin/videos/(\d+)", role="staff")
def admin_edit_video(req, vid):
    """moderator edit: title, description, author, category, hidden"""
    v = req.c.execute("SELECT * FROM videos WHERE id=?", (to_int(vid),)).fetchone()
    if not v:
        fail("Video topilmadi", 404)
    d = req.body
    title = s(d.get("title"), 120) if "title" in d else v["title"]
    if len(title) < 3:
        fail("Video sarlavhasini kiriting")
    if "category" in d and s(d.get("category"), 40) not in catalog.keys():
        fail("Noto'g'ri kategoriya")
    category, subcategory = catalog.clean(d) if "category" in d else (v["category"], v["subcategory"])
    new = {"title": title, "description": s(d.get("description"), 1000) if "description" in d else v["description"],
           "author": s(d.get("author"), 60) if "author" in d else v["author"], "category": category,
           "subcategory": subcategory, "hidden": (1 if d.get("hidden") else 0) if "hidden" in d else v["hidden"]}
    req.c.execute("UPDATE videos SET title=?, description=?, author=?, category=?, subcategory=?, hidden=? WHERE id=?",
                  (*new.values(), v["id"]))
    changes = {k: [v[k], val] for k, val in new.items() if v[k] != val}
    if changes:
        audit.log(req, "video.edit", "video", v["id"], title, changes=changes)
    return fetch_videos(req.c, ["v.id = ?"], (v["id"],), limit=1, public=False)[0]


@route("POST", r"/api/admin/videos/bulk", role="staff")
def admin_bulk_videos(req):
    """{ids, action: hide | show | delete | category, category}"""
    action = req.body.get("action")
    ids = bulk_ids(req)
    qs = ",".join("?" * len(ids))
    for r in req.c.execute(f"SELECT id, title FROM videos WHERE id IN ({qs})", ids).fetchall():
        if action in ("hide", "show", "delete", "category"):
            audit.log(req, "video." + action, "video", r["id"], r["title"], bulk=True,
                      **({"category": req.body.get("category")} if action == "category" else {}))
    if action in ("hide", "show"):
        n = req.c.execute(f"UPDATE videos SET hidden=? WHERE id IN ({qs})", (1 if action == "hide" else 0, *ids)).rowcount
    elif action == "category":
        cat = s(req.body.get("category"), 40)
        if cat not in catalog.keys():
            fail("Noto'g'ri kategoriya")
        n = req.c.execute(f"UPDATE videos SET category=?, subcategory='' WHERE id IN ({qs})", (cat, *ids)).rowcount
    elif action == "delete":
        files = _own_files(req.c, ids)
        n = req.c.execute(f"DELETE FROM videos WHERE id IN ({qs})", ids).rowcount
        req.c.commit()
        _forget(files)
    else:
        fail("Noto'g'ri amal")
    return {"done": n, "skipped": []}


@route("GET", r"/api/admin/orders", role="admin")
def admin_orders(req):
    status = req.q("status")
    where, params = "", []
    if status in db.ORDER_STATUSES:
        where, params = "WHERE status=?", [status]
    if req.q("id").isdigit():   # one order (Ctrl+K search)
        where, params = "WHERE id=?", [int(req.q("id"))]
    rows = req.c.execute(f"SELECT * FROM orders {where} ORDER BY id DESC LIMIT 300", params).fetchall()
    return [order_json(req.c, o, with_user=True) for o in rows]


@route("POST", r"/api/admin/orders/(\d+)/status", role="admin")
def admin_order_status(req, oid):
    o = req.c.execute("SELECT * FROM orders WHERE id=?", (int(oid),)).fetchone()
    if not o:
        fail("Buyurtma topilmadi", 404)
    st = s(req.body.get("status"), 20)
    out = set_order_status(req, o, st, "admin")
    audit.log(req, "order.status", "order", o["id"], f"#{o['id']}", old=o["status"], new=st)
    return out


import chat  # noqa: E402  (at the end: chat.py imports this module)
