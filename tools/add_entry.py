"""Add one entry (lab, programme, position or conference) to site/data/entries.json.

Input is JSON from the Owner panel (env ENTRY_JSON) or the text of the 'Add entry' issue form (env ISSUE_BODY).
Every rule the site's tests enforce is checked here first, so a bad entry is refused with a reason and nothing is written.
"""
import collections
import datetime as dt
import json
import os
import pathlib
import re
import sys
import time
import unicodedata
import urllib.parse

sys.path.insert(0, str(pathlib.Path(__file__).resolve().parent))
import common as c  # noqa: E402

TYPES = {"programme", "position", "lab", "conference"}
EMAIL = re.compile(r"[\w.+-]+@[\w-]+\.\w+")
LABELS = {  # issue-form label -> key
    "Type": "type", "Name": "name", "City": "city", "Country": "country", "Official page": "source", "Note": "note",
    "Region (only if the country is new)": "region", "Latitude (only if the city is new)": "lat", "Longitude (only if the city is new)": "lon",
    "Deadline": "deadline", "Deadline label": "deadline_label", "Applications reopen": "opens",
    "Conference start": "start", "Conference end": "end", "Research area (conference)": "area",
    "Abstract deadline": "abstract_deadline", "Full paper deadline": "paper_deadline", "Time zone of the deadlines": "tz",
    "Confirm": "confirm_host",
}


class Refused(Exception):
    pass


def parse_issue(body):
    out, key = {}, None
    for part in re.split(r"(?m)^### +", body or ""):
        if not part.strip():
            continue
        head, _, val = part.partition("\n")
        k = LABELS.get(head.strip())
        val = val.strip()
        if not k:
            continue
        if k == "confirm_host":
            out[k] = "[x]" in val.lower()
        elif val and val != "_No response_":
            out[k] = val
    return out


def official_hosts():
    txt = c.TESTS.read_text(encoding="utf-8")
    block = re.search(r"OFFICIAL = \{(.*?)\n\}", txt, re.S).group(1)
    return set(re.findall(r'"([^"]+)"', block))


def add_official_host(host):
    txt = c.TESTS.read_text(encoding="utf-8")
    m = re.search(r"(OFFICIAL = \{.*?\n)(\})", txt, re.S)
    c.TESTS.write_text(txt[: m.end(1)] + f'    "{host}",\n' + txt[m.start(2):], encoding="utf-8")


def atlas_countries():
    atlas = json.loads((c.ROOT / "site/vendor/countries-50m.json").read_text(encoding="utf-8"))
    return {g["properties"]["name"] for g in atlas["objects"]["countries"]["geometries"]}


def slug(name):
    s = unicodedata.normalize("NFKD", name).encode("ascii", "ignore").decode().lower()
    return re.sub(r"[^a-z0-9]+", "-", s).strip("-")[:60] or "entry"


def iso(v, what):
    try:
        return dt.date.fromisoformat(v).isoformat()
    except (TypeError, ValueError):
        raise Refused(f"{what} must be a date like 2027-01-15, got {v!r}")


