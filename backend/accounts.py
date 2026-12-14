"""Separate visitor registry and provisioned institutional password sessions."""
import argparse
import contextlib
import getpass
import hashlib
import hmac
import os
import re
import secrets
import sqlite3
import time

ROLES = ("reader", "field", "reviewer", "admin")
ITERATIONS = 600_000
SESSION_SECONDS = 8 * 3600
STAFF_IDLE_SECONDS = 30 * 60
ADMIN_IDLE_SECONDS = 15 * 60
VISITOR_RETENTION = 30 * 86400
EMAIL = re.compile(r"[A-Za-z0-9.!#$%&'*+/=?^_`{|}~-]+@[A-Za-z0-9](?:[A-Za-z0-9.-]*[A-Za-z0-9])?\.[A-Za-z]{2,63}\Z")

class RateLimited(Exception):
    pass

def database_path():
    return os.environ.get("DIRCSAF_ACCOUNTS_DB", os.environ.get("DIRCSAF_DB", "dircsaf.db") + ".accounts")

def normalize_email(value):
    if not isinstance(value, str):
        raise ValueError("Valid email address required")
    email = value.strip().lower()
    if len(email) > 254 or not EMAIL.fullmatch(email) or ".." in email:
        raise ValueError("Valid email address required")
    return email

@contextlib.contextmanager
def database(path=None):
    path = str(path or database_path())
    # The deployed service has UMask=0077 and a private StateDirectory.
    # Enforce private permissions for a file created by the provisioning CLI too.
    if path != ":memory:":
        fd = os.open(path, os.O_CREAT | os.O_RDWR, 0o600)
        os.close(fd)
    db = sqlite3.connect(path, timeout=10)
    try:
        db.execute("PRAGMA foreign_keys=ON")
        db.executescript("""
        CREATE TABLE IF NOT EXISTS visitor_registrations (
            email TEXT PRIMARY KEY, first_seen INTEGER NOT NULL,
            last_seen INTEGER NOT NULL, visits INTEGER NOT NULL);
        CREATE TABLE IF NOT EXISTS institutional_accounts (
            email TEXT PRIMARY KEY, role TEXT NOT NULL,
            salt BLOB NOT NULL, password_hash BLOB NOT NULL);
        CREATE TABLE IF NOT EXISTS account_sessions (
            digest TEXT PRIMARY KEY, email TEXT NOT NULL REFERENCES institutional_accounts(email),
            expires INTEGER NOT NULL);
        CREATE TABLE IF NOT EXISTS auth_rate (
            bucket TEXT NOT NULL, window INTEGER NOT NULL, attempts INTEGER NOT NULL,
            PRIMARY KEY(bucket,window));
        """)
        # Add last activity without deleting accounts or existing records.
        with db:
            db.execute("BEGIN IMMEDIATE")
            if "last_seen" not in {r[1] for r in db.execute("PRAGMA table_info(account_sessions)")}:
                db.execute("ALTER TABLE account_sessions ADD COLUMN last_seen INTEGER")
                # Legacy sessions have no reliable idle timestamp. Require a fresh sign-in.
                db.execute("DELETE FROM account_sessions")
        yield db
    finally:
        db.close()

def _digest(text):
    return hashlib.sha256(text.encode()).hexdigest()

def _password_hash(password, salt):
    return hashlib.pbkdf2_hmac("sha256", password.encode("utf-8"), salt, ITERATIONS)

def _valid_password(value):
    if not isinstance(value, str) or not 12 <= len(value) <= 128:
        return False
    try:
        return len(value.encode("utf-8")) <= 512
    except UnicodeError:
        return False

def _rate(db, kind, email, now):
    # Bound total requests reaching expensive credential verification.
    # No reliance on untrusted forwarded IP headers.
    period, total, per_email = (60, 30, 5) if kind == "login" else (3600, 300, 10)
    window = now // period
    keys = [(kind + ":all", total), (kind + ":" + _digest(email), per_email)]
    with db:
        db.execute("BEGIN IMMEDIATE")
        db.execute("DELETE FROM auth_rate WHERE bucket LIKE ? AND window < ?", (kind + ":%", window - 1))
        counts = []
        for bucket, limit in keys:
            row = db.execute("SELECT attempts FROM auth_rate WHERE bucket=? AND window=?", (bucket, window)).fetchone()
            counts.append((bucket, limit, row[0] if row else 0))
        if any(count >= limit for _, limit, count in counts):
            raise RateLimited("Too many attempts. Try again later.")
        for bucket, _, _ in counts:
            db.execute("INSERT INTO auth_rate VALUES(?,?,1) ON CONFLICT(bucket,window) DO UPDATE SET attempts=attempts+1", (bucket, window))

