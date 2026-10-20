import type { Env } from '../types';
import { getAccessToken } from './google-auth';
import type {
  CalendarClient,
  CalendarEvent,
  CalendarEventInput,
  CalendarEventPatch,
  CalendarEventSummary,
  CalendarSearch,
} from './provider';
import { CalendarError } from './provider';

/**
 * @fileoverview Google Calendar over its REST API, with plain `fetch`.
 *
 * No `googleapis`: the SDK drags half of Node into the Worker bundle, and out of the
 * whole API we use four calls.
 */

const API_BASE = 'https://www.googleapis.com/calendar/v3/calendars';

/** Cap for authentication inside the operation's total budget. */
const AUTH_MAX_MS = 5_000;

/** Below this the request is not worth firing: it will not make it. */
const MIN_REQUEST_MS = 1_500;

/**
 * What was being attempted when Google said no.
 *
 * A 404 means two different things depending on the operation (the calendar is not
 * shared, or the event does not exist), and sending the user to check the wrong secret
 * costs an afternoon. It already happened to us.
 */
type Operation = 'calendar' | 'event';

/** A `CalendarClient` over one Google calendar shared with the service account. */
export class GoogleCalendar implements CalendarClient {
  readonly name = 'google';

  /**
   * Binds the client to one calendar.
   *
   * @param env - The Worker environment, for the service account and the token cache.
   * @param calendarId - The shared calendar's id, never "primary".
   */
  constructor(
    private readonly env: Env,
    private readonly calendarId: string,
  ) {}

  /**
   * Creates an event in the calendar.
   *
   * @param input - The event, already resolved by the code.
   * @param timeoutMs - Total budget for the operation, authentication included.
   * @return The new event's id and link.
   */
  async createEvent(input: CalendarEventInput, timeoutMs: number): Promise<CalendarEvent> {
    const created = await this.call<Record<string, unknown>>(
      { method: 'POST', path: '', body: toGoogleEvent(input), operation: 'calendar' },
      timeoutMs,
    );
    return toEvent(created);
  }

  /**
   * Lists the events in a range, with series expanded into occurrences.
   *
   * @param search - The range and the maximum number of events.
   * @param timeoutMs - Total budget for the operation, authentication included.
   * @return The events in start order, cancelled ones left out.
   */
  async listEvents(search: CalendarSearch, timeoutMs: number): Promise<CalendarEventSummary[]> {
    const params = new URLSearchParams({
      timeMin: search.from,
      timeMax: search.to,
      // Expands series into their concrete occurrences. That is what allows modifying
      // "Monday's standup" without touching the rest of the series: the id it returns
      // belongs to that instance, not to the pattern.
      singleEvents: 'true',
      orderBy: 'startTime',
      maxResults: String(search.limit),
      // A text search reads months of events, and the description (which can be a whole
      // pasted email) is most of the weight. Parsing it would spend the 10 ms of CPU the
      // free plan gives on text nobody reads.
      fields: 'items(id,status,summary,location,start,end,colorId,recurringEventId,htmlLink)',
    });

    const page = await this.call<Record<string, unknown>>(
      { method: 'GET', path: `?${params.toString()}`, body: null, operation: 'calendar' },
      timeoutMs,
    );

    const items = Array.isArray(page['items']) ? page['items'] : [];
    return items
      .map((item) => toSummary(item))
      .filter((event): event is CalendarEventSummary => event !== null);
  }

  /**
   * Reads one event by id.
   *
   * @param eventId - Google's id, of an occurrence or of a series.
   * @param timeoutMs - Total budget for the operation, authentication included.
   * @return The event, or null when Google answers 404 or 410.
   */
  async getEvent(eventId: string, timeoutMs: number): Promise<CalendarEventSummary | null> {
    try {
      const raw = await this.call<Record<string, unknown>>(
        { method: 'GET', path: `/${encodeURIComponent(eventId)}`, body: null, operation: 'event' },
        timeoutMs,
      );
      return toSummary(raw);
    } catch (error) {
      // Not existing is not a failure: it is an answer, and the caller decides what to
      // say. Every other error does propagate.
      if (error instanceof CalendarError && (error.status === 404 || error.status === 410)) {
        return null;
      }
      throw error;
    }
  }

  /**
   * Changes only the fields present in the patch, with a `PATCH` request.
   *
   * @param eventId - Google's id, of an occurrence or of a series.
   * @param patch - The fields to change; absent ones are left alone.
   * @param timeoutMs - Total budget for the operation, authentication included.
   * @return The updated event's id and link.
   */
  async updateEvent(
    eventId: string,
    patch: CalendarEventPatch,
    timeoutMs: number,
  ): Promise<CalendarEvent> {
    const updated = await this.call<Record<string, unknown>>(
      {
        method: 'PATCH',
        path: `/${encodeURIComponent(eventId)}`,
        body: toGooglePatch(patch),
        operation: 'event',
      },
      timeoutMs,
    );
    return toEvent(updated);
  }

