# <img src="public/logo.png" alt="Spendy Logo" width="40" style="vertical-align: middle; margin-right: 10px;"> Spendy

A modern, multilingual transaction tracking application built with React 19, Vite, and Supabase. Track your expenses and income with a beautiful, responsive UI that works on desktop and mobile (PWA enabled).

## Features

- **Transaction Management**: Create, update, and delete expense/income records
- **Custom Categories**: Personalized emoji-based categories with multilingual support (English/Chinese)
- **Statistics Dashboard**: Compare monthly average expenses and total net income by year. Category exclusions affect only the expense average. Your selections are saved on this device.
- **Multi-language Support**: i18n with English and Chinese (Hong Kong) interfaces
- **Google OAuth**: Secure authentication via Supabase Auth
- **PWA Support**: Progressive Web App capabilities for mobile installation
- **External API**: Supabase Edge Function for third-party integrations (iOS Shortcuts support)
- **API Token Authentication**: Secure token-based access for external integrations
- **Dark Mode**: Automatic dark mode support via Tailwind CSS
- **Responsive Design**: Mobile-first design with Tailwind CSS

## Tech Stack

- **Framework**: [React 19](https://react.dev/) + [Vite](https://vitejs.dev/)
- **Language**: [TypeScript](https://www.typescriptlang.org/) (Strict mode)
- **Backend**: [Supabase](https://supabase.com/) (PostgreSQL, Auth, Edge Functions, Storage)
- **Authentication**: Supabase Auth with Google OAuth
- **Routing**: [React Router v7](https://reactrouter.com/)
- **Styling**: [Tailwind CSS 3.4+](https://tailwindcss.com/)
- **Charts**: React and SVG
- **Icons**: [Lucide React](https://lucide.dev/)
- **i18n**: [i18next](https://www.i18next.com/) + react-i18next
- **Testing**: [Bun](https://bun.com/docs/test) (unit and integration), [Playwright](https://playwright.dev/) (e2e)
- **PWA**: [vite-plugin-pwa](https://vite-pwa-org.netlify.app/)

## Quick Start

### Prerequisites

- [Bun 1.5.0](https://bun.com/blog/bun-v1.5), pinned in `.bun-version` and `package.json`
- [Supabase](https://supabase.com/) project
- [Supabase CLI](https://supabase.com/docs/guides/cli)
- Google OAuth credentials (via Supabase Auth dashboard)

### Setup

1. **Clone and install dependencies**:

   ```bash
   git clone <repository-url>
   cd spendy
   bun install --frozen-lockfile
   ```

2. **Configure environment variables**:

   ```bash
   cp .env.example .env.local
   ```

   Edit `.env.local` with your Supabase project credentials:

   ```env
   VITE_SUPABASE_URL=https://your-project.supabase.co
   VITE_SUPABASE_PUBLISHABLE_KEY=your-publishable-key
   ```

3. **Apply database migrations**:

   ```bash
   supabase db push
   ```

4. **Start the development server**:

   ```bash
   bun run dev
   ```

Visit `http://localhost:5173` to see the application.

## Development

### Commands

```bash
bun run dev                         # Start Vite
bun run build                       # Run bun check and build with Vite
bun run preview                     # Preview the production build
bun fmt                             # Format files, or add --check to verify
bun lint                            # Includes type-aware promise checks
bun check -i                        # Incremental app type check
bun check                           # Full app type check
bun check -p tests/tsconfig.json    # Type check the test suite
bun test --parallel                 # Run each test file in isolation
bun test --isolate                  # Run serially with file isolation
bun test --parallel --changed       # Run affected tests
bun test --parallel --coverage      # Measure coverage
bun test --isolate --randomize      # Check order dependence
bun test --parallel --react-compiler # Opt-in compatibility check
bun run test:e2e                    # Run Playwright
```

Bun runs the existing `vitest` imports and jsdom annotations directly. Append a test file path to run one file. The React Compiler flag affects tests only.

Three integration tests start temporary PostgreSQL clusters and never connect to Supabase. Local runs skip them if `initdb`, `pg_ctl`, or `psql` is missing from `PATH`. No running database service is required. CI requires all three tools and runs the full suite.

On pushes to `main`, [CI](.github/workflows/ci.yml) checks formatting, runs type-aware lint, type checks the app and tests, runs the full Bun suite with PostgreSQL 16, and builds for production using the frozen lockfile.

The [weekly update](.github/workflows/bun-update.yml) waits three days after a package release. It runs the same checks plus coverage and a high-severity dependency audit before pushing.

### Project Structure

```
├── supabase/
│   ├── migrations/        # Database migrations (SQL)
│   └── functions/
│       └── create-transaction/  # Edge Function for external API
├── messages/              # i18n translation files
│   ├── en.json
│   └── zh-HK.json
├── public/                # Static assets & PWA files
└── src/
    ├── components/
    │   ├── charts/        # Category breakdown and yearly chart
    │   ├── layout/        # Layout wrappers
    │   ├── navigation/    # Navigation bar
    │   ├── settings/      # Settings page components
    │   ├── transactions/  # Transaction form, list, filters
    │   └── ui/            # Generic UI components
    ├── hooks/             # Custom React hooks
    ├── i18n/              # i18next configuration
    ├── lib/               # Supabase client, auth, services
    ├── pages/             # Route-level page components
    └── types/             # Shared TypeScript types
```

### Code Style

- **TypeScript**: Strict mode enabled
- Bun uses the rules in `bunfig.toml`, including two-space indentation, double quotes, and ES5 trailing commas.
- Husky checks the staged snapshot and formats fully staged files when needed. If a partially staged file needs formatting, format it and stage the intended hunks again.

### Database Schema

**users** (synced from Supabase Auth via trigger):

- `id`, `email`, `name`, `avatar_url`, `lang`, `api_token`, `created_at`

**user_categories**:

- `id`, `user_id`, `emoji`, `en_name`, `zh_name`, `is_active`, `order`, `created_at`

**transactions**:

- `id`, `user_id`, `name`, `category_id`, `amount`, `type` (`expense` | `income`), `created_at`

Row-level security (RLS) is enabled on all tables — users can only access their own data.

## API

### External API (Supabase Edge Function)

The app exposes a Supabase Edge Function for third-party integrations:

**POST** `/functions/v1/create-transaction`

```bash
curl -X POST https://your-project.supabase.co/functions/v1/create-transaction \
  -H "Authorization: Bearer YOUR_API_TOKEN" \
  -H "Content-Type: application/json" \
  -d '{
    "name": "Coffee",
    "amount": 5.50,
    "category": "Restaurant"
  }'
```

**Request Body:**

| Field      | Type   | Required | Description                                |
| ---------- | ------ | -------- | ------------------------------------------ |
| `amount`   | number | Yes      | Transaction amount (must be > 0)           |
| `category` | string | Yes      | Category name (auto-created if not exists) |
| `name`     | string | No       | Optional transaction description           |

**Success Response (`201 Created`):**

```json
{
  "success": true,
  "amount": "5.50"
}
```

The response `amount` is a string formatted to two decimal places for display.
This does not change the amount saved to the database.

**Rate Limits:** 60 requests per minute per API token

### iOS Shortcuts Integration

The Settings page includes three signed iOS Shortcuts, shared across both app languages.

1. **Spendy API** (`spendy-api.shortcut`). Install this first. Paste the API token from Settings into the empty Text action above `apiToken`. Paste the full transaction URL into the empty Text action above `endpoint`. For Supabase, use `https://your-project.supabase.co/functions/v1/create-transaction` with your project ID in place of `your-project`.
2. **Spendy Octopus** (`spendy-octopus.shortcut`). Set up your Wallet automation to run this shortcut with the notification as input. It processes Octopus transactions and calls **Spendy API**.
3. **Spendy Messages** (`spendy-messages.shortcut`). Set up your Messages automation to run this shortcut with the notification as input. It processes the notification and calls **Spendy API**.

Keep all shortcut names unchanged. **Spendy Octopus** and **Spendy Messages** call **Spendy API** by its exact name. Only **Spendy API** needs an API token. Settings serves the signed files from `public/shortcuts/` and uses the full shortcut names for the downloaded files. The Octopus and Messages buttons use locally hosted Wallet and Messages app icons.

To receive the result of a Shortcut submission, open the installed Spendy app and turn on **Settings → Transaction notifications**. Notifications show the category, amount, and name if supplied, in that order. Failed submissions also show the reason. On iPhone and iPad, add Spendy to the Home Screen and open it there before enabling notifications.

## Deployment

### Supabase

For the Spendy production Edge Function, use the wrapper instead of running `supabase` directly:

```bash
bash scripts/supabase-cloud.sh check
bash scripts/supabase-cloud.sh deploy
```

`check` is read-only. `deploy` publishes only `create-transaction` to production and does not apply database migrations.

Coordinate the yearly chart release with migration `022_annual_chart_overview.sql`. It changes the arguments and response of `get_chart_overview` and removes the monthly trend functions. The previous charts page and the new one require different versions of this function.

Transaction notifications require migration `019_push_subscriptions.sql` and three Edge Function secrets: `WEB_PUSH_PUBLIC_KEY`, `WEB_PUSH_PRIVATE_KEY`, and `WEB_PUSH_SUBJECT`. Generate a VAPID key pair once per project and use an HTTPS contact URL or a `mailto:` address as the subject. Spendy fetches the public key from `GET /functions/v1/create-transaction/push-config`.

On supported Apple devices, Safari displays transaction alerts directly without running Spendy’s service worker. Tapping an alert opens Transactions. Older browsers can still use the service worker through the legacy fields in the same payload. [Apple’s Declarative Web Push walkthrough](https://developer.apple.com/videos/play/wwdc2025/235/)

#### Supabase Keychain prompt or token expiry

1. If macOS asks for Keychain access, click **Deny** and switch to `bash scripts/supabase-cloud.sh check`. This command won't use Keychain.
2. If `check` reports a missing credential or returns `401` or `403`, create a [scoped personal access token](https://supabase.com/dashboard/account/tokens) for **Spendy** (`yawvflmnqsbwzzvnuqui`) with **Edge Functions → Read and Write**.
3. From the repo root, run `bash scripts/supabase-cloud.sh setup`, paste the token at the hidden Terminal prompt, then run `bash scripts/supabase-cloud.sh check` again. Don't paste the token into chat or run `supabase login` for this workflow.

Setup stores the token in a private local file outside the repo (`~/.config/spendy/supabase-access-token` by default). If you already inject secrets through your environment, set `SPENDY_SUPABASE_ACCESS_TOKEN` instead; it takes precedence over that file.

### Vercel (Recommended)

1. Connect your GitHub repository to [Vercel](https://vercel.com/)
2. Set environment variables in the Vercel dashboard
3. Deploy with `git push`

### Environment Variables for Production

| Variable                        | Description                   |
| ------------------------------- | ----------------------------- |
| `VITE_SUPABASE_URL`             | Supabase project URL          |
| `VITE_SUPABASE_PUBLISHABLE_KEY` | Supabase anon/publishable key |

## License

[MIT](LICENSE)
