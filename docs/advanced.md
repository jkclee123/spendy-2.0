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

## Automatic deployments from GitHub Actions

For a Worker managed with the saved CLI target, you can enable deployment after CI passes on `main`. Use one deployment pipeline per Worker to avoid duplicate releases.

1. Create a GitHub Actions environment named `spendy-production`. Restrict deployments to the selected branch `main`.
2. Add two environment secrets. Set `SPENDY_TARGET` to the contents of your local `target.json` and `CLOUDFLARE_API_TOKEN` to a Cloudflare API token limited to the target account with Workers Scripts Edit and D1 Edit. Keep application secrets in Cloudflare.
3. Set the GitHub Actions **repository variable** `SPENDY_AUTO_DEPLOY` to `true`. Push to `main` and check the **deploy** job in the CI run.

The job serializes deployments, skips commits superseded on `main`, applies pending D1 migrations, and publishes the Worker and site assets. Set the variable to `false` to pause future deployments.

## Cloudflare build settings

In **Workers & Pages → your Worker → Settings → Build**, check the connected repository and production branch (`main`). Use `bun run build` for the build command and `bun run deploy` for the deploy command. Cloudflare runs both for you. If the error mentions an existing name, choose a unique Worker or database name. Keep the binding names `DB` and `EVENTS` unchanged.

For a failed migration, confirm that `DB` points to the intended database before retrying. Never paste keys or Google credentials into build logs or a public issue.

## Check the production Worker

After deployment, open **Workers & Pages → your Worker → Settings**. Under **Runtime variables and secrets**, verify the names and that each secret says **Value encrypted**. You can use **Add variable → Secret** to supply a missing value. Save and deploy the change. Set the optional `APP_ORIGIN` only after you know your final hostname.

![Cloudflare production settings showing the eight encrypted secret names without their values](setup/cloudflare-secrets.png)

Under **Bindings**, confirm `DB` points to your D1 database and `EVENTS` to the `UserEvents` Durable Object. An installation can have different resource names from this example.

![Cloudflare production bindings for DB and EVENTS](setup/cloudflare-bindings.png)
