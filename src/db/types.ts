import type { ToolCall } from '../llm/provider';

/** A row of `users`: one per Telegram account that has talked to the bot. */
export interface UserRow {
  id: string;
  telegram_id: number;
  username: string | null;
  first_name: string | null;
  timezone: string;
}

/** A row of `conversations`: one per Telegram chat, owned by a user. */
export interface ConversationRow {
  id: string;
  user_id: string;
  telegram_chat_id: number;
}

/** A row of `tasks`: a to-do or a time-based alert (see docs/domains/tasks.md). */
export interface TaskRow {
  id: string;
  user_id: string;
  title: string;
  notes: string | null;
  /** 'task' is work to do; 'reminder' is an alert, spent once it is delivered. */
  kind: 'task' | 'reminder';
  due_at: string | null;
  /** The exact time the user asked to be alerted; overrides the before-due heads-up. */
  remind_at: string | null;
  /** 1 is the highest; lists sort ascending. */
  priority: number;
  status: 'pending' | 'done' | 'cancelled';
  completed_at: string | null;
  /** When the cron announced it; null means it is still due an alert. */
  reminded_at: string | null;
  /** Frequency when it repeats. One row, rolled forward; never a row per occurrence. */
  recurrence: string | null;
  created_at: string;
}

/**
 * The kinds of work the queue knows how to do.
 *
 * One again, since phase 22 went out and took `impute_hours` with it. The reason the
 * queue exists at all is phase 17's: somebody else's latency does not fit in a turn that
 * has 27 s to cover the model rounds as well.
 */
export type JobKind = 'read_url';

/** A deferred job (phase 17). `payload` shape depends on `kind`. */
export interface JobRow {
  id: string;
  user_id: string;
  kind: JobKind;
  payload: Record<string, unknown>;
  state: 'pending' | 'running' | 'done' | 'dead';
  attempts: number;
  run_after: string;
  last_error: string | null;
  started_at: string | null;
  created_at: string;
}

/** A row of `memories`: one fact about the user, stored under a key. */
export interface MemoryRow {
  id: string;
  user_id: string;
  key: string;
  value: string;
  updated_at: string;
}

/**
 * A book the user has read, is reading, or wants to read (phase 24).
 *
 * The row is the taste, not the edition: what makes it worth storing is `rating`,
 * `notes` and `topics`, which are what a recommendation is argued from.
 */
export interface BookRow {
  id: string;
  user_id: string;
  title: string;
  author: string | null;
  status: 'read' | 'reading' | 'pending' | 'abandoned';
  /** 1 to 5, or null when the user logged the book without judging it. */
  rating: number | null;
  /** Comma-separated, written by the model: 'ciencia ficción, distopía'. */
  topics: string | null;
  notes: string | null;
  created_at: string;
  updated_at: string;
}

/** A link hanging off a project: a short label and where it points. */
export interface ProjectLink {
  /** 'repo', 'docs', 'staging'. It is the key: sending it again corrects the url. */
  label: string;
  url: string;
}

/**
 * Something the user is building (phase 26).
 *
 * It is context, not work: the tasks and the appointments about a project come and go,
 * the project stays, and what it is for is that "el de la web" resolves to a name, a
 * description and a repo without the user explaining it again.
 */
export interface ProjectRow {
  id: string;
  user_id: string;
  name: string;
  description: string | null;
  /** 'idea' not started, 'active' in progress, 'paused' parked, 'done' finished. */
  status: 'active' | 'paused' | 'done' | 'idea';
  links: ProjectLink[];
  notes: string | null;
  created_at: string;
  updated_at: string;
}

/** A person in his life (phase 27; see docs/domains/people.md). */
export interface PersonRow {
  id: string;
  user_id: string;
  name: string;
  /** How he relates to them, in a few words: "pareja", "jefe", "amigo del colegio". */
  relation: string | null;
  /** Nicknames he uses for them; found by name like the name itself. */
  aliases: string[];
  notes: string | null;
  /** Month 1-12 and day 1-31, both set or both null. */
  birthday_month: number | null;
  birthday_day: number | null;
  /** Only when he said it; it is what turns a birthday into "cumple 40". */
  birth_year: number | null;
  created_at: string;
  updated_at: string;
}

/**
 * A history row. `tool_calls` stores the provider's structure verbatim, so the model's
 * context can be rebuilt without transforming it.
 */
export interface MessageRow {
  role: 'user' | 'assistant' | 'tool' | 'system';
  content: string | null;
  tool_calls: ToolCall[] | null;
  tool_call_id: string | null;
}

/**
 * A tool call as it was recorded (phase 2), read back (phase 13).
 *
 * It was write-only for eleven phases: an audit trail you open when something went wrong.
 * The weekly review is the first thing that queries it, and that is the whole reason it
 * can count postponements without a new column: `arguments` already holds what the model
 * asked for and `result` what the database answered.
 */
export interface ToolCallLogRow {
  id: string;
  conversation_id: string | null;
  tool_name: string;
  arguments: Record<string, unknown> | null;
  result: Record<string, unknown> | null;
  success: boolean;
  created_at: string;
}

