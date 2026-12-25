# Spendy

A personal finance PWA in English and Traditional Chinese (Hong Kong). Track income and expenses, customize emoji categories, search transactions, and compare monthly averages and annual net income. Install it on your phone for iOS Shortcuts and transaction notifications.

One Cloudflare Worker serves the React app and API. D1 stores each installation's data. A hibernating Durable Object per account sends change notifications to open devices. Google handles sign-in. Each installation has its own allowlist, credentials and database.

## Deploy your own copy

[![Deploy to Cloudflare](https://deploy.workers.cloudflare.com/button)](https://deploy.workers.cloudflare.com/?url=https://github.com/jkclee123/spendy-2.0)

The deployment button uses the default `main` branch. Confirm the form shows the Spendy Worker and its D1 binding.

**Moving existing data?** Read [the import guide](#move-an-existing-supabase-installation) before signing in. The importer requires an empty target.

1. [Create a Google OAuth client](#set-up-google-oauth-and-cloudflare-step-by-step) and add your owner email as a test user. The illustrated instructions below cover both deployment paths.
2. Generate private installation keys on your computer. With Bun 1.5.0 installed, run the following in a fresh directory. The setup script uses built-in modules and preserves an existing `.dev.vars`.

   ```sh
   git clone https://github.com/jkclee123/spendy-2.0.git
   cd spendy-2.0
   bun scripts/setup.ts
   ```

3. Click **Deploy to Cloudflare** above. Choose your Git account and a new repository, give the Worker and D1 database unique names, and keep the bindings named `DB` and `EVENTS`. Enter the settings below as Worker secrets. Keep the build and deploy commands as `bun run build` and `bun run deploy`. The deploy script applies pending migrations by binding name before publishing. Cloudflare [provisions the resources for the button](https://developers.cloudflare.com/workers/platform/deploy-buttons/).
4. Add the exact HTTPS Worker URL followed by `/api/auth/callback` to the Google client's authorized redirect URIs. For example, `https://spendy.example.workers.dev/api/auth/callback`. Update this URI if you switch domains.
5. Sign in with the owner address. Confirm you can save a transaction and see it on a second device. Use the repository Cloudflare created for subsequent upgrades.

| Worker secret                                 | Value                                                                                                     |
| --------------------------------------------- | --------------------------------------------------------------------------------------------------------- |
| `OWNER_EMAIL`                                 | Your Google account email. Initializes the allowlist once on a new database.                              |
| `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`    | The web client credentials from Google                                                                    |
| `TOKEN_ENCRYPTION_KEY`                        | Copy the generated 32-byte base64 key from your private `.dev.vars`. Keep this stable for token recovery. |
| `WEB_PUSH_PUBLIC_KEY`, `WEB_PUSH_PRIVATE_KEY` | Copy the generated VAPID pair from the same file. Reuse the existing pair when preserving subscriptions.  |
| `WEB_PUSH_SUBJECT`                            | A contact such as `mailto:owner@example.com` for the push service                                         |

Only the push settings are optional for an installation without notifications. Keep secrets in a password manager and out of Git, logs and browser build variables. Use different keys for independent installations. Optionally set `APP_ORIGIN` to your canonical HTTPS origin without a trailing slash to restrict the API to one hostname. The Worker otherwise uses the request origin.

### Set up Google OAuth and Cloudflare step by step

The deployment button provisions the Worker, D1 and Durable Object. For a manual deployment, follow the [Wrangler instructions](#manual-deployment-from-a-fork) below. Both paths use the same Google settings.

#### 1. Select a Google Cloud project

Open [Google Auth Platform](https://console.cloud.google.com/auth/clients) and select or create a project. If Google shows **Get started**, enter the app name and support email, choose **External** for a personal Gmail account, and complete the contact information and consent setup. Leave the app in **Testing** for personal use.

Open **Audience → Test users → Add users**. Add the Google email you will use for `OWNER_EMAIL` and click **Save**. Add other users to both the Google test list and [Spendy's allowlist](#manage-access) when sharing a private installation.

![Google Auth Platform's Test users section with the Add users button](docs/setup/oauth-audience.png)

#### 2. Create a separate web client

Go to **Clients → Create client**. An existing installation can keep using its own client during the migration.

![Google Auth Platform Clients page with Create client](docs/setup/oauth-clients.png)

Choose **Web application** and give it a recognizable name such as **Spendy Cloudflare**.

![Web application selected and the client named Spendy Cloudflare](docs/setup/oauth-web.png)

#### 3. Add the callback and save the credentials

Under **Authorized redirect URIs**, choose **Add URI**. Replace the example hostname in the screenshot with your Worker hostname. Leave **Authorized JavaScript origins** empty. The Worker exchanges the authorization code on the server.

![The Authorized redirect URIs field with a sample workers.dev callback URL](docs/setup/oauth-redirect.png)

- Hosted example — `https://spendy.example.workers.dev/api/auth/callback`
- Local development — `http://localhost:8787/api/auth/callback` on a development client

If you don't know the hostname yet, create the client first, then edit it after deployment. Match the scheme, hostname, port and path exactly. Omit a trailing slash.

Click **Create**. Save the client ID and client secret immediately in a password manager. Google may show the full secret only once. Use them for `GOOGLE_CLIENT_ID` and `GOOGLE_CLIENT_SECRET`. Keep downloaded OAuth JSON files outside the repository.

#### 4. Check the production Worker

After deployment, open **Workers & Pages → your Worker → Settings**. Under **Runtime variables and secrets**, verify the names and that each secret says **Value encrypted**. You can use **Add variable → Secret** to supply a missing value. Save and deploy the change. Set the optional `APP_ORIGIN` only after you know your final hostname.

![Cloudflare production settings showing the eight encrypted secret names without their values](docs/setup/cloudflare-secrets.png)

Under **Bindings**, confirm `DB` points to your D1 database and `EVENTS` to the `UserEvents` Durable Object. An installation can have different resource names from this example.

![Cloudflare production bindings for DB and EVENTS](docs/setup/cloudflare-bindings.png)

#### 5. Verify sign-in

Open your Worker URL and select **Continue with Google**. Choose the owner account. A fresh installation opens Transactions with no entries and two default categories. If Google reports `redirect_uri_mismatch`, compare the URI in step 3 with the exact origin in the address bar. For access errors, check both allowlists. Allow time for Google to apply client changes.

![Spendy login screen with Continue with Google](docs/setup/login.png)

### Manual deployment from a fork

Clone your fork and check out `main`. Install Bun 1.5.0 and Node.js 24. This repo pins Wrangler, the Cloudflare Workers CLI.

```sh
bun install --frozen-lockfile
bun run setup
bunx wrangler login
bunx wrangler whoami
```

**Create one D1 database** with `bunx wrangler d1 create spendy` or go to **Storage & databases → D1 SQLite Database → Create Database**. Skip creation if the deployment button already provisioned it.

![D1 dashboard showing Create Database](docs/setup/cloudflare-d1.png)

Name the database, choose the location and click **Create**. Copy the database ID. You can recover it with `bunx wrangler d1 list`.

![Cloudflare form for a D1 database named spendy](docs/setup/cloudflare-create.png)

**Save your target outside Git.** Create `~/.config/spendy/cloudflare/target.json` with the Cloudflare account ID from `whoami`, your database ID, the Worker name and the database name. Replace the placeholders.

```json
{
  "account_id": "YOUR_CLOUDFLARE_ACCOUNT_ID",
  "database_id": "YOUR_D1_DATABASE_ID",
  "name": "spendy",
  "database_name": "spendy"
}
```

**First deployment.** Prepare a private production secrets file outside Git using the keys from the table above. For example, generate a fresh `.dev.vars` in a separate private directory by running `bun /absolute/path/to/spendy/scripts/setup.ts` there. Fill in the Google credentials, owner email and push contact, and save it as `~/.config/spendy/cloudflare/production.env` with owner-only permissions. Use a different file for local development.

```sh
bun run deploy:configured --dry-run
bunx wrangler d1 migrations apply DB --remote --config .spendy/wrangler.json
bunx wrangler deploy --config .spendy/wrangler.json --secrets-file "$HOME/.config/spendy/cloudflare/production.env"
```

The dry run builds the app, generates the ignored Wrangler configuration from your target and lists pending migrations. It does not apply them or publish code. Confirm the displayed account suffix, Worker and database before proceeding. Complete the callback and sign-in checks above.

**Future deployments.** From a checkout of the version you want to publish, run the following commands. The second command applies pending D1 migrations and publishes the Worker and assets. Existing Worker secrets remain in Cloudflare.

```sh
bun run deploy:configured --dry-run
bun run deploy:configured
```

For a repository provisioned by the deployment button, Workers Builds uses `bun run build` and `bun run deploy` with the binding in that repository. The configured command above is for CLI deployments from a computer with a saved target.

### Automatic deployments from GitHub Actions

For a Worker managed with the saved CLI target, you can enable deployment after CI passes on `main`. Use one deployment pipeline per Worker to avoid duplicate releases.

1. Create a GitHub Actions environment named `spendy-production`. Restrict deployments to the selected branch `main`.
2. Add two environment secrets. Set `SPENDY_TARGET` to the contents of your local `target.json` and `CLOUDFLARE_API_TOKEN` to a Cloudflare API token limited to the target account with Workers Scripts Edit and D1 Edit. Keep application secrets in Cloudflare.
3. Set the GitHub Actions **repository variable** `SPENDY_AUTO_DEPLOY` to `true`. Push to `main` and check the **deploy** job in the CI run.

The job serializes deployments, skips commits superseded on `main`, applies pending D1 migrations, and publishes the Worker and site assets. Set the variable to `false` to pause future deployments.

### Manage access

Use the D1 console for your database. Addresses are trimmed and compared in lowercase. Remove an address to deny access to its sessions and Shortcut token. Removal preserves financial history. Changing `OWNER_EMAIL` after setup does not grant new access.

```sql
INSERT OR IGNORE INTO allowed_emails(normalized_email) VALUES ('person@example.com');
DELETE FROM allowed_emails WHERE normalized_email = 'person@example.com';
```

## Development

```sh
bun install --frozen-lockfile
bun run setup       # Generate .dev.vars once and apply local D1 migrations
bun run dev         # Build the PWA and run the local Worker on port 8787
```

Fill in the secrets before starting the Worker. Register `http://localhost:8787/api/auth/callback` with Google and open [localhost](http://localhost:8787). Restart the development command after frontend changes. `bun run preview` serves a previously built app with the local Worker. A cold start needs connectivity to validate the session cookie. An already signed-in tab can keep its cached view through a temporary outage.

```sh
bun fmt --check
bun lint --type-aware --quiet
bun check -i
bun check
bun check -p tests/tsconfig.json
bun test --parallel
bun run build       # Includes Worker and migration script type checks
bun run test:worker # Isolated local workerd, D1, WebSockets, assets and API
bunx playwright install --only-shell chromium webkit
bun run test:e2e    # Includes desktop, Pixel and iPhone browser profiles
```

The browser suite seeds a temporary session. The OAuth tests use a local signing key and mock Google responses. CI runs the full suite including the three PostgreSQL compatibility tests. These skip locally when `initdb`, `pg_ctl` or `psql` is missing. PostgreSQL 16 with pgcrypto is sufficient. No running PostgreSQL service is needed for development or tests.

The Worker verifies the session and allowlist for each app request, scopes database operations to the authenticated account, and sends only revision numbers over WebSockets. Amounts are stored as decimal text. Charts sum them with decimal arithmetic, using the account's initial timezone offset, and cache monthly results by revision. Excluding categories affects the expense average only. Chart selections remain on the device. A cold chart request reads transaction history in pages, so check [D1 usage](https://developers.cloudflare.com/d1/platform/limits/) on larger installations.

## Shortcuts and notifications

In Settings, open **Set Up Transaction Shortcut**. Download both signed shortcuts from their installation steps and keep their names unchanged.

1. Install **Spendy API**. Tap the masked token or its copy icon and paste the full token in the blank Text action above `apiToken`. Copy the API URL the same way and paste it in the blank Text action above `endpoint`. The URL uses the current Spendy installation.
2. Install **Spendy Octopus**. In Shortcuts, create a Transaction automation for your Octopus card. Choose Run Immediately and pass the transaction to Spendy Octopus as input.
3. Open **Set Up Wallet Notifications** in Spendy for illustrated instructions on enabling Wallet and Octopus notifications on your iPhone.

To receive Spendy alerts when a shortcut succeeds or fails, turn on transaction notifications in Settings on this device. On iPhone and iPad open the installed Home Screen app first.

### External API

```sh
curl -X POST "$SPENDY_ORIGIN/functions/v1/create-transaction" \
  -H "Authorization: Bearer $SPENDY_TOKEN" \
  -H "Content-Type: application/json" \
  -d '{"name":"Coffee","amount":5.50,"category":"Restaurant"}'
```

The API creates an expense. It matches either language of an existing expense category or creates one if the account has fewer than 250 categories. A successful request returns HTTP 201 and `{"success":true,"amount":"5.50"}`. Two-decimal response formatting does not round the stored value. Supply a positive amount up to 1,000,000,000, a category of up to 50 characters and an optional name of up to 200 characters. The request body limit is 4,096 bytes. Each account gets 60 requests per minute across token rotations. Respect `Retry-After` on HTTP 429.

## Move an existing Supabase installation

1. Rehearse against an empty local D1 database or a separate staging installation. The source must have the legacy schema through migration 022. Use a PostgreSQL client with read access to the app tables and `auth.users` and `auth.identities`. Set `PGHOST`, `PGDATABASE`, `PGUSER`, appropriate TLS settings and a protected password file. Keep the same Google client when possible. Use the destination's actual `TOKEN_ENCRYPTION_KEY` in `.dev.vars`.
2. Run `bun run migrate:export`. It uses one read-only PostgreSQL snapshot. Protect `.spendy/source.json` like a database backup. It contains financial data, raw API tokens and subscription credentials. An existing file will not be overwritten. The export is intended for personal installations and buffers up to 512 MiB.
3. Apply the D1 schema and keep the destination closed to users. Run the following commands locally. For a hosted destination, add `--remote` to **both** commands after confirming the target binding. Add `--include-push` to both only if you keep the original app origin and VAPID pair.

   ```sh
   bun run migrate:import
   bun run migrate:verify
   ```

4. The importer preserves account UUIDs using Google provider IDs, checks foreign keys and exact monthly totals, encrypts token values, and rejects unmapped identities or an initialized database. Verification compares every imported row, token recovery and month/category/type totals. Resolve discrepancies on the source and rehearse again with a fresh database. Compare chart results, categories, login and a real Shortcut on staging.
5. For cutover, freeze **all** writes on the old service including Shortcut requests. Securely archive the rehearsal snapshot, repeat the export, import into a fresh production database, and verify before routing traffic. Keep the old database read-only. Users sign in again and update the Shortcut URL. A new origin requires installing the PWA again and re-enabling notifications. Local preferences stay with the old origin.
6. If verification fails, keep traffic on the original service. If writes have started on D1, freeze both sides and reconcile new or changed records before reverting. There is no dual write. Remove sensitive local copies after the backup has been secured.

The legacy `supabase/` files are retained as migration fixtures and a rollback reference. The Vercel config disables automatic deployments of `main` and the migration branch on the old host. The new app requires the Worker API.

### Backups and upgrades

Before updating, export D1 with `bunx wrangler d1 export DB --remote --output=.spendy/backup.sql` in a private directory. Protect the backup and the separate token and VAPID keys. Test recovery against a new, empty D1 binding using `bunx wrangler d1 execute DB --remote --file=.spendy/backup.sql`. Confirm the restored counts, account access, charts and token recovery before switching bindings. Preserve your database ID, domain and secrets when merging upstream changes. Build and deploy from the production branch only. Keep preview environments isolated from the production database.

### Supabase Keychain prompt or token expiry

Only maintainers of the original Supabase deployment need these steps during transition.

1. If macOS asks for Keychain access, click **Deny** and switch to `bash scripts/supabase-cloud.sh check`. This command won't use Keychain.
2. If `check` reports a missing credential or returns `401` or `403`, create a [scoped personal access token](https://supabase.com/dashboard/account/tokens) for **Spendy** (`yawvflmnqsbwzzvnuqui`) with **Edge Functions → Read and Write**.
3. From the repo root, run `bash scripts/supabase-cloud.sh setup`, paste the token at the hidden Terminal prompt, then run `bash scripts/supabase-cloud.sh check` again. Don't paste the token into chat or run `supabase login` for this workflow.

Setup stores the token in a private local file outside the repo (`~/.config/spendy/supabase-access-token` by default). If you already inject secrets through your environment, set `SPENDY_SUPABASE_ACCESS_TOKEN` instead; it takes precedence over that file.
