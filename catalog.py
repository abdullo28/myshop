"""Katalog: ikki darajali kategoriyalar (kategoriya -> bo'limlar), admin panelda tahrirlanadi.

Kalitlar (key) videos.category / videos.subcategory ga yoziladi va hech qachon o'zgarmaydi —
admin faqat nomlarni (o'zbek / rus / ingliz), tartibni o'zgartiradi, qo'shadi yoki o'chiradi.
Kategoriya o'chirilsa, uning videolari «Boshqa» ga o'tadi; bo'lim o'chirilsa, videolar
kategoriyada qoladi (bo'limsiz). «Boshqa» o'chirilmaydi.
Daraxt xotirada saqlanadi (TREE) va har o'zgarishda bazadan qayta o'qiladi.
"""

import re

import audit
import db
from web import fail, route, s, to_int

OTHER = "boshqa"

SCHEMA = """
CREATE TABLE IF NOT EXISTS categories (
    id INTEGER PRIMARY KEY,
    parent_id INTEGER REFERENCES categories(id) ON DELETE CASCADE,
    key TEXT NOT NULL,
    name TEXT NOT NULL,
    name_ru TEXT NOT NULL DEFAULT '',
    name_en TEXT NOT NULL DEFAULT '',
    position INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS idx_categories_parent ON categories(parent_id, position);
"""

