# Visitor email recovery

Immediate email-only registration is unchanged. To enable recovery, a visitor must verify their email from a device already holding their private workspace credential. A previously verified email can open the same collection on web or mobile by entering a new email code. A second unverified registration with the same email cannot claim the verified workspace. No institutional permissions are granted.

Codes are random 12-character strings, stored only as digests, expire after ten minutes, and allow five failed attempts. Requests are limited to three per email and 60 globally per hour. Successful recovery issues an additional scoped device credential; existing devices retain access. The backend retains up to nine additional active device credentials plus the original credential. Unverified workspaces remain device-bound. Existing retention and storage limits apply; export important work.

## Activate email delivery on EC2

Provide a dedicated authenticated transactional SMTP sender with authorization to send from the configured address. Set these in a root-owned systemd environment file for dir-csaf (chmod 600; never commit secrets):

    DIRCSAF_SMTP_HOST=your-provider-smtp-host
    DIRCSAF_SMTP_PORT=587
    DIRCSAF_SMTP_USER=your-smtp-user
    DIRCSAF_SMTP_PASSWORD=your-smtp-password
    DIRCSAF_SMTP_FROM=your-verified-sender-address

Port 587 requires TLS upgrade; port 465 uses implicit TLS. The SMTP sender must be verified with the chosen provider. Configure the service to load the file using EnvironmentFile, then daemon-reload and restart after deploying the backend. Do not put credentials in Vercel or the mobile app. When SMTP configuration is absent, the code-request API returns 503 and ordinary registration remains available.

Test delivery to an authorized mailbox and complete actual verification/recovery on two devices. Unit tests use a captured mail sender and do not verify live delivery. Email timing side channels, multi-device logout/revocation, and provider rate/delivery reliability require production review. Ending access currently removes the credential from the browser or app, not from all devices.
