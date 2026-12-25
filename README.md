# Spendy

Track spending and income, pick emoji categories and see how your monthly totals change. Use Spendy on your phone or computer in English or Traditional Chinese (Hong Kong).

<img src="docs/setup/transactions.png" alt="Spendy showing lunch, a train ride and coffee in the daily spending list" width="560">

## Host your own Spendy

Set aside about **20 minutes**. You only need a web browser on your computer. Open the links in new tabs so you can keep this guide handy.

- [Google](https://accounts.google.com/) lets you sign in to Spendy.
- [GitHub](https://github.com/signup) keeps your copy of the app.
- [Cloudflare](https://dash.cloudflare.com/sign-up) runs Spendy and stores your records in your account. Start on the [free plan](https://developers.cloudflare.com/workers/platform/pricing/), which has daily usage limits.

Already using Spendy on Supabase? [Move your data](docs/migration.md) before your first sign-in.

<details>
<summary>Want an AI agent to help?</summary>

Copy this prompt into an agent that can use a browser. Keep passwords and keys out of chat.

```text
Help me set up Spendy using this guide.
https://github.com/jkclee123/spendy-2.0#host-your-own-spendy

Follow the four steps and fill in ordinary fields for me.
Let me sign in, approve permissions, create the Google client
and handle all keys and secrets privately. Tell me when to
take over and wait for me to resume. Ask before deploying.
Help me finish Google sign-in and save my first expense.
```

</details>

### 1. Set up Google sign-in

1. Open [Google Auth Platform](https://console.cloud.google.com/auth/clients). Select or create a project called **Spendy**.
2. If you see **Get started**, enter **Spendy** and your email. Choose **External** for a personal Gmail account and finish the form.
3. Go to **Audience → Test users → Add users**. Add your Google email and save. You can leave the app in **Testing**.
4. Go to **Clients → Create client**. Choose **Web application**, name it **Spendy** and leave the website addresses blank for now. Click **Create**.
5. Save the **Client ID** and **Client secret** in your password manager. Keep this tab open for step 4.

<details>
<summary>Show me where to click in Google</summary>

![Add users under Test users](docs/setup/oauth-audience.png)
![Create client on the Clients page](docs/setup/oauth-clients.png)
![Web application selected as the client type](docs/setup/oauth-web.png)

</details>

### 2. Make your private keys

[Open Spendy setup keys](https://jkclee123.github.io/spendy-2.0/setup/spendy-keys.html) and click **Generate keys**. Your browser creates three keys on your computer. Save them in your password manager and keep the tab open.

<details>
<summary>What should I see?</summary>

![Spendy setup keys with the Generate keys button](docs/setup/generate-keys.png)

</details>

### 3. Put Spendy online

[![Deploy to Cloudflare](https://deploy.workers.cloudflare.com/button)](https://deploy.workers.cloudflare.com/?url=https://github.com/jkclee123/spendy-2.0)

Click the button above. Connect GitHub and let Cloudflare create a new copy. Keep the suggested names unless one is taken.

Fill in **Secrets** using the table below. Use **Copy** for each key. Keep these values private.

| Cloudflare asks for    | What to enter                                                        |
| ---------------------- | -------------------------------------------------------------------- |
| `OWNER_EMAIL`          | The Google email you added in step 1                                 |
| `GOOGLE_CLIENT_ID`     | Your Client ID from Google                                           |
| `GOOGLE_CLIENT_SECRET` | Your Client secret from Google                                       |
| `TOKEN_ENCRYPTION_KEY` | The matching key from step 2                                         |
| `WEB_PUSH_PUBLIC_KEY`  | The matching public key from step 2                                  |
| `WEB_PUSH_PRIVATE_KEY` | The matching private key from step 2                                 |
| `WEB_PUSH_SUBJECT`     | Type `mailto:` followed by your email, like `mailto:you@example.com` |

Click **Deploy**. When it finishes, copy your new web address ending in `.workers.dev`.

### 4. Finish sign-in

Return to Google and open **Clients → Spendy → Authorized redirect URIs → Add URI**. Paste your web address and add `/api/auth/callback` to the end. Click **Save**.

For example, if your address is `https://spendy.example.workers.dev`, enter `https://spendy.example.workers.dev/api/auth/callback`.

![Where to paste your address in Google](docs/setup/oauth-redirect.png)

Open your Spendy address without `/api/auth/callback`. Click **Continue with Google** and choose your account. Tap **Create** to add an expense, then look for it under **Transactions**.

<details>
<summary>Need help?</summary>

- **Google says `redirect_uri_mismatch`** — Check that the address in step 4 starts with `https://` and ends in `/api/auth/callback` with no extra slash. Wait a few minutes and try again.
- **Access denied** — Use the same email in Google's test users, Cloudflare's `OWNER_EMAIL` and the sign-in screen.
- **Can't find your address or missed a field?** Open **Cloudflare → Workers & Pages → your app**. Look for the `.workers.dev` address or [check your saved settings](docs/advanced.md#check-the-production-worker).
- **Deployment failed** — Open the failed build in Cloudflare and [check the build settings](docs/advanced.md#cloudflare-build-settings).

![Spendy sign-in screen](docs/setup/login.png)

</details>

## More guides

[iPhone shortcuts and notifications](docs/shortcuts.md) · [Sharing, backups and updates](docs/maintenance.md) · [Manual deployment](docs/advanced.md) · [Development and API](docs/development.md)

<a id="supabase-keychain-prompt-or-token-expiry"></a>
[Supabase migration and token help](docs/migration.md#supabase-keychain-prompt-or-token-expiry)
