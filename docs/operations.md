# Operations

How Jarvis runs outside the code: configuration, state, limits, deploy, observability, testing
and troubleshooting. First-time setup is in [setup.md](setup.md).

## Environment

Two kinds of configuration, and they behave in opposite ways:

- **Secrets** are set once (`wrangler secret put <NAME>` or the dashboard, type *Secret*) and
  survive every deploy.
- **Vars** live in `[vars]` of `wrangler.toml` and are **overwritten on every deploy**. Editing a
  var in the dashboard does nothing lasting: the next push reverts it. `wrangler.toml` is the only
  source of truth for vars, and it is public: nothing sensitive goes there.

Dashboard changes do not take effect until **Deploy** is pressed.

### Secrets

| Secret | Required | Read by | Notes |
|---|---|---|---|
| `TELEGRAM_BOT_TOKEN` | Yes | Telegram client, cron, `send_to_telegram` | From @BotFather |
| `TELEGRAM_WEBHOOK_SECRET` | Yes | `verifyWebhookSecret` | Must equal the `secret_token` given to `setWebhook` |
| `ALLOWED_TELEGRAM_IDS` | Yes | Guard, cron targets, voice identity | Comma-separated ids; a secret because the repo is public; empty is a config error |
| `OPENAI_API_KEY` | In production | LLM, STT, TTS (`openai` providers) | One key for all three |
| `GROQ_API_KEY` | With `LLM_PROVIDER = "groq"` | `createProvider` | |
| `NVIDIA_API_KEY` | With `LLM_PROVIDER = "nvidia"` | `createProvider` | |
| `SUPABASE_URL` | Yes (from phase 2) | `createDb` | Missing → "falta la configuración de la base de datos" |
| `SUPABASE_SERVICE_ROLE_KEY` | Yes (from phase 2) | `createDb` | Bypasses RLS: the master key |
| `GOOGLE_SA_EMAIL` | For the calendar | `google-auth.ts` | Service account `client_email` |
| `GOOGLE_SA_PRIVATE_KEY` | For the calendar | `google-auth.ts` | `private_key` as in the JSON, `\n` included; quotes and real newlines are tolerated |
| `GOOGLE_CALENDAR_ID` | For the calendar | `createCalendarClient` | The shared calendar's id, never `primary` |
| `TAVILY_API_KEY` | Optional | `searchConfigured` | Without it `search_web` is not offered |
| `JINA_API_KEY` | Optional | Jina reader | Only raises the rate limit; reading works keyless |
| `VOICE_API_TOKEN` | For the voice channel | Voice routes | Bearer token; distinct from the webhook secret |

Without the calendar secrets, calendar tools answer "not configured", the briefing says the
calendar could not be read and the heads-up stays quiet; nothing else breaks.

### Vars

| Var | `wrangler.toml` | Code default | Meaning |
|---|---|---|---|
| `DEFAULT_TIMEZONE` | `Europe/Madrid` | `Europe/Madrid` | The user's time zone ([database.md](database.md) explains why it wins over `users.timezone`) |
| `LLM_PROVIDER` | `openai` | `nvidia` (unknown values fall back with a warning) | `openai`, `groq`, `nvidia` |
| `LLM_MODEL` | `gpt-6-luna` | per provider | Must support tool calling; reasoning models must be in `REASONING_MODELS` |
| `HISTORY_WINDOW` | `30` | `20` | History rows (not exchanges) replayed per turn |
| `MAX_AGENT_ITERATIONS` | `3` | `5` | Model calls per message |
| `STT_PROVIDER` | `openai` | `openai` | `openai` or `workers-ai` |
| `STT_MODEL` | `whisper-1` | per provider | |
| `STT_LANGUAGE` | `es` | `es` | Pinned: more accurate than autodetect on phone audio |
| `TTS_PROVIDER` | `openai` | `openai` | Voice channel only |
| `TTS_MODEL` | `tts-1` | per provider | |
| `TTS_VOICE` | `nova` | per provider | Voice name on OpenAI, speaker on aura; melotts ignores it |
| `VOICE_ENABLED` | `true` | off | Exactly `true` turns the voice routes on |
| `BRIEFING_HOUR` | `8` | `8` | Local hour (0-23), 3 h window |
| `REVIEW_DAY` | `0` | `0` | Local weekday of the review, 0 = Sunday |
| `REVIEW_HOUR` | `19` | `19` | Local hour, 4 h window |
| `EVENT_ALERT_MINUTES` | `15` | `15` | Heads-up notice, 0-120, 0 disables |
| `DAY_START_HOUR` | `9` | `9` | Day window for free slots |
| `DAY_END_HOUR` | `21` | `21` | Up to 24 (next midnight); an inverted window falls back to 9-21 |
| `WEATHER_LATITUDE` | unset | off | Briefing weather location, -90 to 90. Both coordinates or the weather is off |
| `WEATHER_LONGITUDE` | unset | off | -180 to 180 |

