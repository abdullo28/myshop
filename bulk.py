"""Sotuvchi uchun Excel orqali ommaviy amallar:
  * narxlarni yangilash: fayl yuklab olinadi -> narxlar o'zgartiriladi -> fayl qaytarib yuklanadi
  * mahsulotlarni fayldan yaratish: shablon -> to'ldiriladi -> yuklanadi
"""

import itertools
import json
import re
from collections import OrderedDict

import api
import xlsx
from web import FileResult, HttpError, fail, money, route, s

XLSX_TYPE = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
MAX_IMPORT_ITEMS = 300


def read_upload(req):
    if not req.raw:
        fail("Faylni tanlang")
    try:
        return xlsx.read_xlsx(req.raw)
    except (ValueError, KeyError, IndexError):
        fail("Fayl o'qilmadi. Excel (.xlsx) formatidagi faylni yuklang")
    except Exception:  # broken XML etc.
        fail("Fayl o'qilmadi. Excel (.xlsx) formatidagi faylni yuklang")


def sheet_rows(book, name, header):
    """rows of the named sheet (or the first one) after checking the header row"""
    rows = book.get(name) or next(iter(book.values()), [])
    head = [str(x).replace("*", "").strip().lower() for x in (rows[0] if rows else [])]
    want = [h.replace("*", "").strip().lower() for h in header]
    if head[:len(want)] != want:
        fail("Fayl ustunlari shablonga mos emas. Shablonni qayta yuklab oling va ustunlarni o'zgartirmang")
    return [(i + 1, r + [""] * (len(header) - len(r))) for i, r in enumerate(rows[1:], 1) if any(str(x).strip() for x in r)]


def money_cell(v, label):
    try:
        return money(str(v).replace(",", "").replace("so'm", "").replace("сум", ""))
    except ValueError:
        raise HttpError(400, f"«{label}» faqat raqam bo'lishi kerak")


def int_cell(v):
    try:
        return int(float(str(v).replace(" ", "") or "x"))
    except ValueError:
        return None


def report(errors, **ok):
    if errors:
        return {"ok": False, "errors": errors[:100], "more": max(0, len(errors) - 100)}
    return {"ok": True, **ok}


# ================================================================ prices
PRICE_HEADER = ["Mahsulot ID", "Variant ID", "SKU", "Nomi", "Variant", "Narx, so'm *", "Eski narx, so'm"]


@route("GET", r"/api/seller/prices\.xlsx", role="seller")
def prices_file(req):
    rows = [PRICE_HEADER]
    for it in req.c.execute("SELECT * FROM items WHERE shop_id=? ORDER BY id", (req.shop["id"],)).fetchall():
        variants = req.c.execute("SELECT * FROM item_variants WHERE item_id=? ORDER BY id", (it["id"],)).fetchall()
        if json.loads(it["options"] or "[]") and variants:
            for v in variants:
                rows.append([it["id"], v["id"], v["sku"], it["title"], v["vkey"].replace("|", ", "),
                             v["price"], v["old_price"]])
        else:
            rows.append([it["id"], None, it["sku"], it["title"], None, it["price"], it["old_price"]])
    guide = [["Narxlarni yangilash — yo'riqnoma"], [""],
             ["1. «Narxlar» varag'ida har bir qator — bitta SKU (mahsulot yoki uning varianti)."],
             ["2. Faqat «Narx» va «Eski narx» ustunlarini o'zgartiring. Qolgan ustunlarga tegmang."],
             ["3. Narxni bo'sh qoldirmang. Eski narx (chegirmadan oldingi) bo'sh bo'lishi mumkin, lekin to'ldirilsa narxdan katta bo'lsin."],
             ["4. Faylni saqlang va «Narxlarni yangilash» oynasida qayta yuklang. O'zgargan narxlar darhol saytda yangilanadi."],
             ["5. Biror qatorda xato bo'lsa, hech qaysi narx o'zgarmaydi — xatolar ro'yxati ko'rsatiladi."]]
    book = xlsx.write_xlsx([
        xlsx.Sheet("Narxlar", rows, widths=(13, 11, 24, 44, 22, 16, 18),
                   styles={0: xlsx.MUTED, 1: xlsx.MUTED, 2: xlsx.MUTED, 3: xlsx.MUTED, 4: xlsx.MUTED}),
        xlsx.Sheet("Yo'riqnoma", guide, widths=(110,), header=False, styles={(0, 0): xlsx.HEADER}, freeze=False)])
    return FileResult(book, f"narxlar-{req.shop['slug']}.xlsx", XLSX_TYPE)


