"""Analitika: kunlik grafiklar va savdo voronkasi (Admin panel → Statistika).

Ko'p raqamlar mavjud jadvallardan olinadi (foydalanuvchilar, buyurtmalar, kelishuvlar, chatlar — created_at bo'yicha).
Jadvalda kun bo'yicha izi qolmaydigan hodisalar — video ko'rish, mahsulot sahifasini ochish, savatga qo'shish —
daily_stats jadvalida kunlik hisoblagich sifatida yig'iladi. Kim ko'rgani yozilmaydi, faqat son.
Kunlar O'zbekiston vaqti bo'yicha (UTC+5).
"""

import time

import api
import db
from web import fail, route, to_int

TZ = 5 * 3600
EVENTS = ("video_view", "item_view", "cart_add")
PERIODS = (7, 30, 90)

SCHEMA = """
CREATE TABLE IF NOT EXISTS daily_stats (
    day TEXT NOT NULL,                      -- YYYY-MM-DD, Tashkent time
    metric TEXT NOT NULL,                   -- video_view | item_view | cart_add
    shop_id INTEGER NOT NULL DEFAULT 0,     -- 0: not tied to a shop
    n INTEGER NOT NULL DEFAULT 0,
    PRIMARY KEY (day, metric, shop_id)
);
"""


def init():
    c = db.connect()
    try:
        c.executescript(SCHEMA)
        c.commit()
    finally:
        c.close()


def day_of(ts):
    return time.strftime("%Y-%m-%d", time.gmtime(ts + TZ))


def bump(c, metric, shop_id=0, n=1):
    c.execute("""INSERT INTO daily_stats (day, metric, shop_id, n) VALUES (?,?,?,?)
                 ON CONFLICT(day, metric, shop_id) DO UPDATE SET n = n + excluded.n""",
              (day_of(api.now()), metric, shop_id or 0, n))


@route("POST", r"/api/track")
def track(req):
    """events the server does not see otherwise (the cart lives in the browser): {event, itemId}"""
    if req.body.get("event") != "cart_add":
        fail("Noma'lum hodisa")
    it = req.c.execute("SELECT shop_id FROM items WHERE id=?", (to_int(req.body.get("itemId")),)).fetchone()
    if it:
        bump(req.c, "cart_add", it["shop_id"])
    return {"ok": True}


# ================================================================ admin analytics
def days_list(n):
    today = api.now()
    return [day_of(today - (n - 1 - i) * 86400) for i in range(n)]


def by_day(c, sql, params, days):
    """sql returns (day, value) rows -> a list aligned with days"""
    got = {r[0]: r[1] or 0 for r in c.execute(sql, params)}
    return [got.get(d, 0) for d in days]


DAY = "date(created_at, 'unixepoch', '+5 hours')"


def series(c, days, shop_id=None):
    first, last = days[0], days[-1]
    rng = (first, last)
    shop = " AND shop_id=?" if shop_id else ""
    sp = (shop_id,) if shop_id else ()

    def table(sql_from, value="COUNT(*)", where=""):
        return by_day(c, f"SELECT {DAY} AS d, {value} FROM {sql_from} WHERE {DAY} BETWEEN ? AND ? {where}{shop} GROUP BY d",
                      (*rng, *sp), days)

    def events(metric):
        return by_day(c, f"SELECT day, SUM(n) FROM daily_stats WHERE metric=? AND day BETWEEN ? AND ?{shop} GROUP BY day",
                      (metric, *rng, *sp), days)

    out = {
        "videoViews": events("video_view"), "itemViews": events("item_view"), "cartAdds": events("cart_add"),
        "chats": table("conversations"),
        "videos": table("videos"), "items": table("items"),
    }
    if api.CHECKOUT:
        out["orders"] = table("orders", where="AND status != 'cancelled'")
        out["revenue"] = table("orders", "SUM(total)", "AND status != 'cancelled'")
        out["delivered"] = table("orders", where="AND status = 'delivered'")
    else:
        out["orders"] = table("crm_deals")
        out["revenue"] = table("crm_deals", "SUM(total)", "AND stage = 'won'")
        out["delivered"] = table("crm_deals", where="AND stage = 'won'")
    if not shop_id:
        out["users"] = by_day(c, f"SELECT {DAY} AS d, COUNT(*) FROM users WHERE {DAY} BETWEEN ? AND ? GROUP BY d", rng, days)
        out["shops"] = by_day(c, f"SELECT {DAY} AS d, COUNT(*) FROM shops WHERE {DAY} BETWEEN ? AND ? GROUP BY d", rng, days)
    return out