# the first catalogue: (key, (uz, ru, en), [(sub key, (uz, ru, en)), ...]); the first ten keys are the old flat ones
DEFAULT = [
    ("kiyim", ("Kiyim", "Одежда", "Clothing"), [
        ("ayollar", ("Ayollar", "Женское", "Women")), ("erkaklar", ("Erkaklar", "Мужское", "Men")),
        ("bolalar", ("Bolalar", "Детское", "Kids")), ("ichki", ("Ichki kiyim", "Нижнее бельё", "Underwear")),
        ("bosh", ("Bosh kiyim", "Головные уборы", "Headwear")), ("toy", ("To'y liboslari", "Свадебная одежда", "Wedding wear"))]),
    ("poyabzal", ("Poyabzal", "Обувь", "Shoes"), [
        ("ayollar", ("Ayollar", "Женская", "Women")), ("erkaklar", ("Erkaklar", "Мужская", "Men")),
        ("bolalar", ("Bolalar", "Детская", "Kids")), ("sport", ("Sport poyabzal", "Спортивная обувь", "Sports shoes"))]),
    ("aksessuar", ("Aksessuarlar", "Аксессуары", "Accessories"), [
        ("sumka", ("Sumkalar", "Сумки", "Bags")), ("soat", ("Soatlar", "Часы", "Watches")),
        ("zargarlik", ("Zargarlik", "Ювелирные изделия", "Jewelry")), ("bijuteriya", ("Bijuteriya", "Бижутерия", "Costume jewelry")),
        ("kozoynak", ("Ko'zoynaklar", "Очки", "Eyewear"))]),
    ("go'zallik", ("Go'zallik va salomatlik", "Красота и здоровье", "Beauty & health"), [
        ("kosmetika", ("Kosmetika", "Косметика", "Cosmetics")), ("parfyum", ("Parfyumeriya", "Парфюмерия", "Perfume")),
        ("parvarish", ("Parvarish vositalari", "Средства ухода", "Personal care")), ("bad", ("BADlar", "БАДы", "Supplements")),
        ("texnika", ("Soch va soqol uchun texnika", "Техника для волос и бороды", "Hair & beard tools"))]),
    ("elektronika", ("Telefonlar va gadjetlar", "Телефоны и гаджеты", "Phones & gadgets"), [
        ("telefon", ("Telefonlar", "Телефоны", "Phones")), ("aksessuar", ("Aksessuarlar", "Аксессуары", "Accessories")),
        ("smartsoat", ("Smart soatlar", "Смарт-часы", "Smartwatches")), ("quloqchin", ("Quloqchinlar", "Наушники", "Headphones")),
        ("planshet", ("Planshetlar", "Планшеты", "Tablets"))]),
    ("kompyuter", ("Kompyuter va texnika", "Компьютеры и техника", "Computers & electronics"), [
        ("noutbuk", ("Noutbuklar", "Ноутбуки", "Laptops")), ("kompyuter", ("Kompyuterlar", "Компьютеры", "Computers")),
        ("monitor", ("Monitorlar", "Мониторы", "Monitors")), ("qism", ("Butlovchi qismlar", "Комплектующие", "Components")),
        ("foto", ("Foto/video", "Фото/видео", "Photo/video")), ("tv", ("TV va audio", "ТВ и аудио", "TV & audio"))]),
    ("maishiy", ("Maishiy texnika", "Бытовая техника", "Home appliances"), [
        ("oshxona", ("Oshxona texnikasi", "Техника для кухни", "Kitchen appliances")),
        ("uy", ("Uy texnikasi", "Техника для дома", "Household appliances")),
        ("iqlim", ("Konditsioner va isitgichlar", "Кондиционеры и обогреватели", "Air conditioners & heaters")),
        ("changyutgich", ("Changyutgichlar", "Пылесосы", "Vacuum cleaners"))]),
    ("uy-ro'zg'or", ("Uy va ro'zg'or", "Дом и хозяйство", "Home & household"), [
        ("mebel", ("Mebel", "Мебель", "Furniture")), ("idish", ("Idish-tovoq", "Посуда", "Tableware")),
        ("dekor", ("Interyer va dekor", "Интерьер и декор", "Interior & decor")),
        ("yotoq", ("Yotoq va to'qimachilik", "Постель и текстиль", "Bedding & textiles")),
        ("xojalik", ("Xo'jalik mollari", "Хозтовары", "Household supplies"))]),
    ("qurilish", ("Qurilish va ta'mir", "Строительство и ремонт", "Construction & repair"), [
        ("asbob", ("Asboblar", "Инструменты", "Tools")), ("santexnika", ("Santexnika", "Сантехника", "Plumbing")),
        ("elektrika", ("Elektrika", "Электрика", "Electrical")),
        ("material", ("Qurilish materiallari", "Стройматериалы", "Building materials"))]),
    ("bolalar", ("Bolalar dunyosi", "Детский мир", "Kids' world"), [
        ("oyinchoq", ("O'yinchoqlar", "Игрушки", "Toys")), ("aravacha", ("Aravachalar", "Коляски", "Strollers")),
        ("mebel", ("Bolalar mebeli", "Детская мебель", "Kids' furniture")), ("ovqat", ("Ovqatlantirish", "Кормление", "Feeding")),
        ("maktab", ("Maktab uchun", "Для школы", "School supplies"))]),
    ("sport", ("Sport va hobbi", "Спорт и хобби", "Sports & hobbies"), [
        ("fitnes", ("Fitnes", "Фитнес", "Fitness")), ("velosiped", ("Velosiped va samokat", "Велосипеды и самокаты", "Bikes & scooters")),
        ("turizm", ("Turizm va baliq ovi", "Туризм и рыбалка", "Camping & fishing")),
        ("musiqa", ("Musiqa asboblari", "Музыкальные инструменты", "Musical instruments")), ("kitob", ("Kitoblar", "Книги", "Books"))]),
    ("avto", ("Avto mollar", "Автотовары", "Auto goods"), [
        ("ehtiyot", ("Ehtiyot qismlar", "Запчасти", "Spare parts")), ("aksessuar", ("Aksessuarlar", "Аксессуары", "Accessories")),
        ("shina", ("Shinalar va disklar", "Шины и диски", "Tires & wheels")), ("avtozvuk", ("Avtozvuk", "Автозвук", "Car audio"))]),
    ("oziq-ovqat", ("Oziq-ovqat", "Продукты питания", "Food"), [
        ("shirinlik", ("Shirinliklar", "Сладости", "Sweets")), ("choy", ("Choy va qahva", "Чай и кофе", "Tea & coffee")),
        ("asal", ("Asal", "Мёд", "Honey")), ("meva", ("Meva va sabzavot", "Фрукты и овощи", "Fruits & vegetables"))]),
    ("hayvonlar", ("Hayvonlar uchun", "Для животных", "Pets"), [
        ("ozuqa", ("Ozuqa", "Корм", "Pet food")), ("aksessuar", ("Aksessuarlar", "Аксессуары", "Accessories")),
        ("uycha", ("Uychalar va tashuvchilar", "Домики и переноски", "Houses & carriers"))]),
    (OTHER, ("Boshqa", "Другое", "Other"), []),
]

