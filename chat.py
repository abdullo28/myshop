"""Xaridor va sotuvchi o'rtasidagi chat.

Har bir (xaridor, do'kon) juftligi uchun bitta suhbat. Xabar turlari:
  text     — oddiy matn
  voice    — ovozli xabar (brauzerda yozib olinadi)
  image    — rasm
  item     — mahsulot kartochkasi (narx va rasm yuborilgan paytdagi holatda saqlanadi)
  order    — buyurtma kartochkasi (holati har safar jonli ko'rsatiladi; sotuvchi shu yerda qabul qiladi)
  receipt  — to'lov cheki (rasm + summa + buyurtma); sotuvchi tasdiqlaydi yoki rad etadi
  status   — tizim xabari (buyurtma holati o'zgardi va h.k.)
"""

import html
import json
import re

import api
import auth
import db
from web import fail, money, route, s, to_int

MAX_TEXT = 2000
MAX_VOICE = 300  # seconds
EDIT_WINDOW = 48 * 3600  # a text message can be edited for 48 hours
UNDELETABLE = ("order", "status")  # order cards and system lines stay in the history
SIDES = ("user", "shop")

SCHEMA = """
CREATE TABLE IF NOT EXISTS conversations (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    shop_id INTEGER NOT NULL REFERENCES shops(id) ON DELETE CASCADE,
    user_unread INTEGER NOT NULL DEFAULT 0,
    shop_unread INTEGER NOT NULL DEFAULT 0,
    last_text TEXT NOT NULL DEFAULT '',
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL,
    UNIQUE (user_id, shop_id)
);
CREATE TABLE IF NOT EXISTS messages (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    conv_id INTEGER NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
    sender TEXT NOT NULL,                   -- user | shop | system
    kind TEXT NOT NULL DEFAULT 'text',      -- text | image | item | order | receipt | status
    text TEXT NOT NULL DEFAULT '',
    data TEXT NOT NULL DEFAULT '{}',
    created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_conv_shop ON conversations(shop_id, updated_at);
CREATE INDEX IF NOT EXISTS idx_conv_user ON conversations(user_id, updated_at);
CREATE INDEX IF NOT EXISTS idx_messages_conv ON messages(conv_id, id);
"""


def init():
    c = db.connect()
    try:
        c.executescript(SCHEMA)
        db._add_column(c, "messages", "edited", "INTEGER NOT NULL DEFAULT 0")
        db._add_column(c, "messages", "deleted", "INTEGER NOT NULL DEFAULT 0")
        db._add_column(c, "messages", "updated_at", "INTEGER NOT NULL DEFAULT 0")
        db._add_column(c, "messages", "reply_to", "INTEGER")   # the message this one answers
        c.execute("CREATE INDEX IF NOT EXISTS idx_messages_upd ON messages(conv_id, updated_at)")
        c.commit()
    finally:
        c.close()


init()


# ================================================================ helpers
def conversation(c, user_id, shop_id):
    """get or create the conversation of a buyer with a shop"""
    row = c.execute("SELECT * FROM conversations WHERE user_id=? AND shop_id=?", (user_id, shop_id)).fetchone()
    if row:
        return row
    t = api.now()
    cid = c.execute("INSERT INTO conversations (user_id, shop_id, created_at, updated_at) VALUES (?,?,?,?)",
                    (user_id, shop_id, t, t)).lastrowid
    return c.execute("SELECT * FROM conversations WHERE id=?", (cid,)).fetchone()


PREVIEW = {"voice": "🎤 Ovozli xabar", "image": "📷 Rasm", "item": "🛍 Mahsulot", "order": "📦 Buyurtma", "receipt": "🧾 To'lov cheki"}


def preview(kind, text, data):
    if kind == "status":
        if data.get("payment"):
            return "✅ To'lov tasdiqlandi" if data["payment"] == "accepted" else "❌ To'lov cheki rad etildi"
        return f"📦 Buyurtma #{data.get('orderId')}: {db.EVENT_LABELS.get(data.get('status'), '')}"
    if kind == "order":
        return f"📦 Buyurtma #{data.get('orderId')}"
    if kind == "item":
        return "🛍 " + data.get("title", "Mahsulot")
    if kind in PREVIEW and not text:
        return PREVIEW[kind]
    return (PREVIEW.get(kind, "") + " " + text).strip() if kind in PREVIEW else text


