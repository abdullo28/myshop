"""Point of sale (Kassa): shifts with the cash drawer, sales with cash / card / QR (Click, Payme) / debt (nasiya),
discounts, receipts, returns, cash in/out and customers' debts.

Every sale takes goods out of the stock (warehouse.change_stock) and remembers its cost, so finance.py can
count the profit. A shift: opened with the cash in the drawer, closed with the counted cash; the difference
from the expected cash is shown in the shift report (Z-report).
"""
import api
import db
import warehouse as wh
from web import fail, route, s, to_int

SCHEMA = """
CREATE TABLE IF NOT EXISTS pos_shifts (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    shop_id INTEGER NOT NULL REFERENCES shops(id) ON DELETE CASCADE,
    number INTEGER NOT NULL,
    user_id INTEGER NOT NULL,
    user_name TEXT NOT NULL DEFAULT '',
    opened_at INTEGER NOT NULL,
    opening_cash INTEGER NOT NULL DEFAULT 0,
    closed_at INTEGER,
    expected_cash INTEGER,
    counted_cash INTEGER,
    note TEXT NOT NULL DEFAULT ''
);
CREATE TABLE IF NOT EXISTS pos_sales (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    shop_id INTEGER NOT NULL REFERENCES shops(id) ON DELETE CASCADE,
    number INTEGER NOT NULL,
    kind TEXT NOT NULL DEFAULT 'sale',      -- sale | return
    ref_id INTEGER,                         -- a return: the sale it returns
    shift_id INTEGER REFERENCES pos_shifts(id),
    user_id INTEGER,
    user_name TEXT NOT NULL DEFAULT '',
    client_id INTEGER,                      -- crm_clients
    subtotal INTEGER NOT NULL DEFAULT 0,
    discount INTEGER NOT NULL DEFAULT 0,    -- line discounts + the check discount
    total INTEGER NOT NULL DEFAULT 0,
    cost INTEGER NOT NULL DEFAULT 0,        -- cost price of the goods
    cash INTEGER NOT NULL DEFAULT 0,        -- a sale: cash kept (change already given back); a return: paid back
    card INTEGER NOT NULL DEFAULT 0,
    qr INTEGER NOT NULL DEFAULT 0,
    debt INTEGER NOT NULL DEFAULT 0,        -- a sale: on credit (nasiya); a return: debt written off
    received INTEGER NOT NULL DEFAULT 0,    -- cash handed over by the buyer
    note TEXT NOT NULL DEFAULT '',
    created_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS pos_items (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    sale_id INTEGER NOT NULL REFERENCES pos_sales(id) ON DELETE CASCADE,
    item_id INTEGER,
    variant_id INTEGER,
    ref_item_id INTEGER,                    -- a return line: the sale line
    title TEXT NOT NULL,
    variant TEXT NOT NULL DEFAULT '',
    sku TEXT NOT NULL DEFAULT '',
    qty INTEGER NOT NULL,
    price INTEGER NOT NULL,
    discount INTEGER NOT NULL DEFAULT 0,    -- for the whole line
    cost INTEGER NOT NULL DEFAULT 0         -- of one unit
);
CREATE TABLE IF NOT EXISTS pos_cash (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    shop_id INTEGER NOT NULL REFERENCES shops(id) ON DELETE CASCADE,
    shift_id INTEGER REFERENCES pos_shifts(id),
    kind TEXT NOT NULL,                     -- in | out | debt (a customer pays a debt)
    amount INTEGER NOT NULL,
    method TEXT NOT NULL DEFAULT 'cash',    -- cash | card | qr
    client_id INTEGER,
    note TEXT NOT NULL DEFAULT '',
    user_name TEXT NOT NULL DEFAULT '',
    created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_pos_shifts_shop ON pos_shifts(shop_id, closed_at);
CREATE INDEX IF NOT EXISTS idx_pos_sales_shop ON pos_sales(shop_id, created_at);
CREATE INDEX IF NOT EXISTS idx_pos_sales_shift ON pos_sales(shift_id);
CREATE INDEX IF NOT EXISTS idx_pos_sales_client ON pos_sales(client_id);
CREATE INDEX IF NOT EXISTS idx_pos_items_sale ON pos_items(sale_id);
CREATE INDEX IF NOT EXISTS idx_pos_cash_shift ON pos_cash(shift_id);
"""
METHODS = {"cash": "Naqd", "card": "Karta", "qr": "QR (Click / Payme)", "debt": "Nasiya"}
MAX_LINES = 100