  /**
   * Deletes an event.
   *
   * @param eventId - Google's id, of an occurrence or of a series.
   * @param timeoutMs - Total budget for the operation, authentication included.
   */
  async deleteEvent(eventId: string, timeoutMs: number): Promise<void> {
    await this.call<null>(
      { method: 'DELETE', path: `/${encodeURIComponent(eventId)}`, body: null, operation: 'event' },
      timeoutMs,
    );
  }

  /**
   * Authenticates and sends one request to the calendar's events endpoint.
   *
   * @param request - What to send.
   * @param request.method - The HTTP method.
   * @param request.path - Appended to `/events`: empty, `/<id>` or a query string.
   * @param request.body - The JSON body, or null for none.
   * @param request.operation - What a 404 means here, for the error message.
   * @param timeoutMs - Total budget, shared between authentication and the request.
   * @return The parsed JSON body, or null when Google returns no body.
   */
  private async call<T>(
    request: {
      method: string;
      path: string;
      body: Record<string, unknown> | null;
      operation: Operation;
    },
    timeoutMs: number,
  ): Promise<T> {
    // Authentication and request share a single budget instead of each having its own.
    // That is the lesson from the audio path (see docs/domains/inputs.md): two steps
    // honouring their individual caps blow the combined one without anybody noticing.
    const started = Date.now();
    const token = await getAccessToken(this.env, Math.min(AUTH_MAX_MS, timeoutMs));
    const left = timeoutMs - (Date.now() - started);

    if (left < MIN_REQUEST_MS) {
      throw new CalendarError('me quedé sin tiempo tras autenticar contra Google');
    }

    const url = `${API_BASE}/${encodeURIComponent(this.calendarId)}/events${request.path}`;

    let response: Response;
    try {
      response = await fetch(url, {
        method: request.method,
        headers: {
          Authorization: `Bearer ${token}`,
          ...(request.body ? { 'Content-Type': 'application/json' } : {}),
        },
        ...(request.body ? { body: JSON.stringify(request.body) } : {}),
        signal: AbortSignal.timeout(left),
      });
    } catch (error) {
      const detail = error instanceof Error ? error.message : String(error);
      throw new CalendarError(`no se pudo alcanzar Google Calendar: ${detail}`);
    }

    const text = await response.text();

    if (!response.ok) {
      console.error(
        JSON.stringify({
          event: 'calendar_request_failed',
          method: request.method,
          status: response.status,
          calendar_id: this.calendarId,
          body: text.slice(0, 300),
        }),
      );
      throw new CalendarError(explain(response.status, request.operation), response.status);
    }

    // DELETE returns 204 with no body.
    if (!text) return null as T;

    try {
      return JSON.parse(text) as T;
    } catch {
      throw new CalendarError('Google Calendar devolvió algo que no era JSON');
    }
  }
}

/**
 * Translates the status codes we are actually going to see.
 *
 * The message goes back to the model as `{ok:false, error}` and ends up in the chat, so
 * it says what to check without inventing the cause.
 *
 * @param status - The HTTP status Google answered with.
 * @param operation - Whether the request targeted the calendar or one event.
 * @return A Spanish message saying what to check.
 */
function explain(status: number, operation: Operation): string {
  if (status === 404 || status === 410) {
    if (operation === 'event') {
      return (
        'Ese evento ya no existe en el calendario. Puede que se borrara desde el móvil, o ' +
        'que el id no sea bueno: llama a list_events para ver los que hay de verdad.'
      );
    }
    return (
      'Google no encuentra ese calendario. Revisa el secret GOOGLE_CALENDAR_ID y que el ' +
      'calendario esté compartido con la service account: cuando no tiene acceso, la API ' +
      'responde 404 y no 403, porque para ella ese calendario no existe.'
    );
  }
  if (status === 403) {
    return (
      'Google no me deja tocar ese calendario. El permiso compartido tiene que ser de ' +
      'escritura ("Make changes"), y la Google Calendar API estar habilitada en el proyecto.'
    );
  }
  if (status === 401) {
    return 'Google rechazó el token. Revisa GOOGLE_SA_EMAIL y GOOGLE_SA_PRIVATE_KEY.';
  }
  return `Google Calendar devolvió ${status}`;
}

