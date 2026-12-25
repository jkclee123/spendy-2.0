# Looking after Spendy

## Share access

Add the person's Google address to **Audience → Test users** in [Google Auth Platform](https://console.cloud.google.com/auth/audience). Then open your database in **Cloudflare → Storage & databases → D1 → Console**. Replace the sample email below and run just the line you need. Each person gets their own transactions.

Addresses are trimmed and compared in lowercase. Remove an address to deny access to its sessions and Shortcut token. Removal preserves financial history. Changing `OWNER_EMAIL` after setup does not grant new access.

```sql
-- Allow access
INSERT OR IGNORE INTO allowed_emails(normalized_email) VALUES ('person@example.com');

-- Remove access
DELETE FROM allowed_emails WHERE normalized_email = 'person@example.com';
```

## Backups and upgrades

Before updating, export D1 with `bunx wrangler d1 export DB --remote --output=.spendy/backup.sql` in a private directory. Protect the backup and the separate token and VAPID keys. Test recovery against a new, empty D1 binding using `bunx wrangler d1 execute DB --remote --file=.spendy/backup.sql`. Confirm the restored counts, account access, charts and token recovery before switching bindings. Preserve your database ID, domain and secrets when merging upstream changes. Build and deploy from the production branch only. Keep preview environments isolated from the production database.
