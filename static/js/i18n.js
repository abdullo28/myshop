"use strict";
/* i18n: Uzbek is the source language of the UI. In Russian/English mode every text node and
   placeholder/title/aria-label is translated as it appears in the DOM (MutationObserver),
   including server error messages. Add new UI strings to RU / EN (exact text) or *_PATTERNS.
   EN and EN_PATTERNS live in i18n-en.js, which is loaded before this file. */

const LANGS = [["uz", "O'Z", "O'zbekcha"], ["ru", "RU", "Русский"], ["en", "EN", "English"]];
const LANG = (() => { try { const l = JSON.parse(localStorage.getItem("lang")); return LANGS.some(([c]) => c === l) ? l : "uz"; } catch { return "uz"; } })();
document.documentElement.lang = LANG;

function setLang(l) {
  try { localStorage.setItem("lang", JSON.stringify(l)); } catch {}
  location.reload();
}

/* Russian plural: plural(5, "товар", "товара", "товаров") */
const plural = (n, one, few, many) => {
  n = Math.abs(parseInt(String(n).replace(/\s/g, ""), 10)) || 0;
  const a = n % 10, b = n % 100;
  return a === 1 && b !== 11 ? one : a >= 2 && a <= 4 && (b < 10 || b >= 20) ? few : many;
};

