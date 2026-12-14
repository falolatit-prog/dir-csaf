"""Private pilot inbox. No public reads or email forwarding. Bounded retention and intake."""
import re
import secrets
import time
import sqlite3
from contextlib import closing

RETENTION=180*86400
EMAIL=re.compile(r"[^\s@]+@[^\s@]+\.[^\s@]+\Z")
class RateLimited(Exception): pass
def initialize(db,now):
    db.execute("""CREATE TABLE IF NOT EXISTS pilot_enquiries(
        receipt TEXT PRIMARY KEY, created INTEGER NOT NULL, name TEXT NOT NULL,
        email TEXT NOT NULL, institution TEXT NOT NULL, collection TEXT NOT NULL,
        message TEXT NOT NULL)""")
    db.execute("DELETE FROM pilot_enquiries WHERE created<=?",(now-RETENTION,))
def field(p,key,maximum):
    value=p.get(key)
    if not isinstance(value,str) or not value.strip() or len(value.strip())>maximum:
        raise ValueError(key.capitalize()+" is required (maximum "+str(maximum)+" characters)")
    return value.strip()
def submit(path,p,now=None):
    now=int(time.time() if now is None else now)
    if p.get("consent") is not True or p.get("website"):
        raise ValueError("Consent is required and the enquiry must be valid")
    name=field(p,"name",100)
    email=field(p,"email",254).lower()
    if not EMAIL.fullmatch(email): raise ValueError("Enter a valid email address")
    institution=field(p,"institution",160)
    collection=field(p,"collection",160)
    message=field(p,"message",1800)
    with closing(sqlite3.connect(path,timeout=5)) as db,db:
        db.execute("BEGIN IMMEDIATE")
        initialize(db,now)
        if db.execute("SELECT COUNT(*) FROM pilot_enquiries WHERE created>?",(now-3600,)).fetchone()[0]>=30 or db.execute("SELECT COUNT(*) FROM pilot_enquiries WHERE email=? AND created>?",(email,now-86400)).fetchone()[0]>=3 or db.execute("SELECT COUNT(*) FROM pilot_enquiries").fetchone()[0]>=1000:
            raise RateLimited()
        receipt=secrets.token_hex(8).upper()
        db.execute("INSERT INTO pilot_enquiries VALUES(?,?,?,?,?,?,?)",(receipt,now,name,email,institution,collection,message))
    return {"receipt":receipt}
def list_enquiries(path,now=None):
    now=int(time.time() if now is None else now)
    with closing(sqlite3.connect(path,timeout=5)) as db,db:
        db.row_factory=sqlite3.Row
        initialize(db,now)
        return [dict(r) for r in db.execute("SELECT * FROM pilot_enquiries ORDER BY created DESC,receipt LIMIT 100")]
