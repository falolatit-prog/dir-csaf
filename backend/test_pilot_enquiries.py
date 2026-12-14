import tempfile,unittest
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
