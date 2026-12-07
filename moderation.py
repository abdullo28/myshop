"""Moderatsiya: e'lonlar (videolar va mahsulotlar) navbati va taqiqlangan so'zlar filtri.

Rejimlar (Admin panel → Moderatsiya → Sozlamalar):
    off      — hammasi darhol chiqadi (faqat «bloklovchi» so'zlar to'xtatiladi)
    flagged  — standart: «tekshiruv» so'zi topilgan e'lon navbatga tushadi, qolgani darhol chiqadi
    all      — har bir yangi yoki tahrirlangan e'lon avval moderatordan o'tadi

So'zlar ikki xil:
    review — e'lon moderatsiya navbatiga tushadi (masalan «oldindan to'lov»)
    block  — e'lon / izoh / chat xabari umuman qabul qilinmaydi (masalan so'kinish)

Admin va moderatorlar yozganlari tekshirilmaydi. Har bir qaror jurnalga yoziladi,
sotuvchiga Telegram orqali (bo'lsa) xabar boradi.
"""

import json
import re
import time

import api
import audit
import auth
import db
from web import fail, route, s, to_int

MODES = ("off", "flagged", "all")
STATUSES = ("pending", "approved", "rejected")

SCHEMA = """
CREATE TABLE IF NOT EXISTS app_settings (
    key TEXT PRIMARY KEY,
    value TEXT NOT NULL,
    updated_at INTEGER NOT NULL,
    updated_by INTEGER
);
CREATE TABLE IF NOT EXISTS banned_words (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    word TEXT NOT NULL UNIQUE,              -- normalized (lower case, one kind of apostrophe)
    action TEXT NOT NULL DEFAULT 'review',  -- review | block
    created_at INTEGER NOT NULL,
    created_by INTEGER
);
"""
# a start: phrases that usually mean prepayment fraud (the admin edits the list)
STARTER = [
    ("oldindan to'lov", "review"), ("oldindan pul", "review"), ("avans", "review"), ("karta raqam", "review"),
    ("kartaga tashlang", "review"), ("pul o'tkazing", "review"), ("предоплат", "review"), ("номер карты", "review"),
    ("переведите", "review"), ("скиньте на карту", "review"),
]
CARD_RE = re.compile(r"(?<!\d)(?:\d[ -]?){15,18}\d(?!\d)")   # a bank card number written in the text


def init():
    c = db.connect()
    try:
        c.executescript(SCHEMA)
        if not c.execute("SELECT 1 FROM banned_words LIMIT 1").fetchone() and \
                not c.execute("SELECT 1 FROM app_settings WHERE key='MODERATION_WORDS_SEEDED'").fetchone():
            c.executemany("INSERT OR IGNORE INTO banned_words (word, action, created_at) VALUES (?,?,?)",
                          [(w, a, int(time.time())) for w, a in STARTER])
            c.execute("INSERT INTO app_settings (key, value, updated_at) VALUES ('MODERATION_WORDS_SEEDED', '1', ?)", (int(time.time()),))
        c.commit()
    finally:
        c.close()


def norm(text):
    t = (text or "").lower()
    t = re.sub(r"[‘’ʻʼ`´]", "'", t)
    return re.sub(r"\s+", " ", t)


def mode(c):
    r = c.execute("SELECT value FROM app_settings WHERE key='MODERATION_MODE'").fetchone()
    return r["value"] if r and r["value"] in MODES else "flagged"


def scan(c, texts, cards=True):
    """-> {"block": [...], "review": [...]} words found in the texts"""
    t = norm(" \n ".join(x for x in texts if x))
    found = {"block": [], "review": []}
    if not t:
        return found
    for w in c.execute("SELECT word, action FROM banned_words"):
        if re.search(r"(?<!\w)" + re.escape(w["word"]), t):   # start of a word: «предоплат» finds «предоплата»
            found[w["action"] if w["action"] in found else "review"].append(w["word"])
    if cards and CARD_RE.search(t):
        found["review"].append("karta raqami")
    return found


def is_staff(user):
    return bool(user) and user["role"] in ("admin", "moderator")


def guard(req, *texts):
    """comments and chat messages: refuse a text with a «block» word"""
    if is_staff(req.user):
        return
    bad = scan(req.c, texts, cards=False)["block"]
    if bad:
        fail(f"Matnda ruxsat etilmagan so'z bor: «{bad[0]}». Uni olib tashlang")


