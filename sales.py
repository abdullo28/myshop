"""Seller tools on top of the CRM: what helps to sell more and answer faster.

- shop preferences (payment details, reminders, review requests, repeat sales)
- quick-reply templates for the chat
- payment details card in the chat + the buyer's payment receipt
- reviews after delivery (rating shown on the shop page)
- reminders: buyers waiting for an answer
- repeat sales: a follow-up task some days after a sale
- client segments + a message to a whole segment
- reports and Excel export
"""
import json
import re
import time

import api
import auth
import crm
import db
from web import fail, own, route, s, to_int

SCHEMA = """
CREATE TABLE IF NOT EXISTS shop_prefs (
    shop_id INTEGER PRIMARY KEY REFERENCES shops(id) ON DELETE CASCADE,
    data TEXT NOT NULL DEFAULT '{}'
);
CREATE TABLE IF NOT EXISTS reply_templates (
    id INTEGER PRIMARY KEY,
    shop_id INTEGER NOT NULL REFERENCES shops(id) ON DELETE CASCADE,
    title TEXT NOT NULL DEFAULT '',
    text TEXT NOT NULL,
    sort INTEGER NOT NULL DEFAULT 0,
    created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_reply_templates_shop ON reply_templates(shop_id, sort);
CREATE TABLE IF NOT EXISTS shop_reviews (
    id INTEGER PRIMARY KEY,
    shop_id INTEGER NOT NULL REFERENCES shops(id) ON DELETE CASCADE,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    deal_id INTEGER NOT NULL UNIQUE,
    rating INTEGER NOT NULL,
    text TEXT NOT NULL DEFAULT '',
    reply TEXT NOT NULL DEFAULT '',
    hidden INTEGER NOT NULL DEFAULT 0,
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_shop_reviews_shop ON shop_reviews(shop_id, created_at);
CREATE TABLE IF NOT EXISTS broadcasts (
    id INTEGER PRIMARY KEY,
    shop_id INTEGER NOT NULL REFERENCES shops(id) ON DELETE CASCADE,
    segment TEXT NOT NULL,
    text TEXT NOT NULL,
    sent INTEGER NOT NULL DEFAULT 0,
    created_at INTEGER NOT NULL
);
"""

DEFAULT_PREFS = {
    "payment": {"card": "", "holder": "", "click": "", "payme": "", "note": ""},
    "replyHours": 1,       # remind in Telegram when a buyer waits longer than this (0 = off)
    "reviewAsk": True,     # after "delivered": ask the buyer to rate the shop
    "repeatDays": 30,      # a "repeat sale" task this many days after a sale (0 = off)
}
DEFAULT_TEMPLATES = [
    ("Salomlashish", "Assalomu alaykum, {ism}! Murojaatingiz uchun rahmat. Sizga qanday yordam bera olaman?"),
    ("Mavjud", "Ha, bu mahsulot hozir bor. Qaysi rang va o'lcham kerak?"),
    ("Yetkazish", "Toshkent bo'ylab yetkazib berish 1 kun ichida. Viloyatlarga — 2–3 kun, pochta yoki BTS orqali."),
    ("To'lov", "To'lovni karta orqali qilishingiz mumkin: {karta}. To'lagach, chek rasmini shu yerga yuboring."),
    ("Rahmat", "Xaridingiz uchun rahmat, {ism}! Yana kutib qolamiz — {dokon}."),
]
MAX_TEMPLATES = 50
REPLY_HOURS = (0, 1, 2, 4, 12, 24)
CARD_RE = re.compile(r"\d{16}")


def init():
    c = db.connect()
    try:
        c.executescript(SCHEMA)
        db._add_column(c, "conversations", "reminded_at", "INTEGER")   # last "the buyer is waiting" reminder
        c.commit()
    finally:
        c.close()


init()


# ================================================================ preferences
def prefs(c, shop_id):
    r = c.execute("SELECT data FROM shop_prefs WHERE shop_id=?", (shop_id,)).fetchone()
    out = json.loads(json.dumps(DEFAULT_PREFS))
    if r:
        saved = json.loads(r["data"] or "{}")
        out.update({k: v for k, v in saved.items() if k in DEFAULT_PREFS and k != "payment"})
        out["payment"].update({k: v for k, v in (saved.get("payment") or {}).items() if k in DEFAULT_PREFS["payment"]})
    return out


