"""Sotuvchi CRM'i: mijozlar va kelishuvlar (voronka).

Sayt savdoda tomon emas: sotuvchi o'z mijozlari va kelishuvlarini shu yerda yuritadi.
  lid        — xaridor chatda yozsa yoki «Qo'ng'iroq qilish» / «Telegram» tugmasini bossa,
               avtomatik mijoz + "Yangi" bosqichidagi kelishuv paydo bo'ladi
  kelishuv   — mahsulotlar, narx, yetkazish sanasi; bosqichdan bosqichga o'tadi
  mijoz      — ism, telefon, manzil, izoh, teglar, barcha kelishuvlari
"""

import json

import api
import db
from web import fail, route, s, to_int

STAGES = [("new", "Yangi"), ("talking", "Gaplashilmoqda"), ("agreed", "Kelishildi"),
          ("shipping", "Yetkazilmoqda"), ("won", "Sotildi"), ("lost", "Bekor qilindi")]
STAGE_KEYS = [k for k, _ in STAGES]
CLOSED = ("won", "lost")
SOURCES = {"chat": "Chat", "call": "Qo'ng'iroq", "telegram": "Telegram", "manual": "Qo'lda"}
MAX_ITEMS = 30

SCHEMA = """
CREATE TABLE IF NOT EXISTS crm_clients (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    shop_id INTEGER NOT NULL REFERENCES shops(id) ON DELETE CASCADE,
    user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,   -- site user (lead), NULL = added by hand
    name TEXT NOT NULL DEFAULT '',
    phone TEXT NOT NULL DEFAULT '',
    address TEXT NOT NULL DEFAULT '',
    note TEXT NOT NULL DEFAULT '',
    tags TEXT NOT NULL DEFAULT '',          -- comma separated
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL,
    UNIQUE (shop_id, user_id)
);
CREATE TABLE IF NOT EXISTS crm_deals (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    shop_id INTEGER NOT NULL REFERENCES shops(id) ON DELETE CASCADE,
    client_id INTEGER NOT NULL REFERENCES crm_clients(id) ON DELETE CASCADE,
    stage TEXT NOT NULL DEFAULT 'new',
    items TEXT NOT NULL DEFAULT '[]',       -- [{itemId, title, qty, price, image}]
    total INTEGER NOT NULL DEFAULT 0,
    delivery_date TEXT NOT NULL DEFAULT '',
    note TEXT NOT NULL DEFAULT '',
    source TEXT NOT NULL DEFAULT 'manual',  -- chat | call | telegram | manual
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL,
    closed_at INTEGER
);
CREATE INDEX IF NOT EXISTS idx_crm_clients_shop ON crm_clients(shop_id, updated_at);
CREATE INDEX IF NOT EXISTS idx_crm_deals_shop ON crm_deals(shop_id, stage);
CREATE INDEX IF NOT EXISTS idx_crm_deals_client ON crm_deals(client_id);
"""


def init():
    c = db.connect()
    try:
        c.executescript(SCHEMA)
        c.commit()
    finally:
        c.close()


init()


# ================================================================ helpers
def item_line(c, shop_id, item_id, qty=1):
    it = c.execute("SELECT id, title, price, images FROM items WHERE id=? AND shop_id=?", (item_id, shop_id)).fetchone()
    if not it:
        return None
    imgs = json.loads(it["images"] or "[]")
    return {"itemId": it["id"], "title": it["title"], "qty": qty, "price": it["price"], "image": imgs[0] if imgs else ""}


