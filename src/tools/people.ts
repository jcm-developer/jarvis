import type { Db } from '../db/client';
import type { PersonRow } from '../db/types';
import { ageTurning, birthdaysOn, formatBirthday, parseBirthday } from '../lib/birthdays';
import { findByName, nameWords } from '../lib/name-match';
import { EMPTY_SEARCH_NOTE, MAX_SEARCHED_ROWS, matchesQuery, parseQuery } from '../lib/text-match';
import type { ToolContext, ToolDefinition, ToolResult } from './types';
import { optionalInt, optionalString, requireString } from './types';

/**
 * @fileoverview The people register (phase 27; see docs/domains/people.md).
 *
 * Same split as the projects: the name and relation of each person are injected into
 * every message, because a name comes up in the middle of something else and a tool the
 * model does not know to call never gets called; the notes and the birthday stay behind
 * `list_people`. The birthday is the one field the cron acts on (the briefing).
 *
 * The trap specific to people is two of them with the same first name. A save that
 * matched "Marta" the sister while he was talking about Marta from work would overwrite
 * the sister's relation, and nothing would look wrong. So a save whose relation
 * contradicts the stored one stops and asks (`is_new`) instead of guessing.
 */

/** What one person's notes can cost to read back. */
const MAX_NOTES = 600;

/** Rows read to find a person by name; far above anyone's real circle. */
const MAX_PEOPLE_SCANNED = 300;

