/**
 * @fileoverview src/lib/relative-time.ts: reading delays and other-day mentions from the
 * user's own text, which is what the date guardrails trust over the model
 * (docs/domains/dates.md).
 */

const test = require('node:test');
const assert = require('node:assert/strict');
const { load } = require('./helpers.cjs');

const { parseRelativeMinutes, mentionsAnotherDay } = load('lib/relative-time');

test('delays in digits, words and fixed phrases', () => {
  assert.equal(parseRelativeMinutes('avísame en 5 minutos'), 5);
  assert.equal(parseRelativeMinutes('dentro de diez min'), 10);
  assert.equal(parseRelativeMinutes('en dos horas'), 120);
  assert.equal(parseRelativeMinutes('en 2h'), 120);
  assert.equal(parseRelativeMinutes('dentro de media hora'), 30);
  assert.equal(parseRelativeMinutes('en un cuarto de hora'), 15);
  assert.equal(parseRelativeMinutes('en un par de horas'), 120);
});

test('no delay where there is none', () => {
  assert.equal(parseRelativeMinutes('a las 5'), null);
  assert.equal(parseRelativeMinutes('cuando llegue a casa'), null);
  assert.equal(parseRelativeMinutes('mañana'), null);
  assert.equal(parseRelativeMinutes(''), null);
});

test('other-day mentions', () => {
  for (const text of [
    'mañana a las 5',
    'pasado mañana',
    'el jueves',
    'el día 12',
    '12 de marzo',
    'la semana que viene',
    'el próximo lunes',
    'este fin de semana',
  ]) {
    assert.equal(mentionsAnotherDay(text), true, text);
  }
});

test('same-day messages mention no other day', () => {
  for (const text of ['en 5 minutos', 'a las 5', 'esta tarde', 'luego']) {
    assert.equal(mentionsAnotherDay(text), false, text);
  }
});
