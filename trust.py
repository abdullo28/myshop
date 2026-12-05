"""Ishonch: e'lonlarga shikoyatlar va sotuvchini tasdiqlash (verifikatsiya).

Shikoyatlar — xaridor mahsulot, video yoki do'kon ustidan shikoyat qiladi («Qalbaki tovar», «Firibgarlik»…).
Bir e'lon ustidan bir necha kishi og'ir sabab bilan shikoyat qilsa (AUTO_HIDE), e'lon avtomatik ravishda
moderatsiya navbatiga qaytadi — moderator ko'rib chiqquncha xaridorlarga ko'rinmaydi.
Moderator: shikoyatni rad etadi, e'lonni olib tashlaydi (rad etilgan bo'ladi) yoki do'konni bloklaydi.

Tasdiqlash — sotuvchi STIR / JShShIR, rasmiy nomi va hujjat rasmini yuboradi; moderator tekshirib,
do'konga «Tasdiqlangan sotuvchi» belgisini beradi. Hujjat rasmlari ochiq papkada emas (PRIVATE_DIR),
faqat admin / moderator API orqali ko'ra oladi.
"""

import base64
import json
import os
import re
import secrets

import api
import audit
import auth
import db
from web import fail, route, s, to_int

REASONS = {"fake": "Qalbaki yoki soxta tovar", "prohibited": "Taqiqlangan tovar", "fraud": "Firibgarlik",
           "wrong": "Narx yoki tavsif noto'g'ri", "offensive": "Haqoratli yoki nomaqbul", "other": "Boshqa sabab"}
SERIOUS = ("fake", "prohibited", "fraud")
AUTO_HIDE = 3          # this many people with a serious reason -> back to the moderation queue
DAILY_LIMIT = 20       # complaints a user may send per day
TARGETS = ("item", "video", "shop")
KINDS = {"yatt": "Yakka tartibdagi tadbirkor (YaTT)", "mchj": "Yuridik shaxs (MChJ va b.)",
         "self": "O'zini o'zi band qilgan shaxs"}
PRIVATE_DIR = os.environ.get("PRIVATE_DIR", os.path.join(api.BASE_DIR, "private"))
DOC_DIR = os.path.join(PRIVATE_DIR, "verify")
DOC_RE = re.compile(r"(\d+)_[A-Za-z0-9_-]{16}\.(jpg|png|webp)")

SCHEMA = """
CREATE TABLE IF NOT EXISTS listing_reports (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    target_type TEXT NOT NULL,              -- item | video | shop
    target_id INTEGER NOT NULL,
    shop_id INTEGER,
    reporter_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    reason TEXT NOT NULL,
    comment TEXT NOT NULL DEFAULT '',
    snapshot TEXT NOT NULL DEFAULT '{}',    -- the listing as it was reported
    status TEXT NOT NULL DEFAULT 'new',     -- new | resolved | dismissed
    action TEXT NOT NULL DEFAULT '',        -- dismiss | hide | block
    note TEXT NOT NULL DEFAULT '',
    created_at INTEGER NOT NULL,
    resolved_at INTEGER,
    resolved_by INTEGER,
    UNIQUE (target_type, target_id, reporter_id)
);
CREATE INDEX IF NOT EXISTS idx_lreports_status ON listing_reports(status, target_type, target_id);
"""


def init():
    c = db.connect()
    try:
        c.executescript(SCHEMA)
        c.commit()
    finally:
        c.close()


def is_staff(user):
    return bool(user) and user["role"] in ("admin", "moderator")


# ================================================================ listings
def target_row(c, kind, tid):
    """-> (row, shop row) or (None, None)"""
    if kind == "shop":
        sh = c.execute("SELECT * FROM shops WHERE id=?", (tid,)).fetchone()
        return sh, sh
    row = c.execute(f"SELECT * FROM {'items' if kind == 'item' else 'videos'} WHERE id=?", (tid,)).fetchone()
    sh = row and row["shop_id"] and c.execute("SELECT * FROM shops WHERE id=?", (row["shop_id"],)).fetchone()
    return row, sh or None


