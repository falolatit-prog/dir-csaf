import unittest
import copy
from pathlib import Path
import importlib.util
spec=importlib.util.spec_from_file_location("pilot",Path(__file__).resolve().parents[1]/"evaluate_inventory_pilot.py")
p=importlib.util.module_from_spec(spec)
spec.loader.exec_module(p)
def fixture():
    states={k:"absent" for k in p.KINDS}
    truth={**states,"location_conflict":"present","missing_evidence":"unresolved"}
    h="a"*64
    c={"case_id":"C1","object_code":"O1","evidence_snapshot_sha256":h,"adjudicator":"reviewer3","adjudication_ref":"fixture-adjudication","adjudicator_blinded":True,"adjudicated_at":"2026-01-04T12:00:00Z","truth":truth}
    for i,m in enumerate(p.METHODS):
        c[m]={"reviewer":"reviewer"+str(i+1),"evidence_snapshot_sha256":h,"blinded_to_other_result":True,"completed_at":"2026-01-03T12:00:00Z","seconds":30-i*10,"findings":{**states,"location_conflict":"unresolved" if i==0 else "present"}}
    return {"scope":"controlled_fixture","protocol_id":"fixture-v1","institution_code":"fixture","authorization_ref":"synthetic-only","protocol_frozen_at":"2026-01-01T00:00:00Z","cases":[c]}
class PilotTest(unittest.TestCase):
    def test_abstention_and_unknown_truth(self):
        r=p.evaluate(fixture())
        a,b=[r["methods"][m] for m in p.METHODS]
        self.assertEqual(a["abstained_positive"],1)
        self.assertEqual(a["recall_including_abstentions"],0)
        self.assertEqual(b["recall_including_abstentions"],1)
        self.assertEqual(b["unresolved_truth"],1)
        self.assertAlmostEqual(r["paired_correct_fraction_difference"],1/3)
        self.assertEqual(r["median_paired_seconds_saved"],10)
        self.assertIsNone(r["exploratory_object_bootstrap_95_interval"])
    def test_reviewer_and_evidence_integrity(self):
        for key,value in [("reviewer","reviewer3"),("evidence_snapshot_sha256","b"*64),("blinded_to_other_result",False),("seconds",0)]:
            d=fixture();d["cases"][0]["dircsaf"][key]=value
            with self.assertRaises(ValueError):p.evaluate(d)
    def test_duplicate_case(self):
        d=fixture();d["cases"].append(copy.deepcopy(d["cases"][0]))
        with self.assertRaises(ValueError):p.evaluate(d)
    def test_grouped_bootstrap(self):
        d=fixture();c=d["cases"][0];d["cases"]=[]
        for i in range(10):
            d["cases"].append({**copy.deepcopy(c),"case_id":str(i),"object_code":str(i)})
        r=p.evaluate(d)
        self.assertEqual(r["distinct_objects"],10)
        for v in r["exploratory_object_bootstrap_95_interval"]:self.assertAlmostEqual(v,1/3)
