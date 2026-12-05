"""Admin amallari jurnali: kim (admin / moderator), qachon, nimani o'zgartirdi.

Har bir boshqaruv amali (bloklash, rol, do'kon holati, video tahriri / o'chirish, shikoyat qarori,
API kalitlari, buyurtma statusi) shu yerga yoziladi. Jurnalni faqat administrator ko'radi;
yozuvlarni o'chirish yoki tahrirlash imkoni yo'q.
"""

import json
import time

import db
from web import route, to_int

SCHEMA = """
CREATE TABLE IF NOT EXISTS admin_log (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    actor_id INTEGER,                       -- who did it (users.id)
    actor_name TEXT NOT NULL DEFAULT '',
    actor_role TEXT NOT NULL DEFAULT '',
    action TEXT NOT NULL,                   -- user.block, shop.block, video.edit, …
    target_type TEXT NOT NULL DEFAULT '',   -- user | shop | video | report | order | settings
    target_id INTEGER,
    target_name TEXT NOT NULL DEFAULT '',
    details TEXT NOT NULL DEFAULT '{}',     -- what exactly changed (old -> new), never secret values
    ip TEXT NOT NULL DEFAULT '',
    created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_admin_log_target ON admin_log(target_type, target_id, id);
CREATE INDEX IF NOT EXISTS idx_admin_log_actor ON admin_log(actor_id, id);
"""


def init():
    c = db.connect()
    try:
        c.executescript(SCHEMA)
        c.commit()
    finally:
        c.close()


init()


def log(req, action, target_type="", target_id=None, target_name="", **details):
    """write one entry in the request's transaction (it is saved only if the change itself is saved)"""
    u = req.user
    req.c.execute("""INSERT INTO admin_log (actor_id, actor_name, actor_role, action, target_type, target_id,
                     target_name, details, ip, created_at) VALUES (?,?,?,?,?,?,?,?,?,?)""",
                  (u["id"] if u else None, (u["name"] or u["email"] or "") if u else "", u["role"] if u else "",
                   action, target_type, target_id, (target_name or "")[:200],
                   json.dumps(details, ensure_ascii=False), getattr(req, "ip", "") or "", int(time.time())))


def entry_json(r):
    return {"id": r["id"], "actor": {"id": r["actor_id"], "name": r["actor_name"], "role": r["actor_role"]},
            "action": r["action"], "target": {"type": r["target_type"], "id": r["target_id"], "name": r["target_name"]},
            "details": json.loads(r["details"] or "{}"), "ip": r["ip"], "createdAt": r["created_at"]}


def entries(c, where=(), params=(), limit=50, before=None):
    where = list(where)
    params = list(params)
    if before:
        where.append("id < ?")
        params.append(before)
    w = ("WHERE " + " AND ".join(where)) if where else ""
    return [entry_json(r) for r in c.execute(f"SELECT * FROM admin_log {w} ORDER BY id DESC LIMIT ?", (*params, limit))]


@route("GET", r"/api/admin/log", role="admin")
def list_log(req):
    """?actor=ID &action=user.block|user.* &type=user &target=ID &q=text &before=ID -> {items, more, actors}"""
    where, params = [], []
    if to_int(req.q("actor")):
        where.append("actor_id = ?")
        params.append(to_int(req.q("actor")))
    act = req.q("action").strip()[:40]
    if act.endswith(".*"):
        where.append("action LIKE ?")
        params.append(act[:-1] + "%")
    elif act:
        where.append("action = ?")
        params.append(act)
    if req.q("type"):
        where.append("target_type = ?")
        params.append(req.q("type")[:20])
    if to_int(req.q("target")):
        where.append("target_id = ?")
        params.append(to_int(req.q("target")))
    q = req.q("q").strip()[:60]
    if q:
        where.append("(target_name LIKE ? OR actor_name LIKE ? OR details LIKE ?)")
        params += [f"%{q}%"] * 3
    items = entries(req.c, where, params, limit=51, before=to_int(req.q("before")) or None)
    actors = [{"id": r["actor_id"], "name": r["actor_name"], "role": r["actor_role"]} for r in req.c.execute(
        "SELECT actor_id, actor_name, actor_role FROM admin_log WHERE id IN (SELECT MAX(id) FROM admin_log GROUP BY actor_id) ORDER BY actor_name")]
    return {"items": items[:50], "more": len(items) > 50, "actors": actors}
