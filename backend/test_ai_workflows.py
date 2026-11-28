import base64
import io
import json
import sqlite3
import unittest
from datetime import datetime,timedelta,timezone
from unittest.mock import patch
from PIL import Image
from dircsaf import connect,add_object,observe,now
import stewardship
import extensions
import learned_vision as vision
import temporal_risk as risk
import movement_intelligence as movement
from access import permitted

def jpg(color):
    b=io.BytesIO();Image.new("RGB",(32,32),color).save(b,"JPEG")
    return base64.b64encode(b.getvalue()).decode()

class AIWorkflowTests(unittest.TestCase):
    def setUp(self):
        self.db=connect(":memory:")
        stewardship.initialize(self.db);extensions.initialize_extensions(self.db)
        vision.initialize(self.db);risk.initialize(self.db);movement.initialize(self.db)
    def tearDown(self):self.db.close()
    def object(self,oid):
        add_object(self.db,{"id":oid,"title":"Synthetic "+oid,"expected_location":"Store","source":"test"})
    def photo(self,oid,color):
        return extensions.upload_photo(self.db,{"object_id":oid,"image_base64":jpg(color)},"field")["id"]
    def test_learned_vision_persistence_with_mock_encoder(self):
        self.object("A");self.object("B")
        a=self.photo("A","red");b=self.photo("B","blue");q=self.photo("A","orange")
        va=[1.,0.];vb=[0.,1.]
        with patch.object(vision,"embed",side_effect=[(va,[va]*256),(vb,[vb]*256),(va,[va]*256),(va,[va]*256),(vb,[vb]*256)]):
            vision.approve_reference(self.db,{"photo_id":a,"evidence_ref":"reference A"},"reviewer")
            vision.approve_reference(self.db,{"photo_id":b,"evidence_ref":"reference B"},"reviewer")
            r=vision.recognize(self.db,{"photo_id":q},"field")
            self.assertEqual(r["candidates"][0]["object_id"],"A")
            self.assertEqual(r["decision"],"human_review_required")
            c=vision.change(self.db,{"before":a,"after":q},"field")
            self.assertEqual(c["mean_distance"],1.)
        self.assertEqual(len(vision.findings(self.db)),2)
        self.assertEqual(self.db.execute("SELECT expected_location FROM objects WHERE id='A'").fetchone()[0],"Store")
    def test_no_reference_abstains(self):
        self.object("A");q=self.photo("A","red")
        with patch.object(vision,"embed",side_effect=AssertionError("no encoder needed")):
            self.assertEqual(vision.recognize(self.db,{"photo_id":q},"field")["status"],"insufficient_reference_evidence")
    def test_temporal_risk_abstains_without_evidence(self):
        self.object("A")
        self.assertEqual(risk.capture(self.db,{"object_id":"A"},"field")["status"],"insufficient_evidence")
        self.assertEqual(risk.fit(self.db,{"cutoff":now()},"admin")["status"],"insufficient_labeled_history")
    def test_temporal_holdout_and_new_snapshot_prediction(self):
        base=datetime.now(timezone.utc)
        cutoff=base-timedelta(days=150)
        for i in range(30):
            oid="R"+str(i);self.object(oid)
            stamp=base-timedelta(days=300 if i<20 else 120)
            y=i%2;x=[float(y)]*4
            self.db.execute("INSERT INTO preservation_snapshots VALUES(?,?,?,?,?,?)",(oid,oid,stamp.isoformat(),json.dumps(x),"{}","field"))
            self.db.execute("INSERT INTO preservation_outcomes VALUES(?,?,?,?,?)",(oid,y,"synthetic outcome","reviewer",(stamp+timedelta(days=91)).isoformat()))
        self.db.commit()
        result=risk.fit(self.db,{"cutoff":cutoff.isoformat()},"admin")
        self.assertEqual(result["evaluation"]["train_count"],20)
        self.assertEqual(result["evaluation"]["heldout_count"],10)
        self.assertTrue(result["evaluation"]["model_beats_prevalence"])
        self.assertFalse(set(result["evaluation"]["train_snapshot_ids"])&set(result["evaluation"]["heldout_snapshot_ids"]))
        with self.assertRaises(ValueError):risk.predict(self.db,{"snapshot_id":"R1","model_id":result["model_id"]},"field")
        self.object("new")
        self.db.execute("INSERT INTO preservation_snapshots VALUES(?,?,?,?,?,?)",("new","new",now(),"[1,1,1,1]","{}","field"));self.db.commit()
        pred=risk.predict(self.db,{"snapshot_id":"new","model_id":result["model_id"]},"field")
        self.assertGreater(pred["score"],.5)
        with self.assertRaises(ValueError):risk.outcome(self.db,{"snapshot_id":"new","label":1,"evidence_ref":"future"},"reviewer")
    def test_movement_reconciliation(self):
        self.object("A");base=datetime.now(timezone.utc)
        for origin,target,days in [("Store","Gallery",3),("Other","Vault",2)]:
            movement.record(self.db,{"object_id":"A","from_location":origin,"to_location":target,"effective_at":(base-timedelta(days=days)).isoformat(),"evidence_ref":str(days)},"reviewer")
        observe(self.db,"A","Desk","field","field evidence")
        r=movement.reconcile(self.db,{"object_id":"A"},"field")
        self.assertEqual(r["status"],"review_required")
        self.assertEqual({x["kind"] for x in r["discrepancies"]},{"movement_chain_conflict","catalog_movement_disagreement","catalog_observation_disagreement","movement_observation_disagreement"})
        self.assertEqual(r["transition_model"]["status"],"insufficient_transition_history")
    def test_movement_learns_relative_rarity(self):
        history=[{"from_location":"Store","to_location":"Gallery"}]*30
        self.assertGreater(movement.surprise(history,"Store","Unknown")["negative_log_likelihood"],movement.surprise(history,"Store","Gallery")["negative_log_likelihood"])
    def test_role_separation(self):
        self.assertFalse(permitted("field","POST","/ai/vision/reference"))
        self.assertTrue(permitted("reviewer","POST","/ai/vision/reference"))
        self.assertFalse(permitted("field","POST","/ai/preservation/outcome"))
        self.assertTrue(permitted("admin","POST","/ai/preservation/fit"))
        self.assertFalse(permitted("reviewer","POST","/ai/preservation/fit"))
        self.assertFalse(permitted("field","POST","/ai/movement/record"))
        self.assertTrue(permitted("reviewer","POST","/ai/movement/record"))

if __name__=="__main__":unittest.main()
