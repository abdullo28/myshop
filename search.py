"""Qidiruv: videolar ro'yxati uchun shart + saralash va qidiruv maydonidagi podskazkalar.

Matn db.norm orqali solishtiriladi: katta-kichik harf, apostrof turlari, kirill/lotin farqi yo'qoladi.
So'rovdagi har bir so'z videoning sarlavhasi, tavsifi, muallifi, do'koni, mahsulotlari (uz/ru nomi)
yoki kategoriya / bo'lim nomida uchrashi kerak (so'zlar tartibi muhim emas).
"""

import catalog
import db
from web import route

MAX_WORDS = 6

# where a word may be; norm() is a SQLite function registered in db.connect
FIELDS = """(instr(norm(v.title), ?) OR instr(norm(v.description), ?) OR instr(norm(v.author), ?)
    OR instr(norm(COALESCE(s.name, '')), ?)
    OR EXISTS (SELECT 1 FROM products p LEFT JOIN items i ON i.id = p.item_id WHERE p.video_id = v.id
               AND (instr(norm(p.title), ?) OR instr(norm(p.shop), ?) OR instr(norm(COALESCE(i.title, '')), ?)
                    OR instr(norm(COALESCE(i.title_ru, '')), ?))){cats})"""
N_FIELDS = 8


def words(text):
    ws = db.norm(text[:100]).split()
    long = [w for w in ws if len(w) > 1]
    return (long or ws)[:MAX_WORDS]


def _names(n):
    """the words of a category's names (uz / ru / en)"""
    return [w for x in (n["name"], n["ru"], n["en"]) if x for w in db.norm(x).split()]


def _hit(w, n):
    """a category matches a word at the start of one of its words («kiy» -> «Kiyim», not «Detskiy»)"""
    return any(x.startswith(w) for x in _names(n))


def category_hits(w):
    """(category keys, [(category, section)]) whose names contain the word"""
    cats, subs = [], []
    for n in catalog.TREE:
        if _hit(w, n):
            cats.append(n["key"])
        subs += [(n["key"], x["key"]) for x in n["subs"] if _hit(w, x)]
    return cats, subs


def _cat_sql(w):
    cats, subs = category_hits(w)
    sql, params = [], []
    if cats:
        sql.append(f"v.category IN ({','.join('?' * len(cats))})")
        params += cats
    for c, sk in subs[:20]:
        sql.append("(v.category = ? AND v.subcategory = ?)")
        params += [c, sk]
    return sql, params


def condition(text):
    """(where sql, params, score sql, score params) or None for an empty query"""
    ws = words(text or "")
    if not ws:
        return None
    where, params, score, sparams = [], [], [], []
    for w in ws:
        cs, cp = _cat_sql(w)
        where.append(FIELDS.format(cats="".join(" OR " + x for x in cs)))
        params += [w] * N_FIELDS + cp
        score.append("(CASE WHEN instr(norm(v.title), ?) THEN 4 ELSE 0 END)")
        score.append("(CASE WHEN instr(norm(COALESCE(s.name, '')), ?) THEN 2 ELSE 0 END)")
        sparams += [w, w]
        if cs:
            score.append(f"(CASE WHEN {' OR '.join(cs)} THEN 2 ELSE 0 END)")
            sparams += cp
    phrase = " ".join(ws)
    if len(ws) > 1:   # the whole phrase in the title
        score.append("(CASE WHEN instr(norm(v.title), ?) THEN 5 ELSE 0 END)")
        sparams.append(phrase)
    score.append("(CASE WHEN norm(v.title) LIKE ? THEN 3 ELSE 0 END)")   # the title starts with it
    sparams.append(phrase.replace("%", "").replace("_", "") + "%")
    return "(" + " AND ".join(where) + ")", params, "(" + " + ".join(score) + ")", sparams


@route("GET", r"/api/search/suggest")
def suggest(req):
    """what to offer under the search box while typing: phrases, categories / sections, shops"""
    raw = req.q("q").strip()[:60]
    q = db.norm(raw)
    if not q:
        return {"texts": [], "cats": [], "shops": []}
    ws = q.split()

    cats = []
    for n in catalog.TREE:
        if all(_hit(w, n) for w in ws):
            cats.append({"key": n["key"], "sub": "", "name": n["name"], "ru": n["ru"], "en": n["en"]})
        for x in n["subs"]:
            if all(_hit(w, x) for w in ws):
                cats.append({"key": n["key"], "sub": x["key"], "name": x["name"], "ru": x["ru"], "en": x["en"],
                             "parent": {"name": n["name"], "ru": n["ru"], "en": n["en"]}})
    cats.sort(key=lambda c: (bool(c["sub"]), not db.norm(c["name"]).startswith(q)))

    like = " AND ".join(["instr(norm(name), ?)"] * len(ws))
    shops = [{"slug": r["slug"], "name": r["name"], "logo": r["logo"], "verified": bool(r["verified"])}
             for r in req.c.execute(f"""SELECT slug, name, logo, verified FROM shops WHERE status = 'active' AND {like}
                                        ORDER BY (SELECT COUNT(*) FROM subscriptions x WHERE x.shop_id = shops.id) DESC
                                        LIMIT 3""", ws)]

    # phrases: titles of videos and goods that contain every word; those that start with it first
    tl = " AND ".join(["instr(norm(t), ?)"] * len(ws))
    rows = req.c.execute(f"""SELECT t, MAX(w) w FROM (
            SELECT v.title t, v.likes * 3 + v.saves * 4 + v.views w FROM videos v LEFT JOIN shops s ON s.id = v.shop_id
             WHERE v.hidden = 0 AND v.moderation = 'approved' AND (v.shop_id IS NULL OR s.status = 'active')
            UNION ALL
            SELECT i.title, 0 FROM items i JOIN shops s ON s.id = i.shop_id
             WHERE i.active = 1 AND i.moderation = 'approved' AND s.status = 'active'
            UNION ALL
            SELECT i.title_ru, 0 FROM items i JOIN shops s ON s.id = i.shop_id
             WHERE i.title_ru <> '' AND i.active = 1 AND i.moderation = 'approved' AND s.status = 'active')
        WHERE {tl} GROUP BY lower(t) ORDER BY (norm(t) LIKE ?) DESC, w DESC, length(t) LIMIT 30""",
                         (*ws, q.replace("%", "").replace("_", "") + "%")).fetchall()
    texts, seen = [], set()
    for r in rows:
        t = " ".join(r["t"].split())[:80]
        if t and db.norm(t) not in seen:
            seen.add(db.norm(t))
            texts.append(t)
        if len(texts) == 6:
            break
    return {"texts": texts, "cats": cats[:4], "shops": shops}
