# Deferred jobs

## Purpose

Some work does not fit inside a message's 27 s, whatever the tuning: downloading a page is
seconds of somebody else's latency on top of three model rounds. Phase 17 is a table of things
the assistant owes the user, written while answering "te lo cuento en un rato" and settled by a
later cron tick ([decisions.md](../decisions.md) D13).

Today it has one kind, `read_url` ([search.md](search.md)). The point is that anything blocked on
latency can now live here.

## Key files

| File | Role |
|---|---|
| `src/db/jobs.ts` | Queue operations: enqueue, `claimJob`, `recoverStaleJobs`, `finishJob`, `failJob`, `killJob` |
| `src/cron/jobs.ts` | `runDueJobs`, `runReadUrl` (read, summarise, send), `reportFailure` |
| `src/tools/search.ts` (`readUrl`) | The tool that enqueues |

## Data

`jobs` ([database.md](../database.md)): `kind`, `payload` (for `read_url`: `{url, question}`,
url up to 2,000 chars, question up to 300), `state` pending/running/done/dead, `attempts`,
`run_after`, `started_at`, `last_error`.

## Flow

1. `read_url` validates the URL (http/https only, no local or private hosts) and inserts a pending
   row. The tool returns "queued": the model never sees the page.
2. Each tick, last in the order ([cron.md](cron.md)), `runDueJobs` runs if at least `MIN_ROOM_MS`
   (14 s) is left: it sweeps stale rows, then claims and runs up to `MAX_PER_TICK` (2) jobs, one at
   a time, re-checking the room before each claim.
3. `runReadUrl`: Jina reads the page (`MAX_READ_MS` 10 s, cut to `MAX_PAGE_BYTES` 16,000), the
   model summarises it **without tools** (`MAX_SUMMARY_MS` 9 s; told when the text was truncated),
   and the message goes out ("Ya he leído <title>.", summary, url). It is saved to the history and
   logged as `job_read_url`.

## Invariants

- **Claiming without a transaction.** PostgREST cannot open one, but a conditional
  `PATCH /jobs?id=eq.<id>&state=eq.pending` is atomic per row. The `state=eq.pending` in the filter
  is the mechanism: the winner gets its row back, the loser an empty array.
- **The attempt is counted when the job is claimed, not when it fails.** The failure that matters
  is `waitUntil()` or the tick being cancelled mid-fetch: no exception, nothing written. Counting
  on failure would retry a reliably hanging URL for ever with the counter at zero.
- **Stale rows are swept.** A row `running` for more than `STALE_MS` (15 min) goes back to pending,
  or to `dead` if it already used its `MAX_ATTEMPTS` (3). The cutoff is generous: reclaiming a job
  that is still running fetches the page twice.
- **Backoff grows with the attempt**: `run_after = now + attempts × 10 min`. A site that is down or
  rate-limiting is not hammered on the next tick.
- **Permanent errors die on the spot** (`killJob`): auth, not found, a payload with no url.
  Upstream and blocked errors, and any non-reader error (LLM timeouts included), are retried.
- **The user hears about a failure only when the job is dead** ("No he podido leer <url>: ..."),
  never per retry.
- **No KV writes.** State lives in Supabase.

## Gotchas

- **A job killed by the sweep is silent**: `recoverStaleJobs` marks it dead without calling
  `reportFailure`, so the promised summary never arrives and nobody is told. Only failures seen by
  `runDueJobs` notify.
- Once claimed, a model timeout spends the attempt (it is retryable, with backoff); the "stays
  pending if it does not fit" rule only applies before the claim.
- `ReaderError('too_large')` is defined but never thrown.

## Related

[search.md](search.md), [cron.md](cron.md), [database.md](../database.md).
