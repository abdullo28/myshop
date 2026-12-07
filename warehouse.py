"""Goods and stock accounting: cost price and barcode of every product (or variant), suppliers and what we owe
them, stock documents — receipt (kirim), write-off (hisobdan chiqarish), stock count (inventarizatsiya),
return to a supplier — and the ledger of every stock movement (stock_moves).

Stock itself stays where it always was (items.stock / item_variants.stock, an item with variants holds the sum
of its active variants); change_stock() is the one place that moves it and writes the ledger.
Point-of-sale sales (pos.py) and CRM deals that are sold (crm.stage_times) take goods out through it as well.
"""
import datetime as dt
import json
import re

import api
import db
from web import fail, money, own, route, s, to_int

SCHEMA = """
CREATE TABLE IF NOT EXISTS suppliers (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    shop_id INTEGER NOT NULL REFERENCES shops(id) ON DELETE CASCADE,
    name TEXT NOT NULL,
    phone TEXT NOT NULL DEFAULT '',
    note TEXT NOT NULL DEFAULT '',
    active INTEGER NOT NULL DEFAULT 1,
    created_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS stock_docs (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    shop_id INTEGER NOT NULL REFERENCES shops(id) ON DELETE CASCADE,
    number INTEGER NOT NULL,
    kind TEXT NOT NULL,                     -- receipt | writeoff | count | return
    supplier_id INTEGER REFERENCES suppliers(id) ON DELETE SET NULL,
    note TEXT NOT NULL DEFAULT '',
    total INTEGER NOT NULL DEFAULT 0,       -- at cost; for a count: the value of the difference
    user_name TEXT NOT NULL DEFAULT '',
    created_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS stock_moves (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    shop_id INTEGER NOT NULL REFERENCES shops(id) ON DELETE CASCADE,
    doc_id INTEGER REFERENCES stock_docs(id) ON DELETE CASCADE,
    item_id INTEGER NOT NULL,
    variant_id INTEGER,
    qty INTEGER NOT NULL,                   -- + in, - out
    balance INTEGER NOT NULL DEFAULT 0,     -- stock after the move
    cost INTEGER NOT NULL DEFAULT 0,        -- cost price of one unit at that moment
    kind TEXT NOT NULL,                     -- receipt | writeoff | count | return | sale | sale_return | online | online_return
    ref TEXT NOT NULL DEFAULT '',           -- «Chek #12», «Kelishuv #5»
    user_name TEXT NOT NULL DEFAULT '',
    created_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS supplier_payments (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    shop_id INTEGER NOT NULL REFERENCES shops(id) ON DELETE CASCADE,
    supplier_id INTEGER NOT NULL REFERENCES suppliers(id) ON DELETE CASCADE,
    doc_id INTEGER REFERENCES stock_docs(id) ON DELETE SET NULL,
    amount INTEGER NOT NULL,
    method TEXT NOT NULL DEFAULT 'cash',    -- cash | card | bank
    note TEXT NOT NULL DEFAULT '',
    user_name TEXT NOT NULL DEFAULT '',
    created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_suppliers_shop ON suppliers(shop_id);
CREATE INDEX IF NOT EXISTS idx_stock_docs_shop ON stock_docs(shop_id, kind);
CREATE INDEX IF NOT EXISTS idx_stock_moves_item ON stock_moves(item_id, variant_id);
CREATE INDEX IF NOT EXISTS idx_stock_moves_shop ON stock_moves(shop_id, created_at);
CREATE INDEX IF NOT EXISTS idx_supplier_payments ON supplier_payments(supplier_id);
"""
DOC_KINDS = {"receipt": "Kirim", "writeoff": "Hisobdan chiqarish", "count": "Inventarizatsiya", "return": "Yetkazuvchiga qaytarish"}
PAY_METHODS = {"cash": "Naqd", "card": "Karta", "bank": "Bank o'tkazmasi"}
LOW_STOCK = 3
MAX_LINES = 300
TZ = dt.timezone(dt.timedelta(hours=5))   # Tashkent


def init():
    db.init()   # items / item_variants must exist (a fresh database: server.main runs db.init only later)
    c = db.connect()
    try:
        c.executescript(SCHEMA)
        for t in ("items", "item_variants"):
            db._add_column(c, t, "cost", "INTEGER NOT NULL DEFAULT 0")       # cost price (tannarx), weighted average
            db._add_column(c, t, "barcode", "TEXT NOT NULL DEFAULT ''")
        db._add_column(c, "crm_deals", "stock_out", "INTEGER NOT NULL DEFAULT 0")   # goods of a sold deal left the stock
        c.commit()
    finally:
        c.close()


