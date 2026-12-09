"""myshop.uz — qisqa videolar orqali xarid platformasi.

Faqat Python standart kutubxonasi ishlatiladi (o'rnatish shart emas):
    py server.py                      # http://localhost:8000
    py server.py --dev                # lokal sinov: pochta bilan parolsiz kirish yoqiladi
    py server.py make-admin EMAIL     # foydalanuvchini admin qilish (yoki Telegram ID)
    py server.py set-password EMAIL   # hisobga parol o'rnatish (pochta + parol bilan kirish uchun)
    py server.py backup               # zaxira nusxa: baza + fayllar (backup.py ga qarang)
Sozlamalar: README.md
"""

import json
import os
import re
import sys
import time
import traceback
from http.cookies import SimpleCookie
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import parse_qs, urlparse

import api  # noqa: F401  (registers routes)
import bulk  # noqa: F401  (Excel import / export routes)
import chat  # noqa: F401  (buyer <-> seller chat)
import crm  # noqa: F401  (seller CRM: clients, deals)
import sales  # noqa: F401  (CRM tools: quick replies, payment details, reviews, segments, reports)
import team  # (shop staff: managers in the CRM, orders and chats)
import warehouse  # noqa: F401  (goods and stock: cost price, suppliers, receipts, write-offs, stock counts)
import pos  # noqa: F401  (the register: shifts, sales, returns, customers' debts)
import finance  # noqa: F401  (profit, expenses, ABC analysis, Excel)
import social  # noqa: F401  (video cross-posting: Telegram, YouTube, Instagram, Facebook)
import storage  # (videos kept in Cloudflare R2 when its keys are set)
import emailauth  # noqa: F401  (e-mail codes: sign-up confirmation, forgotten password)
import seo  # (site title, meta tags, robots.txt, sitemap.xml — edited in the admin panel)
import settings  # noqa: F401  (API keys entered in the admin panel)
import catalog  # noqa: F401  (categories and sections, edited in the admin panel)
import search  # noqa: F401  (search conditions and suggestions under the search box)
import admin_tools  # noqa: F401  (admin: all products, Ctrl+K search, «Bugun» block)
import maintenance  # (the site closed for maintenance by the admin)
import sources  # noqa: F401  (ways to add a video, switched on / off by the admin)
import audit  # noqa: F401  (admin actions log)
import moderation  # noqa: F401  (listings queue, banned words)
import trust  # noqa: F401  (complaints about listings, seller verification)
import analytics  # noqa: F401  (charts and the sales funnel)
import auth
import db
from web import ROUTES, FileResult, HttpError, Redirect, Request

BASE_DIR = os.path.dirname(os.path.abspath(__file__))
STATIC_DIR = os.path.join(BASE_DIR, "static")
PORT = int(os.environ.get("PORT", "8000"))
MAX_JSON = 64 * 1024
MAX_RAW = 5 * 1024 * 1024 + 1024
UPLOAD_TYPES = {"jpg": "image/jpeg", "png": "image/png", "webp": "image/webp", "gif": "image/gif",
                "webm": "audio/webm", "ogg": "audio/ogg", "m4a": "audio/mp4", "mp3": "audio/mpeg", "mp4": "video/mp4"}


def client_ip(peer, xff):
    """X-Forwarded-For is trusted only from a proxy on this machine, and only its last entry
    (the one the proxy added): anyone can send the header to dodge the per-IP sign-in limits."""
    if peer in ("127.0.0.1", "::1") and xff and xff.rsplit(",", 1)[-1].strip():
        return xff.rsplit(",", 1)[-1].strip()
    return peer


