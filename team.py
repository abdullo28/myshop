"""Shop staff: the owner adds managers by e-mail; a manager works in the shop's CRM, orders and chats.

A manager never sees the shop settings, products, videos, verification documents or the team itself:
every 'seller' route a manager calls must be in MEMBER_ROUTES (checked in server.py).
Deals can be assigned to a team member; what a manager did is signed with their name in the deal history.
"""
import re
import threading

import api
import auth
import db
from web import fail, route, s, to_int

SCHEMA = """
CREATE TABLE IF NOT EXISTS shop_members (
    id INTEGER PRIMARY KEY,
    shop_id INTEGER NOT NULL REFERENCES shops(id) ON DELETE CASCADE,
    email TEXT NOT NULL,
    user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,   -- set when that person signs in
    created_at INTEGER NOT NULL,
    UNIQUE (shop_id, email)
);
CREATE INDEX IF NOT EXISTS idx_shop_members_user ON shop_members(user_id);
CREATE INDEX IF NOT EXISTS idx_shop_members_email ON shop_members(email);
"""
MAX_MEMBERS = 10

# what a manager may call among the 'seller' routes: (methods, path regex)
MEMBER_ROUTES = [
    ({"GET"}, r"/api/seller/stats"),
    ({"GET"}, r"/api/seller/items"),                  # products for a deal
    ({"GET"}, r"/api/crm/(prefs|board|stats|orders|waiting|segments|report|reviews)"),   # prefs: payment details
    ({"GET", "POST", "PUT"}, r"/api/crm/(deals|deals/\d+(/events|/delivery|/assign)?|clients(/\d+)?)"),   # no deleting
    ({"PUT"}, r"/api/crm/reviews/\d+"),                                    # answer a rating
    ({"GET", "POST", "PUT", "DELETE"}, r"/api/crm/(tasks(/\d+)?|templates(/\d+)?)"),
]
OWNER_ONLY_CRM = re.compile(r"/api/crm/(team.*|broadcast|export)")

ctx = threading.local()   # ctx.actor: name of the manager doing the request (signs CRM history)


def init():
    c = db.connect()
    try:
        c.executescript(SCHEMA)
        db._add_column(c, "crm_deals", "assigned_to", "INTEGER")   # user id of the responsible team member
        c.commit()
    finally:
        c.close()


init()


def membership(c, user):
    """the shop this user works in as a manager (binds a pending invitation by e-mail on first use)"""
    if not user:
        return None
    m = c.execute("SELECT * FROM shop_members WHERE user_id=? ORDER BY id LIMIT 1", (user["id"],)).fetchone()
    if not m and user["email"]:
        m = c.execute("SELECT * FROM shop_members WHERE user_id IS NULL AND email=? ORDER BY id LIMIT 1",
                      (user["email"].lower(),)).fetchone()
        if m:
            c.execute("UPDATE shop_members SET user_id=? WHERE id=?", (user["id"], m["id"]))
    return m


def shop_for(c, user):
    """-> (shop row, is_member): the user's own shop, else the shop they work in"""
    own = c.execute("SELECT * FROM shops WHERE owner_id=?", (user["id"],)).fetchone()
    if own:
        return own, False
    m = membership(c, user)
    if m:
        return c.execute("SELECT * FROM shops WHERE id=?", (m["shop_id"],)).fetchone(), True
    return None, False


def member_may(method, path):
    return any(method in methods and re.fullmatch(rx, path) for methods, rx in MEMBER_ROUTES) \
        and not OWNER_ONLY_CRM.fullmatch(path)


def is_member(c, shop_id, user_id):
    return bool(c.execute("SELECT 1 FROM shop_members WHERE shop_id=? AND user_id=?", (shop_id, user_id)).fetchone())


def team_of(c, shop_id):
    """owner + managers who already signed in: who a deal can be assigned to"""
    sh = c.execute("SELECT s.owner_id, u.name FROM shops s JOIN users u ON u.id = s.owner_id WHERE s.id=?", (shop_id,)).fetchone()
    out = [{"id": sh["owner_id"], "name": sh["name"], "owner": True}] if sh else []
    out += [{"id": r["user_id"], "name": r["name"], "owner": False} for r in c.execute(
        """SELECT m.user_id, u.name FROM shop_members m JOIN users u ON u.id = m.user_id
           WHERE m.shop_id=? ORDER BY m.id""", (shop_id,))]
    return out


