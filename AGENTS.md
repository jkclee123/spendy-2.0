# Spendy

React PWA built with Vite, React Router, Tailwind CSS, Cloudflare Workers, D1, and Durable Objects. Supabase is retained for legacy migrations and rollback.

- Use strict TypeScript without explicit `any`. Use Bun 1.5.0 for formatting, linting, type checks, and tests. `@/` maps to `src/`.
- Keep i18next translations in `messages/en.json` and `messages/zh-HK.json` in sync.
- Use `bun run dev` for development and `bun run build` for production builds.
- Run `bun fmt --check`, `bun lint`, and `bun check -i` locally. Use `bun check` and `bun check -p tests/tsconfig.json` for full type checks.
- Use `bun test --parallel` for isolated tests or `bun test --isolate <path>` for a specific file. Three PostgreSQL tests require local binaries and are mandatory in CI.
- The orchestrator always commits and pushes verified changes to `origin/main`.

## Legacy production Supabase

- Check access with `bash scripts/supabase-cloud.sh check`.
- Only when asked to deploy, run `bash scripts/supabase-cloud.sh deploy` for `create-transaction`.
- For other hosted commands, use project `yawvflmnqsbwzzvnuqui`, `SUPABASE_NO_KEYRING=1`, and the explicit Spendy credential (`SPENDY_SUPABASE_ACCESS_TOKEN` or the saved Spendy token). The shell’s `SUPABASE_ACCESS_TOKEN` may belong to Skiptify.
- If the token is missing, expired, or returns 403, direct the user to the [token setup guide](README.md#supabase-keychain-prompt-or-token-expiry). Never run `supabase login` or retry without the Spendy credential.
