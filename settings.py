"""API kalitlari va sayt sozlamalari — admin panelda (Tizim) kiritiladi.

Panelda kiritilgan qiymat muhit o'zgaruvchisidan ustun turadi; panelda o'chirilsa, yana muhit
o'zgaruvchisi (bo'lsa) ishlaydi. Qiymatlar bazada (app_settings) saqlanadi va server ishga
tushganda hamda har saqlashda tegishli modullarga (auth, social) o'rnatiladi.
Maxfiy kalitlar brauzerga hech qachon to'liq yuborilmaydi — faqat oxirgi 4 belgisi.
"""

import json
import os
import re
import urllib.error
import urllib.request

import api
import audit
import auth
import db
import social
import mailer
import storage
from web import fail, route, s

# key, module, attribute, secret?, group
FIELDS = [
    ("PUBLIC_URL", social, "PUBLIC_URL", False, "site"),
    ("TELEGRAM_BOT_TOKEN", auth, "TELEGRAM_BOT_TOKEN", True, "telegram"),
    ("TELEGRAM_BOT_USERNAME", auth, "TELEGRAM_BOT_USERNAME", False, "telegram"),
    ("GOOGLE_CLIENT_ID", auth, "GOOGLE_CLIENT_ID", False, "google"),
    ("YOUTUBE_CLIENT_ID", social, "YT_CLIENT_ID", False, "youtube"),
    ("YOUTUBE_CLIENT_SECRET", social, "YT_CLIENT_SECRET", True, "youtube"),
    ("META_APP_ID", social, "META_APP_ID", False, "meta"),
    ("META_APP_SECRET", social, "META_APP_SECRET", True, "meta"),
    ("R2_ACCOUNT_ID", storage, "ACCOUNT_ID", False, "r2"),
    ("R2_ACCESS_KEY_ID", storage, "ACCESS_KEY_ID", False, "r2"),
    ("R2_SECRET_ACCESS_KEY", storage, "SECRET_ACCESS_KEY", True, "r2"),
    ("R2_BUCKET", storage, "BUCKET", False, "r2"),
    ("R2_PUBLIC_URL", storage, "PUBLIC_URL", False, "r2"),
    ("R2_BACKUP_BUCKET", storage, "BACKUP_BUCKET", False, "r2"),
    ("SMTP_HOST", mailer, "HOST", False, "smtp"),
    ("SMTP_PORT", mailer, "PORT", False, "smtp"),
    ("SMTP_USER", mailer, "USER", False, "smtp"),
    ("SMTP_PASSWORD", mailer, "PASSWORD", True, "smtp"),
    ("SMTP_FROM", mailer, "FROM", False, "smtp"),
]
KEYS = {f[0]: f for f in FIELDS}
ENV = {k: os.environ.get(k, "") for k in KEYS}   # what the server was started with

SCHEMA = """
CREATE TABLE IF NOT EXISTS app_settings (
    key TEXT PRIMARY KEY,
    value TEXT NOT NULL,
    updated_at INTEGER NOT NULL,
    updated_by INTEGER
);
"""


def clean(key, v):
    v = (v or "").strip()
    if key in ("PUBLIC_URL", "R2_PUBLIC_URL"):
        return v.rstrip("/")
    if key == "TELEGRAM_BOT_USERNAME":
        return v.lstrip("@")
    return v


def stored(c):
    return {r["key"]: r["value"] for r in c.execute("SELECT key, value FROM app_settings")}


def apply(c=None):
    """put the current values into the modules that use them"""
    own = c is None
    c = c or db.connect()
    try:
        saved = stored(c)
    finally:
        if own:
            c.close()
    for key, mod, attr, _, _ in FIELDS:
        setattr(mod, attr, clean(key, saved.get(key) or ENV[key]))
    if not social.YT_CLIENT_ID:   # the Gmail sign-in client works for YouTube too
        social.YT_CLIENT_ID = auth.GOOGLE_CLIENT_ID


def init():
    c = db.connect()
    try:
        c.executescript(SCHEMA)
        c.commit()
        apply(c)
    finally:
        c.close()


init()


def mask(v):
    return "••••" + v[-4:] if len(v) > 8 else "••••"