def actor(req):
    import team
    return getattr(team.ctx, "actor", None) or (req.user["name"] if req.user else "")


def amount(v, label, lo=0):
    try:
        n = money(v)
    except ValueError:
        fail(f"{label} faqat raqam bo'lishi kerak")
    n = n or 0
    if n < lo:
        fail(f"{label} noto'g'ri")
    return n


def day_bounds(req, default_days=30):
    """?from=YYYY-MM-DD&to=YYYY-MM-DD (Tashkent days) -> (start ts, end ts, from, to)"""
    today = dt.datetime.now(TZ).date()
    def parse(v, d):
        try:
            return dt.date.fromisoformat(v) if v else d
        except ValueError:
            return d
    d2 = parse(req.q("to"), today)
    d1 = parse(req.q("from"), d2 - dt.timedelta(days=default_days - 1))
    if d1 > d2:
        d1, d2 = d2, d1
    if (d2 - d1).days > 366 * 2:
        d1 = d2 - dt.timedelta(days=366 * 2)
    start = int(dt.datetime.combine(d1, dt.time(), TZ).timestamp())
    end = int(dt.datetime.combine(d2 + dt.timedelta(days=1), dt.time(), TZ).timestamp())
    return start, end, d1, d2


def local_day(t):
    return dt.datetime.fromtimestamp(t, TZ).date().isoformat()


# ================================================================ stock lines
def line_rows(c, shop_id, where="", params=()):
    """every sellable line: a product without variants, or each variant of a product"""
    rows = c.execute(f"""
        SELECT i.id AS item_id, v.id AS variant_id, i.title, i.images, i.active AS i_active, i.moderation,
               COALESCE(v.vkey, '') AS vkey, COALESCE(NULLIF(v.sku, ''), i.sku) AS sku,
               COALESCE(v.barcode, i.barcode) AS barcode, COALESCE(v.price, i.price) AS price,
               COALESCE(v.cost, i.cost) AS cost, COALESCE(v.stock, i.stock) AS stock,
               COALESCE(v.active, 1) AS v_active
        FROM items i LEFT JOIN item_variants v ON v.item_id = i.id
        WHERE i.shop_id = ? {where}
        ORDER BY i.id DESC, v.id""", (shop_id, *params)).fetchall()
    out = []
    for r in rows:
        imgs = json.loads(r["images"] or "[]")
        out.append({"itemId": r["item_id"], "variantId": r["variant_id"], "title": r["title"],
                    "variant": r["vkey"].replace("|", " · "), "sku": r["sku"], "barcode": r["barcode"],
                    "price": r["price"], "cost": r["cost"], "stock": r["stock"],
                    "active": bool(r["i_active"]) and bool(r["v_active"]), "image": imgs[0] if imgs else ""})
    return out


def find_line(c, shop_id, item_id, variant_id):
    item_id, variant_id = to_int(item_id), to_int(variant_id) or None
    has_variants = c.execute("SELECT 1 FROM item_variants WHERE item_id=?", (item_id,)).fetchone()
    if has_variants and not variant_id:
        fail("Mahsulot variantini tanlang")
    rows = line_rows(c, shop_id, "AND i.id = ?" + (" AND v.id = ?" if variant_id else ""),
                     (item_id, variant_id) if variant_id else (item_id,))
    if not rows:
        fail("Mahsulot topilmadi", 404)
    return rows[0]


def line_name(line):
    return line["title"] + (f" ({line['variant']})" if line["variant"] else "")


def change_stock(c, shop_id, line, delta, kind, *, doc_id=None, ref="", user="", cost=None, strict=True, set_to=None):
    """move stock of one line and write the ledger. set_to: an exact new balance (stock count).
    strict: refuse to go below zero (else it stops at zero). cost: a new unit cost price."""
    cur = line["stock"]
    new = set_to if set_to is not None else cur + delta
    if new < 0:
        if strict:
            fail(f"«{line_name(line)}» omborda faqat {cur} dona qolgan")
        new = 0
    delta = new - cur
    unit = line["cost"] if cost is None else cost
    if line["variantId"]:
        c.execute("UPDATE item_variants SET stock=?, cost=? WHERE id=?", (new, unit, line["variantId"]))
        c.execute("""UPDATE items SET stock=(SELECT COALESCE(SUM(stock), 0) FROM item_variants WHERE item_id=? AND active=1),
                     updated_at=? WHERE id=?""", (line["itemId"], api.now(), line["itemId"]))
    else:
        c.execute("UPDATE items SET stock=?, cost=?, updated_at=? WHERE id=?", (new, unit, api.now(), line["itemId"]))
    if delta:
        c.execute("""INSERT INTO stock_moves (shop_id, doc_id, item_id, variant_id, qty, balance, cost, kind, ref, user_name, created_at)
                     VALUES (?,?,?,?,?,?,?,?,?,?,?)""",
                  (shop_id, doc_id, line["itemId"], line["variantId"], delta, new, unit, kind, ref, user, api.now()))
    line["stock"], line["cost"] = new, unit
    return delta


