# Museolens visitor and institutional access

- The public catalog stays unchanged. The visitor page displays the imported catalog records, attributed photographs, documented conservation events, and separately marked deterministic example operational timelines.
- Visitors submit an email and consent. The server records unverified email addresses and registration timestamps in a separate SQLite accounts database. No private account or institutional bearer token is created. Browser session state is a convenience, not an authentication boundary. Visitor images in the AI demonstration are processed in the browser.
- Visitor records older than 30 days are pruned when registration or aggregate statistics are accessed. This is activity-based pruning, not guaranteed timed deletion. Counts are registrations, not verified people. The registry must not be used for marketing without separate authorization.
- The institutional dashboard accepts email and password for manually provisioned accounts. Passwords use salted PBKDF2-HMAC-SHA256 with 600,000 iterations; random bearer sessions expire after eight hours and can be revoked on logout or password reset. Legacy API credentials remain for authorized integrations.
- Institution roles apply to the existing shared operational database. Do not provision accounts for separate institutions against this single database until server-side tenant isolation is implemented and tested. Visitor access never creates an institutional role.
- The simulated prediction exercise trains the existing preservation learning code on 40 generated training objects and evaluates it on 20 later generated objects. This does not establish real-world model accuracy.

## Upgrade the EC2 deployment

Back up the operational SQLite database using SQLite's online backup facility before changing the application. Fast-forward the repository, run the complete backend tests, provision the administrator interactively, restart the existing systemd unit and verify legacy credentials and password login. The service's existing DIRCSAF_DB determines the default accounts database path (operational filename plus .accounts). No new cloud services or Vercel variables are required.

Provision or reset a password as the service user (the password is prompted without echo):

    cd ~/dir-csaf/backend
    DIRCSAF_DB=/var/lib/dir-csaf/dircsaf.db .venv/bin/python -m accounts admin@example.org --role admin

This replaces the password and revokes existing password sessions. Do not put passwords in commands, chat or GitHub. User self-service password recovery, verified email identity, institutional tenant isolation, mobile password UI and production load/security validation remain separate work.
