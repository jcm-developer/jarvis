# Architecture

How a message becomes an answer, how the code is laid out, and the contracts every part relies
on. Feature behaviour lives in `docs/domains/`; limits and configuration in
[operations.md](operations.md); the reasons behind structural choices in
[decisions.md](decisions.md).

## Overview

An LLM agent you talk to over Telegram (text, voice notes, photos) or from a web voice page. It
reasons, decides which tools to run and answers. Everything runs on Cloudflare Workers (free
plan), with Supabase as the database and KV for ephemeral state. **Single user**: a short
whitelist at most, never multi-tenant.

## Request flow (Telegram)

```
Telegram
   │  POST /webhook (update)
   ▼
┌────────────────────────────── Cloudflare Worker (src/index.ts) ──────────────────────────────┐
│ [1] Guard (src/telegram/guard.ts)                                                             │
│     ├─ X-Telegram-Bot-Api-Secret-Token, constant-time compare           → 403 if wrong        │
│     ├─ loadConfig (a broken config is logged and answered 200)                                │
│     ├─ JSON parse                                                       → 400 if invalid      │
│     ├─ whitelist of telegram user ids (ALLOWED_TELEGRAM_IDS)            → ignored silently    │
│     └─ update_id dedupe in KV (dedupe:update:<id>, 24 h)                → a retry is a no-op  │
│ [2] 200 OK at once; the work runs in ctx.waitUntil() under one Deadline of 27 s               │
│ [3] Routing (src/telegram/handler.ts)                                                         │
│     ├─ callback_query → confirm / cancel / snooze (no model call)                             │
│     ├─ /command       → /start /help /ping /test /reset                                       │
│     ├─ text           → as is                                                                 │
│     ├─ voice / audio  → getFile → download → STT → text            (domains/inputs.md)        │
│     ├─ photo          → pick size → download → image + caption     (domains/inputs.md)        │
│     └─ anything else  → "Por ahora solo entiendo texto, audio y fotos."                       │
│ [4] sendChatAction("typing"), refreshed every 4 s                                             │
│ [5] Context: system prompt (rules + memories + active projects + date/time) + history + msg   │
│ [6] Agent loop (src/agent.ts), up to MAX_AGENT_ITERATIONS model calls                         │
│ [7] Persist the whole turn (messages) + sendMessage (plain text)                              │
└───────────────────────────────────────────────────────────────────────────────────────────────┘

Cron Trigger */5 * * * * (UTC) → reminders → appointment heads-up → briefing → weekly review →
deferred jobs                                                               (domains/cron.md)

Browser → /voice (bearer token) → STT → same agent, channel 'voice' → TTS  (domains/voice-channel.md)
```

`GET /` answers `jarvis ok` (a liveness probe). `edited_message` updates carry a new `update_id`
and are a correction, not a new request: an edited command is ignored, and the rest reaches the
agent with `edited` set, so the model and the history read `[editado] <text>` and the prompt tells
it to update what it did for the earlier version instead of creating it again. The date
guardrails keep reading the raw text. Re-running edits as new messages used to duplicate tasks.

The webhook must answer fast (Telegram retries after ~4 s) and the work must finish inside
`waitUntil()`'s margin (~30 s, then silent cancellation). That pair of walls is why there is one
global budget that every step asks for its cap ([operations.md](operations.md)).

## Channels

`Channel` (`src/types.ts`) is `'telegram' | 'voice'`. It travels in the agent's dependencies and
in `ToolContext`, and it decides exactly two things: which tools are offered
(`ToolDefinition.available(env, channel)`) and the opening of the system prompt. Both channels
resolve to the **same conversation row**, so history, memories and rules are shared. It is not
`messages.source` (text/voice/photo), which records how a message arrived.

`src/core/` holds what both channels share and must not fork: `Principal` (a channel-free
identity; the Telegram wire type is converted at the edge), `timingSafeEqual` (secret compare
for the webhook and the voice token) and `describeError` (the same Spanish sentence for the same
failure on both surfaces; unknown errors are rethrown so bugs reach the logs).

## File map

Every file under `src/` appears here (enforced by `npm run check:docs`).

