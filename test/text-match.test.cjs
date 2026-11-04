/**
 * @fileoverview src/lib/text-match.ts: loose, accent-insensitive name matching, so "el
 * peluquero" finds "Peluquería Luis" (docs/domains/past.md).
 */

const test = require('node:test');
const assert = require('node:assert/strict');
const { load } = require('./helpers.cjs');

const { normalize, parseQuery, matchesQuery } = load('lib/text-match');

test('normalize drops accents, case and punctuation', () => {
  assert.equal(normalize('Peluquería, Barbero!'), 'peluqueria barbero');
});

test('parseQuery splits alternatives and drops filler words', () => {
  assert.deepEqual(parseQuery('cita con el peluquero, barbero'), [['peluquero'], ['barbero']]);
});

test('any alternative may match, and every word of it must', () => {
  const query = parseQuery('peluquería, barbero, corte de pelo');
  assert.equal(matchesQuery(query, 'Corte de pelo con Ana'), true);
  assert.equal(matchesQuery(query, 'Corte de luz'), false);
});

test('words match by their root, not exactly', () => {
  assert.equal(matchesQuery(parseQuery('peluquero'), 'Peluquería Luis'), true);
  assert.equal(matchesQuery(parseQuery('dentista'), 'Reunión de trabajo'), false);
});

test('short words only match exactly', () => {
  assert.equal(matchesQuery(parseQuery('bar'), 'Barco a Ibiza'), false);
  assert.equal(matchesQuery(parseQuery('bar'), 'Bar de Pepe'), true);
});
