"""Individual high-entropy bearer credentials and role-based authorization."""
import accounts
import hashlib
import hmac
import json
import os
from pathlib import Path

def authenticate(header):
    if not isinstance(header,str) or not header.startswith("Bearer "): return None
    token=header[7:]
    if len(token)<24 or len(token)>512: return None
    if os.environ.get("DIRCSAF_MODE")=="production":
        if token.startswith("mls_"): return accounts.session_identity(token)
        path=os.environ.get("DIRCSAF_USERS_FILE")
        if not path: return None
        users=json.loads(Path(path).read_text())
        digest=hashlib.sha256(token.encode()).hexdigest()
        for user in users:
            if hmac.compare_digest(digest,user["token_sha256"]) and user["role"] in ("reader","field","reviewer","admin"):
                return user["id"],user["role"]
        return None
    expected=os.environ.get("DIRCSAF_DEV_TOKEN","")
    if len(expected)>=24 and hmac.compare_digest(token,expected): return "development-user","admin"
    return None

def permitted(role,method,path):
    if method=="GET": return True
    if role=="admin": return True
    if role=="reader": return False
    if path in ("/ai/train","/ai/evaluate","/environment/limits"): return False
    if path=="/ai/movement/record": return role=="reviewer"
    if path=="/ai/movement/reconcile": return role in ("field","reviewer")
    if path=="/ai/preservation/fit": return False
    if path=="/ai/preservation/outcome": return role=="reviewer"
    if path in ("/ai/preservation/snapshot","/ai/preservation/predict"): return role in ("field","reviewer")
    if path=="/ai/vision/reference": return role=="reviewer"
    if path in ("/ai/vision/recognize","/ai/vision/change"): return role in ("field","reviewer")
    if path in ("/photos","/observations","/observations/sync","/environment","/ai/predict","/evidence"): return True
    if role=="reviewer":
        return path=="/actions" or path.endswith("/review") or path.endswith("/transition")
    return False