def save_prefs(c, shop_id, p):
    r = c.execute("SELECT data FROM shop_prefs WHERE shop_id=?", (shop_id,)).fetchone()
    data = json.loads(r["data"]) if r else {}   # keeps internal flags (templatesSeeded)
    data.update(p)
    c.execute("INSERT INTO shop_prefs (shop_id, data) VALUES (?, ?) ON CONFLICT(shop_id) DO UPDATE SET data=excluded.data",
              (shop_id, json.dumps(data, ensure_ascii=False)))


def clean_link(v, hosts):
    v = s(v, 200)
    if not v:
        return ""
    if not v.startswith("https://") or not any(re.match(rf"https://([a-z0-9-]+\.)*{re.escape(h)}(/|$)", v) for h in hosts):
        fail("To'lov havolasi " + " yoki ".join(hosts) + " manzilida bo'lishi kerak")
    return v


@route("GET", r"/api/crm/prefs", role="seller")
def get_prefs(req):
    return prefs(req.c, req.shop["id"])


@route("PUT", r"/api/crm/prefs", role="seller")
def put_prefs(req):
    d = req.body
    p = prefs(req.c, req.shop["id"])
    if "payment" in d and not req.member:   # payment details: the owner only
        pay = d.get("payment") or {}
        card = re.sub(r"\D", "", str(pay.get("card") or ""))
        if card and not CARD_RE.fullmatch(card):
            fail("Karta raqami 16 ta raqamdan iborat bo'lishi kerak")
        p["payment"] = {"card": card, "holder": s(pay.get("holder"), 60),
                        "click": clean_link(pay.get("click"), ["click.uz"]),
                        "payme": clean_link(pay.get("payme"), ["payme.uz"]), "note": s(pay.get("note"), 200)}
    if "replyHours" in d:
        p["replyHours"] = to_int(d.get("replyHours"), 1, 0, 24)
        if p["replyHours"] not in REPLY_HOURS:
            fail("Noto'g'ri vaqt")
    if "reviewAsk" in d:
        p["reviewAsk"] = bool(d.get("reviewAsk"))
    if "repeatDays" in d:
        p["repeatDays"] = to_int(d.get("repeatDays"), 30, 0, 365)
    save_prefs(req.c, req.shop["id"], p)
    return p


# ================================================================ quick replies
def template_json(r):
    return {"id": r["id"], "title": r["title"], "text": r["text"]}


def templates(c, shop_id):
    rows = c.execute("SELECT * FROM reply_templates WHERE shop_id=? ORDER BY sort, id", (shop_id,)).fetchall()
    if not rows and not prefs_flag(c, shop_id, "templatesSeeded"):
        t = api.now()
        for i, (title, text) in enumerate(DEFAULT_TEMPLATES):
            c.execute("INSERT INTO reply_templates (shop_id, title, text, sort, created_at) VALUES (?,?,?,?,?)",
                      (shop_id, title, text, i, t))
        set_flag(c, shop_id, "templatesSeeded")
        rows = c.execute("SELECT * FROM reply_templates WHERE shop_id=? ORDER BY sort, id", (shop_id,)).fetchall()
    return [template_json(r) for r in rows]


def prefs_flag(c, shop_id, key):
    r = c.execute("SELECT data FROM shop_prefs WHERE shop_id=?", (shop_id,)).fetchone()
    return bool(r and json.loads(r["data"] or "{}").get(key))


def set_flag(c, shop_id, key):
    r = c.execute("SELECT data FROM shop_prefs WHERE shop_id=?", (shop_id,)).fetchone()
    data = json.loads(r["data"]) if r else {}
    data[key] = True
    c.execute("INSERT INTO shop_prefs (shop_id, data) VALUES (?, ?) ON CONFLICT(shop_id) DO UPDATE SET data=excluded.data",
              (shop_id, json.dumps(data, ensure_ascii=False)))


def clean_template(req):
    title, text = s(req.body.get("title"), 40), s(req.body.get("text"), 1000)
    if not text:
        fail("Javob matnini yozing")
    import moderation
    moderation.guard(req, title, text)
    return title, text


