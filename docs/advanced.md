# Manual deployment

For a new personal installation, use the [browser walkthrough](../README.md#host-your-own-spendy). If you are [moving from Supabase](migration.md), import before signing in.

## Production settings

Follow the [Google sign-in steps](../README.md#1-set-up-google-sign-in). To generate keys with Bun 1.5.0, run `bun scripts/setup.ts` in a fresh checkout. The script uses built-in modules and preserves an existing `.dev.vars`.

| Worker secret                                 | Value                                                                                                     |
| --------------------------------------------- | --------------------------------------------------------------------------------------------------------- |
| `OWNER_EMAIL`                                 | Your Google account email. Initializes the allowlist once on a new database.                              |
| `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`    | The web client credentials from Google                                                                    |
| `TOKEN_ENCRYPTION_KEY`                        | Copy the generated 32-byte base64 key from your private `.dev.vars`. Keep this stable for token recovery. |
| `WEB_PUSH_PUBLIC_KEY`, `WEB_PUSH_PRIVATE_KEY` | Copy the generated VAPID pair from the same file. Reuse the existing pair when preserving subscriptions.  |
| `WEB_PUSH_SUBJECT`                            | A contact such as `mailto:owner@example.com` for the push service                                         |

Only the push settings are optional for an installation without notifications. Keep secrets in a password manager and out of Git, logs and browser build variables. Use different keys for independent installations. Optionally set `APP_ORIGIN` to your canonical HTTPS origin without a trailing slash to restrict the API to one hostname. The Worker otherwise uses the request origin.

## Deploy from a fork

Clone your fork and check out `main`. Install Bun 1.5.0 and Node.js 24. This repo pins Wrangler, the Cloudflare Workers CLI.

```sh
bun install --frozen-lockfile
bun run setup
bunx wrangler login
bunx wrangler whoami
```

**Create one D1 database** with `bunx wrangler d1 create spendy` or go to **Storage & databases → D1 SQLite Database → Create Database**. Skip creation if the deployment button already provisioned it.

![D1 dashboard showing Create Database](setup/cloudflare-d1.png)

Name the database, choose the location and click **Create**. Copy the database ID. You can recover it with `bunx wrangler d1 list`.

![Cloudflare form for a D1 database named spendy](setup/cloudflare-create.png)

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

The dry run builds the app, generates the ignored Wrangler configuration from your target and lists pending migrations. It does not apply them or publish code. Confirm the displayed account suffix, Worker and database before proceeding. Complete the [Google redirect and sign-in steps](../README.md#4-finish-sign-in).

**Future deployments.** From a checkout of the version you want to publish, run the following commands. The second command applies pending D1 migrations and publishes the Worker and assets. Existing Worker secrets remain in Cloudflare.

```sh
bun run deploy:configured --dry-run
bun run deploy:configured
```

For a repository provisioned by the deployment button, Workers Builds uses `bun run build` and `bun run deploy` with the binding in that repository. The configured command above is for CLI deployments from a computer with a saved target.

## Automatic deployments for the upstream Worker

For `jkclee123/spendy-2.0`, connect the existing `spendy` Worker to GitHub under **Workers & Pages → spendy → Settings → Build**. Keep the existing D1 database, Durable Object and runtime secrets. GitHub Actions runs verification only. Workers Builds handles production releases.

| Workers Builds setting | Value                                                               |
| ---------------------- | ------------------------------------------------------------------- |
| Production branch      | `main`                                                              |
| Preview builds         | Disabled                                                            |
| Root directory         | Repository root                                                     |
| Build command          | `bun install --frozen-lockfile && bun run build`                    |
| Deploy command         | `bun run deploy:cloudflare`                                         |
| Build variables        | `SKIP_DEPENDENCY_INSTALL=1`, `BUN_VERSION=1.5.0`, `NODE_VERSION=24` |
| Build secret           | `SPENDY_TARGET` containing the private `target.json` above          |

Use a build token scoped to the production account with Workers Scripts Edit and D1 Edit. Keep application secrets in the Worker runtime. The build command installs dependencies once using the committed lockfile.

If a push starts GitHub CI but no Cloudflare build appears, check **GitHub → Settings → Applications → Installed GitHub Apps → Cloudflare Workers and Pages → Configure**. Include `spendy-2.0` in the selected repositories. A public repository can appear in the Cloudflare picker before the app has access to its push events.

Every push to `main` starts a build. The deploy command checks the checkout against the Cloudflare commit SHA and waits up to 15 minutes for the public GitHub Actions `ci.yml` workflow and its `verify` job to pass for that commit. This includes the CI run dispatched by the weekly dependency update. The command checks the head of `main` again before applying D1 migrations and before publishing the Worker and assets.

If GitHub is unavailable, CI fails or the wait times out, check the matching Actions run. Once it passes, retry the Cloudflare build only if the commit is still current. Confirm the deployed commit under **Deployments** and check sign-in and the transaction list. To pause automatic releases, disable builds in the Worker’s settings.

## Cloudflare build settings for personal installations

For a repository created by the deployment button, keep `bun run build` and `bun run deploy`. The upstream CI check is specific to the public Spendy repository. If the error mentions an existing name, choose a unique Worker or database name. Keep the binding names `DB` and `EVENTS` unchanged.

For a failed migration, confirm that `DB` points to the intended database before retrying. Never paste keys or Google credentials into build logs or a public issue.

## Check the production Worker

After deployment, open **Workers & Pages → your Worker → Settings**. Under **Runtime variables and secrets**, verify the names and that each secret says **Value encrypted**. You can use **Add variable → Secret** to supply a missing value. Save and deploy the change. Set the optional `APP_ORIGIN` only after you know your final hostname.

![Cloudflare production settings showing the eight encrypted secret names without their values](setup/cloudflare-secrets.png)

Under **Bindings**, confirm `DB` points to your D1 database and `EVENTS` to the `UserEvents` Durable Object. An installation can have different resource names from this example.

![Cloudflare production bindings for DB and EVENTS](setup/cloudflare-bindings.png)