def decide(req, texts, strict=True):
    """a listing (video / item) being created or edited -> (status, flags).
    strict: a «block» word stops the request; otherwise the listing is saved as rejected (Excel import)"""
    if is_staff(req.user):
        return "approved", ""
    found = scan(req.c, texts)
    if found["block"]:
        if strict:
            fail(f"Matnda ruxsat etilmagan so'z bor: «{found['block'][0]}». Uni olib tashlang")
        return "rejected", "block: " + ", ".join(found["block"])
    m = mode(req.c)
    if m == "all":
        import team
        sh = team.managed_shop(req.c, req.user)
        if sh and sh["verified"]:
            m = "flagged"
    flags = ", ".join(found["review"])
    if m == "all" or (m == "flagged" and found["review"]):
        return "pending", flags
    return "approved", flags


def mark(req, table, row_id, status, flags):
    req.c.execute(f"UPDATE {table} SET moderation=?, mod_flags=?, mod_reason=?, mod_at=NULL, mod_by=NULL WHERE id=?",
                  (status, flags, "Taqiqlangan so'z" if status == "rejected" else "", row_id))


def public_item_sql(alias="i"):
    return f"{alias}.active=1 AND {alias}.moderation='approved'"


# ================================================================ queue (admin + moderator)
def listing_json(c, kind, r):
    base = {"id": r["id"], "type": kind, "status": r["moderation"], "flags": r["mod_flags"], "reason": r["mod_reason"],
            "modAt": r["mod_at"], "modBy": r["mod_name"]}
    if kind == "video":
        v = api.fetch_videos(c, ["v.id = ?"], (r["id"],), limit=1, public=False)
        return {**base, "video": v[0] if v else None}
    sh = c.execute("SELECT id, slug, name, logo, owner_id FROM shops WHERE id=?", (r["shop_id"],)).fetchone()
    return {**base, "item": api.item_json(r, None, c), "createdAt": r["created_at"], "updatedAt": r["updated_at"],
            "shop": dict(sh) if sh else None}


@route("GET", r"/api/admin/moderation", role="staff")
def queue(req):
    """?type=video|item &status=pending|rejected|approved -> {items, counts}"""
    kind = "item" if req.q("type") == "item" else "video"
    st = req.q("status") if req.q("status") in STATUSES else "pending"
    table = "items" if kind == "item" else "videos"
    order = "ASC" if st == "pending" else "DESC"     # the queue: oldest first
    rows = req.c.execute(f"""SELECT t.*, u.name AS mod_name FROM {table} t LEFT JOIN users u ON u.id = t.mod_by
                             WHERE t.moderation=? ORDER BY t.id {order} LIMIT 100""", (st,)).fetchall()
    counts = {f"{k}_{s_}": req.c.execute(f"SELECT COUNT(*) FROM {t} WHERE moderation=?", (s_,)).fetchone()[0]
              for k, t in (("video", "videos"), ("item", "items")) for s_ in ("pending", "rejected")}
    return {"items": [listing_json(req.c, kind, r) for r in rows], "counts": counts}


def notify_owner(c, kind, row, status, reason):
    if kind == "video":
        owner = c.execute("SELECT tg_id FROM users WHERE id=?", (row["user_id"],)).fetchone()
        title = row["title"]
    else:
        owner = c.execute("SELECT u.tg_id FROM shops s JOIN users u ON u.id = s.owner_id WHERE s.id=?", (row["shop_id"],)).fetchone()
        title = row["title"]
    if not owner or not owner["tg_id"]:
        return
    what = "Video" if kind == "video" else "Mahsulot"
    if status == "approved":
        text = f"✅ {what} tasdiqlandi va saytda ko'rinmoqda: <b>{api.html.escape(title)}</b>"
    else:
        text = f"❌ {what} moderatsiyadan o'tmadi: <b>{api.html.escape(title)}</b>\nSabab: {api.html.escape(reason)}\n" \
               f"Tuzatib, qayta saqlang — u yana tekshiruvga tushadi."
    auth.notify_telegram(owner["tg_id"], text)


def apply_decision(req, kind, rid, action, reason):
    table = "items" if kind == "item" else "videos"
    row = req.c.execute(f"SELECT * FROM {table} WHERE id=?", (rid,)).fetchone()
    if not row:
        return "Topilmadi"
    status = "approved" if action == "approve" else "rejected"
    if status == "rejected" and not reason:
        return "Rad etish sababini yozing"
    req.c.execute(f"UPDATE {table} SET moderation=?, mod_reason=?, mod_at=?, mod_by=? WHERE id=?",
                  (status, reason if status == "rejected" else "", api.now(), req.user["id"], rid))
    audit.log(req, f"{kind}.{action}", kind, rid, row["title"], reason=reason, flags=row["mod_flags"])
    notify_owner(req.c, kind, row, status, reason)
    if kind == "video" and status == "approved":
        import social   # its posts were waiting for the approval
        social.start_worker()
        social._wake.set()
    return None


