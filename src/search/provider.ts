/**
 * @fileoverview The web-search contract. Same criterion as the LLM and STT layers: the
 * rest of the code does not know who searches.
 *
 * This is the first third party we do not control sitting inside a message's budget, and
 * the interface is shaped by that: the result is bounded by design (a handful of results,
 * each a snippet) because "a page" is not something a 27 s turn can afford to read.
 */

/** One web search hit. */
export interface SearchResult {
  title: string;
  url: string;
  /** An extract the provider already pulled out for us. Never the whole page. */
  snippet: string;
  /**
   * When the provider knows it. Say the date, do not imply "now" (see
   * docs/domains/dates.md).
   */
  publishedAt: string | null;
}

/** Per-call knobs for `SearchProvider.search`. */
export interface SearchOptions {
  /** Cap for this call. Set by the message's global budget. */
  timeoutMs?: number;
  maxResults?: number;
}

/** A web search engine behind some provider's API. */
export interface SearchProvider {
  readonly name: string;
  /**
   * Runs a web search.
   *
   * @param query - The search text, as the model wrote it.
   * @param [options] - Time cap and maximum number of results.
   * @return The hits, each with a snippet and never the whole page.
   */
  search(query: string, options?: SearchOptions): Promise<SearchResult[]>;
}

/** What went wrong with a search, coarse enough to pick the message for the model. */
export type SearchErrorKind = 'auth' | 'quota' | 'upstream';

/** A failed search, carrying its kind. */
export class SearchError extends Error {
  constructor(
    readonly kind: SearchErrorKind,
    message: string,
  ) {
    super(message);
    this.name = 'SearchError';
  }

  /**
   * Returns the error text for the tool result.
   *
   * What the MODEL reads, not the user. It comes back as `{ok:false, error}` so the
   * model can word its own excuse and offer what it can still do.
   *
   * @return A Spanish explanation of the failure, chosen by its kind.
   */
  get toolMessage(): string {
    switch (this.kind) {
      case 'auth':
        return 'No puedo buscar en internet: falta la clave del buscador en la configuración.';
      case 'quota':
        return 'Se ha agotado la cuota mensual de búsquedas. No puedo buscar hasta que se renueve.';
      case 'upstream':
        return 'El buscador está fallando ahora mismo. Dilo y ofrécele intentarlo más tarde.';
    }
  }
}
