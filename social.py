"""Videoni ijtimoiy tarmoqlarga joylash: Telegram kanal, YouTube Shorts, Instagram Reels, Facebook Reels.

Sotuvchi videoni myshop.uz'ga bir marta yuklaydi va tanlagan tarmoqlariga birdaniga joylaydi.
Hammasi rasmiy API'lar orqali; sotuvchi har bir tarmoqni kabinetdagi «Sozlamalar → Ijtimoiy tarmoqlar»da ulaydi.

Sozlamalar (muhit o'zgaruvchilari) — README.md dagi «Ijtimoiy tarmoqlar» bo'limiga qarang:
    PUBLIC_URL              saytning ochiq HTTPS manzili, masalan https://myshop.uz (OAuth qaytish manzillari uchun)
    TELEGRAM_BOT_TOKEN      sayt boti (kirish uchun ishlatilgan o'sha bot); sotuvchi uni kanaliga admin qiladi
    YOUTUBE_CLIENT_ID       Google Cloud -> OAuth client (Web). Bo'lmasa GOOGLE_CLIENT_ID ishlatiladi
    YOUTUBE_CLIENT_SECRET   o'sha client'ning secret'i
    META_APP_ID             developers.facebook.com dagi ilova (Instagram + Facebook)
    META_APP_SECRET
    META_API_VERSION        standart: v21.0

Joylash fonda ishlaydi (navbat): so'rov kutib qolmaydi, holati kabinetda ko'rinadi.
"""

import json
import mimetypes
import os
import secrets
import threading
import time
import traceback
import urllib.error
import urllib.parse
import urllib.request

import api
import auth
import db
from web import Redirect, fail, own, route, s

PUBLIC_URL = os.environ.get("PUBLIC_URL", "").rstrip("/")
YT_CLIENT_ID = os.environ.get("YOUTUBE_CLIENT_ID") or auth.GOOGLE_CLIENT_ID
YT_CLIENT_SECRET = os.environ.get("YOUTUBE_CLIENT_SECRET", "")
META_APP_ID = os.environ.get("META_APP_ID", "")
META_APP_SECRET = os.environ.get("META_APP_SECRET", "")
META_V = os.environ.get("META_API_VERSION", "v21.0")
GRAPH = f"https://graph.facebook.com/{META_V}"

NETWORKS = ("telegram", "youtube", "instagram", "facebook")
NAMES = {"telegram": "Telegram", "youtube": "YouTube Shorts", "instagram": "Instagram Reels", "facebook": "Facebook Reels"}
TG_MAX = 50 * 1024 * 1024       # Bot API: bots upload files up to 50 MB
CAPTION_MAX = {"telegram": 1024, "youtube": 5000, "instagram": 2200, "facebook": 2200}

SCHEMA = """
CREATE TABLE IF NOT EXISTS social_accounts (
    shop_id INTEGER NOT NULL REFERENCES shops(id) ON DELETE CASCADE,
    network TEXT NOT NULL,                  -- telegram | youtube | instagram | facebook
    name TEXT NOT NULL DEFAULT '',          -- channel / page / account shown to the seller
    url TEXT NOT NULL DEFAULT '',
    data TEXT NOT NULL DEFAULT '{}',        -- ids and tokens (never sent to the browser)
    created_at INTEGER NOT NULL,
    PRIMARY KEY (shop_id, network)
);
CREATE TABLE IF NOT EXISTS social_posts (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    video_id INTEGER NOT NULL REFERENCES videos(id) ON DELETE CASCADE,
    shop_id INTEGER NOT NULL REFERENCES shops(id) ON DELETE CASCADE,
    network TEXT NOT NULL,
    caption TEXT NOT NULL DEFAULT '',
    status TEXT NOT NULL DEFAULT 'queued',  -- queued | running | done | error
    url TEXT NOT NULL DEFAULT '',           -- the post on the network
    error TEXT NOT NULL DEFAULT '',
    attempts INTEGER NOT NULL DEFAULT 0,
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL,
    UNIQUE (video_id, network)
);
CREATE TABLE IF NOT EXISTS social_oauth (
    state TEXT PRIMARY KEY,
    shop_id INTEGER NOT NULL,
    network TEXT NOT NULL,
    data TEXT NOT NULL DEFAULT '{}',        -- Meta: pages to choose from
    created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_social_posts_status ON social_posts(status, id);
"""