class Handler(SimpleHTTPRequestHandler):
    server_version = "myshop"
    sys_version = ""

    def __init__(self, *a, **kw):
        super().__init__(*a, directory=STATIC_DIR, **kw)

    def log_message(self, fmt, *args):
        print("[%s] %s" % (self.log_date_time_string(), fmt % args))

    def end_headers(self):
        self.send_header("X-Content-Type-Options", "nosniff")
        self.send_header("Referrer-Policy", "strict-origin-when-cross-origin")
        self.send_header("X-Frame-Options", "SAMEORIGIN")
        super().end_headers()

    # ------------------------------------------------------------ responses
    def send_json(self, data, status=200, cookies=()):
        body = json.dumps(data, ensure_ascii=False).encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-store")
        for c in cookies:
            self.send_header("Set-Cookie", c)
        self.end_headers()
        self.wfile.write(body)

    def send_file(self, f):
        from urllib.parse import quote
        self.send_response(200)
        self.send_header("Content-Type", f.ctype)
        self.send_header("Content-Length", str(len(f.data)))
        self.send_header("Content-Disposition", f"attachment; filename*=UTF-8''{quote(f.filename)}")
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        self.wfile.write(f.data)

    # ------------------------------------------------------------ static
    def do_GET(self):
        u = urlparse(self.path)
        if u.path.startswith("/api/"):
            return self.handle_api("GET")
        m = re.fullmatch(r"/uploads/([A-Za-z0-9_-]+\.(jpg|png|webp|gif|webm|ogg|m4a|mp3|mp4))", u.path)
        if m:
            return self.send_upload(m.group(1))
        if u.path == "/robots.txt":
            return self.send_text(seo.robots_txt(), "text/plain; charset=utf-8")
        if u.path == "/sitemap.xml":
            return self.send_text(seo.sitemap_xml(), "application/xml; charset=utf-8")
        last = u.path.rsplit("/", 1)[-1]
        if "." not in last:  # client-side routes: /, /v/1, /s/shop, /seller, /admin ...
            return self.send_page(u.path, (parse_qs(u.query).get("lang") or ["uz"])[0])
        return super().do_GET()

    def send_page(self, path, lang="uz"):
        """index.html with the page's title / description / Open Graph tags (seo.py)"""
        try:
            body = seo.render(path, lang)
        except Exception:  # noqa: BLE001 — never lose the page over its meta tags
            traceback.print_exc()
            with open(os.path.join(STATIC_DIR, "index.html"), "rb") as f:
                body = f.read()
        self.send_response(200)
        self.send_header("Content-Type", "text/html; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-cache")
        self.end_headers()
        self.wfile.write(body)

    def send_text(self, text, ctype):
        body = text.encode("utf-8")
        self.send_response(200)
        self.send_header("Content-Type", ctype)
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "public, max-age=3600")
        self.end_headers()
        self.wfile.write(body)

    def send_upload(self, name):
        path = os.path.join(api.UPLOAD_DIR, name)
        if not os.path.isfile(path):
            if name.endswith(".mp4") and storage.enabled():   # moved to R2: the CDN serves it
                self.send_response(302)
                self.send_header("Location", storage.public_url(name))
                self.send_header("Cache-Control", "public, max-age=3600")
                self.send_header("Content-Length", "0")
                self.end_headers()
                return
            return self.send_json({"error": "Topilmadi"}, 404)
        ctype = UPLOAD_TYPES[name.rsplit(".", 1)[1]]
        size = os.path.getsize(path)
        # byte ranges: Safari plays audio / video only when the server supports them; video seeking needs them too
        rng = re.fullmatch(r"bytes=(\d*)-(\d*)", self.headers.get("Range") or "")
        start, end = 0, size - 1
        if rng and (rng.group(1) or rng.group(2)):
            if rng.group(1):
                start = int(rng.group(1))
                end = min(int(rng.group(2)), end) if rng.group(2) else end
            else:  # last N bytes
                start = max(0, size - int(rng.group(2)))
            if start > end:
                self.send_response(416)
                self.send_header("Content-Range", f"bytes */{size}")
                self.end_headers()
                return
            self.send_response(206)
            self.send_header("Content-Range", f"bytes {start}-{end}/{size}")
        else:
            self.send_response(200)
        self.send_header("Accept-Ranges", "bytes")
        self.send_header("Content-Type", ctype)
        self.send_header("Content-Length", str(end - start + 1))
        self.send_header("Cache-Control", "public, max-age=31536000, immutable")
        self.end_headers()
        if self.command == "HEAD":
            return
        with open(path, "rb") as f:
            f.seek(start)
            left = end - start + 1
            try:
                while left > 0:
                    chunk = f.read(min(256 * 1024, left))
                    if not chunk:
                        break
                    self.wfile.write(chunk)
                    left -= len(chunk)
            except (BrokenPipeError, ConnectionResetError):
                pass  # the player jumped to another position

    def do_POST(self):
        self.handle_api("POST")

    def do_PUT(self):
        self.handle_api("PUT")

    def do_DELETE(self):
        self.handle_api("DELETE")

    # ------------------------------------------------------------ api
    def handle_api(self, method):
        u = urlparse(self.path)
        for m, rx, fn, role, raw in ROUTES:
            if m != method:
                continue
            match = rx.fullmatch(u.path)
            if match:
                return self.dispatch(method, u, match, fn, role, raw)
        if not u.path.startswith("/api/"):
            return self.send_json({"error": "Topilmadi"}, 404)
        return self.send_json({"error": "Topilmadi"}, 404)

    def dispatch(self, method, u, match, fn, role, raw):
        # CSRF: state-changing requests must come from our own pages
        try:
            length = int(self.headers.get("Content-Length") or 0)
        except ValueError:
            length = -1
        if length < 0:   # a negative length would make rfile.read() take the whole stream, past the limits below
            return self.send_json({"error": "Noto'g'ri so'rov"}, 400)
        if method != "GET":
            origin = self.headers.get("Origin")
            if origin and urlparse(origin).netloc != self.headers.get("Host"):
                return self.send_json({"error": "Ruxsat yo'q"}, 403)
            ctype = (self.headers.get("Content-Type") or "").split(";")[0].strip().lower()
            if length and not raw and ctype != "application/json":
                return self.send_json({"error": "JSON kutilgan"}, 415)

        limit = api.MAX_VIDEO_BYTES if raw == "file" else MAX_RAW if raw else MAX_JSON
        if length > limit:
            if raw == "file":
                return self.send_json({"error": f"Video {api.MAX_VIDEO_BYTES // 1024 // 1024} MB dan oshmasin"}, 413)
            return self.send_json({"error": "So'rov juda katta"}, 413)
        tmp = None
        if raw == "file":
            # big uploads (video) go straight to a temporary file, not into memory
            os.makedirs(api.UPLOAD_DIR, exist_ok=True)
            tmp = os.path.join(api.UPLOAD_DIR, f"tmp-{os.getpid()}-{id(self)}-{time.time_ns()}.part")
            with open(tmp, "wb") as f:
                left = length
                while left > 0:
                    chunk = self.rfile.read(min(1024 * 1024, left))
                    if not chunk:
                        break
                    f.write(chunk)
                    left -= len(chunk)
            data = tmp
        else:
            data = self.rfile.read(length) if length else b""
        body = {}
        if data and not raw:
            try:
                body = json.loads(data.decode("utf-8"))
            except (ValueError, UnicodeDecodeError):
                return self.send_json({"error": "Noto'g'ri JSON"}, 400)
            if not isinstance(body, dict):
                return self.send_json({"error": "Noto'g'ri so'rov"}, 400)

        cookies = {k: v.value for k, v in SimpleCookie(self.headers.get("Cookie") or "").items()}
        query = {k: v[0] for k, v in parse_qs(u.query).items()}
        c = db.connect()
        try:
            user = auth.user_from_token(c, cookies.get(auth.SESSION_COOKIE))
            req = Request(method, u.path, query, body, data if raw else None, c, user, cookies, self.headers)
            req.ip = client_ip(self.client_address[0], self.headers.get("X-Forwarded-For"))
            if user:   # "last seen" of the session, at most once in 5 minutes
                c.execute("UPDATE sessions SET last_seen=?, ip=? WHERE token=? AND (last_seen IS NULL OR last_seen < ?)",
                          (api.now(), req.ip[:64], cookies.get(auth.SESSION_COOKIE), api.now() - 300))
            team.ctx.actor = None
            if maintenance.blocked(u.path, user):
                raise HttpError(503, maintenance.public()["message"])
            if role:
                if not user:
                    raise HttpError(401, "Avval tizimga kiring")
                if role == "admin" and user["role"] != "admin":
                    raise HttpError(403, "Faqat administrator uchun")
                if role == "staff" and user["role"] not in ("admin", "moderator"):
                    raise HttpError(403, "Faqat administrator yoki moderator uchun")
                if role == "seller":
                    req.shop, req.member = team.shop_for(c, user)
                    if not req.shop:
                        raise HttpError(403, "Avval do'kon oching")
                    if not req.shop["retail"] and team.RETAIL_API.fullmatch(u.path):
                        raise HttpError(403, "«Savdo va ombor» bo'limi o'chirilgan. Uni Sozlamalarda yoqing.")
                    if req.member:   # staff: CRM, orders and chats only, by role
                        req.member_role = team.role_of(c, user)
                        if not team.member_may(method, u.path, req.member_role):
                            raise HttpError(403, "Bu bo'lim faqat do'kon egasi uchun")
                        team.ctx.actor = user["name"]
            result = fn(req, *match.groups())
            status = 200
            if isinstance(result, tuple):
                status, result = result
            c.commit()
            if isinstance(result, FileResult):
                return self.send_file(result)
            if isinstance(result, Redirect):
                self.send_response(302)
                self.send_header("Location", result.url)
                for ck in req.set_cookies:
                    self.send_header("Set-Cookie", ck)
                self.send_header("Content-Length", "0")
                self.end_headers()
                return
            self.send_json(result, status, req.set_cookies)
        except HttpError as e:
            c.rollback()
            self.send_json({"error": e.message}, e.status)
        except Exception as e:  # never leak internals to the client
            c.rollback()
            import traceback
            traceback.print_exc()
            self.send_json({"error": "Serverda xatolik yuz berdi"}, 500)
        finally:
            c.close()
            if tmp and os.path.exists(tmp):
                os.remove(tmp)   # the handler moves the file away if it keeps it