def funnel(s):
    t = {k: sum(v) for k, v in s.items()}
    if api.CHECKOUT:
        steps = [("videoViews", "Video ko'rishlar"), ("itemViews", "Mahsulot ochildi"), ("cartAdds", "Savatga qo'shildi"),
                 ("orders", "Buyurtma berildi"), ("delivered", "Yetkazildi")]
    else:
        steps = [("videoViews", "Video ko'rishlar"), ("itemViews", "Mahsulot ochildi"), ("chats", "Sotuvchiga yozildi"),
                 ("orders", "Kelishuv ochildi"), ("delivered", "Sotildi")]
    return [{"key": k, "label": l, "n": t.get(k, 0)} for k, l in steps]


def top_shops(c, first, last):
    rows = c.execute(f"""SELECT s.id, s.slug, s.name, s.logo, s.verified,
            (SELECT COALESCE(SUM(n), 0) FROM daily_stats d WHERE d.shop_id = s.id AND d.metric='video_view' AND d.day BETWEEN ? AND ?) AS views,
            (SELECT COALESCE(SUM(n), 0) FROM daily_stats d WHERE d.shop_id = s.id AND d.metric='item_view' AND d.day BETWEEN ? AND ?) AS item_views,
            {"(SELECT COUNT(*) FROM orders o WHERE o.shop_id = s.id AND o.status != 'cancelled' AND date(o.created_at, 'unixepoch', '+5 hours') BETWEEN ? AND ?)"
             if api.CHECKOUT else
             "(SELECT COUNT(*) FROM crm_deals o WHERE o.shop_id = s.id AND date(o.created_at, 'unixepoch', '+5 hours') BETWEEN ? AND ?)"} AS orders,
            {"(SELECT COALESCE(SUM(total), 0) FROM orders o WHERE o.shop_id = s.id AND o.status != 'cancelled' AND date(o.created_at, 'unixepoch', '+5 hours') BETWEEN ? AND ?)"
             if api.CHECKOUT else
             "(SELECT COALESCE(SUM(total), 0) FROM crm_deals o WHERE o.shop_id = s.id AND o.stage = 'won' AND date(o.created_at, 'unixepoch', '+5 hours') BETWEEN ? AND ?)"} AS revenue
        FROM shops s ORDER BY revenue DESC, orders DESC, views DESC LIMIT 10""", (first, last) * 4).fetchall()
    return [{"id": r["id"], "slug": r["slug"], "name": r["name"], "logo": r["logo"], "verified": bool(r["verified"]),
             "views": r["views"], "itemViews": r["item_views"], "orders": r["orders"], "revenue": r["revenue"]}
            for r in rows if r["views"] or r["orders"] or r["item_views"]]


@route("GET", r"/api/admin/analytics", role="admin")
def admin_analytics(req):
    n = to_int(req.q("days"), 30)
    n = n if n in PERIODS else 30
    days = days_list(n)
    prev_days = days_list(2 * n)[:n]   # the period before, for the change in %
    cur = series(req.c, days)
    prev = series(req.c, prev_days)
    return {"days": days, "checkout": api.CHECKOUT, "series": cur,
            "totals": {k: sum(v) for k, v in cur.items()}, "prev": {k: sum(v) for k, v in prev.items()},
            "funnel": funnel(cur), "topShops": top_shops(req.c, days[0], days[-1])}


init()