/** Tool that creates a person or updates the existing one with the same name. */
export const savePerson: ToolDefinition = {
  name: 'save_person',
  description:
    'Apunta o actualiza a una persona de su entorno: quién es para él, algo de contexto y ' +
    'su cumpleaños si lo sabes. Úsala sin que te lo pida cuando mencione a alguien con un ' +
    'dato que valga para más adelante ("Marta, mi hermana", "David es mi jefe", "el ' +
    'cumple de Ana es el 12 de marzo"). Si ya existe no se duplica: se actualiza con lo ' +
    'que mandes, y lo que no mandes se queda como estaba. Las personas van aquí, no en ' +
    'remember.',
  parameters: {
    type: 'object',
    properties: {
      name: {
        type: 'string',
        description:
          'Cómo la llama él ("Marta", "David García", "la abuela"). Si hay dos con el mismo ' +
          'nombre, uno que las distinga ("Marta del trabajo").',
      },
      relation: {
        type: 'string',
        description: 'Quién es para él, en pocas palabras: "hermana", "jefe", "amigo del colegio".',
      },
      notes: {
        type: 'string',
        description:
          'Contexto que conviene recordar, con sus palabras: a qué se dedica, dónde vive, ' +
          'cómo se llaman sus hijos. Sustituye a las notas que hubiera: si añades algo, ' +
          'manda las notas completas.',
      },
      birthday: {
        type: 'string',
        description:
          'Su cumpleaños: "MM-DD" si no sabes el año (03-12), "YYYY-MM-DD" si lo sabes. ' +
          'No te inventes el año.',
      },
      aliases: {
        type: 'array',
        items: { type: 'string' },
        description:
          'Apodos o formas en que la llama ("Pepe" para José, "la abuela"). Se suman a los ' +
          'que ya tenía, sin repetirse: manda solo los nuevos.',
      },
      remove_aliases: {
        type: 'array',
        items: { type: 'string' },
        description: 'Apodos que se apuntaron mal y hay que quitar.',
      },
      is_new: {
        type: 'boolean',
        description:
          'Solo cuando te pregunte: true si es otra persona aunque se llame igual que una ' +
          'que ya tiene (entonces el name tiene que distinguirla), false si es la misma.',
      },
    },
    required: ['name'],
  },
  mutates: true,
  requiresConfirmation: false,
  confirmationPrompt: async (args) => {
    const name = optionalString(args, 'name', 120) ?? 'esa persona';
    return `¿Apunto a ${name}?`;
  },
  handler: async (args, ctx): Promise<ToolResult> => {
    const name = requireString(args, 'name', 120);
    const relation = optionalString(args, 'relation', 80);

    const rawBirthday = optionalString(args, 'birthday', 20);
    const birthday = rawBirthday === null ? null : parseBirthday(rawBirthday);
    if (rawBirthday !== null && birthday === null) {
      return {
        ok: false,
        error: `"${rawBirthday}" no es un cumpleaños válido. Usa MM-DD (03-12) o YYYY-MM-DD.`,
      };
    }

    // Only what the model sent is written, the convention of every update here: telling
    // the birthday must not wipe the notes.
    const patch: Record<string, unknown> = {};
    if (relation !== null) patch['relation'] = relation;
    if (args['notes'] !== undefined) patch['notes'] = optionalString(args, 'notes', MAX_NOTES);
    if (birthday !== null) {
      patch['birthday_month'] = birthday.month;
      patch['birthday_day'] = birthday.day;
      // A birthday said without the year keeps the year already stored, if any.
      if (birthday.year !== null) patch['birth_year'] = birthday.year;
    }

    const added = parseAliases(args['aliases']);
    const removed = parseAliases(args['remove_aliases']);

    const people = await ctx.db.select<PersonRow>('people', {
      columns: 'id,name,relation,aliases',
      filters: { user_id: `eq.${ctx.userId}` },
      order: 'updated_at.desc',
      limit: MAX_PEOPLE_SCANNED,
    });
    const isNew = args['is_new'] === true || args['is_new'] === 'true';
    const isSame = args['is_new'] === false || args['is_new'] === 'false';

    if (isNew) {
      const clash = people.find((person) =>
        [person.name, ...(person.aliases ?? [])].some((known) => sameName(known, name)),
      );
      if (clash) {
        return {
          ok: false,
          error:
            `"${name}" ya es ${describe(clash)}, por nombre o por apodo. Para apuntar a otra ` +
            'persona dale un nombre que las distinga ("Marta del trabajo") y vuelve a llamarme.',
        };
      }
      return insertPerson(name, { ...patch, aliases: mergeAliases([], added, removed, name) }, ctx);
    }

    const { match, ambiguous } = findByName(name, people);
    if (ambiguous.length > 0) {
      return {
        ok: false,
        error:
          `"${name}" encaja con varias personas: ${ambiguous.map(describe).join(', ')}. ` +
          'Pregúntale de quién habla y vuelve a llamarme con el nombre exacto.',
      };
    }
    if (!match) {
      return insertPerson(name, { ...patch, aliases: mergeAliases([], added, removed, name) }, ctx);
    }

    // Same name, different relation: probably someone else. Overwriting would turn the
    // sister into a colleague without anything looking wrong, so it asks.
    if (!isSame && relation !== null && match.relation && !sameName(match.relation, relation)) {
      return {
        ok: false,
        error:
          `Ya tiene a ${describe(match)}, y ahora dices "${relation}". Pregúntale si es la ` +
          'misma persona: si lo es, vuelve a llamarme con is_new=false; si es otra, con ' +
          'is_new=true y un nombre que las distinga.',
      };
    }

    if (added.length > 0 || removed.length > 0) {
      patch['aliases'] = mergeAliases(match.aliases ?? [], added, removed, match.name);
    }
    // Touched even with an empty patch: being mentioned is what keeps someone in the
    // injected index, which is ordered by it.
    patch['updated_at'] = new Date().toISOString();
    const updated = await ctx.db.update<PersonRow>(
      'people',
      { id: `eq.${match.id}`, user_id: `eq.${ctx.userId}` },
      patch,
    );
    const person = updated[0];
    if (!person) return { ok: false, error: `No he podido actualizar a ${match.name}.` };
    return { ok: true, data: { ...summarize(person), already_saved: true } };
  },
};