def init():
    c = db.connect()
    try:
        c.executescript(SCHEMA)
        c.commit()
    finally:
        c.close()


def is_seller(req):
    return getattr(req, "member_role", None) == "seller"


# ================================================================ shifts
def open_shift(c, shop_id, user_id):
    return c.execute("SELECT * FROM pos_shifts WHERE shop_id=? AND user_id=? AND closed_at IS NULL ORDER BY id DESC LIMIT 1",
                     (shop_id, user_id)).fetchone()


def need_shift(req):
    sh = open_shift(req.c, req.shop["id"], req.user["id"])
    if not sh:
        fail("Avval smenani oching")
    return sh


def shift_totals(c, sh):
    one = lambda q, *p: c.execute(q, p).fetchone()
    sale = one("""SELECT COUNT(*), COALESCE(SUM(total), 0), COALESCE(SUM(cash), 0), COALESCE(SUM(card), 0), COALESCE(SUM(qr), 0),
                         COALESCE(SUM(debt), 0), COALESCE(SUM(discount), 0), COALESCE(SUM(cost), 0)
                  FROM pos_sales WHERE shift_id=? AND kind='sale'""", sh["id"])
    ret = one("""SELECT COUNT(*), COALESCE(SUM(total), 0), COALESCE(SUM(cash), 0), COALESCE(SUM(card), 0), COALESCE(SUM(qr), 0),
                        COALESCE(SUM(debt), 0), COALESCE(SUM(cost), 0)
                 FROM pos_sales WHERE shift_id=? AND kind='return'""", sh["id"])
    cash = {k: one("SELECT COALESCE(SUM(amount), 0) FROM pos_cash WHERE shift_id=? AND kind=? AND method='cash'", sh["id"], k)[0]
            for k in ("in", "out", "debt")}
    debt_other = one("SELECT COALESCE(SUM(amount), 0) FROM pos_cash WHERE shift_id=? AND kind='debt' AND method<>'cash'", sh["id"])[0]
    expected = sh["opening_cash"] + sale[2] - ret[2] + cash["in"] - cash["out"] + cash["debt"]
    return {"sales": sale[0], "revenue": sale[1], "cash": sale[2], "card": sale[3], "qr": sale[4], "debt": sale[5],
            "discount": sale[6], "returns": ret[0], "returnTotal": ret[1], "returnCash": ret[2],
            "returnCard": ret[3] + ret[4], "net": sale[1] - ret[1], "profit": (sale[1] - sale[7]) - (ret[1] - ret[6]),
            "cashIn": cash["in"], "cashOut": cash["out"], "debtPaid": cash["debt"] + debt_other, "debtPaidCash": cash["debt"],
            "expectedCash": expected}


def shift_json(c, sh):
    t = shift_totals(c, sh)
    return {"id": sh["id"], "number": sh["number"], "user": sh["user_name"], "userId": sh["user_id"],
            "openedAt": sh["opened_at"], "closedAt": sh["closed_at"], "openingCash": sh["opening_cash"],
            "countedCash": sh["counted_cash"], "note": sh["note"],
            "expectedCash": sh["expected_cash"] if sh["closed_at"] else t["expectedCash"],
            "diff": (sh["counted_cash"] - sh["expected_cash"]) if sh["closed_at"] else None, "totals": t}


@route("GET", r"/api/pos/state", role="seller")
def state(req):
    sh = open_shift(req.c, req.shop["id"], req.user["id"])
    return {"shift": shift_json(req.c, sh) if sh else None, "methods": METHODS,
            "recent": [sale_json(req.c, r) for r in req.c.execute(
                "SELECT * FROM pos_sales WHERE shift_id=? ORDER BY id DESC LIMIT 10", (sh["id"],))] if sh else []}


