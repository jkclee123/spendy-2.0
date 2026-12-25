# Move an existing Supabase installation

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

## Supabase Keychain prompt or token expiry

Only maintainers of the original Supabase deployment need these steps during transition.

1. If macOS asks for Keychain access, click **Deny** and switch to `bash scripts/supabase-cloud.sh check`. This command won't use Keychain.
2. If `check` reports a missing credential or returns `401` or `403`, create a [scoped personal access token](https://supabase.com/dashboard/account/tokens) for **Spendy** (`yawvflmnqsbwzzvnuqui`) with **Edge Functions → Read and Write**.
3. From the repo root, run `bash scripts/supabase-cloud.sh setup`, paste the token at the hidden Terminal prompt, then run `bash scripts/supabase-cloud.sh check` again. Don't paste the token into chat or run `supabase login` for this workflow.

Setup stores the token in a private local file outside the repo (`~/.config/spendy/supabase-access-token` by default). If you already inject secrets through your environment, set `SPENDY_SUPABASE_ACCESS_TOKEN` instead; it takes precedence over that file.