def owner_only(req):
    if getattr(req, "member", False):
        fail("Bu bo'lim faqat do'kon egasi uchun", 403)


@route("GET", r"/api/crm/team", role="seller")
def get_team(req):
    owner_only(req)
    rows = req.c.execute("""SELECT m.*, u.name FROM shop_members m LEFT JOIN users u ON u.id = m.user_id
                            WHERE m.shop_id=? ORDER BY m.id""", (req.shop["id"],)).fetchall()
    return [{"id": r["id"], "email": r["email"], "name": r["name"] or "", "joined": r["user_id"] is not None,
             "createdAt": r["created_at"]} for r in rows]


@route("POST", r"/api/crm/team", role="seller")
def add_member(req):
    owner_only(req)
    email = s(req.body.get("email"), 120).lower()
    if not re.fullmatch(r"[^@\s]+@[^@\s]+\.[a-z]{2,}", email):
        fail("E-pochta manzilini to'g'ri kiriting")
    if email == (req.user["email"] or "").lower():
        fail("Bu sizning o'z manzilingiz")
    sid = req.shop["id"]
    if req.c.execute("SELECT COUNT(*) FROM shop_members WHERE shop_id=?", (sid,)).fetchone()[0] >= MAX_MEMBERS:
        fail(f"Jamoada ko'pi bilan {MAX_MEMBERS} ta xodim")
    if req.c.execute("SELECT 1 FROM shop_members WHERE shop_id=? AND email=?", (sid, email)).fetchone():
        fail("Bu xodim allaqachon jamoada")
    u = req.c.execute("SELECT * FROM users WHERE email=?", (email,)).fetchone()
    if u and req.c.execute("SELECT 1 FROM shops WHERE owner_id=?", (u["id"],)).fetchone():
        fail("Bu foydalanuvchining o'z do'koni bor — u boshqa do'konda xodim bo'la olmaydi")
    if u and req.c.execute("SELECT 1 FROM shop_members WHERE user_id=?", (u["id"],)).fetchone():
        fail("Bu foydalanuvchi boshqa do'konda xodim")
    req.c.execute("INSERT INTO shop_members (shop_id, email, user_id, created_at) VALUES (?,?,?,?)",
                  (sid, email, u["id"] if u else None, api.now()))
    if u and u["tg_id"]:
        auth.notify_telegram(u["tg_id"], f"👥 Sizni <b>{api.html.escape(req.shop['name'])}</b> do'koni jamoasiga qo'shishdi. "
                                         "Saytga kirib «Sotuvchi kabineti» bo'limini oching.")
    return 201, get_team(req)


@route("DELETE", r"/api/crm/team/(\d+)", role="seller")
def remove_member(req, mid):
    owner_only(req)
    m = req.c.execute("SELECT * FROM shop_members WHERE id=? AND shop_id=?", (to_int(mid), req.shop["id"])).fetchone()
    if not m:
        fail("Xodim topilmadi", 404)
    req.c.execute("DELETE FROM shop_members WHERE id=?", (m["id"],))
    if m["user_id"]:   # their deals go back to the owner
        req.c.execute("UPDATE crm_deals SET assigned_to=NULL WHERE shop_id=? AND assigned_to=?", (req.shop["id"], m["user_id"]))
    return get_team(req)


@route("PUT", r"/api/crm/deals/(\d+)/assign", role="seller")
def assign(req, did):
    import crm
    deal = crm.own_deal(req, did)
    uid = to_int(req.body.get("userId")) or None
    team = team_of(req.c, req.shop["id"])
    if uid and not any(t["id"] == uid for t in team):
        fail("Bu odam jamoada yo'q")
    req.c.execute("UPDATE crm_deals SET assigned_to=? WHERE id=?", (uid, deal["id"]))
    who = next((t["name"] for t in team if t["id"] == uid), "")
    crm.event(req.c, req.shop["id"], deal["id"], deal["client_id"], "assign", who)
    if uid and uid != req.user["id"]:
        u = req.c.execute("SELECT tg_id FROM users WHERE id=?", (uid,)).fetchone()
        auth.notify_telegram(u["tg_id"] if u else None, f"👤 Sizga kelishuv #{deal['id']} biriktirildi")
    return crm.deal_json(req.c, req.c.execute("SELECT * FROM crm_deals WHERE id=?", (deal["id"],)).fetchone(), full=True)