@route("POST", r"/api/seller/prices", role="seller", raw=True)
def prices_upload(req):
    rows = sheet_rows(read_upload(req), "Narxlar", PRICE_HEADER)
    if not rows:
        fail("Faylda narxlar topilmadi")
    items = {r["id"]: r for r in req.c.execute("SELECT * FROM items WHERE shop_id=?", (req.shop["id"],))}
    variants = {r["id"]: r for r in req.c.execute(
        """SELECT iv.* FROM item_variants iv JOIN items i ON i.id = iv.item_id WHERE i.shop_id=?""", (req.shop["id"],))}
    errors, item_upd, var_upd = [], {}, {}
    for n, r in rows:
        try:
            iid, vid = int_cell(r[0]), int_cell(r[1]) if str(r[1]).strip() else 0
            it = items.get(iid)
            if not it:
                raise HttpError(400, "mahsulot topilmadi (Mahsulot ID o'zgartirilgan bo'lishi mumkin)")
            price = money_cell(r[5], "Narx")
            if not price:
                raise HttpError(400, "narx bo'sh")
            old = money_cell(r[6], "Eski narx")
            if old is not None and old <= price:
                raise HttpError(400, f"eski narx ({old}) narxdan ({price}) katta bo'lishi kerak")
            if vid:
                v = variants.get(vid)
                if not v or v["item_id"] != iid:
                    raise HttpError(400, "variant topilmadi (Variant ID o'zgartirilgan bo'lishi mumkin)")
                var_upd[vid] = (price, old)
            else:
                if json.loads(it["options"] or "[]"):
                    raise HttpError(400, "bu mahsulotning variantlari bor — narx har bir variant qatorida beriladi")
                item_upd[iid] = (price, old)
        except HttpError as e:
            errors.append(f"{n + 1}-qator: {e.message}")
    if errors:
        return report(errors)
    changed = 0
    for iid, (price, old) in item_upd.items():
        if (items[iid]["price"], items[iid]["old_price"]) != (price, old):
            req.c.execute("UPDATE items SET price=?, old_price=?, updated_at=? WHERE id=?", (price, old, api.now(), iid))
            changed += 1
    touched = set()
    for vid, (price, old) in var_upd.items():
        v = variants[vid]
        if (v["price"], v["old_price"]) != (price, old):
            req.c.execute("UPDATE item_variants SET price=?, old_price=? WHERE id=?", (price, old, vid))
            touched.add(v["item_id"])
            changed += 1
    for iid in touched:  # the item shows the price of its cheapest variant
        vs = req.c.execute("SELECT * FROM item_variants WHERE item_id=?", (iid,)).fetchall()
        live = [v for v in vs if v["active"]] or vs
        cheapest = min(live, key=lambda v: v["price"])
        req.c.execute("UPDATE items SET price=?, old_price=?, updated_at=? WHERE id=?",
                      (cheapest["price"], cheapest["old_price"], api.now(), iid))
    return report([], updated=changed, rows=len(rows))


# ================================================================ create from file
ITEM_HEADER = ["Guruh kodi", "Nomi (o'zbekcha) *", "Nomi (ruscha) *", "SKU", "Rang (o'zbekcha)", "Rang (ruscha)",
               "O'lcham", "Narx, so'm *", "Eski narx, so'm", "Omborda, dona *", "Tavsif (o'zbekcha)",
               "Tavsif (ruscha)", "Rasmlar (havolalar)"]
G, TITLE, TITLE_RU, SKU, COLOR, COLOR_RU, SIZE, PRICE, OLD, STOCK, DESC, DESC_RU, IMAGES = range(13)


