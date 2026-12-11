import json
import os
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch
import accounts
from access import authenticate

class AccountTests(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.file = Path(self.tmp.name) / "users.json"
        self.password = "example-testing-password"
        self.api_token = "test-existing-api-token-123456789"
        import hashlib
        self.user = {"id":"staff-1","role":"reader","username":"staff@example.test",
                     "password_hash":accounts.password_hash(self.password),
                     "token_sha256":hashlib.sha256(self.api_token.encode()).hexdigest()}
        self.file.write_text(json.dumps([self.user]))
        self.env = patch.dict(os.environ, {"DIRCSAF_MODE":"production","DIRCSAF_USERS_FILE":str(self.file)})
        self.env.start()
        accounts._SESSIONS.clear()
        accounts._ATTEMPTS.clear()
        accounts._GLOBAL.clear()
    def tearDown(self):
        self.env.stop()
        self.tmp.cleanup()
    def test_password_and_api_token(self):
        self.assertEqual(accounts.login("staff@example.test", "incorrect-password")[0], 401)
        status, result = accounts.login("STAFF@example.test", self.password)
        self.assertEqual(status, 200)
        token = result["token"]
        self.assertEqual(authenticate("Bearer "+token), ("staff-1","reader"))
        self.assertEqual(authenticate("Bearer "+self.api_token), ("staff-1","reader"))
        accounts.revoke(token)
        self.assertIsNone(authenticate("Bearer "+token))
    def test_password_reset_invalidates_session(self):
        status, result = accounts.login("staff@example.test", self.password)
        self.assertEqual(status, 200)
        self.user["password_hash"] = accounts.password_hash("different-password")
        self.file.write_text(json.dumps([self.user]))
        self.assertIsNone(authenticate("Bearer "+result["token"]))
    def test_rate_limit_and_unknown_user(self):
        self.assertEqual(accounts.login("nobody", self.password)[0], 401)
        with patch.object(accounts, "verify_password", return_value=False):
            for _ in range(8):
                self.assertEqual(accounts.login("staff@example.test", self.password)[0],401)
            self.assertEqual(accounts.login("staff@example.test", self.password)[0],429)

if __name__ == "__main__":
    unittest.main()