@route("POST", r"/api/admin/moderation/(video|item)/(\d+)", role="staff")
def decide_one(req, kind, rid):
    action = req.body.get("action")
    if action not in ("approve", "reject"):
        fail("Noto'g'ri amal")
    err = apply_decision(req, kind, to_int(rid), action, s(req.body.get("reason"), 300))
    if err:
        fail(err)
    return {"ok": True}


@route("POST", r"/api/admin/moderation/bulk", role="staff")
def decide_bulk(req):
    kind = "item" if req.body.get("type") == "item" else "video"
    action = req.body.get("action")
    if action not in ("approve", "reject"):
        fail("Noto'g'ri amal")
    reason = s(req.body.get("reason"), 300)
    if action == "reject" and not reason:
        fail("Rad etish sababini yozing")
    ids = [to_int(i) for i in (req.body.get("ids") or [])[:200] if to_int(i) > 0]
    if not ids:
        fail("Hech narsa tanlanmagan")
    done, skipped = 0, []
    for rid in ids:
        err = apply_decision(req, kind, rid, action, reason)
        if err:
            skipped.append({"id": rid, "error": err})
        else:
            done += 1
    return {"done": done, "skipped": skipped}


# ================================================================ settings: mode + words (admin)
def words_json(c):
    return [{"id": r["id"], "word": r["word"], "action": r["action"], "createdAt": r["created_at"]}
            for r in c.execute("SELECT * FROM banned_words ORDER BY action, word")]


@route("GET", r"/api/admin/moderation/settings", role="admin")
def get_settings(req):
    return {"mode": mode(req.c), "words": words_json(req.c)}


@route("PUT", r"/api/admin/moderation/settings", role="admin")
def set_mode(req):
    m = req.body.get("mode")
    if m not in MODES:
        fail("Noto'g'ri rejim")
    old = mode(req.c)
    req.c.execute("""INSERT INTO app_settings (key, value, updated_at, updated_by) VALUES ('MODERATION_MODE', ?, ?, ?)
                     ON CONFLICT(key) DO UPDATE SET value=excluded.value, updated_at=excluded.updated_at,
                     updated_by=excluded.updated_by""", (m, api.now(), req.user["id"]))
    if m != old:
        audit.log(req, "moderation.mode", "settings", None, "MODERATION_MODE", old=old, new=m)
    return get_settings(req)


@route("POST", r"/api/admin/moderation/words", role="admin")
def add_words(req):
    """{words: "a, b\\nc", action} — several at once, separated by commas or new lines"""
    action = req.body.get("action") if req.body.get("action") in ("review", "block") else "review"
    raw = s(req.body.get("words"), 5000)
    words = [norm(w).strip(" .;") for w in re.split(r"[,\n;]", raw)]
    words = [w for w in dict.fromkeys(words) if 2 <= len(w) <= 60]
    if not words:
        fail("So'z kiriting (kamida 2 harf)")
    for w in words:
        req.c.execute("""INSERT INTO banned_words (word, action, created_at, created_by) VALUES (?,?,?,?)
                         ON CONFLICT(word) DO UPDATE SET action=excluded.action""", (w, action, api.now(), req.user["id"]))
    audit.log(req, "moderation.words", "settings", None, ", ".join(words)[:200], added=words, kind=action)
    return get_settings(req)


@route("DELETE", r"/api/admin/moderation/words/(\d+)", role="admin")
def delete_word(req, wid):
    r = req.c.execute("SELECT * FROM banned_words WHERE id=?", (to_int(wid),)).fetchone()
    if not r:
        fail("Topilmadi", 404)
    req.c.execute("DELETE FROM banned_words WHERE id=?", (r["id"],))
    audit.log(req, "moderation.words", "settings", None, r["word"], removed=[r["word"]])
    return get_settings(req)


@route("POST", r"/api/admin/moderation/test", role="staff")
def test_text(req):
    """try a text against the filter (the settings page)"""
    found = scan(req.c, [s(req.body.get("text"), 3000)])
    return {**found, "mode": mode(req.c)}


init()
