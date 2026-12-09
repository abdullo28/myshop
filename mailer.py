"""Xat yuborish (SMTP): ro'yxatdan o'tish va parolni tiklash kodlari.

Sozlamalar admin panelda (Tizim → API kalitlari → «Pochta (SMTP)») yoki muhit o'zgaruvchilarida:
SMTP_HOST, SMTP_PORT (587 — STARTTLS, 465 — SSL), SMTP_USER, SMTP_PASSWORD, SMTP_FROM.
Hetzner yangi serverlarda 25 va 465 portlarni yopib qo'yadi — 587 dan foydalaning.
"""

import smtplib
import ssl
from email.message import EmailMessage
from email.utils import formataddr, make_msgid

HOST = ""
PORT = ""
USER = ""
PASSWORD = ""
FROM = ""


class MailError(Exception):
    pass


def enabled():
    return bool(HOST and (FROM or USER))


def sender():
    return FROM or USER


def send(to, subject, text, html=None):
    if not enabled():
        raise MailError("SMTP sozlanmagan")
    msg = EmailMessage()
    addr = sender()
    msg["From"] = addr if "<" in addr else formataddr(("myshop.uz", addr))
    msg["To"] = to
    msg["Subject"] = subject
    msg["Message-ID"] = make_msgid(domain=(addr.rsplit("@", 1)[-1].strip("> ") or "myshop.uz"))
    msg.set_content(text)
    if html:
        msg.add_alternative(html, subtype="html")
    port = int(PORT or 587)
    ctx = ssl.create_default_context()
    try:
        if port == 465:
            server = smtplib.SMTP_SSL(HOST, port, timeout=20, context=ctx)
        else:
            server = smtplib.SMTP(HOST, port, timeout=20)
        with server:
            if port != 465:
                server.starttls(context=ctx)
            if USER:
                server.login(USER, PASSWORD)
            server.send_message(msg)
    except smtplib.SMTPAuthenticationError as e:
        raise MailError("SMTP login yoki parol noto'g'ri") from e
    except (smtplib.SMTPException, OSError) as e:
        raise MailError(f"Xat yuborilmadi: {type(e).__name__}: {e}"[:300]) from e
