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
import audit
import auth
import crm
import db
from web import fail, money, route, s, to_int

MAX_TEXT = 2000
MAX_VOICE = 300  # seconds
EDIT_WINDOW = 48 * 3600  # a text message can be edited for 48 hours
UNDELETABLE = ("order", "status", "crm", "review")  # order cards and system lines stay in the history
REPORT_REASONS = {"spam": "Spam yoki reklama", "insult": "Haqorat yoki qo'pollik", "fraud": "Firibgarlik",
                  "other": "Boshqa sabab"}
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
CREATE TABLE IF NOT EXISTS reports (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    message_id INTEGER NOT NULL REFERENCES messages(id) ON DELETE CASCADE,
    conv_id INTEGER NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
    reporter_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    reason TEXT NOT NULL,                   -- spam | insult | fraud | other
    comment TEXT NOT NULL DEFAULT '',
    snapshot TEXT NOT NULL DEFAULT '{}',    -- the message as it was reported (it may be deleted later)
    status TEXT NOT NULL DEFAULT 'new',     -- new | resolved | dismissed
    action TEXT NOT NULL DEFAULT '',        -- what the admin did: dismiss | delete | block
    created_at INTEGER NOT NULL,
    resolved_at INTEGER,
    resolved_by INTEGER,
    UNIQUE (message_id, reporter_id)
);
CREATE INDEX IF NOT EXISTS idx_reports_status ON reports(status, id);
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


PREVIEW = {"voice": "🎤 Ovozli xabar", "image": "📷 Rasm", "item": "🛍 Mahsulot", "order": "📦 Buyurtma", "receipt": "🧾 To'lov cheki",
           "payreq": "💳 To'lov rekvizitlari", "paycheck": "🧾 To'lov cheki", "review": "⭐ Buyurtmangizni baholang"}


