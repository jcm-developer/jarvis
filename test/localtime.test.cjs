/**
 * @fileoverview src/lib/localtime.ts: the user's local day, including the two clock-change
 * days, where an hour of drift moves a reminder or a free slot.
 */

const test = require('node:test');
const assert = require('node:assert/strict');
const { MADRID, load } = require('./helpers.cjs');

const lt = load('lib/localtime');

test('localNow reads the local date and time, not the UTC ones', () => {
  // 23:30 UTC on the 4th is already 00:30 on the 5th in Madrid (CET, +1).
  assert.deepEqual(lt.localNow(new Date('2026-11-04T23:30:00Z'), MADRID), {
    date: '2026-11-05',
    hour: 0,
    minute: 30,
  });
});

test('localWeekday counts from Sunday = 0', () => {
  assert.equal(lt.localWeekday(new Date('2026-11-04T10:00:00Z'), MADRID), 3);
});

test('zonedInstant applies the offset of that day, on both sides of the spring change', () => {
  assert.equal(lt.zonedInstant('2026-03-28', 12, 0, MADRID).toISOString(), '2026-03-28T11:00:00.000Z');
  assert.equal(lt.zonedInstant('2026-03-29', 12, 0, MADRID).toISOString(), '2026-03-29T10:00:00.000Z');
  assert.equal(lt.zonedInstant('not-a-date', 12, 0, MADRID), null);
});

test('the autumn change day is 25 hours long', () => {
  const noon = new Date('2026-10-25T12:00:00Z');
  const start = lt.startOfLocalDay(noon, MADRID);
  const end = lt.endOfLocalDay(noon, MADRID);
  assert.equal(start.toISOString(), '2026-10-24T22:00:00.000Z');
  assert.equal(end.toISOString(), '2026-10-25T23:00:00.000Z');
  assert.equal((end - start) / 3_600_000, 25);
});

test('tomorrow and yesterday cross year and month ends in local time', () => {
  // 23:30 on New Year's Eve in Madrid, still 22:30 UTC.
  assert.equal(lt.localTomorrow(new Date('2026-12-31T22:30:00Z'), MADRID), '2027-01-01');
  assert.equal(lt.localYesterday(new Date('2026-03-01T10:00:00Z'), MADRID), '2026-02-28');
});

test('shiftDate adds calendar days, leap years included', () => {
  assert.equal(lt.shiftDate('2028-02-28', 1), '2028-02-29');
  assert.equal(lt.shiftDate('2026-03-01', -1), '2026-02-28');
  assert.equal(lt.shiftDate('2026-12-31', 1), '2027-01-01');
});

test('formatTime is a 24-hour local clock', () => {
  assert.equal(lt.formatTime(new Date('2026-11-04T08:05:00Z'), MADRID), '09:05');
  assert.equal(lt.formatTime(new Date('2026-11-04T22:00:00Z'), MADRID), '23:00');
});
