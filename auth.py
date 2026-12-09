"""Kirish: Telegram Login Widget, Google (Gmail) Sign-In, sessiyalar.

Sozlamalar (muhit o'zgaruvchilari):
    GOOGLE_CLIENT_ID        Google Cloud Console -> OAuth client ID (Web)
    TELEGRAM_BOT_TOKEN      @BotFather bergan token
    TELEGRAM_BOT_USERNAME   bot nomi (masalan myshopuz_bot), /setdomain bilan domen ulangan bo'lishi kerak
    ADMIN_EMAILS            vergul bilan: shu pochtalar Google orqali kirganda admin bo'ladi
    ADMIN_TG_IDS            vergul bilan: shu Telegram ID lar admin bo'ladi
    COOKIE_SECURE=1         HTTPS da ishlaganda
"""

import hashlib
import hmac
import json
import os
import secrets
import threading
import time
import urllib.parse
import urllib.request

GOOGLE_CLIENT_ID = os.environ.get("GOOGLE_CLIENT_ID", "")
TELEGRAM_BOT_TOKEN = os.environ.get("TELEGRAM_BOT_TOKEN", "")
TELEGRAM_BOT_USERNAME = os.environ.get("TELEGRAM_BOT_USERNAME", "").lstrip("@")
ADMIN_EMAILS = {e.strip().lower() for e in os.environ.get("ADMIN_EMAILS", "").split(",") if e.strip()}
ADMIN_TG_IDS = {int(x) for x in os.environ.get("ADMIN_TG_IDS", "").split(",") if x.strip().isdigit()}
COOKIE_SECURE = os.environ.get("COOKIE_SECURE") == "1"
DEV_LOGIN = False  # server.py --dev bilan yoqiladi (faqat lokal sinov uchun!)

SESSION_COOKIE = "sid"
SESSION_DAYS = 30


class AuthError(Exception):
    pass


# ---------------------------------------------------------------- sessions
def create_session(c, user_id, ip="", ua=""):
    token = secrets.token_urlsafe(32)
    now = int(time.time())
    c.execute("INSERT INTO sessions (token, user_id, created_at, expires_at, ip, ua, last_seen) VALUES (?,?,?,?,?,?,?)",
              (token, user_id, now, now + SESSION_DAYS * 86400, ip[:64], ua[:300], now))
    c.execute("UPDATE users SET last_login=? WHERE id=?", (now, user_id))
    return token


def session_cookie(token, max_age=SESSION_DAYS * 86400):
    parts = [f"{SESSION_COOKIE}={token}", "Path=/", "HttpOnly", "SameSite=Lax", f"Max-Age={max_age}"]
    if COOKIE_SECURE:
        parts.append("Secure")
    return "; ".join(parts)


def user_from_token(c, token):
    if not token or len(token) > 100:
        return None
    return c.execute(
        """SELECT u.* FROM sessions s JOIN users u ON u.id = s.user_id
           WHERE s.token = ? AND s.expires_at > ? AND u.blocked = 0""",
        (token, int(time.time())),
    ).fetchone()


def destroy_session(c, token):
    # expired, not deleted: the admin's user card keeps the sign-in history
    c.execute("UPDATE sessions SET expires_at=? WHERE token=?", (int(time.time()), token))


def end_sessions(c, user_id, keep=""):
    """sign the user out everywhere (but the `keep` session)"""
    now = int(time.time())
    c.execute("UPDATE sessions SET expires_at=? WHERE user_id=? AND expires_at>? AND token!=?", (now, user_id, now, keep or ""))


# ---------------------------------------------------------------- passwords
PBKDF2_ITERS = 240_000
MIN_PASSWORD = 8


def hash_password(password):
    salt = secrets.token_hex(16)
    h = hashlib.pbkdf2_hmac("sha256", password.encode(), bytes.fromhex(salt), PBKDF2_ITERS).hex()
    return f"pbkdf2${PBKDF2_ITERS}${salt}${h}"


