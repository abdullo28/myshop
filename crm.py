"""Sotuvchi CRM'i: mijozlar, kelishuvlar (voronka), vazifalar va faoliyat tarixi.

amoCRM / Pipedrive uslubida:
  lid        — xaridor chatda yozsa yoki «Qo'ng'iroq» / «Telegram» tugmasini bossa, avtomatik mijoz va
               «Yangi» bosqichidagi kelishuv paydo bo'ladi (sotuvchiga birinchi vazifa ham qo'yiladi)
  kelishuv   — mahsulotlar, summa, yetkazish sanasi; bosqichdan bosqichga o'tadi. «Bekor qilindi» — sabab bilan
  vazifa     — har bir ochiq kelishuvda keyingi qadam bo'lishi kerak: kim, nima, qachon. Vaqti kelganda
               Telegram'ga eslatma boradi; vazifasiz yoki uzoq qotib qolgan kelishuvlar ajratib ko'rsatiladi
  tarix      — izohlar, qo'ng'iroq natijalari, bosqich o'zgarishlari, bajarilgan vazifalar (vaqt bo'yicha)
  mijoz      — ism, telefon, manzil, izoh, teglar, barcha kelishuvlari va tarixi
"""

import json
import re
import threading
import time
import traceback

import api
import auth
import db
from web import fail, own, route, s, to_int

STAGES = [("new", "Yangi"), ("talking", "Gaplashilmoqda"), ("agreed", "Kelishildi"),
          ("shipping", "Yetkazilmoqda"), ("won", "Sotildi"), ("lost", "Bekor qilindi"), ("returned", "Qaytarildi")]
STAGE_KEYS = [k for k, _ in STAGES]
STAGE_NAME = dict(STAGES)
CLOSED = ("won", "lost", "returned")
SOURCES = {"chat": "Chat", "call": "Qo'ng'iroq", "telegram": "Telegram", "manual": "Qo'lda"}
LOST_REASONS = {"price": "Qimmat tuyuldi", "no_answer": "Javob bermay qo'ydi", "elsewhere": "Boshqa joydan oldi",
                "no_stock": "Tovar qolmadi", "changed": "Fikridan qaytdi", "other": "Boshqa sabab"}
RETURN_REASONS = {"defect": "Nuqsonli / buzilgan", "wrong": "Boshqa mahsulot keldi", "size": "O'lcham yoki rang to'g'ri kelmadi",
                  "quality": "Sifati yoqmadi", "late": "Kechikib keldi", "changed": "Fikridan qaytdi", "other": "Boshqa sabab"}