@route("GET", r"/api/crm/templates", role="seller")
def list_templates(req):
    return templates(req.c, req.shop["id"])


@route("POST", r"/api/crm/templates", role="seller")
def add_template(req):
    title, text = clean_template(req)
    sid = req.shop["id"]
    templates(req.c, sid)   # seeds the defaults first, so a new shop doesn't lose them
    n = req.c.execute("SELECT COUNT(*), COALESCE(MAX(sort), 0) FROM reply_templates WHERE shop_id=?", (sid,)).fetchone()
    if n[0] >= MAX_TEMPLATES:
        fail(f"Ko'pi bilan {MAX_TEMPLATES} ta tayyor javob")
    tid = req.c.execute("INSERT INTO reply_templates (shop_id, title, text, sort, created_at) VALUES (?,?,?,?,?)",
                        (sid, title, text, n[1] + 1, api.now())).lastrowid
    return 201, template_json(req.c.execute("SELECT * FROM reply_templates WHERE id=?", (tid,)).fetchone())


def own_template(req, tid):
    return own(req, "reply_templates", tid, "Tayyor javob topilmadi")


@route("PUT", r"/api/crm/templates/(\d+)", role="seller")
def edit_template(req, tid):
    r = own_template(req, tid)
    title, text = clean_template(req)
    req.c.execute("UPDATE reply_templates SET title=?, text=? WHERE id=?", (title, text, r["id"]))
    return template_json(req.c.execute("SELECT * FROM reply_templates WHERE id=?", (r["id"],)).fetchone())


@route("DELETE", r"/api/crm/templates/(\d+)", role="seller")
def delete_template(req, tid):
    r = own_template(req, tid)
    req.c.execute("DELETE FROM reply_templates WHERE id=?", (r["id"],))
    return {"ok": True}


# ================================================================ chat: payment details + the buyer's receipt
def payment_data(c, shop_id, amount, deal_id):
    pay = prefs(c, shop_id)["payment"]
    if not (pay["card"] or pay["click"] or pay["payme"]):
        fail("Avval CRM sozlamalarida to'lov rekvizitlarini kiriting")
    return {"amount": amount, "dealId": deal_id, **pay}


def chat_kind(req, conv, side, kind, d):
    """message kinds of this module: payreq (seller), paycheck (buyer) -> the message data"""
    if kind == "payreq":
        if side != "shop":
            fail("To'lov rekvizitlarini sotuvchi yuboradi")
        deal = crm.chat_deal(req.c, conv["shop_id"], conv["user_id"], d.get("dealId"))
        try:
            amount = int(str(d.get("amount") or "").replace(" ", "") or (deal["total"] if deal else 0))
        except ValueError:
            fail("Summa faqat raqam bo'lishi kerak")
        if amount < 0 or amount > 1_000_000_000:
            fail("Summa noto'g'ri")
        return payment_data(req.c, conv["shop_id"], amount, deal["id"] if deal else None)
    if kind == "paycheck":
        if side != "user":
            fail("To'lov chekini xaridor yuboradi")
        img = api.clean_image(d.get("image"))
        if not img or not img.startswith("/uploads/"):
            fail("Chek rasmini yuklang")
        deal = crm.chat_deal(req.c, conv["shop_id"], conv["user_id"], d.get("dealId"))
        try:
            amount = int(str(d.get("amount") or "").replace(" ", "") or 0)
        except ValueError:
            fail("Summa faqat raqam bo'lishi kerak")
        if deal:
            crm.event(req.c, conv["shop_id"], deal["id"], deal["client_id"], "receipt", "", image=img, amount=amount)
        return {"image": img, "amount": amount, "dealId": deal["id"] if deal else None}
    return None


# ================================================================ reviews
def review_json(r, with_user=True):
    out = {"id": r["id"], "rating": r["rating"], "text": r["text"], "reply": r["reply"], "createdAt": r["created_at"],
           "dealId": r["deal_id"]}
    if with_user:
        out["user"] = (r["uname"] or "Xaridor").split()[0]
    return out


shop_rating = api.shop_rating


