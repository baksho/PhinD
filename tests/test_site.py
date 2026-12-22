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
    "ml.ai.rug.nl",
    "werkenbij.rug.nl",
    "www.uni-bamberg.de",
    "www.kth.se",
    "hci.iwr.uni-heidelberg.de",
    "2027.aclweb.org",
    "2027.coling-iccl.org",
    "2027.eacl.org",
    "2027.eshg.org",
    "2027.ieee-icra.org",
    "2027.ieee-iros.org",
    "2027.ieeeicassp.org",
    "2027.ijcai.org",
    "2027.midl.io",
    "2027.naacl.org",
    "aaai.org",
    "acm-bcb.org",
    "admissions.kaust.edu.sa",
    "ai.ethz.ch",
    "ai.stanford.edu",
    "aim-lab.io",
    "aime27.aimedicine.info",
    "algorithmiclearningtheory.org",
    "amlab.science.uva.nl",
    "attend.ieee.org",
    "bair.berkeley.edu",
    "bethgelab.org",
    "bifold.berlin",
    "biomedia.doc.ic.ac.uk",
    "biomedicalimaging.org",
    "bmi.inf.ethz.ch",
    "cgis.kfupm.edu.sa",
    "chil.ahli.cc",
    "cibb2027.di.unito.it",
    "cikm2027.org",
    "cispa.de",
    "computing.vanderbilt.edu",
    "cpal.cc",
    "cs.georgetown.edu",
    "cse.mit.edu",
    "cvg.cit.tum.de",
    "cvpr.thecvf.com",
    "easychair.org",
    "ecai2027.org",
    "ecmlpkdd.org",
    "eecs.berkeley.edu",
    "eliza.school",
    "ellis.eu",
    "embc.embs.org",
    "en-exact-sciences.tau.ac.il",
    "eurobioc2027.bioconductor.org",
    "facctconference.org",
    "fcai.fi",
    "gcb2027.de",
    "graduate.technion.ac.il",
    "gsse.ku.edu.tr",
    "icaps27.icaps-conference.org",
    "iccv.thecvf.com",
    "iclr.cc",
    "icml.cc",
    "ijcnn.org",
    "iml.dfki.de",
    "imprs.is.mpg.de",
    "imranrazzak.github.io",
    "institute-tue.ellis.eu",
    "interspeech2027.org",
    "is.mpg.de",
    "iscb2027.info",
    "jobs.dfki.de",
    "kdd2027.kdd.org",
    "khanlab.bio",
    "kr.org",
    "lacoco-lab.github.io",
    "lamarr-institute.org",
    "learningtheory.org",
    "lifelong-ml.cc",
    "lmb.informatik.uni-freiburg.de",
    "mbzuai.ac.ae",
    "mcml.ai",
    "meetings.cshl.edu",
    "miccai.org",
    "mie2027.efmi.org",
    "mila.quebec",
    "ml-research.github.io",
    "ml.cs.rptu.de",
    "ml.inf.ethz.ch",
    "ml.informatik.uni-freiburg.de",
    "ml.jku.at",
    "mlg.eng.cam.ac.uk",
    "mlml.kaist.ac.kr",
    "mls.ist.osaka-u.ac.jp",
    "mlsys.org",
    "neurips.cc",
    "nyuad.nyu.edu",
    "oatml.cs.ox.ac.uk",
    "phd.ista.ac.at",
    "psb.stanford.edu",
    "recsys.acm.org",
    "roboticsconference.org",
    "rss.org.uk",
    "satml.org",
    "scads.ai",
    "sigir2027.org",
    "tuebingen.ai",
    "uol.de",
    "vectorinstitute.ai",
    "virtual.aistats.org",
    "wabi2027.hgc.jp",
    "wacv.thecvf.com",
    "warwick.ac.uk",
    "wasp-sweden.org",
    "web.cs.toronto.edu",
    "website.idiap.ch",
    "wnar.org",
    "wsdm-conference.org",
    "ww2.amstat.org",
    "www.aicentre.dk",
    "www.amii.ca",
    "www.array.world",
    "www.auai.org",
    "www.bifold.berlin",
    "www.biochem.mpg.de",
    "www.bu.edu",
    "www.cclear.cc",
    "www.colorado.edu",
    "www.comp.nus.edu.sg",
    "www.cs.cit.tum.de",
    "www.cs.cmu.edu",
    "www.cs.cornell.edu",
    "www.cs.ubc.ca",
    "www.cs.washington.edu",
    "www.dkfz.de",
    "www.ecir2027.co.uk",
    "www.embl.org",
    "www.enar.org",
    "www.epfl.ch",
    "www.hbku.edu.qa",
    "www.helmholtz-munich.de",
    "www.hessian.ai",
    "www.hidss4health.de",
    "www.hpi.de",
    "www.iscb.org",
    "www.isi-next.org",
    "www.ismll.uni-hildesheim.de",
    "www.ku.ac.ae",
    "www.l3s.de",
    "www.mad.tf.fau.de",
    "www.mccormick.northwestern.edu",
    "www.ml.tu-berlin.de",
    "www.mlai.cs.uni-bonn.de",
    "www.mmlab-ntu.com",
    "www.mpi-inf.mpg.de",
    "www.nationlabs.ae",
    "www.ntu.edu.sg",
    "www.ox.ac.uk",
    "www.polyu.edu.hk",
    "www.sabanciuniv.edu",
    "www.slds.stat.uni-muenchen.de",
    "www.som.lmu.de",
    "www.tii.ae",
    "www.turing.ac.uk",
    "www.ualberta.ca",
    "www.ucl.ac.uk",
    "www2027.thewebconf.org",
    "zuseschoolrelai.de",
}


