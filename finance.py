"""Analytics and finance: revenue from the register (pos.py) and online sales (CRM deals / orders), cost of goods,
gross and net profit, expenses by category, payment methods, debts both ways, stock value, product ABC analysis,
dead stock, sales by employee and an Excel export.
"""
import json

import api
import db
import pos
import warehouse as wh
import xlsx
from web import FileResult, fail, route, s, to_int

SCHEMA = """
CREATE TABLE IF NOT EXISTS expenses (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    shop_id INTEGER NOT NULL REFERENCES shops(id) ON DELETE CASCADE,
    category TEXT NOT NULL,
    amount INTEGER NOT NULL,
    method TEXT NOT NULL DEFAULT 'cash',    -- cash | card | bank | register (from the open shift's drawer)
    note TEXT NOT NULL DEFAULT '',
    day TEXT NOT NULL,                      -- YYYY-MM-DD (Tashkent)
    shift_id INTEGER,
    user_name TEXT NOT NULL DEFAULT '',
    created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_expenses_shop ON expenses(shop_id, day);
"""
CATEGORIES = {"rent": "Ijara", "salary": "Oylik maosh", "ads": "Reklama", "delivery": "Yetkazib berish",
              "utilities": "Kommunal to'lovlar", "tax": "Soliq", "bank": "Bank va to'lov xizmatlari",
              "supplies": "Xo'jalik xarajatlari", "other": "Boshqa"}
EXP_METHODS = {"cash": "Naqd", "card": "Karta", "bank": "Bank o'tkazmasi", "register": "Kassadan"}


def init():
    c = db.connect()
    try:
        c.executescript(SCHEMA)
        c.commit()
    finally:
        c.close()


# ================================================================ expenses
def expense_json(r):
    return {"id": r["id"], "category": r["category"], "categoryLabel": CATEGORIES.get(r["category"], r["category"]),
            "amount": r["amount"], "method": r["method"], "note": r["note"], "day": r["day"], "user": r["user_name"],
            "at": r["created_at"]}


@route("GET", r"/api/finance/expenses", role="seller")
def list_expenses(req):
    _, _, d1, d2 = wh.day_bounds(req, 30)
    rows = req.c.execute("SELECT * FROM expenses WHERE shop_id=? AND day BETWEEN ? AND ? ORDER BY day DESC, id DESC LIMIT 500",
                         (req.shop["id"], d1.isoformat(), d2.isoformat())).fetchall()
    return {"list": [expense_json(r) for r in rows], "categories": CATEGORIES, "methods": EXP_METHODS}


@route("POST", r"/api/finance/expenses", role="seller")
def add_expense(req):
    d = req.body
    cat = d.get("category")
    if cat not in CATEGORIES:
        fail("Xarajat turini tanlang")
    amt = wh.amount(d.get("amount"), "Summa", 1)
    method = d.get("method") if d.get("method") in EXP_METHODS else "cash"
    day = s(d.get("day"), 10) or wh.local_day(api.now())
    try:
        wh.dt.date.fromisoformat(day)
    except ValueError:
        fail("Sana noto'g'ri")
    note = s(d.get("note"), 300)
    shift_id = None
    if method == "register":   # paid from the drawer: it also leaves the open shift's cash
        sh = pos.need_shift(req)
        if amt > pos.shift_totals(req.c, sh)["expectedCash"]:
            fail("Kassada buncha naqd pul yo'q")
        shift_id = sh["id"]
        req.c.execute("""INSERT INTO pos_cash (shop_id, shift_id, kind, amount, method, note, user_name, created_at)
                         VALUES (?,?,'out',?,'cash',?,?,?)""",
                      (req.shop["id"], sh["id"], amt, f"Xarajat: {CATEGORIES[cat]}" + (f" — {note}" if note else ""), wh.actor(req), api.now()))
    eid = req.c.execute("""INSERT INTO expenses (shop_id, category, amount, method, note, day, shift_id, user_name, created_at)
                           VALUES (?,?,?,?,?,?,?,?,?)""",
                        (req.shop["id"], cat, amt, method, note, day, shift_id, wh.actor(req), api.now())).lastrowid
    return 201, expense_json(req.c.execute("SELECT * FROM expenses WHERE id=?", (eid,)).fetchone())


