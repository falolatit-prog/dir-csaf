"""Private, device-bound visitor collections; never part of institutional inventory."""
import base64
import binascii
import hashlib
import json
import re
import secrets
import time
import accounts

TTL = 30 * 86400  # unverified workspace retention
VERIFIED_TTL = 180 * 86400
SESSION_IDLE = 86400
SESSION_MAX = 7 * 86400
MAX_WORKSPACES = 500
MAX_OBJECTS = 50
MAX_WORKSPACE_BYTES = 20_000_000
MAX_TOTAL_BYTES = 500_000_000
MAX_PHOTO = 450_000
MAX_RECORD = 450_000
TOKEN = re.compile(r"mlv_[A-Za-z0-9_-]{43}\Z")
HASH = re.compile(r"[a-f0-9]{64}\Z")

class Unauthorized(Exception):
    pass

class Conflict(Exception):
    pass

def _schema(db):
    db.executescript("""
    CREATE TABLE IF NOT EXISTS visitor_workspaces(
        id TEXT PRIMARY KEY, email TEXT NOT NULL, digest TEXT NOT NULL UNIQUE,
        last_seen INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS visitor_verified(
        owner TEXT PRIMARY KEY REFERENCES visitor_workspaces(id) ON DELETE CASCADE,
        email TEXT NOT NULL UNIQUE, verified_at INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS visitor_devices(
        digest TEXT PRIMARY KEY, owner TEXT NOT NULL REFERENCES visitor_workspaces(id) ON DELETE CASCADE,
        last_seen INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS visitor_sessions(
        digest TEXT PRIMARY KEY, owner TEXT NOT NULL REFERENCES visitor_workspaces(id) ON DELETE CASCADE,
        created INTEGER NOT NULL, last_seen INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS visitor_session_migrations(name TEXT PRIMARY KEY);
    CREATE TABLE IF NOT EXISTS visitor_recovery_codes(
        id TEXT PRIMARY KEY, owner TEXT NOT NULL REFERENCES visitor_workspaces(id) ON DELETE CASCADE,
        purpose TEXT NOT NULL, digest TEXT NOT NULL, expires INTEGER NOT NULL,
        attempts INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS visitor_objects(
        owner TEXT NOT NULL REFERENCES visitor_workspaces(id) ON DELETE CASCADE,
        id TEXT NOT NULL, version INTEGER NOT NULL, content TEXT NOT NULL,
        size INTEGER NOT NULL, PRIMARY KEY(owner,id));
    CREATE TABLE IF NOT EXISTS visitor_photos(
        owner TEXT NOT NULL REFERENCES visitor_workspaces(id) ON DELETE CASCADE,
        hash TEXT NOT NULL, mime TEXT NOT NULL, content BLOB NOT NULL,
        size INTEGER NOT NULL, PRIMARY KEY(owner,hash));
    """)

def _now(now):
    return int(time.time() if now is None else now)

def _prune(db, now):
    db.execute("DELETE FROM visitor_sessions WHERE last_seen<=? OR created<=?",(now-SESSION_IDLE,now-SESSION_MAX))
    db.execute("""DELETE FROM visitor_workspaces WHERE
        (last_seen<=? AND NOT EXISTS(SELECT 1 FROM visitor_verified v WHERE v.owner=visitor_workspaces.id))
        OR last_seen<=?""",(now-TTL,now-VERIFIED_TTL))

def _owner(db, token, now):
    if not isinstance(token,str) or not TOKEN.fullmatch(token):
        raise Unauthorized()
    digest=hashlib.sha256(token.encode()).hexdigest()
    row=db.execute("""SELECT w.id,w.email FROM visitor_sessions s JOIN visitor_workspaces w ON w.id=s.owner
        WHERE s.digest=? AND s.last_seen>? AND s.created>?""",(digest,now-SESSION_IDLE,now-SESSION_MAX)).fetchone()
    if not row:
        raise Unauthorized()
    db.execute("UPDATE visitor_sessions SET last_seen=? WHERE digest=?", (now,digest))
    db.execute("UPDATE visitor_workspaces SET last_seen=? WHERE id=?", (now,row[0]))
    return row

def _verified(db,owner):
    return bool(db.execute("SELECT 1 FROM visitor_verified WHERE owner=?",(owner,)).fetchone())

def _session(db,owner,token,now):
    db.execute("INSERT INTO visitor_sessions VALUES(?,?,?,?)",(hashlib.sha256(token.encode()).hexdigest(),owner,now,now))

