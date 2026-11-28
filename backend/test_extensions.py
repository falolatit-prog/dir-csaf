import base64
import io
import tempfile
import unittest
from pathlib import Path
from PIL import Image
from dircsaf import connect,add_object
from stewardship import initialize
from sync import submit_observation
import extensions as ext
from access import permitted

def photo(color):
    im=Image.new("RGB",(32,32),color)
    buf=io.BytesIO();im.save(buf,"PNG")
    return base64.b64encode(buf.getvalue()).decode()

class ExtensionTests(unittest.TestCase):
    def setUp(self):
        self.tmp=tempfile.TemporaryDirectory()
        self.db=connect(Path(self.tmp.name)/"test.db")
        initialize(self.db);ext.initialize_extensions(self.db)
        for oid in ("A","B"):
            add_object(self.db,{"id":oid,"title":"Synthetic "+oid,"expected_location":"Store","source":"test fixture"})
    def tearDown(self):
        self.db.close();self.tmp.cleanup()
    def upload(self,oid,color):
        return ext.upload_photo(self.db,{"object_id":oid,"image_base64":photo(color)},"field")
    def test_photo_retry_and_inspection(self):
        a=self.upload("A",(255,0,0))
        self.assertEqual(a["id"],self.upload("A",(255,0,0))["id"])
        self.assertEqual(len(ext.photo_list(self.db,"A")),1)
        self.assertTrue(ext.catalog(self.db)[0]["thumbnail"])
        p={"client_id":"test","request_id":"1","object_id":"A","observed_location":"Wrong","observer":"field",
           "evidence_ref":a["reference"],"condition":"poor","notes":"Synthetic damage","photo_id":a["id"]}
        result=submit_observation(self.db,p)
        self.assertTrue(result["discrepancy"])
        self.assertEqual(result,submit_observation(self.db,p))
        self.assertEqual(self.db.execute("SELECT COUNT(*) FROM inspection_details").fetchone()[0],1)
        with self.assertRaises(ValueError): submit_observation(self.db,{**p,"notes":"different"})
    def test_invalid_photo(self):
        with self.assertRaises(ValueError): ext.upload_photo(self.db,{"object_id":"A","image_base64":"aW52YWxpZA=="},"field")
    def test_recognition_and_holdout(self):
        rows=[]
        for oid,colors in (("A",[(255,0,0),(230,10,10)]),("B",[(0,0,255),(10,10,230)])):
            rows += [{"photo_id":self.upload(oid,c)["id"],"label":oid} for c in colors]
        fitted=ext.train(self.db,{"kind":"recognition","source":"synthetic colors","examples":rows},"admin")
        held=[{"photo_id":self.upload("A",(240,5,5))["id"],"label":"A"},{"photo_id":self.upload("B",(5,5,240))["id"],"label":"B"}]
        result=ext.predict(self.db,{"model_id":fitted["id"],"photo_id":held[0]["photo_id"]},"field")
        self.assertEqual(result["candidates"][0]["label"],"A")
        self.assertEqual(result["validation_status"],"not_validated")
        result=ext.evaluate(self.db,{"model_id":fitted["id"],"source":"synthetic held-out","examples":held},"admin")
        self.assertEqual(result["correct"],2)
        with self.assertRaises(ValueError): ext.evaluate(self.db,{"model_id":fitted["id"],"source":"bad split","examples":rows},"admin")
    def test_condition_change(self):
        rows=[]
        for a,b,label in [((0,0,0),(2,2,2),"unchanged"),((20,20,20),(21,21,21),"unchanged"),((40,40,40),(230,230,230),"changed"),((50,50,50),(250,250,250),"changed")]:
            rows.append({"before":self.upload("A",a)["id"],"after":self.upload("A",b)["id"],"label":label})
        fitted=ext.train(self.db,{"kind":"condition_change","source":"synthetic differences","examples":rows},"admin")
        r=ext.predict(self.db,{"model_id":fitted["id"],"before":self.upload("A",(60,60,60))["id"],"after":self.upload("A",(245,245,245))["id"]},"field")
        self.assertEqual(r["candidates"][0]["label"],"changed")
    def test_risk_and_environment(self):
        ext.set_environment_limits(self.db,{"location":"Store","min_temperature":15,"max_temperature":25,"min_humidity":35,"max_humidity":60},"admin")
        ext.record_environment(self.db,{"location":"Store","temperature_c":22,"relative_humidity":75,"measured_at":"2026-11-27T12:00:00Z"},"field")
        self.assertEqual(ext.environment(self.db)[0]["status"],"outside_configured_range")
        from intelligence import FEATURES
        examples=[{"features":dict.fromkeys(FEATURES,x),"label":int(x>.5)} for x in (0,.2,.8,1)]
        model=ext.train(self.db,{"kind":"risk","source":"synthetic labels","horizon_days":90,"examples":examples},"admin")
        high=ext.predict(self.db,{"model_id":model["id"],"features":dict.fromkeys(FEATURES,.9)},"field")
        low=ext.predict(self.db,{"model_id":model["id"],"features":dict.fromkeys(FEATURES,.1)},"field")
        self.assertGreater(high["score"],low["score"]);self.assertEqual(high["horizon_days"],90)
    def test_roles(self):
        self.assertFalse(permitted("reader","POST","/photos"))
        self.assertTrue(permitted("field","POST","/photos"))
        self.assertFalse(permitted("field","POST","/ai/train"))
        self.assertTrue(permitted("admin","POST","/ai/train"))
        self.assertFalse(permitted("field","POST","/cases/1/review"))
        self.assertTrue(permitted("reviewer","POST","/cases/1/review"))
