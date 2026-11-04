/**
 * @fileoverview src/lib/periods.ts: named periods ("el mes pasado") as local days, and the
 * "hace N días" phrases (docs/domains/past.md).
 */

const test = require('node:test');
const assert = require('node:assert/strict');
const { MADRID, load } = require('./helpers.cjs');

const { periodDays, periodInstants, daysFromToday, relativeDays } = load('lib/periods');

// Wednesday 4 November 2026, mid-morning in Madrid.
const WEDNESDAY = new Date('2026-11-04T10:00:00Z');

test('day and week periods; weeks run Monday to Sunday', () => {
  assert.deepEqual(periodDays('hoy', WEDNESDAY, MADRID), { first: '2026-11-04', end: '2026-11-05' });
  assert.deepEqual(periodDays('ayer', WEDNESDAY, MADRID), { first: '2026-11-03', end: '2026-11-04' });
  assert.deepEqual(periodDays('esta_semana', WEDNESDAY, MADRID), { first: '2026-11-02', end: '2026-11-09' });
  assert.deepEqual(periodDays('semana_pasada', WEDNESDAY, MADRID), { first: '2026-10-26', end: '2026-11-02' });
  assert.deepEqual(periodDays('semana_que_viene', WEDNESDAY, MADRID), { first: '2026-11-09', end: '2026-11-16' });
});

test('on a Sunday, this week is the one that started on Monday', () => {
  const sunday = new Date('2026-11-08T10:00:00Z');
  assert.deepEqual(periodDays('esta_semana', sunday, MADRID), { first: '2026-11-02', end: '2026-11-09' });
});

test('month periods cross the year boundary', () => {
  assert.deepEqual(periodDays('mes_pasado', WEDNESDAY, MADRID), { first: '2026-10-01', end: '2026-11-01' });
  assert.deepEqual(periodDays('mes_pasado', new Date('2027-01-10T10:00:00Z'), MADRID), {
    first: '2026-12-01',
    end: '2027-01-01',
  });
  assert.deepEqual(periodDays('mes_que_viene', new Date('2026-12-15T10:00:00Z'), MADRID), {
    first: '2027-01-01',
    end: '2027-02-01',
  });
});

test('an explicit month, and anything unknown', () => {
  assert.deepEqual(periodDays('2026-03', WEDNESDAY, MADRID), { first: '2026-03-01', end: '2026-04-01' });
  assert.equal(periodDays('2026-13', WEDNESDAY, MADRID), null);
  assert.equal(periodDays('la_otra_semana', WEDNESDAY, MADRID), null);
});

test('periodInstants uses local midnights, across the autumn change', () => {
  const monday = new Date('2026-10-26T10:00:00Z');
  const range = periodInstants('ayer', monday, MADRID);
  assert.equal(range.from.toISOString(), '2026-10-24T22:00:00.000Z');
  assert.equal(range.to.toISOString(), '2026-10-25T23:00:00.000Z');
});

test('daysFromToday compares local dates, not 24-hour spans', () => {
  // 00:30 on the 4th in Madrid is still "today" for a 10:00 on the 4th.
  assert.equal(daysFromToday(new Date('2026-11-03T23:30:00Z'), WEDNESDAY, MADRID), 0);
  assert.equal(daysFromToday(new Date('2026-11-03T22:30:00Z'), WEDNESDAY, MADRID), -1);
});

test('relativeDays words the distance the way it is said', () => {
  assert.equal(relativeDays(0), 'hoy');
  assert.equal(relativeDays(-1), 'ayer');
  assert.equal(relativeDays(1), 'mañana');
  assert.equal(relativeDays(-3), 'hace 3 días');
  assert.equal(relativeDays(20), 'dentro de 3 semanas');
  assert.equal(relativeDays(-90), 'hace 3 meses');
});
