import json
import pathlib
import shutil
import subprocess
import sys
import time
import unittest

ROOT = pathlib.Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "tools"))
import add_entry as ae  # noqa: E402
import common as c  # noqa: E402
import refresh as rf  # noqa: E402

LOREM = "Lorem ipsum dolor sit amet. " * 20


def page(body, status=200, url="https://lab.example.org/jobs"):
    return c.Page(url, status, url, f"<html><body><p>{LOREM}</p>{body}</body></html>")


class Dates(unittest.TestCase):
    def test_forms(self):
        for text in ("Deadline: 14 January 2027", "Deadline January 14th, 2027", "due 14 Jan 2027", "bis 14.01.2027",
                     "2027-01-14", "14. Januar 2027", "1/14/2027", "14/01/2027"):
            self.assertEqual(c.date_on_page(text, "2027-01-14"), "year", text)
        self.assertEqual(c.date_on_page("applications close on 14 January", "2027-01-14"), "day-month")
        self.assertIsNone(c.date_on_page("applications close on 15 January 2027", "2027-01-14"))
        self.assertIsNone(c.date_on_page("call 114 January 20271", "2027-01-14"))

    def test_new_dates(self):
        text = "Submission deadline: 3 March 2027. Notification: 1 May 2027. The old deadline was 2 May 2020. Registration deadline 9 June 2027."
        got = c.new_dates(text, ["2027-01-14"], "2026-12-20")
        self.assertEqual([d for d, _ in got], ["2027-03-03"])
        self.assertEqual(c.new_dates(text, ["2027-03-03"], "2026-12-20"), [])
        self.assertEqual(c.new_dates("Submission deadline: 3 March 2027", [], "2027-03-04"), [])

    def test_new_dates_ignore_other_kinds_of_dates(self):
        cases = {
            "Abstract Deadline February 16, 2027 Abstract Notifications March 9, 2027": ["2027-02-16"],
            "Camera-ready deadline February 12, 2027": [],
            "All applicants will receive an answer about their application by December 31, 2026": [],
            "Rebuttal submission deadline February 26, 2027 Reviews release April 23, 2027": [],
            "Tutorial proposal deadline 15 February 2027": [],
        }
        for text, want in cases.items():
            self.assertEqual([d for d, _ in c.new_dates(text, [], "2026-12-20")], want, text)
        self.assertEqual([d for d, _ in c.new_dates("Applications are open until January 21, 2027", [], "2026-12-20")], ["2027-01-21"])
        self.assertEqual([d for d, _ in c.new_dates("Abstract Notifications March 9, 2027", [], "2026-12-20")], [])
        self.assertEqual([d for d, _ in c.new_dates("Camera-ready deadline February 12, 2027", [], "2026-12-20")], [])

    def test_links(self):
        h = '<a href="/phd">PhD positions</a><a href="#top">apply</a><a href="mailto:x@y.z">job</a><a href="/about">About us</a><a href="https://o.org/cfp">Call</a>'
        got = c.relevant_links(h, "https://lab.example.org/")
        self.assertEqual(set(got), {"https://lab.example.org/phd", "https://o.org/cfp"})