def preview(kind, text, data):
    if kind == "status":
        if data.get("payment"):
            return "✅ To'lov tasdiqlandi" if data["payment"] == "accepted" else "❌ To'lov cheki rad etildi"
        return f"📦 Buyurtma #{data.get('orderId')}: {db.EVENT_LABELS.get(data.get('status'), '')}"
    if kind == "order":
        return f"📦 Buyurtma #{data.get('orderId')}"
    if kind == "item":
        return "🛍 " + data.get("title", "Mahsulot") + (f" ({data['variant']})" if data.get("variant") else "") + (f": {text}" if text else "")
    if kind == "deal":
        return "🤝 Kelishuv taklifi: " + data.get("title", "")
    if kind == "crm":
        ic, label = crm.CHAT_ACTIONS.get(data.get("action"), ("", ""))
        return f"{ic} {label}" + (f": {text}" if text else "")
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
    if kind == "crm" and data.get("action") == "delivered" and data.get("dealId"):
        import sales
        sales.ask_review(c, conv, data["dealId"])   # after the "delivered" line: rate the shop
    if sender == "user" and kind not in ("order", "receipt", "status", "deal", "paycheck"):
        # the buyer wrote -> lead in the seller's CRM
        line = None
        if kind == "item" and (data.get("variant") or data.get("qty")):   # what exactly they asked about
            line = {"itemId": data["itemId"], "title": data["title"] + (f" ({data['variant']})" if data.get("variant") else ""),
                    "qty": data.get("qty") or 1, "price": data["price"], "image": data.get("image", "")}
        crm.lead(c, conv["shop_id"], conv["user_id"], "chat", data.get("itemId") if kind == "item" else None, line)
    if notify and sender in SIDES:
        side = targets[0]
        if conv[f"{side}_unread"] == 0:  # don't spam: only the first unread message
            if side == "shop":
                to = c.execute("SELECT u.tg_id FROM shops sh JOIN users u ON u.id = sh.owner_id WHERE sh.id=?",
                               (conv["shop_id"],)).fetchone()
                import sales
                tos = sales.recipients(c, conv["shop_id"], to["tg_id"] if to else None)   # owner + managers
                frm = c.execute("SELECT name FROM users WHERE id=?", (conv["user_id"],)).fetchone()
            else:
                to = c.execute("SELECT tg_id FROM users WHERE id=?", (conv["user_id"],)).fetchone()
                tos = [to["tg_id"] if to else None]
                frm = c.execute("SELECT name FROM shops WHERE id=?", (conv["shop_id"],)).fetchone()
            for tg in tos:
                auth.notify_telegram(tg, f"💬 <b>{html.escape(frm['name'] if frm else '')}</b>: "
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
        import team
        if team.is_member(req.c, conv["shop_id"], req.user["id"]):
            team.ctx.actor = req.user["name"]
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
    import team
    my_shop, _ = team.shop_for(req.c, req.user)
    sid = my_shop["id"] if my_shop else 0
    shop = req.c.execute("SELECT COALESCE(SUM(shop_unread), 0) FROM conversations WHERE shop_id=?", (sid,)).fetchone()[0]
    out = {"user": user, "shop": shop, "latest": None}
    # the newest conversation with unread messages -> text of the browser notification
    row = req.c.execute("""SELECT c.*, CASE WHEN c.user_id=? AND c.user_unread > 0 THEN 'user' ELSE 'shop' END AS side
                           FROM conversations c
                           WHERE (c.user_id=? AND c.user_unread > 0) OR (c.shop_id=? AND c.shop_unread > 0)
                           ORDER BY c.updated_at DESC LIMIT 1""", (me, me, sid)).fetchone()
    if row:
        out["latest"] = {"id": row["id"], "side": row["side"], "name": peer_json(req.c, row, row["side"])["name"],
                         "text": row["last_text"], "at": row["updated_at"]}
    if req.user["role"] in ("admin", "moderator"):
        out["reports"] = req.c.execute("SELECT COUNT(*) FROM reports WHERE status='new'").fetchone()[0]
        out["moderation"] = req.c.execute("""SELECT (SELECT COUNT(*) FROM videos WHERE moderation='pending')
                                             + (SELECT COUNT(*) FROM items WHERE moderation='pending')""").fetchone()[0]
        import trust
        out["reports"] += trust.open_count(req.c)
        out["verify"] = trust.pending_verifications(req.c)
    return out


@route("GET", r"/api/chats", role="user")
def list_chats(req):
    side = "shop" if req.q("as") == "shop" else "user"
    if side == "shop":
        import team
        shop, _ = team.shop_for(req.c, req.user)
        if not shop:
            fail("Do'kon topilmadi", 404)
        rows = req.c.execute("SELECT * FROM conversations WHERE shop_id=? ORDER BY updated_at DESC LIMIT 300",
                             (shop["id"],)).fetchall()
    else:
        rows = req.c.execute("SELECT * FROM conversations WHERE user_id=? ORDER BY updated_at DESC LIMIT 300",
                             (req.user["id"],)).fetchall()
    wait = {}
    if side == "shop":
        import sales
        wait = {cv["id"]: t for cv, t in sales.waiting(req.c, shop["id"])}
    return [{"id": r["id"], "peer": peer_json(req.c, r, side), "last": r["last_text"], "at": r["updated_at"],
             "unread": r[f"{side}_unread"], "waitingSince": wait.get(r["id"])} for r in rows]


@route("GET", r"/api/chats/search", role="user")
def search_chats(req):
    """?q= -> conversations (own + the shop's) whose messages contain q: [{id, side, text, at}], newest first"""
    q = s(req.q("q"), 80)
    if len(q) < 2:
        return []
    import team
    shop, _ = team.shop_for(req.c, req.user)
    sid = shop["id"] if shop else 0
    like = "%" + q.replace("\\", "\\\\").replace("%", "\\%").replace("_", "\\_") + "%"
    out = {}
    for r in req.c.execute("""SELECT m.conv_id, m.text, m.created_at, c.shop_id FROM messages m
                              JOIN conversations c ON c.id = m.conv_id
                              WHERE m.deleted = 0 AND m.kind != 'status' AND m.text LIKE ? ESCAPE '\\'
                                AND (c.user_id = ? OR c.shop_id = ?)
                              ORDER BY m.id DESC LIMIT 300""", (like, req.user["id"], sid)):
        if r["conv_id"] not in out:
            out[r["conv_id"]] = {"id": r["conv_id"], "side": "shop" if r["shop_id"] == sid else "user",
                                 "text": r["text"][:200], "at": r["created_at"]}
    return list(out.values())[:60]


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


@route("POST", r"/api/chats/(\d+)/client", role="user")
def chat_client(req, cid):
    """the seller taps the buyer in the chat header -> the buyer's CRM card"""
    conv, side = access(req, cid)
    if side != "shop":
        fail("Faqat sotuvchi uchun", 403)
    cl = crm.client_for(req.c, conv["shop_id"], conv["user_id"], touch=False)
    if not cl:
        fail("Xaridor topilmadi", 404)
    return {"id": cl}


@route("GET", r"/api/chats/(\d+)/deal", role="user")
def chat_deal(req, cid):
    """the CRM deal of this chat: the seller gets the commands, the buyer the state of the order"""
    conv, side = access(req, cid)
    if api.CHECKOUT:
        return {"deal": None, "enabled": False}
    d = crm.chat_deal(req.c, conv["shop_id"], conv["user_id"], req.q("dealId"))
    out = {"enabled": True, "deal": crm.chat_deal_json(req.c, d, side),
           "deals": crm.chat_deal_list(req.c, conv["shop_id"], conv["user_id"])}
    if side == "shop":
        out.update(actions={k: {"icon": i, "label": l} for k, (i, l) in crm.CHAT_ACTIONS.items()},
                   lostReasons=crm.LOST_REASONS, returnReasons=crm.RETURN_REASONS,
                   stages=dict(crm.STAGES), payments=crm.PAYMENTS, canStart=not d)
    return out


@route("POST", r"/api/chats/(\d+)/deal", role="user")
def chat_deal_action(req, cid):
    """seller's command from the chat: {action, reason, amount, note} -> deal updated + a status line for the buyer"""
    conv, side = access(req, cid)
    if side != "shop":
        fail("Bu amal faqat sotuvchi uchun", 403)
    if api.CHECKOUT:
        fail("Saytda buyurtmalar alohida boshqariladi")
    d = req.body
    try:
        amount = money(d.get("amount")) if str(d.get("amount") or "").strip() else None
    except ValueError:
        fail("Summa faqat raqam bo'lishi kerak")
    note = s(d.get("note"), 500)
    if note:
        import moderation
        moderation.guard(req, note)
    deal, data = crm.chat_action(req.c, conv["shop_id"], conv["user_id"], d.get("action"), s(d.get("reason"), 20), amount,
                                 d.get("dealId"), d.get("delivery"))
    mid = add_message(req.c, conv, "shop", "crm", note, data)
    m = req.c.execute("SELECT * FROM messages WHERE id=?", (mid,)).fetchone()
    return {"deal": crm.chat_deal_json(req.c, deal, "shop"), "message": message_json(req.c, m, "shop", {}),
            "deals": crm.chat_deal_list(req.c, conv["shop_id"], conv["user_id"])}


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
    items = req.c.execute("SELECT * FROM items WHERE shop_id=? AND active=1 AND moderation='approved' ORDER BY id DESC LIMIT 200",
                          (conv["shop_id"],)).fetchall()
    orders = req.c.execute("SELECT id FROM orders WHERE user_id=? AND shop_id=? ORDER BY id DESC LIMIT 50",
                           (conv["user_id"], conv["shop_id"])).fetchall()
    return {"items": [api.item_json(i, None, req.c) for i in items], "orders": [order_card(req.c, o["id"]) for o in orders]}


def own_order(req, conv, oid):
    o = req.c.execute("SELECT * FROM orders WHERE id=? AND user_id=? AND shop_id=?",
                      (to_int(oid), conv["user_id"], conv["shop_id"])).fetchone()
    if not o:
        fail("Buyurtma topilmadi")
    return o


def item_choice(c, it, opts, qty):
    """what the buyer picked on a product before asking about it: some or all option values, quantity.
    -> {"opts": [{"name", "value"}], "variant": "qora, XL", "qty"} plus the variant's price / SKU when it is fully chosen"""
    out = {}
    options = json.loads(it["options"] or "[]")
    picked = []
    if options and isinstance(opts, list):
        for o, v in zip(options, opts):
            v = s(v, 60)
            if not v:
                continue
            if v not in [x.get("uz") for x in o.get("values", [])]:
                fail("Bunday variant yo'q")
            picked.append((o, v))
    if picked:
        out["opts"] = [{"name": o["name"].get("uz", ""), "value": v} for o, v in picked]
        out["variant"] = ", ".join(v for _, v in picked)
        if len(picked) == len(options):
            vr = c.execute("SELECT * FROM item_variants WHERE item_id=? AND vkey=?",
                           (it["id"], "|".join(v for _, v in picked))).fetchone()
            if vr:
                out.update(price=vr["price"], oldPrice=vr["old_price"], sku=vr["sku"] or it["sku"],
                           variantId=vr["id"], inStock=bool(vr["active"]) and vr["stock"] > 0)
            else:
                out["inStock"] = False
    n = to_int(qty, 1, 1, 999)
    if n > 1:
        out["qty"] = n
    return out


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
        import moderation
        moderation.guard(req, text)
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
        data.update(item_choice(req.c, it, d.get("opts"), d.get("qty")))
        if text:   # the buyer's question about this product goes under the card
            import moderation
            moderation.guard(req, text)
    elif kind == "deal":
        # buyer's offer: product, variant, quantity, contacts -> a card in the chat + the deal in the seller's CRM
        if side != "user":
            fail("Kelishuv taklifini xaridor yuboradi")
        it = req.c.execute("SELECT * FROM items WHERE id=? AND shop_id=? AND active=1 AND moderation='approved'",
                           (to_int(d.get("itemId")), conv["shop_id"])).fetchone()
        if not it:
            fail("Mahsulot topilmadi")
        price, variant = it["price"], ""
        if json.loads(it["options"] or "[]"):
            v = req.c.execute("SELECT * FROM item_variants WHERE id=? AND item_id=? AND active=1",
                              (to_int(d.get("variantId")), it["id"])).fetchone()
            if not v:
                fail("Variantni tanlang (rang, o'lcham…)")
            price, variant = v["price"], v["vkey"].replace("|", ", ")
        qty = to_int(d.get("qty"), 1, 1, 999)
        phone = api.norm_phone(d.get("phone"))
        if not phone:
            fail("Telefon raqamingizni kiriting. Masalan: +998 90 123 45 67")
        imgs = json.loads(it["images"] or "[]")
        data = {"itemId": it["id"], "title": it["title"], "titleRu": it["title_ru"], "image": imgs[0] if imgs else "",
                "price": price, "qty": qty, "variant": variant, "phone": phone,
                "address": s(d.get("address"), 200), "note": s(d.get("note"), 500)}
        data["dealId"] = crm.offer(req.c, conv["shop_id"], conv["user_id"], data)
        text = ""
    elif kind in ("payreq", "paycheck"):
        import sales
        data = sales.chat_kind(req, conv, side, kind, d)
    elif kind in ("order", "receipt") and not api.CHECKOUT:
        fail("Saytda buyurtma va to'lov o'chirilgan")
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


# ================================================================ reports (complaints about a message)
@route("POST", r"/api/chats/(\d+)/messages/(\d+)/report", role="user")
def report_message(req, cid, mid):
    conv, side = access(req, cid)
    m = req.c.execute("SELECT * FROM messages WHERE id=? AND conv_id=? AND deleted=0", (int(mid), conv["id"])).fetchone()
    if not m:
        fail("Xabar topilmadi", 404)
    if m["sender"] == side or m["sender"] not in SIDES:
        fail("Faqat suhbatdoshning xabari ustidan shikoyat qilish mumkin")
    reason = req.body.get("reason")
    if reason not in REPORT_REASONS:
        fail("Shikoyat sababini tanlang")
    comment = s(req.body.get("comment"), 500)
    if reason == "other" and not comment:
        fail("Sababni qisqacha yozing")
    if req.c.execute("SELECT 1 FROM reports WHERE message_id=? AND reporter_id=?", (m["id"], req.user["id"])).fetchone():
        fail("Siz bu xabar ustidan allaqachon shikoyat qilgansiz")
    snap = {"kind": m["kind"], "text": m["text"], "data": json.loads(m["data"] or "{}"), "sender": m["sender"],
            "createdAt": m["created_at"]}
    req.c.execute("""INSERT INTO reports (message_id, conv_id, reporter_id, reason, comment, snapshot, created_at)
                     VALUES (?,?,?,?,?,?,?)""",
                  (m["id"], conv["id"], req.user["id"], reason, comment, json.dumps(snap, ensure_ascii=False), api.now()))
    return {"ok": True}


def sender_json(c, conv, sender):
    """who wrote the reported message: a buyer (user) or a shop (and its owner)"""
    if sender == "shop":
        sh = c.execute("""SELECT sh.id, sh.name, sh.slug, sh.logo, sh.status, u.id AS uid, u.name AS uname, u.blocked
                          FROM shops sh JOIN users u ON u.id = sh.owner_id WHERE sh.id=?""", (conv["shop_id"],)).fetchone()
        return {"type": "shop", "name": sh["name"], "slug": sh["slug"], "avatar": sh["logo"], "shopId": sh["id"],
                "userId": sh["uid"], "owner": sh["uname"], "blocked": sh["status"] == "blocked" or bool(sh["blocked"])}
    u = c.execute("SELECT id, name, avatar, phone, blocked FROM users WHERE id=?", (conv["user_id"],)).fetchone()
    return {"type": "user", "name": u["name"] or "Xaridor", "avatar": u["avatar"], "phone": u["phone"],
            "userId": u["id"], "blocked": bool(u["blocked"])}


def report_json(c, r):
    conv = c.execute("SELECT * FROM conversations WHERE id=?", (r["conv_id"],)).fetchone()
    snap = json.loads(r["snapshot"] or "{}")
    m = c.execute("SELECT deleted FROM messages WHERE id=?", (r["message_id"],)).fetchone()
    reporter = c.execute("SELECT id, name, avatar FROM users WHERE id=?", (r["reporter_id"],)).fetchone()
    # a few messages before the reported one, so the admin sees the context
    ctx = c.execute("""SELECT sender, kind, text, data, created_at FROM messages
                       WHERE conv_id=? AND id<? AND deleted=0 ORDER BY id DESC LIMIT 4""",
                    (r["conv_id"], r["message_id"])).fetchall()
    sender = snap.get("sender", "user")
    return {"id": r["id"], "reason": r["reason"], "reasonLabel": REPORT_REASONS.get(r["reason"], r["reason"]),
            "comment": r["comment"], "status": r["status"], "action": r["action"], "createdAt": r["created_at"],
            "resolvedAt": r["resolved_at"],
            "message": {"id": r["message_id"], "kind": snap.get("kind"), "text": snap.get("text", ""),
                        "image": (snap.get("data") or {}).get("image", ""), "audio": (snap.get("data") or {}).get("audio", ""),
                        "preview": preview(snap.get("kind", "text"), snap.get("text", ""), snap.get("data") or {}),
                        "createdAt": snap.get("createdAt"), "deleted": not m or bool(m["deleted"])},
            "sender": sender_json(c, conv, sender) if conv else None,
            "reporter": {"id": reporter["id"], "name": reporter["name"] or "—", "avatar": reporter["avatar"]} if reporter else None,
            "context": [{"mine": x["sender"] == sender, "system": x["sender"] not in SIDES, "createdAt": x["created_at"],
                         "text": x["text"] if x["kind"] == "text" else preview(x["kind"], x["text"], json.loads(x["data"] or "{}"))}
                        for x in reversed(ctx)]}


@route("GET", r"/api/admin/reports", role="staff")
def admin_reports(req):
    st = req.q("status") or "new"
    where = "WHERE status='new'" if st == "new" else "WHERE status!='new'" if st == "done" else ""
    rows = req.c.execute(f"SELECT * FROM reports {where} ORDER BY id DESC LIMIT 200").fetchall()
    return [report_json(req.c, r) for r in rows]


@route("POST", r"/api/admin/reports/(\d+)", role="staff")
def admin_report_action(req, rid):
    """dismiss: nothing wrong; delete: remove the message; block: remove it and block the sender (user or shop)"""
    r = req.c.execute("SELECT * FROM reports WHERE id=?", (int(rid),)).fetchone()
    if not r:
        fail("Shikoyat topilmadi", 404)
    action = req.body.get("action")
    if action not in ("dismiss", "delete", "block"):
        fail("Noto'g'ri amal")
    conv = req.c.execute("SELECT * FROM conversations WHERE id=?", (r["conv_id"],)).fetchone()
    who = sender_json(req.c, conv, json.loads(r["snapshot"] or "{}").get("sender", "user")) if conv else None
    if action == "block" and who and who["userId"] == req.user["id"]:
        fail("O'zingizni bloklay olmaysiz")
    if action in ("delete", "block"):
        req.c.execute("UPDATE messages SET deleted=1, text='', data='{}', updated_at=? WHERE id=?", (api.now(), r["message_id"]))
        if conv:
            refresh_last(req.c, conv)
    if action == "block" and who:
        if who["type"] == "shop":
            req.c.execute("UPDATE shops SET status='blocked' WHERE id=?", (who["shopId"],))
        else:
            req.c.execute("UPDATE users SET blocked=1, block_reason=? WHERE id=?", ("Shikoyat: " + REPORT_REASONS.get(r["reason"], r["reason"]), who["userId"]))
            req.c.execute("UPDATE sessions SET expires_at=? WHERE user_id=? AND expires_at > ?", (api.now(), who["userId"], api.now()))
    audit.log(req, "report." + action, "report", r["id"], (who or {}).get("name", ""), reason=r["reason"],
              sender=who and {"type": who["type"], "userId": who.get("userId"), "shopId": who.get("shopId")})
    status = "dismissed" if action == "dismiss" else "resolved"
    # one decision closes every open report about the same message
    req.c.execute("""UPDATE reports SET status=?, action=?, resolved_at=?, resolved_by=?
                     WHERE (id=? OR message_id=?) AND status='new'""",
                  (status, action, api.now(), req.user["id"], r["id"], r["message_id"]))
    return report_json(req.c, req.c.execute("SELECT * FROM reports WHERE id=?", (r["id"],)).fetchone())