const RU = {
  /* chrome */
  "myshop.uz — videolar orqali xarid": "myshop.uz — покупки через видео",
  "Sotuvchi bo'lish": "Стать продавцом",
  "Yordam va savollar": "Помощь и вопросы",
  "Videolar orqali xarid platformasi.": "Платформа покупок через видео.",
  "myshop.uz bosh sahifa": "Главная myshop.uz",
  "Qidiruv": "Поиск",
  "Lenta": "Лента",
  "Katalog": "Каталог",
  "Mashhur": "Популярное",
  "Obunalar": "Подписки",
  "Saqlanganlar": "Сохранённые",
  "Buyurtmalarim": "Мои заказы",
  "Sotuvchi kabineti": "Кабинет продавца",
  "Do'kon ochish": "Открыть магазин",
  "Admin panel": "Админ-панель",
  "Kategoriyalar": "Категории",
  "Profil": "Профиль",
  "Yaratish": "Создать",
  "Savat": "Корзина",
  "Mavzuni almashtirish": "Сменить тему",
  "Tilni almashtirish": "Сменить язык",
  "Chiqish": "Выйти",
  "Kirish": "Войти",
  "Tizimdan chiqdingiz": "Вы вышли из системы",
  "Yopish": "Закрыть",
  "Kuting…": "Подождите…",
  "Nusxalandi": "Скопировано",
  "Xatolik yuz berdi": "Произошла ошибка",
  "Server bilan aloqa yo'q": "Нет связи с сервером",
  "Bu sahifa faqat administratorlar uchun.": "Эта страница только для администраторов.",
  "Sahifa topilmadi.": "Страница не найдена.",
  "Bosh sahifaga": "На главную",
  "hozirgina": "только что",
  "Foydalanuvchi": "Пользователь",
  "Sotuvchi": "Продавец",
  "Administrator": "Администратор",
  "Sayt": "Сайт",
  "Mehmon": "Гость",

  /* categories (server constants) */
  "kiyim": "одежда", "poyabzal": "обувь", "go'zallik": "красота", "elektronika": "электроника",
  "uy-ro'zg'or": "товары для дома", "bolalar": "детям", "sport": "спорт", "aksessuar": "аксессуары",
  "oziq-ovqat": "продукты", "boshqa": "другое",
  /* order statuses */
  "Yangi": "Новый", "Tasdiqlandi": "Подтверждён", "Yetkazilmoqda": "Доставляется",
  "Yetkazildi": "Доставлен", "Bekor qilindi": "Отменён",
  /* regions */
  "Toshkent shahri": "г. Ташкент", "Toshkent viloyati": "Ташкентская обл.", "Andijon": "Андижан",
  "Buxoro": "Бухара", "Farg'ona": "Фергана", "Jizzax": "Джизак", "Xorazm": "Хорезм", "Namangan": "Наманган",
  "Navoiy": "Навои", "Qashqadaryo": "Кашкадарья", "Qoraqalpog'iston": "Каракалпакстан",
  "Samarqand": "Самарканд", "Sirdaryo": "Сырдарья", "Surxondaryo": "Сурхандарья",

  /* feed */
  "Hali videolar yo'q. Birinchi bo'ling!": "Видео пока нет. Будьте первым!",
  "Video qo'shish": "Добавить видео",
  "Instagram videosida ovoz video ichida boshqariladi": "В видео Instagram звук управляется внутри плеера",
  "Ovoz": "Звук",
  "Yoqdi": "Нравится",
  "Izohlar": "Комментарии",
  "Izohlar (": "Комментарии (",
  "Saqlash": "Сохранить",
  "Ulashish": "Поделиться",
  "Asl videoni ochish": "Открыть оригинал",
  "Asl video": "Оригинал",
  "Oldingi": "Предыдущее",
  "Keyingi": "Следующее",
  "Video": "Видео",
  "obunachi": "подписчиков",
  "Kabinet": "Кабинет",
  "Obuna bo'lish": "Подписаться",
  "Obunadasiz": "Вы подписаны",
  "Do'konga obuna bo'ldingiz": "Вы подписались на магазин",
  "Obuna bekor qilindi": "Подписка отменена",
  "Mahsulotlar yo'q": "Товаров нет",
  "Yuklanmoqda…": "Загрузка…",
  "Yuborish": "Отправить",
  "Izoh yozing…": "Напишите комментарий…",
  "Izoh yozish uchun kiring": "Войдите, чтобы комментировать",
  "Hali izohlar yo'q. Birinchi bo'lib yozing!": "Комментариев пока нет. Напишите первым!",
  "Tugagan": "Закончился",
  "Savatga qo'shish": "В корзину",
  "Savatga qo'shildi": "Добавлено в корзину",
  "Mahsulot sahifasini ochish ›": "Открыть страницу товара ›",
  "Savatga o'tish": "Перейти в корзину",
  "Do'konda ochish": "Открыть в магазине",
  "Saqlanganlardan olib tashlandi": "Удалено из сохранённых",
  "Saqlanganlarga qo'shildi": "Добавлено в сохранённые",
  "Videolardagi mahsulotlarni kategoriya bo'yicha ko'ring": "Товары из видео по категориям",
  "Eng ko'p yoqtirilgan va saqlangan videolar": "Самые популярные и сохраняемые видео",
  "Siz saqlagan videolar shu qurilmada turadi": "Сохранённые видео хранятся на этом устройстве",
  "Siz obuna bo'lgan do'konlarning videolari": "Видео магазинов, на которые вы подписаны",
  "Hali hech narsa saqlamagansiz.": "Вы пока ничего не сохранили.",
  "Lentaga o'tish": "Перейти в ленту",
  "Hali hech bir do'konga obuna bo'lmagansiz. Videoni ko'rayotganda «Obuna bo'lish» tugmasini bosing.":
    "Вы ещё не подписаны ни на один магазин. Нажмите «Подписаться» при просмотре видео.",
  "Hech narsa topilmadi.": "Ничего не найдено.",
  "Hali videolar yo'q.": "Видео пока нет.",
  "Yana ko'rsatish": "Показать ещё",
  "Hammasi": "Все",

  /* login / profile */
  "Sinov rejimi (--dev): parolsiz kirish": "Тестовый режим (--dev): вход без пароля",
  "Pochta": "Почта",
  "Ismingiz": "Ваше имя",
  "Kirish usullari hali sozlanmagan. Administrator README.md bo'yicha GOOGLE_CLIENT_ID va TELEGRAM_BOT_TOKEN ni o'rnatishi kerak.":
    "Способы входа ещё не настроены. Администратор должен указать GOOGLE_CLIENT_ID и TELEGRAM_BOT_TOKEN (см. README.md).",
  "myshop.uz ga kirish": "Вход в myshop.uz",
  "Buyurtma berish, do'konlarga obuna bo'lish va o'z do'koningizni ochish uchun kiring.":
    "Войдите, чтобы делать заказы, подписываться на магазины и открыть свой магазин.",
  "Kirish orqali siz foydalanish shartlariga rozilik bildirasiz.": "Входя, вы соглашаетесь с условиями использования.",
  "Obunalarim": "Мои подписки",
  "Ism": "Имя",
  "Telefon": "Телефон",

  /* shop / item / cart / checkout */
  "Savatga": "В корзину",
  "Bu do'kon administrator tomonidan bloklangan va boshqalarga ko'rinmaydi.":
    "Этот магазин заблокирован администратором и не виден другим.",
  "Hali mahsulotlar yo'q": "Товаров пока нет",
  "Hali videolar yo'q": "Видео пока нет",
  "Bu mahsulot yashirilgan — xaridorlarga ko'rinmaydi.": "Товар скрыт — покупатели его не видят.",
  "Hozircha tugagan": "Временно нет в наличии",
  "Hoziroq xarid": "Купить сейчас",
  "Ushbu mahsulot videolarda": "Этот товар в видео",
  "Yetkazib berish sana va vaqtini buyurtmada tanlaysiz · To'lov qabul qilganda":
    "Дату и время доставки выберете при заказе · Оплата при получении",
  "Savat bo'sh. Videolardagi myshop.uz mahsulotlarini savatga qo'shing.":
    "Корзина пуста. Добавляйте товары myshop.uz из видео.",
  "Sotuvda yo'q": "Нет в продаже",
  "Har bir do'kon uchun alohida buyurtma yaratiladi.": "Для каждого магазина создаётся отдельный заказ.",
  "Sotuvchi bilan kelishiladi": "По договорённости с продавцом",
  "Rasmiylashtirish": "Оформить",
  "Buyurtmani rasmiylashtirish": "Оформление заказа",
  "Qabul qiluvchi": "Получатель",
  "Ism-familiya *": "Имя и фамилия *",
  "Telefon *": "Телефон *",
  "Yetkazib berish manzili": "Адрес доставки",
  "Viloyat *": "Регион *",
  "Tanlang…": "Выберите…",
  "Manzil *": "Адрес *",
  "Yetkazib berish vaqti": "Время доставки",
  "Sana *": "Дата *",
  "Vaqt oralig'i *": "Интервал *",
  "Izoh": "Комментарий",
  "To'lov — mahsulotni qabul qilganda": "Оплата — при получении товара",
  "Naqd pul yoki karta orqali kuryerga to'laysiz.": "Оплачиваете курьеру наличными или картой.",
  "Buyurtma berish": "Оформить заказ",
  "Tuman, ko'cha, uy, xonadon, mo'ljal": "Район, улица, дом, квартира, ориентир",
  "Masalan: qo'ng'iroq qilib keling": "Например: позвоните перед приездом",
  "Ism-familiyangizni kiriting": "Введите имя и фамилию",
  "Telefon raqamini kiriting": "Введите номер телефона",
  "Viloyatni tanlang": "Выберите регион",
  "Manzilni to'liq yozing": "Укажите полный адрес",
  "Buyurtma qabul qilindi!": "Заказ принят!",
  "· sotuvchi": "· продавец",
  "sotuvchi": "продавец",
  "admin": "админ",
  "· admin": "· админ",
  "Hali buyurtmalar yo'q.": "Заказов пока нет.",
  "Xarid qilish": "За покупками",
  "Yozish": "Написать",
  "Jami:": "Итого:",
  "Buyurtma tarixi": "История заказа",
  "Buyurtmani bekor qilasizmi?": "Отменить заказ?",
  "Buyurtma bekor qilindi": "Заказ отменён",

  /* shop form / open shop */
  "Do'kon manzili *": "Адрес магазина *",
  "Lotin harflari, raqam va «-». Keyin o'zgartirib bo'lmaydi.": "Латинские буквы, цифры и «-». Изменить потом нельзя.",
  "Do'kon manzili": "Адрес магазина",
  "Asosiy": "Основное",
  "Do'kon nomi *": "Название магазина *",
  "Tavsif": "Описание",
  "Aloqa": "Контакты",
  "Manzil": "Адрес",
  "Logotip yuklash": "Загрузить логотип",
  "Masalan: Moda Butik": "Например: Moda Butik",
  "Nima sotasiz, yetkazib berish shartlari…": "Что продаёте, условия доставки…",
  "Toshkent, Chilonzor": "Ташкент, Чиланзар",
  "Do'kon oching, mahsulotlaringizni qo'shing va videolar orqali soting. Buyurtmalar kabinetingizga tushadi.":
    "Откройте магазин, добавьте товары и продавайте через видео. Заказы приходят в ваш кабинет.",
  "1. Do'kon": "1. Магазин", "2. Mahsulotlar": "2. Товары", "3. Video": "3. Видео", "4. Buyurtmalar": "4. Заказы",
  "Do'konni ochish": "Открыть магазин",
  "Do'kon ochildi! Endi mahsulot qo'shing.": "Магазин открыт! Теперь добавьте товары.",

  /* seller cabinet */
  "Bosh sahifa": "Главная",
  "Buyurtmalar": "Заказы",
  "Mahsulotlar": "Товары",
  "Videolar": "Видео",
  "Sozlamalar": "Настройки",
  "Do'kon sozlamalari": "Настройки магазина",
  "Do'konni ko'rish": "Открыть магазин",
  "Saytga qaytish": "Вернуться на сайт",
  "Tasdiqlash": "Подтвердить",
  "Yo'lga chiqarish": "Отправить в доставку",
  "Bekor qilish": "Отменить",
  "Do'koningiz administrator tomonidan bloklangan. Xaridorlar uni ko'rmaydi.":
    "Ваш магазин заблокирован администратором. Покупатели его не видят.",
  "Ko'rish": "Смотреть",
  "Telegram'ga ham xabar keladi.": "Уведомление также придёт в Telegram.",
  "Telegram orqali kirsangiz, yangi buyurtma haqida botdan xabar olasiz.":
    "Если войдёте через Telegram, бот будет присылать уведомления о новых заказах.",
  "Yangi buyurtmalar": "Новые заказы",
  "Jarayonda": "В работе",
  "Yetkazilgan": "Доставлено",
  "Daromad (yetkazilgan)": "Выручка (доставлено)",
  "Obunachilar": "Подписчики",
  "Video ko'rishlar": "Просмотры видео",
  "Qanday ishlaydi?": "Как это работает?",
  "Mahsulot qo'shing": "Добавьте товар",
  "— rasm, narx, SKU, ombordagi soni.": "— фото, цена, SKU, остаток на складе.",
  "Video qo'shing": "Добавьте видео",
  "— Instagram Reels yoki YouTube Shorts havolasi va unga mahsulotlaringizni belgilang.":
    "— ссылку на Instagram Reels или YouTube Shorts и отметьте в нём свои товары.",
  "Xaridor videoni ko'rib, savatga qo'shadi va buyurtma beradi.": "Покупатель смотрит видео, добавляет товар в корзину и оформляет заказ.",
  "Buyurtma «Buyurtmalar» bo'limiga tushadi: xaridor ismi, telefoni, manzili, yetkazish sanasi va vaqti.":
    "Заказ попадает в раздел «Заказы»: имя, телефон и адрес покупателя, дата и время доставки.",
  "Buyurtma «Buyurtmalar» bo'limiga tushadi: xaridor ismi, telefoni, manzili, yetkazish sanasi va vaqti. Telegram'ga ham xabar keladi.":
    "Заказ попадает в раздел «Заказы»: имя, телефон и адрес покупателя, дата и время доставки. Уведомление также придёт в Telegram.",
  "Buyurtma «Buyurtmalar» bo'limiga tushadi: xaridor ismi, telefoni, manzili, yetkazish sanasi va vaqti. Telegram orqali kirsangiz, yangi buyurtma haqida botdan xabar olasiz.":
    "Заказ попадает в раздел «Заказы»: имя, телефон и адрес покупателя, дата и время доставки. Если войдёте через Telegram, бот будет присылать уведомления о новых заказах.",
  "Statusni o'zgartiring: Tasdiqlash → Yo'lga chiqarish → Yetkazildi.":
    "Меняйте статус: Подтвердить → Отправить в доставку → Доставлен.",
  "Yangi buyurtmalar hozircha yo'q": "Новых заказов пока нет",
  "Tasdiqlangan buyurtmalar hozircha yo'q": "Подтверждённых заказов пока нет",
  "Yetkazilayotgan buyurtmalar yo'q": "Заказов в доставке нет",
  "Yetkazilgan buyurtmalar yo'q": "Доставленных заказов нет",
  "Bekor qilingan buyurtmalar yo'q": "Отменённых заказов нет",
  "Hali buyurtmalar yo'q": "Заказов пока нет",
  "Buyurtma raqami, mahsulot nomi, SKU, xaridor yoki telefon": "Номер заказа, товар, SKU, покупатель или телефон",
  "Buyurtma": "Заказ",
  "Mahsulot": "Товар",
  "Soni": "Кол-во",
  "Summa": "Сумма",
  "Xaridor": "Покупатель",
  "Yetkazish": "Доставка",
  "Status": "Статус",
  "Hech narsa topilmadi": "Ничего не найдено",
  "Jami": "Итого",
  "To'lov — qabul qilganda (naqd yoki karta)": "Оплата — при получении (наличные или карта)",
  "Qo'ng'iroq qilish": "Позвонить",
  "Qo'ng'iroq": "Позвонить",
  "Yetkazib berish": "Доставка",
  "Viloyat": "Регион",
  "Sana": "Дата",
  "Vaqt": "Время",
  "Xaridor izohi": "Комментарий покупателя",
  "Tarix": "История",
  "Nusxalash": "Копировать",
  "Bekor qilish sababi (xaridor ko'radi):": "Причина отмены (увидит покупатель):",
  "Barcha mahsulotlar": "Все товары",
  "Sotuvda": "В продаже",
  "Tugayapti": "Заканчиваются",
  "yashirin": "скрыт",
  "Sotuvda emas": "Не в продаже",
  "Mahsulot qo'shish": "Добавить товар",
  "Nomi, SKU yoki ID bo'yicha qidirish": "Поиск по названию, SKU или ID",
  "Havolani nusxalash": "Скопировать ссылку",
  "Tahrirlash": "Редактировать",
  "O'chirish": "Удалить",
  "Narx": "Цена",
  "Omborda, dona": "Остаток, шт.",
  "Sotilgan": "Продано",
  "Bu bo'limda mahsulot yo'q": "В этом разделе нет товаров",
  "Hali mahsulot yo'q. Birinchi mahsulotingizni qo'shing — keyin uni videoga biriktirasiz.":
    "Товаров пока нет. Добавьте первый товар — затем прикрепите его к видео.",
  "Mahsulotni tahrirlash": "Редактирование товара",
  "Yangi mahsulot": "Новый товар",
  "Nomi *": "Название *",
  "SKU (artikul)": "SKU (артикул)",
  "Bo'sh qolsa avtomatik beriladi": "Если оставить пустым — присвоится автоматически",
  "Omborda (dona) *": "На складе (шт.) *",
  "Narx (so'm) *": "Цена (сум) *",
  "Eski narx": "Старая цена",
  "Rasmlar (8 tagacha)": "Фото (до 8)",
  "Yuklash": "Загрузить",
  "Qo'shish": "Добавить",
  "Sotuvda (xaridorlarga ko'rinadi)": "В продаже (виден покупателям)",
  "Ayollar uchun palasso shim": "Женские брюки палаццо",
  "Masalan: SHIM-QORA-M": "Например: SHIM-QORA-M",
  "yoki rasm havolasi https://…": "или ссылка на фото https://…",
  "O'lchamlar, material, rang…": "Размеры, материал, цвет…",
  "Rasm qo'shilmagan": "Фото не добавлены",
  "Havola https:// bilan boshlansin": "Ссылка должна начинаться с https://",
  "Ko'pi bilan 8 ta rasm": "Не более 8 фото",
  "Mahsulot qo'shildi": "Товар добавлен",
  "Saqlandi": "Сохранено",
  "O'chirildi": "Удалено",
  "Hali video yo'q.": "Видео пока нет.",
  "Video o'chirildi": "Видео удалено",
  "Video o'chirilsinmi?": "Удалить видео?",
  "Status yangilandi": "Статус обновлён",

  /* add video */
  "Hali mahsulot yo'q.": "Товаров пока нет.",
  ", keyin videoga biriktirasiz.": ", затем прикрепите его к видео.",
  "myshop.uz mahsulotlarim": "Мои товары на myshop.uz",
  "xaridorlar shu yerda buyurtma beradi": "покупатели заказывают прямо здесь",
  "Xaridorlar sizdan to'g'ridan-to'g'ri buyurtma berishi uchun": "Чтобы покупатели заказывали у вас напрямую,",
  "do'kon oching": "откройте магазин",
  "Instagram Reels yoki YouTube Shorts havolasini qo'ying va videodagi mahsulotlarni ko'rsating.":
    "Вставьте ссылку на Instagram Reels или YouTube Shorts и укажите товары из видео.",
  "Video havolasi *": "Ссылка на видео *",
  "Video sarlavhasi *": "Заголовок видео *",
  "Muallif": "Автор",
  "Kategoriya": "Категория",
  "Tashqi havolalar": "Внешние ссылки",
  "Uzum Market · Instagram · Telegram · Sayt": "Uzum Market · Instagram · Telegram · Сайт",
  "＋ Havola qo'shish": "＋ Добавить ссылку",
  "Joylashtirish": "Опубликовать",
  "https://www.instagram.com/reel/… yoki https://youtube.com/shorts/…": "https://www.instagram.com/reel/… или https://youtube.com/shorts/…",
  "Masalan: Yangi yil uchun kechki obrazlar": "Например: вечерние образы на Новый год",
  "O'lchamlar, rang, yetkazib berish…": "Размеры, цвет, доставка…",
  "Ko'pi bilan 12 ta": "Не более 12",
  "Havola": "Ссылка",
  "Mahsulot nomi": "Название товара",
  "Do'kon nomi": "Название магазина",
  "Narx (so'm)": "Цена (сум)",
  "Rasm havolasi": "Ссылка на фото",
  "Palasso shim, beli rezinkali": "Брюки палаццо на резинке",
  "Avtomatik aniqlanadi": "Определяется автоматически",
  "Faqat YouTube Shorts yoki Instagram Reels havolasi qabul qilinadi": "Принимаются только ссылки на YouTube Shorts или Instagram Reels",
  "✓ YouTube Shorts aniqlandi": "✓ Распознано: YouTube Shorts",
  "✓ Instagram Reels aniqlandi": "✓ Распознано: Instagram Reels",
  "Video sarlavhasini kiriting": "Введите заголовок видео",
  "Kamida bitta mahsulotni belgilang yoki havola qo'shing": "Отметьте хотя бы один товар или добавьте ссылку",
  "Video joylashtirildi!": "Видео опубликовано!",

  /* admin */
  "myshop.uz boshqaruvi": "Управление myshop.uz",
  "Statistika": "Статистика",
  "Foydalanuvchilar": "Пользователи",
  "Sotuvchilar": "Продавцы",
  "Do'konlar": "Магазины",
  "Aylanma (yetkazilgan)": "Оборот (доставлено)",
  "Administratorlar": "Администраторы",
  "Bloklangan": "Заблокировано",
  "Barcha rollar": "Все роли",
  "Ism, pochta, telefon, @username…": "Имя, почта, телефон, @username…",
  "Siz": "Вы",
  "Blokdan chiqarish": "Разблокировать",
  "Bloklash": "Заблокировать",
  "Bloklandi": "Заблокирован",
  "Blokdan chiqarildi": "Разблокирован",
  "Faollashtirish": "Активировать",
  "Hech kim topilmadi": "Никто не найден",
  "Do'kon": "Магазин",
  "Rol": "Роль",
  "Holat": "Состояние",
  "Rol o'zgartirildi": "Роль изменена",
  "Egasi": "Владелец",
  "Aylanma": "Оборот",
  "Obunachi": "Подписчики",
  "Hali do'konlar yo'q": "Магазинов пока нет",
  "Do'kon bloklansinmi? Uning videolari va mahsulotlari yashiriladi.": "Заблокировать магазин? Его видео и товары будут скрыты.",
  "Buyurtmalar yo'q": "Заказов нет",
  "Videolar yo'q": "Видео нет",

  /* product editor / variants */
  "Asosiy ma'lumotlar": "Основная информация",
  "Nomi (o'zbekcha) *": "Название (на узбекском) *",
  "Nomi (ruscha) *": "Название (на русском) *",
  "Nomi (o'zbekcha)": "Название на узбекском",
  "Nomi (ruscha)": "Название на русском",
  "SKU (mahsulot uchun)": "SKU для названия товара",
  "Masalan: SHIM-QORA": "Например: SHIM-QORA",
  "Lotin harflari va raqamlar. Bo'sh qolsa avtomatik beriladi. Variantlar SKU si shu asosda yasaladi.": "Латинские буквы и цифры. Если оставить пустым — присвоится автоматически. SKU вариантов строятся на его основе.",
  "Tavsif (o'zbekcha)": "Описание (на узбекском)",
  "Tavsif (ruscha)": "Описание (на русском)",
  "Rasmlar": "Фото",
  "8 tagacha · birinchisi asosiy": "до 8 · первое — главное",
  "Xususiyatlar": "Характеристики",
  "rang, o'lcham… · ko'pi bilan 3 ta": "цвет, размер… · не более 3",
  "Har bir qiymatlar kombinatsiyasi alohida variant bo'ladi — o'z SKU si, narxi va ombor qoldig'i bilan.": "Каждая комбинация значений — отдельный вариант со своим SKU, ценой и остатком.",
  "Narx va ombor": "Цена и остатки",
  "Ko'pi bilan 3 ta xususiyat qo'shish mumkin": "Можно добавить не более 3 характеристик",
  "Xususiyat qo'shish": "Добавить характеристику",
  "Yangi xususiyat qo'shish": "Добавить новую характеристику",
  "Yangi xususiyat": "Новая характеристика",
  "Rang": "Цвет",
  "Kiyim o'lchami": "Размер одежды",
  "Kiyim o'lchami (RUS)": "Размер одежды RUS",
  "Poyabzal o'lchami": "Размер обуви",
  "avtomatik": "автоматически",
  "Hammasiga:": "Для всех:",
  "Omborda": "Остаток",
  "Qo'llash": "Применить",
  "Variant": "Вариант",
  "SKU": "SKU",
  "Narx, so'm *": "Цена, сум *",
  "Eski narx, so'm": "Старая цена, сум",
  "Narx, eski narx yoki ombor sonini kiriting": "Укажите цену, старую цену или остаток",
  "Mahsulot nomini rus tilida ham kiriting": "Укажите название товара и на русском",
  "Masalan: O'lcham": "Например: Размер (узб.)",
  "Xususiyat nomini o'zbek va rus tilida kiriting": "Укажите название характеристики на узбекском и русском",
  "Xususiyat qiymatlari": "Значения характеристики",
  "Qiymat": "Значение (узб.)",
  "Qiymatlarni tanlang": "Выбрать характеристики",
  "Variantni tanlang": "Выберите вариант",
  "Bu variant tugagan": "Этот вариант закончился",
  "Tanlash": "Выбрать",
  "Ko'pi bilan 3 ta xususiyat qo'shish mumkin.": "Можно добавить не более 3 характеристик.",
  /* server messages */
  "Rasm 5 MB dan oshmasin": "Фото не должно превышать 5 МБ",
  "Do'kon manzili 3–30 ta lotin harfi, raqam, '-' yoki '_' dan iborat bo'lsin": "Адрес магазина: 3–30 латинских букв, цифр, «-» или «_»",
  "Do'kon nomini kiriting": "Введите название магазина",
  "Do'kon topilmadi": "Магазин не найден",
  "Do'koningiz bloklangan": "Ваш магазин заблокирован",
  "Eski narx hozirgi narxdan katta bo'lishi kerak": "Старая цена должна быть больше текущей",
  "Faqat yangi (tasdiqlanmagan) buyurtmani bekor qilish mumkin. Sotuvchi bilan bog'laning.":
    "Отменить можно только новый (неподтверждённый) заказ. Свяжитесь с продавцом.",
  "Fayl bo'sh": "Файл пустой",
  "Izoh bo'sh bo'lmasin": "Комментарий не должен быть пустым",
  "Kamida bitta mahsulot qo'shing": "Добавьте хотя бы один товар",
  "Logotip havolasi noto'g'ri": "Неверная ссылка на логотип",
  "Mahsulot soni noto'g'ri": "Неверное количество товара",
  "Mahsulotlar ro'yxati noto'g'ri": "Неверный список товаров",
  "Noto'g'ri holat": "Неверное состояние",
  "Noto'g'ri rol": "Неверная роль",
  "O'z do'koningizdan buyurtma bera olmaysiz": "Нельзя заказывать в своём магазине",
  "O'z rolingizni yoki holatingizni o'zgartira olmaysiz": "Нельзя менять свою роль или состояние",
  "Ombordagi sonini kiriting (0 yoki ko'proq)": "Укажите остаток на складе (0 или больше)",
  "Pochta manzili noto'g'ri": "Неверный адрес почты",
  "Rasm havolasi noto'g'ri": "Неверная ссылка на фото",
  "Rasmlar ro'yxati noto'g'ri": "Неверный список фото",
  "Ruxsat yo'q": "Нет доступа",
  "SKU faqat lotin harflari, raqamlar va - _ . / belgilaridan iborat bo'lsin": "SKU: только латинские буквы, цифры и символы - _ . /",
  "Savat bo'sh": "Корзина пуста",
  "Savatdagi mahsulotlardan biri endi sotuvda yo'q. Savatni yangilang.": "Один из товаров в корзине больше не продаётся. Обновите корзину.",
  "Sizda allaqachon do'kon bor": "У вас уже есть магазин",
  "Telefon raqami noto'g'ri. Namuna: +998 90 123 45 67": "Неверный номер телефона. Пример: +998 90 123 45 67",
  "Video havolasi YouTube Shorts yoki Instagram Reels bo'lishi kerak": "Ссылка должна вести на YouTube Shorts или Instagram Reels",
  "Video sarlavhasi kamida 3 ta belgidan iborat bo'lsin": "Заголовок видео — минимум 3 символа",
  "Yetkazib berish manzilini to'liq yozing (tuman, ko'cha, uy)": "Укажите полный адрес доставки (район, улица, дом)",
  "Yetkazib berish sanasi bugundan 30 kungacha bo'lishi kerak": "Дата доставки — в пределах 30 дней от сегодня",
  "Bu manzil band, boshqasini tanlang": "Этот адрес занят, выберите другой",
  "Buyurtma topilmadi": "Заказ не найден",
  "Faqat JPG, PNG, WEBP yoki GIF rasm yuklash mumkin": "Можно загружать только JPG, PNG, WEBP или GIF",
  "Foydalanuvchi topilmadi": "Пользователь не найден",
  "Ismingizni kiriting": "Введите имя",
  "Mahsulot nomini kiriting": "Введите название товара",
  "Mahsulot topilmadi": "Товар не найден",
  "Narxni kiriting": "Укажите цену",
  "Topilmadi": "Не найдено",
  "Video topilmadi": "Видео не найдено",
  "Yetkazib berish sanasini tanlang": "Выберите дату доставки",
  "Yetkazib berish vaqtini tanlang": "Выберите время доставки",
  "JSON kutilgan": "Ожидался JSON",
  "So'rov juda katta": "Слишком большой запрос",
  "Noto'g'ri JSON": "Неверный JSON",
  "Noto'g'ri so'rov": "Неверный запрос",
  "Serverda xatolik yuz berdi": "Ошибка на сервере",
  "Avval tizimga kiring": "Сначала войдите в систему",
  "Faqat administrator uchun": "Только для администратора",
  "Avval do'kon oching": "Сначала откройте магазин",
  "Hisobingiz bloklangan. Administrator bilan bog'laning.": "Ваш аккаунт заблокирован. Свяжитесь с администратором.",
  "Google orqali kirish sozlanmagan": "Вход через Google не настроен",
  "Google javobi noto'g'ri": "Неверный ответ Google",
  "Google tokenini tekshirib bo'lmadi": "Не удалось проверить токен Google",
  "Google tokeni boshqa ilova uchun berilgan": "Токен Google выдан для другого приложения",
  "Google tokeni noto'g'ri": "Неверный токен Google",
  "Google tokeni eskirgan": "Токен Google устарел",
  "Pochta manzili tasdiqlanmagan": "Адрес почты не подтверждён",
  "Telegram orqali kirish sozlanmagan": "Вход через Telegram не настроен",
  "Telegram javobi noto'g'ri": "Неверный ответ Telegram",
  "Telegram imzosi noto'g'ri": "Неверная подпись Telegram",
  "Telegram ma'lumotlari eskirgan, qaytadan kiring": "Данные Telegram устарели, войдите заново",
};

