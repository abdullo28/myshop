"""Texnik xizmat rejimi: administrator saytni vaqtincha yopadi (Tizim bo'limida yoqib / o'chiradi).

Yoqilganda oddiy foydalanuvchilar va sotuvchilar «Texnik ishlar» sahifasini ko'radi, API ular uchun 503
qaytaradi. Administrator va moderatorlar sayt va admin panelda ishlashda davom etadi; kirish
(/api/auth/*), /api/config va /api/me hamma uchun ochiq — xodim yopiq saytga kira olishi uchun.
Holat app_settings jadvalida (kalit «maintenance») saqlanadi, server qayta ishga tushsa ham qoladi.
"""

import json
import re

import audit
import db
from web import fail, route, s

KEY = "maintenance"
DEFAULT_MESSAGE = "Saytda texnik ishlar olib borilmoqda. Tez orada qaytamiz!"
STATE = {"on": False, "message": "", "until": "", "since": None}
OPEN = re.compile(r"/api/(config|me|auth/.*|admin/.*)")   # everyone may call these while it is on

SCHEMA = """
CREATE TABLE IF NOT EXISTS app_settings (
    key TEXT PRIMARY KEY,
    value TEXT NOT NULL,
    updated_at INTEGER NOT NULL,
    updated_by INTEGER
);
"""


def init():
    c = db.connect()
    try:
        c.executescript(SCHEMA)
        r = c.execute("SELECT value FROM app_settings WHERE key=?", (KEY,)).fetchone()
        if r:
            try:
                STATE.update({k: v for k, v in json.loads(r["value"]).items() if k in STATE})
            except ValueError:
                pass
    finally:
        c.close()


def public():
    return {"on": STATE["on"], "message": STATE["message"] or DEFAULT_MESSAGE, "until": STATE["until"]}


def blocked(path, user):
    """is this API call closed by the maintenance mode?"""
    return STATE["on"] and not (user and user["role"] in ("admin", "moderator")) and not OPEN.fullmatch(path)


@route("GET", r"/api/admin/maintenance", role="admin")
def get_state(req):
    return {**public(), "message": STATE["message"], "since": STATE["since"], "default": DEFAULT_MESSAGE}


@route("PUT", r"/api/admin/maintenance", role="admin")
def set_state(req):
    import api
    d = req.body
    on = bool(d.get("on"))
    until = s(d.get("until"), 40)
    if until and not re.fullmatch(r"\d{4}-\d{2}-\d{2}T\d{2}:\d{2}", until):
        fail("Vaqtni to'g'ri kiriting")
    new = {"on": on, "message": s(d.get("message"), 300), "until": until,
           "since": (STATE["since"] if STATE["on"] else api.now()) if on else None}
    req.c.execute("""INSERT INTO app_settings (key, value, updated_at, updated_by) VALUES (?,?,?,?)
                     ON CONFLICT(key) DO UPDATE SET value=excluded.value, updated_at=excluded.updated_at,
                     updated_by=excluded.updated_by""", (KEY, json.dumps(new), api.now(), req.user["id"]))
    if on != STATE["on"]:
        audit.log(req, "maintenance.on" if on else "maintenance.off", "site", None, "", message=new["message"], until=until)
    req.c.commit()
    STATE.update(new)
    return get_state(req)


init()