def ask_review(c, conv, deal_id):
    """after "delivered" in the chat: a card where the buyer rates the shop"""
    deal = c.execute("SELECT * FROM crm_deals WHERE id=?", (deal_id,)).fetchone()
    if not deal or not prefs(c, conv["shop_id"])["reviewAsk"]:
        return
    if c.execute("SELECT 1 FROM shop_reviews WHERE deal_id=?", (deal_id,)).fetchone():
        return
    if c.execute("SELECT 1 FROM messages WHERE conv_id=? AND kind='review' AND json_extract(data, '$.dealId')=?",
                 (conv["id"], deal_id)).fetchone():
        return   # delivered, returned, delivered again: ask once
    import chat
    chat.add_message(c, conv, "shop", "review", "", {"dealId": deal_id, **crm.deal_brief(deal)}, notify=False)


@route("POST", r"/api/deals/(\d+)/review", role="user")
def post_review(req, did):
    """the buyer rates a delivered order (and may change the rating later)"""
    deal = req.c.execute("""SELECT d.* FROM crm_deals d JOIN crm_clients cl ON cl.id = d.client_id
                            WHERE d.id=? AND cl.user_id=?""", (to_int(did), req.user["id"])).fetchone()
    if not deal:
        fail("Buyurtma topilmadi", 404)
    if deal["stage"] != "won":
        fail("Buyurtma yetkazilgandan keyin baholash mumkin")
    rating = to_int(req.body.get("rating"))
    if not 1 <= rating <= 5:
        fail("Bahoni tanlang: 1 dan 5 gacha")
    text = s(req.body.get("text"), 1000)
    if text:
        import moderation
        moderation.guard(req, text)
    t = api.now()
    old = req.c.execute("SELECT * FROM shop_reviews WHERE deal_id=?", (deal["id"],)).fetchone()
    if old:
        req.c.execute("UPDATE shop_reviews SET rating=?, text=?, updated_at=? WHERE id=?", (rating, text, t, old["id"]))
    else:
        req.c.execute("""INSERT INTO shop_reviews (shop_id, user_id, deal_id, rating, text, created_at, updated_at)
                         VALUES (?,?,?,?,?,?,?)""", (deal["shop_id"], req.user["id"], deal["id"], rating, text, t, t))
    crm.event(req.c, deal["shop_id"], deal["id"], deal["client_id"], "review", text, rating=rating)
    # the rating card in the chat now shows what was given
    req.c.execute("""UPDATE messages SET data = json_set(data, '$.rating', ?, '$.text', ?) WHERE kind='review'
                     AND json_extract(data, '$.dealId')=?""", (rating, text, deal["id"]))
    return {"rating": rating, "text": text, "shop": shop_rating(req.c, deal["shop_id"])}


@route("GET", r"/api/shops/(\d+)/reviews")
def shop_reviews(req, sid):
    rows = req.c.execute("""SELECT r.*, u.name AS uname FROM shop_reviews r JOIN users u ON u.id = r.user_id
                            WHERE r.shop_id=? AND r.hidden=0 ORDER BY r.created_at DESC LIMIT 100""", (to_int(sid),)).fetchall()
    return {"rating": shop_rating(req.c, to_int(sid)), "reviews": [review_json(r) for r in rows]}


@route("GET", r"/api/crm/reviews", role="seller")
def my_reviews(req):
    rows = req.c.execute("""SELECT r.*, u.name AS uname, cl.id AS client_id FROM shop_reviews r JOIN users u ON u.id = r.user_id
                            LEFT JOIN crm_clients cl ON cl.shop_id = r.shop_id AND cl.user_id = r.user_id
                            WHERE r.shop_id=? ORDER BY r.created_at DESC LIMIT 300""", (req.shop["id"],)).fetchall()
    return {"rating": shop_rating(req.c, req.shop["id"]),
            "reviews": [{**review_json(r), "user": r["uname"], "clientId": r["client_id"]} for r in rows]}


@route("PUT", r"/api/crm/reviews/(\d+)", role="seller")
def reply_review(req, rid):
    r = own(req, "shop_reviews", rid, "Sharh topilmadi")
    reply = s(req.body.get("reply"), 1000)
    if reply:
        import moderation
        moderation.guard(req, reply)
    req.c.execute("UPDATE shop_reviews SET reply=? WHERE id=?", (reply, r["id"]))
    return {"reply": reply}


