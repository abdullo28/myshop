"""Pochta egasini tekshirish: ro'yxatdan o'tish va parolni tiklash 6 xonali kod bilan.

Ro'yxatdan o'tishda hisob darhol yaratilmaydi: ism va parol (xeshi) email_codes jadvalida
kutib turadi, pochtaga kod yuboriladi va kod to'g'ri kiritilgandagina hisob ochiladi.
Shunday qilib birovning pochtasi bilan hisob ochib bo'lmaydi.
"""

import hashlib
import hmac
import json
import secrets

import api
import auth
import db
import mailer
from api import EMAIL_RE, login_response
from web import fail, route, s

SCHEMA = """
CREATE TABLE IF NOT EXISTS email_codes (
    email TEXT NOT NULL,
    purpose TEXT NOT NULL,          -- register | reset
    code_hash TEXT NOT NULL,
    data TEXT NOT NULL DEFAULT '{}',
    sends INTEGER NOT NULL DEFAULT 1,
    sent_at INTEGER NOT NULL,
    first_sent_at INTEGER NOT NULL,
    expires_at INTEGER NOT NULL,
    PRIMARY KEY (email, purpose)
);
"""
TTL = 15 * 60          # a code lives 15 minutes
RESEND_AFTER = 60      # seconds between two letters to one address
MAX_SENDS = 5          # letters to one address per hour


def init():
    c = db.connect()
    try:
        c.executescript(SCHEMA)
        c.execute("DELETE FROM email_codes WHERE expires_at < ?", (api.now() - 86400,))
        c.commit()
    finally:
        c.close()


def _hash(email, purpose, code):
    return hashlib.sha256(f"{purpose}:{email}:{code}".encode()).hexdigest()


LETTERS = {
    "register": ("myshop.uz ro'yxatdan o'tish kodi: {code}",
                 "Salom!\n\nmyshop.uz da ro'yxatdan o'tishni tasdiqlash kodi: {code}\n"
                 "Kod 15 daqiqa amal qiladi.\n\n"
                 "Код подтверждения регистрации на myshop.uz: {code}\n\n"
                 "Agar siz ro'yxatdan o'tmagan bo'lsangiz, bu xatni e'tiborsiz qoldiring.\n"
                 "Если вы не регистрировались, просто проигнорируйте это письмо.\n"),
    "reset": ("myshop.uz parolni tiklash kodi: {code}",
              "Salom!\n\nmyshop.uz da parolni tiklash kodi: {code}\n"
              "Kod 15 daqiqa amal qiladi.\n\n"
              "Код для восстановления пароля на myshop.uz: {code}\n\n"
              "Agar parolni siz tiklamayotgan bo'lsangiz, bu xatni e'tiborsiz qoldiring — parolingiz o'zgarmaydi.\n"
              "Если вы не запрашивали восстановление, проигнорируйте письмо — пароль не изменится.\n"),
}


def _html(text, code):
    lines = "".join(f"<p style=\"margin:0 0 10px\">{l}</p>" for l in text.split("\n") if l and code not in l)
    return (f"<div style=\"font-family:Arial,sans-serif;font-size:15px;color:#222;max-width:480px\">"
            f"<p style=\"font-size:18px;font-weight:bold\">myshop.uz</p>"
            f"<p style=\"font-size:32px;letter-spacing:8px;font-weight:bold;margin:18px 0\">{code}</p>"
            f"{lines}</div>")


def issue(req, email, purpose, data=None):
    """make a new code for this address and send it; the address must be checked by the caller"""
    if auth.too_many_fails("mail:" + req.ip):
        fail("Juda ko'p urinish. 15 daqiqadan keyin qayta urinib ko'ring.", 429)
    now = api.now()
    old = req.c.execute("SELECT * FROM email_codes WHERE email=? AND purpose=?", (email, purpose)).fetchone()
    sends, first = 1, now
    if old and now - old["first_sent_at"] < 3600:
        if now - old["sent_at"] < RESEND_AFTER:
            fail(f"Kod yuborildi. Qayta yuborish uchun {RESEND_AFTER - (now - old['sent_at'])} soniya kuting.", 429)
        if old["sends"] >= MAX_SENDS:
            fail("Bu pochtaga juda ko'p kod yuborildi. Bir soatdan keyin urinib ko'ring.", 429)
        sends, first = old["sends"] + 1, old["first_sent_at"]
    code = f"{secrets.randbelow(10**6):06d}"
    subject, text = (t.format(code=code) for t in LETTERS[purpose])
    if mailer.enabled():
        try:
            mailer.send(email, subject, text, _html(text, code))
        except mailer.MailError as e:
            print(f"[mail] {purpose} -> {email}: {e}", flush=True)
            fail("Xat yuborib bo'lmadi. Pochta manzilini tekshiring yoki keyinroq urinib ko'ring.", 502)
    elif auth.DEV_LOGIN:
        print(f"[mail] (sinov rejimi, SMTP yo'q) {email}: {subject}", flush=True)
    else:
        fail("Pochtaga kod yuborish hali sozlanmagan. Google yoki Telegram orqali kiring.", 503)
    auth.note_fail("mail:" + req.ip)   # counts letters per IP (10 per 15 minutes)
    req.c.execute("""INSERT INTO email_codes (email, purpose, code_hash, data, sends, sent_at, first_sent_at, expires_at)
                     VALUES (?,?,?,?,?,?,?,?)
                     ON CONFLICT(email, purpose) DO UPDATE SET code_hash=excluded.code_hash, data=excluded.data,
                     sends=excluded.sends, sent_at=excluded.sent_at, first_sent_at=excluded.first_sent_at,
                     expires_at=excluded.expires_at""",
                  (email, purpose, _hash(email, purpose, code), json.dumps(data or {}), sends, now, first, now + TTL))
    return {"pending": True, "email": email, "resendIn": RESEND_AFTER}


