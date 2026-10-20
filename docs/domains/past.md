# Asking about the past

## Purpose

Phase 31: "¿cuándo fui al peluquero por última vez?", "¿cada cuánto voy al dentista?", "¿qué tuve la
semana pasada?", "¿cuándo pagué la luz?", "¿qué te dije del piso?". It generalises what the
hairdresser failure in [calendar.md](calendar.md) taught: every domain had the same three weaknesses.

## Key files

| File | Role |
|---|---|
| `src/lib/text-match.ts` | `normalize`, `parseQuery`, `matchesQuery`, `EMPTY_SEARCH_NOTE`, `MAX_SEARCHED_ROWS` |
| `src/lib/periods.ts` | Named periods, `relativeDays` ("hace 4 semanas") |
| `src/tools/calendar.ts` | Wide retry, `last`/`next`/`pattern` |
| `src/tools/history.ts` | `search_history` |
| `src/tools/tasks.ts`, `memory.ts`, `books.ts`, `projects.ts` | Their `query` parameters |

## Loose matching

Searches used to want the exact word (`ilike *<whole phrase>*`, accents included). Now every domain
(calendar, tasks, memories, books, projects, history) uses `src/lib/text-match.ts`:

- Accent- and case-insensitive; the query may hold alternatives separated by commas, so the model
  tries synonyms in one call instead of spending a round per word. Stopwords (including "cita",
  "evento") are ignored; a query made only of stopwords is rejected.
- Two words match when: under 4 letters, only exactly; one is a prefix of the other (the shorter has
  4+ letters: "cumple" finds "cumpleaños"); or they share a root of at least 5 letters
  (`MIN_ROOT`) and the shorter differs by at most 3 at the end (`MAX_ENDING`). "Peluquero" finds
  "Peluquería"; "Marta" does not find "martes". A false positive costs nothing, the model reads the
  titles; a miss is what started this.
- Small tables are read whole, up to `MAX_SEARCHED_ROWS` (300), and matched in the Worker.

## Named periods

The model sends `period` (`mes_pasado`, `esta_semana`, `2026-03`...) and the code resolves local
days ([dates.md](dates.md#named-periods)). "El mes pasado" on 24 September once became "the month
before August".

## Answers that are arithmetic

`list_events` computes over **every** match, before the `limit` cut (busy names would lose exactly
the last and next times to it):

- `last` and `next`, each with "hace 4 semanas" / "dentro de 3 días".
- `pattern` and `due_around` only when at least 3 past occurrences (`MIN_TIMES_FOR_PATTERN`) sit
  within 40% of their average gap (`PATTERN_TOLERANCE`) and that gap is at least a day; `due_around`
  only when nothing is already scheduled. An irregular list gets no pattern: "sueles ir cada cinco
  semanas" on bad evidence is invented data.

Tasks: a repeating task rolls forward instead of closing, so `rollForward` stamps `completed_at`
and `list_tasks` shows it as `last_done`. `list_tasks` with `status: done` and a `period` searches
by completion date. The complete count still lives in `tool_call_logs`.

## What the tools do instead of the model

- **An empty dated search retries over the wide window** (a year back, half a year ahead) inside the
  same handler, when `WIDEN_MIN_ROOM_MS` (15 s) is left. When the thing exists but not on the named
  dates, the dates are the likelier mistake, and leaving the retry to the model cost a round it
  often did not spend.
- **Every empty search carries `EMPTY_SEARCH_NOTE`**: no result is not proof, try other words, and
  say what was searched.

## `search_history`

The model sees only the last `HISTORY_WINDOW` rows. `search_history(query, period)` reads `messages`
(user and assistant rows only; tool rows are JSON the next assistant turn already put into words)
within the period or the last 180 days, up to 400 rows, and returns up to 8 matches, newest first,
each cut to 280 characters and labelled with who said it. No new storage. `/reset` still deletes for
real, so what he asked to forget does not come back through here.

## Cost

A search reads more than it returns: up to 1,000 events (fields trimmed), 300 rows, or 400 messages,
all parsed inside the 10 ms CPU limit. `list_events` and `search_history` say when they hit their
cap; the 300-row table searches currently do not.

## Related

[calendar.md](calendar.md), [tasks.md](tasks.md), [memory.md](memory.md), [dates.md](dates.md).