| File | Purpose |
|---|---|
| `src/index.ts` | Hono app: `GET /`, `POST /webhook`, voice routes; `scheduled` handler; the two budgets |
| `src/agent.ts` | `runAgent` loop, grouped confirmations, `executeConfirmed`, `snoozeReminder`, `forgetConversation`, `createDb` |
| `src/config.ts` | `loadConfig`: validates the env, parses vars with defaults |
| `src/types.ts` | `Env`, `Channel`, Telegram wire types |
| `src/selftest.ts` | `/test`: database probe plus three model probes and a written diagnosis |
| `src/core/errors.ts` | `describeError`: exceptions to user-facing Spanish sentences |
| `src/core/principal.ts` | `Principal`: who is talking, channel-free |
| `src/core/secret.ts` | `timingSafeEqual` |
| `src/lib/deadline.ts` | `Deadline` (time budget shared by a message) and `DeadlineExceededError` |
| `src/lib/localtime.ts` | The user's local time with `Intl`, clock changes, Spanish formatters |
| `src/lib/relative-time.ts` | Reads "en 5 minutos" and other-day mentions from the user's text |
| `src/lib/recurrence.ts` | Frequency vocabulary and `nextOccurrence` on local dates |
| `src/lib/periods.ts` | Named periods ("mes_pasado") as local days; "hace 26 días" phrases |
| `src/lib/events.ts` | `timedEvents`, `eventLabel` for cron messages |
| `src/lib/prose.ts` | `sentenceOrList`, `joinSpanish`, `lowerFirst`, `clock`: cron messages as sentences |
| `src/lib/slots.ts` | Interval arithmetic: `overlaps`, `mergeIntervals`, `freeGaps` |
| `src/lib/name-match.ts` | `findByName`: the row a name refers to, by words; ambiguity returns candidates |
| `src/lib/forecast.ts` | `forecastSentence`, `weatherLabel`: the briefing's weather line |
| `src/lib/birthdays.ts` | `parseBirthday`, `birthdaysOn` (29 Feb on the 28th), `ageTurning` |
| `src/lib/text-match.ts` | Loose, accent-insensitive name matching; `EMPTY_SEARCH_NOTE` |
| `src/telegram/guard.ts` | Secret header, `extractActor`, whitelist, KV dedupe |
| `src/telegram/client.ts` | Hand-written Bot API client (send, typing, callbacks, getFile, download) |
| `src/telegram/handler.ts` | Update router, commands, voice and photo download, callbacks |
| `src/telegram/photos.ts` | `pickPhotoSize`: which of Telegram's photo sizes to download |
| `src/llm/provider.ts` | `LLMProvider` contract, `LLMError` and its user messages |
| `src/llm/index.ts` | Provider catalogue, `seesImages`, `isReasoning`, `createProvider` |
| `src/llm/providers/openai-compatible.ts` | The single `fetch` adapter for OpenAI, Groq and NVIDIA |
| `src/stt/provider.ts` | `Transcriber` contract, `SttError`, silence-hallucination filter |
| `src/stt/index.ts` | `createTranscriber` by `STT_PROVIDER` |
| `src/stt/openai.ts` | Whisper over OpenAI |
| `src/stt/workers-ai.ts` | Whisper on Workers AI |
| `src/tts/provider.ts` | `Synthesizer` contract, `TtsError`, `speakable` |
| `src/tts/index.ts` | `createSynthesizer` by `TTS_PROVIDER` |
| `src/tts/openai.ts` | OpenAI speech (MP3) |
| `src/tts/workers-ai.ts` | Workers AI speech (aura-2-es, melotts) |
| `src/voice/routes.ts` | Voice routes: kill switch, bearer auth, validation, response shaping |
| `src/voice/handler.ts` | Voice turn stages: STT, agent, TTS |
| `src/voice/page.ts` | The voice page, inline HTML/CSS/JS |
| `src/voice/icon.ts` | Favicon (generated by `scripts/logo.mjs`) |
| `src/voice/app-icons.ts` | PWA icons (generated by `scripts/logo.mjs`) |
| `src/calendar/provider.ts` | `CalendarClient` contract, event types, `CalendarError` |
| `src/calendar/index.ts` | `createCalendarClient`; rejects a missing or `primary` calendar id |
| `src/calendar/google.ts` | Google Calendar REST client |
| `src/calendar/google-auth.ts` | Service-account RS256 JWT, token exchange, token cached in KV |
| `src/search/provider.ts` | `SearchProvider` contract, `SearchError` |
| `src/search/index.ts` | `searchConfigured` gate and provider factory |
| `src/search/tavily.ts` | Tavily client |
| `src/weather/provider.ts` | `WeatherProvider` contract, `DayForecast`, `WeatherError` |
| `src/weather/index.ts` | Weather provider factory |
| `src/weather/open-meteo.ts` | Open-Meteo client: today's min, max, WMO code and rain probability |
| `src/reader/provider.ts` | `PageReader` contract, `ReaderError`, byte-safe `cutToBytes` |
| `src/reader/index.ts` | Reader factory |
| `src/reader/jina.ts` | Jina Reader client |
| `src/db/client.ts` | Hand-written PostgREST client (`service_role`) |
| `src/db/identity.ts` | `resolveIdentity` (users and conversations, cached in KV), `listCronTargets` |
| `src/db/messages.ts` | History: `loadHistory`, `saveTurns`, `clearHistory` |
| `src/db/logs.ts` | `tool_call_logs` insert, never throws |
| `src/db/jobs.ts` | Deferred-job queue operations |
| `src/db/types.ts` | Table row types |
| `src/prompts/system.ts` | `buildSystemPrompt`: rules first, volatile context last |
| `src/tools/types.ts` | `ToolDefinition`, `ToolContext`, `ToolResult`, argument validators |
| `src/tools/registry.ts` | `TOOLS`, `getTool`, `toolSchemas` filtered by env and channel |
| `src/tools/guardrails.ts` | Date and title corrections applied to the model's arguments |
| `src/tools/pending.ts` | KV store for actions awaiting confirmation |
| `src/tools/tasks.ts` | Task and alert tools |
| `src/tools/calendar.ts` | Calendar tools, categories, RRULE, scope, overlap check, name search |
| `src/tools/agenda.ts` | `find_free_slots`, `what_now` |
| `src/tools/memory.ts` | `remember`, `recall`, `loadMemories` |
| `src/tools/history.ts` | `search_history` |
| `src/tools/books.ts` | Reading-log tools |
| `src/tools/projects.ts` | Project tools, `loadActiveProjects` |
| `src/tools/people.ts` | People tools, `loadPeople`, `loadBirthdays` |
| `src/tools/search.ts` | `search_web`, `read_url` |
| `src/tools/telegram.ts` | `send_to_telegram` |
| `src/tools/snooze.ts` | Snooze buttons: callback format, parse, apply, log |
| `src/cron/index.ts` | `runScheduled`: the tick |
| `src/cron/reminders.ts` | Task and alert reminders |
| `src/cron/event-alerts.ts` | Heads-up before appointments |
| `src/cron/briefing.ts` | Daily briefing |
| `src/cron/review.ts` | Weekly review |
| `src/cron/jobs.ts` | Deferred-job runner |