# ================================================================ after a sale: repeat-sale task
REPEAT_TASK = "Qayta sotuv: yangi mahsulotlarni taklif qiling"


def on_won(c, deal):
    days = prefs(c, deal["shop_id"])["repeatDays"]
    if not days:
        return
    if c.execute("SELECT 1 FROM crm_tasks WHERE deal_id=? AND text=?", (deal["id"], REPEAT_TASK)).fetchone():
        return
    crm.add_task(c, deal["shop_id"], deal["id"], deal["client_id"], "write", REPEAT_TASK, api.now() + days * 86400)


# ================================================================ buyers waiting for an answer
def waiting(c, shop_id, hours=None):
    """chats where the buyer wrote last and the shop hasn't answered: [(conv, since)]"""
    rows = c.execute("""SELECT cv.*, (SELECT MIN(m.created_at) FROM messages m WHERE m.conv_id = cv.id AND m.sender='user'
                                     AND m.deleted=0 AND m.id > COALESCE((SELECT MAX(x.id) FROM messages x
                                         WHERE x.conv_id = cv.id AND x.sender='shop'), 0)) AS since
                        FROM conversations cv WHERE cv.shop_id=? AND cv.shop_unread > 0""", (shop_id,)).fetchall()
    out = [(r, r["since"]) for r in rows if r["since"]]
    if hours:
        out = [(r, t) for r, t in out if t <= api.now() - hours * 3600]
    return out


@route("GET", r"/api/crm/waiting", role="seller")
def get_waiting(req):
    return [{"convId": r["id"], "since": t} for r, t in waiting(req.c, req.shop["id"])]


def remind_waiting(c):
    """Telegram: «N buyers are waiting for your answer» — once per waiting chat"""
    for sh in c.execute("""SELECT s.id, s.name, u.tg_id FROM shops s JOIN users u ON u.id = s.owner_id
                           WHERE EXISTS (SELECT 1 FROM conversations cv WHERE cv.shop_id = s.id AND cv.shop_unread > 0)""").fetchall():
        hours = prefs(c, sh["id"])["replyHours"]
        if not hours:
            continue
        late = [(r, t) for r, t in waiting(c, sh["id"], hours) if not r["reminded_at"] or r["reminded_at"] < t]
        if not late:
            continue
        for r, _ in late:
            c.execute("UPDATE conversations SET reminded_at=? WHERE id=?", (api.now(), r["id"]))
        c.commit()
        names = []
        for r, t in late[:5]:
            u = c.execute("SELECT name FROM users WHERE id=?", (r["user_id"],)).fetchone()
            names.append(f"• {api.html.escape(u['name'] if u else '—')} — {max(1, (api.now() - t) // 3600)} soat")
        link = (__import__("social").PUBLIC_URL or "")
        for tg in recipients(c, sh["id"], sh["tg_id"]):
            auth.notify_telegram(tg, f"⏳ <b>{len(late)} ta xaridor javob kutmoqda</b>\n" + "\n".join(names) +
                                 (f"\n{link}/seller/chats" if link else ""))


def recipients(c, shop_id, owner_tg):
    """Telegram ids to notify for a shop: the owner (+ staff, when the team module is on)"""
    out = [owner_tg] if owner_tg else []
    try:
        out += [r["tg_id"] for r in c.execute("""SELECT u.tg_id FROM shop_members m JOIN users u ON u.id = m.user_id
                                                 WHERE m.shop_id=? AND u.tg_id IS NOT NULL""", (shop_id,))]
    except Exception:   # the team table doesn't exist yet
        pass
    return out


# ================================================================ client segments + a message to a segment
SEGMENTS = {
    "vip": "VIP mijozlar",
    "regular": "Doimiy mijozlar",
    "sleeping": "Uxlab qolganlar",
    "asked": "So'rab, olmaganlar",
    "new": "Hali sotib olmaganlar",
    "all": "Hammasi",
}
VIP_SUM = 1_000_000    # bought for this much in total…
VIP_COUNT = 3          # …or this many times
SLEEP_DAYS = 60
BROADCAST_GAP = 6 * 3600
BROADCAST_MAX = 300