/** Tool that lists people with everything stored, filtered by a loose search. */
export const listPeople: ToolDefinition = {
  name: 'list_people',
  description:
    'Las personas de su entorno con todo lo guardado: relación, notas y cumpleaños. El ' +
    'nombre y la relación ya te llegan en el contexto; llámala para lo demás (las notas ' +
    'de alguien, cuándo es un cumpleaños, quién es de su familia) o para el id antes de ' +
    'borrar.',
  parameters: {
    type: 'object',
    properties: {
      query: {
        type: 'string',
        description:
          'Busca en el nombre, la relación y las notas, sin necesidad de que coincida exacto. ' +
          'Varias alternativas separadas por comas: "hermana, familia".',
      },
      limit: { type: 'integer', description: 'Máximo de personas a devolver. Por defecto 20.' },
    },
    required: [],
  },
  mutates: false,
  requiresConfirmation: false,
  handler: async (args, ctx): Promise<ToolResult> => {
    const query = optionalString(args, 'query', 200);
    const alternatives = query === null ? [] : parseQuery(query);
    const limit = optionalInt(args, 'limit', 1, 50) ?? 20;

    const rows = await ctx.db.select<PersonRow>('people', {
      filters: { user_id: `eq.${ctx.userId}` },
      order: 'updated_at.desc',
      limit: alternatives.length > 0 ? MAX_SEARCHED_ROWS : limit,
    });
    const people = (
      alternatives.length > 0
        ? rows.filter((person) =>
            matchesQuery(
              alternatives,
              [person.name, ...(person.aliases ?? []), person.relation, person.notes]
                .filter(Boolean)
                .join(' '),
            ),
          )
        : rows
    ).slice(0, limit);

    return {
      ok: true,
      data: {
        count: people.length,
        people: people.map(summarize),
        ...(alternatives.length > 0 && people.length === 0 ? { note: EMPTY_SEARCH_NOTE } : {}),
      },
    };
  },
};

/** Tool that deletes a person and everything stored about them, behind a confirmation. */
export const deletePerson: ToolDefinition = {
  name: 'delete_person',
  description:
    'Borra a una persona y todo lo guardado de ella. Es para lo que se apuntó mal o ' +
    'duplicado. Necesitas el id exacto: llama antes a list_people.',
  parameters: {
    type: 'object',
    properties: {
      person_id: { type: 'string', description: 'El id (uuid) devuelto por list_people.' },
    },
    required: ['person_id'],
  },
  mutates: true,
  requiresConfirmation: true,
  confirmationPrompt: async (args, ctx) => {
    const personId = typeof args['person_id'] === 'string' ? args['person_id'] : '';
    const rows = await ctx.db.select<PersonRow>('people', {
      columns: 'id,name,relation',
      filters: { id: `eq.${personId}`, user_id: `eq.${ctx.userId}` },
      limit: 1,
    });
    const person = rows[0];
    return person ? `¿Borro a ${describe(person)} y lo que tengo de ella?` : '¿Borro a esa persona?';
  },
  handler: async (args, ctx): Promise<ToolResult> => {
    const personId = requireString(args, 'person_id', 64);
    // The user_id filter is not decorative: same reason as in delete_task.
    const deleted = await ctx.db.delete<PersonRow>('people', {
      id: `eq.${personId}`,
      user_id: `eq.${ctx.userId}`,
    });
    const person = deleted[0];
    if (!person) {
      return {
        ok: false,
        error: `No existe ninguna persona con id ${personId}. Llama a list_people para ver las reales.`,
      };
    }
    return { ok: true, data: { deleted: true, name: person.name } };
  },
};

/**
 * Loads the people injected into every message: name and relation, most recently
 * mentioned first.
 *
 * It never throws. Every message reads this, so a missing table (the schema not re-run
 * after deploying phase 27) or a failed query must cost the people section, not the reply.
 *
 * @param db - The database client.
 * @param userId - The user whose people to load.
 * @param [limit=40] - The most people to inject.
 * @return The people, or an empty list when they could not be read.
 */
export async function loadPeople(db: Db, userId: string, limit = 40): Promise<PersonRow[]> {
  try {
    return await db.select<PersonRow>('people', {
      columns: 'id,name,relation,aliases',
      filters: { user_id: `eq.${userId}` },
      order: 'updated_at.desc',
      limit,
    });
  } catch (error) {
    console.warn(
      JSON.stringify({
        event: 'people_load_failed',
        reason: error instanceof Error ? error.message : String(error),
      }),
    );
    return [];
  }
}

/** Someone whose birthday falls on a day the briefing looks at. */
export interface BirthdayToday {
  name: string;
  /** The local date it falls on, `YYYY-MM-DD`. */
  date: string;
  /** The age they turn, when the birth year is known. */
  age: number | null;
}