class Check(unittest.TestCase):
    def entry(self, **kw):
        e = {"id": "x", "type": "programme", "name": "X", "source": "https://lab.example.org/jobs", "status": "open", "checked": "2026-01-01", "via": "page", "deadline": "2099-01-14", "deadline_label": "d"}
        e.update(kw)
        return e

    def test_verified_when_date_found(self):
        r, links = rf.check(self.entry(), page("Deadline 14 January 2099"), "2026-12-20", ["old"])
        self.assertEqual(r["outcome"], "verified")

    def test_date_missing(self):
        r, _ = rf.check(self.entry(), page("Deadline 15 January 2099"), "2026-12-20", None)
        self.assertEqual(r["outcome"], "date-missing")

    def test_past_deadline_is_not_required_on_page(self):
        r, _ = rf.check(self.entry(deadline="2020-01-14"), page("nothing"), "2026-12-20", None)
        self.assertEqual(r["outcome"], "verified")

    def test_unreachable_blocked_moved_unreadable(self):
        self.assertEqual(rf.check(self.entry(), c.Page("u", error="TimeoutError"), "2026-12-20", None)[0]["outcome"], "unreachable")
        self.assertEqual(rf.check(self.entry(), c.Page("u", 404, error="HTTP 404"), "2026-12-20", None)[0]["outcome"], "unreachable")
        self.assertEqual(rf.check(self.entry(), c.Page("u", 403, error="HTTP 403"), "2026-12-20", None)[0]["outcome"], "blocked")
        moved = c.Page("u", 200, "https://other.org/x", page("Deadline 14 January 2099").html)
        self.assertEqual(rf.check(self.entry(), moved, "2026-12-20", None)[0]["outcome"], "moved")
        www = c.Page("u", 200, "https://www.lab.example.org/jobs", page("Deadline 14 January 2099").html)
        self.assertEqual(rf.check(self.entry(), www, "2026-12-20", None)[0]["outcome"], "verified")
        self.assertEqual(rf.check(self.entry(), c.Page("u", 200, "https://lab.example.org/jobs", "<html><body>hi</body></html>"), "2026-12-20", None)[0]["outcome"], "unreadable")

    def test_new_dates_only_where_they_can_matter(self):
        text = "Submission deadline: 3 March 2099"
        r, _ = rf.check(self.entry(), page("Deadline 14 January 2099 " + text), "2026-12-20", None)
        self.assertEqual(r["new_dates"], [])  # open entry whose deadline is confirmed
        r, _ = rf.check(self.entry(deadline=None), page(text), "2026-12-20", None)
        self.assertEqual(len(r["new_dates"]), 0)  # beyond the 800 day horizon, so none; below uses a nearer date
        near = "Submission deadline: 3 March 2027"
        r, _ = rf.check(self.entry(deadline=None), page(near), "2026-12-20", None)
        self.assertEqual([d for d, _ in r["new_dates"]], ["2027-03-03"])
        r, _ = rf.check(self.entry(deadline="2027-02-01"), page(near), "2026-12-20", None)
        self.assertEqual(r["outcome"], "date-missing")
        self.assertEqual([d for d, _ in r["new_dates"]], ["2027-03-03"])

    def test_new_links_need_a_baseline(self):
        body = '<a href="/phd-2">PhD position 2</a>'
        r, links = rf.check(self.entry(deadline=None), page(body), "2026-12-20", None)
        self.assertEqual(r["new_links"], [])
        r, _ = rf.check(self.entry(deadline=None), page(body), "2026-12-20", [])
        self.assertEqual(len(r["new_links"]), 1)

    def test_apply_only_touches_verified_and_stale_status(self):
        a, b = self.entry(id="a"), self.entry(id="b", deadline="2020-01-01", status="open")
        c_ = self.entry(id="c")
        results = {"a": {"outcome": "verified"}, "b": {"outcome": "unreachable"}, "c": {"outcome": "date-missing"}}
        state = {}
        changes, upgraded = rf.apply([a, b, c_], results, {"a": {"https://z/1": "t"}}, state, "2026-12-20")
        self.assertEqual(a["checked"], "2026-12-20")
        self.assertEqual(b["checked"], "2026-01-01")
        self.assertEqual(c_["checked"], "2026-01-01")
        self.assertEqual(b["status"], "closed")
        self.assertEqual(changes, [("X", "open", "closed")])
        self.assertEqual(state, {"a": ["https://z/1"]})
        self.assertEqual(upgraded, [])

    def test_unconfirmed_becomes_confirmed_only_when_dates_are_on_the_page(self):
        e = self.entry(id="u", via="search excerpt")
        r, _ = rf.check(e, page("Deadline 14 January 2099"), "2026-12-20", None)
        self.assertTrue(r["dates_confirmed"])
        _, up = rf.apply([e], {"u": r}, {}, {}, "2026-12-20")
        self.assertEqual((e["via"], up), ("page", ["X"]))
        lab = self.entry(id="l", via="search excerpt", deadline=None)
        r, _ = rf.check(lab, page("anything"), "2026-12-20", None)
        self.assertFalse(r["dates_confirmed"])
        rf.apply([lab], {"l": r}, {}, {}, "2026-12-20")
        self.assertEqual(lab["via"], "search excerpt")

    def test_report_mentions_each_group(self):
        results = {"a": {"id": "a", "name": "A", "source": "https://a", "outcome": "date-missing", "notes": ["n"], "new_dates": [("2099-01-01", "deadline 1 January 2099")], "new_links": [("https://a/p", "PhD")]}}
        text = rf.report(results, [], "2026-12-20")
        for s in ("Possible new dates", "New links on tracked pages", "Deadline no longer found", "2099-01-01"):
            self.assertIn(s, text)


