"""Shared helpers for the weekly check and the add-entry tool. Standard library only."""
import datetime as dt
import html
import json
import os
import pathlib
import re
import ssl
import urllib.error
import urllib.parse
import urllib.request

ROOT = pathlib.Path(__file__).resolve().parents[1]
DATA = pathlib.Path(os.environ.get("PHIND_DATA") or ROOT / "site/data/entries.json")
STATE = pathlib.Path(os.environ.get("PHIND_STATE") or ROOT / "tools/state/links.json")
TESTS = pathlib.Path(os.environ.get("PHIND_TESTS") or ROOT / "tests/test_site.py")
UA = "PhinD-checker/1.0 (+https://github.com/baksho/PhinD)"

EN = ["january", "february", "march", "april", "may", "june", "july", "august", "september", "october", "november", "december"]
EN_ABBR = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"]
DE = ["januar", "februar", "märz", "april", "mai", "juni", "juli", "august", "september", "oktober", "november", "dezember"]
MONTH = {}
for i, names in enumerate(zip(EN, EN_ABBR, DE), 1):
    for n in names:
        MONTH[n] = i
MONTH["sept"] = 9
MONTH["maerz"] = 3
MONTH_RE = "(?:" + "|".join(sorted(MONTH, key=len, reverse=True)) + ")"


def load():
    return json.loads(DATA.read_text(encoding="utf-8"))


def save(items):
    DATA.write_text(json.dumps(items, ensure_ascii=False, indent=1) + "\n", encoding="utf-8")


def today():
    return dt.datetime.now(dt.timezone.utc).date().isoformat()


# ---------- fetching ----------
class Page:
    def __init__(self, url, status=None, final_url=None, html_text="", error=None):
        self.url, self.status, self.final_url, self.html, self.error = url, status, final_url or url, html_text, error
        self.text = visible_text(html_text)

    @property
    def ok(self):
        return self.error is None and self.status is not None and 200 <= self.status < 300 and len(self.text) > 200

    @property
    def blocked(self):
        return self.status in (401, 403, 429, 999)


def fetch(url, timeout=20, max_bytes=2_000_000):
    req = urllib.request.Request(url, headers={"User-Agent": UA, "Accept": "text/html,application/xhtml+xml,*/*;q=0.5", "Accept-Language": "en"})
    try:
        with urllib.request.urlopen(req, timeout=timeout, context=ssl.create_default_context()) as r:
            raw = r.read(max_bytes)
            charset = r.headers.get_content_charset() or "utf-8"
            return Page(url, r.status, r.geturl(), raw.decode(charset, errors="replace"))
    except urllib.error.HTTPError as e:
        return Page(url, e.code, error=f"HTTP {e.code}")
    except Exception as e:  # timeouts, DNS, TLS, resets
        return Page(url, error=type(e).__name__ + (": " + str(e)[:80] if str(e) else ""))


def visible_text(h):
    h = re.sub(r"(?is)<(script|style|noscript|template)\b.*?</\1>", " ", h or "")
    h = re.sub(r"(?s)<!--.*?-->", " ", h)
    h = re.sub(r"(?s)<[^>]+>", " ", h)
    return re.sub(r"\s+", " ", html.unescape(h)).strip()


# ---------- dates ----------
def date_forms(iso):
    """Regexes that match one date written out in common ways: (strong with year, weak without a year)."""
    y, m, d = (int(x) for x in iso.split("-"))
    mn = r"(?:" + "|".join(sorted({k for k, v in MONTH.items() if v == m}, key=len, reverse=True)) + r")"
    day = rf"0?{d}(?:st|nd|rd|th)?"
    strong = [
        rf"\b{y}-{m:02d}-{d:02d}\b",
        rf"(?<!\d){day}\.?\s+(?:of\s+)?{mn}\.?,?\s+{y}\b",
        rf"\b{mn}\.?\s+{day},?\s+{y}\b",
        rf"(?<!\d)0?{d}\.\s*0?{m}\.\s*{y}\b",
        rf"(?<!\d)0?{d}/0?{m}/{y}\b",
        rf"(?<!\d)0?{m}/0?{d}/{y}\b",
    ]
    weak = [rf"(?<!\d){day}\.?\s+(?:of\s+)?{mn}\b", rf"\b{mn}\.?\s+{day}(?!\d)"]
    return [re.compile(p, re.I) for p in strong], [re.compile(p, re.I) for p in weak]


def date_on_page(text, iso):
    """'year' if written with its year, 'day-month' if only day and month, else None."""
    strong, weak = date_forms(iso)
    if any(p.search(text) for p in strong):
        return "year"
    if any(p.search(text) for p in weak):
        return "day-month"
    return None