TREE = []   # [{"id", "key", "name", "ru", "en", "subs": [...]}] — public, cached


def _node(r):
    return {"id": r["id"], "key": r["key"], "name": r["name"], "ru": r["name_ru"], "en": r["name_en"]}


def load(c):
    """re-read the tree into TREE"""
    rows = c.execute("SELECT * FROM categories ORDER BY position, id").fetchall()
    tree = [dict(_node(r), subs=[]) for r in rows if r["parent_id"] is None]
    by_id = {n["id"]: n for n in tree}
    for r in rows:
        if r["parent_id"] in by_id:
            by_id[r["parent_id"]]["subs"].append(_node(r))
    TREE[:] = tree


def init():
    c = db.connect()
    try:
        c.executescript(SCHEMA)
        if not c.execute("SELECT 1 FROM categories LIMIT 1").fetchone():
            for i, (key, (uz, ru, en), subs) in enumerate(DEFAULT):
                pid = c.execute("INSERT INTO categories (parent_id, key, name, name_ru, name_en, position) VALUES (NULL,?,?,?,?,?)",
                                (key, uz, ru, en, i)).lastrowid
                c.executemany("INSERT INTO categories (parent_id, key, name, name_ru, name_en, position) VALUES (?,?,?,?,?,?)",
                              [(pid, sk, *names, j) for j, (sk, names) in enumerate(subs)])
            c.commit()
        load(c)
    finally:
        c.close()


def keys():
    return [n["key"] for n in TREE]


def sub_keys(cat):
    return next(([x["key"] for x in n["subs"]] for n in TREE if n["key"] == cat), [])


def clean(d, fallback=OTHER):
    """(category, subcategory) from a request body; unknown keys fall back"""
    cat = s(d.get("category"), 40)
    if cat not in keys():
        cat = fallback
    sub = s(d.get("subcategory"), 40)
    return cat, (sub if sub in sub_keys(cat) else "")


def public():
    return [{"key": n["key"], "name": n["name"], "ru": n["ru"], "en": n["en"],
             "subs": [{"key": x["key"], "name": x["name"], "ru": x["ru"], "en": x["en"]} for x in n["subs"]]} for n in TREE]


# ------------------------------------------------------------------ admin

TRANSLIT = str.maketrans({"ʻ": "", "'": "", "’": "", "ʼ": "", "`": ""})


def make_key(c, name, parent_id):
    base = re.sub(r"[^a-z0-9]+", "-", name.lower().translate(TRANSLIT)).strip("-")[:30] or "kategoriya"
    taken = {r[0] for r in c.execute("SELECT key FROM categories WHERE parent_id IS ?", (parent_id,))}
    key, n = base, 2
    while key in taken:
        key, n = f"{base}-{n}", n + 1
    return key


def names(d):
    name = s(d.get("name"), 60)
    if len(name) < 2:
        fail("Nomini kiriting")
    return name, s(d.get("nameRu"), 60), s(d.get("nameEn"), 60)


def get(c, cid):
    r = c.execute("SELECT * FROM categories WHERE id=?", (to_int(cid),)).fetchone()
    if not r:
        fail("Kategoriya topilmadi", 404)
    return r


@route("GET", r"/api/admin/categories", role="admin")
def admin_list(req):
    counts = {}
    for r in req.c.execute("SELECT category, subcategory, COUNT(*) n FROM videos GROUP BY category, subcategory"):
        counts[(r["category"], "")] = counts.get((r["category"], ""), 0) + r["n"]
        if r["subcategory"]:
            counts[(r["category"], r["subcategory"])] = r["n"]
    return [dict(n, videos=counts.get((n["key"], ""), 0),
                 subs=[dict(x, videos=counts.get((n["key"], x["key"]), 0)) for x in n["subs"]]) for n in TREE]