/* "{}" = any text (translated recursively); value: template string or function(...captures) */
const RU_PATTERNS = [
  ["{} daq oldin", "{} мин назад"],
  ["{} soat oldin", "{} ч назад"],
  ["{} kun oldin", "{} дн. назад"],
  ["obunachi · {} mahsulot", (n) => `подписчиков · ${n} ${plural(n, "товар", "товара", "товаров")}`],
  ["@{} · {} obunachi", (s, n) => `@${s} · ${n} ${plural(n, "подписчик", "подписчика", "подписчиков")}`],
  ["Mahsulotlar ({})", "Товары ({})"],
  ["Videolar ({})", "Видео ({})"],
  ["Izohlar ({})", "Комментарии ({})"],
  ["+{} so'nggi 7 kunda", "+{} за 7 дней"],
  ["{} bloklansinmi? U tizimdan chiqariladi.", "Заблокировать {}? Пользователь будет выведен из системы."],
  ['"{}" bo\'yicha natijalar', "Результаты по запросу «{}»"],
  ["{} ta mahsulot omborda 3 donadan kam qoldi.", (n) => `${n} ${plural(n, "товар", "товара", "товаров")}: на складе меньше 3 шт.`],
  ["+ yana {} ta mahsulot", (n) => `+ ещё ${n} ${plural(n, "товар", "товара", "товаров")}`],
  ["Buyurtma № {}", "Заказ № {}"],
  ["Buyurtma #{}", "Заказ #{}"],
  ["Tanlandi: {}", "Выбрано: {}"],
  ["Status: {}", "Статус: {}"],
  ["→ {}", "→ {}"],
  ["Jami: {}", "Итого: {}"],
  ["«{}» o'chirilsinmi? Videolardagi havolalari ham olib tashlanadi.", "Удалить «{}»? Ссылки на него в видео тоже будут удалены."],
  ["{}-havola", "Ссылка {}"],
  ["Xush kelibsiz, {}!", "Добро пожаловать, {}!"],
  ["Sotuvda: {} dona", "В наличии: {} шт."],
  ["Faqat {} dona qolgan", "Осталось всего {} шт."],
  ["{} ta buyurtma qabul qilindi!", (n) => `Принято заказов: ${n}!`],
  ["{} · ro'yxatdan o'tgan: {}", "{} · зарегистрирован: {}"],
  ["{} sahifasida ko'rish", "Смотреть на {}"],
  ["{}da ochish", "Открыть в {}"],
  ["{} faqat raqam bo'lishi kerak", "{}: допускаются только цифры"],
  ["{} foydalanuvchi nomi noto'g'ri", "{}: неверное имя пользователя"],
  ["{}-mahsulot havolasi noto'g'ri", "Товар {}: неверная ссылка"],
  ["{}-mahsulot rasmi havolasi noto'g'ri", "Товар {}: неверная ссылка на фото"],
  ["{}-mahsulot: myshop.uz da bunday faol mahsulot yo'q", "Товар {}: такого активного товара на myshop.uz нет"],
  ["«{}» holatidan bu holatga o'tkazib bo'lmaydi", "Из статуса «{}» нельзя перейти в этот статус"],
  ["«{}» SKU boshqa mahsulotda bor. Boshqa SKU kiriting.", "SKU «{}» уже есть у другого товара. Введите другой SKU."],
  ["«{}» omborda faqat {} dona qolgan", "«{}»: на складе осталось только {} шт."],
  ["Tanlang: {}", "Выберите: {}"],
  ["«{}» qo'shish", "Добавить «{}»"],
  ["{} ta variant · SKU bo'sh qolsa avtomatik beriladi", "Вариантов: {} · пустой SKU присвоится автоматически"],
  ["Variantlar juda ko'p ({}). Ko'pi bilan {} ta bo'lishi mumkin — qiymatlarni kamaytiring.", "Слишком много вариантов ({}). Допускается не более {} — уменьшите число значений."],
  ["Variantlar juda ko'p ({}). Ko'pi bilan {} ta bo'lishi mumkin", "Слишком много вариантов ({}). Допускается не более {}"],
  ["«{}» xususiyati uchun kamida bitta qiymat qo'shing", "Добавьте хотя бы одно значение для характеристики «{}»"],
  ["«{}» xususiyati ikki marta qo'shilgan", "Характеристика «{}» добавлена дважды"],
  ["«{}» varianti uchun narx kiriting", "Укажите цену для варианта «{}»"],
  ["«{}»: eski narx hozirgi narxdan katta bo'lishi kerak", "«{}»: старая цена должна быть больше текущей"],
  ["«{}» varianti uchun ombordagi sonini kiriting", "Укажите остаток для варианта «{}»"],
  ["«{}» SKU bir nechta variantda takrorlangan", "SKU «{}» повторяется в нескольких вариантах"],
  ["«{}»: variantni (rang, o'lcham…) tanlang", "«{}»: выберите вариант (цвет, размер…)"],
  ["«{}» endi sotuvda yo'q. Savatni yangilang.", "«{}» больше не продаётся. Обновите корзину."],
  ["{} variant", (n) => `${n} ${plural(n, "вариант", "варианта", "вариантов")}`],
  /* generic — keep last */
  ["{} sahifasida ko'rish", "Смотреть на {}"],
  ["{} ko'rish", (n) => `${n} ${plural(n, "просмотр", "просмотра", "просмотров")}`],
  ["{} obunachi", (n) => `${n} ${plural(n, "подписчик", "подписчика", "подписчиков")}`],
  ["{} so'm", "{} сум"],
  ["dan {}", "от {}"],
  ["{} dona", (n) => `${n} шт.`],
  ["{} · {}", "{} · {}"],
];

