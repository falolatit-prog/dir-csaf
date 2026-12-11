import tempfile
import unittest
from pathlib import Path
import accounts

class AccountTests(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.path = str(Path(self.tmp.name) / "auth.db")
        self.now = 2000000000

    def tearDown(self):
        self.tmp.cleanup()

    def test_visitor_not_an_account(self):
        result = accounts.register_visitor(" Guest@Example.org ", self.path, self.now)
        self.assertEqual(result, {"registered": True, "email_verified": False, "scope": "public_visitor"})
        self.assertIsNone(accounts.login("guest@example.org", "Validpassword123!", self.path, self.now))
        accounts.register_visitor("guest@example.org", self.path, self.now)
        self.assertEqual(accounts.visitor_stats(self.path, self.now)["unverified_addresses"], 1)
        self.assertEqual(accounts.visitor_stats(self.path, self.now)["registrations"], 2)

    def test_invalid_email_and_rate(self):
        with self.assertRaises(ValueError):
            accounts.register_visitor("not an email", self.path, self.now)
        for _ in range(10):
            accounts.register_visitor("guest@example.org", self.path, self.now)
        with self.assertRaises(accounts.RateLimited):
            accounts.register_visitor("guest@example.org", self.path, self.now)
        self.assertEqual(accounts.visitor_stats(self.path, self.now+accounts.VISITOR_RETENTION+1)["registrations"], 0)

    def test_password_session_expiry_and_logout(self):
        accounts.provision("staff@example.org", "Validpassword123!", "field", self.path)
        self.assertIsNone(accounts.login("staff@example.org", "Wrongpassword123!", self.path, self.now))
        result = accounts.login("staff@example.org", "Validpassword123!", self.path, self.now)
        token = result["token"]
        self.assertEqual(accounts.session_identity(token, self.path, self.now), ("staff@example.org", "field"))
        self.assertIsNone(accounts.session_identity(token, self.path, self.now+accounts.SESSION_SECONDS))
        accounts.logout(token, self.path)
        self.assertIsNone(accounts.session_identity(token, self.path, self.now))

    def test_reset_revokes_previous_session(self):
        accounts.provision("admin@example.org", "Validpassword123!", "admin", self.path)
        token = accounts.login("admin@example.org", "Validpassword123!", self.path, self.now)["token"]
        accounts.provision("admin@example.org", "Changedpassword123!", "reader", self.path)
        self.assertIsNone(accounts.session_identity(token, self.path, self.now))
        self.assertIsNone(accounts.login("admin@example.org", "Validpassword123!", self.path, self.now))
        self.assertEqual(accounts.login("admin@example.org", "Changedpassword123!", self.path, self.now)["role"], "reader")

if __name__ == "__main__":
    unittest.main()
