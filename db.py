"""SQLite ma'lumotlar bazasi: sxema, migratsiyalar va yordamchi funksiyalar."""

import os
import sqlite3

BASE_DIR = os.path.dirname(os.path.abspath(__file__))
DB_PATH = os.environ.get("DB_PATH", os.path.join(BASE_DIR, "myshop.db"))

ROLES = ("user", "seller", "moderator", "admin")   # moderator: admin panel without roles / system
ORDER_STATUSES = {
    "new": "Yangi",
    "confirmed": "Tasdiqlandi",
    "shipping": "Yetkazilmoqda",
    "delivered": "Yetkazildi",
    "cancelled": "Bekor qilindi",
}
# history entries that are not a status change
EVENT_LABELS = {**ORDER_STATUSES, "edited": "Buyurtma o'zgartirildi"}
# statuses in which the seller may still change the order contents
EDITABLE_STATUSES = ("new", "confirmed")
# seller may move an order only forward along this chain (or cancel it)
ORDER_FLOW = {
    "new": ("confirmed", "cancelled"),
    "confirmed": ("shipping", "cancelled"),
    "shipping": ("delivered", "cancelled"),
    "delivered": (),
    "cancelled": (),
}

SCHEMA = """
CREATE TABLE IF NOT EXISTS users (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    email TEXT UNIQUE,
    google_sub TEXT UNIQUE,
    tg_id INTEGER UNIQUE,
    tg_username TEXT NOT NULL DEFAULT '',
    name TEXT NOT NULL DEFAULT '',
    avatar TEXT NOT NULL DEFAULT '',
    phone TEXT NOT NULL DEFAULT '',
    role TEXT NOT NULL DEFAULT 'user',      -- user | seller | admin
    blocked INTEGER NOT NULL DEFAULT 0,
    created_at INTEGER NOT NULL,
    last_login INTEGER
);
CREATE TABLE IF NOT EXISTS sessions (
    token TEXT PRIMARY KEY,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    created_at INTEGER NOT NULL,
    expires_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS shops (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    owner_id INTEGER NOT NULL UNIQUE REFERENCES users(id),
    slug TEXT NOT NULL UNIQUE,
    name TEXT NOT NULL,
    description TEXT NOT NULL DEFAULT '',
    logo TEXT NOT NULL DEFAULT '',
    phone TEXT NOT NULL DEFAULT '',
    telegram TEXT NOT NULL DEFAULT '',
    instagram TEXT NOT NULL DEFAULT '',
    address TEXT NOT NULL DEFAULT '',
    status TEXT NOT NULL DEFAULT 'active',  -- active | blocked
    created_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS subscriptions (
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    shop_id INTEGER NOT NULL REFERENCES shops(id) ON DELETE CASCADE,
    created_at INTEGER NOT NULL,
    PRIMARY KEY (user_id, shop_id)
);
CREATE TABLE IF NOT EXISTS items (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    shop_id INTEGER NOT NULL REFERENCES shops(id) ON DELETE CASCADE,
    title TEXT NOT NULL,
    description TEXT NOT NULL DEFAULT '',
    price INTEGER NOT NULL,
    old_price INTEGER,
    images TEXT NOT NULL DEFAULT '[]',      -- JSON list of URLs
    stock INTEGER NOT NULL DEFAULT 0,
    active INTEGER NOT NULL DEFAULT 1,
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS item_variants (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    item_id INTEGER NOT NULL REFERENCES items(id) ON DELETE CASCADE,
    vkey TEXT NOT NULL,                     -- option values (uz) joined with "|"
    sku TEXT NOT NULL DEFAULT '',
    price INTEGER NOT NULL,
    old_price INTEGER,
    stock INTEGER NOT NULL DEFAULT 0,
    active INTEGER NOT NULL DEFAULT 1,
    UNIQUE (item_id, vkey)
);
CREATE TABLE IF NOT EXISTS videos (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    source TEXT NOT NULL,
    video_id TEXT NOT NULL,
    video_url TEXT NOT NULL,
    title TEXT NOT NULL,
    description TEXT NOT NULL DEFAULT '',
    author TEXT NOT NULL DEFAULT '',
    category TEXT NOT NULL DEFAULT 'boshqa',
    likes INTEGER NOT NULL DEFAULT 0,
    saves INTEGER NOT NULL DEFAULT 0,
    views INTEGER NOT NULL DEFAULT 0,
    created_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS products (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    video_id INTEGER NOT NULL REFERENCES videos(id) ON DELETE CASCADE,
    kind TEXT NOT NULL,                     -- myshop | uzum | instagram | telegram | website
    url TEXT NOT NULL,
    title TEXT NOT NULL DEFAULT '',
    shop TEXT NOT NULL DEFAULT '',
    price INTEGER,
    old_price INTEGER,
    image TEXT NOT NULL DEFAULT ''
);
CREATE TABLE IF NOT EXISTS comments (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    video_id INTEGER NOT NULL REFERENCES videos(id) ON DELETE CASCADE,
    name TEXT NOT NULL,
    text TEXT NOT NULL,
    created_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS orders (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER NOT NULL REFERENCES users(id),
    shop_id INTEGER NOT NULL REFERENCES shops(id),
    status TEXT NOT NULL DEFAULT 'new',
    customer_name TEXT NOT NULL,
    phone TEXT NOT NULL,
    region TEXT NOT NULL,
    address TEXT NOT NULL,
    delivery_date TEXT NOT NULL,            -- YYYY-MM-DD
    delivery_time TEXT NOT NULL,            -- e.g. 12:00-15:00
    comment TEXT NOT NULL DEFAULT '',
    total INTEGER NOT NULL,
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS order_items (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    order_id INTEGER NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
    item_id INTEGER,                        -- no FK: the item may be deleted later
    title TEXT NOT NULL,
    price INTEGER NOT NULL,
    qty INTEGER NOT NULL,
    image TEXT NOT NULL DEFAULT ''
);
CREATE TABLE IF NOT EXISTS order_events (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    order_id INTEGER NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
    status TEXT NOT NULL,
    actor TEXT NOT NULL,                    -- customer | seller | admin
    note TEXT NOT NULL DEFAULT '',
    created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_products_video ON products(video_id);
CREATE INDEX IF NOT EXISTS idx_comments_video ON comments(video_id);
CREATE INDEX IF NOT EXISTS idx_items_shop ON items(shop_id);
CREATE INDEX IF NOT EXISTS idx_orders_shop ON orders(shop_id, status);
CREATE INDEX IF NOT EXISTS idx_orders_user ON orders(user_id);
CREATE INDEX IF NOT EXISTS idx_sessions_user ON sessions(user_id);
"""