PAYMENTS = {"": "To'lanmagan", "paid": "To'langan", "refunded": "Pul qaytarilgan"}
TASK_KINDS = {"call": "Qo'ng'iroq qilish", "write": "Yozish", "meet": "Uchrashuv", "deliver": "Yetkazish", "other": "Boshqa"}
EVENT_KINDS = ("note", "call")   # what the seller writes by hand
CALL_RESULTS = {"talked": "Gaplashildi", "no_answer": "Ko'tarmadi", "busy": "Band", "callback": "Qayta qo'ng'iroq so'radi"}
STALE_DAYS = 3    # an open deal without any activity this long is «qotib qolgan»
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
CREATE TABLE IF NOT EXISTS crm_tasks (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    shop_id INTEGER NOT NULL REFERENCES shops(id) ON DELETE CASCADE,
    deal_id INTEGER REFERENCES crm_deals(id) ON DELETE CASCADE,
    client_id INTEGER REFERENCES crm_clients(id) ON DELETE CASCADE,
    kind TEXT NOT NULL DEFAULT 'call',      -- call | write | meet | deliver | other
    text TEXT NOT NULL DEFAULT '',
    due_at INTEGER NOT NULL,
    done_at INTEGER,
    notified INTEGER NOT NULL DEFAULT 0,    -- the Telegram reminder was sent
    created_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS crm_events (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    shop_id INTEGER NOT NULL REFERENCES shops(id) ON DELETE CASCADE,
    deal_id INTEGER REFERENCES crm_deals(id) ON DELETE CASCADE,
    client_id INTEGER REFERENCES crm_clients(id) ON DELETE CASCADE,
    kind TEXT NOT NULL,                     -- created | stage | note | call | task | offer | lead | payment
    text TEXT NOT NULL DEFAULT '',
    data TEXT NOT NULL DEFAULT '{}',
    created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_crm_clients_shop ON crm_clients(shop_id, updated_at);
CREATE INDEX IF NOT EXISTS idx_crm_deals_shop ON crm_deals(shop_id, stage);
CREATE INDEX IF NOT EXISTS idx_crm_deals_client ON crm_deals(client_id);
CREATE INDEX IF NOT EXISTS idx_crm_tasks_open ON crm_tasks(shop_id, done_at, due_at);
CREATE INDEX IF NOT EXISTS idx_crm_tasks_deal ON crm_tasks(deal_id);
CREATE INDEX IF NOT EXISTS idx_crm_events_deal ON crm_events(deal_id, id);
CREATE INDEX IF NOT EXISTS idx_crm_events_client ON crm_events(client_id, id);
"""


def init():
    c = db.connect()
    try:
        c.executescript(SCHEMA)
        db._add_column(c, "crm_deals", "lost_reason", "TEXT NOT NULL DEFAULT ''")
        db._add_column(c, "crm_deals", "stage_at", "INTEGER")         # when it entered the current stage
        db._add_column(c, "crm_deals", "activity_at", "INTEGER")      # last note / call / task / stage change
        db._add_column(c, "crm_deals", "payment", "TEXT NOT NULL DEFAULT ''")        # '' | paid | refunded
        db._add_column(c, "crm_deals", "paid_amount", "INTEGER NOT NULL DEFAULT 0")
        db._add_column(c, "crm_deals", "paid_at", "INTEGER")
        db._add_column(c, "crm_deals", "refund_amount", "INTEGER NOT NULL DEFAULT 0")
        db._add_column(c, "crm_deals", "return_reason", "TEXT NOT NULL DEFAULT ''")
        db._add_column(c, "crm_deals", "delivery", "TEXT NOT NULL DEFAULT ''")   # courier info, JSON (see clean_delivery)
        # when the deal became an order (the seller accepted it): from then on it is in "Buyurtmalar" on both sides
        if "ordered_at" not in db._columns(c, "crm_deals"):
            db._add_column(c, "crm_deals", "ordered_at", "INTEGER")
            c.execute("""UPDATE crm_deals SET ordered_at = (SELECT MIN(e.created_at) FROM crm_events e WHERE e.deal_id = crm_deals.id
                             AND e.kind = 'stage' AND json_extract(e.data, '$.new') IN ('agreed', 'shipping', 'won'))
                         WHERE ordered_at IS NULL""")
            c.execute("UPDATE crm_deals SET ordered_at = COALESCE(stage_at, updated_at) WHERE ordered_at IS NULL "
                      "AND stage IN ('agreed', 'shipping', 'won', 'returned')")
        c.execute("UPDATE crm_deals SET stage_at = updated_at WHERE stage_at IS NULL")
        c.execute("UPDATE crm_deals SET activity_at = updated_at WHERE activity_at IS NULL")
        c.commit()
    finally:
        c.close()


init()


# ================================================================ helpers
def item_line(c, shop_id, item_id, qty=1, variant_id=None):
    it = c.execute("SELECT id, title, price, images FROM items WHERE id=? AND shop_id=?", (item_id, shop_id)).fetchone()
    if not it:
        return None
    imgs = json.loads(it["images"] or "[]")
    out = {"itemId": it["id"], "title": it["title"], "qty": qty, "price": it["price"], "image": imgs[0] if imgs else ""}
    v = variant_id and c.execute("SELECT id, vkey, price FROM item_variants WHERE id=? AND item_id=?", (variant_id, it["id"])).fetchone()
    if v:   # the variant that was sold: the stock of exactly that one moves
        out.update(variantId=v["id"], title=f"{it['title']} ({v['vkey'].replace('|', ', ')})", price=v["price"])
    return out


def event(c, shop_id, deal_id, client_id, kind, text="", **data):
    import team
    if getattr(team.ctx, "actor", None) and "by" not in data:
        data["by"] = team.ctx.actor   # a manager did it: their name in the history
    c.execute("""INSERT INTO crm_events (shop_id, deal_id, client_id, kind, text, data, created_at)
                 VALUES (?,?,?,?,?,?,?)""",
              (shop_id, deal_id, client_id, kind, text, json.dumps(data, ensure_ascii=False), api.now()))
    if deal_id:
        c.execute("UPDATE crm_deals SET activity_at=? WHERE id=?", (api.now(), deal_id))


def add_task(c, shop_id, deal_id, client_id, kind, text, due_at):
    return c.execute("""INSERT INTO crm_tasks (shop_id, deal_id, client_id, kind, text, due_at, created_at)
                        VALUES (?,?,?,?,?,?,?)""", (shop_id, deal_id, client_id, kind, text, due_at, api.now())).lastrowid


def client_for(c, shop_id, user_id, touch=True):
    """the shop's client card of a site user; made on first contact"""
    t = api.now()
    cl = c.execute("SELECT id FROM crm_clients WHERE shop_id=? AND user_id=?", (shop_id, user_id)).fetchone()
    if cl:
        if touch:
            c.execute("UPDATE crm_clients SET updated_at=? WHERE id=?", (t, cl["id"]))
        return cl["id"]
    u = c.execute("SELECT name, phone FROM users WHERE id=?", (user_id,)).fetchone()
    if not u:
        return None
    return c.execute("""INSERT INTO crm_clients (shop_id, user_id, name, phone, created_at, updated_at)
                        VALUES (?,?,?,?,?,?)""", (shop_id, user_id, u["name"], u["phone"], t, t)).lastrowid


def lead(c, shop_id, user_id, source, item_id=None, line=None):
    """a buyer got in touch -> client card + an open deal (one open deal per client is enough).
    line: the product as the buyer picked it in the chat (variant, quantity)"""
    t = api.now()
    cid = client_for(c, shop_id, user_id)
    if not cid:
        return
    deal = c.execute(f"SELECT * FROM crm_deals WHERE client_id=? AND stage NOT IN {CLOSED} ORDER BY id DESC LIMIT 1",
                     (cid,)).fetchone()
    line = line or (item_line(c, shop_id, item_id) if item_id else None)
    if deal:
        items = json.loads(deal["items"])
        if line and not any(i.get("itemId") == line["itemId"] for i in items) and len(items) < MAX_ITEMS:
            items.append(line)
            c.execute("UPDATE crm_deals SET items=?, total=?, updated_at=? WHERE id=?",
                      (json.dumps(items, ensure_ascii=False), total_of(items), t, deal["id"]))
            event(c, shop_id, deal["id"], cid, "lead", line["title"], source=source)
        else:
            c.execute("UPDATE crm_deals SET updated_at=? WHERE id=?", (t, deal["id"]))
        return
    items = [line] if line else []
    did = c.execute("""INSERT INTO crm_deals (shop_id, client_id, stage, items, total, source, created_at, updated_at,
                                              stage_at, activity_at) VALUES (?,?,?,?,?,?,?,?,?,?)""",
                    (shop_id, cid, "new", json.dumps(items, ensure_ascii=False), total_of(items), source, t, t, t, t)).lastrowid
    event(c, shop_id, did, cid, "created", line["title"] if line else "", source=source)
    # the first step for the seller: answer within the hour
    add_task(c, shop_id, did, cid, "write" if source == "chat" else "call", REPLY_TASK, t + 3600)


def total_of(items):
    return sum(i["qty"] * i["price"] for i in items)


def conv_id(c, shop_id, user_id):
    if not user_id:
        return None
    r = c.execute("SELECT id FROM conversations WHERE shop_id=? AND user_id=?", (shop_id, user_id)).fetchone()
    return r["id"] if r else None


def task_json(t, deal=None):
    out = {"id": t["id"], "dealId": t["deal_id"], "clientId": t["client_id"], "kind": t["kind"], "text": t["text"],
           "dueAt": t["due_at"], "doneAt": t["done_at"], "createdAt": t["created_at"]}
    if deal:
        out["deal"] = deal
    return out


def event_json(e):
    return {"id": e["id"], "kind": e["kind"], "text": e["text"], "data": json.loads(e["data"] or "{}"),
            "createdAt": e["created_at"], "dealId": e["deal_id"]}


def client_json(c, r, full=False):
    out = {"id": r["id"], "name": r["name"], "phone": r["phone"], "address": r["address"], "note": r["note"],
           "tags": [t for t in r["tags"].split(",") if t], "createdAt": r["created_at"], "updatedAt": r["updated_at"],
           "fromSite": bool(r["user_id"]), "convId": conv_id(c, r["shop_id"], r["user_id"])}
    st = c.execute(f"""SELECT COUNT(*) AS n, COALESCE(SUM(CASE WHEN stage='won' THEN total END), 0) AS won,
                             SUM(CASE WHEN stage='won' THEN 1 ELSE 0 END) AS won_n,
                             SUM(CASE WHEN stage NOT IN {CLOSED} THEN 1 ELSE 0 END) AS open
                      FROM crm_deals WHERE client_id=?""", (r["id"],)).fetchone()
    out.update(deals=st["n"], wonTotal=st["won"], wonCount=st["won_n"] or 0, openDeals=st["open"] or 0)
    if full:
        out["dealList"] = [deal_json(c, d, r) for d in
                           c.execute("SELECT * FROM crm_deals WHERE client_id=? ORDER BY id DESC", (r["id"],))]
        out["timeline"] = [event_json(e) for e in c.execute(
            "SELECT * FROM crm_events WHERE client_id=? ORDER BY id DESC LIMIT 100", (r["id"],))]
        # what the client bought at the shop's Kassa (pos.py) and still owes there
        out["posSales"] = [{"id": p["id"], "number": p["number"], "kind": p["kind"], "total": p["total"], "debt": p["debt"],
                            "createdAt": p["created_at"]} for p in c.execute(
            "SELECT * FROM pos_sales WHERE client_id=? AND shop_id=? ORDER BY id DESC LIMIT 30", (r["id"], r["shop_id"]))]
        import pos   # the Kassa: what the client still owes there (payments counted)
        out["posDebt"] = max(0, pos.client_debt(c, r["id"]))
    return out


def deal_json(c, d, client=None, tasks=None, full=False):
    client = client or c.execute("SELECT * FROM crm_clients WHERE id=?", (d["client_id"],)).fetchone()
    if tasks is None:
        tasks = c.execute("SELECT * FROM crm_tasks WHERE deal_id=? AND done_at IS NULL ORDER BY due_at", (d["id"],)).fetchall()
    out = {"id": d["id"], "stage": d["stage"], "items": json.loads(d["items"]), "total": d["total"],
           "deliveryDate": d["delivery_date"], "note": d["note"], "source": d["source"],
           "createdAt": d["created_at"], "updatedAt": d["updated_at"], "closedAt": d["closed_at"],
           "stageAt": d["stage_at"] or d["updated_at"], "activityAt": d["activity_at"] or d["updated_at"],
           "lostReason": d["lost_reason"], "returnReason": d["return_reason"], "orderedAt": d["ordered_at"],
           "payment": d["payment"], "paidAmount": d["paid_amount"], "paidAt": d["paid_at"], "refundAmount": d["refund_amount"], "delivery": delivery_of(d),
           "nextTask": task_json(tasks[0]) if tasks else None, "openTasks": len(tasks), "assignedTo": d["assigned_to"],
           "client": {"id": client["id"], "name": client["name"], "phone": client["phone"], "tags": [t for t in client["tags"].split(",") if t],
                      "convId": conv_id(c, client["shop_id"], client["user_id"])}}
    if full:
        import team
        out["team"] = team.team_of(c, d["shop_id"])
        out["tasks"] = [task_json(t) for t in tasks]
        out["timeline"] = [event_json(e) for e in c.execute(
            "SELECT * FROM crm_events WHERE deal_id=? ORDER BY id DESC LIMIT 200", (d["id"],))]
        out["doneTasks"] = [task_json(t) for t in c.execute(
            "SELECT * FROM crm_tasks WHERE deal_id=? AND done_at IS NOT NULL ORDER BY done_at DESC LIMIT 50", (d["id"],))]
    return out


def own_client(req, cid):
    return own(req, "crm_clients", cid, "Mijoz topilmadi")


def own_deal(req, did):
    return own(req, "crm_deals", did, "Kelishuv topilmadi")


def own_task(req, tid):
    return own(req, "crm_tasks", tid, "Vazifa topilmadi")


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
        line = item_line(req.c, req.shop["id"], to_int(x.get("itemId")), qty, to_int(x.get("variantId"))) if x.get("itemId") else None
        title = s(x.get("title"), 120) or (line["title"] if line else "")
        if not title:
            fail("Mahsulot nomini kiriting")
        price = to_int(str(x.get("price", "")).replace(" ", ""), None)
        if price is None:
            price = line["price"] if line else 0
        if price < 0 or price > 10 ** 11:
            fail("Narx noto'g'ri")
        out.append({"itemId": line["itemId"] if line else None, "variantId": line.get("variantId") if line else None,
                    "title": title, "qty": qty, "price": price, "image": line["image"] if line else ""})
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


def clean_due(v):
    due = to_int(v)
    if due < api.now() - 366 * 86400 or due > api.now() + 3 * 366 * 86400:
        fail("Vazifa vaqtini tanlang")
    return due


def set_stage(req, deal, stage, lost_reason=""):
    """move a deal; logs the change. Returns (closed_at, stage_at)"""
    return stage_times(req.c, req.shop["id"], deal, stage, lost_reason)


def stage_times(c, shop_id, deal, stage, reason=""):
    t = api.now()
    if stage == "lost" and deal["stage"] != "lost" and reason not in LOST_REASONS:
        fail("Bekor qilish sababini tanlang")
    if stage == "returned" and deal["stage"] != "returned" and reason not in RETURN_REASONS:
        fail("Qaytarish sababini tanlang")
    closed = deal["closed_at"]
    if stage in CLOSED and deal["stage"] not in CLOSED:
        closed = t
    elif stage not in CLOSED:
        closed = None
    if stage != deal["stage"]:
        event(c, shop_id, deal["id"], deal["client_id"], "stage", "", old=deal["stage"], new=stage,
              reason=reason if stage in ("lost", "returned") else "")
        import warehouse   # a sold deal takes its goods out of the stock, a returned one brings them back
        warehouse.deal_stage(c, shop_id, deal, stage)
        if stage in CLOSED:   # a closed deal has nothing left to do
            c.execute("UPDATE crm_tasks SET done_at=? WHERE deal_id=? AND done_at IS NULL", (t, deal["id"]))
        return closed, t
    return closed, deal["stage_at"]


def move(c, shop_id, deal, stage, reason=""):
    """change the stage outside the CRM page (chat commands)"""
    closed, stage_at = stage_times(c, shop_id, deal, stage, reason)
    c.execute("""UPDATE crm_deals SET stage=?, closed_at=?, stage_at=?, updated_at=?,
                 lost_reason=CASE WHEN ?='lost' THEN ? ELSE lost_reason END,
                 return_reason=CASE WHEN ?='returned' THEN ? ELSE return_reason END WHERE id=?""",
              (stage, closed, stage_at, api.now(), stage, reason, stage, reason, deal["id"]))
    mark_ordered(c, deal["id"])
    if stage == "won" and deal["stage"] != "won":
        won(c, deal["id"])


ORDER_STAGES = ("agreed", "shipping", "won")


def won(c, deal_id):
    """a sale: plan the repeat sale"""
    import sales   # sales imports crm
    sales.on_won(c, c.execute("SELECT * FROM crm_deals WHERE id=?", (deal_id,)).fetchone())


def mark_ordered(c, deal_id):
    c.execute(f"UPDATE crm_deals SET ordered_at=? WHERE id=? AND ordered_at IS NULL AND stage IN {ORDER_STAGES}",
              (api.now(), deal_id))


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


# ================================================================ routes: seller — deals
def meta():
    return {"stages": [{"key": k, "label": l} for k, l in STAGES], "sources": SOURCES, "lostReasons": LOST_REASONS,
            "taskKinds": TASK_KINDS, "callResults": CALL_RESULTS, "staleDays": STALE_DAYS,
            "returnReasons": RETURN_REASONS, "payments": PAYMENTS}


@route("GET", r"/api/crm/board", role="seller")
def board(req):
    """open deals + closed ones of the last 30 days"""
    sid = req.shop["id"]
    rows = req.c.execute(f"""SELECT * FROM crm_deals WHERE shop_id=?
                             AND (stage NOT IN {CLOSED} OR updated_at > ?) ORDER BY updated_at DESC LIMIT 1000""",
                         (sid, api.now() - 30 * 86400)).fetchall()
    clients = {r["id"]: r for r in req.c.execute(
        "SELECT * FROM crm_clients WHERE id IN (SELECT client_id FROM crm_deals WHERE shop_id=?)", (sid,))}
    tasks = {}
    for t in req.c.execute("SELECT * FROM crm_tasks WHERE shop_id=? AND done_at IS NULL ORDER BY due_at", (sid,)):
        tasks.setdefault(t["deal_id"], []).append(t)
    return {**meta(), "team": __import__("team").team_of(req.c, req.shop["id"]), "deals": [deal_json(req.c, d, clients.get(d["client_id"]), tasks.get(d["id"], [])) for d in rows]}


@route("GET", r"/api/crm/deals/(\d+)", role="seller")
def get_deal(req, did):
    return deal_json(req.c, own_deal(req, did), full=True)


@route("GET", r"/api/crm/stats", role="seller")
def stats(req):
    sid = req.shop["id"]
    one = lambda sql, *p: req.c.execute(sql, (sid, *p)).fetchone()[0]
    t = api.now()
    month = t - 30 * 86400
    won30 = one("SELECT COUNT(*) FROM crm_deals WHERE shop_id=? AND stage='won' AND closed_at > ?", month)
    lost30 = one("SELECT COUNT(*) FROM crm_deals WHERE shop_id=? AND stage='lost' AND closed_at > ?", month)
    revenue30 = one("SELECT COALESCE(SUM(total), 0) FROM crm_deals WHERE shop_id=? AND stage='won' AND closed_at > ?", month)
    end_today = day_end(t)
    return {
        "leadsNew": one("SELECT COUNT(*) FROM crm_deals WHERE shop_id=? AND stage='new'"),
        "waiting": len(__import__("sales").waiting(req.c, sid)),
        "open": one(f"SELECT COUNT(*) FROM crm_deals WHERE shop_id=? AND stage NOT IN {CLOSED}"),
        "openSum": one(f"SELECT COALESCE(SUM(total), 0) FROM crm_deals WHERE shop_id=? AND stage NOT IN {CLOSED}"),
        "won30": won30, "lost30": lost30, "revenue30": revenue30,
        "winRate": round(won30 * 100 / (won30 + lost30)) if won30 + lost30 else None,
        "avgDeal": revenue30 // won30 if won30 else 0,
        "clients": one("SELECT COUNT(*) FROM crm_clients WHERE shop_id=?"),
        "leads30": one("SELECT COUNT(*) FROM crm_deals WHERE shop_id=? AND created_at > ?", month),
        "overdue": one("SELECT COUNT(*) FROM crm_tasks WHERE shop_id=? AND done_at IS NULL AND due_at < ?", t),
        "today": one("SELECT COUNT(*) FROM crm_tasks WHERE shop_id=? AND done_at IS NULL AND due_at BETWEEN ? AND ?", t, end_today),
        "noTask": one(f"""SELECT COUNT(*) FROM crm_deals d WHERE d.shop_id=? AND d.stage NOT IN {CLOSED}
                          AND NOT EXISTS (SELECT 1 FROM crm_tasks k WHERE k.deal_id=d.id AND k.done_at IS NULL)"""),
        "stale": one(f"""SELECT COUNT(*) FROM crm_deals WHERE shop_id=? AND stage NOT IN {CLOSED}
                         AND COALESCE(activity_at, updated_at) < ?""", t - STALE_DAYS * 86400),
        "lostReasons": {r[0]: r[1] for r in req.c.execute(
            "SELECT lost_reason, COUNT(*) FROM crm_deals WHERE shop_id=? AND stage='lost' AND closed_at > ? GROUP BY lost_reason",
            (sid, month))},
        "byStage": {r[0]: {"n": r[1], "sum": r[2]} for r in req.c.execute(
            f"SELECT stage, COUNT(*), COALESCE(SUM(total), 0) FROM crm_deals WHERE shop_id=? AND stage NOT IN {CLOSED} GROUP BY stage",
            (sid,))},
    }


def day_end(t):
    """end of the day in Tashkent time"""
    tz = 5 * 3600
    return (t + tz) // 86400 * 86400 + 86400 - tz - 1


@route("POST", r"/api/crm/deals", role="seller")
def create_deal(req):
    d = req.body
    t = api.now()
    if d.get("clientId"):
        cl = own_client(req, d["clientId"])
    else:
        cdata = d.get("client") or {}
        phone = api.norm_phone(cdata.get("phone")) if str(cdata.get("phone") or "").strip() else ""
        same = phone and req.c.execute("SELECT * FROM crm_clients WHERE shop_id=? AND phone=?", (req.shop["id"], phone)).fetchone()
        if same:   # this phone is already a client: no duplicate card
            cl = same
        else:
            name, phone, address, note, tags = client_fields(req, cdata)
            cid = req.c.execute("""INSERT INTO crm_clients (shop_id, name, phone, address, note, tags, created_at, updated_at)
                                   VALUES (?,?,?,?,?,?,?,?)""", (req.shop["id"], name, phone, address, note, tags, t, t)).lastrowid
            cl = req.c.execute("SELECT * FROM crm_clients WHERE id=?", (cid,)).fetchone()
    stage = d.get("stage") or "new"
    if stage not in STAGE_KEYS or stage == "lost":
        fail("Noto'g'ri bosqich")
    items = clean_items(req, d.get("items") or [])
    did = req.c.execute("""INSERT INTO crm_deals (shop_id, client_id, stage, items, total, delivery_date, note, source,
                                                  created_at, updated_at, closed_at, stage_at, activity_at)
                           VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)""",
                        (req.shop["id"], cl["id"], stage, json.dumps(items, ensure_ascii=False), total_of(items),
                         s(d.get("deliveryDate"), 10), s(d.get("note"), 2000),
                         d.get("source") if d.get("source") in SOURCES else "manual", t, t,
                         t if stage in CLOSED else None, t, t)).lastrowid
    event(req.c, req.shop["id"], did, cl["id"], "created", "")
    mark_ordered(req.c, did)
    task = d.get("task")
    if isinstance(task, dict) and task.get("dueAt") and stage not in CLOSED:
        add_task(req.c, req.shop["id"], did, cl["id"], task.get("kind") if task.get("kind") in TASK_KINDS else "call",
                 s(task.get("text"), 300), clean_due(task.get("dueAt")))
    req.c.execute("UPDATE crm_clients SET updated_at=? WHERE id=?", (t, cl["id"]))
    fresh = req.c.execute("SELECT * FROM crm_deals WHERE id=?", (did,)).fetchone()
    # «Buyurtma qabul qilish»: the deal is born accepted -> the buyer (if they have a chat) gets the status line
    notified = stage == "agreed" and notify_stage(req.c, fresh, "new")
    return {**deal_json(req.c, fresh, full=True), "notified": notified}


@route("PUT", r"/api/crm/deals/(\d+)", role="seller")
def update_deal(req, did):
    deal = own_deal(req, did)
    d = req.body
    t = api.now()
    stage = d.get("stage", deal["stage"])
    if stage not in STAGE_KEYS:
        fail("Noto'g'ri bosqich")
    reason = (d.get("returnReason") or deal["return_reason"]) if stage == "returned" else         (d.get("lostReason") or (deal["lost_reason"] if stage == "lost" else ""))
    closed, stage_at = set_stage(req, deal, stage, reason)
    items = clean_items(req, d["items"]) if "items" in d else json.loads(deal["items"])
    req.c.execute("""UPDATE crm_deals SET stage=?, items=?, total=?, delivery_date=?, note=?, updated_at=?, closed_at=?,
                     stage_at=?, lost_reason=?, return_reason=? WHERE id=?""",
                  (stage, json.dumps(items, ensure_ascii=False), total_of(items),
                   s(d.get("deliveryDate"), 10) if "deliveryDate" in d else deal["delivery_date"],
                   s(d.get("note"), 2000) if "note" in d else deal["note"], t, closed, stage_at,
                   reason if stage == "lost" else "", reason if stage == "returned" else deal["return_reason"], deal["id"]))
    req.c.execute("UPDATE crm_clients SET updated_at=? WHERE id=?", (t, deal["client_id"]))
    mark_ordered(req.c, deal["id"])
    if stage == "won" and deal["stage"] != "won":
        won(req.c, deal["id"])
    fresh = req.c.execute("SELECT * FROM crm_deals WHERE id=?", (deal["id"],)).fetchone()
    notified = d.get("notify", True) is not False and notify_stage(req.c, fresh, deal["stage"])
    return {**deal_json(req.c, fresh, full=True), "notified": notified}


@route("DELETE", r"/api/crm/deals/(\d+)", role="seller")
def delete_deal(req, did):
    deal = own_deal(req, did)
    req.c.execute("DELETE FROM crm_deals WHERE id=?", (deal["id"],))
    return {"ok": True}


@route("POST", r"/api/crm/deals/(\d+)/events", role="seller")
def add_event(req, did):
    """a note or the result of a call: {kind: note|call, text, result}"""
    deal = own_deal(req, did)
    kind = req.body.get("kind")
    if kind not in EVENT_KINDS:
        fail("Noto'g'ri amal")
    text = s(req.body.get("text"), 2000)
    result = req.body.get("result") if req.body.get("result") in CALL_RESULTS else ""
    if kind == "note" and not text:
        fail("Izoh yozing")
    if kind == "call" and not result:
        fail("Qo'ng'iroq natijasini tanlang")
    event(req.c, req.shop["id"], deal["id"], deal["client_id"], kind, text, result=result)
    req.c.execute("UPDATE crm_deals SET updated_at=? WHERE id=?", (api.now(), deal["id"]))
    return deal_json(req.c, own_deal(req, did), full=True)


# ================================================================ routes: seller — tasks
@route("GET", r"/api/crm/tasks", role="seller")
def list_tasks(req):
    """open tasks (+ done today) with their deal and client"""
    sid = req.shop["id"]
    rows = req.c.execute("""SELECT * FROM crm_tasks WHERE shop_id=? AND (done_at IS NULL OR done_at > ?)
                            ORDER BY done_at IS NOT NULL, due_at LIMIT 500""", (sid, api.now() - 86400)).fetchall()
    deals = {}
    out = []
    for t in rows:
        if t["deal_id"] and t["deal_id"] not in deals:
            d = req.c.execute("SELECT * FROM crm_deals WHERE id=?", (t["deal_id"],)).fetchone()
            deals[t["deal_id"]] = deal_json(req.c, d, tasks=[]) if d else None
        out.append(task_json(t, deals.get(t["deal_id"])))
    return {**meta(), "tasks": out, "dayEnd": day_end(api.now())}


@route("POST", r"/api/crm/tasks", role="seller")
def create_task(req):
    d = req.body
    deal = own_deal(req, d.get("dealId"))
    if deal["stage"] in CLOSED:
        fail("Yopilgan kelishuvga vazifa qo'yib bo'lmaydi")
    kind = d.get("kind") if d.get("kind") in TASK_KINDS else "call"
    tid = add_task(req.c, req.shop["id"], deal["id"], deal["client_id"], kind, s(d.get("text"), 300), clean_due(d.get("dueAt")))
    req.c.execute("UPDATE crm_deals SET activity_at=? WHERE id=?", (api.now(), deal["id"]))
    return task_json(req.c.execute("SELECT * FROM crm_tasks WHERE id=?", (tid,)).fetchone())


@route("PUT", r"/api/crm/tasks/(\d+)", role="seller")
def update_task(req, tid):
    """{done: true, result} completes it (logged in the history); or {dueAt, text, kind} moves / edits it"""
    t = own_task(req, tid)
    d = req.body
    if d.get("done"):
        if t["done_at"]:
            fail("Vazifa allaqachon bajarilgan")
        req.c.execute("UPDATE crm_tasks SET done_at=? WHERE id=?", (api.now(), t["id"]))
        event(req.c, req.shop["id"], t["deal_id"], t["client_id"], "task", s(d.get("result"), 1000),
              tkind=t["kind"], task=t["text"])
    elif d.get("undo"):
        req.c.execute("UPDATE crm_tasks SET done_at=NULL WHERE id=?", (t["id"],))
    else:
        req.c.execute("UPDATE crm_tasks SET kind=?, text=?, due_at=?, notified=CASE WHEN due_at != ? THEN 0 ELSE notified END WHERE id=?",
                      (d.get("kind") if d.get("kind") in TASK_KINDS else t["kind"],
                       s(d.get("text"), 300) if "text" in d else t["text"],
                       clean_due(d["dueAt"]) if "dueAt" in d else t["due_at"],
                       clean_due(d["dueAt"]) if "dueAt" in d else t["due_at"], t["id"]))
    return task_json(req.c.execute("SELECT * FROM crm_tasks WHERE id=?", (t["id"],)).fetchone())


@route("DELETE", r"/api/crm/tasks/(\d+)", role="seller")
def delete_task(req, tid):
    t = own_task(req, tid)
    req.c.execute("DELETE FROM crm_tasks WHERE id=?", (t["id"],))
    return {"ok": True}


# ================================================================ routes: seller — clients
@route("GET", r"/api/crm/clients", role="seller")
def list_clients(req):
    q = req.q("q").strip()[:60]
    where, params = "WHERE shop_id=?", [req.shop["id"]]
    if q:
        digits = "".join(ch for ch in q if ch.isdigit())
        where += " AND (name LIKE ? OR tags LIKE ? OR address LIKE ?" + (" OR REPLACE(phone,' ','') LIKE ?" if digits else "") + ")"
        params += [f"%{q}%"] * 3 + ([f"%{digits}%"] if digits else [])
    tag = req.q("tag").strip()[:24]
    if tag:
        where += " AND (',' || tags || ',') LIKE ?"
        params.append(f"%,{tag},%")
    rows = req.c.execute(f"SELECT * FROM crm_clients {where} ORDER BY updated_at DESC LIMIT 500", params).fetchall()
    return [client_json(req.c, r) for r in rows]


@route("GET", r"/api/crm/clients/(\d+)", role="seller")
def get_client(req, cid):
    return client_json(req.c, own_client(req, cid), full=True)


@route("POST", r"/api/crm/clients", role="seller")
def create_client(req):
    name, phone, address, note, tags = client_fields(req, req.body)
    if phone and req.c.execute("SELECT 1 FROM crm_clients WHERE shop_id=? AND phone=?", (req.shop["id"], phone)).fetchone():
        fail("Bu telefon raqamli mijoz allaqachon bor")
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


def picked_ids(raw, limit=500):
    """a list of ids from the request body or a "1,2,3" query value"""
    if isinstance(raw, str):
        raw = raw.split(",")
    return list(dict.fromkeys(i for i in (to_int(x) for x in (raw if isinstance(raw, list) else [])[:limit]) if i > 0))


@route("POST", r"/api/crm/clients/bulk", role="seller")
def bulk_clients(req):
    """owner / manager (staff routes don't include it): {"ids": [...], "action": "tag" | "untag" | "delete", "tag": "..."}"""
    ids = picked_ids(req.body.get("ids"))
    if not ids:
        fail("Mijozlarni belgilang")
    action = req.body.get("action")
    rows = req.c.execute(f"SELECT * FROM crm_clients WHERE shop_id=? AND id IN ({','.join('?' * len(ids))})",
                         (req.shop["id"], *ids)).fetchall()
    if action == "delete":
        req.c.executemany("DELETE FROM crm_clients WHERE id=?", [(r["id"],) for r in rows])   # deals go with them
        return {"done": len(rows)}
    tag = s(req.body.get("tag"), 24).replace(",", " ").strip()
    if action not in ("tag", "untag") or not tag:
        fail("Tegni kiriting")
    t = api.now()
    for r in rows:
        tags = [x for x in r["tags"].split(",") if x and x != tag] + ([tag] if action == "tag" else [])
        req.c.execute("UPDATE crm_clients SET tags=?, updated_at=? WHERE id=?", (",".join(tags[:20]), t, r["id"]))
    return {"done": len(rows)}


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
    stage = "talking" if deal["stage"] == "new" else deal["stage"]
    c.execute("UPDATE crm_deals SET items=?, total=?, stage=?, note=?, updated_at=?, stage_at=? WHERE id=?",
              (json.dumps(items, ensure_ascii=False), total_of(items), stage, note[:2000], t,
               t if stage != deal["stage"] else deal["stage_at"], deal["id"]))
    event(c, shop_id, deal["id"], cl["id"], "offer", title, qty=o["qty"], price=o["price"])
    if stage != deal["stage"]:
        event(c, shop_id, deal["id"], cl["id"], "stage", "", old=deal["stage"], new=stage)
    c.execute("UPDATE crm_clients SET phone=CASE WHEN phone='' THEN ? ELSE phone END, "
              "address=CASE WHEN address='' THEN ? ELSE address END, updated_at=? WHERE id=?",
              (o["phone"], o["address"], t, cl["id"]))
    return deal["id"]


# ================================================================ commands from the chat (seller side)
# the seller runs the deal right in the conversation; every step goes to the buyer as a status line
CHAT_ACTIONS = {
    "accept": ("✅", "Buyurtma qabul qilindi"),
    "paid": ("💳", "To'lov tasdiqlandi"),
    "shipping": ("🚚", "Buyurtma yo'lga chiqdi"),
    "delivered": ("📦", "Buyurtma yetkazildi"),
    "cancel": ("❌", "Buyurtma bekor qilindi"),
    "returned": ("↩️", "Vozvrat qabul qilindi"),
    "refunded": ("💸", "Pul qaytarildi"),
    "delivery": ("📝", "Yetkazish ma'lumoti yangilandi"),
}
REPLY_TASK = "Yangi murojaatga javob berish"
BUYER_STAGE = {"new": "Yangi", "talking": "Yangi", "agreed": "Qabul qilindi", "shipping": "Yo'lda",
               "won": "Yetkazildi", "lost": "Bekor qilindi", "returned": "Qaytarildi"}


def chat_deal(c, shop_id, user_id, deal_id=None):
    """the deal a chat is about: the one picked in the chat, else the open one, else the latest"""
    cl = c.execute("SELECT id FROM crm_clients WHERE shop_id=? AND user_id=?", (shop_id, user_id)).fetchone()
    if not cl:
        return None
    if deal_id:
        d = c.execute("SELECT * FROM crm_deals WHERE id=? AND client_id=?", (to_int(deal_id), cl["id"])).fetchone()
        if not d:
            fail("Buyurtma topilmadi", 404)
        return d
    return c.execute(f"SELECT * FROM crm_deals WHERE client_id=? ORDER BY stage IN {CLOSED}, id DESC LIMIT 1",
                     (cl["id"],)).fetchone()


def chat_deal_list(c, shop_id, user_id):
    """all deals of this buyer in this shop, newest first: the chat can switch between them"""
    cl = c.execute("SELECT id FROM crm_clients WHERE shop_id=? AND user_id=?", (shop_id, user_id)).fetchone()
    if not cl:
        return []
    return [{"id": d["id"], "stage": d["stage"], "stageLabel": STAGE_NAME.get(d["stage"], ""),
             "buyerLabel": BUYER_STAGE.get(d["stage"], ""), "total": d["total"], "payment": d["payment"],
             "createdAt": d["created_at"], "items": [i["title"] for i in json.loads(d["items"])][:3]}
            for d in c.execute("SELECT * FROM crm_deals WHERE client_id=? ORDER BY id DESC LIMIT 50", (cl["id"],))]


def chat_actions(d):
    """what can be done with the deal now, in the order of the usual flow"""
    if not d:
        return ["accept"]
    st, pay = d["stage"], d["payment"]
    out = []
    if st in ("new", "talking") or st in CLOSED:
        out.append("accept")      # on a closed deal: the buyer orders again -> a new deal
    if pay == "" and st not in ("lost", "returned"):
        out.append("paid")
    if st in ("new", "talking", "agreed"):
        out.append("shipping")
    if st not in CLOSED:
        out += ["delivered", "cancel"]
    if st in ("shipping", "won"):
        out.append("returned")
    if pay == "paid":
        out.append("refunded")
    if st in DELIVERY_STAGES:
        out.append("delivery")    # tracking number known later / fix a typo
    return out


def chat_primary(d, actions):
    """the next step of the usual flow: one tap in the chat"""
    if d and d["stage"] == "returned" and "refunded" in actions:
        return "refunded"
    return next((a for a in ("accept", "shipping", "delivered") if a in actions
                 and not (a == "accept" and d and d["stage"] in CLOSED)), None)


def chat_deal_json(c, d, side):
    if not d:
        return None
    if side == "user":   # the buyer sees the state of their order, not the seller's notes
        return {"id": d["id"], "stage": d["stage"], "stageLabel": BUYER_STAGE.get(d["stage"], ""), "total": d["total"],
                "payment": d["payment"], "items": [{"title": i["title"], "qty": i["qty"]} for i in json.loads(d["items"])]}
    out = deal_json(c, d)
    acts = chat_actions(d)
    out.update(actions=acts, primary=chat_primary(d, acts))
    return out


DELIVERY_PAYERS = {"buyer": "Xaridor to'laydi", "seller": "Sotuvchi to'laydi"}
PHOTO_RE = re.compile(r"/uploads/[A-Za-z0-9_-]+\.(jpg|jpeg|png|webp|gif)")


def clean_delivery(raw):
    """courier info the seller adds when the order goes out: service, tracking number, fee, who pays it, photo of the waybill"""
    if not isinstance(raw, dict):
        return None
    out = {"service": s(raw.get("service"), 60), "tracking": s(raw.get("tracking"), 60),
           "payer": raw.get("payer") if raw.get("payer") in DELIVERY_PAYERS else "", "fee": 0, "photo": ""}
    fee = str(raw.get("fee") or "").replace(" ", "").strip()
    if fee:
        if not fee.isdigit() or int(fee) > 100_000_000:
            fail("Yetkazish narxi faqat raqam bo'lishi kerak")
        out["fee"] = int(fee)
    photo = str(raw.get("photo") or "")
    if photo:
        if not PHOTO_RE.fullmatch(photo):
            fail("Rasm noto'g'ri")
        out["photo"] = photo
    if out["fee"] and not out["payer"]:
        fail("Yetkazishni kim to'lashini belgilang")
    return out if any(out.values()) else None


DELIVERY_STAGES = ("shipping", "won")


def set_delivery(c, shop_id, d, raw):
    """add or edit the courier info of a shipped order -> the clean info"""
    if d["stage"] not in DELIVERY_STAGES:
        fail("Kuryer ma'lumoti yo'lga chiqqan buyurtmaga qo'shiladi")
    info = clean_delivery(raw)
    if not info:
        fail("Kamida bitta ma'lumot kiriting")
    if info == delivery_of(d):
        fail("O'zgarish yo'q")
    c.execute("UPDATE crm_deals SET delivery=?, updated_at=? WHERE id=?", (json.dumps(info, ensure_ascii=False), api.now(), d["id"]))
    event(c, shop_id, d["id"], d["client_id"], "delivery", "", **info)
    return info


def delivery_of(d):
    try:
        return json.loads(d["delivery"]) if d["delivery"] else None
    except (ValueError, IndexError, KeyError):
        return None


def chat_action(c, shop_id, user_id, action, reason="", amount=None, deal_id=None, delivery=None):
    """run a chat command on the client's deal -> (fresh deal row, data for the chat status line)"""
    if action not in CHAT_ACTIONS:
        fail("Noto'g'ri amal")
    d = chat_deal(c, shop_id, user_id, deal_id)
    if action not in chat_actions(d):
        fail("Bu amalni hozir bajarib bo'lmaydi")
    t = api.now()
    if action == "accept" and (not d or d["stage"] in CLOSED):
        lead(c, shop_id, user_id, "chat")          # a new deal for a new order
        d = chat_deal(c, shop_id, user_id)
        if not d:
            fail("Xaridor topilmadi")
    data = {"dealId": d["id"], "action": action}
    if action in ("accept", "paid") and d["stage"] in ("new", "talking"):
        move(c, shop_id, d, "agreed")
        # the seller answered and took the order: the "reply to the new inquiry" task is done
        c.execute("UPDATE crm_tasks SET done_at=? WHERE deal_id=? AND done_at IS NULL AND text=?", (t, d["id"], REPLY_TASK))
    if action == "shipping":
        info = clean_delivery(delivery)   # validate before anything changes
        move(c, shop_id, d, "shipping")
        if info:
            c.execute("UPDATE crm_deals SET delivery=? WHERE id=?", (json.dumps(info, ensure_ascii=False), d["id"]))
            data["delivery"] = info
    elif action == "delivery":
        data["delivery"] = set_delivery(c, shop_id, d, delivery)
    elif action == "delivered":
        move(c, shop_id, d, "won")
    elif action == "cancel":
        if reason not in LOST_REASONS:
            fail("Bekor qilish sababini tanlang")
        move(c, shop_id, d, "lost", reason)
    elif action == "returned":
        if reason not in RETURN_REASONS:
            fail("Qaytarish sababini tanlang")
        move(c, shop_id, d, "returned", reason)
        data.update(reason=reason, reasonLabel=RETURN_REASONS[reason])
    elif action == "paid":
        amt = amount if amount else d["total"]
        if not amt or amt <= 0:
            fail("To'lov summasini kiriting")
        c.execute("UPDATE crm_deals SET payment='paid', paid_amount=?, paid_at=?, updated_at=? WHERE id=?", (amt, t, t, d["id"]))
        event(c, shop_id, d["id"], d["client_id"], "payment", "", status="paid", amount=amt)
        data["amount"] = amt
    elif action == "refunded":
        amt = amount if amount else d["paid_amount"]
        if not amt or amt <= 0:
            fail("Qaytarilgan summani kiriting")
        if d["paid_amount"] and amt > d["paid_amount"]:
            fail("To'langan summadan ko'p qaytarib bo'lmaydi")
        c.execute("UPDATE crm_deals SET payment='refunded', refund_amount=?, updated_at=? WHERE id=?", (amt, t, d["id"]))
        event(c, shop_id, d["id"], d["client_id"], "payment", "", status="refunded", amount=amt)
        data["amount"] = amt
    d = c.execute("SELECT * FROM crm_deals WHERE id=?", (d["id"],)).fetchone()
    data.update(deal_brief(d))
    return d, data


def deal_brief(d):
    return {"total": d["total"], "items": [{"title": i["title"], "qty": i["qty"]} for i in json.loads(d["items"])][:5]}


# a stage set on the CRM page -> the same status line in the buyer's chat
STAGE_ACTION = {"agreed": "accept", "shipping": "shipping", "won": "delivered", "lost": "cancel", "returned": "returned"}


def notify_stage(c, deal, old_stage):
    """tell the buyer (a site user with a chat) that their order moved. Returns True if a message was sent"""
    action = STAGE_ACTION.get(deal["stage"])
    if not action or deal["stage"] == old_stage:
        return False
    if action == "accept" and old_stage not in ("new", "talking"):
        return False   # back from "shipping" to "agreed" is the seller's own correction, not news for the buyer
    cl = c.execute("SELECT user_id FROM crm_clients WHERE id=?", (deal["client_id"],)).fetchone()
    if not cl or not cl["user_id"]:
        return False
    conv = c.execute("SELECT * FROM conversations WHERE shop_id=? AND user_id=?", (deal["shop_id"], cl["user_id"])).fetchone()
    if not conv:
        return False
    data = {"dealId": deal["id"], "action": action, **deal_brief(deal)}
    if action == "returned" and deal["return_reason"] in RETURN_REASONS:
        data.update(reason=deal["return_reason"], reasonLabel=RETURN_REASONS[deal["return_reason"]])
    import chat   # chat imports crm: load it only when needed
    chat.add_message(c, conv, "shop", "crm", "", data)
    return True


@route("PUT", r"/api/crm/deals/(\d+)/delivery", role="seller")
def update_delivery(req, did):
    """courier info edited on the CRM / orders page: the buyer gets the same chat line as from the chat"""
    d = own_deal(req, did)
    info = set_delivery(req.c, req.shop["id"], d, req.body)
    d = req.c.execute("SELECT * FROM crm_deals WHERE id=?", (d["id"],)).fetchone()
    cl = req.c.execute("SELECT user_id FROM crm_clients WHERE id=?", (d["client_id"],)).fetchone()
    conv = cl and cl["user_id"] and req.c.execute("SELECT * FROM conversations WHERE shop_id=? AND user_id=?",
                                                  (d["shop_id"], cl["user_id"])).fetchone()
    if conv:
        import chat
        chat.add_message(req.c, conv, "shop", "crm", "", {"dealId": d["id"], "action": "delivery", "delivery": info, **deal_brief(d)})
    return {"delivery": info, "notified": bool(conv)}


# ================================================================ orders: deals the seller accepted (or the buyer offered)
ORDER_FILTER = {"active": "d.stage IN ('new', 'talking', 'agreed', 'shipping')", "won": "d.stage = 'won'",
                "lost": "d.stage = 'lost'", "returned": "d.stage = 'returned'"}
IS_ORDER = "(d.ordered_at IS NOT NULL OR EXISTS (SELECT 1 FROM crm_events e WHERE e.deal_id = d.id AND e.kind = 'offer'))"


def order_history(c, did):
    """what the buyer may see of the deal's history"""
    out = []
    for e in c.execute("SELECT * FROM crm_events WHERE deal_id=? AND kind IN ('stage', 'payment', 'offer', 'delivery') ORDER BY id", (did,)):
        dt = json.loads(e["data"] or "{}")
        if e["kind"] == "offer":
            out.append({"key": "offer", "at": e["created_at"]})
        elif e["kind"] == "delivery":
            out.append({"key": "delivery", "at": e["created_at"], "reason": " · ".join(x for x in (dt.get("service"), dt.get("tracking")) if x)})
        elif e["kind"] == "payment":
            out.append({"key": "paid" if dt.get("status") == "paid" else "refunded", "amount": dt.get("amount"), "at": e["created_at"]})
        elif dt.get("new") in STAGE_ACTION and not (dt["new"] == "agreed" and dt.get("old") not in ("new", "talking")):
            out.append({"key": STAGE_ACTION[dt["new"]], "at": e["created_at"],
                        "reason": RETURN_REASONS.get(dt.get("reason"), "") if dt["new"] == "returned" else ""})
    return out


def order_json(c, d, for_buyer):
    out = {"id": d["id"], "stage": d["stage"], "stageLabel": STAGE_NAME.get(d["stage"], ""),
           "buyerLabel": "Ko'rib chiqilmoqda" if d["stage"] in ("new", "talking") else BUYER_STAGE.get(d["stage"], ""),
           "items": json.loads(d["items"]), "total": d["total"], "payment": d["payment"], "paidAmount": d["paid_amount"],
           "refundAmount": d["refund_amount"], "createdAt": d["created_at"], "orderedAt": d["ordered_at"],
           "delivery": delivery_of(d),
           "updatedAt": d["updated_at"], "returnReason": RETURN_REASONS.get(d["return_reason"], ""),
           "history": order_history(c, d["id"])}
    if for_buyer:
        sh = c.execute("SELECT id, slug, name, logo, phone FROM shops WHERE id=?", (d["shop_id"],)).fetchone()
        out["shop"] = dict(sh) if sh else None
        out["convId"] = conv_id(c, d["shop_id"], d["user_id"])
    else:
        out.update(client={"id": d["client_id"], "name": d["cname"], "phone": d["cphone"], "convId": conv_id(c, d["shop_id"], d["user_id"])},
                   note=d["note"], deliveryDate=d["delivery_date"], lostReason=LOST_REASONS.get(d["lost_reason"], ""),
                   nextActions=[a for a in ("shipping", "delivered") if a in chat_actions(d)])
    return out


@route("GET", r"/api/my/deals", role="user")
def my_deals(req):
    """buyer: "Buyurtmalarim" when the site works as classifieds"""
    rows = req.c.execute(f"""SELECT d.*, cl.user_id FROM crm_deals d JOIN crm_clients cl ON cl.id = d.client_id
                             WHERE cl.user_id=? AND {IS_ORDER} ORDER BY COALESCE(d.ordered_at, d.created_at) DESC LIMIT 200""",
                         (req.user["id"],)).fetchall()
    return [order_json(req.c, d, True) for d in rows]


ORDER_PAY = {"paid": "d.payment = 'paid'", "unpaid": "d.payment = ''", "refunded": "d.payment = 'refunded'"}
ORDER_SORT = {"new": "COALESCE(d.ordered_at, d.created_at) DESC", "old": "COALESCE(d.ordered_at, d.created_at)",
              "sum": "d.total DESC, d.id DESC"}


def deal_order_rows(req, limit=300):
    """the shop's orders by ?status, ?stage, ?q, ?pay, ?from/?to (Tashkent days), ?sort; ?ids=1,2 picks exactly those"""
    import warehouse   # day_bounds
    where = [ORDER_FILTER.get(req.q("status"), "1"), ORDER_PAY.get(req.q("pay"), "1")]
    params = [req.shop["id"]]
    if req.q("stage") in STAGE_KEYS:   # one exact status
        where.append("d.stage = ?")
        params.append(req.q("stage"))
    q = req.q("q").strip()[:60]
    if q:
        digits = "".join(ch for ch in q if ch.isdigit())
        where.append("(cl.name LIKE ? OR d.items LIKE ?" + (" OR REPLACE(cl.phone, ' ', '') LIKE ? OR d.id = ?" if digits else "") + ")")
        params += [f"%{q}%", f"%{q}%"] + ([f"%{digits}%", int(digits)] if digits else [])
    if req.q("from") or req.q("to"):
        start, end, _, _ = warehouse.day_bounds(req)
        where.append("COALESCE(d.ordered_at, d.created_at) >= ? AND COALESCE(d.ordered_at, d.created_at) < ?")
        params += [start, end]
    ids = [to_int(x) for x in req.q("ids").split(",") if to_int(x)][:500]
    if ids:
        where = [f"d.id IN ({','.join('?' * len(ids))})"]
        params = [req.shop["id"], *ids]
    return req.c.execute(f"""SELECT d.*, cl.user_id, cl.name AS cname, cl.phone AS cphone FROM crm_deals d
                             JOIN crm_clients cl ON cl.id = d.client_id
                             WHERE d.shop_id=? AND {IS_ORDER} AND {' AND '.join(where)}
                             ORDER BY {ORDER_SORT.get(req.q("sort"), ORDER_SORT["new"])} LIMIT {int(limit)}""", params).fetchall()


@route("GET", r"/api/crm/orders", role="seller")
def seller_deal_orders(req):
    """seller: "Buyurtmalar" — accepted deals and buyers' offers, by status"""
    rows = deal_order_rows(req)
    counts = {k: req.c.execute(f"SELECT COUNT(*) FROM crm_deals d WHERE d.shop_id=? AND {IS_ORDER} AND {w}",
                               (req.shop["id"],)).fetchone()[0] for k, w in ORDER_FILTER.items()}
    return {"orders": [order_json(req.c, d, False) for d in rows], "counts": counts}


@route("GET", r"/api/crm/orders/export", role="seller")
def export_deal_orders(req):
    """the same list as Excel (owner and manager: staff routes do not include it)"""
    import xlsx
    from web import FileResult
    import warehouse
    when = lambda t: warehouse.dt.datetime.fromtimestamp(t, warehouse.TZ).strftime("%d.%m.%Y %H:%M") if t else ""
    rows = [[d["id"], when(d["ordered_at"] or d["created_at"]), STAGE_NAME.get(d["stage"], d["stage"]), d["cname"], d["cphone"],
             "; ".join(f"{i['title']} × {i['qty']}" for i in json.loads(d["items"])), d["total"],
             PAYMENTS.get(d["payment"], d["payment"]), d["paid_amount"], d["delivery_date"] or "", d["note"]]
            for d in deal_order_rows(req, 5000)]
    sheet = xlsx.Sheet("Buyurtmalar", [["№", "Sana", "Holat", "Mijoz", "Telefon", "Mahsulotlar", "Summa", "To'lov", "To'langan",
                                        "Yetkazish sanasi", "Izoh"]] + rows, [7, 17, 14, 22, 16, 50, 13, 15, 13, 14, 30])
    return FileResult(xlsx.write_xlsx([sheet]), f"buyurtmalar_{api.dt.date.today().isoformat()}.xlsx",
                      "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet")


# ================================================================ Telegram reminders
_started = False


def remind_once():
    c = db.connect()
    try:
        rows = c.execute("""SELECT k.*, u.tg_id, cl.name AS client, cl.phone FROM crm_tasks k
                            JOIN shops s ON s.id = k.shop_id JOIN users u ON u.id = s.owner_id
                            LEFT JOIN crm_clients cl ON cl.id = k.client_id
                            WHERE k.done_at IS NULL AND k.notified = 0 AND k.due_at <= ? LIMIT 50""", (api.now(),)).fetchall()
        for r in rows:
            c.execute("UPDATE crm_tasks SET notified=1 WHERE id=?", (r["id"],))
            c.commit()
            if r["tg_id"]:
                import social
                link = social.PUBLIC_URL or ""
                text = (f"⏰ <b>{TASK_KINDS.get(r['kind'], 'Vazifa')}</b>: {api.html.escape(r['text'] or '')}\n"
                        f"👤 {api.html.escape(r['client'] or '—')}" + (f" · {api.html.escape(r['phone'])}" if r["phone"] else "") +
                        (f"\n{link}/seller/crm?deal={r['deal_id']}" if link and r["deal_id"] else ""))
                auth.notify_telegram(r["tg_id"], text)
        import sales
        sales.remind_waiting(c)   # buyers waiting for an answer
    finally:
        c.close()


def _loop():
    while True:
        try:
            remind_once()
        except Exception:
            traceback.print_exc()
        time.sleep(60)


def start_reminders():
    global _started
    if not _started:
        _started = True
        threading.Thread(target=_loop, name="crm-reminders", daemon=True).start()