def add_message(c, conv, sender, kind, text="", data=None, notify=True):
    """store a message, bump the other side's unread counter, ping them in Telegram if it's the first unread"""
    data = data or {}
    t = api.now()
    mid = c.execute("INSERT INTO messages (conv_id, sender, kind, text, data, created_at) VALUES (?,?,?,?,?,?)",
                    (conv["id"], sender, kind, text, json.dumps(data, ensure_ascii=False), t)).lastrowid
    # who has to read it: the other side; a system message goes to both
    targets = {"user": ["shop"], "shop": ["user"]}.get(sender, ["user", "shop"])
    sets = ", ".join(f"{side}_unread = {side}_unread + 1" for side in targets)
    c.execute(f"UPDATE conversations SET {sets}, last_text=?, updated_at=? WHERE id=?",
              (preview(kind, text, data)[:200], t, conv["id"]))
    if notify and sender in SIDES:
        side = targets[0]
        if conv[f"{side}_unread"] == 0:  # don't spam: only the first unread message
            if side == "shop":
                to = c.execute("SELECT u.tg_id FROM shops sh JOIN users u ON u.id = sh.owner_id WHERE sh.id=?",
                               (conv["shop_id"],)).fetchone()
                frm = c.execute("SELECT name FROM users WHERE id=?", (conv["user_id"],)).fetchone()
            else:
                to = c.execute("SELECT tg_id FROM users WHERE id=?", (conv["user_id"],)).fetchone()
                frm = c.execute("SELECT name FROM shops WHERE id=?", (conv["shop_id"],)).fetchone()
            auth.notify_telegram(to["tg_id"] if to else None,
                                 f"💬 <b>{html.escape(frm['name'] if frm else '')}</b>: "
                                 f"{html.escape(preview(kind, text, data)[:200])}")
    return mid


def order_posted(c, order_id):
    """new order -> order card in the buyer's chat with the shop (the seller can accept it right there)"""
    o = c.execute("SELECT * FROM orders WHERE id=?", (order_id,)).fetchone()
    conv = conversation(c, o["user_id"], o["shop_id"])
    add_message(c, conv, "user", "order", "", {"orderId": o["id"]}, notify=False)  # Telegram already sent


def order_changed(c, order_id, status, actor):
    """status change / edit -> system message in the chat (only if they already have one)"""
    o = c.execute("SELECT * FROM orders WHERE id=?", (order_id,)).fetchone()
    conv = c.execute("SELECT * FROM conversations WHERE user_id=? AND shop_id=?",
                     (o["user_id"], o["shop_id"])).fetchone()
    if not conv:
        return
    sender = "shop" if actor in ("seller", "admin") else "user"
    add_message(c, conv, sender, "status", "", {"orderId": o["id"], "status": status}, notify=False)


def access(req, cid):
    """-> (conversation, side of the viewer)"""
    conv = req.c.execute("SELECT * FROM conversations WHERE id=?", (int(cid),)).fetchone()
    if conv:
        shop = req.c.execute("SELECT owner_id FROM shops WHERE id=?", (conv["shop_id"],)).fetchone()
        if shop and shop["owner_id"] == req.user["id"]:
            return conv, "shop"
        if conv["user_id"] == req.user["id"]:
            return conv, "user"
    fail("Suhbat topilmadi", 404)


def order_card(c, oid):
    o = c.execute("SELECT * FROM orders WHERE id=?", (oid,)).fetchone()
    if not o:
        return None
    items = c.execute("SELECT title, title_ru, qty, image, variant, variant_ru FROM order_items WHERE order_id=?",
                      (oid,)).fetchall()
    return {"id": o["id"], "status": o["status"], "statusLabel": db.ORDER_STATUSES.get(o["status"], o["status"]),
            "total": o["total"], "next": list(db.ORDER_FLOW.get(o["status"], ())),
            "deliveryDate": o["delivery_date"], "deliveryTime": o["delivery_time"],
            "items": [{"title": i["title"], "titleRu": i["title_ru"], "qty": i["qty"], "image": i["image"],
                       "variant": i["variant"], "variantRu": i["variant_ru"]} for i in items]}