/**
 * Builds Google's event body from a new event.
 *
 * All-day events travel with `date` and timed ones with `dateTime`; mixing the two
 * fields is a 400.
 *
 * `timeZone` is sent even when the `dateTime` already carries an offset: it is what
 * Google stores with the event and what decides how it is shown to whoever opens it.
 *
 * @param input - The event, already resolved by the code.
 * @return The JSON body for the insert request.
 */
function toGoogleEvent(input: CalendarEventInput): Record<string, unknown> {
  const when =
    input.startDate !== null
      ? { start: { date: input.startDate }, end: { date: input.endDate ?? input.startDate } }
      : {
          start: { dateTime: input.startAt, timeZone: input.timezone },
          end: { dateTime: input.endAt, timeZone: input.timezone },
        };

  return {
    summary: input.title,
    ...(input.description ? { description: input.description } : {}),
    ...(input.location ? { location: input.location } : {}),
    ...(input.colorId ? { colorId: input.colorId } : {}),
    ...(input.recurrence ? { recurrence: input.recurrence } : {}),
    ...when,
    // The event's reminders come from Google, using the calendar's own settings. Our
    // cron does not touch this: it only knows about the `tasks` table.
    reminders: { useDefault: true },
  };
}

/**
 * Builds Google's `PATCH` body, with only the fields present in the patch.
 *
 * A `PATCH` with the whole object would blank out whatever the user set from their
 * phone (the description, the location, the guests) without anyone asking. `undefined`
 * means "leave it alone" and `null` means "clear it", which in Google's API is the
 * empty string.
 *
 * @param patch - The fields to change.
 * @return The JSON body for the patch request.
 */
function toGooglePatch(patch: CalendarEventPatch): Record<string, unknown> {
  const body: Record<string, unknown> = {};

  if (patch.title !== undefined) body['summary'] = patch.title;
  if (patch.description !== undefined) body['description'] = patch.description ?? '';
  if (patch.location !== undefined) body['location'] = patch.location ?? '';
  if (patch.colorId !== undefined) body['colorId'] = patch.colorId;

  if (patch.startDate !== undefined) body['start'] = { date: patch.startDate };
  else if (patch.startAt !== undefined) {
    body['start'] = { dateTime: patch.startAt, timeZone: patch.timezone };
  }

  if (patch.endDate !== undefined) body['end'] = { date: patch.endDate };
  else if (patch.endAt !== undefined) {
    body['end'] = { dateTime: patch.endAt, timeZone: patch.timezone };
  }

  return body;
}

function toEvent(raw: Record<string, unknown>): CalendarEvent {
  if (typeof raw['id'] !== 'string') {
    throw new CalendarError('Google Calendar no devolvió el id del evento');
  }
  return {
    id: raw['id'],
    url: typeof raw['htmlLink'] === 'string' ? raw['htmlLink'] : null,
  };
}

/**
 * Reads one of Google's event objects into a summary.
 *
 * @param value - An item from Google's response, not yet trusted.
 * @return The summary, or null when it has no id or is cancelled.
 */
function toSummary(value: unknown): CalendarEventSummary | null {
  if (typeof value !== 'object' || value === null) return null;
  const raw = value as Record<string, unknown>;

  if (typeof raw['id'] !== 'string') return null;
  // With singleEvents=true the cancelled instances of a series show up too. Handing
  // those to the model would be offering it something that is no longer there.
  if (raw['status'] === 'cancelled') return null;

  const start = asObject(raw['start']);
  const end = asObject(raw['end']);
  const allDay = typeof start['date'] === 'string';

  return {
    id: raw['id'],
    title: typeof raw['summary'] === 'string' ? raw['summary'] : '',
    location: typeof raw['location'] === 'string' ? raw['location'] : null,
    startAt: !allDay && typeof start['dateTime'] === 'string' ? start['dateTime'] : null,
    endAt: !allDay && typeof end['dateTime'] === 'string' ? end['dateTime'] : null,
    startDate: allDay && typeof start['date'] === 'string' ? start['date'] : null,
    endDate: allDay && typeof end['date'] === 'string' ? end['date'] : null,
    allDay,
    colorId: typeof raw['colorId'] === 'string' ? raw['colorId'] : null,
    recurring: typeof raw['recurringEventId'] === 'string',
    seriesId: typeof raw['recurringEventId'] === 'string' ? raw['recurringEventId'] : null,
    url: typeof raw['htmlLink'] === 'string' ? raw['htmlLink'] : null,
  };
}

function asObject(value: unknown): Record<string, unknown> {
  return typeof value === 'object' && value !== null ? (value as Record<string, unknown>) : {};
}