def target_json(c, kind, tid):
    row, sh = target_row(c, kind, tid)
    if not row:
        return {"type": kind, "id": tid, "exists": False}
    out = {"type": kind, "id": tid, "exists": True,
           "shop": {"id": sh["id"], "slug": sh["slug"], "name": sh["name"], "logo": sh["logo"], "status": sh["status"],
                    "ownerId": sh["owner_id"], "verified": bool(sh["verified"])} if sh else None}
    if kind == "item":
        out.update(title=row["title"], text=row["description"], price=row["price"], url=f"/p/{tid}",
                   images=json.loads(row["images"] or "[]"), moderation=row["moderation"], active=bool(row["active"]))
    elif kind == "video":
        v = api.fetch_videos(c, ["v.id = ?"], (tid,), limit=1, public=False)
        out.update(title=row["title"], text=row["description"], url=f"/v/{tid}", video=v[0] if v else None,
                   moderation=row["moderation"], hidden=bool(row["hidden"]), userId=row["user_id"])
    else:
        out.update(title=row["name"], text=row["description"], url=f"/s/{row['slug']}", images=[row["logo"]] if row["logo"] else [])
    return out


@route("POST", r"/api/report", role="user")
def report_listing(req):
    """{type: item|video|shop, id, reason, comment}"""
    kind = req.body.get("type")
    tid = to_int(req.body.get("id"))
    if kind not in TARGETS or tid <= 0:
        fail("Noto'g'ri so'rov")
    reason = req.body.get("reason")
    if reason not in REASONS:
        fail("Shikoyat sababini tanlang")
    comment = s(req.body.get("comment"), 500)
    if reason == "other" and not comment:
        fail("Sababni qisqacha yozing")
    row, sh = target_row(req.c, kind, tid)
    if not row:
        fail("Topilmadi", 404)
    owner = sh["owner_id"] if sh else (row["user_id"] if kind == "video" else None)
    if owner == req.user["id"]:
        fail("O'z e'loningiz ustidan shikoyat qilib bo'lmaydi")
    if req.c.execute("SELECT 1 FROM listing_reports WHERE target_type=? AND target_id=? AND reporter_id=?",
                     (kind, tid, req.user["id"])).fetchone():
        fail("Siz bu e'lon ustidan allaqachon shikoyat qilgansiz")
    if req.c.execute("SELECT COUNT(*) FROM listing_reports WHERE reporter_id=? AND created_at > ?",
                     (req.user["id"], api.now() - 86400)).fetchone()[0] >= DAILY_LIMIT:
        fail("Bugun juda ko'p shikoyat yubordingiz. Ertaga urinib ko'ring")
    snap = {"title": row["name"] if kind == "shop" else row["title"], "text": row["description"]}
    req.c.execute("""INSERT INTO listing_reports (target_type, target_id, shop_id, reporter_id, reason, comment, snapshot, created_at)
                     VALUES (?,?,?,?,?,?,?,?)""",
                  (kind, tid, sh["id"] if sh else None, req.user["id"], reason, comment,
                   json.dumps(snap, ensure_ascii=False), api.now()))
    # several people say it is fake / fraud / prohibited: hide it until a moderator looks
    if kind in ("item", "video") and row["moderation"] == "approved":
        n = req.c.execute("""SELECT COUNT(*) FROM listing_reports WHERE target_type=? AND target_id=? AND status='new'
                             AND reason IN ('fake','prohibited','fraud')""", (kind, tid)).fetchone()[0]
        if n >= AUTO_HIDE:
            req.c.execute(f"UPDATE {'items' if kind == 'item' else 'videos'} SET moderation='pending', mod_flags=? WHERE id=?",
                          (f"shikoyatlar: {n}", tid))
    return {"ok": True}


def open_count(c):
    return c.execute("SELECT COUNT(*) FROM (SELECT 1 FROM listing_reports WHERE status='new' GROUP BY target_type, target_id)").fetchone()[0]