@route("DELETE", r"/api/finance/expenses/(\d+)", role="seller")
def delete_expense(req, eid):
    r = req.c.execute("SELECT * FROM expenses WHERE id=? AND shop_id=?", (to_int(eid), req.shop["id"])).fetchone()
    if not r:
        fail("Xarajat topilmadi", 404)
    if r["shift_id"]:
        fail("Kassadan to'langan xarajatni o'chirib bo'lmaydi — u smena hisobotida bor")
    req.c.execute("DELETE FROM expenses WHERE id=?", (r["id"],))
    return {"ok": True}


# ================================================================ sales from all channels
def item_costs(c, shop_id):
    """unit cost of a product (no variant given): its own cost, or the average of its variants"""
    out = {}
    for r in c.execute("""SELECT i.id, i.cost, (SELECT AVG(v.cost) FROM item_variants v WHERE v.item_id=i.id AND v.cost > 0) AS vcost
                          FROM items i WHERE i.shop_id=?""", (shop_id,)):
        out[r["id"]] = round(r["vcost"]) if r["vcost"] else r["cost"]
    return out


def online_lines(c, shop_id, start, end):
    """sold online in the period: delivered orders (shop-checkout mode) or CRM deals marked «Sotildi»
    -> [(day, item_id, title, qty, revenue)] and the number of sales"""
    out, n = [], 0
    if api.CHECKOUT:
        for o in c.execute("SELECT id, updated_at FROM orders WHERE shop_id=? AND status='delivered' AND updated_at >= ? AND updated_at < ?",
                           (shop_id, start, end)):
            n += 1
            for it in c.execute("SELECT item_id, title, qty, price FROM order_items WHERE order_id=?", (o["id"],)):
                out.append((wh.local_day(o["updated_at"]), it["item_id"], it["title"], it["qty"], it["qty"] * it["price"]))
    else:
        for d in c.execute("SELECT id, items, total, closed_at FROM crm_deals WHERE shop_id=? AND stage='won' AND closed_at >= ? AND closed_at < ?",
                           (shop_id, start, end)):
            n += 1
            items = json.loads(d["items"] or "[]")
            subtotal = sum(max(1, to_int(x.get("qty")) or 1) * to_int(x.get("price")) for x in items)
            k = (d["total"] / subtotal) if subtotal else 1   # the deal total may differ from the lines (discount, delivery)
            for x in items:
                qty = max(1, to_int(x.get("qty")) or 1)
                out.append((wh.local_day(d["closed_at"]), to_int(x.get("itemId")) or None, s(x.get("title"), 120), qty,
                            round(qty * to_int(x.get("price")) * k)))
            if not items and d["total"]:
                out.append((wh.local_day(d["closed_at"]), None, "—", 1, d["total"]))
    return out, n


def pos_lines(c, shop_id, start, end):
    """register lines in the period, returns with a minus -> [(day, item_id, variant_id, title, qty, revenue, cost, user)].
    The check total is shared between its lines (the check discount on a sale, the refunded sum on a return)."""
    gross = {r[0]: r[1] for r in c.execute("""SELECT i.sale_id, COALESCE(SUM(i.qty * i.price - i.discount), 0) FROM pos_items i
                                              JOIN pos_sales s ON s.id = i.sale_id
                                              WHERE s.shop_id=? AND s.created_at >= ? AND s.created_at < ? GROUP BY i.sale_id""",
                                           (shop_id, start, end))}
    out = []
    for r in c.execute("""SELECT s.id AS sid, s.kind, s.created_at, s.user_name, s.subtotal, s.total, i.item_id, i.variant_id, i.title,
                                 i.variant, i.qty, i.price, i.discount AS ldisc, i.cost
                          FROM pos_items i JOIN pos_sales s ON s.id = i.sale_id
                          WHERE s.shop_id=? AND s.created_at >= ? AND s.created_at < ?""", (shop_id, start, end)):
        sign = -1 if r["kind"] == "return" else 1
        line = r["qty"] * r["price"] - r["ldisc"]
        base = gross.get(r["sid"], 0)
        if base:
            line = round(line * r["total"] / base)
        title = r["title"] + (f" ({r['variant']})" if r["variant"] else "")
        out.append((wh.local_day(r["created_at"]), r["item_id"], r["variant_id"], title, sign * r["qty"], sign * line,
                    sign * r["qty"] * r["cost"], r["user_name"]))
    return out