def register_visitor(email, path=None, now=None):
    email = normalize_email(email)
    now = int(time.time() if now is None else now)
    with database(path) as db:
        _rate(db, "visitor", email, now)
        with db:
            db.execute("DELETE FROM visitor_registrations WHERE last_seen < ?", (now - VISITOR_RETENTION,))
            db.execute("""INSERT INTO visitor_registrations VALUES(?,?,?,1)
                ON CONFLICT(email) DO UPDATE SET last_seen=excluded.last_seen,
                visits=visitor_registrations.visits+1""", (email, now, now))
    # Never return private identity, existing-account state, or an institutional token.
    return {"registered": True, "email_verified": False, "scope": "public_visitor"}

def visitor_stats(path=None, now=None):
    now = int(time.time() if now is None else now)
    with database(path) as db, db:
        db.execute("DELETE FROM visitor_registrations WHERE last_seen < ?", (now - VISITOR_RETENTION,))
        count, visits = db.execute("SELECT COUNT(*),COALESCE(SUM(visits),0) FROM visitor_registrations").fetchone()
    return {"unverified_addresses": count, "registrations": visits, "retention_days": 30}

def provision(email, password, role, path=None):
    email = normalize_email(email)
    if role not in ROLES or not _valid_password(password):
        raise ValueError("Choose a valid role and a password of 12 to 128 characters")
    salt = secrets.token_bytes(32)
    digest = _password_hash(password, salt)
    with database(path) as db, db:
        db.execute("""INSERT INTO institutional_accounts VALUES(?,?,?,?)
            ON CONFLICT(email) DO UPDATE SET role=excluded.role,salt=excluded.salt,password_hash=excluded.password_hash""",
            (email, role, salt, digest))
        db.execute("DELETE FROM account_sessions WHERE email=?", (email,))

def login(email, password, path=None, now=None):
    try:
        email = normalize_email(email)
    except ValueError:
        email = "invalid"
    now = int(time.time() if now is None else now)
    with database(path) as db:
        _rate(db, "login", email, now)
        row = db.execute("SELECT role,salt,password_hash FROM institutional_accounts WHERE email=?", (email,)).fetchone()
        valid = _valid_password(password)
        # Same KDF for known and unknown identities; never reveal which exists.
        candidate = _password_hash(password if valid else "invalid-password", row[1] if row else b"\0" * 32)
        if not valid or not row or not hmac.compare_digest(candidate, row[2]):
            return None
        token = "mls_" + secrets.token_urlsafe(32)
        with db:
            db.execute("BEGIN IMMEDIATE")
            current = db.execute("SELECT role,salt,password_hash FROM institutional_accounts WHERE email=?", (email,)).fetchone()
            if current != row:
                return None
            db.execute("DELETE FROM account_sessions WHERE expires<=?", (now,))
            db.execute("INSERT INTO account_sessions(digest,email,expires,last_seen) VALUES(?,?,?,?)", (_digest(token), email, now + SESSION_SECONDS,now))
    return {"token": token, "expires_in": SESSION_SECONDS, "idle_seconds":ADMIN_IDLE_SECONDS if row[0]=="admin" else STAFF_IDLE_SECONDS, "role": row[0]}

def session_identity(token, path=None, now=None):
    if not isinstance(token, str) or not token.startswith("mls_") or len(token) != 47:
        return None
    now = int(time.time() if now is None else now)
    with database(path) as db,db:
        db.execute("BEGIN IMMEDIATE")
        row = db.execute("""SELECT a.email,a.role,s.last_seen FROM account_sessions s
            JOIN institutional_accounts a ON a.email=s.email
            WHERE s.digest=? AND s.expires>?""", (_digest(token), now)).fetchone()
        if not row or row[1] not in ROLES or row[2] is None:
            return None
        idle=ADMIN_IDLE_SECONDS if row[1]=="admin" else STAFF_IDLE_SECONDS
        if row[2]<=now-idle:
            db.execute("DELETE FROM account_sessions WHERE digest=?",(_digest(token),))
            return None
        db.execute("UPDATE account_sessions SET last_seen=? WHERE digest=?",(now,_digest(token)))
        return (row[0],row[1])

def logout(token, path=None):
    if isinstance(token, str) and token.startswith("mls_") and len(token) == 47:
        with database(path) as db, db:
            db.execute("DELETE FROM account_sessions WHERE digest=?", (_digest(token),))
    return {"signed_out": True}

def main():
    parser = argparse.ArgumentParser(description="Provision or reset an authorized institutional account.")
    parser.add_argument("email")
    parser.add_argument("--role", choices=ROLES, required=True)
    args = parser.parse_args()
    password = getpass.getpass("Password (12+ characters): ")
    if password != getpass.getpass("Confirm password: "):
        raise SystemExit("Passwords do not match")
    provision(args.email, password, args.role)
    print("Institutional account provisioned. Previous sessions revoked.")

if __name__ == "__main__":
    main()