def message_json(c, m, side, orders):
    data = json.loads(m["data"] or "{}")
    oid = data.get("orderId")
    if oid and m["kind"] in ("order", "receipt"):
        if oid not in orders:
            orders[oid] = order_card(c, oid)
        data["order"] = orders[oid]
    if m["kind"] == "status":
        data["label"] = db.EVENT_LABELS.get(data.get("status"), data.get("status", ""))
    mine = m["sender"] == side
    reply = None
    if m["reply_to"]:
        q = c.execute("SELECT id, sender, kind, text, data, deleted FROM messages WHERE id=?", (m["reply_to"],)).fetchone()
        if q:
            qd = json.loads(q["data"] or "{}")
            reply = {"id": q["id"], "mine": q["sender"] == side, "kind": q["kind"], "deleted": bool(q["deleted"]),
                     "text": "" if q["deleted"] else (q["text"] if q["kind"] == "text" else preview(q["kind"], q["text"], qd))[:160],
                     "image": "" if q["deleted"] else (qd.get("image") or "")}
    return {"id": m["id"], "sender": m["sender"], "kind": m["kind"], "text": m["text"], "data": data, "reply": reply,
            "mine": mine, "createdAt": m["created_at"], "edited": bool(m["edited"]),
            "canEdit": mine and m["kind"] == "text" and api.now() - m["created_at"] < EDIT_WINDOW,
            "canDelete": mine and m["kind"] not in UNDELETABLE
                         and not (m["kind"] == "receipt" and data.get("status") != "pending")}


def peer_json(c, conv, side):
    if side == "user":
        sh = c.execute("SELECT id, slug, name, logo FROM shops WHERE id=?", (conv["shop_id"],)).fetchone()
        return {"name": sh["name"], "avatar": sh["logo"], "slug": sh["slug"], "shopId": sh["id"]}
    u = c.execute("SELECT id, name, avatar, phone FROM users WHERE id=?", (conv["user_id"],)).fetchone()
    return {"name": u["name"] or "Xaridor", "avatar": u["avatar"], "phone": u["phone"], "userId": u["id"]}


# ================================================================ routes
@route("GET", r"/api/chats/unread", role="user")
def unread(req):
    me = req.user["id"]
    user = req.c.execute("SELECT COALESCE(SUM(user_unread), 0) FROM conversations WHERE user_id=?", (me,)).fetchone()[0]
    shop = req.c.execute("""SELECT COALESCE(SUM(c.shop_unread), 0) FROM conversations c
                            JOIN shops sh ON sh.id = c.shop_id WHERE sh.owner_id=?""", (me,)).fetchone()[0]
    return {"user": user, "shop": shop}


@route("GET", r"/api/chats", role="user")
def list_chats(req):
    side = "shop" if req.q("as") == "shop" else "user"
    if side == "shop":
        shop = req.c.execute("SELECT id FROM shops WHERE owner_id=?", (req.user["id"],)).fetchone()
        if not shop:
            fail("Do'kon topilmadi", 404)
        rows = req.c.execute("SELECT * FROM conversations WHERE shop_id=? ORDER BY updated_at DESC LIMIT 300",
                             (shop["id"],)).fetchall()
    else:
        rows = req.c.execute("SELECT * FROM conversations WHERE user_id=? ORDER BY updated_at DESC LIMIT 300",
                             (req.user["id"],)).fetchall()
    return [{"id": r["id"], "peer": peer_json(req.c, r, side), "last": r["last_text"], "at": r["updated_at"],
             "unread": r[f"{side}_unread"]} for r in rows]


@route("POST", r"/api/chats/open", role="user")
def open_chat(req):
    """buyer: {shopId} -> chat with the shop; seller: {orderId} -> chat with that order's buyer"""
    oid = to_int(req.body.get("orderId"))
    if oid:
        o = req.c.execute("""SELECT o.user_id, o.shop_id FROM orders o JOIN shops sh ON sh.id = o.shop_id
                             WHERE o.id=? AND sh.owner_id=?""", (oid, req.user["id"])).fetchone()
        if not o:
            fail("Buyurtma topilmadi", 404)
        return {"id": conversation(req.c, o["user_id"], o["shop_id"])["id"]}
    shop = req.c.execute("SELECT id, owner_id, status FROM shops WHERE id=?",
                         (to_int(req.body.get("shopId")),)).fetchone()
    if not shop or shop["status"] != "active":
        fail("Do'kon topilmadi", 404)
    if shop["owner_id"] == req.user["id"]:
        fail("O'z do'koningizga yoza olmaysiz")
    return {"id": conversation(req.c, req.user["id"], shop["id"])["id"]}