def report_data(c, shop_id, start, end, d1, d2):
    one = lambda q, *p: c.execute(q, p).fetchone()
    sale = one("""SELECT COUNT(*), COALESCE(SUM(total), 0), COALESCE(SUM(cost), 0), COALESCE(SUM(cash), 0), COALESCE(SUM(card), 0),
                         COALESCE(SUM(qr), 0), COALESCE(SUM(debt), 0), COALESCE(SUM(discount), 0)
                  FROM pos_sales WHERE shop_id=? AND kind='sale' AND created_at >= ? AND created_at < ?""", shop_id, start, end)
    ret = one("""SELECT COUNT(*), COALESCE(SUM(total), 0), COALESCE(SUM(cost), 0), COALESCE(SUM(cash), 0), COALESCE(SUM(card), 0),
                        COALESCE(SUM(qr), 0), COALESCE(SUM(debt), 0)
                 FROM pos_sales WHERE shop_id=? AND kind='return' AND created_at >= ? AND created_at < ?""", shop_id, start, end)
    costs = item_costs(c, shop_id)
    online, online_n = online_lines(c, shop_id, start, end)
    online_rev = sum(x[4] for x in online)
    online_cost = sum(x[3] * costs.get(x[1], 0) for x in online if x[1])
    pos_rev, pos_cost = sale[1] - ret[1], sale[2] - ret[2]
    revenue, cogs = pos_rev + online_rev, pos_cost + online_cost
    exp_rows = c.execute("SELECT category, COALESCE(SUM(amount), 0) AS n FROM expenses WHERE shop_id=? AND day BETWEEN ? AND ? GROUP BY category",
                         (shop_id, d1.isoformat(), d2.isoformat())).fetchall()
    expenses = sum(r["n"] for r in exp_rows)
    writeoff = one("""SELECT COALESCE(SUM(-m.qty * m.cost), 0) FROM stock_moves m WHERE m.shop_id=? AND m.kind='writeoff'
                      AND m.created_at >= ? AND m.created_at < ?""", shop_id, start, end)[0]
    count_diff = one("""SELECT COALESCE(SUM(m.qty * m.cost), 0) FROM stock_moves m WHERE m.shop_id=? AND m.kind='count'
                        AND m.created_at >= ? AND m.created_at < ?""", shop_id, start, end)[0]
    losses = writeoff - count_diff          # shortages found by a stock count are a loss, surpluses reduce it
    gross = revenue - cogs
    net = gross - expenses - losses
    # by day
    days = {}
    d = d1
    while d <= d2:
        days[d.isoformat()] = {"day": d.isoformat(), "revenue": 0, "profit": 0, "expenses": 0}
        d += wh.dt.timedelta(days=1)
    for r in c.execute("""SELECT kind, created_at, total, cost FROM pos_sales WHERE shop_id=? AND created_at >= ? AND created_at < ?""",
                       (shop_id, start, end)):
        x = days.get(wh.local_day(r["created_at"]))
        if x:
            sign = -1 if r["kind"] == "return" else 1
            x["revenue"] += sign * r["total"]
            x["profit"] += sign * (r["total"] - r["cost"])
    for day, iid, _, qty, rev in online:
        x = days.get(day)
        if x:
            x["revenue"] += rev
            x["profit"] += rev - (qty * costs.get(iid, 0) if iid else 0)
    for r in c.execute("SELECT day, COALESCE(SUM(amount), 0) AS n FROM expenses WHERE shop_id=? AND day BETWEEN ? AND ? GROUP BY day",
                       (shop_id, d1.isoformat(), d2.isoformat())):
        if r["day"] in days:
            days[r["day"]]["expenses"] = r["n"]
    stock = [x for x in wh.line_rows(c, shop_id) if x["stock"] > 0]
    checks = sale[0]
    return {
        "from": d1.isoformat(), "to": d2.isoformat(),
        "revenue": revenue, "posRevenue": pos_rev, "onlineRevenue": online_rev, "onlineSales": online_n,
        "checks": checks, "avgCheck": sale[1] // checks if checks else 0, "discounts": sale[7],
        "returns": ret[0], "returnTotal": ret[1],
        "cogs": cogs, "gross": gross, "margin": round(gross * 100 / revenue, 1) if revenue else None,
        "expenses": expenses, "losses": losses, "net": net,
        "expenseByCat": sorted([{"key": r["category"], "label": CATEGORIES.get(r["category"], r["category"]), "n": r["n"]}
                                for r in exp_rows], key=lambda x: -x["n"]),
        "payments": {"cash": sale[3] - ret[3], "card": sale[4] - ret[4], "qr": sale[5] - ret[5], "debt": sale[6] - ret[6],
                     "online": online_rev},
        "series": list(days.values()),
        "receivable": pos.receivable(c, shop_id), "payable": wh.payable(c, shop_id),
        "stock": {"units": sum(x["stock"] for x in stock), "cost": sum(x["stock"] * x["cost"] for x in stock),
                  "retail": sum(x["stock"] * x["price"] for x in stock),
                  "noCost": sum(1 for x in stock if not x["cost"])},
    }


