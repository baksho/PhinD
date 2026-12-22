"""Weekly check: re-read every entry's official page and report what changed.

What it changes on its own, and nothing else:
  * `checked` is set to today only for a page that was read, and whose still-upcoming deadline dates are all on it;
  * a stored status that a passed deadline has made stale is set to what the site already shows (closed / unknown).
What it only reports, for you to decide: unreachable or moved pages, deadlines it can no longer find, dates that
look like new deadlines, and newly listed links (positions, calls) on the pages we track.
"""
import argparse
import collections
import concurrent.futures as cf
import json
import sys
import time
import urllib.parse

sys.path.insert(0, str(__import__("pathlib").Path(__file__).resolve().parent))
import common as c  # noqa: E402


def check(e, page, now_iso, prev):
    """Judge one entry against its fetched page. Returns the result and the entry's links today."""
    r = {"id": e["id"], "name": e["name"], "source": e["source"], "outcome": "verified", "notes": [], "new_dates": [], "new_links": []}
    if page.error or not page.status or not (200 <= page.status < 300):
        r["outcome"] = "blocked" if page.blocked else "unreachable"
        r["notes"].append(page.error or f"HTTP {page.status}")
        return r, None
    bare = lambda u: (urllib.parse.urlparse(u).hostname or "").removeprefix("www.")
    if bare(page.final_url) != bare(e["source"]):  # www.example.org and example.org are the same site
        r["notes"].append(f"moved to {page.final_url}")
        r["outcome"] = "moved"
    if len(page.text) <= 200:
        r["outcome"] = "unreadable" if r["outcome"] == "verified" else r["outcome"]
        r["notes"].append("page has almost no text (probably built by script), so nothing could be verified")
        return r, None
    now_ms = time.time() * 1000
    ahead = [d for d in c.entry_dates(e) if not c.is_past(d, now_ms)]
    missing = [d for d in ahead if not c.date_on_page(page.text, d)]
    if missing:
        if r["outcome"] == "verified":
            r["outcome"] = "date-missing"
        r["notes"].append("deadline not found on the page: " + ", ".join(missing))
    r["dates_confirmed"] = bool(ahead) and not missing
    # Only where it can matter: no upcoming deadline is stored yet (a closed or undated entry), or the stored one has gone from the page.
    if not ahead or missing:
        r["new_dates"] = c.new_dates(page.text, c.all_dates(e), now_iso)
    links = c.relevant_links(page.html, page.final_url)
    if prev is not None:
        r["new_links"] = [(u, t) for u, t in links.items() if u not in set(prev)][:5]
    return r, links


def run(items, now_iso, state, workers=8, delay=1.0, budget_s=1500):
    by_host = collections.defaultdict(list)
    for e in items:
        by_host[urllib.parse.urlparse(e["source"]).hostname].append(e)
    t_end = time.time() + budget_s
    results, links_now = {}, {}

    def work(host_items):
        out = []
        for e in host_items:
            if time.time() > t_end:
                out.append(({"id": e["id"], "name": e["name"], "source": e["source"], "outcome": "skipped", "notes": ["time budget used up"], "new_dates": [], "new_links": []}, None))
                continue
            out.append(check(e, c.fetch(e["source"]), now_iso, state.get(e["id"])) )
            time.sleep(delay)
        return out

    with cf.ThreadPoolExecutor(workers) as ex:
        for out in ex.map(work, by_host.values()):
            for r, links in out:
                results[r["id"]] = r
                if links is not None:
                    links_now[r["id"]] = links
    return results, links_now


def apply(items, results, links_now, state, now_iso):
    """Write back the only things the check may change. Returns the list of status changes."""
    now_ms = time.time() * 1000
    changes, upgraded = [], []
    for e in items:
        r = results.get(e["id"])
        if r and r["outcome"] == "verified":
            e["checked"] = now_iso
            # An Unconfirmed entry whose upcoming deadlines are all on its official page is now confirmed.
            if e["via"] == "search excerpt" and r.get("dates_confirmed"):
                e["via"] = "page"
                upgraded.append(e["name"])
        new_status = c.computed_status(e, now_ms)
        if new_status != e["status"]:
            changes.append((e["name"], e["status"], new_status))
            e["status"] = new_status
    for k, links in links_now.items():
        state[k] = sorted(links)[:400]
    return changes, upgraded


def report(results, changes, now_iso, upgraded=()):
    by = collections.defaultdict(list)
    for r in results.values():
        by[r["outcome"]].append(r)
    link = lambda r: f"[{r['name']}]({r['source']})"
    L = [f"# Weekly check, {now_iso}", "", f"{len(results)} pages checked. "
         f"Verified and re-dated: **{len(by['verified'])}**. Need a look: **{sum(len(by[k]) for k in ('date-missing', 'unreachable', 'blocked', 'moved', 'unreadable'))}**.", ""]
    if upgraded:
        L += ["## Now confirmed from the page (was Unconfirmed)", ""] + [f"- {n}" for n in upgraded] + [""]
    if changes:
        L += ["## Status updated automatically", ""] + [f"- {n}: {a} to {b} (a deadline has passed)" for n, a, b in changes] + [""]
    nd = [r for r in results.values() if r["new_dates"]]
    if nd:
        L += ["## Possible new dates", "", "A date next to a deadline-like word that the entry does not have yet. Check the page, then add it with the Owner panel.", ""]
        for r in nd:
            for iso, ctx in r["new_dates"]:
                L.append(f"- {link(r)}: **{iso}**, \"{ctx[:200]}\"")
        L.append("")
    nl = [r for r in results.values() if r["new_links"]]
    if nl:
        L += ["## New links on tracked pages", "", "Links about positions, calls or deadlines that were not on the page last week.", ""]
        for r in nl:
            L.append(f"- {link(r)}")
            L += [f"  - [{t or u}]({u})" for u, t in r["new_links"]]
        L.append("")
    for key, title in (("date-missing", "Deadline no longer found on the page"), ("moved", "Page moved to another address"),
                       ("unreachable", "Unreachable"), ("blocked", "Blocked the checker (not necessarily gone)"),
                       ("unreadable", "Built by script, could not be read"), ("skipped", "Skipped (time budget)")):
        if by[key]:
            L += [f"## {title} ({len(by[key])})", ""] + [f"- {link(r)}: {'; '.join(r['notes'])}" for r in by[key]] + [""]
    text = "\n".join(L)
    return text if len(text) < 60000 else text[:60000] + "\n\n_(report cut)_"


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--report", default="report.md")
    ap.add_argument("--only", default="", help="comma-separated ids, for trying it out")
    ap.add_argument("--delay", type=float, default=1.0)
    a = ap.parse_args()
    items = c.load()
    state = json.loads(c.STATE.read_text()) if c.STATE.exists() else {}
    now_iso = c.today()
    subset = [e for e in items if not a.only or e["id"] in a.only.split(",")]
    results, links_now = run(subset, now_iso, state, delay=a.delay)
    changes, upgraded = apply(items, results, links_now, state, now_iso)
    c.save(items)
    c.STATE.parent.mkdir(parents=True, exist_ok=True)
    c.STATE.write_text(json.dumps(state, indent=1, sort_keys=True) + "\n")
    text = report(results, changes, now_iso, upgraded)
    open(a.report, "w", encoding="utf-8").write(text)
    counts = collections.Counter(r["outcome"] for r in results.values())
    print(json.dumps(counts))


if __name__ == "__main__":
    main()
