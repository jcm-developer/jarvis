# Database

Supabase Postgres, reached over PostgREST by the hand-written client in `src/db/client.ts`
(connects as `service_role`, which bypasses RLS). The schema lives in
[supabase/schema.sql](../supabase/schema.sql) and is **idempotent**: re-running the whole file
is how schema changes are applied.

## Tables

| Table | Purpose | Notes |
|---|---|---|
| `users` | Authorised users | `telegram_id` unique; `timezone` default `Europe/Madrid` (see Gotchas) |
| `conversations` | One per Telegram chat | `telegram_chat_id` unique. The voice channel reuses the same row ([domains/voice-channel.md](domains/voice-channel.md)) |
| `messages` | History replayed to the model | `role` in user/assistant/tool/system; `tool_calls` jsonb; `tool_call_id`; `source` in text/voice/photo; `transcript_raw` (raw STT); `attachment_ref` (a photo's `file_id`, never the image) |
| `memories` | Long-term facts written by `remember` | unique `(user_id, key)` |
| `tasks` | Tasks and alerts | `kind` task/reminder; `due_at`, `remind_at`, `reminded_at`, `completed_at`; `priority` 1-3 (1 = high); `status` pending/done/cancelled; `recurrence` diario/laborables/semanal/mensual/anual ([domains/tasks.md](domains/tasks.md)) |
| `jobs` | Deferred work | `kind` (only `read_url`), `payload` jsonb, `state` pending/running/done/dead, `attempts`, `run_after` (also the backoff), `started_at`, `last_error` ([domains/jobs.md](domains/jobs.md)) |
| `books` | Reading log | `status` read/reading/pending/abandoned; `rating` 1-5; `topics` and `notes` written by the model ([domains/books.md](domains/books.md)) |
| `projects` | Project register | `status` active/paused/done/idea; `links` jsonb `[{label, url}]`; `description`, `notes` ([domains/projects.md](domains/projects.md)) |
| `people` | People register | `name`, `relation`, `aliases` text[] (nicknames), `notes`; `birthday_month` and `birthday_day` (both or neither, checked), `birth_year` optional ([domains/people.md](domains/people.md)) |
| `tool_call_logs` | Audit trail of every tool call (and snooze presses) | `tool_name`, `arguments`, `result`, `success`, `error`, `duration_ms`; `conversation_id` set null on delete. Read by the weekly review ([domains/cron.md](domains/cron.md)) |

All user-owned tables cascade on `users` delete. Indexes: `messages (conversation_id,
created_at desc)`, `tasks (user_id, status, due_at)` and `(user_id, status, remind_at)`,
`jobs (state, run_after)`, `books (user_id, status, rating desc nulls last)`,
`projects (user_id, status, updated_at desc)`, `people (user_id, updated_at desc)` and
`(user_id, birthday_month, birthday_day)`, `tool_call_logs (created_at desc)`.

A `touch_updated_at` trigger maintains `updated_at` on `conversations`, `memories`, `tasks`,
`books` and `jobs`. `projects.updated_at` and `people.updated_at` are set by the code
(`src/tools/projects.ts`, `src/tools/people.ts`): touching a row when it is mentioned is what
orders the injected indexes.

RLS is enabled on every table. It hardens the database should the anon key ever leak; the
Worker bypasses it as `service_role`. A new table adds its line to the RLS block at the end of
`supabase/schema.sql` (`projects` was missed in phase 26 and only got it later).

## Conversation history

It lived in KV through phases 1-3 and moved to `messages` in phase 4: the free plan's 1,000 KV
writes a day were being shared with the `update_id` dedupe ([decisions.md](decisions.md) D5).
`src/db/messages.ts` owns it.

- **The whole turn is stored**, not just the visible text: the `assistant` row with its
  `tool_calls` and every `tool` result. Storing only text made the model lose track of what it
  had done and repeat actions (the same task created twice).
- **Written in one shot at the end of the turn** (`saveTurns`, one multi-row insert). Writing as
  things happen leaves half turns behind, and an `assistant` with `tool_calls` and no results is
  a 400 from the API. Errors are logged and swallowed.
- **`created_at` is set by the Worker, 1 ms apart per row.** `now()` is the same instant for
  every row of an insert, so reading them back by date would return them in arbitrary order,
  and a `tool` row ahead of its call is another 400.
- **Tool results are cut to 600 characters** (`MAX_TOOL_CONTENT`) when persisted. Later turns see
  the head of a search; the turn that searched saw it all.
- **Reading** (`loadHistory`) takes the `HISTORY_WINDOW` newest rows (30 rows, not exchanges: a
  turn with tools spends four or five) and reverses them. If the cut lands inside a turn,
  `trimToValidStart` drops leading rows until a `user` or an `assistant` without `tool_calls`
  (accepting the latter matters: a tool-heavy turn can fill the window).
- **Proactive messages are stored as assistant rows** so a "done" in reply to an alert has a
  referent.
- **`/reset` deletes the conversation's `messages` rows** for real (`clearHistory`). It does not
  touch memories, tasks, jobs, `tool_call_logs` or the KV caches.
- The table grows without bound, accepted: 500 MB is years of one person's conversation. If it
  ever matters, it is a delete by age in the cron.

Errors from tools stay in the history too, which has a side effect: after fixing a
configuration, `/reset` before testing again, or the model answers from the old error without
calling the tool ([architecture.md](architecture.md), agent loop).

## Migrations

There are no migration files. `schema.sql` creates what is missing and carries the later
changes as idempotent statements (`add column if not exists`, constraints dropped and re-added,
guarded checks). To apply a change on an existing deployment: Supabase, SQL Editor, paste the
whole file, Run. A change to the schema always updates this doc in the same commit.

The file never drops a table: a `drop` in a file that exists to be re-run is a loaded gun.

### Leftover tables from phase 22

Phases 22 and 23 (portal punching and hour imputation) were removed ([decisions.md](decisions.md)
D14). The schema no longer creates their tables, but existing deployments still have them.
Removing them is a one-off query:

```sql
drop table if exists punches;
drop table if exists punch_schedules;
drop table if exists project_cache;
drop table if exists imputations;   -- the log of hours actually submitted: keep it for the history
```

Three secrets nothing reads any more, `IMPUTE_USR`, `IMPUTE_PASS` and `IMPUTE_BASE_URL`, can be
deleted from the Cloudflare dashboard.

## Gotchas

- **`projects` has no trigger and no unique name**: `updated_at` is set by the code and names
  are matched in the handler (`src/lib/name-match.ts`).
- **`users.timezone` is effectively `DEFAULT_TIMEZONE`.** `resolveIdentity`
  (`src/db/identity.ts`) upserts the user with `timezone: defaultTimezone` on every identity cache
  miss, and nothing else writes the column, so a manual edit is reverted within 30 days.
- **`tool_call_logs` is keyed by conversation.** Rows whose conversation is deleted lose it (set
  null) and drop out of the weekly review.
- **`messages.source` accepts only `text`, `voice`, `photo`.** A new value needs a schema change,
  and a wrong one fails silently because `saveTurns` swallows errors.
- **The client uses a fixed 6 s timeout per request** (`TIMEOUT_MS` in `src/db/client.ts`) rather
  than asking the `Deadline`. `DbError` carries the verb and table, never the query.