### Bindings and Worker settings

| Binding | Use |
|---|---|
| `STATE` (KV) | Ephemeral state, see KV keys below. Create with `npx wrangler kv namespace create STATE` |
| `AI` (Workers AI) | Only used with `STT_PROVIDER` or `TTS_PROVIDER` = `workers-ai` |

Also in `wrangler.toml`: `compatibility_flags = ["nodejs_compat"]`, `[observability] enabled`,
and the cron trigger `*/5 * * * *` (UTC).

## KV keys

KV gives 1,000 writes a day on the free plan, and the `update_id` dedupe (not negotiable) spends
one per update. **Do not add writes per message**; persistent state goes to Supabase.

| Key | TTL | Written |
|---|---|---|
| `dedupe:update:<update_id>` | 24 h | Every authorised update, button presses included |
| `pending:<chatId>:<token>` | 15 min | Per confirmation asked; deleted when pressed |
| `identity:<telegramId>:<chatId>` | 30 days | On an identity cache miss |
| `google:access_token` | 55 min | When the calendar is used (every tick while the heads-up is on) |
| `briefing:<userId>:<localDate>` | 48 h | Once a day, after the briefing |
| `review:<userId>:<localDate>` | 7 days | Once a week, after the review |
| `event_alert:<userId>:<eventId>:<startAt>` | 6 h | Per appointment announced |

Snooze buttons write nothing to KV: the whole payload fits in `callback_data`.

## Free plan limits

| Resource | Limit | Does it bite? |
|---|---|---|
| Workers requests | 100,000/day | No (the cron is 288/day) |
| Workers CPU | 10 ms/request | No: network waits do not count. It is why big reads trim fields ([domains/past.md](domains/past.md)) |
| `waitUntil()` after responding | ~30 s, then silent cancellation | **Yes: the ceiling that shapes everything** |
| KV writes | 1,000/day | Tight; see above |
| Workers AI | ~10,000 Neurons/day | Only with a `workers-ai` provider |
| Supabase | 500 MB | No |
| OpenAI | Paid, no queue | A few euros a month |
| Tavily | 1,000 credits/month, renewed | About 33 searches a day |

### The time budget

Two opposing walls, measured in production:

- **Wait to finish before answering, and Telegram cuts in.** It retries after ~4 s and, once the
  client disconnects, Cloudflare cancels the execution.
- **Work inside `waitUntil()` without control, and Cloudflare cuts in.** Past its margin the tasks
  die with `waitUntil() tasks did not complete within the allowed time` and nothing else.

So: **200 OK at once, work in `waitUntil()`, one `Deadline` of 27 s** (`TOTAL_BUDGET_MS` in
`src/index.ts`) that leaves room for an honest error message. **Every step asks the `Deadline`
for its cap** (`budgetFor`, `hasRoomFor`) instead of fixing its own: three 20 s steps each honour
their timeout and still blow the total. The `update_id` dedupe is what makes a Telegram retry
during processing harmless.