@route("GET", r"/api/admin/complaints", role="staff")
def admin_complaints(req):
    """listing complaints grouped by listing; ?status=new|done"""
    done = req.q("status") == "done"
    groups = req.c.execute(f"""SELECT target_type, target_id, COUNT(*) AS n, MAX(created_at) AS last
                               FROM listing_reports WHERE status {'!=' if done else '='} 'new'
                               GROUP BY target_type, target_id ORDER BY {'MAX(resolved_at)' if done else 'COUNT(*)'} DESC, last DESC
                               LIMIT 100""").fetchall()
    out = []
    for g in groups:
        rows = req.c.execute(f"""SELECT r.*, u.name AS reporter, m.name AS resolver FROM listing_reports r
                                 LEFT JOIN users u ON u.id = r.reporter_id LEFT JOIN users m ON m.id = r.resolved_by
                                 WHERE r.target_type=? AND r.target_id=? AND r.status {'!=' if done else '='} 'new'
                                 ORDER BY r.id DESC""", (g["target_type"], g["target_id"])).fetchall()
        snap = json.loads(rows[0]["snapshot"] or "{}")
        out.append({"type": g["target_type"], "id": g["target_id"], "count": g["n"], "last": g["last"],
                    "target": target_json(req.c, g["target_type"], g["target_id"]), "snapshot": snap,
                    "action": rows[0]["action"], "note": rows[0]["note"], "resolvedAt": rows[0]["resolved_at"],
                    "resolver": rows[0]["resolver"],
                    "reports": [{"id": r["id"], "reason": r["reason"], "reasonLabel": REASONS.get(r["reason"], r["reason"]),
                                 "comment": r["comment"], "reporter": r["reporter"] or "—", "reporterId": r["reporter_id"],
                                 "createdAt": r["created_at"]} for r in rows]})
    chat_new = req.c.execute("SELECT COUNT(*) FROM reports WHERE status='new'").fetchone()[0]
    return {"items": out, "counts": {"listing": open_count(req.c), "chat": chat_new}}


@route("POST", r"/api/admin/complaints/(item|video|shop)/(\d+)", role="staff")
def admin_complaint_action(req, kind, tid):
    """dismiss: nothing wrong; hide: the listing is rejected (the seller sees the note); block: the shop is blocked"""
    tid = to_int(tid)
    action = req.body.get("action")
    if action not in ("dismiss", "hide", "block") or (action == "hide" and kind == "shop"):
        fail("Noto'g'ri amal")
    note = s(req.body.get("note"), 300)
    row, sh = target_row(req.c, kind, tid)
    reports = req.c.execute("SELECT * FROM listing_reports WHERE target_type=? AND target_id=? AND status='new'",
                            (kind, tid)).fetchall()
    if not reports:
        fail("Ochiq shikoyat yo'q", 404)
    top = max((r["reason"] for r in reports), key=lambda x: (x in SERIOUS, [r["reason"] for r in reports].count(x)))
    table = "items" if kind == "item" else "videos"
    if row and kind != "shop":
        if action == "hide":
            note = note or REASONS[top]
            req.c.execute(f"UPDATE {table} SET moderation='rejected', mod_reason=?, mod_at=?, mod_by=? WHERE id=?",
                          (note, api.now(), req.user["id"], tid))
            import moderation
            moderation.notify_owner(req.c, kind, row, "rejected", note)
        elif action == "dismiss" and row["moderation"] == "pending" and row["mod_flags"].startswith("shikoyatlar"):
            req.c.execute(f"UPDATE {table} SET moderation='approved', mod_flags='', mod_at=?, mod_by=? WHERE id=?",
                          (api.now(), req.user["id"], tid))   # it was hidden only because of these complaints
    if action == "block":
        if not sh:
            fail("Bu e'lon do'konga tegishli emas")
        if sh["owner_id"] == req.user["id"]:
            fail("O'z do'koningizni bloklay olmaysiz")
        req.c.execute("UPDATE shops SET status='blocked' WHERE id=?", (sh["id"],))
    req.c.execute("""UPDATE listing_reports SET status=?, action=?, note=?, resolved_at=?, resolved_by=?
                     WHERE target_type=? AND target_id=? AND status='new'""",
                  ("dismissed" if action == "dismiss" else "resolved", action, note, api.now(), req.user["id"], kind, tid))
    title = (row["name"] if kind == "shop" else row["title"]) if row else f"#{tid}"
    audit.log(req, "complaint." + action, kind, tid, title, reason=top, count=len(reports), note=note,
              shop=sh and {"id": sh["id"], "name": sh["name"]})
    return {"ok": True}


