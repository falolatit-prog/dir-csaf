"""Email ownership verification and passwordless access to verified visitor workspaces."""
import hashlib
import hmac
import os
import re
import secrets
import smtplib
import ssl
from email.message import EmailMessage

import accounts
import visitor_collections as vc

CODE_TTL=600
MAX_ATTEMPTS=5
MAX_DEVICES=10
ALPHABET="23456789ABCDEFGHJKLMNPQRSTUVWXYZ"
CHALLENGE=re.compile(r"[a-f0-9]{32}\Z")
CODE=re.compile(r"[23456789ABCDEFGHJKLMNPQRSTUVWXYZ]{12}\Z")

class MailUnavailable(Exception):
    pass

def configured():
    return all(os.environ.get(k) for k in ("DIRCSAF_SMTP_HOST","DIRCSAF_SMTP_USER","DIRCSAF_SMTP_PASSWORD","DIRCSAF_SMTP_FROM"))

def send_code(email,code,purpose):
    if not configured():
        raise MailUnavailable("Email recovery is not configured")
    msg=EmailMessage()
    msg["From"]=os.environ["DIRCSAF_SMTP_FROM"]
    msg["To"]=email
    msg["Subject"]="MuseoLens collection "+("verification" if purpose=="verify" else "access")+" code"
    msg.set_content("Your MuseoLens code is "+code+".\n\nEnter it on the screen where you requested it. It expires in 10 minutes and is single-use. If you did not request it, ignore this email. Do not share this code.")
    send_message(msg)

def send_message(msg):
    if not configured():
        raise MailUnavailable("Email delivery is not configured")
    try:
        port=int(os.environ.get("DIRCSAF_SMTP_PORT","587"))
        if port not in (465,587):
            raise ValueError("Unsupported SMTP port")
        context=ssl.create_default_context()
        if port==465:
            connection=smtplib.SMTP_SSL(os.environ["DIRCSAF_SMTP_HOST"],port,timeout=5,context=context)
        else:
            connection=smtplib.SMTP(os.environ["DIRCSAF_SMTP_HOST"],port,timeout=5)
        with connection as smtp:
            if port==587:
                smtp.ehlo()
                smtp.starttls(context=context)
                smtp.ehlo()
            smtp.login(os.environ["DIRCSAF_SMTP_USER"],os.environ["DIRCSAF_SMTP_PASSWORD"])
            refused=smtp.send_message(msg)
            if refused:
                raise MailUnavailable("Recipient refused")
    except (OSError,ValueError,smtplib.SMTPException):
        raise MailUnavailable("Email delivery unavailable") from None

def _digest(challenge,code):
    return hashlib.sha256((challenge+":"+code).encode()).hexdigest()

def _rate(db,email,now):
    window=now//3600
    keys=[("recovery:all",60),("recovery:"+accounts._digest(email),3)]
    db.execute("DELETE FROM auth_rate WHERE bucket LIKE 'recovery:%' AND window<?",(window-1,))
    for bucket,limit in keys:
        row=db.execute("SELECT attempts FROM auth_rate WHERE bucket=? AND window=?",(bucket,window)).fetchone()
        if row and row[0]>=limit:
            raise accounts.RateLimited("Too many email requests")
    for bucket,_ in keys:
        db.execute("INSERT INTO auth_rate VALUES(?,?,1) ON CONFLICT(bucket,window) DO UPDATE SET attempts=attempts+1",(bucket,window))