Outside `src/`: `supabase/schema.sql` ([database.md](database.md)), `wrangler.toml`
([operations.md](operations.md)), `scripts/logo.mjs` (regenerates `assets/` and the two voice icon
files: `node scripts/logo.mjs`), `scripts/check-docs.mjs` (the doc gate).

## Provider layers

Everything external sits behind an interface in its own directory, and the implementation is
chosen by an env var ([code-style.md](code-style.md)):

| Layer | Interface | Selected by | Implementations |
|---|---|---|---|
| LLM | `LLMProvider` | `LLM_PROVIDER`, `LLM_MODEL` | `openai` (production, `gpt-6-luna`), `groq`, `nvidia` (one adapter) |
| STT | `Transcriber` | `STT_PROVIDER`, `STT_MODEL` | `openai` (production, `whisper-1`), `workers-ai` |
| TTS | `Synthesizer` | `TTS_PROVIDER`, `TTS_MODEL`, `TTS_VOICE` | `openai` (production, `tts-1`), `workers-ai` |
| Calendar | `CalendarClient` | (one provider) | Google Calendar |
| Search | `SearchProvider` | (one provider; `TAVILY_API_KEY` switches it on) | Tavily |
| Reader | `PageReader` | (one provider) | Jina Reader |
| Weather | `WeatherProvider` | (one provider; `WEATHER_LATITUDE` and `WEATHER_LONGITUDE` switch it on) | Open-Meteo (keyless) |

There is no `*_PROVIDER` var for the single-provider layers on purpose: it would be dead
configuration. The interface is what keeps swapping cheap.