def check_password(stored, password):
    try:
        algo, iters, salt, h = (stored or "").split("$")
        if algo != "pbkdf2":
            return False
        got = hashlib.pbkdf2_hmac("sha256", password.encode(), bytes.fromhex(salt), int(iters)).hex()
    except ValueError:
        return False
    return hmac.compare_digest(got, h)


def password_problem(password):
    if len(password) < MIN_PASSWORD:
        return f"Parol kamida {MIN_PASSWORD} belgidan iborat bo'lsin"
    if len(password) > 200:
        return "Parol juda uzun"
    if password.isdigit() or password.isalpha():
        return "Parolda harf ham, raqam ham bo'lsin"
    return None


# failed sign-ins per key: 10 per email (50 per IP) in 15 minutes
_FAILS = {}
_FAILS_LOCK = threading.Lock()
FAIL_LIMIT, FAIL_WINDOW = 10, 900


def too_many_fails(*keys):
    cutoff = time.time() - FAIL_WINDOW
    with _FAILS_LOCK:
        for k in keys:
            _FAILS[k] = [t for t in _FAILS.get(k, []) if t > cutoff]
            # many users can share one IP (mobile NAT), so an IP gets a looser limit
            if len(_FAILS[k]) >= FAIL_LIMIT * (5 if k.startswith("ip:") else 1):
                return True
    return False


def note_fail(*keys):
    with _FAILS_LOCK:
        for k in keys:
            _FAILS.setdefault(k, []).append(time.time())


def clear_fails(*keys):
    with _FAILS_LOCK:
        for k in keys:
            _FAILS.pop(k, None)


# ---------------------------------------------------------------- users
def upsert_user(c, *, key, value, email="", name="", avatar="", tg_username=""):
    """Find a user by key (google_sub | tg_id | email) or create one. Returns the row."""
    assert key in ("google_sub", "tg_id", "email")
    row = c.execute(f"SELECT * FROM users WHERE {key} = ?", (value,)).fetchone()
    if row is None and email and key != "email":
        # same Gmail address already registered (e.g. via dev login) -> link it
        row = c.execute("SELECT * FROM users WHERE email = ?", (email,)).fetchone()
        if row is not None:
            # email sign-up is not verified, so whoever set the password may not own the address:
            # Google proves it does, so the password and that account's sessions go (the owner can set a new one)
            c.execute(f"UPDATE users SET {key}=?, password_hash='' WHERE id=?", (value, row["id"]))
            end_sessions(c, row["id"])
            row = c.execute("SELECT * FROM users WHERE id=?", (row["id"],)).fetchone()
    now = int(time.time())
    if row is None:
        cols = {"email": email or None, "name": name[:60], "avatar": avatar[:500],
                "tg_username": tg_username[:60], "created_at": now}
        if key != "email":
            cols[key] = value
        cur = c.execute(
            f"INSERT INTO users ({', '.join(cols)}) VALUES ({', '.join('?' * len(cols))})",
            tuple(cols.values()),
        )
        row = c.execute("SELECT * FROM users WHERE id=?", (cur.lastrowid,)).fetchone()
    else:
        c.execute(
            """UPDATE users SET avatar = CASE WHEN ? != '' THEN ? ELSE avatar END,
                                tg_username = CASE WHEN ? != '' THEN ? ELSE tg_username END,
                                name = CASE WHEN name = '' THEN ? ELSE name END
               WHERE id = ?""",
            (avatar, avatar[:500], tg_username, tg_username[:60], name[:60], row["id"]),
        )
    if row["blocked"]:
        raise AuthError("Hisobingiz bloklangan. Administrator bilan bog'laning.")
    # ADMIN_EMAILS only for an address the sign-in itself proves (Google); anyone can type an
    # e-mail into the password sign-up form. Password accounts: py server.py make-admin EMAIL
    email_proven = key == "google_sub" or DEV_LOGIN
    is_admin = (email_proven and (row["email"] or "").lower() in ADMIN_EMAILS) or (row["tg_id"] in ADMIN_TG_IDS)
    if is_admin and row["role"] != "admin":
        c.execute("UPDATE users SET role='admin' WHERE id=?", (row["id"],))
    return c.execute("SELECT * FROM users WHERE id=?", (row["id"],)).fetchone()


