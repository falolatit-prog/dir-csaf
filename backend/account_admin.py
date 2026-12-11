"""Provision or reset an individual account without exposing its password."""
import argparse
import getpass
import json
import os
from pathlib import Path
import tempfile
from accounts import ROLES, normalize_username, password_hash

def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--users-file", required=True, type=Path)
    parser.add_argument("--username", required=True)
    parser.add_argument("--id", required=True)
    parser.add_argument("--role", required=True, choices=sorted(ROLES))
    args = parser.parse_args()
    username = normalize_username(args.username)
    if not username:
        parser.error("Invalid username")
    registry = json.loads(args.users_file.read_text())
    if any(u.get("username") == username and u.get("id") != args.id for u in registry):
        parser.error("Username already assigned")
    password = getpass.getpass("New password (12-256 characters): ")
    if password != getpass.getpass("Confirm password: "):
        parser.error("Passwords do not match")
    try:
        encoded = password_hash(password)
    except ValueError as error:
        parser.error(str(error))
    record = next((u for u in registry if u.get("id") == args.id), None)
    if record is None:
        record = {"id": args.id}
        registry.append(record)
    record.update(username=username, password_hash=encoded, role=args.role)
    os.umask(0o077)
    with tempfile.NamedTemporaryFile(mode="w", dir=args.users_file.parent, delete=False) as f:
        json.dump(registry, f, indent=2)
        f.flush()
        os.fsync(f.fileno())
        temporary = Path(f.name)
    try:
        os.replace(temporary, args.users_file)
    finally:
        temporary.unlink(missing_ok=True)
    print("Account configured. Existing API token credentials were preserved.")

if __name__ == "__main__":
    main()