@route("POST", r"/api/admin/categories", role="admin")
def admin_create(req):
    d = req.body
    parent = get(req.c, d["parentId"]) if d.get("parentId") else None
    if parent and parent["parent_id"] is not None:
        fail("Bo'lim ichida bo'lim ochib bo'lmaydi")
    if parent and parent["key"] == OTHER:
        fail("«Boshqa» ga bo'lim qo'shilmaydi")
    name, ru, en = names(d)
    pid = parent["id"] if parent else None
    if req.c.execute("SELECT 1 FROM categories WHERE parent_id IS ? AND lower(name)=lower(?)", (pid, name)).fetchone():
        fail("Bunday nom allaqachon bor")
    key = make_key(req.c, name, pid)
    pos = req.c.execute("SELECT COALESCE(MAX(position), -1) + 1 FROM categories WHERE parent_id IS ?", (pid,)).fetchone()[0]
    if not parent:   # «Boshqa» stays the last one
        other = req.c.execute("SELECT position FROM categories WHERE parent_id IS NULL AND key=?", (OTHER,)).fetchone()
        if other:
            pos = other["position"]
            req.c.execute("UPDATE categories SET position=position+1 WHERE parent_id IS NULL AND position>=?", (pos,))
    cid = req.c.execute("INSERT INTO categories (parent_id, key, name, name_ru, name_en, position) VALUES (?,?,?,?,?,?)",
                        (pid, key, name, ru, en, pos)).lastrowid
    audit.log(req, "category.create", "category", cid, name, **({"parent": parent["name"]} if parent else {}))
    req.c.commit()
    load(req.c)
    return 201, {"id": cid, "key": key}


@route("PUT", r"/api/admin/categories/(\d+)", role="admin")
def admin_update(req, cid):
    r = get(req.c, cid)
    name, ru, en = names(req.body)
    if req.c.execute("SELECT 1 FROM categories WHERE parent_id IS ? AND lower(name)=lower(?) AND id<>?",
                     (r["parent_id"], name, r["id"])).fetchone():
        fail("Bunday nom allaqachon bor")
    req.c.execute("UPDATE categories SET name=?, name_ru=?, name_en=? WHERE id=?", (name, ru, en, r["id"]))
    changes = {k: [r[col], v] for k, col, v in (("name", "name", name), ("ru", "name_ru", ru), ("en", "name_en", en)) if r[col] != v}
    if changes:
        audit.log(req, "category.edit", "category", r["id"], name, changes=changes)
    req.c.commit()
    load(req.c)
    return {"ok": True}


@route("POST", r"/api/admin/categories/(\d+)/move", role="admin")
def admin_move(req, cid):
    """{dir: -1 | 1} — one place up / down among its siblings («Boshqa» stays last)"""
    r = get(req.c, cid)
    up = to_int(req.body.get("dir")) < 0
    sibs = [x for x in req.c.execute("SELECT id, key FROM categories WHERE parent_id IS ? ORDER BY position, id",
                                     (r["parent_id"],)).fetchall()
            if not (r["parent_id"] is None and x["key"] == OTHER)]
    ids = [x["id"] for x in sibs]
    if r["id"] in ids:
        i = ids.index(r["id"])
        j = i - 1 if up else i + 1
        if 0 <= j < len(ids):
            ids[i], ids[j] = ids[j], ids[i]
    req.c.executemany("UPDATE categories SET position=? WHERE id=?", [(p, x) for p, x in enumerate(ids)])
    if r["parent_id"] is None:
        req.c.execute("UPDATE categories SET position=? WHERE parent_id IS NULL AND key=?", (len(ids), OTHER))
    req.c.commit()
    load(req.c)
    return {"ok": True}


@route("DELETE", r"/api/admin/categories/(\d+)", role="admin")
def admin_delete(req, cid):
    r = get(req.c, cid)
    if r["parent_id"] is None:
        if r["key"] == OTHER:
            fail("«Boshqa» kategoriyasini o'chirib bo'lmaydi")
        n = req.c.execute("UPDATE videos SET category=?, subcategory='' WHERE category=?", (OTHER, r["key"])).rowcount
        req.c.execute("DELETE FROM categories WHERE parent_id=?", (r["id"],))
    else:
        parent = get(req.c, r["parent_id"])
        n = req.c.execute("UPDATE videos SET subcategory='' WHERE category=? AND subcategory=?",
                          (parent["key"], r["key"])).rowcount
    req.c.execute("DELETE FROM categories WHERE id=?", (r["id"],))
    audit.log(req, "category.delete", "category", r["id"], r["name"], videos=n)
    req.c.commit()
    load(req.c)
    return {"ok": True, "videos": n}


init()
