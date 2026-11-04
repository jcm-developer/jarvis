import { createCalendarClient } from '../calendar';
import type { CalendarEventSummary } from '../calendar/provider';
import type { Db } from '../db/client';
import type { CronTarget } from '../db/identity';
import { saveTurns } from '../db/messages';
import type { TaskRow } from '../db/types';
import type { Deadline } from '../lib/deadline';
import { eventLabel, timedEvents } from '../lib/events';
import {
  endOfLocalDay,
  formatDay,
  formatLongDate,
  localNow,
  localTomorrow,
  startOfLocalDay,
} from '../lib/localtime';
import { forecastSentence } from '../lib/forecast';
import { clock, joinSpanish, lowerFirst, sentenceOrList } from '../lib/prose';
import type { TelegramClient } from '../telegram/client';
import { MIN_CALENDAR_MS } from '../tools/calendar';
import type { BirthdayToday } from '../tools/people';
import { loadBirthdays } from '../tools/people';
import type { Env } from '../types';
import { createWeatherProvider } from '../weather';
import type { DayForecast, WeatherLocation } from '../weather/provider';

/**
 * @fileoverview Daily briefing: what today holds, once a day and at the user's local hour.
 *
 * The text is composed here, without going through the model: the LLM would add cost,
 * latency and the chance of inventing something that is not there. Exact, but written as
 * sentences a person would send, not as a report (see buildBriefingText).
 */

/** The "already sent today" marker expires on its own; no cleanup needed. */
const MARKER_TTL_SECONDS = 172_800; // 48 h

/**
 * Width of the sending window, in hours. With BRIEFING_HOUR=8: 8, 9 or 10.
 *
 * The cron may miss its tick, and comparing the exact hour would simply mean no briefing
 * that day. A window recovers it; with no limit at all, a "good morning" would land at
 * eleven at night.
 */
const WINDOW_HOURS = 3;

/** Enough for a busy day, and it bounds the message's size. */
const MAX_TASKS = 25;

/**
 * Cap for the briefing's calendar read.
 *
 * Shorter than the 10 s the tools allow themselves because this runs unattended and
 * shares the cron's budget with every other user's reminders. If it does not fit, the
 * tasks still go out: that is the whole reason the calendar is read last.
 */
const CALENDAR_MAX_MS = 6_000;

/**
 * Cap for the weather read, and the least worth starting it with. It is the most
 * dispensable line of the message, so it gets the least time and goes last.
 */
const WEATHER_MAX_MS = 3_000;
const MIN_WEATHER_MS = 1_500;

/** Appointments read for a single day. There are never more in one. */
const DAY_EVENT_LIMIT = 20;

/** Everything one user's briefing needs from the cron tick. */
export interface BriefingDeps {
  env: Env;
  db: Db;
  telegram: TelegramClient;
  target: CronTarget;
  now: Date;
  briefingHour: number;
  /** Where the weather is for, or null when it is off. */
  weatherLocation: WeatherLocation | null;
  deadline: Deadline;
}

/**
 * Sends today's briefing when the user's local hour is inside the sending window and it
 * has not gone out yet today.
 *
 * @param deps - The tick's clients, the target user, the current time and the budget.
 * @return True when the briefing was sent on this tick.
 */
export async function sendBriefingIfDue(deps: BriefingDeps): Promise<boolean> {
  const { env, db, telegram, target, now, briefingHour } = deps;

  const local = localNow(now, target.timezone);
  const hoursLate = local.hour - briefingHour;
  if (hoursLate < 0 || hoursLate >= WINDOW_HOURS) return false;

  // The key carries the LOCAL date, not the UTC one: that is what defines "today" for
  // whoever reads the message. One KV write a day, which the 1,000 budget does not feel.
  const marker = `briefing:${target.userId}:${local.date}`;
  if (await env.STATE.get(marker)) return false;

  // Alerts stay out (`kind='task'`). They announce themselves at their own time, so
  // listing them here would say the same thing twice, and one "remind me at 21:00" would
  // take a slot away from something that really is on the day's plan.
  const tasks = await db.select<TaskRow>('tasks', {
    filters: { user_id: `eq.${target.userId}`, status: 'eq.pending', kind: 'eq.task' },
    order: 'due_at.asc.nullslast,priority.asc',
    limit: MAX_TASKS,
  });

  // Read after the tasks, never before: the appointments are the half that depends on a
  // third party, and this order is what makes a Google outage cost the calendar section
  // instead of the whole message.
  const events = await todaysEvents(deps);

  // Today's and tomorrow's: tomorrow is what leaves time to buy a present. It never
  // throws, so a missing people table costs this line and nothing else.
  const birthdays = await loadBirthdays(db, target.userId, [
    local.date,
    localTomorrow(now, target.timezone),
  ]);

  // Last of all: a third party for the most dispensable line. Null on any failure.
  const forecast = await todaysWeather(deps);

  const text = buildBriefingText(tasks, events, target.timezone, now, birthdays, forecast);
  await telegram.sendMessage(target.chatId, text);

  // The marker is written after sending: if Telegram fails, the next tick retries while
  // still inside the window.
  await env.STATE.put(marker, '1', { expirationTtl: MARKER_TTL_SECONDS });

  await saveTurns(db, target.conversationId, [{ role: 'assistant', content: text }]);

  return true;
}