# ---------------------------------------------------------------- Google
def verify_google(credential):
    """Verify a Google Identity Services ID token via Google's tokeninfo endpoint."""
    if not GOOGLE_CLIENT_ID:
        raise AuthError("Google orqali kirish sozlanmagan")
    if not credential or len(credential) > 4096:
        raise AuthError("Google javobi noto'g'ri")
    url = "https://oauth2.googleapis.com/tokeninfo?" + urllib.parse.urlencode({"id_token": credential})
    try:
        with urllib.request.urlopen(url, timeout=10) as r:
            info = json.loads(r.read().decode())
    except Exception:
        raise AuthError("Google tokenini tekshirib bo'lmadi")
    if info.get("aud") != GOOGLE_CLIENT_ID:
        raise AuthError("Google tokeni boshqa ilova uchun berilgan")
    if info.get("iss") not in ("accounts.google.com", "https://accounts.google.com"):
        raise AuthError("Google tokeni noto'g'ri")
    if int(info.get("exp", 0)) < time.time():
        raise AuthError("Google tokeni eskirgan")
    if str(info.get("email_verified")).lower() != "true":
        raise AuthError("Pochta manzili tasdiqlanmagan")
    return {
        "sub": info["sub"],
        "email": info.get("email", "").lower(),
        "name": info.get("name") or info.get("email", "").split("@")[0],
        "avatar": info.get("picture", ""),
    }


# ---------------------------------------------------------------- Telegram
def verify_telegram(data):
    """Verify Telegram Login Widget data (https://core.telegram.org/widgets/login#checking-authorization)."""
    if not TELEGRAM_BOT_TOKEN:
        raise AuthError("Telegram orqali kirish sozlanmagan")
    if not isinstance(data, dict) or "hash" not in data or "id" not in data:
        raise AuthError("Telegram javobi noto'g'ri")
    fields = {k: str(v) for k, v in data.items() if k != "hash" and v is not None}
    check = "\n".join(f"{k}={fields[k]}" for k in sorted(fields))
    secret = hashlib.sha256(TELEGRAM_BOT_TOKEN.encode()).digest()
    expected = hmac.new(secret, check.encode(), hashlib.sha256).hexdigest()
    if not hmac.compare_digest(expected, str(data["hash"])):
        raise AuthError("Telegram imzosi noto'g'ri")
    if time.time() - int(fields.get("auth_date", 0)) > 86400:
        raise AuthError("Telegram ma'lumotlari eskirgan, qaytadan kiring")
    name = " ".join(x for x in (fields.get("first_name", ""), fields.get("last_name", "")) if x)
    return {
        "tg_id": int(fields["id"]),
        "name": name or fields.get("username", ""),
        "username": fields.get("username", ""),
        "avatar": fields.get("photo_url", ""),
    }


def notify_telegram(chat_id, text):
    """Fire-and-forget message from the bot (e.g. new order to the seller)."""
    if not TELEGRAM_BOT_TOKEN or not chat_id:
        return

    def send():
        try:
            body = urllib.parse.urlencode({"chat_id": chat_id, "text": text, "parse_mode": "HTML"}).encode()
            urllib.request.urlopen(
                f"https://api.telegram.org/bot{TELEGRAM_BOT_TOKEN}/sendMessage", body, timeout=10).close()
        except Exception as e:  # the order is saved anyway
            print("Telegram xabarini yuborib bo'lmadi:", e)

    threading.Thread(target=send, daemon=True).start()