def build(inp, items, page, now_iso, hosts, countries):
    """Returns (entry, warnings, host_to_add)."""
    g = lambda k: (inp.get(k) or "").strip() if isinstance(inp.get(k), str) else inp.get(k)
    warnings = []
    typ = g("type")
    if typ not in TYPES:
        raise Refused(f"type must be one of {sorted(TYPES)}")
    name, city, country, note = g("name"), g("city"), g("country"), g("note")
    if not name or len(name) > 120:
        raise Refused("name is required (up to 120 characters)")
    if not city:
        raise Refused("city is required")
    if country not in countries:
        raise Refused(f"country {country!r} is not on the map's list; use the name as the map writes it, e.g. 'United States of America'")
    if not note or len(note) > 400:
        raise Refused("note is required (up to 400 characters)")
    if EMAIL.search(" ".join(str(v) for v in inp.values())):
        raise Refused("no email addresses are stored")
    src = g("source") or ""
    u = urllib.parse.urlparse(src)
    if u.scheme != "https" or not u.hostname:
        raise Refused("the official page must be an https link")
    for e in items:
        if e["source"].rstrip("/") == src.rstrip("/"):
            raise Refused(f"that page is already on the map as '{e['id']}'")

    # region and coordinates: reuse what the map already knows
    region = g("region")
    if not region:
        same = collections.Counter(e["region"] for e in items if e.get("country") == country)
        if not same:
            raise Refused("this country is new to the map, so say its region (de, eu, mena, na, apac or other)")
        region = same.most_common(1)[0][0]
    if region not in {"de", "eu", "mena", "na", "apac", "other"}:
        raise Refused("region must be de, eu, mena, na, apac or other")
    lat, lon = g("lat"), g("lon")
    if lat in (None, "") or lon in (None, ""):
        known = next((e for e in items if e.get("country") == country and e["city"].lower() == city.lower() and "lon" in e), None)
        if not known:
            raise Refused("this city is new to the map, so give its latitude and longitude")
        lat, lon = known["lat"], known["lon"]
    try:
        lat, lon = float(lat), float(lon)
    except ValueError:
        raise Refused("latitude and longitude must be numbers")
    if not (-90 <= lat <= 90 and -180 <= lon <= 180):
        raise Refused("latitude/longitude out of range")

    e = {"id": "", "type": typ, "region": region, "name": name, "city": city, "status": "unknown", "note": note,
         "source": src, "checked": now_iso, "via": "page", "lon": round(lon, 2), "lat": round(lat, 2)}
    if typ == "conference":
        if not g("area"):
            raise Refused("a conference needs its research area")
        e["area"] = g("area")
        if bool(g("start")) != bool(g("end")):
            raise Refused("give both the start and the end date, or neither")
        if g("start"):
            e["start"], e["end"] = iso(g("start"), "start"), iso(g("end"), "end")
            if e["start"] > e["end"]:
                raise Refused("the conference ends before it starts")
        ds = []
        for key, kind in (("abstract_deadline", "abstract"), ("paper_deadline", "paper")):
            if g(key):
                d = {"kind": kind, "date": iso(g(key), key)}
                if g("tz") in ("AoE", "ET"):
                    d["tz"] = g("tz")
                ds.append(d)
        if ds:
            e["deadlines"] = ds
    else:
        if g("deadline"):
            e["deadline"] = iso(g("deadline"), "deadline")
            e["deadline_label"] = g("deadline_label") or "Application deadline"
        if g("opens"):
            e["opens"] = iso(g("opens"), "opens")
    e["country"] = country
    now_ms = time.time() * 1000
    if typ == "conference":
        e["status"] = c.computed_status(e, now_ms)
    elif e.get("deadline"):
        e["status"] = "closed" if c.is_past(e["deadline"], now_ms) else "open"
    else:
        e["status"] = "unknown"

    # a unique id
    base, n, ids = slug(name), 2, {x["id"] for x in items}
    e["id"] = base
    while e["id"] in ids:
        e["id"], n = f"{base}-{n}", n + 1

    # the website must be the organisation's own
    host = u.hostname
    host_to_add = None
    if host not in hosts:
        if not inp.get("confirm_host"):
            raise Refused(f"{host} is not on the list of official hosts. If it belongs to the organisation itself, tick the confirmation and send it again")
        host_to_add = host

    # verified from the page, or marked Unconfirmed
    dates = c.entry_dates(e)
    if page is None or not page.ok:
        e["via"] = "search excerpt"
        warnings.append("the page could not be read, so the entry is marked Unconfirmed")
    else:
        missing = [d for d in dates if not c.date_on_page(page.text, d)]
        if missing:
            e["via"] = "search excerpt"
            warnings.append("these dates are not on the page, so the entry is marked Unconfirmed: " + ", ".join(missing))
    return e, warnings, host_to_add


def main():
    raw = os.environ.get("ENTRY_JSON")
    try:
        inp = json.loads(raw) if raw else parse_issue(os.environ.get("ISSUE_BODY", ""))
        if not isinstance(inp, dict) or not inp:
            raise Refused("no entry was given")
        items = c.load()
        page = c.fetch(inp.get("source", "")) if str(inp.get("source", "")).startswith("https://") else None
        e, warnings, host = build(inp, items, page, c.today(), official_hosts(), atlas_countries())
    except Refused as ex:
        msg = f"Not added: {ex}"
        print(msg)
        if os.environ.get("GITHUB_ACTIONS"):
            print(f"::error title=Not added::{ex}")  # shown by GitHub next to the failed job, and read by the Owner panel
        pathlib.Path("add-result.md").write_text(msg + "\n", encoding="utf-8")
        sys.exit(1)
    if host:
        add_official_host(host)
    items.append(e)
    c.save(items)
    msg = f"Added **{e['name']}** (`{e['id']}`, {e['type']}, {e['city']}), {'verified from the page' if e['via'] == 'page' else 'marked Unconfirmed'}."
    if warnings:
        msg += "\n\n" + "\n".join(f"- {w}" for w in warnings)
    if host:
        msg += f"\n\nThe host `{host}` was added to the official list on your confirmation."
    print(msg)
    pathlib.Path("add-result.md").write_text(msg + "\n", encoding="utf-8")


if __name__ == "__main__":
    main()
