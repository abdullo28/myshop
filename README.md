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
| **Moderator** | Admin paneli (moderator paneli): statistika, foydalanuvchilarni bloklash (admin va moderatorlardan tashqari), do'konlar, videolarni tahrirlash / yashirish / o'chirish, shikoyatlar. Rollarni, buyurtmalarni va «Tizim»ni ko'rmaydi |
| **Admin** | Hammasi: rollarni berish (moderator ham), buyurtmalar, «Tizim» — API kalitlarini kiritish va holat |

Admin panelda foydalanuvchilar, do'konlar va videolar ro'yxatida bir nechtasini belgilab, birdaniga amal
bajarish mumkin (bloklash, rol berish, faollashtirish, yashirish, kategoriya berish, o'chirish).

**Amallar jurnali** (Admin panel → Jurnal, faqat admin): har bir boshqaruv amali — kim, qachon, kimni yoki
nimani, sabab va nima o'zgargani (eski → yangi). Yozuvlarni o'chirib bo'lmaydi; API kalitlarining faqat nomi yoziladi.

**Foydalanuvchi kartochkasi** (ro'yxatda ismni bosing): profil, do'kon, faollik, unga kelgan shikoyatlar,
qurilmalar va IP manzillar (shu IP'dan kirgan boshqa akkauntlar bilan), u haqidagi jurnal yozuvlari.

**Moderatsiya** (Admin panel → Moderatsiya, admin va moderator): yangi video va mahsulotlar matni
taqiqlangan so'zlar ro'yxati bo'yicha tekshiriladi.
- *Shubhali* so'z (yoki karta raqami) topilsa — e'lon navbatga tushadi va tasdiqlanguncha xaridorlarga ko'rinmaydi.
- *Bloklanadigan* so'z bo'lsa — e'lon, izoh va chat xabari umuman qabul qilinmaydi (Excel importda — rad etilgan bo'lib saqlanadi).
- Rejim (faqat admin, «Filtr sozlamalari»): *O'chiq* — hammasi darhol chiqadi; *Shubhalilar* (standart);
  *Hammasi* — har bir yangi e'lon tekshiruvdan o'tadi.
- Moderator tasdiqlaydi yoki sabab bilan rad etadi (bittalab yoki belgilab ko'pini birdan). Sotuvchiga Telegram'da
  xabar boradi, kabinetida «Tekshiruvda» / «Rad etildi: sabab» ko'rinadi. Matn tuzatilsa — yana navbatga tushadi.
- Videoni tarmoqlarga joylash tasdiqlanguncha kutib turadi. Admin va moderator e'lonlari tekshirilmaydi.

**E'lonlarga shikoyat**: xaridor mahsulot, video yoki do'kon sahifasida «Shikoyat qilish»ni bosadi (qalbaki tovar,
taqiqlangan tovar, firibgarlik, noto'g'ri narx, haqoratli, boshqa). 3 kishi og'ir sabab bilan shikoyat qilsa, e'lon
avtomatik moderatsiya navbatiga qaytadi. Admin panel → Shikoyatlar → E'lonlar: rad etish, e'lonni olib tashlash
(sotuvchi sababni ko'radi) yoki do'konni bloklash. Kuniga bir kishidan 20 tagacha shikoyat.

**Sotuvchini tasdiqlash**: sotuvchi kabinet → «Do'konni tasdiqlash»da faoliyat turi, rasmiy nomi, STIR / JShShIR va
hujjat rasmini yuboradi. Admin panel → Tasdiqlash arizalari: hujjatni ko'rib tasdiqlash, sabab bilan rad etish yoki
belgini olish. Tasdiqlangan do'kon nomi yonida ✓ belgi chiqadi, «Hammasi» moderatsiya rejimida ham e'lonlari darhol
chiqadi. Hujjat rasmlari `private/` papkasida (`PRIVATE_DIR`) — saytda ochiq emas, faqat admin / moderator ko'radi.

**Analitika** (Admin panel → Statistika, faqat admin): 7 / 30 / 90 kunlik ko'rsatkichlar avvalgi davrga
nisbatan (daromad, buyurtmalar yoki kelishuvlar, yangi foydalanuvchilar, video ko'rishlar, mahsulot ochilishi,
chatlar), kunlar bo'yicha grafik, savdo voronkasi (video → mahsulot → savat yoki chat → buyurtma → yetkazildi)
va eng faol do'konlar. Video ko'rish, mahsulot ochish va savatga qo'shish kunlik son sifatida yig'iladi
(`daily_stats`), kim ko'rgani yozilmaydi. Kunlar Toshkent vaqti bo'yicha.

**Mijozlar (CRM)** (Sotuvchi kabineti → Mijozlar, e'lonlar rejimida — `CHECKOUT` o'chiq): amoCRM / Pipedrive
uslubida. Xaridor chatda yozsa yoki «Qo'ng'iroq» / «Telegram» tugmasini bossa — «Yangi» lid bo'lib tushadi va
«1 soat ichida javob berish» vazifasi qo'yiladi.
- **Voronka**: Yangi → Gaplashilmoqda → Kelishildi → Yetkazilmoqda → Sotildi / Bekor qilindi / Qaytarildi. Kartani sudrab
  o'tkazish (telefonda — bosqich tablari), tezkor qo'shish, filtrlar: e'tibor kerak, vazifasiz, muddati o'tgan,
  qotib qolgan (3 kundan beri harakatsiz), yopilgan. Bekor qilinganda sabab so'raladi (qimmat, javob bermadi, ...).
- **Keyingi qadam**: har bir ochiq kelishuvga vazifa (qo'ng'iroq, yozish, uchrashuv, yetkazish) va muddat.
  Vazifa bajarilsa yoki qo'ng'iroq natijasi yozilsa, keyingisini qo'yish taklif qilinadi. Vaqti kelganda
  sotuvchiga Telegram'da ⏰ eslatma boradi (har daqiqada tekshiriladi).
- **Kelishuv kartochkasi**: bosqichlar, vazifalar, izoh yoki qo'ng'iroq natijasi, mahsulotlar va shartlar,
  to'liq tarix (`crm_events`). Mijoz telefoni bo'yicha takrorlanmaydi.
- **Vazifalar**: muddati o'tgan / bugun / ertaga / shu hafta / keyinroq. **Mijozlar**: teglar, xaridlar, tarix.
- Bosh sahifada: bugungi vazifalar, konversiya, o'rtacha kelishuv, nega bekor bo'lgani.
- **Chatdan boshqarish**: sotuvchi chatining tepasida shu xaridorning kelishuvi (bosqich, summa, to'lov) va
  keyingi qadam tugmasi; ⚡ menyuda barcha buyruqlar: buyurtmani qabul qilish, to'lovni tasdiqlash (summa bilan),
  yo'lga chiqarish, yetkazildi, bekor qilish (sabab bilan), vozvrat (sabab bilan), pulni qaytarish. Har bir buyruq
  CRM'dagi kelishuvni o'zgartiradi, tarixga yoziladi va xaridorga chatda xabar bo'lib boradi (izoh qo'shish mumkin).
  Xaridor chat tepasida buyurtmasi qayerdaligini ko'radi. Yopilgan kelishuvdan keyin yangi buyurtma — yangi kelishuv.
  «Yo'lga chiqarish»da kuryer ma'lumoti qo'shiladi: yetkazib berish xizmati, trek / yuk xati raqami, yetkazish
  narxi va uni kim to'lashi (xaridor yoki sotuvchi), chek yoki yuk xati rasmi. Bular chatdagi xabarda,
  «Buyurtmalarim»da va CRM kartasida ko'rinadi. Yo'lga chiqqan yoki yetkazilgan buyurtmada kuryer ma'lumotini
  keyin ham qo'shish / tahrirlash mumkin (masalan, trek raqam keyinroq ma'lum bo'lsa): chat panelidagi 📝,
  «Buyurtmalar» bo'limidagi «📝 Trek raqam» yoki CRM kartasidagi «Tahrirlash». Har o'zgarish CRM tarixiga
  yoziladi va xaridorga chatda «Yetkazish ma'lumoti yangilandi» bo'lib boradi.
  Bir xaridorning bir nechta kelishuvi bo'lsa, chat panelidagi 📋 tugmasi bilan istalganiga o'tiladi; chatdagi
  status kartasini bosish ham o'sha kelishuvni ochadi.
- **Buyurtmalar tarixi** (e'lonlar rejimida): xaridor «Buyurtmalarim» (`/orders`) bo'limida barcha buyurtmalarini
  — holati, bosqichlar chizig'i, to'lov va to'liq tarixi bilan — ko'radi. Sotuvchi kabinetida alohida
  «Buyurtmalar» (`/seller/orders`) bo'limi: Jarayonda / Yetkazilgan / Bekor qilingan / Qaytarilgan filtrlari,
  qidiruv, «Yo'lga chiqarish» va «Yetkazildi» tugmalari (xaridorga chatda xabar boradi). Buyurtma deb
  qabul qilingan yoki xaridor taklif yuborgan kelishuvlar hisoblanadi (`ordered_at`).
  Qo'shimcha imkoniyatlar:
  - Davr filtri: Butun vaqt / Bugun / 7 / 30 / 90 kun / Shu oy yoki aniq sanalar.
  - To'lov filtri: to'langan, to'lanmagan, pul qaytarilgan.
  - Saralash: avval yangilari, avval eskilari yoki summa bo'yicha.
  - Ommaviy belgilash: tanlanganlarni birdaniga «Yo'lga chiqarish» yoki «Yetkazildi» qilish, Excel'ga yuklash.
  - Excel'ga yuklash (`/api/crm/orders/export`) faqat do'kon egasi va menejerga ochiq.
- **Tayyor javoblar**: chatda 💬 tugmasi yoki «/» yozilganda shablonlar ro'yxati; `{ism}`, `{dokon}`, `{karta}`
  avtomatik almashtiriladi. CRM ⚙ sozlamalarida tahrirlanadi (`reply_templates`).
- **To'lov rekvizitlari va chek**: sotuvchi ⚙ da karta / Click / Payme havolasini kiritadi va chatda
  «📎 → To'lov rekvizitlari» bilan yuboradi (nusxalash tugmasi bilan). Xaridor to'lagach «To'lov cheki» rasmini
  yuboradi — sotuvchi chekdan bir bosishda to'lovni tasdiqlaydi. Rekvizitlar `shop_prefs`da saqlanadi.
- **Javob kutayotgan xaridorlar**: chatlar ro'yxatida ⏳ belgisi, CRM'da «Javob kutmoqda» ko'rsatkichi; belgilangan
  vaqtdan keyin egasi va xodimlarga Telegram'da bir marta eslatma.
- **Baholar**: «Yetkazildi»dan keyin xaridorga chatda ⭐ baho so'raladi (1–5 va izoh). Reyting do'kon sahifasida
  «Baholar» tabida, CRM «Baholar» bo'limida sotuvchi javob yoza oladi (`shop_reviews`).
- **Qayta sotuv**: sotuvdan N kun keyin (sozlanadi) «Qayta sotuv» vazifasi avtomatik qo'yiladi.
- **Segmentlar va ommaviy xabar**: VIP, doimiy, uxlab qolgan, so'rab olmaganlar, hali sotib olmaganlar. Segmentga chat
  orqali xabar yuborish — faqat chatda yozgan mijozlarga, 6 soatda bir marta, ko'pi bilan 300 ta (`broadcasts`).
- **Mijozlar ro'yxati**:
  - Filtrlar: sotib olganlar, hali olmaganlar, ochiq kelishuvi bor, myshop.uz'dan yoki qo'lda qo'shilganlar.
  - Faollik: 7 yoki 30 kun ichida faol, 90 kundan beri jim. Teglar bo'yicha ham saralash mumkin.
  - Saralash: oxirgi faollik, ko'p sotib olganlar, ism yoki yangi qo'shilganlar.
  - Ommaviy belgilash (egasi va menejer uchun): teg qo'shish yoki olib tashlash, tanlanganlarga chatda xabar, Excel, o'chirish.
  - Tanlanganlarga xabar ham ommaviy xabar cheklovlariga bo'ysunadi: 6 soatda bir marta, ko'pi bilan 300 ta (`POST /api/crm/clients/bulk`, `broadcast` → `ids`).
- **Hisobot**: 7 / 30 / 90 kun / 1 yil — daromad grafigi, o'rtacha chek, konversiya, javob berish vaqti (mediana),
  reyting, «so'ralgan va sotilgan» mahsulotlar, bekor / vozvrat sabablari, murojaat manbalari. **Excel'ga yuklab
  olish**: kelishuvlar va mijozlar varaqlari.
- **Xodimlar** (`/seller/staff`, faqat egasi): faqat myshop.uz'da ro'yxatdan o'tgan foydalanuvchi qo'shiladi —
  e-pochtasi yoki Telegram @username'i bo'yicha topiladi; unga rol beriladi (`shop_members.role`).
  Har xodimning ochiq kelishuvlari, 30 kunlik sotuvi va oxirgi faolligi ko'rinadi; rolni istalgan payt o'zgartirish
  yoki xodimni chiqarish mumkin. Xodim saytga kirsa, kabinetda roliga qarab bo'limlar ochiladi:
  - **Menejer** — do'kon egasi kabi hammasi: bosh sahifa, CRM (hisobot, segmentlar, ommaviy xabar, Excel, baholar,
    tayyor javoblar), buyurtmalar, xabarlar, mahsulotlar, videolar (do'kon nomidan), do'kon sozlamalari va ijtimoiy
    tarmoqlar, Kassa, Ombor va Moliya; kelishuvni istalgan xodimga biriktiradi.
  - **Sotuvchi** — Kassada sotish (faqat o'z cheklari va smenalari), xabarlar, buyurtmalar, lid va kelishuvlar, vazifalar va mijozlar; bo'sh kelishuvni faqat o'ziga oladi.
  To'lov rekvizitlari, tasdiqlash hujjatlari va xodimlar ro'yxati — faqat egasi uchun (`team.member_may`,
  serverda tekshiriladi). Xodim o'z do'konini ocha olmaydi. Kelishuvga «Mas'ul» biriktiriladi (filtr «Menga biriktirilgan»,
  xodimga Telegram xabar), tarixda kim nima qilgani ko'rinadi.

### Kassa, Ombor va Moliya (oflayn do'kon uchun)

Menyuda bitta «Savdo va ombor» bo'limi bor. Uning ichida Kassa, Mahsulotlar, Ombor va Moliya tablari turadi.
Sotuvchi faqat Kassani ko'radi.

Bu bo'limni Sozlamalar → «Savdo va ombor» orqali o'chirsa bo'ladi. Buni do'kon egasi yoki menejer qiladi.
O'chirilganda:
- Menyuda faqat Mahsulotlar qoladi.
- Kassa, Ombor va Moliya API'lari 403 qaytaradi.
- Kiritilgan ma'lumotlar saqlanib qoladi, qayta yoqilsa hammasi joyida.

Bo'limlar bir-biriga bog'langan:
- Mijozning CRM kartasida uning Kassadagi cheklari va nasiya qarzi ko'rinadi.
- CRM kelishuvida variantli mahsulot (rang, o'lcham) variant bo'yicha tanlanadi. Kelishuv «Sotildi» bo'lsa, aynan shu variant ombordan chiqadi.
- Savat orqali kelgan buyurtma Ombor → Tarix'ga yoziladi: yaratilganda, kamaytirilganda va bekor qilinganda.

- **Kassa** (`/seller/pos`, `pos.py`): smena ochiladi (kassadagi naqd pul bilan). Mahsulot nomi, SKU yoki
  shtrix-kod bo'yicha qidiriladi — skaner kodni yozib Enter bossa, mahsulot darrov savatchaga tushadi.
  Qatorga va butun chekka chegirma (so'm yoki %), mijozni tanlash yoki qo'shish. To'lov: naqd (qaytim hisoblanadi),
  karta, QR (Click / Payme), nasiya (qarzga — mijoz tanlanadi) yoki ularning aralashmasi. 80 mm chek chop etiladi.
  Kassaga pul kiritish / olish, chek bo'yicha qaytarish (qisman ham; chek chegirmasi ulush bo'yicha taqsimlanadi),
  qarzdorlar ro'yxati va qarz to'lovi. Smena yopilganda Z-hisobot: savdo, to'lov turlari, kassada bo'lishi kerak
  bo'lgan naqd va sanalgan pul bilan farq (kamomad / ortiqcha). Savatcha brauzerda saqlanadi.
- **Ombor** (`/seller/stock`, `warehouse.py`): har mahsulot va variant qoldig'i, tannarxi, shtrix-kodi, marjasi,
  ombor qiymati (tannarxda va sotuv narxida), «kam qolgan / tugagan / tannarxsiz» filtrlari. Hujjatlar:
  **Kirim** (yetkazib beruvchidan; tannarx o'rtacha og'irlik bilan hisoblanadi, to'lanmagani qarz bo'ladi),
  **Hisobdan chiqarish** (sabab bilan), **Inventarizatsiya** (haqiqiy son kiritiladi, farq o'zi tuzatiladi),
  **Yetkazuvchiga qaytarish**. Yetkazib beruvchilar, ularga qarz va to'lovlar. Har o'zgarish `stock_moves`
  jurnaliga yoziladi (kim, qachon, qoldiq) — kassa savdosi, qaytarish va CRM'da «Yutildi» bosqichi ham
  (kelishuv bekor bo'lsa tovar qaytadi).
- **Moliya** (`/seller/finance`, `finance.py`): davr bo'yicha tushum (kassa + onlayn), tannarx, yalpi foyda,
  marja, xarajatlar (ijara, oylik, reklama… — «Kassadan» to'lansa smenadan ayiriladi), yo'qotishlar va sof foyda;
  kunlik grafik, to'lov turlari, mijozlar va yetkazuvchilar qarzi, ombor qiymati. «Mahsulotlar» — har mahsulot
  foydasi, ABC tahlil va sotilmayotgan qoldiq; «Xodimlar» — kassirlar bo'yicha savdo. Hammasi Excel'ga yuklanadi.

Buyurtma statuslari: **Yangi → Tasdiqlandi → Yetkazilmoqda → Yetkazildi** (yoki **Bekor qilindi**).
Bekor qilinganda mahsulot soni omborga qaytadi. To'lov — qabul qilganda (naqd/karta).

### Birinchi admin

1. `ADMIN_EMAILS=siz@gmail.com` (yoki `ADMIN_TG_IDS=123456789`) bilan serverni ishga tushiring va shu hisob bilan **Google (yoki Telegram) orqali** kiring — avtomatik admin bo'lasiz. Pochta + parol bilan ochilgan hisob avtomatik admin bo'lmaydi (pochta tasdiqlanmaydi): uni `py server.py make-admin EMAIL` bilan admin qiling.
2. Yoki saytga bir marta kirgandan keyin: `py server.py make-admin siz@gmail.com`

## Kirish (registratsiya): Telegram va Gmail

### Telegram
1. Telegram'da **@BotFather** → `/newbot` → token oling.
2. `/setdomain` → botni tanlang → `myshop.uz` (Telegram login faqat haqiqiy domenda ishlaydi, `localhost` da emas).
3. Muhit o'zgaruvchilari: `TELEGRAM_BOT_TOKEN=...` va `TELEGRAM_BOT_USERNAME=myshopuz_bot`.

Bot tokeni berilsa, **sotuvchiga yangi buyurtma haqida**, xaridorga esa **status o'zgarganda** Telegram xabari boradi
(Telegram orqali kirgan foydalanuvchilarga).

### Cloudflare R2 (videolarni saqlash, ixtiyoriy)
Kalitlar kiritilmasa videolar serverning `uploads/` papkasida qoladi. Kiritilsa, yuklangan videolar
(avvalgilari ham) fon jarayonida R2 ga ko'chiriladi va serverdan o'chiriladi; ularni Cloudflare beradi.
1. Cloudflare → **R2** → *Create bucket* (masalan `myshop-videos`).
2. Bucket → *Settings* → *Custom Domains* → `media.myshop.uz` ni ulang.
3. R2 → *Manage API tokens* → *Create API token*: **Object Read & Write**, faqat shu bucket.
4. Admin panel → Tizim → API kalitlari → «Cloudflare R2»: Account ID, Access Key ID, Secret Access Key,
   bucket nomi va `https://media.myshop.uz` ni kiriting.

### Pochta (SMTP)
Pochta + parol bilan ro'yxatdan o'tishda hisob darhol ochilmaydi: pochtaga 6 xonali kod boradi va kod kiritilgandagina
hisob yaratiladi (birovning pochtasi bilan hisob ochib bo'lmaydi). Shu kod bilan «Parolni unutdingizmi?» ham ishlaydi.
Admin panel → Tizim → API kalitlari → «Pochta (SMTP)». Gmail: `smtp.gmail.com`, port `587`, login — pochta,
parol — «App password». Hetzner 25 va 465 portlarni yopadi, 587 ishlating.

### Zaxira nusxa
`py server.py backup` — baza (sayt to'xtamasdan), `private/` va `uploads/` dagi rasmlar bitta arxivga
(videolar kirmaydi). Arxivlar baza yonidagi `backups/` da, 14 kundan eskisi o'chiriladi.
Admin panelda **«Zaxira bucket»** (`R2_BACKUP_BUCKET`) kiritilsa, arxiv R2 ga ham yuboriladi
(`backups/myshop-day-NN.tar.gz`, oxirgi ~31 kun). Bu bucket **ochiq domensiz** va video bucketidan
alohida bo'lsin — arxivda foydalanuvchilar ma'lumoti bor. Serverda har kuni ishga tushirish:
`deploy/myshop-backup.service` va `deploy/myshop-backup.timer` (fayl ichida ko'rsatma bor).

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
| `ADMIN_EMAILS`, `ADMIN_TG_IDS` | Vergul bilan: Google / Telegram orqali kirganda admin bo'ladiganlar | — |
| `COOKIE_SECURE` | `1` — HTTPS da ishlaganda | — |
| `PUBLIC_URL` | Saytning ochiq manzili (`https://myshop.uz`): OAuth qaytish manzillari va Instagram uchun | — |
| `MAX_VIDEO_MB` | Yuklanadigan videoning eng katta hajmi | `300` |
| `R2_ACCOUNT_ID`, `R2_ACCESS_KEY_ID`, `R2_SECRET_ACCESS_KEY`, `R2_BUCKET`, `R2_PUBLIC_URL`, `R2_BACKUP_BUCKET` | Videolarni Cloudflare R2 da saqlash (admin panelda ham kiritiladi) | — |
| `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASSWORD`, `SMTP_FROM` | Pochtaga kod yuborish: ro'yxatdan o'tishni tasdiqlash va parolni tiklash (admin panelda ham kiritiladi). Sozlanmasa, pochta + parol bilan ro'yxatdan o'tib bo'lmaydi | — |
| `FFMPEG` | ffmpeg dasturi yo'li (bo'lsa videolar MP4 H.264 ga o'giriladi) | `ffmpeg` |
| `YOUTUBE_CLIENT_ID`, `YOUTUBE_CLIENT_SECRET` | YouTube Shorts'ga joylash | — |
| `META_APP_ID`, `META_APP_SECRET`, `META_API_VERSION` | Instagram Reels va Facebook Reels'ga joylash | —, —, `v21.0` |

PowerShell'da misol:

```powershell
$env:GOOGLE_CLIENT_ID="xxxx.apps.googleusercontent.com"; $env:ADMIN_EMAILS="siz@gmail.com"; py server.py
```

## Video yuklash va ijtimoiy tarmoqlarga joylash

Sotuvchi videoni myshop.uz'ga yuklaydi (lentada ko'rinadi) va bir bosishda o'zining Telegram kanali,
YouTube Shorts, Instagram Reels va Facebook Reels'ga joylaydi. Har bir tarmoqni sotuvchi
**Kabinet → Sozlamalar → Ijtimoiy tarmoqlar**da o'zi ulaydi. Joylash fonda navbat bilan ishlaydi,
holati **Kabinet → Videolar**da ko'rinadi (xato bo'lsa — qayta urinish tugmasi).

Kalit kiritilmagan tarmoq kabinetda «Administrator hali API kalitini sozlamagan» deb ko'rinadi.
Quyidagilarni bir marta oling va **Admin panel → Tizim → API kalitlari**ga kiriting (yoki muhit
o'zgaruvchilariga yozing — panelda kiritilgani ustun turadi). Kalitlar bazada (`app_settings`) saqlanadi,
brauzerga faqat oxirgi 4 belgisi chiqadi — baza faylini begonalarga bermang:

**Umumiy**
- `PUBLIC_URL=https://myshop.uz` — HTTPS bo'lishi shart (OAuth va Instagram shuni talab qiladi).
- Ixtiyoriy: serverga `ffmpeg` o'rnating (`apt install ffmpeg`). Shunda har qanday telefon videosi
  (MOV, WEBM, HEVC) hamma tarmoq qabul qiladigan MP4 (H.264 + AAC, 1080p gacha) ga o'giriladi.
  ffmpeg bo'lmasa MP4/MOV o'z holicha saqlanadi, WEBM qabul qilinmaydi.

**Telegram kanal** — yangi kalit kerak emas, kirish uchun ishlatilgan `TELEGRAM_BOT_TOKEN` boti ishlaydi.
Sotuvchi botni kanaliga administrator («Xabar joylash» huquqi bilan) qilib qo'shadi va kanal manzilini kiritadi.
Bot API cheklovi: video 50 MB gacha.

**YouTube Shorts** (Google Cloud Console)
1. console.cloud.google.com → loyiha → *APIs & Services → Library* → **YouTube Data API v3** ni yoqing.
2. *OAuth consent screen*: External, scope'lar `youtube.upload` va `youtube.readonly`.
3. *Credentials → Create OAuth client ID → Web application*;
   Authorized redirect URI: `https://myshop.uz/api/social/youtube/callback`.
4. `YOUTUBE_CLIENT_ID=...` va `YOUTUBE_CLIENT_SECRET=...` (Gmail bilan kirish uchun ishlatilgan client bo'lsa ham bo'ladi).
5. Muhim: tekshiruvdan o'tmagan loyihadan yuklangan videolar **private** bo'lib qoladi. Ommaviy joylash uchun
   Google'ning *YouTube API Services audit* formasini to'ldiring. Kunlik kvota: ~6 ta video (10 000 birlik,
   bitta yuklash 1600) — ko'proq kerak bo'lsa kvota oshirishni so'rang.

**Instagram Reels + Facebook Reels** (developers.facebook.com)
1. *My Apps → Create App → Business* turidagi ilova yarating, **Facebook Login for Business** va
   **Instagram Graph API** mahsulotlarini qo'shing.
2. *Facebook Login → Settings → Valid OAuth Redirect URIs*: `https://myshop.uz/api/social/meta/callback`.
3. Ruxsatlar: `pages_show_list`, `pages_read_engagement`, `pages_manage_posts`, `business_management`,
   `instagram_basic`, `instagram_content_publish`. Boshqa sotuvchilar ulay olishi uchun ularni
   **App Review**dan o'tkazing va ilovani *Live* rejimga o'tkazing (Business Verification ham so'raladi).
4. `META_APP_ID=...`, `META_APP_SECRET=...`.
5. Sotuvchida Facebook **sahifa** bo'lishi kerak; Instagram esa **Business/Creator** akkaunt bo'lib, shu sahifaga bog'langan bo'lishi kerak.

## Fayllar

- `server.py` — HTTP server, marshrutlash, statik fayllar, `make-admin` buyrug'i
- `db.py` — sxema va migratsiyalar (eski bazalar avtomatik yangilanadi)
- `auth.py` — Telegram/Google tekshiruvi, sessiyalar, Telegram xabarnomalari
- `api.py` — barcha API: videolar, do'konlar, mahsulotlar, buyurtmalar, admin
- `social.py` — videoni Telegram / YouTube / Instagram / Facebook'ga joylash (OAuth, navbat)
- `settings.py` — admin panelda kiritiladigan API kalitlari
- `audit.py` — admin amallari jurnali
- `moderation.py` — moderatsiya navbati va taqiqlangan so'zlar filtri
- `trust.py` — e'lonlarga shikoyatlar va sotuvchini tasdiqlash
- `analytics.py` — kunlik grafiklar va savdo voronkasi
- `crm.py` — sotuvchi CRM: kelishuvlar, vazifalar, tarix, Telegram eslatmalari
- `sales.py` — CRM qo'shimchalari: tayyor javoblar, rekvizitlar, baholar, segmentlar, hisobot, eksport
- `team.py` — do'kon jamoasi (xodimlar) va kelishuvga mas'ul biriktirish
- `warehouse.py` — ombor: qoldiq, tannarx, shtrix-kod, kirim / chiqim hujjatlari, yetkazib beruvchilar
- `pos.py` — kassa: smenalar, cheklar, qaytarish, nasiya
- `finance.py` — moliya: xarajatlar, foyda va zarar, ABC tahlil, Excel hisobot
- `static/js/` — `i18n.js`, `i18n-en.js` (tillar), `core.js` (umumiy), `feed.js` (lenta), `shop.js` (do'kon, savat, buyurtma), `seller.js` (kabinet), `crm.js` (CRM), `sales.js` (CRM vositalari), `retail.js` (Kassa, Ombor, Moliya), `admin.js`

## Serverga joylash (myshop.uz)

1. VPS (Ubuntu) ga fayllarni ko'chiring, `python3 server.py` ni systemd xizmati qilib ishga tushiring (muhit o'zgaruvchilari bilan, `--dev` siz).
2. Oldiga Nginx qo'ying (`proxy_pass http://127.0.0.1:8000;`, `proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;`,
   `client_max_body_size 6m;`), Let's Encrypt bilan HTTPS ulang, `COOKIE_SECURE=1`.
   `X-Forwarded-For` faqat shu kompyuterdagi proksidan (127.0.0.1) qabul qilinadi — proksi boshqa serverda bo'lsa,
   hamma foydalanuvchilar proksi IP'si bilan ko'rinadi.
3. `myshop.uz` domenining A-yozuvini server IP manziliga yo'naltiring.
4. `myshop.db` va `uploads/` papkasining zaxira nusxasini muntazam oling.