### The LLM layer

```ts
interface LLMProvider {
  readonly name: string;
  readonly model: string;
  readonly supportsImages: boolean;
  chat(messages: LLMMessage[], tools?: ToolSchema[], options?: ChatOptions): Promise<LLMResponse>;
}
// LLMMessage: role, content (string | null), toolCalls?, toolCallId?, images? (bytes + mime)
// LLMResponse: content, toolCalls, finishReason ('stop' | 'tool_calls' | 'length' | 'other'), usage
```

- **One adapter** (`openai-compatible.ts`) over plain `fetch`, because OpenAI, Groq and NVIDIA
  speak the same wire format and the SDK would bloat the bundle ([decisions.md](decisions.md)
  D2, D3). Gemini is out: its native API needs its own adapter.
- **Images are bytes in the contract, parts on the wire.** `LLMMessage.images` carries raw bytes;
  the adapter builds the `image_url` data-URL parts on the way out. Content-as-parts never reaches
  the interface, so nothing that reads `.content` has to narrow a union.
- **`supportsImages`** comes from a model-name allowlist in `src/llm/index.ts` (`VISION_MODELS`)
  and is read **before** downloading a photo: assuming a text-only model can see costs a download
  and a 400 mid-turn; assuming the reverse costs one sentence.
- **Reasoning models** (`REASONING_MODELS`: OpenAI `gpt-5`, `gpt-6`, the `o` series) get
  `max_completion_tokens` and `reasoning_effort: "none"` (the only effort that accepts tools on
  Chat Completions) and no temperature. A new family outside that list gets the classic
  parameters and a 400 on the first message: update the list when changing model, and check the
  model supports function calling.
- **Retries**: at most 2 attempts with a 2 s pause, only on 408, 429, 500, 502, 503, 504 and
  non-timeout network errors. Never on a timeout (it would double the worst case when already
  late). The granted `timeoutMs` covers both attempts and the pause: each attempt gets what is
  left, and the retry is skipped unless the pause plus 3 s (`MIN_RETRY_ATTEMPT_MS`) still fit.
  A fresh full timeout per attempt used to run a slow 5xx past `waitUntil()`'s margin.
  401/403 are `auth`.
- Defaults: temperature 0.6, 800 output tokens; `<think>` blocks are stripped.

## The agent loop

`runAgent` in `src/agent.ts`:

```
messages = [system prompt (with memories, projects, date), ...history, user message]
for i in 1..MAX_AGENT_ITERATIONS:
    need MIN_ROOM_FOR_CALL_MS (4 s) left, else DeadlineExceededError
    res = llm.chat(messages, toolSchemas(env, channel), timeout = deadline.budgetFor(15 s),
                   toolChoice = last round ? none : auto)
    if no tool calls: persist the whole turn, return the text   (an empty reply is LLMError)
    if any call needs confirmation: run the other calls of the response, store the
        confirmable ones as ONE pending action, ask, return
    run each call (errors become {ok:false, error}), log it to tool_call_logs,
    append assistant + tool messages
iterations exhausted: return a canned "me he liado" sentence, persist nothing
    (only reachable if the provider ignores toolChoice none)
```

- **The last round cannot call tools** (`toolChoice: 'none'`, tools still listed because the
  history holds tool calls). With three rounds a model that spent them all searching used to end
  in "me he liado", discarding what it had found; now it answers with it.
- **Why a cap**: a confused model calls tools in a loop and burns quota. Production sets 3
  (`wrangler.toml`; the code default is 5): every round is a model call and all of them share the
  27 s.
- **Tool errors never reach the user as exceptions.** They go back to the model as
  `{ok: false, error}` so it corrects itself or explains.
- **Errors stay in the history**, and that has a cost: after fixing a configuration, the model
  keeps answering from the old "not configured" result without calling the tool. `/reset` before
  testing again. Filtering errors out would remove the model's memory of what it already tried.
- **Only text replies are persisted**, plus the part of a confirmation turn that already wrote
  something (below). A confirmation alone, button results, snoozes, exhausted iterations and
  errors write nothing to `messages`.

## The tool contract

