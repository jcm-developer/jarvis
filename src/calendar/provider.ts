/**
 * @fileoverview The calendar interface.
 *
 * Same reason as in llm/ and stt/: anything reaching outwards sits behind an interface
 * so that switching providers is an environment variable and not surgery. That is not
 * theory here: docs/domains/calendar.md keeps iCloud's CalDAV noted as the plan B should
 * Google turn impossible, and it would be another file in this directory without touching the
 * tools.
 *
 * Phase 6 was write-only. Phase 7 added reading, modifying and deleting, because
 * without those a badly placed appointment could only be fixed from the phone. Phase 12
 * reads a whole day for the briefing and needed nothing new here: a day is a date range
 * like any other and `singleEvents=true` already expands the series. What stays out is
 * incremental sync (tokens, deletions, what changed since the last read), which only
 * pays off for something reading the calendar continuously, and nothing here does.
 */

/** A new event, already resolved by the code: dates, colour and recurrence included. */
export interface CalendarEventInput {
  title: string;
  description: string | null;
  location: string | null;
  /** ISO instant of the start. Null on an all-day event. */
  startAt: string | null;
  endAt: string | null;
  /** 'YYYY-MM-DD' when it is all-day. The end is exclusive. */
  startDate: string | null;
  endDate: string | null;
  /** The user's zone. Google stores it with the event and decides how to show it. */
  timezone: string;
  /**
   * The event's colour in the provider's app. Chosen by the code from the category,
   * not by the model: see CATEGORY_COLORS in tools/calendar.ts.
   */
  colorId: string | null;
  /**
   * Recurrence rule in RRULE format, already built by the code. The model picks the
   * frequency from a closed list and never writes the string: see RECURRENCE_RULES in
   * tools/calendar.ts.
   */
  recurrence: string[] | null;
}

/**
 * A partial change to an existing event.
 *
 * Only the fields sent get touched; the rest of the event stays as it is.
 */
export interface CalendarEventPatch {
  title?: string;
  description?: string | null;
  location?: string | null;
  startAt?: string;
  endAt?: string;
  startDate?: string;
  endDate?: string;
  colorId?: string;
  timezone: string;
}

/** The provider's handle on an event that was just written. */
export interface CalendarEvent {
  id: string;
  /** Link to the event on the provider's site, when it returns one. */
  url: string | null;
}

/** An event as read back from the calendar, with what the tools need to show or move it. */
export interface CalendarEventSummary extends CalendarEvent {
  /**
   * Empty when the event is private and the shared permission is the one hiding the
   * details: there Google returns the occupied slot without its title.
   */
  title: string;
  /** Where, as typed in the calendar. Searched along with the title. */
  location: string | null;
  startAt: string | null;
  endAt: string | null;
  /** 'YYYY-MM-DD' when it takes up the whole day. */
  startDate: string | null;
  /**
   * 'YYYY-MM-DD' **exclusive**, as Google returns it: a trip from the 23rd to the 26th
   * arrives with `endDate` = 27. Needed to preserve its length when moving it.
   */
  endDate: string | null;
  allDay: boolean;
  /** The colour it is stored with, when it has one of its own. */
  colorId: string | null;
  /**
   * The event is one occurrence of a series. It matters because modifying this
   * instance does not touch the others, and the user has to be told.
   */
  recurring: boolean;
  /**
   * Id of the series this occurrence belongs to, when it is one. It is the id that
   * touches the whole birthday instead of just this year's.
   */
  seriesId: string | null;
}

/** A date range to list events from. */
export interface CalendarSearch {
  /** ISO instant to search from. */
  from: string;
  to: string;
  /**
   * No text filter here on purpose. Google's `q` matches whole words, so "peluquero"
   * missed "Peluquería"; the tool fetches the range and matches loosely itself (see
   * lib/text-match.ts). Keeping the field would invite the next caller to use it.
   */
  limit: number;
}

/**
 * A calendar the tools can read and write.
 *
 * Every method's `timeoutMs` is the TOTAL budget for the operation, authentication
 * included. It is passed down from the message's `Deadline`: no caps are set here, which
 * is the trap that already cost us a phase (see docs/operations.md).
 */
export interface CalendarClient {
  readonly name: string;
  /**
   * Creates an event.
   *
   * @param input - The event, already resolved by the code.
   * @param timeoutMs - Total budget for the operation, authentication included.
   * @return The new event's id and link.
   */
  createEvent(input: CalendarEventInput, timeoutMs: number): Promise<CalendarEvent>;
  /**
   * Lists the events in a range, with series expanded into occurrences.
   *
   * @param search - The range and the maximum number of events.
   * @param timeoutMs - Total budget for the operation, authentication included.
   * @return The events in start order, cancelled ones left out.
   */
  listEvents(search: CalendarSearch, timeoutMs: number): Promise<CalendarEventSummary[]>;
  /**
   * Reads one event by id.
   *
   * @param eventId - The provider's id, of an occurrence or of a series.
   * @param timeoutMs - Total budget for the operation, authentication included.
   * @return The event, or null when it no longer exists.
   */
  getEvent(eventId: string, timeoutMs: number): Promise<CalendarEventSummary | null>;
  /**
   * Changes only the fields present in the patch.
   *
   * @param eventId - The provider's id, of an occurrence or of a series.
   * @param patch - The fields to change; absent ones are left alone.
   * @param timeoutMs - Total budget for the operation, authentication included.
   * @return The updated event's id and link.
   */
  updateEvent(
    eventId: string,
    patch: CalendarEventPatch,
    timeoutMs: number,
  ): Promise<CalendarEvent>;
  /**
   * Deletes an event.
   *
   * @param eventId - The provider's id, of an occurrence or of a series.
   * @param timeoutMs - Total budget for the operation, authentication included.
   */
  deleteEvent(eventId: string, timeoutMs: number): Promise<void>;
}

/** A failed calendar operation, with a message the model can relay and the HTTP status. */
export class CalendarError extends Error {
  constructor(
    message: string,
    readonly status?: number,
  ) {
    super(message);
    this.name = 'CalendarError';
  }
}
