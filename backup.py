"""Zaxira nusxa: py server.py backup   (serverda har kuni systemd taymeri ishga tushiradi)

Arxivga kiradi: ma'lumotlar bazasi (sayt to'xtamasdan, SQLite backup API bilan olingan butun nusxa),
private/ (sotuvchilarni tasdiqlash hujjatlari) va uploads/ dagi rasmlar va ovozli xabarlar.
Videolar (*.mp4) kirmaydi: ular katta va R2 da yoki asl tarmoqda turadi.

Arxivlar BACKUP_DIR da (standart: baza yonidagi backups/) saqlanadi, KEEP_DAYS kundan eskisi o'chiriladi.
R2_BACKUP_BUCKET kiritilgan bo'lsa, arxiv R2 ga ham yuboriladi: backups/myshop-day-NN.tar.gz
(NN — oy kuni, shuning uchun R2 da oxirgi ~31 kunlik nusxa aylanib turadi, o'chirish shart emas).
Bu bucket ochiq domensiz bo'lishi SHART — arxivda foydalanuvchilar ma'lumoti bor.

Tiklash: arxivni oching, myshop.db ni DB_PATH ga, private/ va uploads/ ni joyiga qo'ying.
"""

import datetime
import glob
import os
import sqlite3
import tarfile
import tempfile
import time

import api
import db

BACKUP_DIR = os.environ.get("BACKUP_DIR", os.path.join(os.path.dirname(os.path.abspath(db.DB_PATH)), "backups"))
KEEP_DAYS = int(os.environ.get("BACKUP_KEEP_DAYS", "14"))
SKIP_EXT = (".mp4", ".part")


def _snapshot(dest):
    """a consistent copy of the live database (WAL included), without stopping the site"""
    src = sqlite3.connect(db.DB_PATH, timeout=30)
    out = sqlite3.connect(dest)
    try:
        src.backup(out)
        ok = out.execute("PRAGMA integrity_check").fetchone()[0]
        if ok != "ok":
            raise RuntimeError(f"Baza nusxasi buzuq: {ok}")
    finally:
        out.close()
        src.close()


def _add_dir(tar, path, arcname):
    if not os.path.isdir(path):
        return 0
    n = 0
    for root, _, files in os.walk(path):
        for f in files:
            if f.endswith(SKIP_EXT) or f.startswith("tmp-"):
                continue
            full = os.path.join(root, f)
            tar.add(full, arcname=os.path.join(arcname, os.path.relpath(full, path)))
            n += 1
    return n


def make():
    """build today's archive; returns its path"""
    import trust   # PRIVATE_DIR
    os.makedirs(BACKUP_DIR, mode=0o700, exist_ok=True)
    stamp = datetime.datetime.now().strftime("%Y-%m-%d_%H%M")
    path = os.path.join(BACKUP_DIR, f"myshop-{stamp}.tar.gz")
    with tempfile.TemporaryDirectory() as tmp:
        snap = os.path.join(tmp, "myshop.db")
        _snapshot(snap)
        part = path + ".part"
        with tarfile.open(part, "w:gz") as tar:
            tar.add(snap, arcname="myshop.db")
            files = _add_dir(tar, api.UPLOAD_DIR, "uploads") + _add_dir(tar, trust.PRIVATE_DIR, "private")
        os.replace(part, path)
    os.chmod(path, 0o600)
    print(f"Arxiv: {path} ({os.path.getsize(path) / 1024 / 1024:.1f} MB, fayllar: {files})")
    return path


def prune():
    cutoff = time.time() - KEEP_DAYS * 86400
    for f in glob.glob(os.path.join(BACKUP_DIR, "myshop-*.tar.gz")):
        if os.path.getmtime(f) < cutoff:
            os.remove(f)
            print("O'chirildi (eski):", os.path.basename(f))


def upload(path):
    import settings  # noqa: F401  (loads the R2 keys entered in the admin panel)
    import storage
    if not storage.backups_enabled():
        if storage.BACKUP_BUCKET and storage.BACKUP_BUCKET == storage.BUCKET:
            print("R2: zaxira bucket video bucketidan ALOHIDA bo'lishi kerak (u ochiq) — arxiv faqat serverda.")
        else:
            print("R2: zaxira bucket (R2_BACKUP_BUCKET) sozlanmagan — arxiv faqat serverda.")
        return False
    name = f"myshop-day-{datetime.date.today().day:02d}.tar.gz"
    storage.put(path, name, ctype="application/gzip", bucket=storage.BACKUP_BUCKET, prefix="backups/")
    print(f"R2: {storage.BACKUP_BUCKET}/backups/{name} ga yuborildi")
    return True


def run():
    path = make()
    prune()
    try:
        upload(path)
    except Exception as e:  # noqa: BLE001 — the local archive is still there
        print("R2 ga yuborib bo'lmadi:", e)
        return 2
    return 0