def lead(c, shop_id, user_id, source, item_id=None):
    """a buyer got in touch -> client card + an open deal (one open deal per client is enough)"""
    t = api.now()
    cl = c.execute("SELECT * FROM crm_clients WHERE shop_id=? AND user_id=?", (shop_id, user_id)).fetchone()
    if not cl:
        u = c.execute("SELECT name, phone FROM users WHERE id=?", (user_id,)).fetchone()
        if not u:
            return
        cid = c.execute("""INSERT INTO crm_clients (shop_id, user_id, name, phone, created_at, updated_at)
                           VALUES (?,?,?,?,?,?)""", (shop_id, user_id, u["name"], u["phone"], t, t)).lastrowid
    else:
        cid = cl["id"]
        c.execute("UPDATE crm_clients SET updated_at=? WHERE id=?", (t, cid))
    deal = c.execute(f"SELECT * FROM crm_deals WHERE client_id=? AND stage NOT IN {CLOSED} ORDER BY id DESC LIMIT 1",
                     (cid,)).fetchone()
    line = item_line(c, shop_id, item_id) if item_id else None
    if deal:
        items = json.loads(deal["items"])
        if line and not any(i.get("itemId") == line["itemId"] for i in items) and len(items) < MAX_ITEMS:
            items.append(line)
            c.execute("UPDATE crm_deals SET items=?, total=?, updated_at=? WHERE id=?",
                      (json.dumps(items, ensure_ascii=False), total_of(items), t, deal["id"]))
        else:
            c.execute("UPDATE crm_deals SET updated_at=? WHERE id=?", (t, deal["id"]))
        return
    items = [line] if line else []
    c.execute("""INSERT INTO crm_deals (shop_id, client_id, stage, items, total, source, created_at, updated_at)
                 VALUES (?,?,?,?,?,?,?,?)""",
              (shop_id, cid, "new", json.dumps(items, ensure_ascii=False), total_of(items), source, t, t))


def total_of(items):
    return sum(i["qty"] * i["price"] for i in items)


def conv_id(c, shop_id, user_id):
    if not user_id:
        return None
    r = c.execute("SELECT id FROM conversations WHERE shop_id=? AND user_id=?", (shop_id, user_id)).fetchone()
    return r["id"] if r else None


def client_json(c, r, full=False):
    out = {"id": r["id"], "name": r["name"], "phone": r["phone"], "address": r["address"], "note": r["note"],
           "tags": [t for t in r["tags"].split(",") if t], "createdAt": r["created_at"], "updatedAt": r["updated_at"],
           "fromSite": bool(r["user_id"]), "convId": conv_id(c, r["shop_id"], r["user_id"])}
    st = c.execute("""SELECT COUNT(*) AS n, COALESCE(SUM(CASE WHEN stage='won' THEN total END), 0) AS won,
                             SUM(CASE WHEN stage NOT IN ('won','lost') THEN 1 ELSE 0 END) AS open
                      FROM crm_deals WHERE client_id=?""", (r["id"],)).fetchone()
    out.update(deals=st["n"], wonTotal=st["won"], openDeals=st["open"] or 0)
    if full:
        out["dealList"] = [deal_json(c, d, r) for d in
                           c.execute("SELECT * FROM crm_deals WHERE client_id=? ORDER BY id DESC", (r["id"],))]
    return out


def deal_json(c, d, client=None):
    client = client or c.execute("SELECT * FROM crm_clients WHERE id=?", (d["client_id"],)).fetchone()
    return {"id": d["id"], "stage": d["stage"], "items": json.loads(d["items"]), "total": d["total"],
            "deliveryDate": d["delivery_date"], "note": d["note"], "source": d["source"],
            "createdAt": d["created_at"], "updatedAt": d["updated_at"], "closedAt": d["closed_at"],
            "client": {"id": client["id"], "name": client["name"], "phone": client["phone"],
                       "convId": conv_id(c, client["shop_id"], client["user_id"])}}


def own_client(req, cid):
    r = req.c.execute("SELECT * FROM crm_clients WHERE id=? AND shop_id=?", (to_int(cid), req.shop["id"])).fetchone()
    if not r:
        fail("Mijoz topilmadi", 404)
    return r


def own_deal(req, did):
    r = req.c.execute("SELECT * FROM crm_deals WHERE id=? AND shop_id=?", (to_int(did), req.shop["id"])).fetchone()
    if not r:
        fail("Kelishuv topilmadi", 404)
    return r


