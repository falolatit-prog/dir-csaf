# Personal visitor collections

Visitors enter an email address and consent, with no password or initial email verification. The browser receives a secure HttpOnly, same-site cookie; the backend stores a digest of its random credential and associates a unique workspace ID with the unverified email. A second browser submitting the same email gets a separate workspace, never access to the first workspace. Cross-device recovery requires verified email ownership and is not implemented.

Records, photos, tags, inspections, learned findings, movements and corrective actions are persisted in the accounts database on AWS. The existing institutional inventory and public collections are separate. Records use optimistic versions; photographs are checksum-verified and scoped to the workspace. The visitor UI checks the workspace ID to avoid stale-tab writes. Existing unowned browser-local data are not automatically attached to an account.

Workspace storage limits: 50 objects and 20 MB per workspace; 450,000 bytes per stored image and record metadata; 500 active workspaces and 500 MB of logical visitor storage across workspaces. Large photos are resized and compressed. Workspaces expire after 30 days without collection activity; expired rows are pruned when the collection service is used. This is not guaranteed timed deletion. Ending browser access removes its cookie; without recovery, the old workspace cannot be reopened. Export before ending access. Do not use this visitor mode for confidential records.

## Deployment and tests

Deploy the updated AWS backend first. Run all Python unit tests, including test_visitor_collections.py, then restart dir-csaf. Publish the frontend once backend tests pass. Check email-only registration, same-browser reload, second browser isolation even with the same email, photo persistence, stale-version conflicts, collection export, institutional login, and a live vision run.

The Vercel API proxy accepts same-origin requests from museolens.com, www.museolens.com and the specific Vercel deployment URL. Local testing can explicitly opt in to http://127.0.0.1:3000 using DIRCSAF_VISITOR_TEST_ORIGIN. Browser support for secure cookies on loopback must be checked; HTTPS deployment is the normal test target. No new cloud subscription is required.