```ts
interface ToolDefinition {
  name: string;
  description: string;                       // the model picks the tool from this; be explicit
  parameters: Record<string, unknown>;       // JSON Schema
  mutates: boolean;                          // does it write? on a photo turn, writes wait
  requiresConfirmation: boolean;             // irreversible → human confirmation
  available?: (env: Env, channel: Channel) => boolean;
  confirmationPrompt?: (args, ctx) => Promise<string>;   // the sentence the user confirms
  handler: (args: Record<string, unknown>, ctx: ToolContext) => Promise<ToolResult>;
}

interface ToolContext {
  userId, conversationId, timezone, chatId, channel,
  db, env, config, deadline,
  userMessage,     // this turn's text (empty on a button press); the date guardrails read it
}

type ToolResult = { ok: true; data: unknown } | { ok: false; error: string };
```

- **No instruction manual in the prompt.** Tools travel as JSON Schema in the request's `tools`
  field; prose duplicates drift.
- **Descriptions and `error` strings are Spanish**: they shape what reaches the chat, so they
  are product.
- **`available` filters the catalogue, not the handler.** A tool the deployment cannot honour is
  not offered, so the catalogue and the prompt's list of limits agree. `getTool` still resolves the
  name, so a model that asks anyway gets the real configuration error.
- **Arguments are validated by hand** (`src/tools/types.ts` helpers); SQL is never built from
  model text.

### Catalogue

| Tool | Domain | Confirms | Writes | Offered when |
|---|---|---|---|---|
| `create_task` | [tasks](domains/tasks.md) | No | Yes | always |
| `list_tasks` | [tasks](domains/tasks.md), [past](domains/past.md) | No | No | always |
| `update_task` | [tasks](domains/tasks.md) | No | Yes | always |
| `complete_task` | [tasks](domains/tasks.md) | No | Yes | always |
| `delete_task` | [tasks](domains/tasks.md) | **Yes** | Yes | always |
| `create_event` | [calendar](domains/calendar.md) | No | Yes | always (fails at call time without a calendar) |
| `list_events` | [calendar](domains/calendar.md), [past](domains/past.md) | No | No | always |
| `update_event` | [calendar](domains/calendar.md) | No | Yes | always |
| `delete_event` | [calendar](domains/calendar.md) | **Yes** | Yes | always |
| `find_free_slots` | [agenda](domains/agenda.md) | No | No | always |
| `what_now` | [agenda](domains/agenda.md) | No | No | always |
| `remember` | [memory](domains/memory.md) | No | Yes | always |
| `recall` | [memory](domains/memory.md) | No | No | always |
| `delete_memory` | [memory](domains/memory.md) | **Yes** | Yes | always |
| `search_history` | [past](domains/past.md) | No | No | always |
| `search_web` | [search](domains/search.md) | No | No | `TAVILY_API_KEY` set |
| `read_url` | [search](domains/search.md) | No | Yes | always |
| `log_book` | [books](domains/books.md) | No | Yes | always |
| `list_books` | [books](domains/books.md) | No | No | always |
| `delete_book` | [books](domains/books.md) | **Yes** | Yes | always |
| `save_project` | [projects](domains/projects.md) | No | Yes | always |
| `list_projects` | [projects](domains/projects.md) | No | No | always |
| `delete_project` | [projects](domains/projects.md) | **Yes** | Yes | always |
| `save_person` | [people](domains/people.md) | No | Yes | always |
| `list_people` | [people](domains/people.md) | No | No | always |
| `delete_person` | [people](domains/people.md) | **Yes** | Yes | always |
| `send_to_telegram` | [voice-channel](domains/voice-channel.md) | No | No | voice channel and `TELEGRAM_BOT_TOKEN` set |

Not a tool: the snooze buttons on alerts ([domains/tasks.md](domains/tasks.md)). On a photo turn,
every tool with `mutates: true` also waits for confirmation ([domains/inputs.md](domains/inputs.md)).
Each tool's parameters are in its domain doc.

## The system prompt

`buildSystemPrompt` in `src/prompts/system.ts`. Spanish, because it is how the bot sounds. Never
the tool descriptions (those are the schemas). Its order is not cosmetic:

1. **Identity, surface and voice**: who Jarvis is (someone he trusts, not "an assistant"),
   whether this turn is Telegram or the voice page, that "yo" in the rules means the code and is
   said to him in first person, how it talks (no "¡Perfecto!" openers or "¿Algo más?" closers,
   no narrating tool work) and five "así no, así sí" pairs. The first prompt said "el asistente
   personal de un desarrollador" and the replies sounded exactly like that; examples moved the
   register where adjectives had not.