def _transaction(db):
    _schema(db)
    db.execute("BEGIN IMMEDIATE")
    # Migrate once. Legacy creation timestamps are unavailable: use last activity.
    if not db.execute("SELECT 1 FROM visitor_session_migrations WHERE name='v2'").fetchone():
        db.execute("INSERT OR IGNORE INTO visitor_sessions SELECT digest,id,last_seen,last_seen FROM visitor_workspaces")
        db.execute("INSERT OR IGNORE INTO visitor_sessions SELECT digest,owner,last_seen,last_seen FROM visitor_devices")
        # Destroy obsolete login digests once copied, preventing accidental reuse.
        db.execute("UPDATE visitor_workspaces SET digest=lower(hex(randomblob(32)))")
        db.execute("DELETE FROM visitor_devices")
        db.execute("INSERT INTO visitor_session_migrations VALUES('v2')")

def _session_info(db,owner,token,now):
    verified=_verified(db,owner)
    created=db.execute("SELECT created FROM visitor_sessions WHERE digest=?",(hashlib.sha256(token.encode()).hexdigest(),)).fetchone()[0]
    return {"email_verified":verified,"retention_days":180 if verified else 30,
            "session_idle_seconds":SESSION_IDLE,"session_max_seconds":SESSION_MAX,
            "session_remaining_seconds":min(SESSION_IDLE,max(0,created+SESSION_MAX-now))}

def sign_out(token,all_devices=False,path=None,now=None):
    now=_now(now)
    with accounts.database(path) as db,db:
        _transaction(db)
        _prune(db,now)
        owner,_=_owner(db,token,now)
        if all_devices:
            if not _verified(db,owner): raise ValueError("Verify your email before signing out all devices")
            db.execute("DELETE FROM visitor_sessions WHERE owner=?",(owner,))
            db.execute("DELETE FROM visitor_recovery_codes WHERE owner=?",(owner,))
        else:
            db.execute("DELETE FROM visitor_sessions WHERE digest=?",(hashlib.sha256(token.encode()).hexdigest(),))
            db.execute("DELETE FROM visitor_recovery_codes WHERE owner=? AND purpose='verify'",(owner,))
    return {"signed_out":True}

def _quota(db, owner, delta):
    own=sum(db.execute("SELECT COALESCE(SUM(size),0) FROM "+table+" WHERE owner=?",(owner,)).fetchone()[0]
            for table in ("visitor_objects","visitor_photos"))
    total=sum(db.execute("SELECT COALESCE(SUM(size),0) FROM "+table).fetchone()[0]
              for table in ("visitor_objects","visitor_photos"))
    if own+delta>MAX_WORKSPACE_BYTES or total+delta>MAX_TOTAL_BYTES:
        raise ValueError("Visitor storage limit reached. Export your collection before adding more records.")

def create(email, consent, token=None, path=None, now=None):
    email=accounts.normalize_email(email)
    if consent is not True:
        raise ValueError("Collection storage consent required")
    now=_now(now)
    with accounts.database(path) as db, db:
        _transaction(db)
        _prune(db,now)
        if token:
            try:
                owner, existing=_owner(db,token,now)
            except Unauthorized:
                pass
            else:
                if existing!=email:
                    raise Conflict("This browser already has a different collection. End that session first.")
                return {"id":owner,"email":existing,"token":token,**_session_info(db,owner,token,now)}
        if db.execute("SELECT COUNT(*) FROM visitor_workspaces").fetchone()[0]>=MAX_WORKSPACES:
            raise ValueError("Visitor capacity reached. Try again later.")
    # Existing registration function preserves its public response and rate limits.
    accounts.register_visitor(email,path,now)
    token="mlv_"+secrets.token_urlsafe(32)
    owner=secrets.token_hex(16)
    with accounts.database(path) as db, db:
        _transaction(db)
        _prune(db,now)
        if db.execute("SELECT COUNT(*) FROM visitor_workspaces").fetchone()[0]>=MAX_WORKSPACES:
            raise ValueError("Visitor capacity reached. Try again later.")
        db.execute("INSERT INTO visitor_workspaces VALUES(?,?,?,?)",
                   (owner,email,secrets.token_hex(32),now))
        _session(db,owner,token,now)
        return {"id":owner,"email":email,"token":token,**_session_info(db,owner,token,now)}