| Step | Cap | Constant |
|---|---|---|
| Whole message | 27 s | `TOTAL_BUDGET_MS` (`src/index.ts`) |
| Cron tick | 25 s, awaited | `CRON_BUDGET_MS` (`src/index.ts`) |
| Voice turn | 30 s | `VOICE_BUDGET_MS` (`src/voice/routes.ts`) |
| Each model call | 15 s, needs 4 s left | `MAX_LLM_CALL_MS`, `MIN_ROOM_FOR_CALL_MS` (`src/agent.ts`) |
| Voice note download | 6 s per attempt, one retry if 20 s remain | `MAX_DOWNLOAD_MS` (`src/telegram/handler.ts`) |
| Transcription | 10 s (12 s on the voice page) | `MAX_STT_MS` |
| Photo download | 8 s, one retry if 10 s remain for the answer | `MAX_PHOTO_DOWNLOAD_MS`, `MIN_PHOTO_ANSWER_MS` |
| Each calendar call | 10 s, not attempted below 3 s | `MAX_CALENDAR_MS`, `MIN_CALENDAR_MS` (`src/tools/calendar.ts`) |
| Web search | 8 s, not attempted below 3 s | `MAX_SEARCH_MS`, `MIN_SEARCH_MS` |
| Briefing weather | 3 s, not attempted below 1.5 s, read last | `WEATHER_MAX_MS`, `MIN_WEATHER_MS` (`src/cron/briefing.ts`) |
| Bot API calls | fixed 8 s | `API_TIMEOUT_MS` (`src/telegram/client.ts`) |
| Supabase requests | fixed 6 s | `TIMEOUT_MS` (`src/db/client.ts`) |

The last two do not ask the `Deadline` yet; new external calls must. Workers AI bindings take no
`AbortSignal`, so their caps are not enforced.

**Way out if it gets tight:** Workers Paid ($5/month) and Queues, with retries and a dead-letter
queue. The change touches only `src/index.ts` by design.

## Deploy

**Cloudflare Workers Builds** on `jcm-developer/jarvis`: every push to `main` runs
`npm run typecheck` and, only if it passes, `npx wrangler deploy`. The typecheck is the gate: a
push that does not compile is never deployed, and the bot silently stays on the previous version.
Manual deploy: `npm run deploy`.

**GitHub Actions** (`.github/workflows/standards.yml`) runs separately on every push to `main`
and on pull requests: `node scripts/check-docs.mjs` and the commit-message format check
(`.githooks/commit-msg`) over every pushed commit. It does not gate the Cloudflare deploy; it
flags drift. Locally the same two checks run as git hooks once
`git config core.hooksPath .githooks` is set.

Schema changes are not deployed automatically: re-run `supabase/schema.sql` in the Supabase SQL
editor ([database.md](database.md)).

## Observability

- `npm run tail` (`wrangler tail`) for live logs; also **Workers → jarvis → Logs** in the dashboard.
- Structured lines worth knowing: `update_processed` (duration, budget left), `llm_call` (tokens,
  duration, `tool_calls`), `transcription`, `voice_download_failed`, `photo_received`,
  `photo_download_failed`, `cron_run`, `voice_turn`, `job_read_url`, `google_token_failed`,
  `calendar_request_failed`.
- `tool_call_logs` in Supabase records every tool call with arguments, result and duration: the
  table to read when the agent did something odd.

### `/test`: what is slow

Composed in code, so it works when the model is exactly what is broken (`src/selftest.ts`). It
measures four things: the database, a bare model ping, the request with the system prompt, and
the request with prompt and tool schemas. The gap between the three model lines is the diagnosis:
the provider having a bad minute, the prompt having grown, or the schemas being what the provider
chokes on. Then it says in words what that means. It writes nothing and runs no tool; the model
requests approximate a real one (no memories or projects).

Plain text, one label per line, no aligned columns: Telegram renders a proportional font.

## Testing