def client_rows(c, shop_id):
    """every client of the shop with what they bought and whether the shop can write to them in the chat"""
    t = api.now()
    return c.execute(f"""
        SELECT cl.id, cl.name, cl.phone, cl.user_id, cl.tags,
               (SELECT cv.id FROM conversations cv WHERE cv.shop_id = cl.shop_id AND cv.user_id = cl.user_id) AS conv_id,
               COUNT(CASE WHEN d.stage = 'won' THEN 1 END) AS won_n,
               COALESCE(SUM(CASE WHEN d.stage = 'won' THEN d.total END), 0) AS won_sum,
               MAX(CASE WHEN d.stage = 'won' THEN d.closed_at END) AS last_won,
               COUNT(CASE WHEN d.stage = 'lost' THEN 1 END) AS lost_n,
               COUNT(CASE WHEN d.stage IN ('new', 'talking') AND COALESCE(d.activity_at, d.updated_at) < {t - crm.STALE_DAYS * 86400}
                          THEN 1 END) AS stale_n,
               MAX(COALESCE(d.activity_at, d.updated_at, cl.updated_at)) AS last_at
        FROM crm_clients cl LEFT JOIN crm_deals d ON d.client_id = cl.id
        WHERE cl.shop_id=? GROUP BY cl.id ORDER BY last_at DESC""", (shop_id,)).fetchall()


def in_segment(r, seg):
    if seg == "all":
        return True
    if seg == "vip":
        return r["won_sum"] >= VIP_SUM or r["won_n"] >= VIP_COUNT
    if seg == "regular":
        return r["won_n"] >= 2
    if seg == "sleeping":
        return r["won_n"] > 0 and (r["last_won"] or 0) < api.now() - SLEEP_DAYS * 86400
    if seg == "asked":       # showed interest, didn't buy: a cancelled or a stuck inquiry
        return r["won_n"] == 0 and (r["lost_n"] > 0 or r["stale_n"] > 0)
    if seg == "new":
        return r["won_n"] == 0
    return False


def segment_client_json(r):
    return {"id": r["id"], "name": r["name"], "phone": r["phone"], "wonCount": r["won_n"], "wonSum": r["won_sum"],
            "lastWon": r["last_won"], "lastAt": r["last_at"], "convId": r["conv_id"], "tags": [t for t in (r["tags"] or "").split(",") if t]}


@route("GET", r"/api/crm/segments", role="seller")
def segments(req):
    rows = client_rows(req.c, req.shop["id"])
    seg = req.q("s") or ""
    out = {"segments": [{"key": k, "label": l, "count": sum(1 for r in rows if in_segment(r, k)),
                         "reachable": sum(1 for r in rows if in_segment(r, k) and r["conv_id"])} for k, l in SEGMENTS.items()],
           "rules": {"vipSum": VIP_SUM, "vipCount": VIP_COUNT, "sleepDays": SLEEP_DAYS}}
    if seg in SEGMENTS:
        out["clients"] = [segment_client_json(r) for r in rows if in_segment(r, seg)][:500]
    last = req.c.execute("SELECT * FROM broadcasts WHERE shop_id=? ORDER BY id DESC LIMIT 10", (req.shop["id"],)).fetchall()
    out["broadcasts"] = [{"segment": b["segment"], "text": b["text"], "sent": b["sent"], "at": b["created_at"]} for b in last]
    out["nextAt"] = (last[0]["created_at"] + BROADCAST_GAP) if last and last[0]["created_at"] + BROADCAST_GAP > api.now() else None
    return out