@route("GET", r"/api/chats/(\d+)", role="user")
def get_chat(req, cid):
    conv, side = access(req, cid)
    after = to_int(req.q("after"))
    if after:
        rows = req.c.execute("SELECT * FROM messages WHERE conv_id=? AND id>? AND deleted=0 ORDER BY id",
                             (conv["id"], after)).fetchall()
    else:
        rows = req.c.execute("SELECT * FROM (SELECT * FROM messages WHERE conv_id=? AND deleted=0 ORDER BY id DESC LIMIT 300) "
                             "ORDER BY id", (conv["id"],)).fetchall()
    if conv[f"{side}_unread"]:
        req.c.execute(f"UPDATE conversations SET {side}_unread=0 WHERE id=?", (conv["id"],))
    orders = {}
    out = {"messages": [message_json(req.c, m, side, orders) for m in rows], "now": api.now()}
    since = to_int(req.q("since"))
    if since:
        out["changes"] = [{"id": m["id"], "deleted": bool(m["deleted"]), "text": m["text"], "edited": bool(m["edited"])}
                          for m in req.c.execute("SELECT id, deleted, text, edited FROM messages "
                                                 "WHERE conv_id=? AND updated_at>=? AND id<=?", (conv["id"], since, after))]
    if req.q("full") or not after:
        out["chat"] = {"id": conv["id"], "side": side, "peer": peer_json(req.c, conv, side), "shopId": conv["shop_id"]}
    # order cards / receipts change state: give their fresh versions to an open chat
    if after:
        ids = [json.loads(r["data"]).get("orderId") for r in req.c.execute(
            "SELECT data FROM messages WHERE conv_id=? AND kind IN ('order','receipt')", (conv["id"],))]
        out["orders"] = {i: order_card(req.c, i) for i in set(filter(None, ids))}
        out["receipts"] = {r["id"]: json.loads(r["data"]).get("status") for r in req.c.execute(
            "SELECT id, data FROM messages WHERE conv_id=? AND kind='receipt'", (conv["id"],))}
    return out


@route("GET", r"/api/chats/(\d+)/attach", role="user")
def attach_options(req, cid):
    """what can be attached: the shop's products and the orders between these two"""
    conv, side = access(req, cid)
    items = req.c.execute("SELECT * FROM items WHERE shop_id=? AND active=1 ORDER BY id DESC LIMIT 200",
                          (conv["shop_id"],)).fetchall()
    orders = req.c.execute("SELECT id FROM orders WHERE user_id=? AND shop_id=? ORDER BY id DESC LIMIT 50",
                           (conv["user_id"], conv["shop_id"])).fetchall()
    return {"items": [api.item_json(i) for i in items], "orders": [order_card(req.c, o["id"]) for o in orders]}


def own_order(req, conv, oid):
    o = req.c.execute("SELECT * FROM orders WHERE id=? AND user_id=? AND shop_id=?",
                      (to_int(oid), conv["user_id"], conv["shop_id"])).fetchone()
    if not o:
        fail("Buyurtma topilmadi")
    return o


@route("POST", r"/api/chats/(\d+)/messages", role="user")
def send(req, cid):
    conv, side = access(req, cid)
    d = req.body
    kind = s(d.get("kind") or "text", 10)
    text = s(d.get("text"), MAX_TEXT)
    data = {}
    if kind == "text":
        if not text:
            fail("Xabar bo'sh")
    elif kind == "image":
        img = api.clean_image(d.get("image"))
        if not img or not img.startswith("/uploads/"):
            fail("Rasmni yuklang")
        data = {"image": img}
    elif kind == "voice":
        audio = str(d.get("audio") or "")
        if not re.fullmatch(r"/uploads/[A-Za-z0-9_-]+\.(webm|ogg|m4a|mp3)", audio):
            fail("Ovozli xabarni yuklang")
        data = {"audio": audio, "duration": to_int(d.get("duration"), 1, 1, MAX_VOICE)}
    elif kind == "item":
        it = req.c.execute("SELECT * FROM items WHERE id=? AND shop_id=?", (to_int(d.get("itemId")), conv["shop_id"])).fetchone()
        if not it:
            fail("Mahsulot topilmadi")
        imgs = json.loads(it["images"] or "[]")
        data = {"itemId": it["id"], "title": it["title"], "titleRu": it["title_ru"], "price": it["price"],
                "oldPrice": it["old_price"], "image": imgs[0] if imgs else "", "sku": it["sku"]}
    elif kind == "order":
        data = {"orderId": own_order(req, conv, d.get("orderId"))["id"]}
    elif kind == "receipt":
        if side != "user":
            fail("To'lov chekini faqat xaridor yuboradi")
        img = api.clean_image(d.get("image"))
        if not img or not img.startswith("/uploads/"):
            fail("Chek rasmini yuklang")
        try:
            amount = money(d.get("amount"))
        except ValueError:
            fail("Summa faqat raqam bo'lishi kerak")
        data = {"image": img, "amount": amount, "status": "pending"}
        if d.get("orderId"):
            data["orderId"] = own_order(req, conv, d.get("orderId"))["id"]
    else:
        fail("Noma'lum xabar turi")
    reply_to = to_int(d.get("replyTo"))
    if reply_to and not req.c.execute("SELECT 1 FROM messages WHERE id=? AND conv_id=? AND deleted=0 AND kind!='status'",
                                      (reply_to, conv["id"])).fetchone():
        fail("Javob berilayotgan xabar topilmadi")
    mid = add_message(req.c, conv, side, kind, text, data)
    if reply_to:
        req.c.execute("UPDATE messages SET reply_to=? WHERE id=?", (reply_to, mid))
    m = req.c.execute("SELECT * FROM messages WHERE id=?", (mid,)).fetchone()
    return 201, message_json(req.c, m, side, {})


