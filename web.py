"""Kichik marshrutlash (routing) qatlami: @route dekoratori, Request va xatolar."""

import re

ROUTES = []  # (method, compiled regex, handler, role, raw_body)


class HttpError(Exception):
    def __init__(self, status, message):
        super().__init__(message)
        self.status = status
        self.message = message


def fail(message, status=400):
    raise HttpError(status, message)


def route(method, pattern, role=None, raw=False):
    """role: None (ochiq), 'user' (kirgan), 'seller' (do'koni bor), 'staff' (admin yoki moderator), 'admin'."""
    def deco(fn):
        ROUTES.append((method, re.compile(pattern), fn, role, raw))
        return fn
    return deco


class FileResult:
    """a route may return this instead of JSON: a file download"""
    def __init__(self, data, filename, ctype="application/octet-stream"):
        self.data, self.filename, self.ctype = data, filename, ctype


class Redirect:
    """a route may return this: 302 to another page (OAuth flows)"""
    def __init__(self, url):
        self.url = url


class Request:
    def __init__(self, method, path, query, body, raw, c, user, cookies, headers):
        self.method = method
        self.path = path
        self.query = query        # dict: name -> first value
        self.body = body          # parsed JSON (dict) or {}
        self.raw = raw            # bytes, only for raw routes
        self.c = c                # sqlite connection (one transaction per request)
        self.user = user          # sqlite Row or None
        self.cookies = cookies
        self.headers = headers
        self.set_cookies = []     # Set-Cookie header values
        self.shop = None          # the shop of 'seller' routes (own, or the one a manager works in)
        self.member = False       # True: staff of req.shop, not its owner
        self.member_role = None   # manager | seller (team.ROLES)
        self.ip = ""              # client address (set by the server)

    def q(self, name, default=""):
        return self.query.get(name, default)


def s(v, limit):
    """Trimmed string, cut to limit."""
    return str(v if v is not None else "").strip()[:limit]


def money(v):
    """So'm amount; None if empty; raises ValueError on junk."""
    raw = re.sub(r"[\s']", "", str(v if v is not None else ""))
    if not raw:
        return None
    n = int(raw)
    if not 0 <= n <= 10_000_000_000:
        raise ValueError
    return n


def own(req, table, row_id, missing, status=404):
    """The shop's own row of `table` (a name written in code, never taken from the request), else fail."""
    r = req.c.execute(f"SELECT * FROM {table} WHERE id=? AND shop_id=?", (to_int(row_id), req.shop["id"])).fetchone()
    if not r:
        fail(missing, status)
    return r


def to_int(v, default=0, lo=None, hi=None):
    try:
        n = int(v)
    except (TypeError, ValueError):
        return default
    if lo is not None:
        n = max(lo, n)
    if hi is not None:
        n = min(hi, n)
    return n