@route("POST", r"/api/pos/shift/open", role="seller")
def shift_open(req):
    if open_shift(req.c, req.shop["id"], req.user["id"]):
        fail("Smena allaqachon ochiq")
    cash = wh.amount(req.body.get("openingCash"), "Kassadagi naqd pul")
    number = req.c.execute("SELECT COALESCE(MAX(number), 0) + 1 FROM pos_shifts WHERE shop_id=?", (req.shop["id"],)).fetchone()[0]
    req.c.execute("INSERT INTO pos_shifts (shop_id, number, user_id, user_name, opened_at, opening_cash) VALUES (?,?,?,?,?,?)",
                  (req.shop["id"], number, req.user["id"], req.user["name"], api.now(), cash))
    return 201, state(req)


@route("POST", r"/api/pos/shift/close", role="seller")
def shift_close(req):
    sh = need_shift(req)
    counted = wh.amount(req.body.get("countedCash"), "Sanalgan naqd pul")
    expected = shift_totals(req.c, sh)["expectedCash"]
    req.c.execute("UPDATE pos_shifts SET closed_at=?, expected_cash=?, counted_cash=?, note=? WHERE id=?",
                  (api.now(), expected, counted, s(req.body.get("note"), 300), sh["id"]))
    return shift_json(req.c, req.c.execute("SELECT * FROM pos_shifts WHERE id=?", (sh["id"],)).fetchone())


@route("GET", r"/api/pos/shifts", role="seller")
def list_shifts(req):
    start, end, *_ = wh.day_bounds(req, 30)
    where, params = "shop_id=? AND opened_at >= ? AND opened_at < ?", [req.shop["id"], start, end]
    if is_seller(req):
        where += " AND user_id=?"
        params.append(req.user["id"])
    return [shift_json(req.c, r) for r in req.c.execute(
        f"SELECT * FROM pos_shifts WHERE {where} ORDER BY id DESC LIMIT 200", params)]


@route("GET", r"/api/pos/shifts/(\d+)", role="seller")
def get_shift(req, sid):
    sh = req.c.execute("SELECT * FROM pos_shifts WHERE id=? AND shop_id=?", (to_int(sid), req.shop["id"])).fetchone()
    if not sh or (is_seller(req) and sh["user_id"] != req.user["id"]):
        fail("Smena topilmadi", 404)
    out = shift_json(req.c, sh)
    out["cashOps"] = [{"kind": r["kind"], "amount": r["amount"], "method": r["method"], "note": r["note"],
                       "user": r["user_name"], "at": r["created_at"]}
                      for r in req.c.execute("SELECT * FROM pos_cash WHERE shift_id=? ORDER BY id", (sh["id"],))]
    return out


@route("POST", r"/api/pos/cash", role="seller")
def cash_op(req):
    """put money into / take money out of the drawer (inkassatsiya, small expenses)"""
    sh = need_shift(req)
    kind = req.body.get("kind")
    if kind not in ("in", "out"):
        fail("Amalni tanlang")
    amt = wh.amount(req.body.get("amount"), "Summa", 1)
    note = s(req.body.get("note"), 200)
    if kind == "out":
        if not note:
            fail("Nima uchun olinayotganini yozing")
        if amt > shift_totals(req.c, sh)["expectedCash"]:
            fail("Kassada buncha naqd pul yo'q")
    req.c.execute("""INSERT INTO pos_cash (shop_id, shift_id, kind, amount, method, note, user_name, created_at)
                     VALUES (?,?,?,?,?,?,?,?)""", (req.shop["id"], sh["id"], kind, amt, "cash", note, wh.actor(req), api.now()))
    return state(req)


# ================================================================ products for the register
@route("GET", r"/api/pos/lookup", role="seller")
def lookup(req):
    """search by name / SKU / barcode; an exact barcode or SKU comes first (a scanner types it + Enter)"""
    q = s(req.q("q"), 80).strip().lower()
    rows = [r for r in wh.line_rows(req.c, req.shop["id"]) if r["active"]]
    if q:
        exact = [r for r in rows if q in (r["barcode"].lower(), r["sku"].lower())]
        rest = [r for r in rows if r not in exact and q in (r["title"] + " " + r["variant"] + " " + r["sku"] + " " + r["barcode"]).lower()]
        rows = exact + rest
        return {"lines": rows[:40], "exact": len(exact) == 1}
    return {"lines": rows[:40], "exact": False}