_DATE_PATTERNS = [
    (re.compile(r"\b(20\d\d)-(\d\d)-(\d\d)\b"), lambda g: (int(g[0]), int(g[1]), int(g[2]))),
    (re.compile(rf"(?<!\d)(\d{{1,2}})(?:st|nd|rd|th)?\.?\s+(?:of\s+)?({MONTH_RE})\.?,?\s+(20\d\d)\b", re.I), lambda g: (int(g[2]), MONTH[g[1].lower()], int(g[0]))),
    (re.compile(rf"\b({MONTH_RE})\.?\s+(\d{{1,2}})(?:st|nd|rd|th)?,?\s+(20\d\d)\b", re.I), lambda g: (int(g[2]), MONTH[g[0].lower()], int(g[1]))),
    (re.compile(r"(?<!\d)(\d{1,2})\.\s*(\d{1,2})\.\s*(20\d\d)\b"), lambda g: (int(g[2]), int(g[1]), int(g[0]))),
]


def iter_dates(text):
    for pat, conv in _DATE_PATTERNS:
        for m in pat.finditer(text):
            try:
                y, mo, d = conv(m.groups())
                yield dt.date(y, mo, d).isoformat(), m.start(), m.end()
            except ValueError:
                continue


# A date counts as a possible deadline when the words just before it say so, and do not say something else.
DEADLINE_WORDS = re.compile(r"deadline|submission|submit|\bdue\b|apply by|(?:open|apply|applications?)\s+until|closing date|closes|bewerbungsfrist|einreichung", re.I)
NOT_A_DEADLINE = re.compile(r"notif|camera|rebuttal|registration|decision|release|review|discussion|result|final version|opens|accept|announce|answer|workshop|tutorial|poster|award|conference dates", re.I)


def new_dates(text, known, now_iso, horizon_days=800, limit=3):
    """Future dates written right after a deadline-like label and not yet in the entry."""
    now = dt.date.fromisoformat(now_iso)
    out, seen = [], set(known)
    for iso, s, e in iter_dates(text):
        d = dt.date.fromisoformat(iso)
        if iso in seen or d < now or (d - now).days > horizon_days:
            continue
        left = re.split(r"(?:\.\s|;\s|\|)", text[max(0, s - 50): s])[-1]
        if not DEADLINE_WORDS.search(left) or NOT_A_DEADLINE.search(left):
            continue
        seen.add(iso)
        out.append((iso, re.sub(r"\s+", " ", text[max(0, s - 60): e + 25]).strip()))
        if len(out) >= limit:
            break
    return out


def entry_dates(e):
    """Dates an entry states for a deadline (these must still be on its page)."""
    ds = []
    if e["type"] == "conference":
        ds += [d["date"] for d in e.get("deadlines", []) if d["kind"] != "extra"]
    elif e.get("deadline"):
        ds.append(e["deadline"])
    return ds


def all_dates(e):
    ds = entry_dates(e) + [e[k] for k in ("opens", "start", "end") if e.get(k)]
    ds += [d["date"] for d in e.get("deadlines", [])]
    return sorted(set(ds))


# ---------- links ----------
LINK_WORDS = re.compile(r"phd|ph\.d|doctoral|doctorate|promotion|vacanc|position|opening|job|career|call for|cfp|deadline|apply|application|fellowship|stellen", re.I)
_A = re.compile(r"""(?is)<a\b[^>]*?href\s*=\s*["']([^"']+)["'][^>]*>(.*?)</a>""")


def relevant_links(page_html, base):
    out = {}
    for href, label in _A.findall(page_html or ""):
        href = html.unescape(href).strip()
        if href.startswith(("#", "mailto:", "tel:", "javascript:")):
            continue
        url = urllib.parse.urljoin(base, href).split("#")[0]
        if not url.startswith("http"):
            continue
        text = visible_text(label)[:120]
        if LINK_WORDS.search(text) or LINK_WORDS.search(urllib.parse.urlparse(url).path):
            out.setdefault(url, text)
    return out


# ---------- statuses ----------
def is_past(iso, now_ms):
    t = dt.datetime.fromisoformat(iso).replace(tzinfo=dt.timezone.utc).timestamp() * 1000
    return t + 36 * 3600000 <= now_ms


def computed_status(e, now_ms):
    """Same rule as statusOf in site/logic.js."""
    if e["type"] == "conference":
        main = [d for d in e.get("deadlines", []) if d["kind"] != "extra"]
        if not main:
            return "unknown"
        return "open" if any(not is_past(d["date"], now_ms) for d in main) else "closed"
    if e.get("deadline") and is_past(e["deadline"], now_ms):
        return "closed"
    return e["status"]
