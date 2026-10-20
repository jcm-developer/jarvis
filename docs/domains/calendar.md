# Calendar

## Purpose

Appointments on Google Calendar from the chat (phases 6-7): create, find, move and delete. The
boundary with tasks is whether the thing takes a slot at a specific time (the dentist on Thursday at
ten) or is something to do whenever possible (buy bread); when unsure the model asks. The prompt
asks it to search both places before saying something does not exist.

Phase 6 was write-only and lasted one message: the first real conversation asked to delete and then
move an appointment, which could only be done from the phone.

## Key files

| File | Role |
|---|---|
| `src/tools/calendar.ts` | `create_event`, `list_events`, `update_event`, `delete_event`; categories, RRULE, scope, overlap check, name search, `busyIntervals` |
| `src/calendar/google.ts` | REST client (create, list, get, update, delete), Spanish error explanations |
| `src/calendar/google-auth.ts` | Service-account JWT, token exchange, KV token cache, PEM parsing |
| `src/calendar/index.ts` | `createCalendarClient`; rejects a missing or `primary` calendar id |
| `src/lib/text-match.ts` | Loose name matching ([past.md](past.md)) |

## Tools

| Tool | Parameters |
|---|---|
| `create_event` | `title`, `start_at` / `start_in_minutes`, `duration_minutes` (5-1,440, default 60) or `end_at`, `all_day` + `end_date` (last day **included**, span up to 90 days), `location`, `description`, `category`, `repeats` |
| `list_events` | `day` + `days` (1-366), or `period`, `query` (comma-separated alternatives), `limit` (20, max 50). Returns ids |
| `update_event` | `event_id`, `title`, `start_at` / `start_in_minutes`, `duration_minutes` / `end_at`, `location`, `description`, `category`, `scope` |
| `delete_event` | `event_id`, `scope`. Confirms first, reading the event's title for the question |

## Authentication: a service account

User OAuth was ruled out: a Google Cloud app in *Testing* issues refresh tokens that expire after
seven days, and publishing with the Calendar scope needs verification ([decisions.md](../decisions.md)
D9). The price is signing an RS256 JWT with WebCrypto and exchanging it for a token.

- **Scope `calendar.events`**, not `calendar`: events, not calendar administration. The service
  account has **no** IAM role, so the key grants nothing else.
- **The token is cached in KV for 55 minutes** (`google:access_token`), not 60: a token fresh from
  the cache must outlive the request it is about to make. Auth (5 s) and the request share one
  timeout.
- **The `private_key` arrives on one line with literal `\n`**; the parser also accepts real
  newlines and stray quotes. A slip shows up as a `401 invalid_grant` that explains nothing.

Plan B is iCloud CalDAV (app password, Basic auth), at the price of `PROPFIND` discovery and
hand-written iCalendar (CRLF, 75-octet folding, `DTSTART;TZID`, escaping), which fails silently.
Google Tasks was rejected: no service accounts.

## Modifying without breaking what was not asked for

- **Only the fields that change travel** in the `PATCH`. A full object would blank the
  description, location or guests set from the phone. `undefined` means "do not touch",
  `null` means "clear".
- **Moving an appointment reads its duration first** (a `GET` then the `PATCH`, each asking the
  `Deadline`): "move it to Friday" is the same appointment, same length.
- **Listing uses `singleEvents=true`**: series expand into occurrences and each id is that
  occurrence's. The result carries a note when an event belongs to a series.

### Several days

"Del 23 al 26" is a four-day all-day event, and Google's end date is **exclusive** (23 → 27). The
model sends the last day included; the handler adds one and subtracts it again when replying, so
the user never hears "until the 27th". Moving such an event keeps its span.

### Categories: the model picks the kind, the code picks the colour

`category` from a closed list maps to a Google `colorId` (`CATEGORY_COLORS`): viaje 3, trabajo 7,
estudios 6, personal 10, salud 11, social 5. A model sending raw colour numbers would give trips a
different colour every week. An unknown category creates the event without colour; colours set by
hand in the app are not translated back (they mean nothing here).

### Recurrence and scope

`repeats` takes the shared vocabulary (`anual`, `mensual`, `semanal`, `diario`, `laborables`) and
the code writes the RRULE (`RECURRENCE_RULES`; `laborables` is `WEEKLY;BYDAY=MO,TU,WE,TH,FR`). A
badly written RRULE **is accepted by the API** and repeats a birthday on the wrong day for twenty
years.

Because listed ids belong to occurrences, `update_event` and `delete_event` take `scope`:

| `scope` | Acts on |
|---|---|
| `esta` (default) | That occurrence only |
| `serie` | Every occurrence, via the event's `recurringEventId` |

The default is the least destructive one, and **the scope is in the confirmation text**: between
skipping a birthday and deleting it forever there is no way back.

**Rescheduling a whole series is refused.** Re-anchoring a fixed-days rule onto a Saturday makes a
week of appointments vanish with no error. A single occurrence can be moved; a series can have its
title, location or category changed. The tool says so and the prompt lists it as a limit.

## Searching by name

"¿Cuándo fui al peluquero?" once failed twice before it found "Peluquería". Three fixes:

- **A `query` with no `day` covers a year back and half a year ahead** (`SEARCH_BACK_DAYS`,
  `SEARCH_AHEAD_DAYS`); with neither, it lists the coming 7 days.
- **Matching is ours, not Google's `q`** (which wants whole words): the tool fetches the range (up
  to `SEARCH_FETCH_LIMIT` 1,000 events, `fields` trimmed so descriptions do not eat the CPU) and
  matches title and location with `src/lib/text-match.ts`. When more than `limit` match it keeps the
  ones closest to now.
- **An empty result is not proof.** It carries the range and words searched and a note saying so.

Phase 31 added named periods, the wide retry and `last`/`next`/`pattern`: see [past.md](past.md).

## Limits code does not fix

- **Guests cannot be invited**: that needs domain-wide delegation (Google Workspace).
- **Per-appointment reminders are the calendar app's.** The cron sends one fixed heads-up before
  every appointment ([cron.md](cron.md)); "warn me an hour before this one" is a separate alert.
- **Private events arrive with no title** under the shared permission: they can be moved and
  deleted but not identified, and are returned flagged as private. Raising the permission to "see
  all event details" fixes it at the price of read access to everything.
- Calendar tools have no `available`: without `GOOGLE_CALENDAR_ID` they are offered and fail with a
  "not configured" error at call time.

## Shared with tasks

The date guardrails apply here too (`honourUserInstant`, the single-field variant;
[dates.md](dates.md)), except on all-day events. `ToolContext` gained `env` and `deadline` with this
domain, the first tool talking to an outside service; below 3 s (`MIN_CALENDAR_MS`) a write is not
attempted, because a write Cloudflare cancels halfway leaves nobody knowing if it happened.

## Related

[agenda.md](agenda.md), [cron.md](cron.md), [past.md](past.md),
[setup.md](../setup.md#google-calendar-phases-6-7), [operations.md](../operations.md#calendar-errors).
