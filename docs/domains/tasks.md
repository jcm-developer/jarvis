# Tasks and alerts

## Purpose

Things to do and things to be told. "Comprar pan", "pagar el IBI antes del viernes",
"recuérdame a las nueve que saque la basura", "la pastilla todos los días a las nueve". One table,
five tools, plus the snooze buttons on alerts.

## Key files

| File | Role |
|---|---|
| `src/tools/tasks.ts` | `create_task`, `list_tasks`, `update_task`, `complete_task`, `delete_task`; duplicate check; `rollForward` |
| `src/tools/guardrails.ts` | Date and title corrections ([dates.md](dates.md)) |
| `src/lib/recurrence.ts` | Frequency vocabulary and `nextOccurrence` |
| `src/tools/snooze.ts` | Snooze buttons: `zz:` callback, `applySnooze` |
| `src/cron/reminders.ts` | Sends the alerts ([cron.md](cron.md)) |

## Data

`tasks` ([database.md](../database.md)): `title`, `notes`, `kind`, `due_at`, `remind_at`,
`priority` (1 high, 2 default, 3 low), `status`, `completed_at`, `reminded_at`, `recurrence`.

## A task waits; an alert is spent

`kind` does not decide where a row lives, it decides **when it dies**:

| | Announced | Afterwards | Shows up in |
|---|---|---|---|
| `task` | at `remind_at`, or 1 h before `due_at` | open until completed | pending list, briefing, `what_now` |
| `reminder` | at `remind_at` (mandatory) | closed on the spot (unless it repeats) | nowhere, and that is the point |

The bug that forced it: an alert was a task with a `remind_at`; after going out it stayed pending
for ever and the pending list became a graveyard competing for the briefing's slots.

**One table, not two** ([decisions.md](../decisions.md) D10): a `reminders` table would duplicate
the cron queries, the guardrails and the tools, and give the model two near-identical tool sets to
confuse. **And not the calendar**: an errand there counts as busy time and breaks free slots.

What follows:

- `kind` defaults to `task`. Wrong that way leaves an extra row in a list; wrong the other way makes
  something vanish on its own.
- `list_tasks` returns tasks unless `kind: 'reminder'` is asked for (otherwise a pending alert has
  no reachable id).
- An alert with no time is rejected; an alert whose time the model put in `due_at` is moved to
  `remind_at` (from `due_at` it would go out an hour early).
- **No duplicate control between alerts**: the 09:00 pill and the 21:00 pill are two alerts.
- **A spent alert is not reopened by the model**: the prompt asks for a new one, because writing a
  date on a closed row without reopening it is an alert that never arrives. The snooze button does
  reopen it, safely, in one patch (below).
- The briefing and `what_now` only read `kind = 'task'`.

## Tools

| Tool | Notable parameters and behaviour |
|---|---|
| `create_task` | `title`, `notes`, `kind` (task/reminder), `due_at` / `due_in_minutes`, `remind_at` / `remind_in_minutes`, `priority` 1-3, `repeat`, `force`. Cleans "Recordar X" titles. Rejects a task whose words repeat a pending one (scans 50, words of 4+ letters) and returns the existing id; `force: true` when they really are two things. `repeat` needs a date |
| `list_tasks` | `status`, `kind`, `due_before`, `query` (loose, comma-separated alternatives), `period`, `limit` (20, max 100). With `status: done`, `period` filters `completed_at`. Shows `last_done` on a repeating row |
| `update_task` | Any field plus `status`. A date change resets `reminded_at` (otherwise a postponed, already-announced task would never alert again). It does not reopen a spent alert, and `status: done` does not roll a repetition |
| `complete_task` | Marks done, or rolls a repeating task forward and says when the next one is |
| `delete_task` | Confirms first; for a repeating row the question says it deletes every occurrence |

Rejecting a duplicate is `{ok: false, error}` naming the id to update, so the model corrects
itself on the next iteration.

## Repetition (phase 16)

`recurrence` holds one of `diario`, `laborables`, `semanal`, `mensual`, `anual`, and **the row rolls
forward** instead of being copied ([decisions.md](../decisions.md) D11): one patch cannot
half-happen, and the table does not grow by 365 rows a year. The per-occurrence record is in
`tool_call_logs`; the last time is stamped in `completed_at` (shown as `last_done`).

| | Who moves it | What it writes |
|---|---|---|
| A repeating **task** | `complete_task` | next `due_at` and `remind_at`, `reminded_at` null |
| A repeating **alert** | the cron, when it announces it | next `remind_at`, `reminded_at` null, still pending |

The new date and the null `reminded_at` always travel in the **same** patch: the cron only reads
rows with `reminded_at` null, so split in two the alert either never returns or returns every tick.

The arithmetic is `src/lib/recurrence.ts`, on **local dates**, never milliseconds: a daily 09:00
plus 24 h is 08:00 after a clock change. Day 31 in a 30-day month clamps to the 30th; 29 February
yearly becomes the 28th; `laborables` skips weekends. It advances from the stored date and repeats
until past `now`, so an alert three days behind returns at its own hour. A frequency that cannot be
advanced closes the row and logs why (the alternative is the same alert every tick).

The same five words are used for calendar events; the phrases live in `src/lib/recurrence.ts` so
the two lists cannot drift. To skip one occurrence, move its date with `update_task`.

## Snooze buttons (phase 15)

"Pospónlo diez minutos" was the most common reply to an alert and the most expensive one (a model
call to move a date). Alerts that announce **one** task carry three buttons: `+10 min`, `+1 h`,
`Mañana`.

- **No KV write**: `callback_data` is `zz:<taskId>:<10|60|d>`, 42 of Telegram's 64 bytes.
- **It reopens the row in one patch** (`remind_at`, `reminded_at` null, `status` pending,
  `completed_at` null), which is why a double tap is harmless and why the button may reopen a spent
  alert when the model may not.
- **"Mañana" keeps the alert's hour** (computed with `zonedInstant`, not +1,440 minutes).
- A closed **task** is not resurrected by an old button; a spent **alert** is. Told apart by `kind`.
- Every press is logged to `tool_call_logs` as tool `snooze`, because the weekly review counts
  postponements ([cron.md](cron.md)).

## Gotchas

- **Snoozing a repeating row drifts the series.** `+10 min` on a daily 09:00 alert overwrites
  `remind_at`, and the next roll forward starts from 09:10, for ever; "Mañana" on a weekly one moves
  its weekday. Not fixed yet.
- Several things in one message work: the loop runs every tool call of a response, and the prompt
  asks for it ("recuérdame llamar al banco, comprar pan y revisar el podcast" creates three).

## Related

[dates.md](dates.md), [cron.md](cron.md), [agenda.md](agenda.md), [past.md](past.md).
