"""Admin panel qo'shimchalari: barcha do'konlar mahsulotlari ro'yxati, umumiy qidiruv (Ctrl+K)
va statistikadagi «Bugun» bloki (bugun / kecha solishtirish).
"""

import json

import api
import db
import moderation
from web import fail, route, s, to_int

TZ = 5 * 3600   # Tashkent
PAGE = 100


def day_start(t):
    return t - (t + TZ) % 86400


# ================================================================ products of every shop
ITEM_STATUS = {
    "approved": "i.moderation = 'approved' AND i.active = 1",
    "pending": "i.moderation = 'pending'",
    "rejected": "i.moderation = 'rejected'",
    "inactive": "i.active = 0",
    "nostock": "i.stock <= 0 AND i.moderation = 'approved'",
}
ITEM_SORT = {"new": "i.id DESC", "price": "i.price DESC", "cheap": "i.price ASC", "stock": "i.stock ASC, i.id DESC"}


@route("GET", r"/api/admin/items", role="staff")
def admin_items(req):
    where, params = [], []
    q = db.norm(req.q("q"))[:80]
    for w in q.split()[:6]:
        where.append("(instr(norm(i.title), ?) OR instr(norm(i.title_ru), ?) OR instr(norm(i.sku), ?) OR instr(norm(s.name), ?))")
        params += [w] * 4
    if req.q("status") in ITEM_STATUS:
        where.append(ITEM_STATUS[req.q("status")])
    if req.q("shop").isdigit():
        where.append("i.shop_id = ?")
        params.append(int(req.q("shop")))
    w = ("WHERE " + " AND ".join(where)) if where else ""
    total = req.c.execute(f"SELECT COUNT(*) FROM items i JOIN shops s ON s.id = i.shop_id {w}", params).fetchone()[0]
    rows = req.c.execute(
        f"""SELECT i.*, s.name AS s_name, s.slug AS s_slug, s.logo AS s_logo, s.status AS s_status,
                   (SELECT COUNT(*) FROM products p WHERE p.item_id = i.id) AS in_videos,
                   COALESCE((SELECT SUM(oi.qty) FROM order_items oi WHERE oi.item_id = i.id), 0) AS sold
            FROM items i JOIN shops s ON s.id = i.shop_id {w}
            ORDER BY {ITEM_SORT.get(req.q('sort'), ITEM_SORT['new'])} LIMIT ? OFFSET ?""",
        (*params, PAGE, to_int(req.q("offset"), 0, 0))).fetchall()
    out = []
    for r in rows:
        imgs = json.loads(r["images"] or "[]")
        out.append({"id": r["id"], "title": r["title"], "titleRu": r["title_ru"], "sku": r["sku"], "price": r["price"],
                    "oldPrice": r["old_price"], "stock": r["stock"], "image": imgs[0] if imgs else "",
                    "active": bool(r["active"]), "moderation": r["moderation"], "modReason": r["mod_reason"],
                    "createdAt": r["created_at"], "inVideos": r["in_videos"], "sold": r["sold"],
                    "shop": {"id": r["shop_id"], "name": r["s_name"], "slug": r["s_slug"], "logo": r["s_logo"],
                             "status": r["s_status"]}})
    shops = [{"id": r["id"], "name": r["name"]} for r in req.c.execute(
        "SELECT id, name FROM shops WHERE id IN (SELECT DISTINCT shop_id FROM items) ORDER BY name")]
    return {"items": out, "total": total, "shops": shops, "page": PAGE}


@route("POST", r"/api/admin/items/bulk", role="staff")
def admin_items_bulk(req):
    """{ids, action: approve | reject, reason} — through the moderation rules (the seller is notified)"""
    action = req.body.get("action")
    if action not in ("approve", "reject"):
        fail("Noto'g'ri amal")
    reason = s(req.body.get("reason"), 300)
    if action == "reject" and not reason:
        fail("Sababini yozing")
    ids = [to_int(i) for i in (req.body.get("ids") or [])[:200] if to_int(i) > 0]
    if not ids:
        fail("Hech narsa tanlanmagan")
    done, skipped = 0, []
    for rid in ids:
        err = moderation.apply_decision(req, "item", rid, action, reason)
        if err:
            skipped.append({"id": rid, "error": err})
        else:
            done += 1
    return {"done": done, "skipped": skipped}