class EntriesTest(unittest.TestCase):
    def test_required_fields(self):
        for e in ENTRIES:
            for key in ("id", "type", "region", "name", "city", "status", "note", "source", "checked", "via"):
                self.assertTrue(e.get(key), f"{e.get('id')}: {key}")
            self.assertIn(e["type"], {"programme", "position", "lab", "conference"})
            self.assertIn(e["region"], {"de", "eu", "mena", "na", "apac", "other"})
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
            for d in e.get("deadlines", []):
                dt.date.fromisoformat(d["date"])
                self.assertIn(d["kind"], {"abstract", "paper", "extra"}, e["id"])
                if d["kind"] == "extra":
                    self.assertTrue(d.get("label"), e["id"])
            if e["type"] == "conference":
                self.assertTrue(e.get("area"), e["id"])

    def test_coordinates(self):
        for e in ENTRIES:
            if "lon" in e:
                self.assertTrue(-180 <= e["lon"] <= 180 and -90 <= e["lat"] <= 90, e["id"])

    def test_countries_match_the_map(self):
        atlas = json.loads((ROOT / "site/vendor/countries-50m.json").read_text(encoding="utf-8"))
        names = {g["properties"]["name"] for g in atlas["objects"]["countries"]["geometries"]}
        for e in ENTRIES:
            if "lon" in e:
                self.assertIn(e.get("country"), names, e["id"])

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
        const conf = { type: 'conference', deadlines: [{ kind: 'abstract', date: '2027-01-06' }, { kind: 'paper', date: '2027-01-20' }, { kind: 'extra', date: '2028-01-01' }] };
        a.strictEqual(L.statusOf(conf, t('2027-01-10T00:00:00Z')), 'open');
        a.strictEqual(L.statusOf(conf, t('2027-01-23T00:00:00Z')), 'closed');
        a.ok(L.inRegion({ region: 'de' }, 'europe'));
        a.ok(!L.inRegion({ region: 'other' }, 'europe'));
        a.ok(!L.inRegion({ region: 'eu' }, 'de'));
        a.ok(L.inRegion({ region: 'mena' }, 'mena'));
        a.ok(!L.inRegion({ region: 'mena' }, 'europe'));
        a.ok(!L.inRegion({ region: 'na' }, 'apac'));
        a.ok(L.inRegion({ region: 'other' }, 'all'));
        const rows = L.upcoming(require('./site/data/entries.json'), t('2026-12-17T12:00:00Z'));
        a.ok(rows.length > 0);
        a.deepStrictEqual(rows.map(r => r.date), rows.map(r => r.date).sort());
        a.ok(rows.every(r => r.date >= '2026-12-17' && r.what));
        """
        subprocess.run(["node", "-e", script], cwd=ROOT, check=True)


if __name__ == "__main__":
    unittest.main()
