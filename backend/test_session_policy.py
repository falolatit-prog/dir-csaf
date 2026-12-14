import tempfile,unittest,sqlite3
from pathlib import Path
import accounts as a,visitor_collections as v,visitor_recovery as r
class SessionPolicyTests(unittest.TestCase):
    def setUp(self):
        self.tmp=tempfile.TemporaryDirectory();self.path=str(Path(self.tmp.name)/"db");self.t=2000000000
        self.w=v.create("visitor@example.org",True,path=self.path,now=self.t)
    def tearDown(self):self.tmp.cleanup()
    def me(self,t,token=None):return v.operate(token or self.w["token"],"me",path=self.path,now=t)
    def verify(self):
        mail=[];ch=r.start("verify",token=self.w["token"],path=self.path,now=self.t,sender=lambda e,c,p:mail.append(c))
        r.finish("verify",ch["challenge"],mail[0],token=self.w["token"],path=self.path,now=self.t)
    def recover(self,t):
        mail=[];ch=r.start("recover",email="visitor@example.org",path=self.path,now=t,sender=lambda e,c,p:mail.append(c))
        return r.finish("recover",ch["challenge"],mail[0],path=self.path,now=t)
    def test_idle_expiry_recovery_and_retention(self):
        self.verify()
        with self.assertRaises(v.Unauthorized):self.me(self.t+v.SESSION_IDLE)
        restored=self.recover(self.t+31*86400)
        self.assertEqual(restored["id"],self.w["id"])
        self.assertEqual(restored["retention_days"],180)
    def test_absolute_expiry_despite_activity(self):
        for i in range(1,14):self.me(self.t+i*43200)
        with self.assertRaises(v.Unauthorized):self.me(self.t+v.SESSION_MAX)
    def test_signout_one_and_all(self):
        self.verify();other=self.recover(self.t+1)
        v.sign_out(self.w["token"],path=self.path,now=self.t+2)
        with self.assertRaises(v.Unauthorized):self.me(self.t+2)
        self.me(self.t+2,other["token"]);third=self.recover(self.t+3)
        v.sign_out(other["token"],True,path=self.path,now=self.t+4)
        with self.assertRaises(v.Unauthorized):self.me(self.t+4,third["token"])
        self.assertEqual(self.recover(self.t+3601)["id"],self.w["id"])
    def test_workspace_retention_and_legacy_migration(self):
        self.verify()
        unverified=v.create("guest@example.org",True,path=self.path,now=self.t)
        with a.database(self.path) as db,db:
            v._transaction(db);v._prune(db,self.t+31*86400)
            self.assertIsNone(db.execute("SELECT id FROM visitor_workspaces WHERE id=?",(unverified["id"],)).fetchone())
            self.assertIsNotNone(db.execute("SELECT id FROM visitor_workspaces WHERE id=?",(self.w["id"],)).fetchone())
            v._prune(db,self.t+180*86400)
            self.assertIsNone(db.execute("SELECT id FROM visitor_workspaces WHERE id=?",(self.w["id"],)).fetchone())
    def test_staff_and_admin_idle_and_max(self):
        for role,idle in [("field",1800),("admin",900)]:
            email=role+"@example.org";a.provision(email,"Validpassword123!",role,self.path)
            token=a.login(email,"Validpassword123!",self.path,self.t)["token"]
            self.assertEqual(a.session_identity(token,self.path,self.t+idle-1),(email,role))
            self.assertIsNone(a.session_identity(token,self.path,self.t+idle*2-1))
            token=a.login(email,"Validpassword123!",self.path,self.t+idle*2)["token"]
            start=self.t+idle*2
            for elapsed in range(idle//2,28800,idle//2):self.assertEqual(a.session_identity(token,self.path,start+elapsed),(email,role))
            self.assertIsNone(a.session_identity(token,self.path,start+28800))

    def test_legacy_credentials_migrate_once_and_cannot_be_resurrected(self):
        token="mlv_"+"x"*43
        import hashlib
        digest=hashlib.sha256(token.encode()).hexdigest()
        with a.database(self.path) as db,db:
            v._transaction(db)
            db.execute("DELETE FROM visitor_session_migrations")
            db.execute("INSERT INTO visitor_workspaces VALUES(?,?,?,?)",("legacy","legacy@example.org",digest,self.t))
        self.assertEqual(self.me(self.t,token)["id"],"legacy")
        v.sign_out(token,path=self.path,now=self.t+1)
        with self.assertRaises(v.Unauthorized):self.me(self.t+2,token)
        with a.database(self.path) as db:
            self.assertNotEqual(db.execute("SELECT digest FROM visitor_workspaces WHERE id='legacy'").fetchone()[0],digest)