# ================================================================ one search box for everything (Ctrl+K)
@route("GET", r"/api/admin/search", role="staff")
def admin_search(req):
    raw = req.q("q").strip()[:80]
    q = db.norm(raw)
    empty = {"users": [], "shops": [], "items": [], "videos": [], "orders": []}
    if not q:
        return empty
    ws = q.split()[:5]
    digits = "".join(ch for ch in raw if ch.isdigit())
    num = int(raw.lstrip("#")) if raw.lstrip("#").isdigit() and len(raw.lstrip("#")) < 10 else None

    def match(cols):
        """every word in one of the columns"""
        part = "(" + " OR ".join(f"instr(norm(COALESCE({c}, '')), ?)" for c in cols) + ")"
        return " AND ".join([part] * len(ws)), [w for w in ws for _ in cols]

    out = dict(empty)
    sql, p = match(["u.name", "u.email", "u.tg_username"])
    extra, ep = "", []
    if len(digits) >= 4:
        extra, ep = " OR replace(replace(replace(u.phone, ' ', ''), '-', ''), '+', '') LIKE ?", [f"%{digits}%"]
    if num:
        extra, ep = extra + " OR u.id = ?", ep + [num]
    out["users"] = [{"id": r["id"], "name": r["name"] or r["email"] or "", "email": r["email"] or "",
                     "phone": r["phone"] or "", "role": r["role"], "avatar": r["avatar"], "blocked": bool(r["blocked"])}
                    for r in req.c.execute(f"SELECT * FROM users u WHERE ({sql}){extra} ORDER BY u.id DESC LIMIT 5", p + ep)]
    sql, p = match(["sh.name", "sh.slug"])
    extra, ep = "", []
    if len(digits) >= 4:
        extra, ep = " OR replace(replace(replace(sh.phone, ' ', ''), '-', ''), '+', '') LIKE ?", [f"%{digits}%"]
    out["shops"] = [{"id": r["id"], "name": r["name"], "slug": r["slug"], "logo": r["logo"], "status": r["status"]}
                    for r in req.c.execute(f"SELECT * FROM shops sh WHERE ({sql}){extra} ORDER BY sh.id DESC LIMIT 5", p + ep)]
    sql, p = match(["i.title", "i.title_ru", "i.sku"])
    out["items"] = [{"id": r["id"], "title": r["title"], "sku": r["sku"], "price": r["price"], "shop": r["s_name"],
                     "image": (json.loads(r["images"] or "[]") or [""])[0]}
                    for r in req.c.execute(f"""SELECT i.*, s.name AS s_name FROM items i JOIN shops s ON s.id = i.shop_id
                                               WHERE ({sql}) OR i.id = ? ORDER BY i.id DESC LIMIT 5""", p + [num or -1])]
    sql, p = match(["v.title", "v.author"])
    out["videos"] = [{"id": r["id"], "title": r["title"], "shop": r["s_name"] or r["author"]}
                     for r in req.c.execute(f"""SELECT v.*, s.name AS s_name FROM videos v LEFT JOIN shops s ON s.id = v.shop_id
                                                WHERE ({sql}) OR v.id = ? ORDER BY v.id DESC LIMIT 5""", p + [num or -1])]
    if req.user["role"] == "admin":
        cond, op = [], []
        if num:
            cond.append("o.id = ?")
            op.append(num)
        if len(digits) >= 4:
            cond.append("replace(replace(replace(o.phone, ' ', ''), '-', ''), '+', '') LIKE ?")
            op.append(f"%{digits}%")
        sql, p = match(["o.customer_name"])
        cond.append(f"({sql})")
        op += p
        out["orders"] = [{"id": r["id"], "customer": r["customer_name"], "phone": r["phone"], "total": r["total"],
                          "status": r["status"], "shop": r["s_name"], "createdAt": r["created_at"]}
                         for r in req.c.execute(f"""SELECT o.*, s.name AS s_name FROM orders o JOIN shops s ON s.id = o.shop_id
                                                    WHERE {' OR '.join(cond)} ORDER BY o.id DESC LIMIT 5""", op)]
    return out


# ================================================================ «Bugun»: today against yesterday
@route("GET", r"/api/admin/today", role="staff")
def admin_today(req):
    t0 = day_start(api.now())
    one = lambda sql, *p: req.c.execute(sql, p).fetchone()[0]

    def period(a, b):
        return {
            "users": one("SELECT COUNT(*) FROM users WHERE created_at >= ? AND created_at < ?", a, b),
            "shops": one("SELECT COUNT(*) FROM shops WHERE created_at >= ? AND created_at < ?", a, b),
            "videos": one("SELECT COUNT(*) FROM videos WHERE created_at >= ? AND created_at < ?", a, b),
            "items": one("SELECT COUNT(*) FROM items WHERE created_at >= ? AND created_at < ?", a, b),
            "orders": one("SELECT COUNT(*) FROM orders WHERE created_at >= ? AND created_at < ?", a, b),
            "revenue": one("SELECT COALESCE(SUM(total), 0) FROM orders WHERE created_at >= ? AND created_at < ? AND status <> 'cancelled'", a, b),
        }

    todo = {
        "moderation": one("SELECT (SELECT COUNT(*) FROM videos WHERE moderation='pending') + (SELECT COUNT(*) FROM items WHERE moderation='pending')"),
        "complaints": one("SELECT COUNT(*) FROM (SELECT 1 FROM listing_reports WHERE status='new' GROUP BY target_type, target_id)"),
        "reports": one("SELECT COUNT(*) FROM reports WHERE status='new'"),
        "verify": one("SELECT COUNT(*) FROM shops WHERE verify_status='pending'"),
        "ordersNew": one("SELECT COUNT(*) FROM orders WHERE status='new'") if req.user["role"] == "admin" else 0,
        "oldOrders": one("SELECT COUNT(*) FROM orders WHERE status='new' AND created_at < ?", api.now() - 86400)
                     if req.user["role"] == "admin" else 0,
    }
    return {"today": period(t0, t0 + 86400), "yesterday": period(t0 - 86400, t0), "todo": todo}