**`npm test`** is the regression suite: `scripts/test.mjs` compiles `src/` to CommonJS in
`.test-build/` (`tsconfig.test.json`, ignored by git), then runs `node --test` over
`test/*.test.cjs` with `TZ=UTC`, so a test cannot pass only on one machine. Node built-ins only
(`node:test`, `node:assert`): no framework and no `@types/node`, so the tests are plain
CommonJS and load the build through `test/helpers.cjs` (`load('lib/slots')`). It covers the
pure logic (`src/lib/`: local time and clock changes, periods, recurrence, relative delays,
intervals, name matching, prose, birthdays, the weather sentence), the cron composers, tools
against an in-memory database (`test/fake-db.cjs`), the Open-Meteo client against a fake
`fetch`, and the agent loop with a scripted model (`test/agent.test.cjs`: doubles are installed
by replacing exports on the CommonJS build, one process per test file). GitHub Actions runs typecheck and the
suite on every push (`.github/workflows/tests.yml`).

For a one-off check that does not belong in the suite (a tool against a fake calendar, the LLM
adapter against a fake `fetch`) there is still the scratch pattern: compile into the scratchpad
and exercise it from a script. Anything worth checking twice goes into `test/` instead:

```bash
# pure modules: no dependencies, compile alone
npx tsc src/lib/slots.ts --outDir <scratchpad> --module es2022 --target es2022

# whole tools, with a fake calendar and a Db double that emulates PostgREST
npx tsc -p tsconfig.json --outDir <scratchpad>/cjs --module commonjs \
  --moduleResolution node --verbatimModuleSyntax false --noEmit false
```

With the CommonJS build you can replace `createCalendarClient` on the calendar module's exports
and drive `find_free_slots`, `what_now` or `create_event` against made-up events. The same trick
works for the LLM adapter: replace `globalThis.fetch` and assert what travels on the wire. It has
caught real bugs (an overlap check that fit the budget while the reply reporting it did not).

To fire the cron locally: `npx wrangler dev --test-scheduled`, then
`curl.exe "http://localhost:8787/__scheduled?cron=*/5+*+*+*+*"`. To repeat a briefing, review or
heads-up, delete its KV marker.

Nothing can be validated against Supabase, Telegram or Google from a machine without
`.dev.vars`; say so when a change can only be checked in production.

## Troubleshooting

### The bot does not answer

The Worker answers 200 in almost every failure (so Telegram does not retry in a loop), so the chat
shows nothing. Diagnose in layers:

```powershell
# 1. Is the Worker alive?  → "jarvis ok"
curl.exe https://jarvis.<subdomain>.workers.dev/

# 2. Does the secret match?  → 200 yes, 403 no
curl.exe -s -o NUL -w "%{http_code}" -X POST https://jarvis.<subdomain>.workers.dev/webhook `
  -H "Content-Type: application/json" `
  -H "X-Telegram-Bot-Api-Secret-Token: <YOUR_SECRET>" -d '{\"update_id\":1}'

# 3. Is Telegram delivering?  → look at last_error_message
Invoke-RestMethod "https://api.telegram.org/bot$token/getWebhookInfo" | Select -ExpandProperty result
```

If step 2 gives 200 and the bot is still mute, it is the whitelist: the logs show
`update ignorado de usuario no autorizado: N` with your real id.

### Traps that cost time

- **Dashboard secrets need Deploy.** Until then the Worker runs without them and rejects with 403.
- **`setWebhook` ignores `secret_token` when the URL is already registered**: it answers
  `Webhook is already set` and discards the rest. Delete it first
  (`deleteWebhook?drop_pending_updates=true`), then set it again.
- **After fixing a configuration, `/reset` before testing again**: the old tool error in the
  history makes the model answer without calling the tool (`llm_call` with `tool_calls: []`).

### Calendar errors

| In the log | Meaning |
|---|---|
| `google_token_failed` with `invalid_grant` | `GOOGLE_SA_PRIVATE_KEY` pasted wrong |
| `calendar_request_failed` 404 on POST or list | Wrong `GOOGLE_CALENDAR_ID`, or the calendar is not shared with the service account (Google answers 404, not 403) |
| `calendar_request_failed` 404 on PATCH or DELETE | The event is gone; the calendar is fine |
| `tool_calls: []` and "not configured" | The model is answering from the history; `/reset` |

`GOOGLE_CALENDAR_ID` is the *Calendar ID* under *Settings and sharing → Integrate calendar*
(usually your Gmail address), never the service account's email.
