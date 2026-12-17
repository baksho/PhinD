import datetime as dt
import json
import pathlib
import re
import shutil
import subprocess
import unittest
from urllib.parse import urlparse

ROOT = pathlib.Path(__file__).resolve().parents[1]
ENTRIES = json.loads((ROOT / "site/data/entries.json").read_text(encoding="utf-8"))
# Add a host here only after confirming it belongs to the organisation itself.
OFFICIAL = {
    "imprs.is.mpg.de", "mcml.ai", "cispa.de", "bifold.berlin", "www.dkfz.de", "www.hidss4health.de",
    "jobs.helmholtz-muenchen.de", "www.epfl.ch", "www.ox.ac.uk", "www.ucl.ac.uk", "phd.ista.ac.at",
    "ellis.eu", "easychair.org", "ecmlpkdd.org", "icml.cc", "miccai.org",
}


class EntriesTest(unittest.TestCase):
    def test_required_fields(self):
        for e in ENTRIES:
            for key in ("id", "type", "region", "name", "city", "status", "note", "source", "checked", "via"):
                self.assertTrue(e.get(key), f"{e.get('id')}: {key}")
            self.assertIn(e["type"], {"programme", "position", "lab", "conference"})
            self.assertIn(e["region"], {"de", "eu", "other"})
            self.assertIn(e["status"], {"open", "closed", "unknown"})
            self.assertIn(e["via"], {"page", "search excerpt"})

    def test_unique_ids(self):
        ids = [e["id"] for e in ENTRIES]
        self.assertEqual(len(ids), len(set(ids)))

    def test_sources_are_official_https(self):
        for e in ENTRIES:
            url = urlparse(e["source"])
            self.assertEqual(url.scheme, "https", e["id"])
            self.assertIn(url.hostname, OFFICIAL, e["id"])

    def test_dates(self):
        for e in ENTRIES:
            for key in ("checked", "deadline", "opens", "start", "end"):
                if key in e:
                    dt.date.fromisoformat(e[key])
            self.assertEqual("start" in e, "end" in e, e["id"])
            if "start" in e:
                self.assertLessEqual(e["start"], e["end"])
            if "deadline" in e:
                self.assertTrue(e.get("deadline_label"), e["id"])

    def test_coordinates(self):
        for e in ENTRIES:
            if "lon" in e:
                self.assertTrue(-180 <= e["lon"] <= 180 and -90 <= e["lat"] <= 90, e["id"])

    def test_no_contact_details(self):
        for path in (ROOT / "site/data").glob("*.json"):
            self.assertIsNone(re.search(r"[\w.+-]+@[\w-]+\.\w+", path.read_text(encoding="utf-8")))

    @unittest.skipUnless(shutil.which("node"), "node not installed")
    def test_status_rules(self):
        script = """
        const a = require('assert'), L = require('./site/logic.js');
        const t = (s) => Date.parse(s);
        const call = { type: 'programme', status: 'open', deadline: '2027-01-06' };
        a.strictEqual(L.statusOf(call, t('2027-01-07T11:59:00Z')), 'open');
        a.strictEqual(L.statusOf(call, t('2027-01-07T12:00:00Z')), 'closed');
        a.strictEqual(L.statusOf({ type: 'conference', status: 'open' }, 0), 'unknown');
        a.ok(L.inRegion({ region: 'de' }, 'europe'));
        a.ok(!L.inRegion({ region: 'other' }, 'europe'));
        a.ok(!L.inRegion({ region: 'eu' }, 'de'));
        const rows = L.upcoming(require('./site/data/entries.json'), t('2026-12-17T12:00:00Z'));
        a.ok(rows.length > 0);
        a.deepStrictEqual(rows.map(r => r.date), rows.map(r => r.date).sort());
        a.ok(rows.every(r => r.date >= '2026-12-17' && r.what));
        """
        subprocess.run(["node", "-e", script], cwd=ROOT, check=True)


if __name__ == "__main__":
    unittest.main()
