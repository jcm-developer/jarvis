# Dates and guardrails

## Purpose

**The model does not compute dates.** That is not a theoretical precaution: `gpt-4o-mini` dated an
"in 5 minutes" task to the following day (right time, day copied from another task in the
history) and the alert waited 24 hours. This doc owns every mechanism that keeps dates right, and
the broader rule behind them: what the system cannot afford is enforced in code
([decisions.md](../decisions.md) D6).

## Key files

| File | Role |
|---|---|
| `src/tools/guardrails.ts` | `honourUserDeadlines` (tasks), `honourUserInstant` (events), `correctDay`, `resolveOffset`, `cleanTitle` |
| `src/lib/relative-time.ts` | `parseRelativeMinutes`, `mentionsAnotherDay` |
| `src/lib/localtime.ts` | Local time with `Intl` (clock changes, 23 h and 25 h days), Spanish formatting |
| `src/lib/periods.ts` | Named periods resolved to local days |
| `src/prompts/system.ts` | The temporal context injected at the end of the prompt |

## The four measures

In reverse order of when they were tried:

1. **What the user said wins, and the handler applies it.** Both cases are covered because the
   model fails at both:
   - **Delays**: `parseRelativeMinutes` reads "en 5 minutos", "dentro de media hora", "en un par de
     horas" (needs a delay marker; minutes and hours; fixed phrases for half hour, quarter, hour and
     a half, a couple) and sets the date from the Worker's clock.
   - **Explicit times with no day**: "a las 13:14" means today. The model's hour is kept (it gets
     that right) and the day is swapped, rolling to tomorrow if the hour has passed. If the message
     **does** mention another day (`mentionsAnotherDay`: weekdays, "el 25 de agosto", "pásalo al 3
     de septiembre", dd/mm, ISO, "en N días", "fin de semana", "la semana que viene"...), nothing is
     touched.

   Correction only happens past a 10-minute deviation (`DRIFT_TOLERANCE_MS`) and never without
   user text: on a confirmation button there is nothing to interpret, so a photo caption travels
   with the pending action to keep feeding this ([inputs.md](inputs.md)).
2. **Relative delays as parameters**: `due_in_minutes`, `remind_in_minutes`, `start_in_minutes`
   (capped at a year). When the model uses them there is no calendar arithmetic left to get wrong.
3. **Anchors in the prompt**: the Spanish date, the instant in ISO 8601 with offset, and today's
   and tomorrow's dates on their own, at the end of the prompt.
4. **Make it state the date it stored**: the reply repeats the date as the tool returned it, so the
   user catches a mistake on the spot. The same rule extends to anything that is a snapshot: search
   results and prices carry the moment they were read.

There is no `get_current_time` tool: it would spend an iteration on a value already in the prompt.

## Guardrails table

| Guardrail | What it prevents |
|---|---|
| The message's delay overrides the model's date | Alerts dated tomorrow |
| With no day in the message, the model's hour is moved to today | The same, with an explicit hour |
| `cleanTitle` strips "Recordar X", "Avisarme de X" (tasks and events) | Tasks named after their own alert |
| `create_task` rejects a task repeating a pending one and returns its id | Duplicate rows |
| All-day events skip the day correction | An "all day on the 25th" landing today: with no hour, the corrector's premise does not exist |
| `update_event` sends only the fields that change | Wiping location or notes set from the phone |
| Moving an event without a duration keeps the one it had | "Move it to Friday" changing its length |
| `create_event` checks overlaps after writing, only with budget to spare | An appointment unwritten because a courtesy lookup ate the time |
| Free gaps and overlaps computed in `src/lib/slots.ts` | Invented gaps, which raise no error |
| Named periods resolved by `src/lib/periods.ts` | "El mes pasado" computed wrong |
| From a photo, every write waits for one confirmation | Five rows dated off a poster nobody read |

## Local time

The cron fires in UTC and Spain changes clocks twice a year, so local hours, day starts and ends
always come from `Intl` (`src/lib/localtime.ts`), never from a fixed offset. Bare `YYYY-MM-DD` dates
(all-day events) are added in UTC: a date is not an instant, and dragging the zone in is what makes
a trip start a day early. Ambiguities like "el martes" resolve against the user's zone.

## Named periods

`period` on `list_tasks`, `list_events`, `search_history`: `hoy`, `ayer`, `manana`, `esta_semana`,
`semana_pasada`, `semana_que_viene`, `este_mes`, `mes_pasado`, `mes_que_viene`, `este_ano`,
`ano_pasado`, or a bare `YYYY-MM`. Weeks run Monday to Sunday. The model picks the name it heard;
the code does the calendar ([past.md](past.md)).

## Related

[tasks.md](tasks.md), [calendar.md](calendar.md), [inputs.md](inputs.md),
[architecture.md](../architecture.md) (system prompt).
