"""Shop staff: the owner adds employees by e-mail, each with a role:

- manager (Menejer): everything the owner does — overview, CRM, orders, chats, products, videos, shop
  settings and social networks — except the payment details, the verification documents and the staff list;
- seller (Sotuvchi): chats, orders, leads and the deal board / tasks / clients, the register (Kassa);
  takes deals for themself only.

Every 'seller' route a member calls is checked against their role in server.py (member_may);
owner-tied checks elsewhere (videos, items, shop page) use managed_shop / manages_shop.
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
    role TEXT NOT NULL DEFAULT 'manager',                       -- manager | seller (see ROLES)
    UNIQUE (shop_id, email)
);
CREATE INDEX IF NOT EXISTS idx_shop_members_user ON shop_members(user_id);
CREATE INDEX IF NOT EXISTS idx_shop_members_email ON shop_members(email);
"""
MAX_MEMBERS = 10

ROLES = {"manager": "Menejer", "seller": "Sotuvchi"}

# what each role may call among the 'seller' routes: (methods, path regex)
COMMON_ROUTES = [
    ({"GET"}, r"/api/seller/stats"),
    ({"GET"}, r"/api/seller/items"),                  # products for a deal
    ({"GET"}, r"/api/seller/orders"),                 # shop-checkout mode orders
    ({"POST"}, r"/api/seller/orders/\d+/(status|edit)"),
    ({"GET"}, r"/api/crm/(prefs|board|stats|orders|waiting|templates)"),   # prefs: payment details
    ({"GET", "POST", "PUT"}, r"/api/crm/(deals|deals/\d+(/events|/delivery|/assign)?|clients(/\d+)?)"),   # no deleting
    ({"GET", "POST", "PUT", "DELETE"}, r"/api/crm/tasks(/\d+)?"),
    # the register (Kassa): a seller sells, takes returns and debt payments in their own shift
    ({"GET"}, r"/api/pos/(state|lookup|sales|sales/\d+|receipt/\d+|shifts|shifts/\d+|debts|debts/\d+|clients)"),
    ({"POST"}, r"/api/pos/(shift/open|shift/close|cash|sales|sales/\d+/return|debts/\d+/pay)"),
]
ROLE_ROUTES = {"seller": COMMON_ROUTES}       # a manager may call every 'seller' route except OWNER_ONLY
OWNER_ONLY = re.compile(r"/api/(crm/team.*|seller/verification.*)")   # staff list, verification documents
# (the payment details inside PUT /api/crm/prefs are kept as they are when a member saves: sales.put_prefs)

ctx = threading.local()   # ctx.actor: name of the manager doing the request (signs CRM history)


def init():
    c = db.connect()
    try:
        c.executescript(SCHEMA)
        db._add_column(c, "crm_deals", "assigned_to", "INTEGER")   # user id of the responsible team member
        db._add_column(c, "shop_members", "role", "TEXT NOT NULL DEFAULT 'manager'")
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


def member_may(method, path, role):
    if OWNER_ONLY.fullmatch(path):
        return False
    if role == "manager":
        return True
    return any(method in methods and re.fullmatch(rx, path) for methods, rx in ROLE_ROUTES.get(role, COMMON_ROUTES))


def managed_shop(c, user):
    """the shop this user runs: their own, or the one where they are a manager (not a seller)"""
    if not user:
        return None
    shop, member = shop_for(c, user)
    if shop and member and role_of(c, user) != "manager":
        return None
    return shop


def manages_shop(c, user, shop_id):
    """owner or manager of this shop"""
    if not user or not shop_id:
        return False
    return bool(c.execute("""SELECT 1 FROM shops WHERE id=? AND owner_id=?
                             UNION SELECT 1 FROM shop_members WHERE shop_id=? AND user_id=? AND role='manager'""",
                          (shop_id, user["id"], shop_id, user["id"])).fetchone())


def role_of(c, user):
    m = membership(c, user)
    return (m["role"] if m and m["role"] in ROLES else "seller") if m else None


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


def clean_role(v):
    v = s(v, 20) or "manager"
    if v not in ROLES:
        fail("Rolni tanlang: menejer yoki sotuvchi")
    return v


