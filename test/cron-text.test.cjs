/**
 * @fileoverview The messages the cron composes in code: src/lib/prose.ts and the briefing
 * and weekly review built on it (docs/domains/cron.md). They are saved as Jarvis's own
 * turns, so a regression to a form layout also changes how the model talks.
 */

const test = require('node:test');
const assert = require('node:assert/strict');
const { MADRID, load } = require('./helpers.cjs');

const { joinSpanish, clock, sentenceOrList } = load('lib/prose');
const { buildBriefingText } = load('cron/briefing');
const { buildReviewText } = load('cron/review');

const NOW = new Date('2026-11-04T07:10:00Z'); // Wednesday, 08:10 in Madrid
const WEEK_START = new Date('2026-10-28T23:00:00Z'); // local midnight, 29 October

/**
 * Builds a task row with the fields the composers read.
 *
 * @param {string} title - The title.
 * @param {?string} due - The due instant, ISO, or null.
 * @param {number} [priority=3] - 1 is high.
 * @return {Object} The task row.
 */
function task(title, due, priority = 3) {
  return { id: title, title, due_at: due, priority, kind: 'task' };
}

/**
 * Builds a timed calendar event.
 *
 * @param {string} title - The title; empty for a private event.
 * @param {string} start - Start instant, ISO.
 * @param {string} end - End instant, ISO.
 * @return {Object} The event summary.
 */
function event(title, start, end) {
  return { id: title || start, title, startAt: start, endAt: end, allDay: false };
}

test('prose helpers', () => {
  assert.equal(joinSpanish([]), '');
  assert.equal(joinSpanish(['a']), 'a');
  assert.equal(joinSpanish(['a', 'b', 'c']), 'a, b y c');
  assert.equal(clock(new Date('2026-11-04T08:05:00Z'), MADRID), '9:05');
  assert.equal(sentenceOrList('X', ['a', 'b'], ['a', 'b']), 'X: a y b.');
  assert.equal(sentenceOrList('X', ['a', 'b', 'c', 'd'], ['1', '2', '3', '4']), 'X:\n- 1\n- 2\n- 3\n- 4');
});

test('an empty day says so, and says it differently when the calendar was not read', () => {
  assert.match(buildBriefingText([], [], MADRID, NOW), /día libre/);
  const blind = buildBriefingText([], null, MADRID, NOW);
  assert.match(blind, /De tareas no tienes nada/);
  assert.match(blind, /no he podido leer tu calendario/);
});

test('a normal day reads as sentences, with no form headings', () => {
  const text = buildBriefingText(
    [
      task('Pagar el seguro', '2026-11-02T09:30:00Z'),
      task('Llamar a David', '2026-11-04T11:00:00Z', 1),
      task('Revisar PR', null, 1),
      task('Algo sin fecha', null),
    ],
    [
      event('Dentista', '2026-11-04T08:30:00Z', '2026-11-04T09:15:00Z'),
      event('', '2026-11-04T12:00:00Z', '2026-11-04T13:00:00Z'),
    ],
    MADRID,
    NOW,
  );
  assert.match(text, /^Buenos días\. Hoy es miércoles, 4 de noviembre\./);
  assert.match(text, /En el calendario: Dentista a las 9:30 y una cita privada a las 13:00\./);
  assert.match(text, /Para hoy: llamar a David a las 12:00 \(urgente\)\./);
  assert.match(text, /Se te quedó atrás: pagar el seguro \(del 2 de noviembre\)\./);
  assert.match(text, /Sin fecha pero urgente: revisar PR\./);
  assert.doesNotMatch(text, /Algo sin fecha/);
  assert.doesNotMatch(text, /^(Agenda|Vencidas|Hoy):/m);
});

test('a busy calendar falls back to a list and still says there are no tasks', () => {
  const events = [1, 2, 3, 4].map((i) =>
    event(`Reunión ${i}`, `2026-11-04T1${i}:00:00Z`, `2026-11-04T1${i}:30:00Z`),
  );
  const text = buildBriefingText([], events, MADRID, NOW);
  assert.match(text, /En el calendario:\n- 12:00-12:30 Reunión 1/);
  assert.match(text, /De tareas, nada para hoy\./);
});

test('the weekly review: plain about an empty week, sentences for a normal one', () => {
  const empty = buildReviewText({ closed: [], stalled: [], pending: [], weekStart: WEEK_START, now: NOW, timezone: MADRID });
  assert.match(empty, /no has cerrado ninguna tarea/);
  assert.match(empty, /No te queda nada pendiente\./);

  const normal = buildReviewText({
    closed: ['Pagar luz', 'Llamar al banco'],
    stalled: [{ title: 'Renovar DNI', times: 3, since: new Date('2026-10-10T10:00:00Z') }],
    pending: [task('Pagar el seguro', '2026-11-02T09:30:00Z'), task('X', null), task('Y', null)],
    weekStart: WEEK_START,
    now: NOW,
    timezone: MADRID,
  });
  assert.match(normal, /Has cerrado 2: pagar luz y llamar al banco\./);
  assert.match(normal, /Te quedan 3 pendientes, y una va con retraso: pagar el seguro \(del 2 de noviembre\)\./);
  assert.match(normal, /Y una que llevas aplazando: renovar DNI \(3 veces desde el 10 de octubre\)\./);
});

test('the weekly review caps long lists with "y N más"', () => {
  const text = buildReviewText({
    closed: ['a', 'b', 'c', 'd', 'e', 'f', 'g'],
    stalled: [],
    pending: [],
    weekStart: WEEK_START,
    now: NOW,
    timezone: MADRID,
  });
  assert.match(text, /Has cerrado 7:\n- a\n- b\n- c\n- d\n- e\n- y 2 más/);
});
