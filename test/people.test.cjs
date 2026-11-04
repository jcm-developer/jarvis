/**
 * @fileoverview Phase 27: name matching, birthdays, the people tools against an in-memory
 * database, and the birthday line of the briefing (docs/domains/people.md).
 */

const test = require('node:test');
const assert = require('node:assert/strict');
const { MADRID, load } = require('./helpers.cjs');
const { FakeDb } = require('./fake-db.cjs');

const { findByName } = load('lib/name-match');
const { parseBirthday, birthdaysOn, ageTurning } = load('lib/birthdays');
const { savePerson, listPeople, loadPeople, loadBirthdays } = load('tools/people');
const { buildBriefingText } = load('cron/briefing');

/**
 * Builds the slice of `ToolContext` the people handlers use.
 *
 * @param {FakeDb} db - The database double.
 * @return {Object} The context.
 */
function context(db) {
  return { db, userId: 'u1', timezone: MADRID };
}

test('findByName: exact wins, a unique partial matches, several partials are ambiguous', () => {
  const rows = [{ name: 'Marta' }, { name: 'David García' }, { name: 'David Ruiz' }, { name: 'Jarvis' }];
  assert.equal(findByName('marta', rows).match.name, 'Marta');
  assert.equal(findByName('el Jarvis', rows).match.name, 'Jarvis');
  assert.equal(findByName('David García', rows).match.name, 'David García');
  assert.deepEqual(findByName('David', rows).ambiguous.map((row) => row.name), ['David García', 'David Ruiz']);
  assert.equal(findByName('Ana', rows).match, null);
  // Two-letter words never match on their own.
  assert.equal(findByName('la', rows).match, null);
});

test('parseBirthday accepts MM-DD and YYYY-MM-DD and rejects impossible days', () => {
  assert.deepEqual(parseBirthday('03-12'), { month: 3, day: 12, year: null });
  assert.deepEqual(parseBirthday('1986-03-12'), { month: 3, day: 12, year: 1986 });
  assert.deepEqual(parseBirthday('02-29'), { month: 2, day: 29, year: null });
  assert.equal(parseBirthday('2023-02-29'), null);
  assert.equal(parseBirthday('04-31'), null);
  assert.equal(parseBirthday('12 de marzo'), null);
});

test('birthdaysOn puts 29 February on the 28th in common years only', () => {
  assert.deepEqual(birthdaysOn('2027-02-28'), [{ month: 2, day: 28 }, { month: 2, day: 29 }]);
  assert.deepEqual(birthdaysOn('2028-02-28'), [{ month: 2, day: 28 }]);
  assert.deepEqual(birthdaysOn('2028-02-29'), [{ month: 2, day: 29 }]);
  assert.equal(ageTurning(1986, 2026), 40);
  assert.equal(ageTurning(null, 2026), null);
});

test('save_person creates, then updates by name without wiping what was not sent', async () => {
  const db = new FakeDb();
  const ctx = context(db);
  const created = await savePerson.handler({ name: 'Marta', relation: 'hermana', notes: 'Vive en Valencia' }, ctx);
  assert.equal(created.ok, true);
  const updated = await savePerson.handler({ name: 'marta', birthday: '1990-03-12' }, ctx);
  assert.equal(updated.ok, true);
  assert.equal(updated.data.already_saved, true);
  assert.equal(updated.data.notes, 'Vive en Valencia');
  assert.equal(updated.data.birthday, '1990-03-12');
  assert.equal(db.tables.people.length, 1);
});

test('save_person stops on a contradicting relation and on an ambiguous name', async () => {
  const db = new FakeDb();
  const ctx = context(db);
  await savePerson.handler({ name: 'Marta', relation: 'hermana' }, ctx);

  const clash = await savePerson.handler({ name: 'Marta', relation: 'compañera de trabajo' }, ctx);
  assert.equal(clash.ok, false);
  assert.match(clash.error, /is_new/);

  const sameName = await savePerson.handler({ name: 'Marta', relation: 'compañera', is_new: true }, ctx);
  assert.equal(sameName.ok, false);

  const other = await savePerson.handler({ name: 'Marta del trabajo', relation: 'compañera', is_new: true }, ctx);
  assert.equal(other.ok, true);
  assert.equal(db.tables.people.length, 2);

  // "Marta" is an exact match for the sister, so it is not ambiguous.
  const exact = await savePerson.handler({ name: 'Marta', notes: 'algo' }, ctx);
  assert.equal(exact.ok, true);
  // "Marta trabajo" fits both, so neither is chosen.
  const ambiguous = await savePerson.handler({ name: 'Marta trabajo', notes: 'algo' }, ctx);
  assert.equal(ambiguous.ok, false);
  assert.match(ambiguous.error, /varias personas/);
  assert.equal(db.tables.people.length, 2);

  const confirmed = await savePerson.handler({ name: 'Marta', relation: 'pareja', is_new: false }, ctx);
  assert.equal(confirmed.ok, true);
  assert.equal(confirmed.data.relation, 'pareja');
});

test('save_person rejects an invalid birthday', async () => {
  const result = await savePerson.handler({ name: 'Ana', birthday: '31 de abril' }, context(new FakeDb()));
  assert.equal(result.ok, false);
});

