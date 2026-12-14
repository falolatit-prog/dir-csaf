"""Private pilot inbox and durable, fixed-recipient email queue."""
import re
import secrets
import time
import sqlite3
import os
import logging
from email.message import EmailMessage
import accounts
import visitor_recovery as mail
from contextlib import closing

RETENTION=180*86400
MAX_ATTEMPTS=10
LEASE_SECONDS=120
EMAIL=re.compile(r"[^\s@]+@[^\s@]+\.[^\s@]+\Z")
class RateLimited(Exception): pass
def initialize(db,now):
    db.execute("""CREATE TABLE IF NOT EXISTS pilot_enquiries(
        receipt TEXT PRIMARY KEY, created INTEGER NOT NULL, name TEXT NOT NULL,
        email TEXT NOT NULL, institution TEXT NOT NULL, collection TEXT NOT NULL,
        message TEXT NOT NULL)""")
    db.execute("""CREATE TABLE IF NOT EXISTS pilot_email_queue(
        receipt TEXT PRIMARY KEY, status TEXT NOT NULL DEFAULT 'pending',
        attempts INTEGER NOT NULL DEFAULT 0, next_attempt INTEGER NOT NULL DEFAULT 0,
        accepted_at INTEGER)""")
    db.execute("DELETE FROM pilot_enquiries WHERE created<=?",(now-RETENTION,))
    db.execute("DELETE FROM pilot_email_queue WHERE receipt NOT IN (SELECT receipt FROM pilot_enquiries)")
    # Backfill retained enquiries from before email forwarding was enabled.
    db.execute("INSERT OR IGNORE INTO pilot_email_queue(receipt) SELECT receipt FROM pilot_enquiries")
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
    email=accounts.normalize_email(email)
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
        db.execute("INSERT INTO pilot_email_queue(receipt) VALUES(?)",(receipt,))
    return {"receipt":receipt}
def list_enquiries(path,now=None):
    now=int(time.time() if now is None else now)
    with closing(sqlite3.connect(path,timeout=5)) as db,db:
        db.row_factory=sqlite3.Row
        db.execute("BEGIN IMMEDIATE")
        initialize(db,now)
        return [dict(r) for r in db.execute("""SELECT e.*,q.status AS email_status,q.attempts AS email_attempts,q.accepted_at AS email_accepted_at FROM pilot_enquiries e JOIN pilot_email_queue q ON q.receipt=e.receipt ORDER BY e.created DESC,e.receipt LIMIT 100""")]


def recipient():
    value=os.environ.get("DIRCSAF_PILOT_EMAIL","")
    try:
        return accounts.normalize_email(value)
    except ValueError:
        return None

def message_for(row,to_address):
    msg=EmailMessage()
    msg["From"]=os.environ["DIRCSAF_SMTP_FROM"]
    msg["To"]=to_address
    msg["Reply-To"]=accounts.normalize_email(row["email"])
    msg["Subject"]="MuseoLens: New museum pilot enquiry ["+row["receipt"]+"]"
    msg.set_content(
        "A new museum pilot enquiry has been received.\n\n"
        +"Reference: "+row["receipt"]+"\n"
        +"Name: "+row["name"]+"\n"
        +"Work email: "+row["email"]+"\n"
        +"Institution: "+row["institution"]+"\n"
        +"Collection / responsibility: "+row["collection"]+"\n\n"
        +"Enquiry:\n"+row["message"]+"\n\n"
        +"Reply to this email to contact the museum representative. "
        +"A copy is available in the private MuseoLens administrator inbox."
    )
    return msg

def deliver_one(path,now=None,sender=None,to_address=None):
    """Claim one queued enquiry, send outside transaction, record SMTP acceptance."""
    now=int(time.time() if now is None else now)
    to_address=to_address or recipient()
    if not to_address or (sender is None and not mail.configured()):
        return False
    sender=sender or mail.send_message
    with closing(sqlite3.connect(path,timeout=5)) as db,db:
        db.row_factory=sqlite3.Row
        db.execute("BEGIN IMMEDIATE")
        initialize(db,now)
        db.execute("UPDATE pilot_email_queue SET status='failed' WHERE status='sending' AND next_attempt<=? AND attempts>=?",(now,MAX_ATTEMPTS))
        row=db.execute("""SELECT e.*,q.attempts FROM pilot_enquiries e
            JOIN pilot_email_queue q ON q.receipt=e.receipt
            WHERE q.status IN ('pending','sending') AND q.next_attempt<=? AND q.attempts<?
            ORDER BY q.next_attempt,e.created,e.receipt LIMIT 1""",(now,MAX_ATTEMPTS)).fetchone()
        if row is None: return False
        row=dict(row)
        attempt=row["attempts"]+1
        db.execute("UPDATE pilot_email_queue SET status='sending',attempts=?,next_attempt=? WHERE receipt=?",
                   (attempt,now+LEASE_SECONDS,row["receipt"]))
    try:
        sender(message_for(row,to_address))
    except Exception:
        # Do not log contact information or exception text.
        logging.warning("Pilot enquiry email attempt failed; reference=%s attempt=%s",row["receipt"],attempt)
        status="failed" if attempt>=MAX_ATTEMPTS else "pending"
        retry=now+min(3600,60*2**(attempt-1))
        accepted=None
    else:
        status="accepted"
        retry=0
        accepted=now
    with closing(sqlite3.connect(path,timeout=5)) as db,db:
        db.execute("""UPDATE pilot_email_queue SET status=?,next_attempt=?,accepted_at=?
            WHERE receipt=? AND attempts=? AND status='sending'""",(status,retry,accepted,row["receipt"],attempt))
    return True

def run_delivery(path,stop):
    """Run inside the existing backend service; pending rows survive restarts."""
    if not recipient() or not mail.configured():
        logging.warning("Pilot email delivery not configured; enquiries will remain queued")
    while not stop.is_set():
        try:
            if deliver_one(path):
                continue
        except Exception:
            logging.warning("Pilot email queue temporarily unavailable")
        stop.wait(15)