def log_move(c, shop_id, item_id, variant_id, qty, kind, ref):
    """only the ledger line of a move made elsewhere (a cart order keeps its own race-safe UPDATE)"""
    r = item_id and c.execute("""SELECT COALESCE(v.stock, i.stock) AS stock, COALESCE(v.cost, i.cost) AS cost
                                 FROM items i LEFT JOIN item_variants v ON v.id = ? WHERE i.id = ?""",
                              (variant_id, item_id)).fetchone()
    if r and qty:
        c.execute("""INSERT INTO stock_moves (shop_id, item_id, variant_id, qty, balance, cost, kind, ref, created_at)
                     VALUES (?,?,?,?,?,?,?,?,?)""", (shop_id, item_id, variant_id, qty, r["stock"], r["cost"], kind, ref, api.now()))


def deal_stage(c, shop_id, deal, stage):
    """a CRM deal became «Sotildi» -> its goods leave the stock; it was returned / reopened -> they come back.
    A line of a product with variants moves only when the deal says which variant (variantId)."""
    out = bool(deal["stock_out"]) if "stock_out" in deal.keys() else False
    if stage == "won" and not out:
        sign, kind, flag = -1, "online", 1
    elif stage != "won" and out:
        sign, kind, flag = 1, "online_return", 0
    else:
        return
    for x in json.loads(deal["items"] or "[]"):
        iid, vid = to_int(x.get("itemId")), to_int(x.get("variantId"))
        if not iid or (not vid and c.execute("SELECT 1 FROM item_variants WHERE item_id=?", (iid,)).fetchone()):
            continue
        rows = line_rows(c, shop_id, "AND i.id = ? AND v.id = ?", (iid, vid)) if vid else line_rows(c, shop_id, "AND i.id = ?", (iid,))
        if rows:
            change_stock(c, shop_id, rows[0], sign * max(1, to_int(x.get("qty")) or 1), kind,
                         ref=f"Kelishuv #{deal['id']}", strict=False)
    c.execute("UPDATE crm_deals SET stock_out=? WHERE id=?", (flag, deal["id"]))


@route("GET", r"/api/stock", role="seller")
def stock_list(req):
    q, f = s(req.q("q"), 80).lower(), req.q("f")
    rows = line_rows(req.c, req.shop["id"])
    if q:
        rows = [r for r in rows if q in (r["title"] + " " + r["variant"] + " " + r["sku"] + " " + r["barcode"]).lower()]
    sums = {"lines": len(rows), "units": sum(max(0, r["stock"]) for r in rows),
            "costValue": sum(max(0, r["stock"]) * r["cost"] for r in rows),
            "retailValue": sum(max(0, r["stock"]) * r["price"] for r in rows),
            "low": sum(1 for r in rows if r["active"] and 0 < r["stock"] <= LOW_STOCK),
            "out": sum(1 for r in rows if r["active"] and r["stock"] <= 0),
            "noCost": sum(1 for r in rows if r["stock"] > 0 and not r["cost"])}
    if f == "low":
        rows = [r for r in rows if r["active"] and 0 < r["stock"] <= LOW_STOCK]
    elif f == "out":
        rows = [r for r in rows if r["active"] and r["stock"] <= 0]
    elif f == "nocost":
        rows = [r for r in rows if r["stock"] > 0 and not r["cost"]]
    return {"lines": rows[:1000], "sums": sums, "lowStock": LOW_STOCK}


