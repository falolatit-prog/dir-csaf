import json
import os
import tempfile
import threading
import unittest
import urllib.error
import urllib.request
from pathlib import Path
from unittest.mock import patch
from http.server import ThreadingHTTPServer
import accounts
import server

class AccountHttpTests(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        root = Path(self.tmp.name)
        self.accounts_path = str(root / "accounts.db")
        registry = root / "users.json"
        registry.write_text("[]")
        self.env = patch.dict(os.environ, {"DIRCSAF_MODE":"production",
            "DIRCSAF_USERS_FILE":str(registry), "DIRCSAF_ACCOUNTS_DB":self.accounts_path})
        self.env.start()
        self.dbpatch = patch.object(server, "DB_PATH", str(root / "institution.db"))
        self.dbpatch.start()
        accounts.provision("admin@example.org", "Validpassword123!", "admin", self.accounts_path)
        accounts.provision("reader@example.org", "Validpassword123!", "reader", self.accounts_path)
        self.httpd = ThreadingHTTPServer(("127.0.0.1", 0), server.Handler)
        self.thread = threading.Thread(target=self.httpd.serve_forever, daemon=True)
        self.thread.start()
        self.url = "http://127.0.0.1:" + str(self.httpd.server_port)

    def tearDown(self):
        self.httpd.shutdown()
        self.httpd.server_close()
        self.thread.join()
        self.dbpatch.stop()
        self.env.stop()
        self.tmp.cleanup()

    def request(self, path, payload=None, token=None):
        headers = {}
        if payload is not None:
            headers["Content-Type"] = "application/json"
        if token is not None:
            headers["Authorization"] = "Bearer " + token
        req = urllib.request.Request(self.url+path, data=None if payload is None else json.dumps(payload).encode(), headers=headers)
        try:
            with urllib.request.urlopen(req, timeout=10) as response:
                return response.status, json.load(response)
        except urllib.error.HTTPError as response:
            return response.code, json.load(response)

    def test_visitor_never_gets_institutional_access(self):
        self.assertEqual(self.request("/visitor/register", {"email":"guest@example.org"})[0], 400)
        code, body = self.request("/visitor/register", {"email":"guest@example.org", "consent":True})
        self.assertEqual(code, 200)
        self.assertNotIn("token", body)
        self.assertFalse(body["email_verified"])
        self.assertEqual(self.request("/objects")[0], 401)
        self.assertEqual(self.request("/visitor/stats")[0], 401)
        self.assertEqual(self.request("/auth/login", {"email":"guest@example.org","password":"Validpassword123!"})[0], 401)

    def test_institutional_login_and_logout(self):
        code, body = self.request("/auth/login", {"email":"reader@example.org","password":"Validpassword123!"})
        self.assertEqual(code, 200)
        token = body["token"]
        self.assertEqual(self.request("/me", token=token), (200, {"id":"reader@example.org","role":"reader"}))
        self.assertEqual(self.request("/objects", token=token)[0], 200)
        self.assertEqual(self.request("/objects", {}, token)[0], 403)
        self.assertEqual(self.request("/visitor/stats", token=token)[0], 403)
        self.assertEqual(self.request("/auth/logout", {}, token)[0], 200)
        self.assertEqual(self.request("/objects", token=token)[0], 401)

    def test_admin_stats(self):
        self.request("/visitor/register", {"email":"guest@example.org", "consent":True})
        _, body = self.request("/auth/login", {"email":"admin@example.org","password":"Validpassword123!"})
        code, result = self.request("/visitor/stats", token=body["token"])
        self.assertEqual(code, 200)
        self.assertEqual(result["unverified_addresses"], 1)
        self.assertNotIn("guest@example.org", json.dumps(result))

if __name__ == "__main__":
    unittest.main()