# ================================================================ seller verification
def verify_json(sh, full=False):
    d = json.loads(sh["verify_data"] or "{}")
    out = {"status": sh["verify_status"] or ("approved" if sh["verified"] else ""), "verified": bool(sh["verified"]),
           "note": sh["verify_note"], "at": sh["verify_at"], "kinds": KINDS,
           "data": {"kind": d.get("kind", ""), "legalName": d.get("legalName", ""), "stir": d.get("stir", ""),
                    "comment": d.get("comment", ""), "docs": len(d.get("docs", [])), "sentAt": d.get("sentAt")}}
    if full:
        out["data"]["docs"] = d.get("docs", [])
    return out


@route("GET", r"/api/seller/verification", role="seller")
def seller_verification(req):
    return verify_json(req.c.execute("SELECT * FROM shops WHERE id=?", (req.shop["id"],)).fetchone())


def image_ext(data):
    ext = next((e for sig, e in api.MAGIC.items() if data.startswith(sig)), None)
    if not ext and data[:4] == b"RIFF" and data[8:12] == b"WEBP":
        ext = "webp"
    return ext if ext in ("jpg", "png", "webp") else None


@route("POST", r"/api/seller/verification/doc", role="seller", raw=True)
def upload_doc(req):
    """a document photo: kept outside the public uploads folder"""
    data = req.raw or b""
    if not data:
        fail("Fayl bo'sh")
    if len(data) > 5 * 1024 * 1024:
        fail("Rasm 5 MB dan oshmasin")
    ext = image_ext(data)
    if not ext:
        fail("Faqat JPG, PNG yoki WEBP rasm yuklash mumkin")
    os.makedirs(DOC_DIR, exist_ok=True)
    name = f"{req.shop['id']}_{secrets.token_urlsafe(12)}.{ext}"
    with open(os.path.join(DOC_DIR, name), "wb") as f:
        f.write(data)
    return 201, {"doc": name}


@route("POST", r"/api/seller/verification", role="seller")
def request_verification(req):
    sh = req.c.execute("SELECT * FROM shops WHERE id=?", (req.shop["id"],)).fetchone()
    if sh["verified"]:
        fail("Do'koningiz allaqachon tasdiqlangan")
    if sh["verify_status"] == "pending":
        fail("Arizangiz ko'rib chiqilmoqda")
    d = req.body
    kind = d.get("kind")
    if kind not in KINDS:
        fail("Faoliyat turini tanlang")
    legal = s(d.get("legalName"), 160)
    if len(legal) < 3:
        fail("Rasmiy nomini (yoki F.I.Sh.) kiriting")
    stir = re.sub(r"\D", "", str(d.get("stir") or ""))
    if len(stir) not in (9, 14):
        fail("STIR 9 xonali, JShShIR 14 xonali raqam bo'lishi kerak")
    docs = [x for x in (d.get("docs") or [])[:5] if isinstance(x, str)]
    for x in docs:
        m = DOC_RE.fullmatch(x)
        if not m or int(m.group(1)) != sh["id"] or not os.path.exists(os.path.join(DOC_DIR, x)):
            fail("Hujjat rasmi topilmadi. Qaytadan yuklang")
    if not docs:
        fail("Kamida bitta hujjat rasmini yuklang (guvohnoma yoki ro'yxatdan o'tganlik ma'lumotnomasi)")
    data = {"kind": kind, "legalName": legal, "stir": stir, "comment": s(d.get("comment"), 500), "docs": docs,
            "sentAt": api.now()}
    req.c.execute("UPDATE shops SET verify_status='pending', verify_data=?, verify_note='' WHERE id=?",
                  (json.dumps(data, ensure_ascii=False), sh["id"]))
    return seller_verification(req)