# ================================================================ sales
def sale_json(c, r, full=False):
    cl = r["client_id"] and c.execute("SELECT name, phone FROM crm_clients WHERE id=?", (r["client_id"],)).fetchone()
    out = {"id": r["id"], "number": r["number"], "kind": r["kind"], "refId": r["ref_id"], "shiftId": r["shift_id"],
           "user": r["user_name"], "clientId": r["client_id"], "client": cl["name"] if cl else "",
           "clientPhone": cl["phone"] if cl else "", "subtotal": r["subtotal"], "discount": r["discount"],
           "total": r["total"], "cash": r["cash"], "card": r["card"], "qr": r["qr"], "debt": r["debt"],
           "received": r["received"], "change": max(0, r["received"] - r["cash"]) if r["kind"] == "sale" else 0,
           "note": r["note"], "at": r["created_at"]}
    if full:
        lines = []
        for it in c.execute("SELECT * FROM pos_items WHERE sale_id=? ORDER BY id", (r["id"],)):
            back = c.execute("""SELECT COALESCE(SUM(pi.qty), 0) FROM pos_items pi JOIN pos_sales ps ON ps.id = pi.sale_id
                                WHERE ps.kind='return' AND pi.ref_item_id=?""", (it["id"],)).fetchone()[0] if r["kind"] == "sale" else 0
            lines.append({"id": it["id"], "itemId": it["item_id"], "variantId": it["variant_id"], "title": it["title"],
                          "variant": it["variant"], "sku": it["sku"], "qty": it["qty"], "price": it["price"],
                          "discount": it["discount"], "sum": it["qty"] * it["price"] - it["discount"], "returned": back})
        out["lines"] = lines
        out["returns"] = [x["id"] for x in c.execute("SELECT id FROM pos_sales WHERE ref_id=? AND kind='return'", (r["id"],))]
        sh = c.execute("SELECT name, phone, address FROM shops WHERE id=?", (r["shop_id"],)).fetchone()
        out["shop"] = {"name": sh["name"], "phone": sh["phone"], "address": sh["address"]} if sh else {}
    return out


def next_number(c, shop_id):
    return c.execute("SELECT COALESCE(MAX(number), 0) + 1 FROM pos_sales WHERE shop_id=?", (shop_id,)).fetchone()[0]


def own_client(req, cid):
    if not cid:
        return None
    r = req.c.execute("SELECT * FROM crm_clients WHERE id=? AND shop_id=?", (to_int(cid), req.shop["id"])).fetchone()
    if not r:
        fail("Mijoz topilmadi")
    return r


