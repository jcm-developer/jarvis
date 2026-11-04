/**
 * @fileoverview src/lib/slots.ts: interval arithmetic behind free slots and the overlap
 * warning (docs/domains/agenda.md).
 */

const test = require('node:test');
const assert = require('node:assert/strict');
const { load } = require('./helpers.cjs');

const { overlaps, mergeIntervals, freeGaps } = load('lib/slots');

test('touching intervals do not overlap', () => {
  assert.equal(overlaps({ start: 0, end: 10 }, { start: 10, end: 20 }), false);
  assert.equal(overlaps({ start: 0, end: 10 }, { start: 5, end: 15 }), true);
});

test('mergeIntervals joins overlapping and touching ones and drops empty ones', () => {
  assert.deepEqual(
    mergeIntervals([
      { start: 5, end: 10 },
      { start: 0, end: 6 },
      { start: 20, end: 30 },
      { start: 30, end: 35 },
      { start: 40, end: 40 },
    ]),
    [
      { start: 0, end: 10 },
      { start: 20, end: 35 },
    ],
  );
});

test('freeGaps clips to the window and ignores gaps shorter than the minimum', () => {
  const busy = [
    { start: 10, end: 20 },
    { start: 15, end: 30 },
    { start: 90, end: 120 },
    { start: -10, end: 5 },
  ];
  assert.deepEqual(freeGaps({ start: 0, end: 100 }, busy, 10), [{ start: 30, end: 90 }]);
});

test('freeGaps with nothing busy is the whole window, and an empty window has none', () => {
  assert.deepEqual(freeGaps({ start: 0, end: 100 }, [], 10), [{ start: 0, end: 100 }]);
  assert.deepEqual(freeGaps({ start: 50, end: 50 }, [], 10), []);
});