def init():
    c = db.connect()
    try:
        c.executescript(SCHEMA)
        # a restart in the middle of an upload: try those again
        c.execute("UPDATE social_posts SET status='queued' WHERE status='running'")
        c.commit()
    finally:
        c.close()


init()


class SocialError(Exception):
    pass


def configured(network):
    if network == "telegram":
        return bool(auth.TELEGRAM_BOT_TOKEN)
    if network == "youtube":
        return bool(YT_CLIENT_ID and YT_CLIENT_SECRET and PUBLIC_URL)
    return bool(META_APP_ID and META_APP_SECRET and PUBLIC_URL)


# ================================================================ HTTP helpers
def http(method, url, params=None, data=None, headers=None, timeout=120):
    """-> (status, headers, parsed JSON or text). data: dict (form), bytes, or a file object"""
    if params:
        url += ("&" if "?" in url else "?") + urllib.parse.urlencode(params)
    body = data
    headers = dict(headers or {})
    if isinstance(data, dict):
        body = urllib.parse.urlencode(data).encode()
        headers.setdefault("Content-Type", "application/x-www-form-urlencoded")
    req = urllib.request.Request(url, data=body, method=method, headers=headers)
    try:
        with urllib.request.urlopen(req, timeout=timeout) as r:
            raw = r.read()
            st, hd = r.status, r.headers
    except urllib.error.HTTPError as e:
        raw, st, hd = e.read(), e.code, e.headers
    except (urllib.error.URLError, TimeoutError, OSError) as e:
        raise SocialError(f"Tarmoq bilan aloqa yo'q: {e}") from e
    try:
        out = json.loads(raw or b"null")
    except ValueError:
        out = raw.decode("utf-8", "replace")
    return st, hd, out


def api_error(out, fallback):
    if isinstance(out, dict):
        e = out.get("error")
        if isinstance(e, dict):
            return e.get("error_user_msg") or e.get("message") or fallback
        if isinstance(e, str):
            return out.get("error_description") or e
        if out.get("description"):
            return out["description"]   # Telegram
    return fallback


def multipart(fields, file_field, path, filename):
    """build a multipart/form-data body (the file is read once; videos here are at most 50 MB)"""
    boundary = "----myshop" + secrets.token_hex(12)
    parts = []
    for k, v in fields.items():
        parts.append(f'--{boundary}\r\nContent-Disposition: form-data; name="{k}"\r\n\r\n{v}\r\n'.encode())
    ctype = mimetypes.guess_type(filename)[0] or "video/mp4"
    parts.append(f'--{boundary}\r\nContent-Disposition: form-data; name="{file_field}"; filename="{filename}"\r\n'
                 f'Content-Type: {ctype}\r\n\r\n'.encode())
    with open(path, "rb") as f:
        parts.append(f.read())
    parts.append(f"\r\n--{boundary}--\r\n".encode())
    return b"".join(parts), f"multipart/form-data; boundary={boundary}"


def video_path(v):
    import storage   # brings the file back from R2 if it was moved there
    return storage.local_path(v["video_url"].rsplit("/", 1)[1])


# ================================================================ Telegram channel
def tg(method, **params):
    st, _, out = http("POST", f"https://api.telegram.org/bot{auth.TELEGRAM_BOT_TOKEN}/{method}", data=params, timeout=30)
    if not (isinstance(out, dict) and out.get("ok")):
        raise SocialError(api_error(out, "Telegram xatosi"))
    return out["result"]


def tg_channel_ref(v):
    v = (v or "").strip()
    v = v.replace("https://", "").replace("http://", "")
    for p in ("t.me/", "telegram.me/"):
        if v.lower().startswith(p):
            v = v[len(p):]
    v = v.split("/")[0].split("?")[0]
    if v.lstrip("-").isdigit():
        return v
    return "@" + v.lstrip("@") if v else ""