2. **What it can and cannot do**, enumerated. Without that list the model offered to search the
   internet and promised to "keep an eye on" alerts it never scheduled. Several lines are
   conditional and must stay in sync with the catalogue: photos (`supportsImages`), search
   (`TAVILY_API_KEY`), appointment heads-up (`EVENT_ALERT_MINUTES > 0`), voice-only rules.
3. **Tool and style rules**: plain text, report only what tools returned, no flattery, and **ask
   rather than assume** (an explicit preference: two matching tasks or an ambiguous day get a
   short question; when it does decide alone, it says what it assumed). Rules are written in
   sentence case, not shouted in capitals. The stable part ends with a short "read it back before
   sending" echo of the voice, right before the model writes.
4. **The volatile part, last**: memories (30, with their age past a month and a note when more
   exist), active projects (12, one line each cut at 160
   characters), people (40, name and relation), then the temporal context (Spanish date, ISO instant with offset, today, tomorrow,
   zone). The provider caches the common prefix and bills it at a fraction; the time changes every
   minute, so placed first it would invalidate the whole prompt on every message, and the load is
   ~97% input tokens.

When a feature changes what the system does, the prompt's limits must change with it. Phase 14
(appointment heads-up) and phase 20 (search) both shipped by rewriting a line that had been true
until that day; leaving it would have the assistant denying, in writing, what it was about to do.

## Confirmations

1. The model asks for a confirmable call (`requiresConfirmation`, or any write on a photo turn).
2. The agent does **not** execute it. All confirmable calls of that response are stored as one
   pending action in KV (`pending:<chatId>:<token>`, 15 min TTL) with the user's text (a photo
   caption feeds the date guardrails later). The other calls of the same response **run now**
   (`runAlongsideConfirmation`): "borra la cita y apúntame comprar pan" writes the errand and
   asks only about the deletion. When they wrote something, the question is prefixed with what
   was done ("Hecho: ...") and that part of the turn is persisted, so the next message does not
   redo it. They used to be dropped silently.
   Invalid JSON on a confirmable call never reaches the pending action: every call of the
   response gets a tool error back and the loop continues, so the model resends them.
3. The user gets the `confirmationPrompt` sentences and two buttons, `✅ Confirmar` / `❌ Cancelar`
   (`ok:<token>` / `no:<token>`).
4. The press takes the pending action (read and delete: pressing twice does not run twice) and
   `executeConfirmed` runs it, then answers in code with what was stored, dates included.

Why: "delete tomorrow's task" with three tasks tomorrow is a silent, irreversible failure. Nobody
reviews "delete 7f3a-...?", so every prompt names the real title and date.

## Commands

| Command | Does |
|---|---|
| `/start`, `/help` | Greeting and command list |
| `/ping` | Health line: chat id, model, provider, time zone, photos yes/no, briefing hour, heads-up minutes |
| `/test` | Diagnosis of what is slow ([operations.md](operations.md)) |
| `/reset` | Deletes the conversation's `messages` rows; memories and everything else stay |

Commands accept the `@botname` suffix. An unknown command answers "No conozco el comando" and
never reaches the model.

## Security

| Vector | Mitigation |
|---|---|
| Public bot, anyone can write | `ALLOWED_TELEGRAM_IDS` whitelist (a secret, the repo is public). Others are ignored silently; the cron re-checks it |
| Forged webhook | `secret_token` on `setWebhook`, compared in constant time on every request |
| Voice endpoint | Off unless `VOICE_ENABLED = "true"`; bearer `VOICE_API_TOKEN`, distinct from the webhook secret |
| Credential leak | Secrets only in Cloudflare; `wrangler.toml` holds none and is public |
| Direct database access | RLS on the tables (see [database.md](database.md) for the exception); only `service_role`, only from the Worker |
| Double execution on retry | `update_id` dedupe in KV, 24 h |
| Prompt injection through content | Hand validation of every argument; no SQL from model text; `read_url` refuses local and private hosts |
| Quota exhaustion | The whitelist is the defence; `MAX_AGENT_ITERATIONS` bounds spend per message. No daily counter: with one user there is nobody to rate-limit |

## Known gaps

None open. Gaps found while working go here, or straight into a GitHub issue.
