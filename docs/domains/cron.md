# The cron: being proactive

## Purpose

Jarvis writes first: alerts for tasks falling due, a heads-up before appointments, a daily
briefing, a weekly review, and the results of deferred jobs. All of it runs from one Cron Trigger.

## Key files

| File | Role |
|---|---|
| `src/index.ts` (`scheduled`) | Awaits `runScheduled` with `Deadline.in(CRON_BUDGET_MS)` (25 s) |
| `src/cron/index.ts` | `runScheduled`: targets, per-user loop, the order of the jobs, the `cron_run` log |
| `src/cron/reminders.ts` | `sendDueReminders`, `markAnnounced`, alert wording, snooze keyboard |
| `src/cron/event-alerts.ts` | `sendEventAlerts`: heads-up before timed appointments |
| `src/cron/briefing.ts` | `sendBriefingIfDue`: the day's appointments and tasks |
| `src/cron/review.ts` | `sendWeeklyReviewIfDue`: closed, open and postponed |
| `src/cron/jobs.ts` | `runDueJobs` ([jobs.md](jobs.md)) |
| `src/db/identity.ts` (`listCronTargets`) | Users joined with conversations, filtered by the whitelist |

## The tick

`*/5 * * * *` in UTC ([decisions.md](../decisions.md) D8: hourly sent a 12:10 alert at 13:00).
The handler **awaits** its work instead of using `waitUntil()`: there is no response to return, so
the webhook's margin does not apply, but it still carries a 25 s budget so one hung call cannot
leave the briefing half done.

**The whitelist is checked again here.** It is the only path with no Telegram update to validate;
without the check a removed user would keep receiving messages.

Per target (the loop stops when less than `MIN_ROOM_MS`, 6 s, is left), in this order, each in
its own `try` so one failure does not cost the others:

1. **Reminders** (`sendDueReminders`)
2. **Appointment heads-up** (`sendEventAlerts`): time-critical to the minute, so it does not
   queue behind the briefing's calendar read.
3. **Briefing** (`sendBriefingIfDue`)
4. **Weekly review** (`sendWeeklyReviewIfDue`)
5. **Deferred jobs** (`runDueJobs`): last, because nobody is waiting on them.

Each tick logs one `cron_run` line: `targets`, `reminded_tasks`, `events_announced`,
`briefings_sent`, `reviews_sent`, `jobs_done`, `failures`, `duration_ms`, `budget_left_ms`.

Every message is **composed in code**, without the model ([decisions.md](../decisions.md) D7):
zero tokens, nothing invented. Job summaries are the one exception. Every proactive message is
saved to the history as an assistant row, so replies to it have a referent.

Because they land in the history as Jarvis's own turns, they are **written as sentences, not as
forms** (`src/lib/prose.ts`, [decisions.md](../decisions.md) D18): a briefing laid out as
"Agenda:" / "Vencidas:" taught the model to answer like a report. `sentenceOrList` keeps up to
three items inside a sentence and falls back to a dash list beyond that.

## Reminders

Two classes of alert, two parallel queries (disjoint sets, merged and de-duplicated by id anyway):

| Class | Field | Goes out | Why |
|---|---|---|---|
| At the requested time | `remind_at` | within 5 min of it | "Remind me at 12:10" has to arrive at 12:10 |
| Before a deadline | `due_at`, no `remind_at` | 1 h before | Warning at the deadline leaves no room |

- Only `pending` rows with `reminded_at` null. Capped at 10 per run so a backlog is not an
  avalanche.
- **Marked after sending, never before**: if the send fails, the next tick retries.
- `markAnnounced` writes up to three patches: recurring alerts roll forward (next `remind_at`,
  `reminded_at` null, still pending), spent alerts close (`done`), tasks get `reminded_at`. How
  `kind` and recurrence decide this is in [tasks.md](tasks.md).
- **Snooze buttons only when the message announces exactly one task** ([tasks.md](tasks.md)).

### What the alerts sound like

The first version read like a system alarm (`Recordatorio: "X" venció a las 13:25`). Now:

```
Acuérdate de llamar a David a las 18:00.
Se te ha pasado pagar la luz, era ayer a las 09:00.
```

- The time is stated only when it adds something: not when the alert is for now, not when the
  title already carries it.
- Days are named ("ayer", "mañana", "el 20 de agosto a las 09:00").
- An alert at its requested time is not a breach; "se te ha pasado" is for what slipped a while
  ago.
- The opening phrase varies between tasks, picked by id (`OPENERS`), so the same alert repeated
  reads the same.

A task due within the briefing's hour appears in both messages, on purpose: planning the day and
flagging the imminent are different things.

## Appointment heads-up (phase 14)

Google already notifies, but wherever the calendar app is; this one arrives where the tasks and
the conversation are, so "muévela una hora" right after it works.

- **The read is the notice, not the day**: `EVENT_ALERT_MINUTES` (15, range 0-120, 0 disables)
  sets both the notice and the window read (`now` to `now + lead`), so the tick reads 15 minutes
  of calendar, not four hours. Capped at 6 s and 10 events; skipped below 3 s of budget.
- **KV marker `event_alert:<userId>:<eventId>:<startAt>`** (6 h TTL), written only after sending.
  The start instant is in the key because moving an appointment keeps its id; a moved appointment
  is something new to warn about.