def post_telegram(v, acc, caption):
    path = video_path(v)
    if os.path.getsize(path) > TG_MAX:
        raise SocialError("Telegram bot 50 MB dan katta videoni yubora olmaydi")
    body, ctype = multipart({"chat_id": acc["chatId"], "caption": caption[:1024], "supports_streaming": "true"},
                            "video", path, "video.mp4")
    st, _, out = http("POST", f"https://api.telegram.org/bot{auth.TELEGRAM_BOT_TOKEN}/sendVideo", data=body,
                      headers={"Content-Type": ctype}, timeout=600)
    if not (isinstance(out, dict) and out.get("ok")):
        raise SocialError(api_error(out, "Telegram videoni qabul qilmadi"))
    msg = out["result"]
    return f"https://t.me/{acc['username']}/{msg['message_id']}" if acc.get("username") else ""


# ================================================================ YouTube Shorts
def yt_token(acc):
    st, _, out = http("POST", "https://oauth2.googleapis.com/token", data={
        "client_id": YT_CLIENT_ID, "client_secret": YT_CLIENT_SECRET,
        "refresh_token": acc["refresh"], "grant_type": "refresh_token"})
    if st != 200:
        raise SocialError("YouTube ruxsati bekor qilingan. Kabinetda YouTube'ni qayta ulang")
    return out["access_token"]


def post_youtube(v, acc, caption):
    token = yt_token(acc)
    path = video_path(v)
    size = os.path.getsize(path)
    title = (v["title"] or caption.split("\n")[0])[:90]
    if "#shorts" not in title.lower():
        title = (title + " #Shorts")[:100]
    meta = {"snippet": {"title": title, "description": caption[:5000], "categoryId": "22"},
            "status": {"privacyStatus": "public", "selfDeclaredMadeForKids": False}}
    st, hd, out = http("POST", "https://www.googleapis.com/upload/youtube/v3/videos",
                       params={"uploadType": "resumable", "part": "snippet,status"},
                       data=json.dumps(meta).encode(),
                       headers={"Authorization": f"Bearer {token}", "Content-Type": "application/json; charset=UTF-8",
                                "X-Upload-Content-Length": str(size), "X-Upload-Content-Type": "video/mp4"})
    loc = hd.get("Location") if hd else None
    if st != 200 or not loc:
        raise SocialError(api_error(out, "YouTube yuklashni boshlamadi"))
    with open(path, "rb") as f:
        st, _, out = http("PUT", loc, data=f, headers={"Content-Type": "video/mp4", "Content-Length": str(size)}, timeout=1800)
    if st not in (200, 201) or not isinstance(out, dict) or not out.get("id"):
        raise SocialError(api_error(out, "YouTube videoni qabul qilmadi"))
    return f"https://youtube.com/shorts/{out['id']}"


# ================================================================ Meta: Facebook Reels + Instagram Reels
def graph(method, path, **params):
    st, _, out = http(method, f"{GRAPH}/{path}", params=params if method == "GET" else None,
                      data=params if method != "GET" else None, timeout=120)
    if st != 200 or (isinstance(out, dict) and out.get("error")):
        raise SocialError(api_error(out, "Meta xatosi"))
    return out


def rupload(url, token, path, extra=None):
    """binary upload to Meta's upload host (Facebook Reels / Instagram resumable)"""
    size = os.path.getsize(path)
    with open(path, "rb") as f:
        st, _, out = http("POST", url, data=f, timeout=1800, headers={
            "Authorization": f"OAuth {token}", "offset": "0", "file_size": str(size),
            "Content-Type": "application/octet-stream", "Content-Length": str(size), **(extra or {})})
    if st != 200 or (isinstance(out, dict) and (out.get("error") or out.get("success") is False)):
        raise SocialError(api_error(out, "Videoni yuklab bo'lmadi"))
    return out