def clean_items(req, raw):
    if not isinstance(raw, list):
        fail("Mahsulotlar ro'yxati noto'g'ri")
    if len(raw) > MAX_ITEMS:
        fail(f"Bitta kelishuvda {MAX_ITEMS} tadan ko'p mahsulot bo'lmaydi")
    out = []
    for x in raw:
        if not isinstance(x, dict):
            continue
        qty = max(1, min(9999, to_int(x.get("qty")) or 1))
        line = item_line(req.c, req.shop["id"], to_int(x.get("itemId")), qty) if x.get("itemId") else None
        title = s(x.get("title"), 120) or (line["title"] if line else "")
        if not title:
            fail("Mahsulot nomini kiriting")
        price = to_int(str(x.get("price", "")).replace(" ", ""), None)
        if price is None:
            price = line["price"] if line else 0
        if price < 0 or price > 10 ** 11:
            fail("Narx noto'g'ri")
        out.append({"itemId": line["itemId"] if line else None, "title": title, "qty": qty, "price": price,
                    "image": line["image"] if line else ""})
    return out


def client_fields(req, d, row=None):
    name = s(d.get("name"), 80) if "name" in d else (row["name"] if row else "")
    if not name:
        fail("Mijoz ismini kiriting")
    phone = row["phone"] if row and "phone" not in d else ""
    if "phone" in d and str(d.get("phone") or "").strip():
        phone = api.norm_phone(d.get("phone"))
        if not phone:
            fail("Telefon raqami noto'g'ri. Masalan: +998 90 123 45 67")
    tags = row["tags"] if row and "tags" not in d else ",".join(
        dict.fromkeys(t.strip()[:24] for t in (d.get("tags") or []) if isinstance(t, str) and t.strip()))
    pick = lambda k, n: s(d.get(k), n) if k in d else (row[k] if row else "")
    return name, phone, pick("address", 200), pick("note", 2000), tags


# ================================================================ routes: buyer side
@route("POST", r"/api/crm/contact", role="user")
def contact(req):
    """buyer pressed "Call" / "Telegram" on a shop or product -> lead in the shop's CRM"""
    kind = req.body.get("kind")
    if kind not in ("call", "telegram"):
        fail("Noto'g'ri amal")
    sh = req.c.execute("SELECT id, owner_id FROM shops WHERE id=? AND status='active'",
                       (to_int(req.body.get("shopId")),)).fetchone()
    if not sh:
        fail("Do'kon topilmadi", 404)
    if sh["owner_id"] != req.user["id"]:
        lead(req.c, sh["id"], req.user["id"], kind, to_int(req.body.get("itemId")))
    return {"ok": True}


# ================================================================ routes: seller
@route("GET", r"/api/crm/board", role="seller")
def board(req):
    """open deals + closed ones of the last 30 days"""
    rows = req.c.execute(f"""SELECT * FROM crm_deals WHERE shop_id=?
                             AND (stage NOT IN {CLOSED} OR updated_at > ?) ORDER BY updated_at DESC LIMIT 1000""",
                         (req.shop["id"], api.now() - 30 * 86400)).fetchall()
    clients = {}
    out = []
    for d in rows:
        if d["client_id"] not in clients:
            clients[d["client_id"]] = req.c.execute("SELECT * FROM crm_clients WHERE id=?", (d["client_id"],)).fetchone()
        out.append(deal_json(req.c, d, clients[d["client_id"]]))
    return {"stages": [{"key": k, "label": l} for k, l in STAGES], "sources": SOURCES, "deals": out}


