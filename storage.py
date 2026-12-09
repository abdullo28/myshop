"""Videolarni Cloudflare R2 da saqlash (ixtiyoriy). Kalitlar admin panelda (Tizim → API kalitlari) kiritiladi.

    R2_ACCOUNT_ID          Cloudflare → R2 → Account ID
    R2_ACCESS_KEY_ID       R2 → Manage API tokens → Object Read & Write tokeni
    R2_SECRET_ACCESS_KEY   o'sha tokenning secret'i
    R2_BUCKET              bucket nomi (masalan myshop-videos)
    R2_PUBLIC_URL          bucketga ulangan ochiq domen (masalan https://media.myshop.uz)
    R2_BACKUP_BUCKET       zaxira nusxalar uchun ALOHIDA bucket, ochiq domensiz (backup.py)
    R2_ENDPOINT            (faqat muhitdan, ixtiyoriy) boshqa S3-mos xizmat yoki sinov serveri

Kalitlar kiritilmasa hammasi avvalgidek: videolar serverning uploads/ papkasida.
Kiritilsa, fon jarayoni yuklangan videolarni (avval yuklanganlarini ham) R2 ga ko'chiradi va
serverdagi nusxasini o'chiradi. Bazadagi manzil o'zgarmaydi (/uploads/x.mp4): fayl serverda
bo'lmasa, server so'rovni R2 dagi ochiq manzilga yo'naltiradi (302). Ijtimoiy tarmoqqa joylash
uchun fayl kerak bo'lsa, u R2 dan qayta yuklab olinadi. Videoni ijtimoiy tarmoqlarga joylash
tugamaguncha u serverda qoladi.
"""

import datetime
import hashlib
import hmac
import os
import threading
import time
import traceback
import urllib.error
import urllib.parse
import urllib.request

import db

ACCOUNT_ID = os.environ.get("R2_ACCOUNT_ID", "")
ACCESS_KEY_ID = os.environ.get("R2_ACCESS_KEY_ID", "")
SECRET_ACCESS_KEY = os.environ.get("R2_SECRET_ACCESS_KEY", "")
BUCKET = os.environ.get("R2_BUCKET", "")
PUBLIC_URL = os.environ.get("R2_PUBLIC_URL", "")
BACKUP_BUCKET = os.environ.get("R2_BACKUP_BUCKET", "")   # private: never the public videos bucket
ENDPOINT = os.environ.get("R2_ENDPOINT", "")   # default: https://<account>.r2.cloudflarestorage.com
PREFIX = "videos/"
INTERVAL = 60   # seconds between offload rounds
STATUS = {"moved": 0, "error": "", "errorAt": None}


class StorageError(Exception):
    pass


def enabled():
    return bool((ACCOUNT_ID or ENDPOINT) and ACCESS_KEY_ID and SECRET_ACCESS_KEY and BUCKET and PUBLIC_URL)


def public_url(name):
    return f"{PUBLIC_URL.rstrip('/')}/{PREFIX}{name}"


# ---------------------------------------------------------------- AWS Signature V4 (R2 speaks the S3 API)
def _hmac(key, msg):
    return hmac.new(key, msg.encode(), hashlib.sha256).digest()


def sign(method, url, headers, payload_hash, key_id, secret, region="auto", service="s3", when=None):
    """returns the headers to send: the given ones + x-amz-date, x-amz-content-sha256, Authorization"""
    when = when or datetime.datetime.now(datetime.timezone.utc)
    amz_date, day = when.strftime("%Y%m%dT%H%M%SZ"), when.strftime("%Y%m%d")
    u = urllib.parse.urlsplit(url)
    h = {k.lower(): str(v).strip() for k, v in headers.items()}
    h.update({"host": u.netloc, "x-amz-date": amz_date})
    if service == "s3":
        h["x-amz-content-sha256"] = payload_hash
    names = sorted(h)
    query = "&".join(f"{urllib.parse.quote(k, safe='-_.~')}={urllib.parse.quote(v, safe='-_.~')}"
                     for k, v in sorted(urllib.parse.parse_qsl(u.query, keep_blank_values=True)))
    canonical = "\n".join([method, urllib.parse.quote(u.path or "/", safe="/-_.~"), query,
                           "".join(f"{k}:{h[k]}\n" for k in names), ";".join(names), payload_hash])
    scope = f"{day}/{region}/{service}/aws4_request"
    to_sign = "\n".join(["AWS4-HMAC-SHA256", amz_date, scope, hashlib.sha256(canonical.encode()).hexdigest()])
    key = _hmac(_hmac(_hmac(_hmac(("AWS4" + secret).encode(), day), region), service), "aws4_request")
    signature = hmac.new(key, to_sign.encode(), hashlib.sha256).hexdigest()
    h["authorization"] = (f"AWS4-HMAC-SHA256 Credential={key_id}/{scope}, "
                          f"SignedHeaders={';'.join(names)}, Signature={signature}")
    h.pop("host")
    return h


