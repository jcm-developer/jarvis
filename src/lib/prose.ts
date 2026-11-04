import { formatTime } from './localtime';

/**
 * @fileoverview Small pieces for writing the cron's messages as sentences instead of forms.
 *
 * The briefing, the weekly review and the reminders are composed in code (see
 * docs/decisions.md, D7), and they are saved to the history as Jarvis's own turns. A
 * message laid out as "Agenda:" / "Vencidas:" therefore does two kinds of damage: it reads
 * like a report, and the model, which sees it in its window, learns to answer like one.
 * These helpers are what lets that code write the way the prompt asks the model to.
 */

/** Up to this many items read well inside a sentence; past it, a list is clearer. */
export const MAX_ITEMS_IN_SENTENCE = 3;

/**
 * Joins items the way Spanish does: "a", "a y b", "a, b y c".
 *
 * @param items - The items, already worded.
 * @return The joined phrase, or an empty string for no items.
 */
export function joinSpanish(items: string[]): string {
  if (items.length <= 1) return items[0] ?? '';
  return `${items.slice(0, -1).join(', ')} y ${items[items.length - 1]}`;
}

/**
 * Lowercases the first letter: "Llamar a David" -> "llamar a David", which is how a task
 * title reads inside a sentence.
 *
 * Only for tasks, which are verb phrases. An appointment is often a name ("David") and
 * lowercasing it reads like a bug, so appointments go after a colon instead.
 *
 * @param title - The task title.
 * @return The title with its first character lowercased.
 */
export function lowerFirst(title: string): string {
  return title.charAt(0).toLowerCase() + title.slice(1);
}

/**
 * Formats a time the way it is said, without the leading zero ("9:30", "14:00").
 *
 * @param instant - The moment to format.
 * @param timezone - The user's IANA time zone.
 * @return The local time as 'H:MM'.
 */
export function clock(instant: Date, timezone: string): string {
  return formatTime(instant, timezone).replace(/^0(\d)/, '$1');
}

/**
 * Writes one part of a message as a sentence, or as a list when there are too many
 * items for one.
 *
 * The intro is followed by a colon in both forms, which takes any title as it is: an
 * appointment called "David" stays capitalised without the sentence reading oddly.
 *
 * @param intro - What the part is about ("En el calendario").
 * @param sentenceItems - The items as they read inside a sentence.
 * @param listItems - The same items as list lines, without the dash.
 * @return The block's text.
 */
export function sentenceOrList(intro: string, sentenceItems: string[], listItems: string[]): string {
  if (sentenceItems.length <= MAX_ITEMS_IN_SENTENCE) {
    return `${intro}: ${joinSpanish(sentenceItems)}.`;
  }
  return [`${intro}:`, ...listItems.map((item) => `- ${item}`)].join('\n');
}