@route("GET", r"/api/crm/team", role="seller")
def get_team(req):
    """the staff with their role and how their deals go (open now, sold in 30 days)"""
    owner_only(req)
    sid, month = req.shop["id"], api.now() - 30 * 86400
    rows = req.c.execute("""SELECT m.*, u.name,
                              (SELECT COUNT(*) FROM crm_deals d WHERE d.shop_id=m.shop_id AND d.assigned_to=m.user_id
                                 AND d.stage NOT IN ('won','lost','returned')) AS open_deals,
                              (SELECT COUNT(*) FROM crm_deals d WHERE d.shop_id=m.shop_id AND d.assigned_to=m.user_id
                                 AND d.stage='won' AND d.closed_at > ?) AS won30,
                              (SELECT COALESCE(SUM(total), 0) FROM crm_deals d WHERE d.shop_id=m.shop_id AND d.assigned_to=m.user_id
                                 AND d.stage='won' AND d.closed_at > ?) AS revenue30,
                              (SELECT MAX(s.last_seen) FROM sessions s WHERE s.user_id=m.user_id) AS last_seen
                            FROM shop_members m LEFT JOIN users u ON u.id = m.user_id
                            WHERE m.shop_id=? ORDER BY m.id""", (month, month, sid)).fetchall()
    return [{"id": r["id"], "email": r["email"], "name": r["name"] or "", "joined": r["user_id"] is not None,
             "role": r["role"] if r["role"] in ROLES else "manager", "createdAt": r["created_at"],
             "openDeals": r["open_deals"], "won30": r["won30"], "revenue30": r["revenue30"],
             "lastSeen": r["last_seen"]} for r in rows]


@route("POST", r"/api/crm/team", role="seller")
def add_member(req):
    """only someone already registered on myshop.uz: found by e-mail or Telegram @username"""
    owner_only(req)
    who = s(req.body.get("who") or req.body.get("email"), 120).strip().lower()
    if not who:
        fail("Xodimning e-pochtasi yoki Telegram @username'ini kiriting")
    if "@" in who[1:]:   # an e-mail
        if not re.fullmatch(r"[^@\s]+@[^@\s]+\.[a-z]{2,}", who):
            fail("E-pochta manzilini to'g'ri kiriting")
        u = req.c.execute("SELECT * FROM users WHERE lower(email)=?", (who,)).fetchone()
    else:                # a Telegram username, with or without «@» / t.me/
        name = re.sub(r"^(https?://)?(t\.me/|@)", "", who)
        if not re.fullmatch(r"[a-z0-9_]{4,32}", name):
            fail("Telegram username noto'g'ri")
        u = req.c.execute("SELECT * FROM users WHERE lower(tg_username)=?", (name,)).fetchone()
    if not u:
        fail("Bu foydalanuvchi myshop.uz'da ro'yxatdan o'tmagan. Avval u saytga kirib ro'yxatdan o'tsin, "
             "keyin uni xodim qilib qo'shing")
    if u["id"] == req.user["id"]:
        fail("Bu sizning o'zingiz")
    if u["blocked"]:
        fail("Bu foydalanuvchi bloklangan")
    sid = req.shop["id"]
    if req.c.execute("SELECT COUNT(*) FROM shop_members WHERE shop_id=?", (sid,)).fetchone()[0] >= MAX_MEMBERS:
        fail(f"Jamoada ko'pi bilan {MAX_MEMBERS} ta xodim")
    if req.c.execute("SELECT 1 FROM shop_members WHERE shop_id=? AND user_id=?", (sid, u["id"])).fetchone():
        fail("Bu xodim allaqachon jamoada")
    if req.c.execute("SELECT 1 FROM shops WHERE owner_id=?", (u["id"],)).fetchone():
        fail("Bu foydalanuvchining o'z do'koni bor — u boshqa do'konda xodim bo'la olmaydi")
    if req.c.execute("SELECT 1 FROM shop_members WHERE user_id=?", (u["id"],)).fetchone():
        fail("Bu foydalanuvchi boshqa do'konda xodim")
    role = clean_role(req.body.get("role"))
    contact = (u["email"] or "").lower() or ("@" + u["tg_username"] if u["tg_username"] else f"id{u['id']}")
    req.c.execute("INSERT INTO shop_members (shop_id, email, user_id, created_at, role) VALUES (?,?,?,?,?)",
                  (sid, contact, u["id"], api.now(), role))
    if u["tg_id"]:
        auth.notify_telegram(u["tg_id"], f"👥 Sizni <b>{api.html.escape(req.shop['name'])}</b> do'koniga "
                                         f"{ROLES[role].lower()} qilib qo'shishdi. Saytga kirib «Sotuvchi kabineti» bo'limini oching.")
    return 201, get_team(req)


@route("PUT", r"/api/crm/team/(\d+)", role="seller")
def update_member(req, mid):
    owner_only(req)
    m = req.c.execute("SELECT * FROM shop_members WHERE id=? AND shop_id=?", (to_int(mid), req.shop["id"])).fetchone()
    if not m:
        fail("Xodim topilmadi", 404)
    req.c.execute("UPDATE shop_members SET role=? WHERE id=?", (clean_role(req.body.get("role")), m["id"]))
    return get_team(req)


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
    if getattr(req, "member_role", None) == "seller":   # a seller takes a free deal for themself or gives theirs back
        mine = deal["assigned_to"] in (None, req.user["id"])
        if not mine or uid not in (None, req.user["id"]):
            fail("Sotuvchi faqat o'ziga kelishuv olishi mumkin — boshqaga biriktirishni menejer qiladi", 403)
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
