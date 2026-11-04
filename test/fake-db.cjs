/**
 * @fileoverview An in-memory stand-in for the `Db` client (src/db/client.ts), enough for
 * the tools' handlers: `select`, `insert`, `update`, `delete` with PostgREST `eq.` and
 * `in.(...)` filters. Ordering is by `updated_at` descending when asked, insertion
 * otherwise; columns are not projected (the handlers only read what they asked for).
 */

let sequence = 0;

/**
 * Checks one row against PostgREST-style filters.
 *
 * @param {Object} row - The row.
 * @param {Object<string, string>} filters - Column to `eq.value` or `in.(a,b)`.
 * @return {boolean} True when every filter matches.
 */
function matches(row, filters = {}) {
  return Object.entries(filters).every(([column, expression]) => {
    const value = String(row[column]);
    if (expression.startsWith('eq.')) return value === expression.slice(3);
    const list = expression.match(/^in\.\((.*)\)$/);
    if (list) return list[1].split(',').includes(value);
    throw new Error(`fake-db: unsupported filter ${column}=${expression}`);
  });
}

/** In-memory tables keyed by name, with the `Db` methods the tools call. */
class FakeDb {
  constructor() {
    this.tables = {};
    this.failing = new Set();
  }

  /**
   * Makes every call on a table throw, as a missing table does in production.
   *
   * @param {string} table - The table name.
   */
  fail(table) {
    this.failing.add(table);
  }

  rows(table) {
    if (this.failing.has(table)) throw new Error(`relation "${table}" does not exist`);
    this.tables[table] ??= [];
    return this.tables[table];
  }

  async select(table, options = {}) {
    let rows = this.rows(table).filter((row) => matches(row, options.filters));
    if (options.order?.startsWith('updated_at.desc')) {
      rows = [...rows].sort((a, b) => b.updated_at.localeCompare(a.updated_at));
    }
    return rows.slice(0, options.limit ?? rows.length).map((row) => ({ ...row }));
  }

  async insert(table, row) {
    sequence += 1;
    const stamp = new Date(Date.UTC(2026, 0, 1, 0, 0, sequence)).toISOString();
    const stored = {
      id: `id-${sequence}`,
      relation: null,
      aliases: [],
      notes: null,
      birthday_month: null,
      birthday_day: null,
      birth_year: null,
      created_at: stamp,
      updated_at: stamp,
      ...row,
    };
    this.rows(table).push(stored);
    return { ...stored };
  }

  async update(table, filters, patch) {
    const hit = this.rows(table).filter((row) => matches(row, filters));
    for (const row of hit) Object.assign(row, patch);
    return hit.map((row) => ({ ...row }));
  }

  async delete(table, filters) {
    const all = this.rows(table);
    const hit = all.filter((row) => matches(row, filters));
    this.tables[table] = all.filter((row) => !hit.includes(row));
    return hit.map((row) => ({ ...row }));
  }
}

module.exports = { FakeDb };