def own_message(req, cid, mid):
    conv, side = access(req, cid)
    m = req.c.execute("SELECT * FROM messages WHERE id=? AND conv_id=? AND deleted=0", (int(mid), conv["id"])).fetchone()
    if not m:
        fail("Xabar topilmadi", 404)
    if m["sender"] != side:
        fail("Faqat o'z xabaringizni o'zgartira olasiz", 403)
    return conv, side, m


def refresh_last(c, conv):
    """after an edit / deletion: the chat list shows the newest message that is still there"""
    last = c.execute("SELECT * FROM messages WHERE conv_id=? AND deleted=0 ORDER BY id DESC LIMIT 1", (conv["id"],)).fetchone()
    text = preview(last["kind"], last["text"], json.loads(last["data"] or "{}"))[:200] if last else ""
    c.execute("UPDATE conversations SET last_text=? WHERE id=?", (text, conv["id"]))


@route("PUT", r"/api/chats/(\d+)/messages/(\d+)", role="user")
def edit_message(req, cid, mid):
    conv, side, m = own_message(req, cid, mid)
    if m["kind"] != "text":
        fail("Faqat matnli xabarni tahrirlash mumkin")
    if api.now() - m["created_at"] >= EDIT_WINDOW:
        fail("Xabarni faqat 48 soat ichida tahrirlash mumkin")
    text = s(req.body.get("text"), MAX_TEXT)
    if not text:
        fail("Xabar bo'sh")
    if text != m["text"]:
        req.c.execute("UPDATE messages SET text=?, edited=1, updated_at=? WHERE id=?", (text, api.now(), m["id"]))
        refresh_last(req.c, conv)
    return message_json(req.c, req.c.execute("SELECT * FROM messages WHERE id=?", (m["id"],)).fetchone(), side, {})


@route("DELETE", r"/api/chats/(\d+)/messages/(\d+)", role="user")
def delete_message(req, cid, mid):
    """deleted for both sides; the contents are wiped, only a tombstone row stays for syncing open chats"""
    conv, side, m = own_message(req, cid, mid)
    if m["kind"] in UNDELETABLE:
        fail("Buyurtma kartochkasini o'chirib bo'lmaydi")
    if m["kind"] == "receipt" and json.loads(m["data"] or "{}").get("status") != "pending":
        fail("Ko'rib chiqilgan to'lov chekini o'chirib bo'lmaydi")
    req.c.execute("UPDATE messages SET deleted=1, text='', data='{}', updated_at=? WHERE id=?", (api.now(), m["id"]))
    refresh_last(req.c, conv)
    return {"ok": True}


@route("POST", r"/api/chats/(\d+)/messages/(\d+)/(accept|reject)", role="user")
def act(req, cid, mid, action):
    """seller: accept / reject an order card or a payment receipt right in the chat"""
    conv, side = access(req, cid)
    if side != "shop":
        fail("Bu amal faqat sotuvchi uchun", 403)
    m = req.c.execute("SELECT * FROM messages WHERE id=? AND conv_id=?", (int(mid), conv["id"])).fetchone()
    if not m or m["kind"] not in ("order", "receipt"):
        fail("Xabar topilmadi", 404)
    data = json.loads(m["data"])
    if m["kind"] == "order":
        o = own_order(req, conv, data["orderId"])
        api.set_order_status(req, o, "confirmed" if action == "accept" else "cancelled", "seller")
    else:
        if data.get("status") != "pending":
            fail("Bu chek allaqachon ko'rib chiqilgan")
        data["status"] = "accepted" if action == "accept" else "rejected"
        req.c.execute("UPDATE messages SET data=? WHERE id=?", (json.dumps(data, ensure_ascii=False), m["id"]))
        add_message(req.c, conv, "shop", "status", "",
                    {"payment": data["status"], "amount": data.get("amount"), "orderId": data.get("orderId")})
    return get_chat(req, cid)
