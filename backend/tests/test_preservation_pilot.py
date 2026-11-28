import unittest
import copy
import sys
from pathlib import Path
sys.path.insert(0,str(Path(__file__).resolve().parents[1]))
import evaluate_preservation_pilot as p
def fixture():
    h={k:k*64 for k in "abc"}
    data={"scope":"controlled_fixture","protocol_id":"plan-fixture","institution_code":"fixture","authorization_ref":"synthetic","protocol_frozen_at":"2026-01-01T00:00:00Z","expert_reviewer":"expert","expert_rubric_ref":"fixture-rubric","adjudication_ref":"fixture-review","expert_blinded":True,"adjudicated_at":"2026-01-02T00:00:00Z","budget_frozen_before_review":True,"review_budget":1,"cases":[{"object_code":k,"evidence_snapshot_sha256":h[k],"expert_priority":g} for k,g in zip("abc",[3,1,0])]}
    for i,m in enumerate(p.METHODS):
        data[m]={"reviewer":str(i),"blinded_to_other_result":True,"completed_at":"2026-01-03T00:00:00Z","snapshot_hashes":h,"ranking":["b","a","c"] if i==0 else ["a","b"],"abstained":[] if i==0 else ["c"]}
    return data
class PlanningTest(unittest.TestCase):
    def test_budget_and_ranking(self):
        r=p.evaluate(fixture())
        self.assertEqual(r["urgent_recall_difference"],1)
        self.assertEqual(r["methods"]["dircsaf"]["ndcg_at_budget"],1)
        self.assertAlmostEqual(r["methods"]["existing_procedure"]["ndcg_at_budget"],1/7)
    def test_unknown_is_not_negative(self):
        d=fixture();d["cases"][1]["expert_priority"]=None
        r=p.evaluate(d)
        self.assertIsNone(r["methods"]["existing_procedure"]["ndcg_at_budget"])
        self.assertIsNone(r["methods"]["existing_procedure"]["urgent_precision_among_adjudicated_selected"])
        self.assertEqual(r["methods"]["existing_procedure"]["unknown_selected"],1)
    def test_urgent_abstention(self):
        d=fixture();d["dircsaf"]["ranking"]=["b"];d["dircsaf"]["abstained"]=["a","c"]
        r=p.evaluate(d)
        self.assertEqual(r["methods"]["dircsaf"]["urgent_abstained"],1)
        self.assertEqual(r["methods"]["dircsaf"]["urgent_recall_at_budget"],0)
    def test_reject_incomplete_and_unblinded(self):
        for key,value in [("ranking",["a"]),("reviewer","expert"),("snapshot_hashes",{}),("blinded_to_other_result",False)]:
            d=fixture();d["dircsaf"][key]=value
            with self.assertRaises(ValueError):p.evaluate(d)