@route("GET", r"/api/seller/items-template\.xlsx", role="seller")
def items_template(req):
    guide = [
        ["Mahsulotlarni fayldan yaratish — yo'riqnoma"], [""],
        ["• «Mahsulotlar» varag'ida har bir qator — bitta SKU. Ustunlar nomi va tartibini o'zgartirmang."],
        ["• * belgili ustunlar majburiy: Nomi (o'zbekcha), Nomi (ruscha), Narx, Omborda."],
        ["• Oddiy mahsulot: «Guruh kodi», «Rang» va «O'lcham» bo'sh qoladi — bitta qator = bitta mahsulot."],
        ["• Variantli mahsulot (rang / o'lcham): uning barcha qatorlariga bir xil «Guruh kodi» yozing (masalan KOYLAK1)."],
        ["   Har bir qator — bitta variant: Rang va/yoki O'lcham, o'z narxi, ombordagi soni va SKU si."],
        ["   Nomi, tavsifi va rasmlari guruhning birinchi qatoridan olinadi (keyingi qatorlarda bo'sh qoldirsa bo'ladi)."],
        ["• Eski narx — chegirmadan oldingi narx. To'ldirilsa, narxdan katta bo'lsin."],
        ["• SKU bo'sh bo'lsa, avtomatik beriladi. To'ldirilsa — lotin harflari, raqamlar va - _ . / belgilari."],
        ["• Rasmlar: internetdagi rasm havolalari (https://...), bir nechtasi bo'lsa vergul yoki yangi qator bilan ajrating, 8 tagacha."],
        ["   Rasmni keyin mahsulotni tahrirlash sahifasida ham qo'shish mumkin."],
        ["• Faylni saqlang va «Fayldan yuklash» oynasida yuklang. Biror qatorda xato bo'lsa, hech narsa yaratilmaydi — xatolar ro'yxati ko'rsatiladi."],
        [""], ["Namuna:"],
        ITEM_HEADER,
        ["", "Qishki shapka", "Зимняя шапка", "SHAPKA-01", "", "", "", 89000, 120000, 25, "Jun aralash, issiq", "Шерсть, тёплая", "https://example.com/shapka.jpg"],
        ["KOYLAK1", "Paxta ko'ylak", "Хлопковая рубашка", "", "Oq", "Белый", "M", 150000, "", 10, "100% paxta", "100% хлопок", "https://example.com/k1.jpg, https://example.com/k2.jpg"],
        ["KOYLAK1", "", "", "", "Oq", "Белый", "L", 150000, "", 8, "", "", ""],
        ["KOYLAK1", "", "", "", "Qora", "Чёрный", "M", 160000, 190000, 5, "", "", ""],
    ]
    styles = {(0, 0): xlsx.HEADER}
    for c in range(len(ITEM_HEADER)):
        styles[(14, c)] = xlsx.HEADER
    book = xlsx.write_xlsx([
        xlsx.Sheet("Mahsulotlar", [ITEM_HEADER], widths=(14, 30, 30, 16, 16, 16, 11, 14, 15, 15, 36, 36, 50)),
        xlsx.Sheet("Yo'riqnoma", guide, widths=(16, 22, 22, 13, 14, 14, 10, 12, 12, 13, 22, 22, 50),
                   header=False, styles=styles, freeze=False)])
    return FileResult(book, "mahsulotlar-shablon.xlsx", XLSX_TYPE)


def split_images(v):
    return [u for u in re.split(r"[\s,;]+", str(v or "")) if u][:8]