@route("GET", r"/api/crm/stats", role="seller")
def stats(req):
    sid = req.shop["id"]
    one = lambda sql, *p: req.c.execute(sql, (sid, *p)).fetchone()[0]
    month = api.now() - 30 * 86400
    return {
        "leadsNew": one("SELECT COUNT(*) FROM crm_deals WHERE shop_id=? AND stage='new'"),
        "open": one(f"SELECT COUNT(*) FROM crm_deals WHERE shop_id=? AND stage NOT IN {CLOSED}"),
        "won30": one("SELECT COUNT(*) FROM crm_deals WHERE shop_id=? AND stage='won' AND closed_at > ?", month),
        "revenue30": one("SELECT COALESCE(SUM(total), 0) FROM crm_deals WHERE shop_id=? AND stage='won' AND closed_at > ?", month),
        "clients": one("SELECT COUNT(*) FROM crm_clients WHERE shop_id=?"),
        "leads30": one("SELECT COUNT(*) FROM crm_deals WHERE shop_id=? AND created_at > ?", month),
    }


@route("POST", r"/api/crm/deals", role="seller")
def create_deal(req):
    d = req.body
    t = api.now()
    if d.get("clientId"):
        cl = own_client(req, d["clientId"])
    else:
        name, phone, address, note, tags = client_fields(req, d.get("client") or {})
        cid = req.c.execute("""INSERT INTO crm_clients (shop_id, name, phone, address, note, tags, created_at, updated_at)
                               VALUES (?,?,?,?,?,?,?,?)""", (req.shop["id"], name, phone, address, note, tags, t, t)).lastrowid
        cl = req.c.execute("SELECT * FROM crm_clients WHERE id=?", (cid,)).fetchone()
    stage = d.get("stage") or "new"
    if stage not in STAGE_KEYS:
        fail("Noto'g'ri bosqich")
    items = clean_items(req, d.get("items") or [])
    did = req.c.execute("""INSERT INTO crm_deals (shop_id, client_id, stage, items, total, delivery_date, note, source,
                                                  created_at, updated_at, closed_at) VALUES (?,?,?,?,?,?,?,?,?,?,?)""",
                        (req.shop["id"], cl["id"], stage, json.dumps(items, ensure_ascii=False), total_of(items),
                         s(d.get("deliveryDate"), 10), s(d.get("note"), 2000), "manual", t, t,
                         t if stage in CLOSED else None)).lastrowid
    req.c.execute("UPDATE crm_clients SET updated_at=? WHERE id=?", (t, cl["id"]))
    return deal_json(req.c, req.c.execute("SELECT * FROM crm_deals WHERE id=?", (did,)).fetchone())


@route("PUT", r"/api/crm/deals/(\d+)", role="seller")
def update_deal(req, did):
    deal = own_deal(req, did)
    d = req.body
    t = api.now()
    stage = d.get("stage", deal["stage"])
    if stage not in STAGE_KEYS:
        fail("Noto'g'ri bosqich")
    items = clean_items(req, d["items"]) if "items" in d else json.loads(deal["items"])
    closed = deal["closed_at"]
    if stage in CLOSED and deal["stage"] not in CLOSED:
        closed = t
    elif stage not in CLOSED:
        closed = None
    req.c.execute("""UPDATE crm_deals SET stage=?, items=?, total=?, delivery_date=?, note=?, updated_at=?, closed_at=?
                     WHERE id=?""",
                  (stage, json.dumps(items, ensure_ascii=False), total_of(items),
                   s(d.get("deliveryDate"), 10) if "deliveryDate" in d else deal["delivery_date"],
                   s(d.get("note"), 2000) if "note" in d else deal["note"], t, closed, deal["id"]))
    req.c.execute("UPDATE crm_clients SET updated_at=? WHERE id=?", (t, deal["client_id"]))
    return deal_json(req.c, req.c.execute("SELECT * FROM crm_deals WHERE id=?", (deal["id"],)).fetchone())


@route("DELETE", r"/api/crm/deals/(\d+)", role="seller")
def delete_deal(req, did):
    deal = own_deal(req, did)
    req.c.execute("DELETE FROM crm_deals WHERE id=?", (deal["id"],))
    return {"ok": True}


