# myshop.uz

Qisqa videolar orqali xarid platformasi (O'zbekiston uchun).
Instagram Reels / YouTube Shorts videolariga mahsulotlar biriktiriladi: myshop.uz ichidagi do'kon mahsulotlari
(savat va buyurtma bilan) yoki tashqi havolalar (Uzum Market, Instagram, Telegram, sayt).

Faqat **Python 3.10+** kerak — qo'shimcha kutubxona o'rnatilmaydi. Ma'lumotlar bazasi: SQLite (`myshop.db`).

## Ishga tushirish

```powershell
py server.py --dev
```

`--dev` — lokal sinov rejimi: Google/Telegram sozlanmagan bo'lsa ham pochta bilan parolsiz kirish mumkin.
**Internetga chiqarilgan serverda `--dev` ishlatmang** — unda har kim istalgan pochta nomidan kira oladi.

Brauzerda: http://localhost:8000

## Tillar

Sayt **o'zbek, rus va ingliz** tillarida ishlaydi — tepadagi til tugmasi (O'Z / RU / EN) orqali tanlanadi,
tanlov brauzerda saqlanadi.
Interfeys matnlari o'zbek tilida yoziladi; tarjimalar lug'atlarda:
- rus tili — `static/js/i18n.js` (`RU`, o'zgaruvchan matnlar uchun `RU_PATTERNS`);
- ingliz tili — `static/js/i18n-en.js` (`EN`, `EN_PATTERNS`).

Yangi matn qo'shsangiz, ikkala lug'atga ham tarjimasini qo'shing (aks holda o'zbekcha qoladi).
Foydalanuvchilar kiritgan matnlar (video nomi, mahsulot nomi va h.k.) tarjima qilinmaydi.

## Rollar

| Rol | Imkoniyatlar |
|---|---|
| **Foydalanuvchi** | Video ko'rish, like/saqlash, izoh, do'konga obuna, savat, buyurtma berish, «Buyurtmalarim» (status va tarix, yangi buyurtmani bekor qilish) |
| **Sotuvchi** | «Do'kon ochish» tugmasi orqali avtomatik bo'ladi. Kabinet: mahsulotlar (rasm yuklash, narx, eski narx, ombor), videolar, buyurtmalar (xaridor ismi, telefoni, viloyat/manzil, yetkazish sanasi va vaqti, izoh), statusni o'zgartirish, do'kon sozlamalari, statistika |
| **Admin** | Statistika, foydalanuvchilar (rolni o'zgartirish, bloklash), do'konlar (bloklash), barcha buyurtmalar, videolarni o'chirish |

Buyurtma statuslari: **Yangi → Tasdiqlandi → Yetkazilmoqda → Yetkazildi** (yoki **Bekor qilindi**).
Bekor qilinganda mahsulot soni omborga qaytadi. To'lov — qabul qilganda (naqd/karta).

### Birinchi admin

1. `ADMIN_EMAILS=siz@gmail.com` (yoki `ADMIN_TG_IDS=123456789`) bilan serverni ishga tushiring va shu hisob bilan kiring — avtomatik admin bo'lasiz.
2. Yoki saytga bir marta kirgandan keyin: `py server.py make-admin siz@gmail.com`

## Kirish (registratsiya): Telegram va Gmail

### Telegram
1. Telegram'da **@BotFather** → `/newbot` → token oling.
2. `/setdomain` → botni tanlang → `myshop.uz` (Telegram login faqat haqiqiy domenda ishlaydi, `localhost` da emas).
3. Muhit o'zgaruvchilari: `TELEGRAM_BOT_TOKEN=...` va `TELEGRAM_BOT_USERNAME=myshopuz_bot`.

Bot tokeni berilsa, **sotuvchiga yangi buyurtma haqida**, xaridorga esa **status o'zgarganda** Telegram xabari boradi
(Telegram orqali kirgan foydalanuvchilarga).

### Google (Gmail)
1. https://console.cloud.google.com → APIs & Services → Credentials → **OAuth client ID** → *Web application*.
2. *Authorized JavaScript origins*: `https://myshop.uz` (sinov uchun `http://localhost:8000` ham qo'shing).
3. `GOOGLE_CLIENT_ID=xxxx.apps.googleusercontent.com`

## Sozlamalar (muhit o'zgaruvchilari)

| O'zgaruvchi | Vazifasi | Standart |
|---|---|---|
| `PORT` | Server porti | `8000` |
| `DB_PATH` | SQLite fayli | `myshop.db` |
| `UPLOAD_DIR` | Yuklangan rasmlar papkasi | `uploads/` |
| `GOOGLE_CLIENT_ID` | Google bilan kirish | — |
| `TELEGRAM_BOT_TOKEN`, `TELEGRAM_BOT_USERNAME` | Telegram bilan kirish va xabarnomalar | — |
| `ADMIN_EMAILS`, `ADMIN_TG_IDS` | Vergul bilan: kirganda admin bo'ladiganlar | — |
| `COOKIE_SECURE` | `1` — HTTPS da ishlaganda | — |

PowerShell'da misol:

```powershell
$env:GOOGLE_CLIENT_ID="xxxx.apps.googleusercontent.com"; $env:ADMIN_EMAILS="siz@gmail.com"; py server.py
```

## Fayllar

- `server.py` — HTTP server, marshrutlash, statik fayllar, `make-admin` buyrug'i
- `db.py` — sxema va migratsiyalar (eski bazalar avtomatik yangilanadi)
- `auth.py` — Telegram/Google tekshiruvi, sessiyalar, Telegram xabarnomalari
- `api.py` — barcha API: videolar, do'konlar, mahsulotlar, buyurtmalar, admin
- `static/js/` — `i18n.js`, `i18n-en.js` (tillar), `core.js` (umumiy), `feed.js` (lenta), `shop.js` (do'kon, savat, buyurtma), `seller.js` (kabinet), `admin.js`

## Serverga joylash (myshop.uz)

1. VPS (Ubuntu) ga fayllarni ko'chiring, `python3 server.py` ni systemd xizmati qilib ishga tushiring (muhit o'zgaruvchilari bilan, `--dev` siz).
2. Oldiga Nginx qo'ying (`proxy_pass http://127.0.0.1:8000;`, `client_max_body_size 6m;`), Let's Encrypt bilan HTTPS ulang, `COOKIE_SECURE=1`.
3. `myshop.uz` domenining A-yozuvini server IP manziliga yo'naltiring.
4. `myshop.db` va `uploads/` papkasining zaxira nusxasini muntazam oling.