@route("PUT", r"/api/stock/line", role="seller")
def update_line(req):
    """cost price and barcode of one line"""
    line = find_line(req.c, req.shop["id"], req.body.get("itemId"), req.body.get("variantId"))
    cost = amount(req.body.get("cost"), "Tannarx") if "cost" in req.body else line["cost"]
    code = re.sub(r"\s", "", s(req.body.get("barcode"), 40)) if "barcode" in req.body else line["barcode"]
    if code and not re.fullmatch(r"[0-9A-Za-z._-]{3,40}", code):
        fail("Shtrix-kod faqat raqam va lotin harflaridan iborat bo'lsin")
    if code and code != line["barcode"]:
        dup = req.c.execute("""SELECT 1 FROM items WHERE shop_id=? AND barcode=? AND id<>?
                               UNION SELECT 1 FROM item_variants v JOIN items i ON i.id=v.item_id
                               WHERE i.shop_id=? AND v.barcode=? AND v.id<>?""",
                            (req.shop["id"], code, 0 if line["variantId"] else line["itemId"],
                             req.shop["id"], code, line["variantId"] or 0)).fetchone()
        if dup:
            fail("Bu shtrix-kod boshqa mahsulotda bor")
    if line["variantId"]:
        req.c.execute("UPDATE item_variants SET cost=?, barcode=? WHERE id=?", (cost, code, line["variantId"]))
    else:
        req.c.execute("UPDATE items SET cost=?, barcode=? WHERE id=?", (cost, code, line["itemId"]))
    return find_line(req.c, req.shop["id"], line["itemId"], line["variantId"])


@route("GET", r"/api/stock/moves", role="seller")
def moves(req):
    where, params = ["m.shop_id=?"], [req.shop["id"]]
    if req.q("itemId"):
        where.append("m.item_id=?")
        params.append(to_int(req.q("itemId")))
        if req.q("variantId"):
            where.append("m.variant_id=?")
            params.append(to_int(req.q("variantId")))
    if req.q("kind"):
        where.append("m.kind=?")
        params.append(req.q("kind"))
    rows = req.c.execute(f"""SELECT m.*, i.title, COALESCE(v.vkey, '') AS vkey, d.number AS doc_number, d.kind AS doc_kind
                             FROM stock_moves m LEFT JOIN items i ON i.id = m.item_id
                             LEFT JOIN item_variants v ON v.id = m.variant_id LEFT JOIN stock_docs d ON d.id = m.doc_id
                             WHERE {' AND '.join(where)} ORDER BY m.id DESC LIMIT 300""", params).fetchall()
    return [{"id": r["id"], "itemId": r["item_id"], "variantId": r["variant_id"], "title": r["title"] or "—",
             "variant": r["vkey"].replace("|", " · "), "qty": r["qty"], "balance": r["balance"], "cost": r["cost"],
             "kind": r["kind"], "ref": r["ref"] or (f"{DOC_KINDS.get(r['doc_kind'], '')} #{r['doc_number']}" if r["doc_number"] else ""),
             "docId": r["doc_id"], "user": r["user_name"], "at": r["created_at"]} for r in rows]


# ================================================================ documents
def doc_json(c, d, full=False):
    sup = d["supplier_id"] and c.execute("SELECT name FROM suppliers WHERE id=?", (d["supplier_id"],)).fetchone()
    out = {"id": d["id"], "number": d["number"], "kind": d["kind"], "kindLabel": DOC_KINDS.get(d["kind"], d["kind"]),
           "supplierId": d["supplier_id"], "supplier": sup["name"] if sup else "", "note": d["note"], "total": d["total"],
           "user": d["user_name"], "at": d["created_at"],
           "lines": c.execute("SELECT COUNT(*) FROM stock_moves WHERE doc_id=?", (d["id"],)).fetchone()[0]}
    if full:
        out["moves"] = [m for m in moves_of(c, d["id"])]
        out["paid"] = c.execute("SELECT COALESCE(SUM(amount), 0) FROM supplier_payments WHERE doc_id=?", (d["id"],)).fetchone()[0]
    return out


def moves_of(c, doc_id):
    for r in c.execute("""SELECT m.*, i.title, COALESCE(v.vkey, '') AS vkey FROM stock_moves m LEFT JOIN items i ON i.id = m.item_id
                          LEFT JOIN item_variants v ON v.id = m.variant_id WHERE m.doc_id=? ORDER BY m.id""", (doc_id,)):
        yield {"title": r["title"] or "—", "variant": r["vkey"].replace("|", " · "), "qty": r["qty"],
               "balance": r["balance"], "cost": r["cost"]}