/**
 * Reads today's appointments, or returns null when the calendar could not be read.
 *
 * Null is not an error: the briefing goes out with the tasks and says out loud that the
 * appointments are missing. Same split as the cron's per-job try and as what_now (see
 * docs/domains/agenda.md).
 * Losing the tasks because Google returned a 500 would trade a useful message for
 * silence, and this is a message nobody asked for: there is no one to notice and ask
 * again.
 *
 * @param deps - The briefing's dependencies; uses the env, budget, time and target.
 * @return The whole local day's events, or null when the read failed or did not fit.
 */
async function todaysEvents(deps: BriefingDeps): Promise<CalendarEventSummary[] | null> {
  const { deadline, env, now, target } = deps;

  const budget = deadline.budgetFor(CALENDAR_MAX_MS);
  if (budget < MIN_CALENDAR_MS) {
    console.warn(JSON.stringify({ event: 'briefing_calendar_skipped', reason: 'sin presupuesto' }));
    return null;
  }

  try {
    const client = createCalendarClient(env);
    // The whole local day, not from `now`: the window may run three hours late, and
    // dropping what has already gone by would hide the 09:00 meeting from a briefing
    // that went out at 10. The day's plan is not the same thing as what is left of it.
    return await client.listEvents(
      {
        from: startOfLocalDay(now, target.timezone).toISOString(),
        to: endOfLocalDay(now, target.timezone).toISOString(),
        limit: DAY_EVENT_LIMIT,
      },
      budget,
    );
  } catch (error) {
    console.warn(
      JSON.stringify({
        event: 'briefing_calendar_failed',
        reason: error instanceof Error ? error.message : String(error),
      }),
    );
    return null;
  }
}

/**
 * Reads today's forecast, or returns null when the weather is off or could not be read.
 *
 * Same contract as the calendar read: null is not an error, it is a briefing without
 * that line. Nobody asked for this message, so there is no one to notice a failure and
 * ask again; losing the whole message to a weather provider would be absurd.
 *
 * @param deps - The briefing's dependencies; uses the location, budget and target.
 * @return The forecast, or null.
 */
async function todaysWeather(deps: BriefingDeps): Promise<DayForecast | null> {
  const { weatherLocation, deadline, target } = deps;
  if (!weatherLocation) return null;

  const budget = deadline.budgetFor(WEATHER_MAX_MS);
  if (budget < MIN_WEATHER_MS) {
    console.warn(JSON.stringify({ event: 'briefing_weather_skipped', reason: 'sin presupuesto' }));
    return null;
  }

  try {
    return await createWeatherProvider().today(weatherLocation, target.timezone, {
      timeoutMs: budget,
    });
  } catch (error) {
    console.warn(
      JSON.stringify({
        event: 'briefing_weather_failed',
        reason: error instanceof Error ? error.message : String(error),
      }),
    );
    return null;
  }
}

/**
 * Composes the briefing text: appointments, then overdue, today's and urgent undated tasks.
 *
 * @param tasks - Pending tasks (alerts excluded), ordered by due date and priority.
 * @param events - Today's appointments, or null when the calendar could not be read.
 * @param timezone - The user's IANA time zone.
 * @param now - The tick's current time.
 * @param [birthdays=[]] - Birthdays falling today or tomorrow, from `loadBirthdays`.
 * @param [forecast=null] - Today's weather, or null when it is off or failed.
 * @return The plain-text message ready to send.
 */