@route("POST", r"/api/crm/broadcast", role="seller")
def broadcast(req):
    """one chat message to every client of a segment who already has a chat with the shop (no cold spam)"""
    ids = set(crm.picked_ids(req.body.get("ids")))   # or the clients ticked in the list
    seg = "picked" if ids else req.body.get("segment")
    if seg != "picked" and seg not in SEGMENTS:
        fail("Segmentni tanlang")
    text = s(req.body.get("text"), 1000)
    if len(text) < 5:
        fail("Xabar matnini yozing")
    import moderation
    moderation.guard(req, text)
    sid = req.shop["id"]
    last = req.c.execute("SELECT created_at FROM broadcasts WHERE shop_id=? ORDER BY id DESC LIMIT 1", (sid,)).fetchone()
    if last and last["created_at"] + BROADCAST_GAP > api.now():
        left = (last["created_at"] + BROADCAST_GAP - api.now()) // 60 + 1
        fail(f"Ommaviy xabarni 6 soatda bir marta yuborish mumkin. Keyingisi: {left // 60} soat {left % 60} daqiqadan keyin")
    targets = [r for r in client_rows(req.c, sid) if (r["id"] in ids if ids else in_segment(r, seg)) and r["conv_id"]][:BROADCAST_MAX]
    if not targets:
        fail("Bu segmentda chat orqali yozish mumkin bo'lgan mijoz yo'q")
    import chat
    for r in targets:
        conv = req.c.execute("SELECT * FROM conversations WHERE id=?", (r["conv_id"],)).fetchone()
        first = (r["name"] or "").split()[0] if r["name"] else ""
        chat.add_message(req.c, conv, "shop", "text", text.replace("{ism}", first).replace("{dokon}", req.shop["name"]))
        crm.event(req.c, sid, None, r["id"], "note", "📣 Ommaviy xabar: " + text[:200])
    req.c.execute("INSERT INTO broadcasts (shop_id, segment, text, sent, created_at) VALUES (?,?,?,?,?)",
                  (sid, seg, text, len(targets), api.now()))
    return {"sent": len(targets)}