def make_admin(who):
    db.init()
    c = db.connect()
    col = "tg_id" if who.isdigit() else "email"
    cur = c.execute(f"UPDATE users SET role='admin' WHERE {col}=?", (int(who) if who.isdigit() else who.lower(),))
    c.commit()
    print("Tayyor: admin qilindi." if cur.rowcount else "Topilmadi: avval saytga shu hisob bilan kiring.")


def set_password(email):
    import getpass
    db.init()
    c = db.connect()
    if not c.execute("SELECT 1 FROM users WHERE email=?", (email.lower(),)).fetchone():
        return print("Topilmadi: bunday pochtali foydalanuvchi yo'q.")
    password = getpass.getpass("Yangi parol: ")
    if (problem := auth.password_problem(password)):
        return print(problem)
    if getpass.getpass("Parolni takrorlang: ") != password:
        return print("Parollar mos kelmadi.")
    c.execute("UPDATE users SET password_hash=? WHERE email=?", (auth.hash_password(password), email.lower()))
    auth.end_sessions(c, c.execute("SELECT id FROM users WHERE email=?", (email.lower(),)).fetchone()["id"])
    c.commit()
    print("Tayyor: parol o'rnatildi.")


def main():
    args = sys.argv[1:]
    if args[:1] == ["make-admin"] and len(args) == 2:
        return make_admin(args[1])
    if args[:1] == ["set-password"] and len(args) == 2:
        return set_password(args[1])
    if args[:1] == ["backup"]:
        import backup
        db.init()
        sys.exit(backup.run())
    auth.DEV_LOGIN = "--dev" in args or os.environ.get("DEV_LOGIN") == "1"
    db.init()
    social.start_worker()   # after db.init: the worker reads the videos table
    storage.start_worker()  # moves uploaded videos to R2 (does nothing without R2 keys)
    crm.start_reminders()   # CRM tasks: Telegram reminders when they are due
    # On Windows SO_REUSEADDR lets a second server bind the same port silently,
    # so an old copy keeps answering requests. Refuse to start instead.
    ThreadingHTTPServer.allow_reuse_address = os.name != "nt"
    try:
        server = ThreadingHTTPServer(("0.0.0.0", PORT), Handler)
    except OSError:
        raise SystemExit(f"{PORT}-port band: avval eski serverni to'xtating (Ctrl+C) yoki PORT ni o'zgartiring.")
    print(f"myshop.uz ishga tushdi: http://localhost:{PORT}")
    if auth.DEV_LOGIN:
        print("DIQQAT: --dev rejimi. Pochta bilan parolsiz kirish yoqilgan. Internetda ishlatmang!")
    if not (auth.GOOGLE_CLIENT_ID or auth.TELEGRAM_BOT_TOKEN):
        print("Eslatma: GOOGLE_CLIENT_ID yoki TELEGRAM_BOT_TOKEN sozlanmagan (README.md ga qarang).")
    server.serve_forever()


if __name__ == "__main__":
    main()