export function buildBriefingText(
  tasks: TaskRow[],
  events: CalendarEventSummary[] | null,
  timezone: string,
  now: Date,
  birthdays: BirthdayToday[] = [],
  forecast: DayForecast | null = null,
): string {
  const endOfDay = endOfLocalDay(now, timezone).getTime();

  const overdue: TaskRow[] = [];
  const today: TaskRow[] = [];
  const undatedUrgent: TaskRow[] = [];

  for (const task of tasks) {
    if (!task.due_at) {
      // Tasks with neither a date nor a priority stay out: the briefing is today, not
      // the full inventory of pending things.
      if (task.priority === 1) undatedUrgent.push(task);
      continue;
    }
    const due = new Date(task.due_at).getTime();
    if (due < now.getTime()) overdue.push(task);
    else if (due < endOfDay) today.push(task);
  }

  // Timed and all-day appointments go in separate lists: one holds a slot and the other
  // does not, and mixing them would drop "Ana's birthday" between two meetings as though
  // it were one of them. Same distinction the agenda makes to compute free gaps (see
  // docs/domains/agenda.md).
  const timed = timedEvents(events ?? []);
  const allDay = (events ?? []).filter((event) => event.allDay);

  const nothingAtAll =
    timed.length === 0 &&
    allDay.length === 0 &&
    overdue.length === 0 &&
    today.length === 0 &&
    undatedUrgent.length === 0;

  // Written as sentences, not as a form with "Agenda:" and "Vencidas:" headings. It is
  // saved to the history as Jarvis's own turn, so a report here teaches the model to
  // answer like one. Up to three items go inside a sentence; a busier day falls back to a
  // list, which is still clearer than a sentence nobody can parse.
  const blocks: string[] = [
    `${greeting(localNow(now, timezone).hour)}. Hoy es ${formatLongDate(now, timezone)}.`,
  ];

  // Right after the greeting: it is the line of the day most worth not missing.
  const todayDate = localNow(now, timezone).date;
  const birthdayLine = (when: string, people: BirthdayToday[]) =>
    `${when} es el cumpleaños de ${joinSpanish(
      people.map((person) => (person.age ? `${person.name} (cumple ${person.age})` : person.name)),
    )}.`;
  const todays = birthdays.filter((birthday) => birthday.date === todayDate);
  const tomorrows = birthdays.filter((birthday) => birthday.date !== todayDate);
  if (todays.length > 0) blocks.push(birthdayLine('Hoy', todays));
  if (tomorrows.length > 0) blocks.push(birthdayLine('Mañana', tomorrows));
  if (forecast) blocks.push(forecastSentence(forecast));

  if (nothingAtAll) {
    // With no calendar there is no way to promise an empty day: what can be said is
    // what was actually read.
    blocks.push(
      events === null
        ? 'De tareas no tienes nada para hoy.'
        : 'No tienes nada apuntado para hoy, día libre.',
    );
  }

  if (timed.length > 0) {
    blocks.push(
      sentenceOrList(
        'En el calendario',
        timed.map((event) => `${eventLabel(event)} a las ${clock(new Date(event.startAt!), timezone)}`),
        timed.map((event) => {
          const from = clock(new Date(event.startAt!), timezone);
          const to = clock(new Date(event.endAt!), timezone);
          return `${from}-${to} ${eventLabel(event)}`;
        }),
      ),
    );
  }

  if (allDay.length > 0) {
    const labels = allDay.map(eventLabel);
    blocks.push(sentenceOrList('Todo el día', labels, labels));
  }

  if (today.length > 0) {
    blocks.push(
      sentenceOrList(
        'Para hoy',
        today.map((task) => `${lowerFirst(task.title)}${timeOf(task, timezone)}${flag(task)}`),
        today.map((task) => `${clock(new Date(task.due_at!), timezone)} ${task.title}${flag(task)}`),
      ),
    );
  }

  if (overdue.length > 0) {
    const items = overdue.map(
      (task) => `${lowerFirst(task.title)} (del ${formatDay(new Date(task.due_at!), timezone)})`,
    );
    blocks.push(
      sentenceOrList(overdue.length === 1 ? 'Se te quedó atrás' : 'Se te quedaron atrás', items, items),
    );
  }

  if (undatedUrgent.length > 0) {
    const items = undatedUrgent.map((task) => lowerFirst(task.title));
    blocks.push(sentenceOrList('Sin fecha pero urgente', items, items));
  }

  // A day full of meetings and no tasks must not read as though the task list had not
  // been checked. It is one line and it is the difference between "nothing pending" and
  // "nobody looked".
  if (timed.length + allDay.length > 0 && overdue.length + today.length === 0) {
    blocks.push('De tareas, nada para hoy.');
  }

  // Said at the end and in plain words: there is no model here to soften it, and a
  // briefing that quietly leaves the appointments out is worse than one that admits it.
  if (events === null && !nothingAtAll) {
    blocks.push('No he podido leer tu calendario, así que las citas no están aquí.');
  } else if (events === null) {
    blocks.push('Y no he podido leer tu calendario, así que puede que tengas alguna cita.');
  }

  return blocks.join('\n\n');
}

/**
 * Returns " a las 18:00" for a task due today, or nothing when the title already says
 * the time ("Llamar a David a las seis" plus "a las 18:00" is more confusing than either).
 *
 * @param task - A task with a due date.
 * @param timezone - The user's time zone.
 * @return The time phrase with its leading space, or an empty string.
 */
function timeOf(task: TaskRow, timezone: string): string {
  if (!task.due_at || /\ba\s+las?\s+/i.test(task.title)) return '';
  return ` a las ${clock(new Date(task.due_at), timezone)}`;
}

function flag(task: TaskRow): string {
  return task.priority === 1 ? ' (urgente)' : '';
}

/**
 * Returns the greeting that fits the local hour.
 *
 * BRIEFING_HOUR is configurable, so the greeting cannot assume it is morning.
 *
 * @param hour - The user's local hour, 0 to 23.
 * @return The Spanish greeting for that time of day.
 */
function greeting(hour: number): string {
  if (hour < 14) return 'Buenos días';
  if (hour < 21) return 'Buenas tardes';
  return 'Buenas noches';
}