def post_facebook(v, acc, caption):
    token, page = acc["token"], acc["pageId"]
    start = graph("POST", f"{page}/video_reels", upload_phase="start", access_token=token)
    vid = start["video_id"]
    rupload(start.get("upload_url") or f"https://rupload.facebook.com/video-upload/{META_V}/{vid}", token, video_path(v))
    graph("POST", f"{page}/video_reels", upload_phase="finish", video_id=vid, video_state="PUBLISHED",
          description=caption[:2200], access_token=token)
    return f"https://www.facebook.com/reel/{vid}"


def post_instagram(v, acc, caption):
    token, ig = acc["token"], acc["igId"]
    if PUBLIC_URL.startswith("https://"):
        # Instagram downloads the file from our server itself
        cont = graph("POST", f"{ig}/media", media_type="REELS", video_url=PUBLIC_URL + v["video_url"],
                     caption=caption[:2200], share_to_feed="true", access_token=token)
    else:
        cont = graph("POST", f"{ig}/media", media_type="REELS", upload_type="resumable",
                     caption=caption[:2200], share_to_feed="true", access_token=token)
        rupload(cont.get("uri") or f"https://rupload.facebook.com/ig-api-upload/{META_V}/{cont['id']}", token, video_path(v))
    cid = cont["id"]
    for _ in range(120):   # Instagram processes the video: up to ~10 minutes
        st = graph("GET", cid, fields="status_code,status", access_token=token)
        if st.get("status_code") == "FINISHED":
            break
        if st.get("status_code") in ("ERROR", "EXPIRED"):
            raise SocialError("Instagram videoni qayta ishlay olmadi: " + str(st.get("status") or ""))
        time.sleep(5)
    else:
        raise SocialError("Instagram videoni juda uzoq qayta ishlayapti. Keyinroq qayta urinib ko'ring")
    media = graph("POST", f"{ig}/media_publish", creation_id=cid, access_token=token)
    try:
        return graph("GET", media["id"], fields="permalink", access_token=token).get("permalink", "")
    except SocialError:
        return ""


POSTERS = {"telegram": post_telegram, "youtube": post_youtube, "instagram": post_instagram, "facebook": post_facebook}


# ================================================================ queue + worker
_wake = threading.Event()
_started = False


def queue(c, video_id, shop_id, networks, caption):
    """put the video into the queue of the chosen (connected) networks"""
    if not isinstance(networks, list):
        fail("Tarmoqlar ro'yxati noto'g'ri")
    t = api.now()
    for n in dict.fromkeys(networks):
        if n not in NETWORKS:
            continue
        if not c.execute("SELECT 1 FROM social_accounts WHERE shop_id=? AND network=?", (shop_id, n)).fetchone():
            fail(f"{NAMES[n]} ulanmagan")
        c.execute("""INSERT INTO social_posts (video_id, shop_id, network, caption, status, created_at, updated_at)
                     VALUES (?,?,?,?, 'queued', ?, ?)
                     ON CONFLICT(video_id, network) DO UPDATE SET caption=excluded.caption, status='queued',
                       error='', updated_at=excluded.updated_at WHERE status != 'done'""",
                  (video_id, shop_id, n, caption, t, t))
    start_worker()
    _wake.set()


