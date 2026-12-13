import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch
import visitor_collections as vc
import visitor_recovery as r
import accounts

class RecoveryTests(unittest.TestCase):
    def setUp(self):
        self.tmp=tempfile.TemporaryDirectory()
        self.path=str(Path(self.tmp.name)/"accounts.db")
        self.now=2000000000
        self.mail=[]
        self.a=vc.create("guest@example.org",True,path=self.path,now=self.now)
        self.b=vc.create("guest@example.org",True,path=self.path,now=self.now)
    def tearDown(self):
        self.tmp.cleanup()
    def send(self,email,code,purpose):
        self.mail.append((email,code,purpose))
    def start(self,purpose,token=None,email=None,now=None):
        return r.start(purpose,email,token,self.path,self.now if now is None else now,self.send)
    def finish(self,purpose,ch,code,token=None,now=None):
        return r.finish(purpose,ch,code,token,self.path,self.now if now is None else now)
    def verify(self):
        ch=self.start("verify",self.a["token"])["challenge"]
        self.finish("verify",ch,self.mail[-1][1],self.a["token"])
    def test_unverified_email_not_recoverable(self):
        response=self.start("recover",email="guest@example.org")
        self.assertEqual(self.mail,[])
        self.assertIn("challenge",response)
        with self.assertRaises(ValueError): self.finish("recover",response["challenge"],"A"*12)
    def test_verified_collection_recovered_on_second_device(self):
        self.verify()
        ch=self.start("recover",email="guest@example.org")["challenge"]
        result=self.finish("recover",ch,self.mail[-1][1])
        self.assertEqual(result["id"],self.a["id"])
        self.assertNotEqual(result["token"],self.a["token"])
        for token in (self.a["token"],result["token"]):
            self.assertTrue(vc.operate(token,"me",path=self.path,now=self.now)["email_verified"])
        self.assertFalse(vc.operate(self.b["token"],"me",path=self.path,now=self.now)["email_verified"])
        with self.assertRaises(ValueError): self.finish("recover",ch,self.mail[-1][1])
    def test_verify_requires_original_workspace(self):
        ch=self.start("verify",self.a["token"])["challenge"]
        with self.assertRaises(vc.Unauthorized): self.finish("verify",ch,self.mail[-1][1])
        with self.assertRaises(ValueError): self.finish("verify",ch,self.mail[-1][1],self.b["token"])
        self.finish("verify",ch,self.mail[-1][1],self.a["token"])
    def test_existing_verified_email_cannot_be_reassigned(self):
        self.verify()
        ch=self.start("verify",self.b["token"])["challenge"]
        with self.assertRaises(ValueError): self.finish("verify",ch,self.mail[-1][1],self.b["token"])
        self.assertTrue(vc.operate(self.a["token"],"me",path=self.path,now=self.now)["email_verified"])
    def test_attempt_limit_commits(self):
        ch=self.start("verify",self.a["token"])["challenge"]
        code=self.mail[-1][1]
        for _ in range(5):
            with self.assertRaises(ValueError): self.finish("verify",ch,"INVALID",self.a["token"])
        with self.assertRaises(ValueError): self.finish("verify",ch,code,self.a["token"])
    def test_expiry_and_purpose_separation(self):
        ch=self.start("verify",self.a["token"])["challenge"]
        code=self.mail[-1][1]
        with self.assertRaises(ValueError): self.finish("recover",ch,code)
        with self.assertRaises(ValueError): self.finish("verify",ch,code,self.a["token"],self.now+r.CODE_TTL)
    def test_rate_limit(self):
        for _ in range(3): self.start("recover",email="guest@example.org")
        with self.assertRaises(accounts.RateLimited): self.start("recover",email="guest@example.org")
    def test_mail_not_configured(self):
        with patch.object(r,"configured",return_value=False):
            with self.assertRaises(r.MailUnavailable): r.start("recover","guest@example.org",path=self.path,now=self.now)
    def test_delivery_failure_does_not_leave_valid_challenge(self):
        def fail(*args): raise r.MailUnavailable()
        with self.assertRaises(r.MailUnavailable): r.start("verify",token=self.a["token"],path=self.path,now=self.now,sender=fail)
        with accounts.database(self.path) as db:
            self.assertEqual(db.execute("SELECT COUNT(*) FROM visitor_recovery_codes").fetchone()[0],0)
