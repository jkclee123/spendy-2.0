# spendy-vite-supabase-migration Development Guidelines

Auto-generated from all feature plans. Last updated: 2026-03-04

## Active Technologies

- Strict TypeScript, React 19, Vite
- Supabase (PostgreSQL, Auth, Edge Functions, Storage)
- React Router v7, i18next, Tailwind CSS
- SVG charts, Lucide React, date-fns
- Bun 1.5.0 (unit and integration), Playwright (E2E)

## Project Structure

```text
src/              # React SPA source
supabase/         # Migrations + Edge Functions
messages/         # i18n JSON files (en, zh-HK)
specs/            # Feature specifications
```

## Commands

```bash
bun run dev                     # Start Vite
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

- 005-vite-supabase-migration: Migrating from Next.js + Convex to React 19 + Vite + Supabase

<!-- MANUAL ADDITIONS START -->
<!-- MANUAL ADDITIONS END -->