# ================================================================ reports
@route("GET", r"/api/crm/report", role="seller")
def report(req):
    sid = req.shop["id"]
    days = to_int(req.q("days"), 30, 7, 365)
    t = api.now()
    since = t - days * 86400
    c = req.c
    q = lambda sql, *p: c.execute(sql, (sid, *p)).fetchall()
    one = lambda sql, *p: c.execute(sql, (sid, *p)).fetchone()[0]
    won = q("SELECT closed_at, total FROM crm_deals WHERE shop_id=? AND stage='won' AND closed_at >= ?", since)
    # revenue by day (local days are the browser's business: send timestamps rounded to UTC+5 days)
    tz = 5 * 3600
    by_day = {}
    for r in won:
        k = (r["closed_at"] + tz) // 86400
        by_day[k] = by_day.get(k, 0) + r["total"]
    first_day = (since + tz) // 86400 + 1
    series = [{"day": (d * 86400) - tz, "sum": by_day.get(d, 0)} for d in range(first_day, (t + tz) // 86400 + 1)]
    leads = one("SELECT COUNT(*) FROM crm_deals WHERE shop_id=? AND created_at >= ?", since)
    lost = one("SELECT COUNT(*) FROM crm_deals WHERE shop_id=? AND stage='lost' AND closed_at >= ?", since)
    returned = one("SELECT COUNT(*) FROM crm_deals WHERE shop_id=? AND stage='returned' AND closed_at >= ?", since)
    revenue = sum(r["total"] for r in won)
    # first answer: buyer's first message of a conversation episode -> the next shop message
    resp = []
    for cv in q("SELECT id FROM conversations WHERE shop_id=?"):
        last_user = None
        for m in c.execute("SELECT sender, created_at FROM messages WHERE conv_id=? AND created_at >= ? AND deleted=0 ORDER BY id",
                           (cv["id"], since)):
            if m["sender"] == "user" and last_user is None:
                last_user = m["created_at"]
            elif m["sender"] == "shop" and last_user is not None:
                resp.append(m["created_at"] - last_user)
                last_user = None
    resp.sort()
    # products: asked about in the chat vs sold
    asked, sold = {}, {}
    for d in q("SELECT items FROM crm_deals WHERE shop_id=? AND created_at >= ?", since):   # every inquiry about it
        for i in {i.get("itemId") for i in json.loads(d["items"]) if i.get("itemId")}:
            asked[i] = asked.get(i, 0) + 1
    for d in q("SELECT items FROM crm_deals WHERE shop_id=? AND stage='won' AND closed_at >= ?", since):
        for i in json.loads(d["items"]):
            if i.get("itemId"):
                sold[i["itemId"]] = sold.get(i["itemId"], 0) + (i.get("qty") or 1)
    ids = sorted(set(asked) | set(sold), key=lambda i: -(asked.get(i, 0) + sold.get(i, 0)))[:15]
    titles = {r["id"]: r["title"] for r in c.execute(
        f"SELECT id, title FROM items WHERE id IN ({','.join('?' * len(ids))})", ids)} if ids else {}
    products = [{"itemId": i, "title": titles.get(i, f"#{i}"), "asked": asked.get(i, 0), "sold": sold.get(i, 0)} for i in ids]
    reasons = lambda col, stage, names: [{"key": r[0], "label": names.get(r[0], r[0] or "—"), "n": r[1]} for r in c.execute(
        f"SELECT {col}, COUNT(*) FROM crm_deals WHERE shop_id=? AND stage=? AND closed_at >= ? GROUP BY {col} ORDER BY 2 DESC",
        (sid, stage, since))]
    sources = [{"key": r[0], "n": r[1]} for r in c.execute(
        "SELECT source, COUNT(*) FROM crm_deals WHERE shop_id=? AND created_at >= ? GROUP BY source ORDER BY 2 DESC", (sid, since))]
    return {
        "days": days, "revenue": revenue, "won": len(won), "leads": leads, "lost": lost, "returned": returned,
        "avgCheck": revenue // len(won) if won else 0,
        "conversion": round(len(won) * 100 / (len(won) + lost)) if won or lost else None,
        "responseMedian": resp[len(resp) // 2] if resp else None, "responses": len(resp),
        "series": series, "products": products, "sources": sources,
        "lostReasons": reasons("lost_reason", "lost", crm.LOST_REASONS),
        "returnReasons": reasons("return_reason", "returned", crm.RETURN_REASONS),
        "rating": shop_rating(c, sid),
    }


# ================================================================ Excel export
@route("GET", r"/api/crm/export", role="seller")
def export(req):
    import xlsx
    from web import FileResult
    sid = req.shop["id"]
    ids = set(crm.picked_ids(req.q("ids")))   # ?ids=1,2: only the clients ticked in the list
    rows = [r for r in client_rows(req.c, sid) if not ids or r["id"] in ids]
    clients = xlsx.Sheet("Mijozlar", [["ID", "Ism", "Telefon", "Teglar", "Xaridlar soni", "Jami xarid (so'm)", "Oxirgi xarid", "Segment"]],
                         (8, 24, 18, 20, 12, 16, 14, 18))
    seg_of = lambda r: next((l for k, l in SEGMENTS.items() if k not in ("all", "new") and in_segment(r, k)), "")
    fmt = lambda ts: time.strftime("%Y-%m-%d", time.localtime(ts)) if ts else ""
    for r in rows:
        clients.rows.append([r["id"], r["name"], r["phone"], r["tags"] or "", r["won_n"],
                             r["won_sum"], fmt(r["last_won"]), seg_of(r)])
    deals = xlsx.Sheet("Kelishuvlar", [["ID", "Mijoz", "Telefon", "Bosqich", "Mahsulotlar", "Summa (so'm)", "To'lov",
                                        "Manba", "Yaratilgan", "Yopilgan", "Bekor / qaytarish sababi"]],
                       (8, 22, 18, 14, 40, 14, 12, 10, 12, 12, 24))
    for d in req.c.execute("""SELECT d.*, cl.name AS cname, cl.phone AS cphone FROM crm_deals d
                              JOIN crm_clients cl ON cl.id = d.client_id WHERE d.shop_id=? ORDER BY d.id DESC""", (sid,)):
        items = "; ".join(f"{i['title']} × {i.get('qty') or 1}" for i in json.loads(d["items"]))
        if ids and d["client_id"] not in ids:
            continue
        why = crm.LOST_REASONS.get(d["lost_reason"], "") if d["stage"] == "lost" else crm.RETURN_REASONS.get(d["return_reason"], "")
        deals.rows.append([d["id"], d["cname"], d["cphone"], crm.STAGE_NAME.get(d["stage"], d["stage"]), items, d["total"],
                           {"paid": "To'langan", "refunded": "Qaytarilgan"}.get(d["payment"], ""), d["source"],
                           fmt(d["created_at"]), fmt(d["closed_at"]), why])
    data = xlsx.write_xlsx([clients, deals])
    name = f"crm-{req.shop['slug']}-{time.strftime('%Y-%m-%d')}.xlsx"
    return FileResult(data, name, "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet")