@route("POST", r"/api/seller/items-import", role="seller", raw=True)
def items_import(req):
    rows = sheet_rows(read_upload(req), "Mahsulotlar", ITEM_HEADER)
    if not rows:
        fail("Faylda mahsulotlar topilmadi")
    groups = OrderedDict()
    for n, r in rows:
        code = s(r[G], 60).upper()
        groups.setdefault(("g", code) if code else ("r", n), []).append((n, [s(x, 3000) for x in r]))
    if len(groups) > MAX_IMPORT_ITEMS:
        fail(f"Bir faylda ko'pi bilan {MAX_IMPORT_ITEMS} ta mahsulot bo'lishi mumkin")

    taken = {r[0] for r in req.c.execute("SELECT sku FROM items WHERE shop_id=? AND sku<>''", (req.shop["id"],))}
    taken |= {r[0] for r in req.c.execute(
        "SELECT iv.sku FROM item_variants iv JOIN items i ON i.id = iv.item_id WHERE i.shop_id=?", (req.shop["id"],))}
    file_skus, errors, ready = {}, [], []
    for key, grp in groups.items():
        lines = [n + 1 for n, _ in grp]
        where = f"{lines[0]}-qator" if len(lines) == 1 else f"{lines[0]}–{lines[-1]}-qatorlar («{key[1]}»)"
        try:
            first = lambda col: next((r[col] for _, r in grp if r[col]), "")
            has_color, has_size = any(r[COLOR] for _, r in grp), any(r[SIZE] for _, r in grp)
            if has_color and not all(r[COLOR] for _, r in grp):
                raise HttpError(400, "guruhning hamma qatorlarida «Rang» to'ldirilsin")
            if has_size and not all(r[SIZE] for _, r in grp):
                raise HttpError(400, "guruhning hamma qatorlarida «O'lcham» to'ldirilsin")
            d = {"title": first(TITLE), "titleRu": first(TITLE_RU), "description": first(DESC),
                 "descriptionRu": first(DESC_RU), "images": split_images(first(IMAGES)), "active": True}
            skus = []
            if has_color or has_size:
                options = []
                if has_color:
                    vals = OrderedDict()
                    for _, r in grp:
                        vals.setdefault(r[COLOR].lower(), {"uz": r[COLOR], "ru": r[COLOR_RU] or r[COLOR]})
                    options.append({"name": {"uz": "Rang", "ru": "Цвет"}, "preset": "color", "values": list(vals.values())})
                if has_size:
                    vals = OrderedDict()
                    for _, r in grp:
                        vals.setdefault(r[SIZE].lower(), {"uz": r[SIZE], "ru": r[SIZE]})
                    options.append({"name": {"uz": "O'lcham", "ru": "Размер"}, "preset": "size", "values": list(vals.values())})
                given, prices = {}, []
                for n, r in grp:
                    combo = ([options[0]["values"][[v["uz"].lower() for v in options[0]["values"]].index(r[COLOR].lower())]["uz"]] if has_color else []) \
                        + ([options[-1]["values"][[v["uz"].lower() for v in options[-1]["values"]].index(r[SIZE].lower())]["uz"]] if has_size else [])
                    k = "|".join(combo)
                    if k in given:
                        raise HttpError(400, f"«{', '.join(combo)}» varianti ikki marta yozilgan ({n + 1}-qator)")
                    price = money_cell(r[PRICE], "Narx")
                    prices.append(price or 0)
                    given[k] = {"values": combo, "sku": r[SKU], "price": price, "oldPrice": money_cell(r[OLD], "Eski narx"),
                                "stock": r[STOCK] if r[STOCK] != "" else -1, "active": True}
                    if r[SKU]:
                        skus.append(api.clean_sku(r[SKU], 60))
                # combinations that are not in the file: hidden, out of stock
                for combo in itertools.product(*[[v["uz"] for v in o["values"]] for o in options]):
                    if "|".join(combo) not in given:
                        given["|".join(combo)] = {"values": list(combo), "price": min(p for p in prices if p) if any(prices) else 0,
                                                  "stock": 0, "active": False}
                d.update(options=options, variants=list(given.values()))
            else:
                if len(grp) > 1:
                    raise HttpError(400, "bir guruhdagi qatorlar «Rang» yoki «O'lcham» bilan farqlanishi kerak")
                r = grp[0][1]
                d.update(price=money_cell(r[PRICE], "Narx"), oldPrice=money_cell(r[OLD], "Eski narx"),
                         stock=r[STOCK] if r[STOCK] != "" else -1, sku=r[SKU])
                if r[SKU]:
                    skus.append(api.clean_sku(r[SKU]))
            v = api.validate_item(d)
            for sku in skus:
                if sku in taken:
                    raise HttpError(400, f"«{sku}» SKU do'koningizda allaqachon bor")
                if sku in file_skus:
                    raise HttpError(400, f"«{sku}» SKU faylda takrorlangan ({file_skus[sku]} bilan)")
                file_skus[sku] = where
            ready.append(v)
        except HttpError as e:
            errors.append(f"{where}: {e.message}")
    if errors:
        return report(errors)
    for v in ready:
        api.insert_item(req, v, strict=False)
    return report([], created=len(ready), rows=len(rows))
