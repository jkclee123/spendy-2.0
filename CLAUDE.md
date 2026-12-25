# Spendy Development Guidelines

## Active Technologies

- Strict TypeScript, React 19, Vite
- Cloudflare Workers, D1, Durable Objects, Google OAuth
- React Router v7, i18next, Tailwind CSS
- SVG charts, Lucide React, date-fns
- Bun 1.5.0 (unit and integration), Playwright (E2E)

## Project Structure

```text
src/              # React SPA source
worker/           # Cloudflare application API and WebSockets
migrations/       # D1 SQL
supabase/         # Legacy PostgreSQL compatibility fixtures
messages/         # i18n JSON files (en, zh-HK)
```

## Commands

```bash
bun run setup                   # Local D1 and installation keys
bun run dev                     # Build the app and start Wrangler
bun run build                   # Full type check and production build
bun run preview                 # Preview the production build
bun fmt --check                 # Check formatting
bun lint                        # Includes type-aware promise checks
bun check -i                    # Incremental type check
bun check -p tests/tsconfig.json
bun test --parallel             # Isolated unit and integration tests
bun test --parallel --changed   # Only affected tests
bun run test:e2e                # Playwright
```

## Code Style

- TypeScript strict mode
- Tailwind CSS for styling
- Bun lint and format rules in `bunfig.toml`
- Husky pre-commit hooks

## Recent Changes

- The self-hosting and import instructions are in README.md.

<!-- MANUAL ADDITIONS START -->
<!-- MANUAL ADDITIONS END -->