def work_once():
    c = db.connect()
    try:
        p = c.execute("""SELECT p.* FROM social_posts p JOIN videos v ON v.id = p.video_id
                         WHERE p.status='queued' AND v.moderation != 'pending' ORDER BY p.id LIMIT 1""").fetchone()
        if not p:
            return False
        c.execute("UPDATE social_posts SET status='running', attempts=attempts+1, updated_at=? WHERE id=?", (api.now(), p["id"]))
        c.commit()
        v = c.execute("SELECT * FROM videos WHERE id=?", (p["video_id"],)).fetchone()
        acc = c.execute("SELECT * FROM social_accounts WHERE shop_id=? AND network=?", (p["shop_id"], p["network"])).fetchone()
        try:
            if not v or v["source"] != "myshop":
                raise SocialError("Video topilmadi")
            if v["moderation"] == "rejected":
                raise SocialError("Video moderatsiyadan o'tmadi")
            if not os.path.isfile(video_path(v)):
                raise SocialError("Video fayli topilmadi")
            if not acc:
                raise SocialError(f"{NAMES[p['network']]} ulanmagan")
            if not configured(p["network"]):
                raise SocialError("Server sozlanmagan: API kalitlari kiritilmagan")
            url = POSTERS[p["network"]](v, json.loads(acc["data"]), p["caption"])
            c.execute("UPDATE social_posts SET status='done', url=?, error='', updated_at=? WHERE id=?", (url, api.now(), p["id"]))
        except SocialError as e:
            c.execute("UPDATE social_posts SET status='error', error=?, updated_at=? WHERE id=?", (str(e)[:500], api.now(), p["id"]))
        except Exception:  # noqa: BLE001 — never kill the worker
            traceback.print_exc()
            c.execute("UPDATE social_posts SET status='error', error=?, updated_at=? WHERE id=?",
                      ("Kutilmagan xatolik", api.now(), p["id"]))
        c.commit()
        return True
    finally:
        c.close()


def _loop():
    while True:
        try:
            while work_once():
                pass
        except Exception:  # noqa: BLE001
            traceback.print_exc()
        _wake.wait(30)
        _wake.clear()


def start_worker():
    global _started
    if not _started:
        _started = True
        threading.Thread(target=_loop, name="social-worker", daemon=True).start()


# ================================================================ routes: accounts
def account_json(c, shop_id):
    rows = {r["network"]: r for r in c.execute("SELECT * FROM social_accounts WHERE shop_id=?", (shop_id,))}
    return {n: {"name": NAMES[n], "configured": configured(n),
                "connected": n in rows, "account": rows[n]["name"] if n in rows else "",
                "url": rows[n]["url"] if n in rows else ""} for n in NETWORKS}


def save_account(c, shop_id, network, name, url, data):
    c.execute("""INSERT INTO social_accounts (shop_id, network, name, url, data, created_at) VALUES (?,?,?,?,?,?)
                 ON CONFLICT(shop_id, network) DO UPDATE SET name=excluded.name, url=excluded.url, data=excluded.data""",
              (shop_id, network, name, url, json.dumps(data), api.now()))