@route("GET", r"/api/finance/report", role="seller")
def report(req):
    start, end, d1, d2 = wh.day_bounds(req, 30)
    return report_data(req.c, req.shop["id"], start, end, d1, d2)


# ================================================================ products: ABC, profit, dead stock
def product_rows(c, shop_id, start, end):
    costs = item_costs(c, shop_id)
    names = {r[0]: r[1] for r in c.execute("SELECT id, title FROM items WHERE shop_id=?", (shop_id,))}
    agg = {}   # one row per product (its variants together), or per title for lines without a product
    for day, iid, vid, title, qty, rev, cost, _ in pos_lines(c, shop_id, start, end):
        x = agg.setdefault(("p", iid) if iid else ("t", title), {"itemId": iid, "title": names.get(iid, title), "qty": 0, "revenue": 0, "cost": 0})
        x["qty"] += qty
        x["revenue"] += rev
        x["cost"] += cost
    online, _ = online_lines(c, shop_id, start, end)
    for day, iid, title, qty, rev in online:
        x = agg.setdefault(("p", iid) if iid else ("t", title), {"itemId": iid, "title": names.get(iid, title), "qty": 0, "revenue": 0, "cost": 0})
        x["qty"] += qty
        x["revenue"] += rev
        x["cost"] += qty * costs.get(iid, 0) if iid else 0
    rows = [x for x in agg.values() if x["qty"] or x["revenue"]]
    for x in rows:
        x["profit"] = x["revenue"] - x["cost"]
        x["margin"] = round(x["profit"] * 100 / x["revenue"], 1) if x["revenue"] > 0 else None
    rows.sort(key=lambda x: -x["revenue"])
    total, run = sum(max(0, x["revenue"]) for x in rows), 0
    for x in rows:   # ABC: A — the first 80% of revenue, B — the next 15%, C — the rest
        run += max(0, x["revenue"])
        share = run / total if total else 1
        x["abc"] = "A" if share <= 0.8 or x is rows[0] else ("B" if share <= 0.95 else "C")
    return rows


@route("GET", r"/api/finance/products", role="seller")
def products(req):
    start, end, d1, d2 = wh.day_bounds(req, 30)
    rows = product_rows(req.c, req.shop["id"], start, end)
    sold_ids = {x["itemId"] for x in rows if x["itemId"] and x["qty"] > 0}
    dead = [x for x in wh.line_rows(req.c, req.shop["id"]) if x["stock"] > 0 and x["itemId"] not in sold_ids]
    for x in dead:
        last = req.c.execute("""SELECT MAX(m.created_at) FROM stock_moves m WHERE m.item_id=? AND m.kind IN ('sale', 'online')""",
                             (x["itemId"],)).fetchone()[0]
        x["lastSale"] = last
        x["value"] = x["stock"] * x["cost"]
    dead.sort(key=lambda x: -(x["value"] or x["stock"] * x["price"]))
    abc = {k: {"n": 0, "revenue": 0} for k in "ABC"}
    for x in rows:
        abc[x["abc"]]["n"] += 1
        abc[x["abc"]]["revenue"] += x["revenue"]
    return {"from": d1.isoformat(), "to": d2.isoformat(), "rows": rows[:300], "abc": abc, "dead": dead[:200]}


