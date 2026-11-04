# Setup

Setting up a deployment from scratch. Every value referenced here is described in
[operations.md](operations.md).

## 1. Telegram bot

- [@BotFather](https://t.me/BotFather) → `/newbot` → keep the **token**.
- [@userinfobot](https://t.me/userinfobot) → your **user id** (a number). It is the whitelist:
  without it the bot will not answer even you.

## 2. KV namespace

Dashboard: **Storage & Databases → KV → Create Instance** (`jarvis-STATE`), or
`npx wrangler kv namespace create STATE`. Put the namespace id in `wrangler.toml` and **commit it
before the first build**: Workers Builds reads `wrangler.toml` from the repo and fails with the
placeholder.

## 3. Workers Builds

**Workers & Pages → Create → Import a repository → `jcm-developer/jarvis`**

| Field | Value |
|---|---|
| Project name | `jarvis` (must match `name` in `wrangler.toml`) |
| Build command | `npm run typecheck` |
| Deploy command | `npx wrangler deploy` |
| Builds for non-production branches | unchecked |
| Path | `/` |

The typecheck as build command is the gate: if TypeScript does not compile, nothing is deployed.

## 4. Database

Supabase → SQL Editor → paste [supabase/schema.sql](../supabase/schema.sql) → Run. It is
idempotent; re-running it is also how later schema changes arrive ([database.md](database.md)).

## 5. Secrets

After the first deploy: **Worker → Settings → Variables and Secrets → Add**, type **Secret**, for
each required secret in [operations.md](operations.md#secrets). Then **press Deploy**: secrets do
not take effect until then.

Generating the webhook secret in PowerShell:

```powershell
$b = New-Object byte[] 32; [Security.Cryptography.RandomNumberGenerator]::Create().GetBytes($b); ($b | ForEach-Object { $_.ToString('x2') }) -join ''
```

## 6. Registering the webhook

Once. The `secret_token` must be **identical** to `TELEGRAM_WEBHOOK_SECRET`, or the Worker answers
403 to everything and the bot looks dead.

```powershell
$token  = "<TOKEN>"
$secret = "<YOUR_WEBHOOK_SECRET>"
$url    = "https://jarvis.<subdomain>.workers.dev/webhook"

Invoke-RestMethod -Method Post -Uri "https://api.telegram.org/bot$token/setWebhook" `
  -ContentType "application/json" -Body (@{
    url             = $url
    secret_token    = $secret
    allowed_updates = @("message", "edited_message", "callback_query")
  } | ConvertTo-Json)
```

`Invoke-RestMethod` rather than `curl`: in PowerShell `curl` is an alias that does not accept
curl's flags, and `curl.exe` forces escaping the JSON by hand. Keep the trailing `/webhook`.

Check with `Invoke-RestMethod "https://api.telegram.org/bot$token/getWebhookInfo"`: a non-empty
`last_error_message` or a growing `pending_update_count` means something is wrong. If it answers
`Webhook is already set`, the secret was **not** stored ([operations.md](operations.md#traps-that-cost-time)).

## 7. Try it

`/start`, `/ping`, or any text.

## Optional integrations

### Google Calendar (phases 6-7)

1. [console.cloud.google.com](https://console.cloud.google.com) with the calendar's account → new
   project → **APIs & Services → Library** → enable **Google Calendar API** (no card needed).
2. **IAM & Admin → Service Accounts → Create**, with **no** IAM role: permissions come from the
   shared calendar.
3. The account → **Keys → Add key → JSON**. Keep the file outside the repo (it is public) and
   delete it once the two fields are copied.
4. [calendar.google.com](https://calendar.google.com) → the calendar → **Settings and sharing →
   Share with specific people** → add the `client_email` with **"Make changes to events"**. On the
   same screen, **Integrate calendar → Calendar ID** is `GOOGLE_CALENDAR_ID`.
5. Set `GOOGLE_SA_EMAIL`, `GOOGLE_SA_PRIVATE_KEY` (paste as is, `\n` included) and
   `GOOGLE_CALENDAR_ID`, then **Deploy**.

**If step 3 is blocked:** new organisations enforce `iam.disableServiceAccountKeyCreation` and the
dialog does not say it can be turned off. Disable it for this project only, from Cloud Shell:

```bash
gcloud resource-manager org-policies disable-enforce \
  iam.disableServiceAccountKeyCreation --project=<PROJECT_ID>
```

The console caches the state: reload the tab, or create the key with
`gcloud iam service-accounts keys create`.

### Web search (phase 20)

[tavily.com](https://tavily.com) → API key (free, no card) → secret `TAVILY_API_KEY`. Without it
the bot simply says it cannot search. Page reading needs nothing; `JINA_API_KEY` only raises Jina's
rate limit.

### Voice channel (phase 25)

`VOICE_ENABLED = "true"` in `wrangler.toml` and a generated `VOICE_API_TOKEN`
([domains/voice-channel.md](domains/voice-channel.md)).

### Weather in the briefing (phase 18)

`WEATHER_LATITUDE` and `WEATHER_LONGITUDE` in `wrangler.toml` (or as dashboard vars), the
coordinates of where he lives. Open-Meteo needs no key or account. Without both, the briefing
simply has no weather line ([domains/cron.md](domains/cron.md)).

## Local development

```bash
npm install
npm run dev         # wrangler dev
npm run typecheck   # what CI runs
npm test            # regression suite
npm run check:docs  # docs still match the code
npm run tail        # production logs
```

Copy `.dev.vars.example` to `.dev.vars` (git-ignored) and fill it in for local work.