def check(req, email, purpose, code):
    """the stored data if the code is right (and the code is used up), else fail"""
    key = f"code:{purpose}:{email}"
    if auth.too_many_fails(key):
        fail("Juda ko'p noto'g'ri urinish. Yangi kod so'rang va 15 daqiqadan keyin urinib ko'ring.", 429)
    row = req.c.execute("SELECT * FROM email_codes WHERE email=? AND purpose=?", (email, purpose)).fetchone()
    if not row or row["expires_at"] < api.now():
        fail("Kod eskirgan. Yangi kod so'rang.", 400)
    code = "".join(ch for ch in str(code or "") if ch.isdigit())[:6]
    if not hmac.compare_digest(row["code_hash"], _hash(email, purpose, code)):
        auth.note_fail(key)
        fail("Kod noto'g'ri", 400)
    auth.clear_fails(key)
    req.c.execute("DELETE FROM email_codes WHERE email=? AND purpose=?", (email, purpose))
    return json.loads(row["data"] or "{}")


def _email(req):
    email = s(req.body.get("email"), 120).lower()
    if not EMAIL_RE.fullmatch(email):
        fail("Pochta manzili noto'g'ri")
    return email


# ---------------------------------------------------------------- registration
@route("POST", r"/api/auth/register")
def register(req):
    name = s(req.body.get("name"), 60)
    email = _email(req)
    password = str(req.body.get("password") or "")
    if len(name) < 2:
        fail("Ismingizni kiriting")
    if (problem := auth.password_problem(password)):
        fail(problem)
    if req.c.execute("SELECT 1 FROM users WHERE email=?", (email,)).fetchone():
        fail("Bu pochta allaqachon ro'yxatdan o'tgan. «Kirish» bo'limidan foydalaning.", 409)
    return 202, issue(req, email, "register", {"name": name, "password_hash": auth.hash_password(password)})


@route("POST", r"/api/auth/register/verify")
def register_verify(req):
    email = _email(req)
    data = check(req, email, "register", req.body.get("code"))
    if req.c.execute("SELECT 1 FROM users WHERE email=?", (email,)).fetchone():
        fail("Bu pochta allaqachon ro'yxatdan o'tgan. «Kirish» bo'limidan foydalaning.", 409)
    user = auth.upsert_user(req.c, key="email", value=email, email=email, name=data.get("name") or email.split("@")[0])
    req.c.execute("UPDATE users SET password_hash=? WHERE id=?", (data["password_hash"], user["id"]))
    return 201, login_response(req, req.c.execute("SELECT * FROM users WHERE id=?", (user["id"],)).fetchone())


# ---------------------------------------------------------------- forgotten password
@route("POST", r"/api/auth/reset")
def reset_start(req):
    email = _email(req)
    if not req.c.execute("SELECT 1 FROM users WHERE email=?", (email,)).fetchone():
        fail("Bu pochta bilan hisob topilmadi. «Ro'yxatdan o'tish» bo'limidan foydalaning.", 404)
    return 202, issue(req, email, "reset")


@route("POST", r"/api/auth/reset/confirm")
def reset_confirm(req):
    email = _email(req)
    password = str(req.body.get("password") or "")
    if (problem := auth.password_problem(password)):
        fail(problem)
    check(req, email, "reset", req.body.get("code"))
    row = req.c.execute("SELECT * FROM users WHERE email=?", (email,)).fetchone()
    if not row:
        fail("Hisob topilmadi", 404)
    if row["blocked"]:
        fail("Hisob bloklangan", 403)
    req.c.execute("UPDATE users SET password_hash=? WHERE id=?", (auth.hash_password(password), row["id"]))
    auth.end_sessions(req.c, row["id"])     # whoever else was signed in is signed out
    auth.clear_fails("em:" + email)
    return login_response(req, req.c.execute("SELECT * FROM users WHERE id=?", (row["id"],)).fetchone())


# ---------------------------------------------------------------- admin: test letter
@route("POST", r"/api/admin/mail-test", role="admin")
def mail_test(req):
    to = s(req.body.get("to"), 120).lower() or (req.user["email"] or "")
    if not EMAIL_RE.fullmatch(to):
        fail("Sinov xati uchun pochta manzilini kiriting")
    if not mailer.enabled():
        fail("Avval SMTP sozlamalarini kiriting va saqlang")
    try:
        mailer.send(to, "myshop.uz: sinov xati", "Pochta sozlamalari ishlayapti. Bu sinov xati.\n")
    except mailer.MailError as e:
        fail(str(e), 502)
    return {"ok": True, "to": to}


init()