@route("GET", r"/api/finance/staff", role="seller")
def staff(req):
    start, end, d1, d2 = wh.day_bounds(req, 30)
    out = {}
    for r in req.c.execute("""SELECT user_name, kind, total, cost FROM pos_sales WHERE shop_id=? AND created_at >= ? AND created_at < ?""",
                           (req.shop["id"], start, end)):
        x = out.setdefault(r["user_name"] or "—", {"name": r["user_name"] or "—", "checks": 0, "returns": 0, "revenue": 0, "profit": 0})
        sign = -1 if r["kind"] == "return" else 1
        x["checks" if sign > 0 else "returns"] += 1
        x["revenue"] += sign * r["total"]
        x["profit"] += sign * (r["total"] - r["cost"])
    rows = sorted(out.values(), key=lambda x: -x["revenue"])
    for x in rows:
        x["avgCheck"] = x["revenue"] // x["checks"] if x["checks"] else 0
    return {"from": d1.isoformat(), "to": d2.isoformat(), "rows": rows}


@route("GET", r"/api/finance/export", role="seller")
def export(req):
    start, end, d1, d2 = wh.day_bounds(req, 30)
    sid, c = req.shop["id"], req.c
    r = report_data(c, sid, start, end, d1, d2)
    summary = xlsx.Sheet("Umumiy", [["Ko'rsatkich", "Summa (so'm)"],
                                    ["Tushum", r["revenue"]], ["  shundan kassa", r["posRevenue"]], ["  shundan onlayn", r["onlineRevenue"]],
                                    ["Tovar tannarxi", r["cogs"]], ["Yalpi foyda", r["gross"]], ["Xarajatlar", r["expenses"]],
                                    ["Yo'qotishlar (hisobdan chiqarish, kamomad)", r["losses"]], ["Sof foyda", r["net"]],
                                    ["Cheklar soni", r["checks"]], ["O'rtacha chek", r["avgCheck"]],
                                    ["Mijozlar qarzi", r["receivable"]], ["Yetkazib beruvchilarga qarz", r["payable"]],
                                    ["Ombor qiymati (tannarxda)", r["stock"]["cost"]]], [44, 18])
    days = xlsx.Sheet("Kunlar", [["Sana", "Tushum", "Yalpi foyda", "Xarajat"]] +
                      [[x["day"], x["revenue"], x["profit"], x["expenses"]] for x in r["series"]], [14, 16, 16, 16])
    sales = xlsx.Sheet("Cheklar", [["Chek", "Turi", "Sana", "Kassir", "Mijoz", "Summa", "Chegirma", "Naqd", "Karta", "QR", "Nasiya", "Tannarx"]] +
                       [[x["number"], "Qaytarish" if x["kind"] == "return" else "Savdo", api_dt(x["created_at"]), x["user_name"],
                         x["cname"] or "", x["total"], x["discount"], x["cash"], x["card"], x["qr"], x["debt"], x["cost"]]
                        for x in c.execute("""SELECT s.*, cl.name AS cname FROM pos_sales s LEFT JOIN crm_clients cl ON cl.id = s.client_id
                                              WHERE s.shop_id=? AND s.created_at >= ? AND s.created_at < ? ORDER BY s.id""", (sid, start, end))],
                       [8, 11, 17, 16, 20, 14, 12, 12, 12, 12, 12, 14])
    prods = xlsx.Sheet("Mahsulotlar", [["Mahsulot", "Soni", "Tushum", "Tannarx", "Foyda", "Marja %", "ABC"]] +
                       [[x["title"], x["qty"], x["revenue"], x["cost"], x["profit"], x["margin"] if x["margin"] is not None else "", x["abc"]]
                        for x in product_rows(c, sid, start, end)], [40, 8, 14, 14, 14, 9, 6])
    exp = xlsx.Sheet("Xarajatlar", [["Sana", "Turi", "Summa", "Usul", "Izoh", "Kim"]] +
                     [[x["day"], CATEGORIES.get(x["category"], x["category"]), x["amount"], EXP_METHODS.get(x["method"], x["method"]),
                       x["note"], x["user_name"]]
                      for x in c.execute("SELECT * FROM expenses WHERE shop_id=? AND day BETWEEN ? AND ? ORDER BY day",
                                         (sid, d1.isoformat(), d2.isoformat()))], [12, 24, 14, 14, 40, 16])
    data = xlsx.write_xlsx([summary, days, sales, prods, exp])
    return FileResult(data, f"moliya_{d1.isoformat()}_{d2.isoformat()}.xlsx",
                      "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet")


def api_dt(t):
    return wh.dt.datetime.fromtimestamp(t, wh.TZ).strftime("%d.%m.%Y %H:%M")


init()