def operate(token, action, payload=None, path=None, now=None):
    now=_now(now)
    p=payload or {}
    with accounts.database(path) as db, db:
        _transaction(db)
        _prune(db,now)
        owner,email=_owner(db,token,now)
        if action=="me":
            return {"id":owner,"email":email,**_session_info(db,owner,token,now)}
        if p.get("workspace_id") != owner:
            raise Conflict("Visitor workspace changed. Reload before continuing.")
        if action=="list":
            return {"objects":[{"id":i,"version":v} for i,v in db.execute(
                "SELECT id,version FROM visitor_objects WHERE owner=? ORDER BY id",(owner,))]}
        if action=="photo_put":
            digest=p.get("hash")
            mime=p.get("mime")
            if not isinstance(digest,str) or not HASH.fullmatch(digest) or mime not in ("image/jpeg","image/png","image/webp"):
                raise ValueError("Invalid photo reference")
            data=p.get("data")
            if not isinstance(data,str) or len(data)>600_000:
                raise ValueError("Photo exceeds visitor size limit")
            try:
                raw=base64.b64decode(data,validate=True)
            except (ValueError,binascii.Error):
                raise ValueError("Invalid photo encoding")
            if not raw or len(raw)>MAX_PHOTO or hashlib.sha256(raw).hexdigest()!=digest:
                raise ValueError("Photograph checksum mismatch or size limit")
            # Only inert image formats are allowed; images are returned as JSON, never executable content.
            if not ((mime=="image/jpeg" and raw.startswith(b"\xff\xd8\xff")) or
                    (mime=="image/png" and raw.startswith(b"\x89PNG\r\n\x1a\n")) or
                    (mime=="image/webp" and raw[:4]==b"RIFF" and raw[8:12]==b"WEBP")):
                raise ValueError("Invalid photo format")
            if not db.execute("SELECT 1 FROM visitor_photos WHERE owner=? AND hash=?",(owner,digest)).fetchone():
                _quota(db,owner,len(raw))
                db.execute("INSERT INTO visitor_photos VALUES(?,?,?,?,?)",(owner,digest,mime,raw,len(raw)))
            return {"saved":True}
        if action=="photo_get":
            row=db.execute("SELECT mime,content FROM visitor_photos WHERE owner=? AND hash=?",(owner,p.get("hash"))).fetchone()
            if not row:
                raise LookupError("Photo not found")
            return {"mime":row[0],"data":base64.b64encode(row[1]).decode("ascii")}
        if action=="get":
            row=db.execute("SELECT content FROM visitor_objects WHERE owner=? AND id=?",(owner,p.get("id"))).fetchone()
            if not row:
                raise LookupError("Artifact not found")
            return {"record":json.loads(row[0])}
        if action=="save":
            r=p.get("record")
            expected=p.get("expected_version")
            if not isinstance(r,dict):
                raise ValueError("Record required")
            oid=r.get("id")
            version=r.get("version")
            if not isinstance(oid,str) or not oid.strip() or len(oid)>128 or type(version) is not int or version<1:
                raise ValueError("Invalid artifact identifier or version")
            if expected is not None and (type(expected) is not int or version!=expected+1):
                raise Conflict("Invalid record version")
            if expected is None and version!=1:
                raise Conflict("New records must start at version one")
            refs=r.get("photos")
            inspections=r.get("inspections")
            if not isinstance(refs,list) or not 1<=len(refs)<=5 or not isinstance(inspections,list):
                raise ValueError("Photographs and inspections required")
            for i in inspections:
                if not isinstance(i,dict) or not isinstance(i.get("photo"),dict):
                    raise ValueError("Invalid inspection")
            for photo in refs+[i["photo"] for i in inspections]:
                if not isinstance(photo,dict) or not isinstance(photo.get("sha256"),str):
                    raise ValueError("Invalid photo reference")
                if not db.execute("SELECT 1 FROM visitor_photos WHERE owner=? AND hash=?",(owner,photo["sha256"])).fetchone():
                    raise ValueError("Referenced photo does not belong to this workspace")
            data=json.dumps(r,separators=(",",":"),ensure_ascii=True,allow_nan=False)
            size=len(data.encode())
            if size>MAX_RECORD:
                raise ValueError("Artifact history exceeds visitor storage limit")
            row=db.execute("SELECT version,size FROM visitor_objects WHERE owner=? AND id=?",(owner,oid)).fetchone()
            if (row is not None and row[0]!=expected) or (row is None and expected is not None):
                raise Conflict("Record changed. Reload before editing.")
            if row is None and db.execute("SELECT COUNT(*) FROM visitor_objects WHERE owner=?",(owner,)).fetchone()[0]>=MAX_OBJECTS:
                raise ValueError("Visitor collection limit is 50 artifacts")
            _quota(db,owner,size-(row[1] if row else 0))
            db.execute("INSERT INTO visitor_objects VALUES(?,?,?,?,?) ON CONFLICT(owner,id) DO UPDATE SET version=excluded.version,content=excluded.content,size=excluded.size",
                       (owner,oid,version,data,size))
            return {"saved":True,"version":version}
        raise LookupError("Unknown collection action")
