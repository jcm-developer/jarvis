/**
 * @fileoverview A minimal PostgREST client (Supabase's REST API).
 *
 * Written by hand instead of using `@supabase/supabase-js` for the same reason as in
 * the LLM layer: the Worker only needs four operations across six tables, and the SDK
 * drags weight and Node dependencies into the bundle.
 *
 * It always connects as `service_role`, which bypasses RLS. That is the only credential
 * allowed to touch these tables, and it lives exclusively as a secret in Cloudflare.
 */

/**
 * A failed Supabase request. The message names the verb and table; `status` is the HTTP
 * status when the server answered at all.
 */
export class DbError extends Error {
  constructor(
    message: string,
    readonly status?: number,
  ) {
    super(message);
    this.name = 'DbError';
  }
}

/** Filters in PostgREST syntax: { status: 'eq.pending' }. */
export type Filters = Record<string, string>;

/** Options for `Db.select`. */
export interface SelectOptions {
  filters?: Filters;
  /** PostgREST ordering, e.g. 'due_at.asc.nullslast'. */
  order?: string;
  limit?: number;
  /** Comma-separated column list; all columns when omitted. */
  columns?: string;
}

/** Deliberately low: several queries in a row must fit the global budget. */
const TIMEOUT_MS = 6_000;

/** The database client: the handful of PostgREST operations the Worker uses. */
export class Db {
  private readonly restUrl: string;

  /**
   * Creates a client for one Supabase project.
   *
   * @param url - The project URL, with or without a trailing slash.
   * @param serviceRoleKey - The `service_role` key, sent on every request.
   */
  constructor(
    url: string,
    private readonly serviceRoleKey: string,
  ) {
    this.restUrl = `${url.replace(/\/+$/, '')}/rest/v1`;
  }

  /**
   * Reads rows from a table.
   *
   * @param table - The table name.
   * @param [options={}] - Filters, order, limit and columns.
   * @return The matching rows.
   */
  async select<T>(table: string, options: SelectOptions = {}): Promise<T[]> {
    const params = new URLSearchParams();
    params.set('select', options.columns ?? '*');
    for (const [column, expression] of Object.entries(options.filters ?? {})) {
      params.set(column, expression);
    }
    if (options.order) params.set('order', options.order);
    if (options.limit !== undefined) params.set('limit', String(options.limit));

    return this.request<T[]>(`${table}?${params.toString()}`, { method: 'GET' });
  }

  /**
   * Inserts one row and returns it as stored.
   *
   * @param table - The table name.
   * @param row - The column values to insert.
   * @return The inserted row, with its defaults filled in.
   * @throws DbError When the request fails or no row comes back.
   */
  async insert<T>(table: string, row: Record<string, unknown>): Promise<T> {
    const rows = await this.request<T[]>(table, {
      method: 'POST',
      headers: { Prefer: 'return=representation' },
      body: JSON.stringify(row),
    });
    const inserted = rows[0];
    if (!inserted) throw new DbError(`insert en ${table} no devolvió fila`);
    return inserted;
  }

  /**
   * Inserts several rows in a single request.
   *
   * `return=minimal`: they are not asked back. One conversation turn is five or six
   * rows we already hold in memory; fetching them again only adds latency.
   *
   * @param table - The table name.
   * @param rows - The rows to insert; an empty list makes no request.
   */
  async insertMany(table: string, rows: Record<string, unknown>[]): Promise<void> {
    if (rows.length === 0) return;
    await this.request<unknown>(table, {
      method: 'POST',
      headers: { Prefer: 'return=minimal' },
      body: JSON.stringify(rows),
    });
  }

  /**
   * Inserts a row, or merges it into the existing one on the uniquely constrained column
   * named in `onConflict`.
   *
   * @param table - The table name.
   * @param row - The column values to write.
   * @param onConflict - The unique column (or columns) that identifies the existing row.
   * @return The resulting row.
   * @throws DbError When the request fails or no row comes back.
   */
  async upsert<T>(table: string, row: Record<string, unknown>, onConflict: string): Promise<T> {
    const rows = await this.request<T[]>(`${table}?on_conflict=${onConflict}`, {
      method: 'POST',
      headers: { Prefer: 'return=representation,resolution=merge-duplicates' },
      body: JSON.stringify(row),
    });
    const upserted = rows[0];
    if (!upserted) throw new DbError(`upsert en ${table} no devolvió fila`);
    return upserted;
  }

  /**
   * Patches every row matching the filters.
   *
   * @param table - The table name.
   * @param filters - PostgREST filters selecting the rows.
   * @param patch - The columns to change.
   * @return The updated rows.
   */
  async update<T>(table: string, filters: Filters, patch: Record<string, unknown>): Promise<T[]> {
    const params = new URLSearchParams(filters);
    return this.request<T[]>(`${table}?${params.toString()}`, {
      method: 'PATCH',
      headers: { Prefer: 'return=representation' },
      body: JSON.stringify(patch),
    });
  }

  /**
   * Deletes the rows matching the filters and returns them.
   *
   * `returning: 'minimal'` for bulk deletes: purging a long history would return
   * hundreds of rows nobody is going to read.
   *
   * @param table - The table name.
   * @param filters - PostgREST filters selecting the rows.
   * @param [options={}] - `returning: 'minimal'` to skip sending the rows back.
   * @return The deleted rows, or an empty list with `returning: 'minimal'`.
   */
  async delete<T>(
    table: string,
    filters: Filters,
    options: { returning?: 'representation' | 'minimal' } = {},
  ): Promise<T[]> {
    const params = new URLSearchParams(filters);
    return this.request<T[]>(`${table}?${params.toString()}`, {
      method: 'DELETE',
      headers: { Prefer: `return=${options.returning ?? 'representation'}` },
    });
  }

  /**
   * Sends one authenticated request to the REST API and parses the JSON answer.
   *
   * @param path - Table plus query string, relative to `/rest/v1`.
   * @param init - Method, extra headers and body.
   * @return The parsed body, or an empty list when the body is empty.
   * @throws DbError When Supabase is unreachable, answers non-2xx or returns non-JSON.
   */
  private async request<T>(path: string, init: RequestInit): Promise<T> {
    // The verb and the table go into every DbError, and that is not decoration: what the
    // user reads is "lo tienes en los logs", and a line that only says "Supabase 404" does
    // not say which of the four queries a turn makes was the one that broke. The query
    // string is cut off: it carries filters, and those carry ids.
    const where = `${init.method ?? 'GET'} ${path.split('?')[0]}`;

    let response: Response;
    try {
      response = await fetch(`${this.restUrl}/${path}`, {
        ...init,
        headers: {
          apikey: this.serviceRoleKey,
          Authorization: `Bearer ${this.serviceRoleKey}`,
          'Content-Type': 'application/json',
          ...(init.headers as Record<string, string> | undefined),
        },
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
    } catch (error) {
      const detail = error instanceof Error ? error.message : String(error);
      throw new DbError(`${where}: no se pudo alcanzar Supabase: ${detail}`);
    }

    if (!response.ok) {
      const detail = await response.text().catch(() => '');
      throw new DbError(
        `${where}: Supabase ${response.status}: ${detail.slice(0, 300)}`,
        response.status,
      );
    }

    // DELETE and PATCH without representation return an empty body.
    const text = await response.text();
    if (!text) return [] as unknown as T;

    try {
      return JSON.parse(text) as T;
    } catch {
      throw new DbError(`${where}: Supabase devolvió algo que no era JSON`);
    }
  }
}