def fields_json(c):
    saved = stored(c)
    out = []
    for key, mod, attr, secret, group in FIELDS:
        cur = getattr(mod, attr) or ""
        source = "panel" if saved.get(key) else "env" if ENV[key] else ""
        out.append({"key": key, "group": group, "secret": secret, "set": bool(cur), "source": source,
                    "value": (mask(cur) if secret else cur) if cur else ""})
    return out


def telegram_me(token):
    try:
        with urllib.request.urlopen(f"https://api.telegram.org/bot{token}/getMe", timeout=10) as r:
            out = json.loads(r.read())
    except urllib.error.HTTPError:
        out = {}
    except (urllib.error.URLError, OSError, ValueError):
        fail("Telegram bilan aloqa yo'q. Keyinroq urinib ko'ring")
    if not out.get("ok"):
        fail("Telegram bot tokeni noto'g'ri")
    return out["result"]


@route("GET", r"/api/admin/settings", role="admin")
def get_settings(req):
    return {"fields": fields_json(req.c), "redirects": {
        "youtube": (social.PUBLIC_URL or "https://myshop.uz") + "/api/social/youtube/callback",
        "meta": (social.PUBLIC_URL or "https://myshop.uz") + "/api/social/meta/callback"}}


@route("PUT", r"/api/admin/settings", role="admin")
def save_settings(req):
    """{KEY: value} — only the fields that changed; "" removes the panel value (back to the env one)"""
    d = req.body
    if not isinstance(d, dict) or not d:
        fail("O'zgarish yo'q")
    vals = {}
    for k, v in d.items():
        if k not in KEYS:
            fail(f"Noma'lum sozlama: {k}")
        vals[k] = clean(k, s(v, 400))
    url = vals.get("PUBLIC_URL")
    if url and not re.fullmatch(r"https?://[\w.-]+(:\d+)?", url):
        fail("Sayt manzili https://myshop.uz ko'rinishida bo'lishi kerak")
    r2url = vals.get("R2_PUBLIC_URL")
    if r2url and not re.fullmatch(r"https://[\w.-]+(:\d+)?(/[\w./-]*)?", r2url):
        fail("R2 ochiq domeni https://media.myshop.uz ko'rinishida bo'lishi kerak")
    token = vals.get("TELEGRAM_BOT_TOKEN")
    if token:
        if not re.fullmatch(r"\d{5,}:[\w-]{30,}", token):
            fail("Telegram bot tokeni noto'g'ri. @BotFather bergan tokenni to'liq qo'ying")
        vals["TELEGRAM_BOT_USERNAME"] = telegram_me(token)["username"]   # check it and take the bot's name
    elif "TELEGRAM_BOT_TOKEN" in vals:
        vals["TELEGRAM_BOT_USERNAME"] = ""   # the token was removed: its bot name goes too
    for k in ("GOOGLE_CLIENT_ID", "YOUTUBE_CLIENT_ID"):
        if vals.get(k) and not vals[k].endswith(".apps.googleusercontent.com"):
            fail(f"{k} …apps.googleusercontent.com bilan tugashi kerak")
    if vals.get("SMTP_PORT") and vals["SMTP_PORT"] not in ("587", "465", "25", "2525"):
        fail("SMTP port 587 (tavsiya), 465 yoki 2525 bo'lishi kerak")
    if vals.get("SMTP_HOST") and not re.fullmatch(r"[\w.-]+", vals["SMTP_HOST"]):
        fail("SMTP server nomi noto'g'ri, masalan smtp.gmail.com")
    if vals.get("META_APP_ID") and not vals["META_APP_ID"].isdigit():
        fail("META_APP_ID faqat raqamlardan iborat")
    for k, v in vals.items():
        if v:
            req.c.execute("""INSERT INTO app_settings (key, value, updated_at, updated_by) VALUES (?,?,?,?)
                             ON CONFLICT(key) DO UPDATE SET value=excluded.value, updated_at=excluded.updated_at,
                             updated_by=excluded.updated_by""", (k, v, api.now(), req.user["id"]))
        else:
            req.c.execute("DELETE FROM app_settings WHERE key=?", (k,))
    audit.log(req, "settings.update", "settings", None, ", ".join(vals),
              changed=[k for k, v in vals.items() if v], removed=[k for k, v in vals.items() if not v])   # names only, never values
    apply(req.c)
    return get_settings(req)
