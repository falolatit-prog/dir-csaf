"""Provision or rotate an individual credential; run on the private backend host."""
import argparse
import hashlib
import json
import os
import secrets
from pathlib import Path

def main():
    p=argparse.ArgumentParser()
    p.add_argument("file",type=Path);p.add_argument("user_id")
    p.add_argument("role",choices=("reader","field","reviewer","admin"))
    args=p.parse_args()
    users=json.loads(args.file.read_text()) if args.file.exists() else []
    token=secrets.token_urlsafe(36)
    users=[u for u in users if u["id"]!=args.user_id]
    users.append({"id":args.user_id,"role":args.role,"token_sha256":hashlib.sha256(token.encode()).hexdigest()})
    tmp=args.file.with_suffix(".tmp")
    fd=os.open(tmp,os.O_CREAT|os.O_TRUNC|os.O_WRONLY,0o600)
    with os.fdopen(fd,"w") as f: json.dump(users,f)
    os.chmod(tmp,0o600);os.replace(tmp,args.file)
    print("Deliver this credential privately once; do not commit or paste it into a shared chat:")
    print(token)
if __name__=="__main__": main()