const compilePatterns = (list) => list.map(([src, dst]) => {
  const re = new RegExp("^" + src.split("{}").map((p) => p.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("(.+?)") + "$");
  return [re, dst];
});
const I18N = {
  ru: { dict: RU, patterns: compilePatterns(RU_PATTERNS) },
  en: { dict: typeof EN === "object" ? EN : {}, patterns: compilePatterns(typeof EN_PATTERNS === "object" ? EN_PATTERNS : []) },
}[LANG];

/** translate one string (no-op in Uzbek mode) */
function tr(s) {
  if (!I18N || !s || !/[A-Za-z]/.test(s)) return s;
  const m = /^(\s*)([\s\S]*?)(\s*)$/.exec(s);
  const core = m[2].replace(/\s+/g, " ");
  let r = I18N.dict[core];
  if (r === undefined) {
    for (const [re, dst] of I18N.patterns) {
      const mm = re.exec(core);
      if (!mm) continue;
      const caps = mm.slice(1).map(tr);
      let i = 0;
      r = typeof dst === "function" ? dst(...caps) : dst.replace(/\{\}/g, () => caps[i++]);
      break;
    }
  }
  return r === undefined ? s : m[1] + r + m[3];
}

if (I18N) {
  const ATTRS = ["placeholder", "title", "aria-label"];
  const SKIP = new Set(["SCRIPT", "STYLE", "TEXTAREA", "CODE"]);
  const noTr = (el) => !el || SKIP.has(el.nodeName) || !!el.closest?.('[translate="no"]');
  const trText = (n) => {
    if (noTr(n.parentElement)) return;   // textarea contents are user input: never translate
    const v = tr(n.nodeValue);
    if (v !== n.nodeValue) n.nodeValue = v;
  };
  const trEl = (el) => {
    if (el.nodeName === "SCRIPT" || el.nodeName === "STYLE" || el.closest?.('[translate="no"]')) return;
    for (const a of ATTRS) {
      const v = el.getAttribute(a);
      if (v) { const t = tr(v); if (t !== v) el.setAttribute(a, t); }
    }
  };
  const trTree = (root) => {
    if (root.nodeType === 3) return trText(root);
    if (root.nodeType !== 1) return;
    trEl(root);
    const w = document.createTreeWalker(root, NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT);
    for (let n = w.nextNode(); n; n = w.nextNode()) n.nodeType === 3 ? trText(n) : trEl(n);
  };
  document.title = tr(document.title);
  trTree(document.body);
  new MutationObserver((muts) => {
    for (const mu of muts) {
      if (mu.type === "childList") mu.addedNodes.forEach(trTree);
      else if (mu.type === "characterData") trText(mu.target);
      else if (mu.type === "attributes") trEl(mu.target);
    }
  }).observe(document.body, { childList: true, subtree: true, characterData: true, attributes: true, attributeFilter: ATTRS });

  const _confirm = window.confirm.bind(window), _prompt = window.prompt.bind(window), _alert = window.alert.bind(window);
  window.confirm = (msg) => _confirm(tr(msg));
  window.prompt = (msg, def) => _prompt(tr(msg), def);
  window.alert = (msg) => _alert(tr(msg));
}