# search normalisation: lower case (Cyrillic too), Cyrillic -> Latin, no apostrophes / hyphens,
# so «Koʻylak», «ko'ylak», «koylak» and «КЎЙЛАК» are the same text
_CYR = dict(zip("абвгдезийклмнопрстуфхцчшщъыьэюяёўқғҳ",
                ["a", "b", "v", "g", "d", "e", "z", "i", "y", "k", "l", "m", "n", "o", "p", "r", "s", "t", "u", "f", "x",
                 "ts", "ch", "sh", "sh", "", "i", "", "e", "yu", "ya", "yo", "o", "q", "g", "h"]))
_CYR["ж"] = "j"
_NORM = str.maketrans({**{k: v for k, v in _CYR.items()}, "'": "", "ʻ": "", "ʼ": "", "’": "", "‘": "", "`": "",
                       "-": " ", "_": " "})


def norm(text):
    return " ".join(str(text or "").lower().translate(_NORM).split())


def connect():
    conn = sqlite3.connect(DB_PATH, timeout=10)
    conn.row_factory = sqlite3.Row
    conn.execute("PRAGMA foreign_keys = ON")
    conn.create_function("norm", 1, norm, deterministic=True)
    return conn


def _columns(c, table):
    return {r["name"] for r in c.execute(f"PRAGMA table_info({table})")}


def new_video_slug(c):
    """11 characters of A-Z a-z 0-9 _ - (64^11 codes, like YouTube); never all digits — /v/123 is an old numeric link"""
    import secrets
    while True:
        slug = secrets.token_urlsafe(8)   # 8 random bytes = exactly 11 characters
        if not slug.isdigit() and not c.execute("SELECT 1 FROM videos WHERE slug=?", (slug,)).fetchone():
            return slug


def _add_column(c, table, column, ddl):
    if column not in _columns(c, table):
        c.execute(f"ALTER TABLE {table} ADD COLUMN {column} {ddl}")


