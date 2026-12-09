"""Video qo'shish usullari: administrator Tizim bo'limida o'chirib / yoqadi.

    upload     — videoni myshop.uz'ga fayl qilib yuklash
    instagram  — Instagram Reels havolasi
    youtube    — YouTube Shorts havolasi

O'chirilgan usul bilan yangi video qo'shib bo'lmaydi; avval qo'shilgan videolar lentada qoladi.
Holat app_settings jadvalida (kalit «video_sources») saqlanadi.
"""

import json

import audit
import db
import maintenance   # creates the app_settings table
from web import fail, route

KEY = "video_sources"
NAMES = {"upload": "Video yuklash", "instagram": "Instagram Reels", "youtube": "YouTube Shorts"}
STATE = {k: True for k in NAMES}


def init():
    c = db.connect()
    try:
        r = c.execute("SELECT value FROM app_settings WHERE key=?", (KEY,)).fetchone()
        if r:
            try:
                STATE.update({k: bool(v) for k, v in json.loads(r["value"]).items() if k in STATE})
            except ValueError:
                pass
    finally:
        c.close()


def public():
    return dict(STATE)


def require(kind):
    """stop a new video whose source the admin has switched off"""
    if not STATE.get(kind, True):
        fail(f"{NAMES[kind]} vaqtincha o'chirilgan", 403)


@route("GET", r"/api/admin/video-sources", role="admin")
def get_state(req):
    return public()


@route("PUT", r"/api/admin/video-sources", role="admin")
def set_state(req):
    import api
    d = req.body if isinstance(req.body, dict) else {}
    new = {k: bool(d[k]) if k in d else STATE[k] for k in STATE}
    req.c.execute("""INSERT INTO app_settings (key, value, updated_at, updated_by) VALUES (?,?,?,?)
                     ON CONFLICT(key) DO UPDATE SET value=excluded.value, updated_at=excluded.updated_at,
                     updated_by=excluded.updated_by""", (KEY, json.dumps(new), api.now(), req.user["id"]))
    for k in STATE:
        if new[k] != STATE[k]:
            audit.log(req, "video_source.on" if new[k] else "video_source.off", "site", None, NAMES[k])
    req.c.commit()
    STATE.update(new)
    return public()


init()