@route("POST", r"/api/pos/sales", role="seller")
def create_sale(req):
    sh, sid, d = need_shift(req), req.shop["id"], req.body
    raw = d.get("lines") or []
    if not isinstance(raw, list) or not raw:
        fail("Savatcha bo'sh")
    if len(raw) > MAX_LINES:
        fail(f"Bitta chekda {MAX_LINES} tadan ko'p qator bo'lmaydi")
    client = own_client(req, d.get("clientId"))
    lines, subtotal, line_disc, cost = [], 0, 0, 0
    for x in raw:
        line = wh.find_line(req.c, sid, x.get("itemId"), x.get("variantId"))
        qty = to_int(x.get("qty"))
        if not 1 <= qty <= 100_000:
            fail(f"«{wh.line_name(line)}»: sonini kiriting")
        disc = wh.amount(x.get("discount"), "Chegirma")
        if disc > qty * line["price"]:
            fail(f"«{wh.line_name(line)}»: chegirma narxdan katta")
        lines.append((line, qty, disc))
        subtotal += qty * line["price"]
        line_disc += disc
        cost += qty * line["cost"]
    check_disc = wh.amount(d.get("discount"), "Chegirma")
    total = subtotal - line_disc - check_disc
    if total < 0:
        fail("Chegirma summadan katta")
    pay = d.get("pay") or {}
    received, card, qr, debt = (wh.amount(pay.get(k), METHODS[k]) for k in ("cash", "card", "qr", "debt"))
    if debt and not client:
        fail("Nasiyaga sotish uchun mijozni tanlang")
    non_cash = card + qr + debt
    if non_cash > total:
        fail("Karta, QR va nasiya summasi chek summasidan oshib ketdi")
    if received + non_cash < total:
        fail(f"To'lov yetarli emas: yana {total - received - non_cash:,} so'm kerak".replace(",", " "))
    cash = total - non_cash          # what stays in the drawer; the rest of «received» is the change
    number = next_number(req.c, sid)
    sale_id = req.c.execute(
        """INSERT INTO pos_sales (shop_id, number, kind, shift_id, user_id, user_name, client_id, subtotal, discount, total,
           cost, cash, card, qr, debt, received, note, created_at) VALUES (?,?,'sale',?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)""",
        (sid, number, sh["id"], req.user["id"], wh.actor(req), client["id"] if client else None, subtotal,
         line_disc + check_disc, total, cost, cash, card, qr, debt, received, s(d.get("note"), 200), api.now())).lastrowid
    for line, qty, disc in lines:
        req.c.execute("""INSERT INTO pos_items (sale_id, item_id, variant_id, title, variant, sku, qty, price, discount, cost)
                         VALUES (?,?,?,?,?,?,?,?,?,?)""",
                      (sale_id, line["itemId"], line["variantId"], line["title"], line["variant"], line["sku"], qty,
                       line["price"], disc, line["cost"]))
        wh.change_stock(req.c, sid, line, -qty, "sale", ref=f"Chek #{number}", user=wh.actor(req))
    if client:
        req.c.execute("UPDATE crm_clients SET updated_at=? WHERE id=?", (api.now(), client["id"]))
    return 201, sale_json(req.c, req.c.execute("SELECT * FROM pos_sales WHERE id=?", (sale_id,)).fetchone(), full=True)


@route("GET", r"/api/pos/sales", role="seller")
def list_sales(req):
    start, end, *_ = wh.day_bounds(req, 7)
    where, params = ["s.shop_id=?", "s.created_at >= ?", "s.created_at < ?"], [req.shop["id"], start, end]
    if is_seller(req):
        where.append("s.user_id=?")
        params.append(req.user["id"])
    if req.q("shift"):
        where.append("s.shift_id=?")
        params.append(to_int(req.q("shift")))
    q = s(req.q("q"), 60).strip()
    if q:
        if q.lstrip("#").isdigit():
            where.append("s.number=?")
            params.append(int(q.lstrip("#")))
        else:
            where.append("s.client_id IN (SELECT id FROM crm_clients WHERE shop_id=? AND (name LIKE ? OR phone LIKE ?))")
            params += [req.shop["id"], f"%{q}%", f"%{q}%"]
    rows = req.c.execute(f"SELECT s.* FROM pos_sales s WHERE {' AND '.join(where)} ORDER BY s.id DESC LIMIT 300", params).fetchall()
    return [sale_json(req.c, r) for r in rows]


def own_sale(req, sid):
    r = req.c.execute("SELECT * FROM pos_sales WHERE id=? AND shop_id=?", (to_int(sid), req.shop["id"])).fetchone()
    if not r or (is_seller(req) and r["user_id"] != req.user["id"] and r["kind"] == "sale"
                 and not req.c.execute("SELECT 1 FROM pos_shifts WHERE id=? AND user_id=?", (r["shift_id"], req.user["id"])).fetchone()):
        fail("Chek topilmadi", 404)
    return r


@route("GET", r"/api/pos/sales/(\d+)", role="seller")
def get_sale(req, sid):
    return sale_json(req.c, own_sale(req, sid), full=True)


@route("GET", r"/api/pos/receipt/(\d+)", role="seller")
def find_receipt(req, number):
    """a sale by its receipt number (a return is made from the buyer's receipt)"""
    r = req.c.execute("SELECT id FROM pos_sales WHERE shop_id=? AND number=? AND kind='sale'", (req.shop["id"], to_int(number))).fetchone()
    if not r:
        fail("Bunday raqamli chek yo'q", 404)
    return get_sale(req, r["id"])