test('list_people searches name, relation and notes loosely', async () => {
  const db = new FakeDb();
  const ctx = context(db);
  await savePerson.handler({ name: 'Marta', relation: 'hermana' }, ctx);
  await savePerson.handler({ name: 'David', relation: 'jefe', notes: 'Trabaja en Codegenia' }, ctx);
  const family = await listPeople.handler({ query: 'hermana' }, ctx);
  assert.deepEqual(family.data.people.map((person) => person.name), ['Marta']);
  const work = await listPeople.handler({ query: 'codegenia' }, ctx);
  assert.deepEqual(work.data.people.map((person) => person.name), ['David']);
});

test('loading never throws when the table is missing', async () => {
  const db = new FakeDb();
  db.fail('people');
  assert.deepEqual(await loadPeople(db, 'u1'), []);
  assert.deepEqual(await loadBirthdays(db, 'u1', ['2026-03-12']), []);
});

test('loadBirthdays finds today and tomorrow, with the age when known', async () => {
  const db = new FakeDb();
  const ctx = context(db);
  await savePerson.handler({ name: 'Ana', birthday: '1986-03-12' }, ctx);
  await savePerson.handler({ name: 'Leo', birthday: '03-13' }, ctx);
  await savePerson.handler({ name: 'Eva', birthday: '07-01' }, ctx);
  const found = await loadBirthdays(db, 'u1', ['2026-03-12', '2026-03-13']);
  assert.deepEqual(found, [
    { name: 'Ana', date: '2026-03-12', age: 40 },
    { name: 'Leo', date: '2026-03-13', age: null },
  ]);
});

test('the briefing opens with the birthdays', () => {
  const now = new Date('2026-03-12T07:10:00Z');
  const text = buildBriefingText([], [], MADRID, now, [
    { name: 'Ana', date: '2026-03-12', age: 40 },
    { name: 'Leo', date: '2026-03-13', age: null },
  ]);
  assert.match(text, /^Buenos días\. Hoy es jueves, 12 de marzo\.\n\nHoy es el cumpleaños de Ana \(cumple 40\)\.\n\nMañana es el cumpleaños de Leo\./);
});

test('the prompt carries name and relation, and points to list_people for the rest', () => {
  const { buildSystemPrompt } = load('prompts/system');
  const prompt = buildSystemPrompt({
    timezone: MADRID,
    now: new Date('2026-03-12T07:10:00Z'),
    people: [
      { name: 'Marta', relation: 'hermana' },
      { name: 'Leo', relation: null },
    ],
  });
  assert.match(prompt, /Personas de su vida:\n- Marta: hermana\n- Leo\n\(Notas y cumpleaños: list_people\.\)/);
  assert.match(prompt, /save_person/);
  // Volatile content stays after the stable rules (prefix cache).
  assert.ok(prompt.indexOf('Personas de su vida:') > prompt.indexOf('Cómo respondes:'));
});

test('findByName tries aliases, and a nickname two people share is ambiguous', () => {
  const rows = [
    { name: 'José', aliases: ['Pepe'] },
    { name: 'Josefa', aliases: ['Pepa', 'la abuela'] },
    { name: 'José Luis', aliases: ['Pepe'] },
  ];
  assert.equal(findByName('la abuela', rows).match.name, 'Josefa');
  assert.deepEqual(findByName('Pepe', rows).ambiguous.map((row) => row.name), ['José', 'José Luis']);
  assert.equal(findByName('josé', rows).match.name, 'José', 'an exact name beats a partial one');
});

test('save_person stores nicknames, finds the person by them, merges and removes', async () => {
  const db = new FakeDb();
  const ctx = context(db);
  await savePerson.handler({ name: 'José', relation: 'hermano', aliases: ['Pepe'] }, ctx);

  const byNickname = await savePerson.handler({ name: 'Pepe', notes: 'Vive en Bilbao', aliases: ['pepe', 'Pepito', 'José'] }, ctx);
  assert.equal(byNickname.ok, true);
  assert.equal(byNickname.data.name, 'José');
  assert.deepEqual(byNickname.data.aliases, ['Pepe', 'Pepito'], 'no duplicate, never the name itself');
  assert.equal(db.tables.people.length, 1);

  const removed = await savePerson.handler({ name: 'José', remove_aliases: ['pepito'] }, ctx);
  assert.deepEqual(removed.data.aliases, ['Pepe']);

  const clash = await savePerson.handler({ name: 'Pepe', relation: 'vecino', is_new: true }, ctx);
  assert.equal(clash.ok, false, 'a nickname already in use cannot name someone new');
});

test('list_people finds a person by nickname, and the prompt shows it', async () => {
  const db = new FakeDb();
  const ctx = context(db);
  await savePerson.handler({ name: 'Josefa', relation: 'abuela', aliases: ['la yaya'] }, ctx);
  const found = await listPeople.handler({ query: 'yaya' }, ctx);
  assert.deepEqual(found.data.people.map((person) => person.name), ['Josefa']);

  const { buildSystemPrompt } = load('prompts/system');
  const prompt = buildSystemPrompt({
    timezone: MADRID,
    now: new Date('2026-03-12T07:10:00Z'),
    people: [{ name: 'Josefa', aliases: ['la yaya'], relation: 'abuela' }],
  });
  assert.match(prompt, /- Josefa \(la yaya\): abuela/);
});
