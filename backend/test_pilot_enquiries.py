import tempfile,unittest,os,sqlite3
from unittest.mock import patch
from pathlib import Path
import pilot_enquiries as p
class PilotTests(unittest.TestCase):
    def test_private_retained_inbox(self):
        with tempfile.TemporaryDirectory() as tmp:
            path=str(Path(tmp)/"db")
            req={"name":"Museum Contact","email":"curator@example.org","institution":"Example Museum","collection":"Ceramics","message":"Inventory reconciliation","consent":True}
            self.assertEqual(p.list_enquiries(path,now=100),[])
            result=p.submit(path,req,now=101)
            self.assertEqual(set(result),{"receipt"})
            self.assertEqual(p.list_enquiries(path,now=102)[0]["email"],req["email"])
            for n in [103,104]:p.submit(path,req,now=n)
            with self.assertRaises(p.RateLimited):p.submit(path,req,now=105)
            with self.assertRaises(ValueError):p.submit(path,{**req,"consent":False},now=105)
            with self.assertRaises(ValueError):p.submit(path,{**req,"website":"spam"},now=105)
            self.assertEqual(p.list_enquiries(path,now=104+p.RETENTION),[])

    def test_full_email_fixed_recipient_and_reply_to(self):
        with tempfile.TemporaryDirectory() as tmp,patch.dict(os.environ,{"DIRCSAF_SMTP_FROM":"no-reply@example.org","DIRCSAF_PILOT_EMAIL":"owner@example.org"}):
            path=str(Path(tmp)/"db")
            req={"name":"Museum Contact","email":"curator@example.org","institution":"Example Museum","collection":"Ceramics","message":"Inventory reconciliation","consent":True,"to":"attacker@example.org"}
            result=p.submit(path,req,now=100)
            sent=[]
            self.assertTrue(p.deliver_one(path,now=101,sender=sent.append))
            self.assertEqual(len(sent),1)
            msg=sent[0]
            self.assertEqual(str(msg["To"]),"owner@example.org")
            self.assertEqual(str(msg["Reply-To"]),req["email"])
            for key in ("name","email","institution","collection","message"):self.assertIn(req[key],msg.get_content())
            self.assertIn(result["receipt"],msg["Subject"])
            self.assertEqual(p.list_enquiries(path,now=102)[0]["email_status"],"accepted")
            self.assertFalse(p.deliver_one(path,now=102,sender=sent.append))
    def test_retry_and_backfill(self):
        with tempfile.TemporaryDirectory() as tmp,patch.dict(os.environ,{"DIRCSAF_SMTP_FROM":"no-reply@example.org","DIRCSAF_PILOT_EMAIL":"owner@example.org"}):
            path=str(Path(tmp)/"db")
            req={"name":"Contact","email":"curator@example.org","institution":"Museum","collection":"Ceramics","message":"Pilot","consent":True}
            receipt=p.submit(path,req,now=100)["receipt"]
            with sqlite3.connect(path) as db:db.execute("DELETE FROM pilot_email_queue")
            def fail(msg):raise OSError("temporary")
            self.assertTrue(p.deliver_one(path,now=101,sender=fail))
            row=p.list_enquiries(path,now=102)[0]
            self.assertEqual(row["email_status"],"pending")
            self.assertEqual(row["email_attempts"],1)
            sent=[]
            self.assertFalse(p.deliver_one(path,now=160,sender=sent.append))
            self.assertTrue(p.deliver_one(path,now=161,sender=sent.append))
            self.assertEqual(p.list_enquiries(path,now=162)[0]["receipt"],receipt)
            self.assertEqual(p.list_enquiries(path,now=162)[0]["email_status"],"accepted")
    def test_unconfigured_recipient_keeps_enquiry(self):
        with tempfile.TemporaryDirectory() as tmp,patch.dict(os.environ,{"DIRCSAF_PILOT_EMAIL":""}):
            path=str(Path(tmp)/"db")
            p.submit(path,{"name":"Contact","email":"curator@example.org","institution":"Museum","collection":"Ceramics","message":"Pilot","consent":True},now=100)
            self.assertFalse(p.deliver_one(path,now=101,sender=lambda _:self.fail("unexpected send")))
            self.assertEqual(p.list_enquiries(path,now=101)[0]["email_status"],"pending")
