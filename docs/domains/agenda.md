# Agenda: gaps, overlaps and what to do now

## Purpose

Phases 8 and 9: `find_free_slots`, `what_now` and the overlap warning on `create_event`. One premise,
the project's oldest: **the model asks, the code computes.** A free gap is hour arithmetic, and an
LLM gets it wrong **without raising any error**: an invented gap sounds exactly as confident and is
caught when the user shows up to a taken slot. The prompt forbids the model from working gaps out.

## Key files

| File | Role |
|---|---|
| `src/lib/slots.ts` | `overlaps`, `mergeIntervals`, `freeGaps` on epoch milliseconds, no dependencies |
| `src/tools/agenda.ts` | `find_free_slots`, `what_now` |
| `src/tools/calendar.ts` | Overlap check in `create_event`, `busyIntervals` |

## Interval arithmetic

Time zones are resolved before reaching `slots.ts` (in `src/lib/localtime.ts`): mixing both is what
puts a gap an hour off on clock-change days.

- **Touching is not overlapping.** 10:00-11:00 and 11:00-12:00 are back to back, so `overlaps` is
  strict. Google returns events ending exactly at the window start as "in range"; without strict
  comparison every appointment would warn about the previous one.
- **Touching blocks do merge** when subtracting busy time: two back-to-back meetings are one busy
  block, not two with a zero-minute gap between them.
- Busy time is clipped to the window before subtracting.

## `find_free_slots`

Parameters: `day`, `days` (1-14), `minutes` (5-720, default 30), `from_hour` (0-23), `to_hour`
(1-24, 24 = next midnight).

- **The day window** `DAY_START_HOUR`-`DAY_END_HOUR` (9-21): without it, "free from 03:00 to 07:00"
  is correct and useless. It is config, not a memory: the user's decision must not depend on `recall`.
  "Until 24" is asked as the next midnight, not 23:59. `from_hour`/`to_hour` narrow it for "what
  afternoons am I free?"; naming a range is fine, doing the arithmetic is not.
- **All-day events do not take time** (a birthday does not block a meeting at eleven).
  **Private appointments do** (the slot is busy even without a title).
- **Gaps already past are not gaps**: today starts from now, rounded up to five minutes.
- One read covers the whole range, capped at 100 events (`BUSY_EVENT_LIMIT`). If the cap is hit the
  result says so, so the model does not claim it checked everything.

## The overlap warning

`create_event` says when the new appointment runs into another one.

- **It warns, it does not block**: double-booking is often deliberate. The warning travels inside
  an `{ok: true}`; an error would send the model hunting for another hour.
- **It runs after the write, not before**: the appointment gets the full budget, and the worst case
  is losing the warning. It only runs with room for the lookup **and** the reply
  (`CONFLICT_MIN_ROOM_MS` = 5 s + 5 s); the first version only reserved the lookup and a test caught
  the warning being paid for with silence.
- The new event shows up in its own search, so it is filtered out by id **and by series id** (a
  recurring event comes back with the occurrence's id).
- A failure in the check never becomes a `create_event` error: the appointment exists.

`update_event` does **not** warn: it already spends a `GET` and a `PATCH`, and a third call does not
fit. "Move it to Friday at 14:00" can land on something taken without a word. Known, left on purpose.

## `what_now`

Crosses the clock, the calendar and the tasks: minutes until the next appointment, what is in
progress, all-day entries as context, and up to 3 tasks worth doing (`MAX_SUGGESTIONS`, from the
first 25 pending).

- Which tasks: overdue, due today, and undated priority 1. Anything else is the inventory, not the
  moment. When more qualify, the count travels in a note so the model does not list them all.
- **"It fits" is never asserted**: tasks carry no duration, so the result tells the model to give the
  free time and the options without claiming it measured anything. A duration field would go stale.
- **If the calendar cannot be read, the tasks still arrive** with a note: losing the useful half over
  a Google 500 is a bad trade.

## Testing

`slots.ts` and both tools were exercised from `.mjs` scripts with a fake calendar and a `Db` double
(26 + 26 cases): events from yesterday, into tomorrow, contained, gaps exactly at the minimum, a
failing calendar, an exhausted budget, an inverted window, the day already past, October's clock
change ([operations.md](../operations.md#testing)).

## Related

[calendar.md](calendar.md), [tasks.md](tasks.md), [roadmap.md](../roadmap.md) (phase 28 adds a
weekly routine to the gap search).