/**
 * Reads whose birthdays fall on the given local dates.
 *
 * One query by month (`in.(...)`), then the exact days in code with `birthdaysOn`, which
 * is what puts a 29 February birthday on the 28th in common years. Like `loadPeople` it
 * never throws: the briefing it feeds must go out even if the people table is missing.
 *
 * @param db - The database client.
 * @param userId - The user whose people to read.
 * @param dates - Local dates, `YYYY-MM-DD` (the briefing passes today and tomorrow).
 * @return The birthdays, in the order of `dates`; empty when they could not be read.
 */
export async function loadBirthdays(
  db: Db,
  userId: string,
  dates: string[],
): Promise<BirthdayToday[]> {
  const wanted = dates.map((date) => ({ date, days: birthdaysOn(date) }));
  const months = [...new Set(wanted.flatMap(({ days }) => days.map((day) => day.month)))];
  if (months.length === 0) return [];

  let rows: PersonRow[];
  try {
    rows = await db.select<PersonRow>('people', {
      columns: 'name,birthday_month,birthday_day,birth_year',
      filters: { user_id: `eq.${userId}`, birthday_month: `in.(${months.join(',')})` },
      order: 'name.asc',
      limit: 100,
    });
  } catch (error) {
    console.warn(
      JSON.stringify({
        event: 'birthdays_load_failed',
        reason: error instanceof Error ? error.message : String(error),
      }),
    );
    return [];
  }

  return wanted.flatMap(({ date, days }) =>
    rows
      .filter((person) =>
        days.some((day) => person.birthday_month === day.month && person.birthday_day === day.day),
      )
      .map((person) => ({
        name: person.name,
        date,
        age: ageTurning(person.birth_year, Number(date.slice(0, 4))),
      })),
  );
}

async function insertPerson(
  name: string,
  patch: Record<string, unknown>,
  ctx: ToolContext,
): Promise<ToolResult> {
  const person = await ctx.db.insert<PersonRow>('people', { user_id: ctx.userId, name, ...patch });
  return { ok: true, data: summarize(person) };
}

/** How many nicknames one person can carry: plenty, and a bound on the injected line. */
const MAX_ALIASES = 5;

/**
 * Reads a list of nicknames the model sent.
 *
 * @param raw - The argument as it arrived.
 * @return The trimmed, non-empty nicknames, each cut at 40 characters; empty when none.
 */
function parseAliases(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [];
  return raw
    .filter((item): item is string => typeof item === 'string')
    .map((item) => item.trim().slice(0, 40))
    .filter((item) => nameWords(item).length > 0);
}

/**
 * Merges nicknames into the stored ones: adds the new, drops the removed, never repeats one
 * (compared by words, so "Pepe" and "pepe" are one) and never stores the name itself.
 *
 * @param current - The nicknames already stored.
 * @param added - Nicknames to add.
 * @param removed - Nicknames to drop.
 * @param name - The person's name, which is not a nickname of itself.
 * @return The merged list, at most `MAX_ALIASES`, newest last.
 */
function mergeAliases(
  current: string[],
  added: string[],
  removed: string[],
  name: string,
): string[] {
  const merged: string[] = [];
  for (const alias of [...current, ...added]) {
    if (sameName(alias, name) || removed.some((gone) => sameName(gone, alias))) continue;
    if (merged.some((kept) => sameName(kept, alias))) continue;
    merged.push(alias);
  }
  return merged.slice(-MAX_ALIASES);
}

function sameName(a: string, b: string): boolean {
  return nameWords(a).join(' ') === nameWords(b).join(' ');
}

function describe(person: Pick<PersonRow, 'name' | 'relation'>): string {
  return person.relation ? `${person.name} (${person.relation})` : person.name;
}

/**
 * Builds the view of a person the model reads. Empty fields are not named.
 *
 * @param person - The person row.
 * @return The summary.
 */
function summarize(person: PersonRow) {
  const birthday =
    person.birthday_month !== null && person.birthday_day !== null
      ? formatBirthday({
          month: person.birthday_month,
          day: person.birthday_day,
          year: person.birth_year,
        })
      : null;
  return {
    id: person.id,
    name: person.name,
    ...(person.relation ? { relation: person.relation } : {}),
    ...(person.aliases?.length ? { aliases: person.aliases } : {}),
    ...(person.notes ? { notes: person.notes } : {}),
    ...(birthday ? { birthday } : {}),
  };
}
