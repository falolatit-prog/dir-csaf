"""Password credentials and bounded, short-lived sessions for one API process."""
import hashlib
import hmac
import json
import os
import re
import secrets
import threading
import time
from collections import deque
from pathlib import Path

ROLES = {"reader", "field", "reviewer", "admin"}
SESSION_SECONDS = 8 * 60 * 60
ITERATIONS = 600_000
_LOCK = threading.Lock()
_WORK = threading.BoundedSemaphore(2)
_SESSIONS = {}
_ATTEMPTS = {}
_GLOBAL = deque()

def normalize_username(value):
    if not isinstance(value, str):
        return ""
    value = value.strip().lower()
    return value if re.fullmatch(r"[a-z0-9][a-z0-9._@+-]{0,127}", value) else ""

def password_hash(password, salt=None):
    if not isinstance(password, str) or not 12 <= len(password) <= 256:
        raise ValueError("Password must contain 12 to 256 characters")
    salt = secrets.token_hex(16) if salt is None else salt
    digest = hashlib.pbkdf2_hmac("sha256", password.encode(), bytes.fromhex(salt), ITERATIONS)
    return salt + ":" + digest.hex()

def verify_password(password, encoded):
    if not isinstance(password, str) or not 12 <= len(password) <= 256:
        return False
    try:
        salt, digest = encoded.split(":")
        if len(salt) != 32 or len(digest) != 64:
            return False
        return hmac.compare_digest(password_hash(password, salt), encoded)
    except (ValueError, AttributeError, TypeError):
        return False

def users():
    path = os.environ.get("DIRCSAF_USERS_FILE")
    return json.loads(Path(path).read_text()) if path else []

def _digest(token):
    return hashlib.sha256(token.encode()).hexdigest()

def login(username, password):
    """Return (HTTP status, body). Never persist plaintext passwords or sessions."""
    if os.environ.get("DIRCSAF_MODE") != "production":
        return 503, {"error": "Institutional sign-in is not configured"}
    username = normalize_username(username)
    if not username or not isinstance(password, str) or not 12 <= len(password) <= 256:
        return 401, {"error": "Invalid username or password"}
    now = time.monotonic()
    with _LOCK:
        while _GLOBAL and _GLOBAL[0] <= now - 60:
            _GLOBAL.popleft()
        for key, attempts in list(_ATTEMPTS.items()):
            while attempts and attempts[0] <= now - 300:
                attempts.popleft()
            if not attempts:
                del _ATTEMPTS[key]
        if len(_GLOBAL) >= 60 or len(_ATTEMPTS.get(username, ())) >= 8:
            return 429, {"error": "Too many sign-in attempts. Try again later."}
        _GLOBAL.append(now)
        _ATTEMPTS.setdefault(username, deque()).append(now)
    if not _WORK.acquire(blocking=False):
        return 429, {"error": "Sign-in is busy. Try again shortly."}
    try:
        user = next((u for u in users() if u.get("username") == username and u.get("role") in ROLES and u.get("password_hash")), None)
        # Perform the same costly verification for an unknown username.
        encoded = user["password_hash"] if user else ("0" * 32 + ":" + "0" * 64)
        matched = verify_password(password, encoded)
        if user is None or not matched:
            return 401, {"error": "Invalid username or password"}
        token = secrets.token_urlsafe(32)
        with _LOCK:
            now = time.monotonic()
            for key, record in list(_SESSIONS.items()):
                if record[0] <= now:
                    del _SESSIONS[key]
            if len(_SESSIONS) >= 2048:
                return 503, {"error": "Session capacity reached. Try again later."}
            _SESSIONS[_digest(token)] = (now + SESSION_SECONDS, user["id"], username, encoded)
        return 200, {"token": token, "expires_in": SESSION_SECONDS, "id": user["id"], "role": user["role"]}
    finally:
        _WORK.release()

def session_principal(token, registry):
    key = _digest(token)
    with _LOCK:
        record = _SESSIONS.get(key)
        if record is None:
            return None
        expires, uid, username, encoded = record
        if expires <= time.monotonic():
            _SESSIONS.pop(key, None)
            return None
    for user in registry:
        if user.get("id") == uid and user.get("username") == username and user.get("role") in ROLES and user.get("password_hash") == encoded:
            return uid, user["role"]
    revoke(token)
    return None

def revoke(token):
    with _LOCK:
        _SESSIONS.pop(_digest(token), None)