@route("GET", r"/api/stock/docs", role="seller")
def list_docs(req):
    kind = req.q("kind")
    rows = req.c.execute("SELECT * FROM stock_docs WHERE shop_id=?" + (" AND kind=?" if kind else "") + " ORDER BY id DESC LIMIT 200",
                         (req.shop["id"], kind) if kind else (req.shop["id"],)).fetchall()
    return [doc_json(req.c, d) for d in rows]


@route("GET", r"/api/stock/docs/(\d+)", role="seller")
def get_doc(req, did):
    d = own(req, "stock_docs", did, "Hujjat topilmadi")
    return doc_json(req.c, d, full=True)


@route("POST", r"/api/stock/docs", role="seller")
def create_doc(req):
    d, sid = req.body, req.shop["id"]
    kind = d.get("kind")
    if kind not in DOC_KINDS:
        fail("Hujjat turini tanlang")
    raw = d.get("lines") or []
    if not isinstance(raw, list) or not raw:
        fail("Kamida bitta mahsulot qo'shing")
    if len(raw) > MAX_LINES:
        fail(f"Bitta hujjatda {MAX_LINES} tadan ko'p qator bo'lmaydi")
    supplier = None
    if d.get("supplierId"):
        supplier = req.c.execute("SELECT * FROM suppliers WHERE id=? AND shop_id=?", (to_int(d.get("supplierId")), sid)).fetchone()
        if not supplier:
            fail("Yetkazib beruvchi topilmadi")
    if kind == "return" and not supplier:
        fail("Qaysi yetkazib beruvchiga qaytarilayotganini tanlang")
    note = s(d.get("note"), 300)
    if kind == "writeoff" and not note:
        fail("Hisobdan chiqarish sababini yozing (masalan: brak, yo'qolgan)")
    who = actor(req)
    number = req.c.execute("SELECT COALESCE(MAX(number), 0) + 1 FROM stock_docs WHERE shop_id=?", (sid,)).fetchone()[0]
    doc_id = req.c.execute("""INSERT INTO stock_docs (shop_id, number, kind, supplier_id, note, user_name, created_at)
                              VALUES (?,?,?,?,?,?,?)""", (sid, number, kind, supplier["id"] if supplier else None, note, who, api.now())).lastrowid
    ref, total, seen = f"{DOC_KINDS[kind]} #{number}", 0, set()
    for x in raw:
        if not isinstance(x, dict):
            continue
        line = find_line(req.c, sid, x.get("itemId"), x.get("variantId"))
        key = (line["itemId"], line["variantId"])
        if key in seen:
            fail(f"«{line_name(line)}» ikki marta qo'shilgan")
        seen.add(key)
        qty = to_int(x.get("qty"), -1)
        if kind == "count":
            if not 0 <= qty <= 1_000_000:
                fail(f"«{line_name(line)}»: haqiqiy sonini kiriting")
            delta = change_stock(req.c, sid, line, 0, "count", doc_id=doc_id, ref=ref, user=who, set_to=qty)
            total += delta * line["cost"]
            continue
        if not 1 <= qty <= 1_000_000:
            fail(f"«{line_name(line)}»: sonini kiriting")
        if kind == "receipt":
            cost = amount(x.get("cost"), "Kirim narxi")
            old = max(0, line["stock"])
            avg = round((old * line["cost"] + qty * cost) / (old + qty)) if old + qty else cost
            change_stock(req.c, sid, line, qty, "receipt", doc_id=doc_id, ref=ref, user=who, cost=avg)
            req.c.execute("UPDATE stock_moves SET cost=? WHERE id=(SELECT MAX(id) FROM stock_moves WHERE doc_id=?)", (cost, doc_id))
            total += qty * cost
        else:   # writeoff / return: goods leave at their cost price
            cost = amount(x.get("cost"), "Narx") if kind == "return" and str(x.get("cost") or "").strip() else line["cost"]
            change_stock(req.c, sid, line, -qty, kind, doc_id=doc_id, ref=ref, user=who)
            total += qty * cost
    req.c.execute("UPDATE stock_docs SET total=? WHERE id=?", (total, doc_id))
    paid = amount(d.get("paid"), "To'langan summa") if kind == "receipt" and supplier else 0
    if paid:
        method = d.get("method") if d.get("method") in PAY_METHODS else "cash"
        req.c.execute("""INSERT INTO supplier_payments (shop_id, supplier_id, doc_id, amount, method, note, user_name, created_at)
                         VALUES (?,?,?,?,?,?,?,?)""", (sid, supplier["id"], doc_id, paid, method, ref, who, api.now()))
    return 201, doc_json(req.c, req.c.execute("SELECT * FROM stock_docs WHERE id=?", (doc_id,)).fetchone(), full=True)