@route("GET", r"/api/admin/verifications", role="staff")
def admin_verifications(req):
    st = req.q("status") if req.q("status") in ("pending", "approved", "rejected") else "pending"
    where = "s.verified=1" if st == "approved" else "s.verify_status=?"
    rows = req.c.execute(f"""SELECT s.*, u.name AS owner_name, u.phone AS owner_phone, u.email AS owner_email,
                                    (SELECT COUNT(*) FROM items i WHERE i.shop_id=s.id) AS n_items,
                                    (SELECT COUNT(*) FROM videos v WHERE v.shop_id=s.id) AS n_videos,
                                    (SELECT COUNT(*) FROM listing_reports r WHERE r.shop_id=s.id) AS n_reports
                             FROM shops s JOIN users u ON u.id = s.owner_id WHERE {where}
                             ORDER BY COALESCE(s.verify_at, 0) DESC, s.id DESC LIMIT 200""",
                         () if st == "approved" else (st,)).fetchall()
    counts = {k: req.c.execute(q).fetchone()[0] for k, q in (
        ("pending", "SELECT COUNT(*) FROM shops WHERE verify_status='pending'"),
        ("approved", "SELECT COUNT(*) FROM shops WHERE verified=1"),
        ("rejected", "SELECT COUNT(*) FROM shops WHERE verify_status='rejected'"))}
    return {"counts": counts, "items": [{
        "shop": {"id": r["id"], "slug": r["slug"], "name": r["name"], "logo": r["logo"], "status": r["status"],
                 "phone": r["phone"], "createdAt": r["created_at"]},
        "owner": {"id": r["owner_id"], "name": r["owner_name"], "phone": r["owner_phone"], "email": r["owner_email"]},
        "stats": {"items": r["n_items"], "videos": r["n_videos"], "reports": r["n_reports"]},
        **verify_json(r, full=True)} for r in rows]}


@route("GET", r"/api/admin/verifications/doc/([A-Za-z0-9_.-]+)", role="staff")
def admin_doc(req, name):
    """a document photo as a data: URL (the files are not served publicly)"""
    m = DOC_RE.fullmatch(name)
    path = os.path.join(DOC_DIR, name)
    if not m or not os.path.exists(path):
        fail("Topilmadi", 404)
    with open(path, "rb") as f:
        data = f.read()
    mime = {"jpg": "image/jpeg", "png": "image/png", "webp": "image/webp"}[m.group(2)]
    return {"url": f"data:{mime};base64," + base64.b64encode(data).decode()}


@route("POST", r"/api/admin/verifications/(\d+)", role="staff")
def admin_verify(req, sid):
    """approve | reject (note required) | revoke"""
    sh = req.c.execute("SELECT * FROM shops WHERE id=?", (to_int(sid),)).fetchone()
    if not sh:
        fail("Do'kon topilmadi", 404)
    action = req.body.get("action")
    note = s(req.body.get("note"), 300)
    if action == "approve":
        if sh["verify_status"] != "pending" and not req.body.get("force"):
            fail("Ariza yo'q")
        req.c.execute("UPDATE shops SET verified=1, verify_status='approved', verify_note='', verify_at=?, verify_by=? WHERE id=?",
                      (api.now(), req.user["id"], sh["id"]))
        text = f"✅ Do'koningiz tasdiqlandi: <b>{api.html.escape(sh['name'])}</b>\nEndi nomingiz yonida «Tasdiqlangan sotuvchi» belgisi ko'rinadi."
    elif action in ("reject", "revoke"):
        if not note:
            fail("Sababni yozing")
        req.c.execute("UPDATE shops SET verified=0, verify_status=?, verify_note=?, verify_at=?, verify_by=? WHERE id=?",
                      ("rejected", note, api.now(), req.user["id"], sh["id"]))
        text = (f"❌ Do'kon tasdiqlanmadi: <b>{api.html.escape(sh['name'])}</b>\nSabab: {api.html.escape(note)}\n"
                f"Ma'lumotlarni to'g'rilab, kabinetda qayta yuborishingiz mumkin.") if action == "reject" else \
               f"⚠️ Do'koningizdan «Tasdiqlangan» belgisi olindi.\nSabab: {api.html.escape(note)}"
    else:
        fail("Noto'g'ri amal")
    audit.log(req, {"approve": "shop.verify", "reject": "shop.verify_reject", "revoke": "shop.unverify"}[action],
              "shop", sh["id"], sh["name"], note=note)
    owner = req.c.execute("SELECT tg_id FROM users WHERE id=?", (sh["owner_id"],)).fetchone()
    if owner and owner["tg_id"]:
        auth.notify_telegram(owner["tg_id"], text)
    return {"ok": True}


def pending_verifications(c):
    return c.execute("SELECT COUNT(*) FROM shops WHERE verify_status='pending'").fetchone()[0]


init()