@route("GET", r"/api/crm/clients", role="seller")
def list_clients(req):
    q = req.q("q").strip()[:60]
    where, params = "WHERE shop_id=?", [req.shop["id"]]
    if q:
        digits = "".join(ch for ch in q if ch.isdigit())
        where += " AND (name LIKE ? OR tags LIKE ? OR address LIKE ?" + (" OR REPLACE(phone,' ','') LIKE ?" if digits else "") + ")"
        params += [f"%{q}%"] * 3 + ([f"%{digits}%"] if digits else [])
    rows = req.c.execute(f"SELECT * FROM crm_clients {where} ORDER BY updated_at DESC LIMIT 500", params).fetchall()
    return [client_json(req.c, r) for r in rows]


@route("GET", r"/api/crm/clients/(\d+)", role="seller")
def get_client(req, cid):
    return client_json(req.c, own_client(req, cid), full=True)


@route("POST", r"/api/crm/clients", role="seller")
def create_client(req):
    name, phone, address, note, tags = client_fields(req, req.body)
    t = api.now()
    cid = req.c.execute("""INSERT INTO crm_clients (shop_id, name, phone, address, note, tags, created_at, updated_at)
                           VALUES (?,?,?,?,?,?,?,?)""", (req.shop["id"], name, phone, address, note, tags, t, t)).lastrowid
    return client_json(req.c, req.c.execute("SELECT * FROM crm_clients WHERE id=?", (cid,)).fetchone(), full=True)


@route("PUT", r"/api/crm/clients/(\d+)", role="seller")
def update_client(req, cid):
    row = own_client(req, cid)
    name, phone, address, note, tags = client_fields(req, req.body, row)
    req.c.execute("UPDATE crm_clients SET name=?, phone=?, address=?, note=?, tags=?, updated_at=? WHERE id=?",
                  (name, phone, address, note, tags, api.now(), row["id"]))
    return client_json(req.c, req.c.execute("SELECT * FROM crm_clients WHERE id=?", (row["id"],)).fetchone(), full=True)


@route("DELETE", r"/api/crm/clients/(\d+)", role="seller")
def delete_client(req, cid):
    row = own_client(req, cid)
    req.c.execute("DELETE FROM crm_clients WHERE id=?", (row["id"],))   # deals go with it (cascade)
    return {"ok": True}


def offer(c, shop_id, user_id, o):
    """buyer sent a deal offer from the chat -> put the product into the open deal, move it to "talking",
    fill the client's phone / address if they are empty. Returns the deal id."""
    lead(c, shop_id, user_id, "chat")
    cl = c.execute("SELECT * FROM crm_clients WHERE shop_id=? AND user_id=?", (shop_id, user_id)).fetchone()
    deal = c.execute(f"SELECT * FROM crm_deals WHERE client_id=? AND stage NOT IN {CLOSED} ORDER BY id DESC LIMIT 1",
                     (cl["id"],)).fetchone()
    title = o["title"] + (f" ({o['variant']})" if o["variant"] else "")
    items = [i for i in json.loads(deal["items"]) if not (i.get("itemId") == o["itemId"] and i["title"] in (o["title"], title))]
    items.append({"itemId": o["itemId"], "title": title, "qty": o["qty"], "price": o["price"], "image": o["image"]})
    items = items[-MAX_ITEMS:]
    note = deal["note"]
    extra = "; ".join(x for x in (o["address"] and f"Manzil: {o['address']}", o["note"] and f"Izoh: {o['note']}") if x)
    if extra:
        note = (note + "\n" if note else "") + extra
    t = api.now()
    c.execute("UPDATE crm_deals SET items=?, total=?, stage=?, note=?, updated_at=? WHERE id=?",
              (json.dumps(items, ensure_ascii=False), total_of(items), "talking" if deal["stage"] == "new" else deal["stage"],
               note[:2000], t, deal["id"]))
    c.execute("UPDATE crm_clients SET phone=CASE WHEN phone='' THEN ? ELSE phone END, "
              "address=CASE WHEN address='' THEN ? ELSE address END, updated_at=? WHERE id=?",
              (o["phone"], o["address"], t, cl["id"]))
    return deal["id"]