- **What has already started is not announced**: a warning then is a reproach.
- **The window's edge belongs to the next tick** (`timeMax` is exclusive), so with a 15-minute
  notice the alert lands between 15 and 10 minutes before.
- The prompt has two versions of the rule about appointment reminders, depending on whether the
  heads-up is on. Neither lets the model promise a per-appointment notice: "warn me an hour before
  this one" is a separate `reminder`.

## Daily briefing (phases 5 and 12)

At the user's **local** `BRIEFING_HOUR` (8), computed with `Intl` on every tick
(`src/lib/localtime.ts`): a fixed UTC cron would be off by an hour half the year.

- **Once a day**: KV marker `briefing:<userId>:<localDate>` (48 h TTL), written after sending.
- **A 3-hour window**: with 8 it goes out on the 8, 9 or 10 o'clock tick, so a missed tick is
  recovered and a "good morning" never lands at midnight.
- **Contents**: today's and tomorrow's birthdays from the people register, first
  ([people.md](people.md)); one weather sentence when `WEATHER_LATITUDE` and `WEATHER_LONGITUDE`
  are set ("Día nublado, de 9 a 17 grados, con un 70 % de probabilidad de lluvia.", rain only
  from 30 %); the day's timed appointments, all-day ones in their own list, overdue
  tasks, tasks due today with their time, high-priority tasks with no date. Undated, unprioritised tasks stay
  out: this is the day, not the inventory. Only `kind = 'task'` (alerts arrive by themselves).
  Up to 25 tasks and 20 events.
- **The whole local day, not from `now`**: a briefing sent at 10 still names the 09:00 meeting.
- **A private appointment is "una cita privada"**: the shared permission returns no title and
  nothing here may invent one.
- **The weather is read last of all and costs only its line**: Open-Meteo, keyless, capped at
  3 s and skipped below 1.5 s of budget; off, slow or failing, the briefing goes out without it
  (`briefing_weather_skipped`, `briefing_weather_failed`). The sentence is composed in code
  (`src/lib/forecast.ts`), never by the model.
- **Google is read before the weather and its failure costs only its section** (cap 6 s, skipped below 3 s):
  the briefing goes out with the tasks and a line saying the calendar could not be read. This
  includes a deployment with no calendar configured, which gets that line every day.

```
Buenos días. Hoy es jueves, 20 de agosto.

En el calendario: Dentista a las 9:30 y una cita privada a las 13:00.

Todo el día: Cumpleaños de Ana.

Para hoy: llamar a David a las 12:00 (urgente).

Se te quedó atrás: pagar el seguro (del 18 de agosto).
```

Appointment titles follow a colon and keep their case (a name like "David" must not be
lowercased); task titles are verb phrases and are lowercased inside the sentence.

## Weekly review (phase 13)

`REVIEW_DAY` (0 = Sunday) at `REVIEW_HOUR` (19), local, within a 4-hour window; KV marker
`review:<userId>:<localDate>` (7 days). Both are vars so the job can be tried on a Tuesday: a
weekly message debugged once a week never gets debugged.

It says what got closed, what is still open, and **what you have been putting off**, which is
the line that matters and the reason the phase exists.

- **It reads `tool_call_logs`**, the first thing that does. `tasks.updated_at` cannot tell moving
  a date from fixing a title; the logs have the arguments. No new column, no extra write.
- **What counts as a postponement**: a `snooze` press (always), or a successful `update_task`
  whose arguments carry a date (`due_at`, `remind_at` or their minute variants). Renames,
  priorities and notes do not; counting them would make the message unbelievable.
- **The snooze button logs itself** as tool `snooze` (`applySnooze`), because it never goes through
  the agent and is the most used way of postponing.
- **Two windows**: closed and open over the last 7 local days; postponements over 28 days. A task
  is named after two postponements, only while still pending.
- Closed titles come from `complete_task` log rows, not from `tasks`: a recurring task never
  closes, it moves.
- Caps: 5 closed, 3 overdue, 5 postponed shown (the rest as "y N más"); 200 log rows and 100
  pending tasks read.
- Worded as sentences like the briefing: "Has cerrado 2: pagar la luz y llamar al banco.",
  "Te quedan 3 pendientes, y una va con retraso: ...", "Y una que llevas aplazando: renovar el
  DNI (3 veces desde el 10 de octubre)." A week with nothing closed is still said plainly.

## Invariants

- Each job has its own `try`; one failure never silences the others.
- Markers are written after the send, so a failed send is retried next tick.
- KV writes from the cron are bounded per day (one briefing, one review, one per appointment
  announced, the Google token about every 55 min); none per tick.

## Gotchas

- Testing locally: `npx wrangler dev --test-scheduled`, then
  `curl.exe "http://localhost:8787/__scheduled?cron=*/5+*+*+*+*"`. To repeat a briefing, review or
  heads-up, delete its KV marker ([operations.md](../operations.md)).
- With the heads-up on, the calendar is read on every tick (288 reads a day), which also keeps the
  Google token refreshing about every 55 min.

## Related

[tasks.md](tasks.md), [calendar.md](calendar.md), [jobs.md](jobs.md),
[dates.md](dates.md) (local time), [operations.md](../operations.md) (KV keys, budgets).