@route("POST", r"/api/pos/sales/(\d+)/return", role="seller")
def return_sale(req, sid):
    sh = need_shift(req)
    sale = req.c.execute("SELECT * FROM pos_sales WHERE id=? AND shop_id=? AND kind='sale'", (to_int(sid), req.shop["id"])).fetchone()
    if not sale:
        fail("Chek topilmadi", 404)
    full = sale_json(req.c, sale, full=True)
    by_id = {x["id"]: x for x in full["lines"]}
    want = {to_int(x.get("id")): to_int(x.get("qty")) for x in (req.body.get("lines") or []) if isinstance(x, dict)}
    want = {k: v for k, v in want.items() if v > 0}
    if not want:
        fail("Qaytariladigan mahsulotni tanlang")
    total, cost, picked = 0, 0, []
    for lid, qty in want.items():
        ln = by_id.get(lid)
        if not ln:
            fail("Chekda bunday qator yo'q")
        if qty > ln["qty"] - ln["returned"]:
            fail(f"«{ln['title']}»: ko'pi bilan {ln['qty'] - ln['returned']} dona qaytarish mumkin")
        unit = ln["sum"] / ln["qty"]          # the price the buyer really paid (after the line discount)
        part = round(unit * qty)
        picked.append((ln, qty, part))
        total += part
    if sale["discount"] and sale["subtotal"]:   # the check discount is shared between the lines
        line_disc = sum(x["discount"] for x in full["lines"])
        check_disc = sale["discount"] - line_disc
        base = sale["subtotal"] - line_disc
        if check_disc > 0 and base:
            total -= round(check_disc * total / base)
    already = req.c.execute("SELECT COALESCE(SUM(total), 0) FROM pos_sales WHERE ref_id=? AND kind='return'", (sale["id"],)).fetchone()[0]
    total = max(0, min(total, sale["total"] - already))
    method = req.body.get("method") if req.body.get("method") in ("cash", "card", "qr", "debt") else "cash"
    if method == "debt":
        if not sale["client_id"]:
            fail("Bu chek nasiyaga emas")
        if total > client_debt(req.c, sale["client_id"]):
            fail("Mijozning qarzi qaytariladigan summadan kam — boshqa usulni tanlang")
    if method == "cash" and total > shift_totals(req.c, sh)["expectedCash"]:
        fail("Kassada qaytarish uchun yetarli naqd pul yo'q")
    number = next_number(req.c, req.shop["id"])
    who = wh.actor(req)
    pays = {k: (total if k == method else 0) for k in ("cash", "card", "qr", "debt")}
    rid = req.c.execute(
        """INSERT INTO pos_sales (shop_id, number, kind, ref_id, shift_id, user_id, user_name, client_id, subtotal, total, cost,
           cash, card, qr, debt, note, created_at) VALUES (?,?,'return',?,?,?,?,?,?,?,?,?,?,?,?,?,?)""",
        (req.shop["id"], number, sale["id"], sh["id"], req.user["id"], who, sale["client_id"], total, total, 0,
         pays["cash"], pays["card"], pays["qr"], pays["debt"], s(req.body.get("note"), 200), api.now())).lastrowid
    for ln, qty, part in picked:
        unit_cost = req.c.execute("SELECT cost FROM pos_items WHERE id=?", (ln["id"],)).fetchone()[0]
        cost += unit_cost * qty
        req.c.execute("""INSERT INTO pos_items (sale_id, item_id, variant_id, ref_item_id, title, variant, sku, qty, price, cost)
                         VALUES (?,?,?,?,?,?,?,?,?,?)""",
                      (rid, ln["itemId"], ln["variantId"], ln["id"], ln["title"], ln["variant"], ln["sku"], qty,
                       round(part / qty), unit_cost))
        try:
            line = wh.find_line(req.c, req.shop["id"], ln["itemId"], ln["variantId"])
            wh.change_stock(req.c, req.shop["id"], line, qty, "sale_return", ref=f"Qaytarish #{number} (chek #{sale['number']})", user=who)
        except Exception:   # the product was deleted since: the money still goes back
            pass
    req.c.execute("UPDATE pos_sales SET cost=? WHERE id=?", (cost, rid))
    return 201, sale_json(req.c, req.c.execute("SELECT * FROM pos_sales WHERE id=?", (rid,)).fetchone(), full=True)


