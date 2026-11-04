/**
 * @fileoverview src/lib/recurrence.ts: rolling a repeating task forward on local dates
 * (docs/domains/tasks.md). A wrong step here repeats a birthday on the wrong day for years.
 */

const test = require('node:test');
const assert = require('node:assert/strict');
const { MADRID, load } = require('./helpers.cjs');

const { nextOccurrence, repeatPhrase } = load('lib/recurrence');

const MINUTE = 60_000;

/**
 * Returns the next occurrence right after `from`, as an ISO string.
 *
 * @param {string} from - The current occurrence, ISO.
 * @param {string} frequency - The repeat frequency.
 * @return {?string} The next occurrence, or null.
 */
function next(from, frequency) {
  const at = new Date(from);
  const result = nextOccurrence(at, frequency, new Date(at.getTime() + MINUTE), MADRID);
  return result && result.toISOString();
}

test('a monthly task on the 31st lands on the last day of a short month', () => {
  // 09:00 on 31 January in Madrid.
  assert.equal(next('2026-01-31T08:00:00Z', 'mensual'), '2026-02-28T08:00:00.000Z');
});

test('a daily task keeps its local hour across the spring change', () => {
  // 09:00 CET on Saturday, then 09:00 CEST on Sunday: 08:00 UTC, then 07:00 UTC.
  assert.equal(next('2026-03-28T08:00:00Z', 'diario'), '2026-03-29T07:00:00.000Z');
});

test('weekdays skip the weekend', () => {
  // Friday 6 November at 09:00 goes to Monday the 9th.
  assert.equal(next('2026-11-06T08:00:00Z', 'laborables'), '2026-11-09T08:00:00.000Z');
});

test('a yearly task on 29 February falls back to the 28th', () => {
  assert.equal(next('2028-02-29T08:00:00Z', 'anual'), '2029-02-28T08:00:00.000Z');
});

test('an overdue task catches up to the first occurrence after now', () => {
  const from = new Date('2026-11-01T08:00:00Z');
  const now = new Date('2026-11-20T00:00:00Z');
  assert.equal(nextOccurrence(from, 'semanal', now, MADRID).toISOString(), '2026-11-22T08:00:00.000Z');
});

test('unknown frequencies are refused, known ones have a phrase', () => {
  assert.equal(nextOccurrence(new Date(), 'cada_dos_dias', new Date(), MADRID), null);
  assert.equal(repeatPhrase('laborables'), 'de lunes a viernes');
  assert.equal(repeatPhrase('cada_dos_dias'), null);
});