@route("GET", r"/api/social", role="seller")
def accounts(req):
    out = account_json(req.c, req.shop["id"])
    return {"networks": out, "bot": auth.TELEGRAM_BOT_USERNAME, "publicUrl": PUBLIC_URL,
            "ffmpeg": bool(api.FFMPEG), "maxMb": api.MAX_VIDEO_BYTES // 1024 // 1024}


@route("POST", r"/api/social/telegram", role="seller")
def connect_telegram(req):
    if not configured("telegram"):
        fail("Server sozlanmagan: TELEGRAM_BOT_TOKEN kiritilmagan")
    ref = tg_channel_ref(s(req.body.get("channel"), 100))
    if not ref:
        fail("Kanal manzilini kiriting, masalan @dokon_kanali")
    try:
        chat = tg("getChat", chat_id=ref)
        if chat.get("type") not in ("channel", "supergroup"):
            fail("Bu kanal emas")
        me = tg("getMe")
        member = tg("getChatMember", chat_id=chat["id"], user_id=me["id"])
    except SocialError as e:
        fail(f"Kanal topilmadi yoki bot unga qo'shilmagan ({e})")
    if member.get("status") != "administrator" or member.get("can_post_messages") is False:
        fail(f"@{me['username']} botini kanalga administrator qilib qo'shing va «Xabar joylash» huquqini bering")
    username = chat.get("username") or ""
    save_account(req.c, req.shop["id"], "telegram", chat.get("title") or ref,
                 f"https://t.me/{username}" if username else "", {"chatId": chat["id"], "username": username})
    return account_json(req.c, req.shop["id"])


@route("DELETE", r"/api/social/(telegram|youtube|meta)", role="seller")
def disconnect(req, net):
    nets = ("instagram", "facebook") if net == "meta" else (net,)
    req.c.executemany("DELETE FROM social_accounts WHERE shop_id=? AND network=?", [(req.shop["id"], n) for n in nets])
    return account_json(req.c, req.shop["id"])


def new_state(c, shop_id, network):
    st = secrets.token_urlsafe(24)
    c.execute("DELETE FROM social_oauth WHERE created_at < ?", (api.now() - 3600,))
    c.execute("INSERT INTO social_oauth (state, shop_id, network, created_at) VALUES (?,?,?,?)",
              (st, shop_id, network, api.now()))
    return st


def take_state(req, network):
    row = req.c.execute("SELECT * FROM social_oauth WHERE state=? AND network=?", (req.q("state"), network)).fetchone()
    if not row or row["shop_id"] != req.shop["id"] or row["created_at"] < api.now() - 3600:
        fail("Ulanish muddati o'tgan. Qaytadan urinib ko'ring")
    return row


def back(result, **q):
    return Redirect("/seller/settings?" + urllib.parse.urlencode({"social": result, **q}) + "#social")


# ---------- YouTube (Google OAuth, offline access -> refresh token)
@route("GET", r"/api/social/youtube/connect", role="seller")
def youtube_connect(req):
    if not configured("youtube"):
        return back("error", msg="Server sozlanmagan: YouTube API kalitlari kiritilmagan")
    return Redirect("https://accounts.google.com/o/oauth2/v2/auth?" + urllib.parse.urlencode({
        "client_id": YT_CLIENT_ID, "redirect_uri": PUBLIC_URL + "/api/social/youtube/callback",
        "response_type": "code", "access_type": "offline", "prompt": "consent", "include_granted_scopes": "true",
        "scope": "https://www.googleapis.com/auth/youtube.upload https://www.googleapis.com/auth/youtube.readonly",
        "state": new_state(req.c, req.shop["id"], "youtube")}))


@route("GET", r"/api/social/youtube/callback", role="seller")
def youtube_callback(req):
    if req.q("error"):
        return back("error", msg="YouTube ulanishi bekor qilindi")
    take_state(req, "youtube")
    try:
        st, _, tok = http("POST", "https://oauth2.googleapis.com/token", data={
            "code": req.q("code"), "client_id": YT_CLIENT_ID, "client_secret": YT_CLIENT_SECRET,
            "redirect_uri": PUBLIC_URL + "/api/social/youtube/callback", "grant_type": "authorization_code"})
        if st != 200 or not tok.get("refresh_token"):
            raise SocialError(api_error(tok, "Google ruxsat bermadi"))
        st, _, ch = http("GET", "https://www.googleapis.com/youtube/v3/channels", params={"part": "snippet", "mine": "true"},
                         headers={"Authorization": "Bearer " + tok["access_token"]})
        items = (ch or {}).get("items") or [] if isinstance(ch, dict) else []
        if not items:
            raise SocialError("Bu Google akkauntida YouTube kanal yo'q")
    except SocialError as e:
        return back("error", msg=str(e))
    chan = items[0]
    save_account(req.c, req.shop["id"], "youtube", chan["snippet"]["title"], f"https://youtube.com/channel/{chan['id']}",
                 {"refresh": tok["refresh_token"], "channelId": chan["id"]})
    return back("youtube")


# ---------- Meta (Facebook Login -> pages with their Instagram accounts)
META_SCOPES = "pages_show_list,pages_read_engagement,pages_manage_posts,business_management,instagram_basic,instagram_content_publish"


@route("GET", r"/api/social/meta/connect", role="seller")
def meta_connect(req):
    if not configured("instagram"):
        return back("error", msg="Server sozlanmagan: Meta (Instagram / Facebook) API kalitlari kiritilmagan")
    return Redirect(f"https://www.facebook.com/{META_V}/dialog/oauth?" + urllib.parse.urlencode({
        "client_id": META_APP_ID, "redirect_uri": PUBLIC_URL + "/api/social/meta/callback",
        "response_type": "code", "scope": META_SCOPES, "state": new_state(req.c, req.shop["id"], "meta")}))


def save_page(c, shop_id, p):
    save_account(c, shop_id, "facebook", p["name"], f"https://www.facebook.com/{p['id']}", {"pageId": p["id"], "token": p["token"]})
    ig = p.get("ig")
    if ig:
        save_account(c, shop_id, "instagram", "@" + ig["username"], f"https://instagram.com/{ig['username']}",
                     {"igId": ig["id"], "token": p["token"]})
    else:
        c.execute("DELETE FROM social_accounts WHERE shop_id=? AND network='instagram'", (shop_id,))


@route("GET", r"/api/social/meta/callback", role="seller")
def meta_callback(req):
    if req.q("error"):
        return back("error", msg="Meta ulanishi bekor qilindi")
    row = take_state(req, "meta")
    try:
        short = graph("GET", "oauth/access_token", client_id=META_APP_ID, client_secret=META_APP_SECRET,
                      redirect_uri=PUBLIC_URL + "/api/social/meta/callback", code=req.q("code"))
        long = graph("GET", "oauth/access_token", grant_type="fb_exchange_token", client_id=META_APP_ID,
                     client_secret=META_APP_SECRET, fb_exchange_token=short["access_token"])
        res = graph("GET", "me/accounts", fields="id,name,access_token,instagram_business_account{id,username}",
                    limit="100", access_token=long["access_token"])
    except SocialError as e:
        return back("error", msg=str(e))
    pages = [{"id": p["id"], "name": p["name"], "token": p["access_token"],
              "ig": p.get("instagram_business_account")} for p in res.get("data", [])]
    if not pages:
        return back("error", msg="Facebook sahifangiz topilmadi. Reels joylash uchun Facebook sahifasi kerak")
    if len(pages) == 1:
        save_page(req.c, req.shop["id"], pages[0])
        return back("meta")
    # several pages: the seller picks one in the cabinet
    req.c.execute("UPDATE social_oauth SET data=?, created_at=? WHERE state=?", (json.dumps(pages), api.now(), row["state"]))
    return back("meta-pick", state=row["state"])


@route("GET", r"/api/social/meta/pages", role="seller")
def meta_pages(req):
    row = take_state(req, "meta")
    return [{"id": p["id"], "name": p["name"], "instagram": "@" + p["ig"]["username"] if p.get("ig") else ""}
            for p in json.loads(row["data"])]


@route("POST", r"/api/social/meta/pick", role="seller")
def meta_pick(req):
    req.query["state"] = s(req.body.get("state"), 64)
    row = take_state(req, "meta")
    page = next((p for p in json.loads(row["data"]) if p["id"] == str(req.body.get("pageId"))), None)
    if not page:
        fail("Sahifa topilmadi")
    save_page(req.c, req.shop["id"], page)
    req.c.execute("DELETE FROM social_oauth WHERE state=?", (row["state"],))
    return account_json(req.c, req.shop["id"])


# ================================================================ routes: posts
def posts_json(rows):
    out = {}
    for p in rows:
        out.setdefault(str(p["video_id"]), []).append(
            {"id": p["id"], "network": p["network"], "status": p["status"], "url": p["url"], "error": p["error"],
             "updatedAt": p["updated_at"]})
    return out


@route("GET", r"/api/social/posts", role="seller")
def list_posts(req):
    """{videoId: [{network, status, url, error}]} for the seller's videos"""
    return posts_json(req.c.execute("SELECT * FROM social_posts WHERE shop_id=? ORDER BY id", (req.shop["id"],)))


@route("POST", r"/api/videos/(\d+)/publish", role="seller")
def publish(req, vid):
    v = own(req, "videos", vid, "Video topilmadi")
    if v["source"] != "myshop":
        fail("Faqat myshop.uz'ga yuklangan videoni joylash mumkin")
    nets = req.body.get("networks") or []
    if not nets:
        fail("Kamida bitta tarmoqni tanlang")
    queue(req.c, v["id"], req.shop["id"], nets, s(req.body.get("caption"), 2200) or default_caption(v))
    return posts_json(req.c.execute("SELECT * FROM social_posts WHERE video_id=?", (v["id"],)))


@route("POST", r"/api/social/posts/(\d+)/retry", role="seller")
def retry(req, pid):
    p = own(req, "social_posts", pid, "Topilmadi")
    if p["status"] != "error":
        fail("Faqat xato bilan tugagan joylashni qayta urinish mumkin")
    req.c.execute("UPDATE social_posts SET status='queued', error='', updated_at=? WHERE id=?", (api.now(), p["id"]))
    start_worker()
    _wake.set()
    return {"ok": True}


def default_caption(v):
    link = (PUBLIC_URL or "https://myshop.uz") + f"/v/{v['slug'] or v['id']}"
    return "\n\n".join(x for x in (v["title"], v["description"], f"🛒 {link}") if x)


# ================================================================ admin: what is set up on the server
@route("GET", r"/api/admin/system", role="admin")
def admin_system(req):
    import storage
    """which keys / options are set (never the values themselves) + cross-posting activity"""
    counts = {r["status"]: r["n"] for r in req.c.execute("SELECT status, COUNT(*) n FROM social_posts GROUP BY status")}
    errors = [{"id": r["id"], "network": r["network"], "error": r["error"], "shop": r["name"], "videoId": r["video_id"],
               "updatedAt": r["updated_at"]}
              for r in req.c.execute("""SELECT p.*, s.name FROM social_posts p JOIN shops s ON s.id=p.shop_id
                                        WHERE p.status='error' ORDER BY p.updated_at DESC LIMIT 20""")]
    connected = {r["network"]: r["n"] for r in req.c.execute("SELECT network, COUNT(*) n FROM social_accounts GROUP BY network")}
    return {
        "checks": [
            {"key": "PUBLIC_URL", "ok": PUBLIC_URL.startswith("https://"), "value": PUBLIC_URL,
             "hint": "Saytning HTTPS manzili. YouTube, Instagram va Facebook ulanishlari uchun shart"},
            {"key": "COOKIE_SECURE", "ok": auth.COOKIE_SECURE, "hint": "HTTPS da 1 qilib qo'ying"},
            {"key": "TELEGRAM_BOT_TOKEN", "ok": bool(auth.TELEGRAM_BOT_TOKEN), "hint": "Telegram bilan kirish, xabarnomalar, kanalga joylash"},
            {"key": "GOOGLE_CLIENT_ID", "ok": bool(auth.GOOGLE_CLIENT_ID), "hint": "Gmail bilan kirish"},
            {"key": "YOUTUBE_CLIENT_ID / SECRET", "ok": bool(YT_CLIENT_ID and YT_CLIENT_SECRET), "hint": "YouTube Shorts'ga joylash"},
            {"key": "META_APP_ID / SECRET", "ok": bool(META_APP_ID and META_APP_SECRET), "hint": "Instagram Reels va Facebook Reels'ga joylash"},
            {"key": "R2 (Cloudflare)", "ok": storage.enabled(),
             "hint": "Videolar Cloudflare R2 da saqlanadi" + (f" · ko'chirildi: {storage.STATUS['moved']}" if storage.STATUS["moved"] else "")
                     if storage.enabled() else "Ixtiyoriy: kalitlar kiritilsa, videolar serverda emas, R2 da saqlanadi",
             "value": storage.STATUS["error"] if storage.enabled() else ""},
            {"key": "ffmpeg", "ok": bool(api.FFMPEG), "hint": "Videolarni MP4 ga o'girish. Bo'lmasa faqat MP4 / MOV qabul qilinadi"},
        ],
        "mode": "checkout" if api.CHECKOUT else "classifieds",
        "maxVideoMb": api.MAX_VIDEO_BYTES // 1024 // 1024,
        "networks": {n: {"name": NAMES[n], "configured": configured(n), "shops": connected.get(n, 0)} for n in NETWORKS},
        "posts": {k: counts.get(k, 0) for k in ("queued", "running", "done", "error")},
        "errors": errors,
    }