# ================================================================ suppliers
def supplier_debt(c, supplier_id):
    got = c.execute("SELECT COALESCE(SUM(total), 0) FROM stock_docs WHERE supplier_id=? AND kind='receipt'", (supplier_id,)).fetchone()[0]
    back = c.execute("SELECT COALESCE(SUM(total), 0) FROM stock_docs WHERE supplier_id=? AND kind='return'", (supplier_id,)).fetchone()[0]
    paid = c.execute("SELECT COALESCE(SUM(amount), 0) FROM supplier_payments WHERE supplier_id=?", (supplier_id,)).fetchone()[0]
    return got - back - paid


def payable(c, shop_id):
    return sum(max(0, supplier_debt(c, r["id"])) for r in c.execute("SELECT id FROM suppliers WHERE shop_id=?", (shop_id,)))


def supplier_json(c, r):
    last = c.execute("SELECT MAX(created_at) FROM stock_docs WHERE supplier_id=?", (r["id"],)).fetchone()[0]
    received = c.execute("SELECT COALESCE(SUM(total), 0) FROM stock_docs WHERE supplier_id=? AND kind='receipt'", (r["id"],)).fetchone()[0]
    return {"id": r["id"], "name": r["name"], "phone": r["phone"], "note": r["note"], "active": bool(r["active"]),
            "debt": supplier_debt(c, r["id"]), "received": received, "lastAt": last}


def own_supplier(req, sid):
    return own(req, "suppliers", sid, "Yetkazib beruvchi topilmadi")


def supplier_fields(req):
    name = s(req.body.get("name"), 80)
    if len(name) < 2:
        fail("Yetkazib beruvchi nomini kiriting")
    return name, s(req.body.get("phone"), 30), s(req.body.get("note"), 300)


@route("GET", r"/api/suppliers", role="seller")
def list_suppliers(req):
    return [supplier_json(req.c, r) for r in req.c.execute(
        "SELECT * FROM suppliers WHERE shop_id=? ORDER BY active DESC, name", (req.shop["id"],))]


@route("POST", r"/api/suppliers", role="seller")
def create_supplier(req):
    name, phone, note = supplier_fields(req)
    sid = req.c.execute("INSERT INTO suppliers (shop_id, name, phone, note, created_at) VALUES (?,?,?,?,?)",
                        (req.shop["id"], name, phone, note, api.now())).lastrowid
    return 201, supplier_json(req.c, own_supplier(req, sid))


@route("PUT", r"/api/suppliers/(\d+)", role="seller")
def update_supplier(req, sid):
    r = own_supplier(req, sid)
    name, phone, note = supplier_fields(req)
    req.c.execute("UPDATE suppliers SET name=?, phone=?, note=?, active=? WHERE id=?",
                  (name, phone, note, 0 if req.body.get("active") is False else 1, r["id"]))
    return supplier_json(req.c, own_supplier(req, sid))


@route("GET", r"/api/suppliers/(\d+)", role="seller")
def get_supplier(req, sid):
    r = own_supplier(req, sid)
    out = supplier_json(req.c, r)
    docs = [doc_json(req.c, d) for d in req.c.execute(
        "SELECT * FROM stock_docs WHERE supplier_id=? ORDER BY id DESC LIMIT 100", (r["id"],))]
    pays = [{"id": p["id"], "amount": p["amount"], "method": p["method"], "note": p["note"], "user": p["user_name"],
             "at": p["created_at"]} for p in req.c.execute(
        "SELECT * FROM supplier_payments WHERE supplier_id=? ORDER BY id DESC LIMIT 100", (r["id"],))]
    out.update(docs=docs, payments=pays)
    return out


@route("POST", r"/api/suppliers/(\d+)/pay", role="seller")
def pay_supplier(req, sid):
    r = own_supplier(req, sid)
    amt = amount(req.body.get("amount"), "Summa", 1)
    method = req.body.get("method") if req.body.get("method") in PAY_METHODS else "cash"
    req.c.execute("""INSERT INTO supplier_payments (shop_id, supplier_id, amount, method, note, user_name, created_at)
                     VALUES (?,?,?,?,?,?,?)""", (req.shop["id"], r["id"], amt, method, s(req.body.get("note"), 200), actor(req), api.now()))
    return get_supplier(req, sid)


init()
