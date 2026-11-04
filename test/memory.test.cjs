/**
 * @fileoverview Long-term memories: forgetting one, the age shown for old facts, and the
 * note when more are stored than injected (docs/domains/memory.md).
 */

const test = require('node:test');
const assert = require('node:assert/strict');
const { MADRID, load } = require('./helpers.cjs');
const { FakeDb } = require('./fake-db.cjs');

const { remember, deleteMemory, loadMemories } = load('tools/memory');
const { buildSystemPrompt } = load('prompts/system');

const ctx = (db) => ({ db, userId: 'u1', timezone: MADRID });

/**
 * Adds an `upsert` to the in-memory database, keyed like the `memories` table.
 *
 * @param {FakeDb} db - The database double.
 * @return {FakeDb} The same double.
 */
function withUpsert(db) {
  db.upsert = async (table, row) => {
    const rows = db.rows(table);
    const existing = rows.find((r) => r.user_id === row.user_id && r.key === row.key);
    if (existing) return Object.assign(existing, row);
    return db.insert(table, row);
  };
  return db;
}

test('delete_memory forgets by key, normalised the way remember stores it', async () => {
  const db = withUpsert(new FakeDb());
  await remember.handler({ key: 'Trabajo actual', value: 'trabaja en Codegenia' }, ctx(db));
  assert.equal(db.tables.memories[0].key, 'trabajo_actual');

  assert.equal(deleteMemory.requiresConfirmation, true);
  assert.equal(await deleteMemory.confirmationPrompt({ key: 'trabajo actual' }, ctx(db)), '¿Olvido que trabaja en Codegenia?');

  const result = await deleteMemory.handler({ key: 'trabajo actual' }, ctx(db));
  assert.equal(result.ok, true);
  assert.equal(db.tables.memories.length, 0);

  const missing = await deleteMemory.handler({ key: 'trabajo_actual' }, ctx(db));
  assert.equal(missing.ok, false);
  assert.match(missing.error, /recall/);
});

test('loadMemories says when more are stored than injected', async () => {
  const db = new FakeDb();
  for (let i = 0; i < 31; i++) await db.insert('memories', { user_id: 'u1', key: `k${i}`, value: 'v' });
  const capped = await loadMemories(db, 'u1');
  assert.equal(capped.memories.length, 30);
  assert.equal(capped.more, true);

  const few = new FakeDb();
  await few.insert('memories', { user_id: 'u1', key: 'k', value: 'v' });
  assert.equal((await loadMemories(few, 'u1')).more, false);
});

test('old memories carry their age in the prompt, recent ones do not', () => {
  const now = new Date('2026-11-04T10:00:00Z');
  const prompt = buildSystemPrompt({
    timezone: MADRID,
    now,
    memories: [
      { key: 'trabajo', value: 'trabaja en Codegenia', updatedAt: '2026-08-01T10:00:00Z' },
      { key: 'cafe', value: 'lo toma solo', updatedAt: '2026-10-25T10:00:00Z' },
    ],
    moreMemories: true,
  });
  assert.match(prompt, /- trabajo: trabaja en Codegenia \(hace 3 meses\)\n/);
  assert.match(prompt, /- cafe: lo toma solo\n/);
  assert.match(prompt, /Hay más guardado que no cabe aquí: búscalo con recall/);
});
