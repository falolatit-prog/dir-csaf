# Deployment guide

## Web
Vercel project connected to falolatit-prog/dir-csaf, production branch main, root directory frontend, build command npm run build, output dist. The public page is / and the dashboard is /workspace.html. Without a reachable backend, the dashboard shows fictional read-only examples.

## Private single-institution backend
Use a maintained Linux host with Docker Compose, persistent encrypted storage, a DNS hostname pointing to the host, and firewall rules allowing 80/443 only (plus restricted administrative access). Do not expose SQLite or the API container port directly.

1. Create a private directory outside version control. From the repo root run:
   ```sh
   mkdir -p private
   chmod 700 private
   python backend/provision_user.py private/users.json registrar admin
   sudo chown -R 10001:10001 private
   ```
   Deliver the generated credential privately. Additional roles: reader, field, reviewer. The registry stores high-entropy token digests; re-provisioning rotates a credential. Never commit the registry or tokens.
2. Set DIRCSAF_DOMAIN to the backend DNS hostname in the shell, then run `docker compose up -d --build`. Caddy terminates HTTPS; the backend is reachable only on the internal network.
3. In Vercel, set DIRCSAF_BACKEND_URL to the HTTPS backend origin and DIRCSAF_AUTH_MODE=individual. Redeploy. Enter the individual's access token in the workspace, not in public environment variables.
4. Use the same HTTPS origin and individual credential in the mobile application.
5. Back up the SQLite database using its backup API or a quiesced snapshot and test restoration. Restrict host filesystem access. Protect local mobile storage using managed devices; the app itself does not encrypt its local queue.

This is a deployment configuration, not an independently reviewed production service. Do not enter actual collection records until institutional authorization, security review and operational safeguards are in place.

## Android
From mobile: install dependencies, run npm test and npx expo export --platform android. Use Expo EAS with Lola's Expo account and project, link the project with eas init, then build with the preview profile (APK) for internal device checks or production profile (AAB). The Android package is org.dircsaf.fieldverification. Confirm package availability and ownership before publishing. Lola must establish the Google Play Console developer account, complete verification and any applicable testing or policy requirements, and authorize signing/submission. No store publication is claimed.

## Evidence
See LOCAL_VERIFICATION_2026-11-27.md for executed checks and scope. Full deployment, Android build, device checks and real collections validation require separate evidence.