def _object_url(name, bucket=None, prefix=PREFIX):
    base = (ENDPOINT or f"https://{ACCOUNT_ID}.r2.cloudflarestorage.com").rstrip("/")
    return f"{base}/{bucket or BUCKET}/{prefix}{name}"


def _request(method, name, body=None, payload_hash=None, headers=None, timeout=60, bucket=None, prefix=PREFIX):
    url = _object_url(name, bucket, prefix)
    h = sign(method, url, headers or {}, payload_hash or hashlib.sha256(b"").hexdigest(), ACCESS_KEY_ID, SECRET_ACCESS_KEY)
    req = urllib.request.Request(url, data=body, method=method, headers=h)
    try:
        return urllib.request.urlopen(req, timeout=timeout)
    except urllib.error.HTTPError as e:
        detail = e.read(300).decode("utf-8", "replace")
        raise StorageError(f"R2 {method} {e.code}: {detail}") from None
    except (urllib.error.URLError, OSError) as e:
        raise StorageError(f"R2 bilan aloqa yo'q: {e}") from None


def _file_sha256(path):
    h = hashlib.sha256()
    with open(path, "rb") as f:
        for chunk in iter(lambda: f.read(1 << 20), b""):
            h.update(chunk)
    return h.hexdigest()


def put(path, name, ctype="video/mp4", bucket=None, prefix=PREFIX):
    size = os.path.getsize(path)
    headers = {"Content-Type": ctype, "Content-Length": str(size)}
    if bucket is None:   # videos: the file never changes
        headers["Cache-Control"] = "public, max-age=31536000, immutable"
    with open(path, "rb") as f:
        _request("PUT", name, body=f, payload_hash=_file_sha256(path), timeout=900, headers=headers,
                 bucket=bucket, prefix=prefix).close()


def backups_enabled():
    """a private bucket for backups, different from the public videos bucket"""
    return bool((ACCOUNT_ID or ENDPOINT) and ACCESS_KEY_ID and SECRET_ACCESS_KEY and BACKUP_BUCKET
                and BACKUP_BUCKET != BUCKET)


def get(name, path):
    tmp = path + ".part"
    with _request("GET", name, timeout=900) as r, open(tmp, "wb") as f:
        for chunk in iter(lambda: r.read(1 << 20), b""):
            f.write(chunk)
    os.replace(tmp, path)


def delete(name):
    _request("DELETE", name).close()


# ---------------------------------------------------------------- local copies
def upload_dir():
    import api
    return api.UPLOAD_DIR


def local_path(name):
    """the video file on this server; brought back from R2 if it was moved there (social posting needs it)"""
    path = os.path.join(upload_dir(), name)
    if not os.path.isfile(path) and enabled():
        try:
            get(name, path)
        except StorageError as e:
            _error(e)
    return path


def forget(name):
    """the video was deleted: remove both copies (in the background — R2 may be slow)"""
    path = os.path.join(upload_dir(), name)
    try:
        os.remove(path)
    except OSError:
        pass
    if enabled():
        threading.Thread(target=lambda: _quiet(delete, name), daemon=True).start()


def _quiet(fn, *a):
    try:
        fn(*a)
    except StorageError as e:
        _error(e)


def _error(e):
    STATUS.update(error=str(e)[:300], errorAt=int(time.time()))
    print("R2:", e)


# ---------------------------------------------------------------- background offload
def offload_once():
    """move every video that is ready (saved, not waiting for social posting) to R2"""
    if not enabled():
        return 0
    c = db.connect()
    try:
        rows = c.execute("""SELECT v.video_url FROM videos v WHERE v.source='myshop'
                            AND NOT EXISTS (SELECT 1 FROM social_posts p WHERE p.video_id=v.id
                                            AND p.status IN ('queued', 'running'))""").fetchall()
    finally:
        c.close()
    moved = 0
    for r in rows:
        name = r["video_url"].rsplit("/", 1)[1]
        path = os.path.join(upload_dir(), name)
        if not os.path.isfile(path):
            continue
        try:
            put(path, name)
        except StorageError as e:
            _error(e)
            break   # wrong keys or no network: try again next round
        try:
            os.remove(path)
        except OSError:
            continue   # being served right now (Windows): next round
        moved += 1
        STATUS["moved"] += 1
    if moved:
        STATUS.update(error="", errorAt=None)
    return moved


_started = False


def _loop():
    while True:
        try:
            offload_once()
        except Exception:  # noqa: BLE001 — never kill the worker
            traceback.print_exc()
        time.sleep(INTERVAL)


def start_worker():
    global _started
    if not _started:
        _started = True
        threading.Thread(target=_loop, name="r2-offload", daemon=True).start()
