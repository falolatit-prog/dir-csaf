import base64
import hashlib
import tempfile
import unittest
from pathlib import Path
import visitor_collections as v

class VisitorCollectionTests(unittest.TestCase):
    def setUp(self):
        self.tmp=tempfile.TemporaryDirectory()
        self.path=str(Path(self.tmp.name)/"accounts.db")
        self.now=2000000000
        self.a=v.create("visitor@example.org",True,path=self.path,now=self.now)
        self.b=v.create("visitor@example.org",True,path=self.path,now=self.now)
    def tearDown(self):
        self.tmp.cleanup()
    def op(self, who, action, payload=None, now=None):
        return v.operate(who["token"],action,{"workspace_id":who["id"],**(payload or {})},self.path,self.now if now is None else now)
    def photo(self, who):
        raw=b"\xff\xd8\xffsample"
        sha=hashlib.sha256(raw).hexdigest()
        self.op(who,"photo_put",{"hash":sha,"mime":"image/jpeg","data":base64.b64encode(raw).decode()})
        return sha
    def record(self):
        return {"id":"A1","title":"Sample vessel","version":1,"photos":[{"sha256":self.photo(self.a)}],"inspections":[]}
    def test_same_email_is_not_same_identity(self):
        self.assertNotEqual(self.a["id"],self.b["id"])
        r=self.record()
        self.op(self.a,"save",{"record":r,"expected_version":None})
        self.assertEqual(self.op(self.a,"get",{"id":"A1"})["record"],r)
        self.assertEqual(self.op(self.b,"list")["objects"],[])
        with self.assertRaises(LookupError):
            self.op(self.b,"get",{"id":"A1"})
        with self.assertRaises(LookupError):
            self.op(self.b,"photo_get",{"hash":r["photos"][0]["sha256"]})
        with self.assertRaises(ValueError):
            self.op(self.b,"save",{"record":r,"expected_version":None})
    def test_resume_and_stale_updates(self):
        same=v.create("visitor@example.org",True,self.a["token"],self.path,self.now)
        self.assertEqual(same["id"],self.a["id"])
        r=self.record()
        self.op(self.a,"save",{"record":r,"expected_version":None})
        r["version"]=2
        self.op(self.a,"save",{"record":r,"expected_version":1})
        with self.assertRaises(v.Conflict):
            self.op(self.a,"save",{"record":r,"expected_version":1})
    def test_wrong_tab_workspace_rejected(self):
        with self.assertRaises(v.Conflict):
            self.op(self.b,"list",{"workspace_id":self.a["id"]})
    def test_expiry_and_invalid_token(self):
        with self.assertRaises(v.Unauthorized):
            self.op(self.a,"me",now=self.now+v.TTL+1)
        with self.assertRaises(v.Unauthorized):
            v.operate("mls_"+"a"*43,"list",path=self.path,now=self.now)
    def test_consent_and_different_email(self):
        with self.assertRaises(ValueError):
            v.create("visitor@example.org",False,path=self.path,now=self.now)
        with self.assertRaises(v.Conflict):
            v.create("other@example.org",True,self.a["token"],self.path,self.now)