# ================================================================ customers' debts (nasiya)
def client_debt(c, client_id):
    one = lambda q: c.execute(q, (client_id,)).fetchone()[0]
    given = one("SELECT COALESCE(SUM(debt), 0) FROM pos_sales WHERE client_id=? AND kind='sale'")
    written_off = one("SELECT COALESCE(SUM(debt), 0) FROM pos_sales WHERE client_id=? AND kind='return'")
    paid = one("SELECT COALESCE(SUM(amount), 0) FROM pos_cash WHERE client_id=? AND kind='debt'")
    return given - written_off - paid


def receivable(c, shop_id):
    return sum(max(0, client_debt(c, r[0])) for r in c.execute(
        "SELECT DISTINCT client_id FROM pos_sales WHERE shop_id=? AND client_id IS NOT NULL AND debt > 0", (shop_id,)))


@route("GET", r"/api/pos/debts", role="seller")
def debts(req):
    out = []
    for r in req.c.execute("""SELECT c.id, c.name, c.phone, MAX(s.created_at) AS last FROM pos_sales s
                              JOIN crm_clients c ON c.id = s.client_id WHERE s.shop_id=? AND s.debt > 0 AND s.kind='sale'
                              GROUP BY c.id""", (req.shop["id"],)):
        left = client_debt(req.c, r["id"])
        if left > 0:
            out.append({"clientId": r["id"], "name": r["name"], "phone": r["phone"], "debt": left, "lastAt": r["last"]})
    return sorted(out, key=lambda x: -x["debt"])


@route("GET", r"/api/pos/clients", role="seller")
def clients(req):
    """pick a customer for a sale: by name or phone, with their debt"""
    q = s(req.q("q"), 60).strip()
    rows = req.c.execute("""SELECT id, name, phone FROM crm_clients WHERE shop_id=? AND (name LIKE ? OR phone LIKE ?)
                            ORDER BY updated_at DESC LIMIT 20""", (req.shop["id"], f"%{q}%", f"%{q}%")).fetchall()
    return [{"id": r["id"], "name": r["name"], "phone": r["phone"], "debt": client_debt(req.c, r["id"])} for r in rows]


@route("GET", r"/api/pos/debts/(\d+)", role="seller")
def client_history(req, cid):
    cl = own_client(req, cid)
    sales = [sale_json(req.c, r) for r in req.c.execute(
        "SELECT * FROM pos_sales WHERE client_id=? AND shop_id=? ORDER BY id DESC LIMIT 100", (cl["id"], req.shop["id"]))]
    pays = [{"amount": r["amount"], "method": r["method"], "note": r["note"], "user": r["user_name"], "at": r["created_at"]}
            for r in req.c.execute("SELECT * FROM pos_cash WHERE client_id=? AND kind='debt' ORDER BY id DESC LIMIT 100", (cl["id"],))]
    return {"clientId": cl["id"], "name": cl["name"], "phone": cl["phone"], "debt": client_debt(req.c, cl["id"]),
            "sales": sales, "payments": pays}


@route("POST", r"/api/pos/debts/(\d+)/pay", role="seller")
def pay_debt(req, cid):
    sh = need_shift(req)
    cl = own_client(req, cid)
    left = client_debt(req.c, cl["id"])
    amt = wh.amount(req.body.get("amount"), "Summa", 1)
    if amt > left:
        fail(f"Mijozning qarzi {left:,} so'm".replace(",", " "))
    method = req.body.get("method") if req.body.get("method") in ("cash", "card", "qr") else "cash"
    req.c.execute("""INSERT INTO pos_cash (shop_id, shift_id, kind, amount, method, client_id, note, user_name, created_at)
                     VALUES (?,?,'debt',?,?,?,?,?,?)""",
                  (req.shop["id"], sh["id"], amt, method, cl["id"], s(req.body.get("note"), 200), wh.actor(req), api.now()))
    return client_history(req, cid)


init()
