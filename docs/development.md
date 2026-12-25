# Development

One Cloudflare Worker serves the React app and API. D1 stores each installation's data. A hibernating Durable Object per account sends change notifications to open devices. Google handles sign-in. Each installation has its own allowlist, credentials and database.

Install Bun 1.5.0 and Node.js 24, then run these commands from your checkout.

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

## External API

```sh
curl -X POST "$SPENDY_ORIGIN/functions/v1/create-transaction" \
  -H "Authorization: Bearer $SPENDY_TOKEN" \
  -H "Content-Type: application/json" \
  -d '{"name":"Coffee","amount":5.50,"category":"Restaurant"}'
```

The API creates an expense. It matches either language of an existing expense category or creates one if the account has fewer than 250 categories. A successful request returns HTTP 201 and `{"success":true,"amount":"5.50"}`. Two-decimal response formatting does not round the stored value. Supply a positive amount up to 1,000,000,000, a category of up to 50 characters and an optional name of up to 200 characters. The request body limit is 4,096 bytes. Each account gets 60 requests per minute across token rotations. Respect `Retry-After` on HTTP 429.