class Add(unittest.TestCase):
    ITEMS = [{"id": "munich-lab", "type": "lab", "region": "de", "name": "M", "city": "Munich", "country": "Germany", "lon": 11.58, "lat": 48.14,
              "status": "unknown", "note": "n", "source": "https://old.example.org/", "checked": "2026-01-01", "via": "page"}]
    HOSTS = {"lab.example.org"}
    COUNTRIES = {"Germany", "Switzerland"}
    BASE = {"type": "lab", "name": "Müller Lab, ÖTH", "city": "Munich", "country": "Germany", "source": "https://lab.example.org/home", "note": "Graph learning."}

    def run_build(self, inp, pg=None, **kw):
        return ae.build({**self.BASE, **inp}, kw.get("items", self.ITEMS), pg or page("hello"), "2026-12-20", kw.get("hosts", self.HOSTS), self.COUNTRIES)

    def test_lab_reuses_region_and_coordinates(self):
        e, w, host = self.run_build({})
        self.assertEqual((e["region"], e["lon"], e["lat"], e["via"], e["status"]), ("de", 11.58, 48.14, "page", "unknown"))
        self.assertEqual(e["id"], "muller-lab-oth")
        self.assertIsNone(host)

    def test_refusals(self):
        for inp, frag in (({"type": "x"}, "type"), ({"country": "Atlantis"}, "country"), ({"source": "http://lab.example.org/"}, "https"),
                          ({"source": "https://old.example.org/"}, "already"), ({"city": "Ulm"}, "latitude"), ({"note": "mail a@b.co"}, "email"),
                          ({"deadline": "15/01/2027"}, "date")):
            with self.assertRaises(ae.Refused, msg=str(inp)) as cm:
                self.run_build(inp)
            self.assertIn(frag, str(cm.exception).lower())

    def test_unknown_host_needs_confirmation(self):
        with self.assertRaises(ae.Refused):
            self.run_build({"source": "https://new.example.edu/x"}, hosts=set())
        e, w, host = self.run_build({"source": "https://new.example.edu/x", "confirm_host": True}, hosts=set())
        self.assertEqual(host, "new.example.edu")

    def test_programme_status_and_verification(self):
        pg = page("Apply by 15 January 2099")
        e, w, _ = self.run_build({"type": "programme", "deadline": "2099-01-15"}, pg)
        self.assertEqual((e["status"], e["via"], e["deadline_label"]), ("open", "page", "Application deadline"))
        e, w, _ = self.run_build({"type": "programme", "deadline": "2099-02-15"}, pg)
        self.assertEqual(e["via"], "search excerpt")
        self.assertTrue(w)
        e, w, _ = self.run_build({"type": "programme", "deadline": "2020-02-15"}, page("15 February 2020"))
        self.assertEqual(e["status"], "closed")
        e, w, _ = self.run_build({}, c.Page("u", error="x"))
        self.assertEqual(e["via"], "search excerpt")

    def test_conference(self):
        with self.assertRaises(ae.Refused):
            self.run_build({"type": "conference"})
        e, _, _ = self.run_build({"type": "conference", "area": "ML", "start": "2099-07-01", "end": "2099-07-04", "abstract_deadline": "2099-01-10", "tz": "AoE"}, page("10 January 2099"))
        self.assertEqual((e["status"], e["deadlines"], e["via"]), ("open", [{"kind": "abstract", "date": "2099-01-10", "tz": "AoE"}], "page"))
        e, _, _ = self.run_build({"type": "conference", "area": "ML"})
        self.assertEqual(e["status"], "unknown")
        with self.assertRaises(ae.Refused):
            self.run_build({"type": "conference", "area": "ML", "start": "2099-07-04"})

    def test_unique_id(self):
        items = self.ITEMS + [{**self.ITEMS[0], "id": "muller-lab-oth", "source": "https://z.example.org/"}]
        e, _, _ = self.run_build({}, items=items)
        self.assertEqual(e["id"], "muller-lab-oth-2")

    def test_issue_form(self):
        body = "### Type\n\nlab\n\n### Name\n\nX Lab\n\n### Deadline\n\n_No response_\n\n### Confirm\n\n- [x] The website belongs to the organisation itself\n"
        self.assertEqual(ae.parse_issue(body), {"type": "lab", "name": "X Lab", "confirm_host": True})

    def test_official_list_edit_roundtrip(self):
        before = ae.official_hosts()
        self.assertIn("ellis.eu", before)
        self.assertGreater(len(before), 50)


class Parity(unittest.TestCase):
    @unittest.skipUnless(shutil.which("node"), "node not installed")
    def test_python_status_matches_the_page(self):
        items = c.load()
        now = time.time() * 1000
        out = subprocess.run(["node", "-e", f"const L=require('./site/logic.js');const I=require('./site/data/entries.json');console.log(JSON.stringify(I.map(e=>L.statusOf(e,{now})))) ".replace("{now}", repr(now))],
                             cwd=ROOT, capture_output=True, text=True, check=True).stdout
        self.assertEqual(json.loads(out), [c.computed_status(e, now) for e in items])


if __name__ == "__main__":
    unittest.main()
