# Decisions

Why Jarvis is built the way it is. One entry per structural decision, newest last. Append an
entry when you make or reverse one; never rewrite an old entry, mark it superseded instead.
Feature-level detail lives in the domain docs; this log keeps the choices that constrain
everything else.

Template:

```
## D<n>. <Title> (<YYYY-MM-DD or "historical">)
Status: accepted | superseded by D<m>
Context: what forced the choice.
Decision: what was chosen.
Consequences: what it costs, what it rules out.
```

## D1. Cloudflare Workers on the free plan (historical)
Status: accepted
Context: personal use, one user, no server of our own wanted.
Decision: run on the Workers free plan. The webhook answers 200 immediately and does the work
inside `ctx.waitUntil()`, bounded by one global time budget (`src/lib/deadline.ts`).
Consequences: about 30 s of `waitUntil()` per message and then silent cancellation, 1,000 KV
writes a day, 10 ms of CPU per request. These limits shape most of the code
([operations.md](operations.md)). The way out, if it ever gets tight, is Workers Paid ($5/month)
with Queues; the change is designed to touch only `src/index.ts`.

## D2. The LLM sits behind a provider interface (historical)
Status: accepted
Context: the first provider, NVIDIA NIM, was picked for its free tier. In production its free
queue made a greeting take over 45 s, which no design on the free plan can absorb: Telegram
retries after ~4 s and `waitUntil()` dies at ~30 s.
Decision: `src/llm/provider.ts` defines `LLMProvider`; one adapter
(`openai-compatible.ts`) speaks the OpenAI wire format for OpenAI, Groq and NVIDIA. The
provider is picked with `LLM_PROVIDER`.
Consequences: switching provider is two vars plus a key; the agent never notices. It has
already been used in anger once (NVIDIA to OpenAI, replies went from 45 s to 2-5 s). Gemini is
left out: its native API needs its own adapter.

## D3. Hand-written clients, no SDKs, no Zod (historical)
Status: accepted
Context: the Supabase and OpenAI SDKs drag weight and Node dependencies into the Worker bundle,
and only a handful of operations of each are used.
Decision: PostgREST over `fetch` (`src/db/client.ts`) and the LLM adapter over `fetch`. Tool
arguments are validated by hand (`src/tools/types.ts`). `hono` is the only runtime dependency.
Consequences: no `@supabase/supabase-js`, no `openai`, no Zod. A few dozen lines of client code
are ours to maintain.

## D4. OpenAI Whisper for speech-to-text (historical)
Status: accepted
Context: Telegram voice notes are OGG/Opus, Spanish, recorded on a phone.
Decision: `whisper-1` through OpenAI, with the language pinned to `es`. Workers AI Whisper stays
as a free alternative behind `STT_PROVIDER`.
Consequences: cents per hour of audio; it accepts OGG without conversion and is clearly better
with Spanish phone audio than the Workers AI model.

## D5. Conversation history in Supabase, not KV (phase 4)
Status: accepted
Context: the history lived in KV and spent one write per message, competing with the
`update_id` dedupe for the 1,000 daily writes. It was also the only state outside the
database.
Decision: the `messages` table stores whole turns (assistant `tool_calls` and every `tool`
result), written in one multi-row insert at the end of the turn.
Consequences: KV keeps only ephemeral state. Details in [database.md](database.md).

## D6. What matters is enforced in code, not asked of the model (historical)
Status: accepted
Context: with `gpt-4o-mini`, three explicit prompt rules (no duplicate tasks, no "Recordar X"
titles, use the minute fields) were all broken in the same turn, with the new prompt live.
Decision: guardrails in the handlers correct or reject what the system cannot afford (dates,
duplicates, titles, free-gap arithmetic, writes from photos). The prompt is help, not control.
Consequences: the guardrails survive model changes. See [domains/dates.md](domains/dates.md).

## D7. Proactive messages are composed in code (phase 5)
Status: accepted, with one exception (D13)
Context: the briefing, reminders and the weekly review are lists of rows with dates.
Decision: the cron writes them without a model call.
Consequences: zero tokens, nothing invented, no dependency on the provider being up when the
alarm fires. Deferred jobs that summarise a page are the only cron work that calls the model.

## D8. The cron runs every five minutes (phase 5)
Status: accepted
Context: an hourly cron sent "remind me at 12:10" (asked at 12:07) at 13:00.
Decision: `*/5 * * * *`, local time computed with `Intl` on every tick.
Consequences: 288 invocations a day against 100,000; alert precision is five minutes.

## D9. Google Calendar through a service account (phase 6)
Status: accepted
Context: a Google Cloud app in Testing issues refresh tokens that expire after seven days, and
publishing it with the Calendar scope needs Google's verification.
Decision: a service account with no IAM role, the personal calendar shared with its email,
scope `calendar.events`, an RS256 JWT signed with WebCrypto.
Consequences: nothing expires. Guests cannot be invited and private events arrive without a
title. Google Tasks was rejected (no service accounts); iCloud CalDAV remains plan B. See
[domains/calendar.md](domains/calendar.md).

## D10. One `tasks` table for tasks and alerts (historical)
Status: accepted
Context: alerts already delivered piled up as pending tasks for ever.
Decision: a `kind` column (`task` or `reminder`) decides the lifecycle, not the storage. Errands
never go on the calendar either: they would count as busy time.
Consequences: one set of tools and queries; no near-identical tool pairs for the model to mix
up. See [domains/tasks.md](domains/tasks.md).