def init():
    c = connect()
    try:
        c.execute("PRAGMA journal_mode = WAL")
        c.executescript(SCHEMA)
        # --- migrations from earlier versions
        _add_column(c, "videos", "saves", "INTEGER NOT NULL DEFAULT 0")
        _add_column(c, "users", "password_hash", "TEXT NOT NULL DEFAULT ''")
        _add_column(c, "videos", "subcategory", "TEXT NOT NULL DEFAULT ''")
        _add_column(c, "videos", "user_id", "INTEGER REFERENCES users(id)")
        _add_column(c, "videos", "shop_id", "INTEGER REFERENCES shops(id)")
        _add_column(c, "products", "item_id", "INTEGER")
        _add_column(c, "comments", "user_id", "INTEGER")
        _add_column(c, "items", "sku", "TEXT NOT NULL DEFAULT ''")
        _add_column(c, "order_items", "sku", "TEXT NOT NULL DEFAULT ''")
        c.execute("UPDATE items SET sku = 'MS-' || printf('%05d', id) WHERE sku = ''")
        _add_column(c, "items", "title_ru", "TEXT NOT NULL DEFAULT ''")
        _add_column(c, "items", "description_ru", "TEXT NOT NULL DEFAULT ''")
        _add_column(c, "items", "options", "TEXT NOT NULL DEFAULT '[]'")   # JSON characteristics
        _add_column(c, "order_items", "title_ru", "TEXT NOT NULL DEFAULT ''")
        _add_column(c, "order_items", "variant_id", "INTEGER")
        _add_column(c, "order_items", "variant", "TEXT NOT NULL DEFAULT ''")
        _add_column(c, "order_items", "variant_ru", "TEXT NOT NULL DEFAULT ''")
        _add_column(c, "videos", "poster", "TEXT NOT NULL DEFAULT ''")   # cover of an uploaded video
        _add_column(c, "videos", "hidden", "INTEGER NOT NULL DEFAULT 0")   # hidden by a moderator
        _add_column(c, "videos", "slug", "TEXT")   # public address: /v/<slug>, 11 characters
        for (vid,) in c.execute("SELECT id FROM videos WHERE slug IS NULL OR slug = ''").fetchall():
            c.execute("UPDATE videos SET slug=? WHERE id=?", (new_video_slug(c), vid))
        c.execute("CREATE UNIQUE INDEX IF NOT EXISTS videos_slug ON videos(slug)")
        _add_column(c, "sessions", "ip", "TEXT NOT NULL DEFAULT ''")          # user card: devices and IPs
        _add_column(c, "sessions", "ua", "TEXT NOT NULL DEFAULT ''")
        _add_column(c, "sessions", "last_seen", "INTEGER")
        _add_column(c, "users", "block_reason", "TEXT NOT NULL DEFAULT ''")
        for tb in ("videos", "items"):   # moderation (moderation.py)
            _add_column(c, tb, "moderation", "TEXT NOT NULL DEFAULT 'approved'")   # pending | approved | rejected
            _add_column(c, tb, "mod_flags", "TEXT NOT NULL DEFAULT ''")    # why it went to the queue
            _add_column(c, tb, "mod_reason", "TEXT NOT NULL DEFAULT ''")   # why it was rejected (the seller sees it)
            _add_column(c, tb, "mod_at", "INTEGER")
            _add_column(c, tb, "mod_by", "INTEGER")
        # seller verification (trust.py)
        _add_column(c, "shops", "verified", "INTEGER NOT NULL DEFAULT 0")
        _add_column(c, "shops", "verify_status", "TEXT NOT NULL DEFAULT ''")   # '' | pending | approved | rejected
        _add_column(c, "shops", "verify_data", "TEXT NOT NULL DEFAULT '{}'")  # kind, legal name, STIR, documents
        _add_column(c, "shops", "verify_note", "TEXT NOT NULL DEFAULT ''")    # why it was rejected / revoked
        _add_column(c, "shops", "verify_at", "INTEGER")
        _add_column(c, "shops", "verify_by", "INTEGER")
        _add_column(c, "shops", "retail", "INTEGER NOT NULL DEFAULT 1")   # «Savdo va ombor» (Kassa, Ombor, Moliya) on/off
        c.execute("CREATE INDEX IF NOT EXISTS idx_videos_mod ON videos(moderation, id)")
        c.execute("CREATE INDEX IF NOT EXISTS idx_items_mod ON items(moderation, id)")
        if c.execute("SELECT 1 FROM sqlite_master WHERE type='table' AND name='links'").fetchone():
            c.execute("""INSERT INTO products (video_id, kind, url, title)
                         SELECT video_id, kind, url, label FROM links""")
            if "price" in _columns(c, "videos"):  # first version kept one price per video
                c.execute("""UPDATE products SET price = (SELECT price FROM videos v WHERE v.id = products.video_id)
                             WHERE id IN (SELECT MIN(id) FROM products GROUP BY video_id)""")
            c.execute("DROP TABLE links")
        c.commit()
    finally:
        c.close()