def start(purpose,email=None,token=None,path=None,now=None,sender=None):
    if purpose not in ("verify","recover"):
        raise ValueError("Invalid recovery operation")
    if sender is None:
        if not configured():
            raise MailUnavailable("Email recovery is not configured")
        sender=send_code
    now=vc._now(now)
    challenge=secrets.token_hex(16)
    code="".join(secrets.choice(ALPHABET) for _ in range(12))
    with accounts.database(path) as db,db:
        vc._transaction(db)
        vc._prune(db,now)
        db.execute("DELETE FROM visitor_recovery_codes WHERE expires<=?",(now,))
        if purpose=="verify":
            owner,email=vc._owner(db,token,now)
        else:
            email=accounts.normalize_email(email)
            row=db.execute("SELECT owner FROM visitor_verified WHERE email=?",(email,)).fetchone()
            owner=row[0] if row else None
        _rate(db,email,now)
        if owner:
            # Do not invalidate another legitimate outstanding challenge.
            db.execute("INSERT INTO visitor_recovery_codes VALUES(?,?,?,?,?,0)",(challenge,owner,purpose,_digest(challenge,code),now+CODE_TTL))
    if owner:
        try:
            sender(email,code,purpose)
        except MailUnavailable:
            with accounts.database(path) as db,db:
                vc._transaction(db)
                db.execute("DELETE FROM visitor_recovery_codes WHERE id=?",(challenge,))
            if purpose=="verify":
                raise
            # Recovery has the same public response for unknown email and mail failure.
    return {"challenge":challenge,"expires_in":CODE_TTL,"message":"If email delivery is available for this request, a code will arrive shortly."}

def finish(purpose,challenge,code,token=None,path=None,now=None):
    if purpose not in ("verify","recover") or not isinstance(challenge,str) or not CHALLENGE.fullmatch(challenge):
        raise ValueError("Invalid or expired code")
    if not isinstance(code,str):
        raise ValueError("Invalid or expired code")
    code=code.strip().upper().replace("-","").replace(" ","")
    now=vc._now(now)
    result=None
    with accounts.database(path) as db,db:
        vc._transaction(db)
        vc._prune(db,now)
        if purpose=="verify":
            current,_=vc._owner(db,token,now)
        else:
            current=None
        row=db.execute("""SELECT c.owner,c.digest,c.expires,c.attempts,w.email
            FROM visitor_recovery_codes c JOIN visitor_workspaces w ON w.id=c.owner
            WHERE c.id=? AND c.purpose=?""",(challenge,purpose)).fetchone()
        if row and row[2]>now and row[3]<MAX_ATTEMPTS and (purpose!="verify" or current==row[0]):
            owner,digest,_,_,email=row
            if not CODE.fullmatch(code) or not hmac.compare_digest(digest,_digest(challenge,code)):
                db.execute("UPDATE visitor_recovery_codes SET attempts=attempts+1 WHERE id=?",(challenge,))
            else:
                db.execute("DELETE FROM visitor_recovery_codes WHERE id=?",(challenge,))
                if purpose=="verify":
                    existing=db.execute("SELECT owner FROM visitor_verified WHERE email=?",(email,)).fetchone()
                    if not existing or existing[0]==owner:
                        db.execute("INSERT OR IGNORE INTO visitor_verified VALUES(?,?,?)",(owner,email,now))
                        result={"id":owner,"email":email,**vc._session_info(db,owner,token,now)}
                elif db.execute("SELECT 1 FROM visitor_verified WHERE owner=? AND email=?",(owner,email)).fetchone():
                    # Retain at most ten active sessions per verified workspace.
                    rows=db.execute("SELECT digest FROM visitor_sessions WHERE owner=? ORDER BY last_seen DESC,digest",(owner,)).fetchall()
                    for old in rows[MAX_DEVICES-1:]:
                        db.execute("DELETE FROM visitor_sessions WHERE digest=?",(old[0],))
                    new_token="mlv_"+secrets.token_urlsafe(32)
                    vc._session(db,owner,new_token,now)
                    db.execute("UPDATE visitor_workspaces SET last_seen=? WHERE id=?",(now,owner))
                    result={"id":owner,"email":email,"token":new_token,**vc._session_info(db,owner,new_token,now)}
    if result is None:
        raise ValueError("Invalid or expired code, or this email is already associated with another verified collection.")
    return result