## D11. Repetition is one row rolled forward (phase 16)
Status: accepted
Context: a row per occurrence needs an insert plus a close that can half-happen, and grows
without bound.
Decision: `tasks.recurrence` holds a frequency; the row moves to its next date in one patch.
Consequences: the per-occurrence record lives in `tool_call_logs`, not in `tasks`.

## D12. Tavily for web search (phase 20)
Status: accepted
Context: the criterion is whether the free tier still works in six months untouched.
Decision: Tavily (1,000 credits a month, renewed, no card). Serper's free credits do not renew,
Google CSE is closed to new customers, Brave needs a card and has no spending cap.
Consequences: a single provider, so there is no `SEARCH_PROVIDER` var; the interface in
`src/search/` keeps swapping cheap.

## D13. A deferred-jobs table for work that does not fit in a turn (phase 17)
Status: accepted
Context: reading a page is seconds of somebody else's latency inside a 27 s budget.
Decision: a `jobs` table written during the turn and settled by a later cron tick.
Consequences: the cron calls the model for the first time (page summaries). See
[domains/jobs.md](domains/jobs.md).

## D14. Phase 22 (portal punching) removed (historical)
Status: accepted
Context: the portal's submit answered 500 to every request that was not a real browser, with a
body and headers byte-identical to a browser's.
Decision: the code and its tables were taken out; phase 23 was dropped with it.
Consequences: an integration that cannot be reproduced outside a browser is not an HTTP
integration; check that before writing retry logic. Leftover tables are listed in
[database.md](database.md).

## D15. Context is injected only when the model cannot know to ask (phase 26)
Status: accepted
Context: projects are mentioned by nickname in the middle of other sentences; books only come
up in conversations about books.
Decision: active projects (name and one line) and memories are injected into the system
prompt; books, links and notes are read on demand through tools.
Consequences: a bounded per-message token cost for the injected indexes. This is the model for
the pending "nouns" phases 27 to 29 in [roadmap.md](roadmap.md).

## D16. Production model: `gpt-6-luna` (2026-10-14)
Status: accepted (supersedes the earlier `gpt-4o-mini` and `gpt-4.1-mini` choices)
Context: `gpt-4o-mini` ignored instructions, so production moved to `gpt-4.1-mini`. On
2026-10-14 OpenAI announced that `gpt-4o`, `gpt-4o-mini`, `gpt-4.1` and `gpt-4.1-mini` stop
answering in the API on 2027-01-14, naming `gpt-6-luna` as the replacement.
Decision: move to `gpt-6-luna` straight away. It is a reasoning model, so the adapter sends
`max_completion_tokens` and `reasoning_effort: "none"` (the only effort that accepts tools on
Chat Completions) instead of `max_tokens` and `temperature`.
Consequences: cheaper on every line ($0.10/M input, $0.01/M cached, $0.50/M output). Whether it
follows the date and title rules as well as `gpt-4.1-mini` is only measurable in production;
the guardrails (D6) do not depend on it.

## D17. Documentation split into `docs/` with `AGENTS.md` as entry point (2026-10-20)
Status: accepted
Context: `ARCHITECTURE.md` (2,400 lines) and `README.md` (1,200 lines) told the project phase
by phase, duplicated each other and had drifted from the code (the voice channel, TTS and
`src/core/` were undocumented; the schema and the tool catalogue were incomplete).
Decision: one home per fact under `docs/` (architecture, operations, database, setup,
decisions, roadmap, one file per domain), `AGENTS.md` for the rules, `CLAUDE.md` as a router,
and `scripts/check-docs.mjs` to catch mechanical drift. Comments follow Google-style JSDoc
([code-style.md](code-style.md)).
Consequences: every change updates its docs in the same change (AGENTS.md, Section 4).

## D18. Jarvis has a voice, and the cron writes in it (2026-11-04)
Status: accepted
Context: the replies sounded like a generic assistant ("¡Perfecto! He creado la tarea...",
"¿Necesitas algo más?"). The prompt opened with "el asistente personal de un desarrollador",
gave tone four lines after two hundred lines of rules, and the briefing and weekly review,
saved to the history as Jarvis's turns, were laid out as reports the model then imitated.
Decision: the prompt opens with who Jarvis is and how it talks, with "así no, así sí" examples,
and ends its stable part with a short read-back check; rules lose their capitals. The cron keeps
composing in code (D7) but writes sentences (`src/lib/prose.ts`).
Consequences: a few hundred more cached prompt tokens. Whether `gpt-6-luna` keeps the date and
title rules as well with the softer wording is only measurable in production.

## D19. The project-standards workflow (2026-11-04)
Status: accepted (refines D17)
Context: the standard from `jcm-developer/project-standards` was only partly applied: docs and
`AGENTS.md` existed, but there were no hooks, no CI, no issue workflow, and the commit rules
were a Jarvis-only subset (feat, fix, chore).
Decision: adopt the standard in full. Its skills are vendored in `.claude/skills/`; commits
follow `docs/workflow.md` (every Conventional Commits type, one line, no trailer), every task
starts as an issue in `jcm-developer/jarvis`, and `scripts/check-docs.mjs` is the standard's
script plus the Jarvis-specific checks (file map, tool catalogue, env vars, doc paths).
Consequences: no em dash anywhere, product strings included. The GitHub Actions check does not
gate the Cloudflare deploy, which still runs on every push to `main`.
