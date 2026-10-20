import type { Env } from '../types';
import type { SearchProvider } from './provider';
import { SearchError } from './provider';
import { TavilySearch } from './tavily';

/**
 * The search providers this build knows how to reach.
 *
 * There is only one today, so the list exists for what happens next rather than for what
 * is here: these free tiers move fast (Brave's was the recommended one six months ago and
 * is now metered billing), and the point of the interface is that swapping is a variable
 * and a key, not a refactor.
 */
export const SEARCH_PROVIDERS = ['tavily'] as const;
/** The name of one of `SEARCH_PROVIDERS`. */
export type SearchProviderName = (typeof SEARCH_PROVIDERS)[number];

/**
 * Checks whether a string names a known search provider.
 *
 * @param value - The raw configured value.
 * @return True when it is one of `SEARCH_PROVIDERS`.
 */
export function isSearchProviderName(value: string): value is SearchProviderName {
  return (SEARCH_PROVIDERS as readonly string[]).includes(value);
}

/**
 * Checks whether search is usable at all.
 *
 * Asked before building the prompt: with no key the assistant has to go back to saying
 * it cannot search, and promising a search it cannot run is worse than not having the
 * feature. Same reasoning as `seesImages` (see docs/domains/inputs.md).
 *
 * @param env - The Worker environment.
 * @return True when `TAVILY_API_KEY` is set and not blank.
 */
export function searchConfigured(env: Env): boolean {
  return Boolean(env.TAVILY_API_KEY?.trim());
}

/**
 * Builds the search provider.
 *
 * @param env - The Worker environment, with `TAVILY_API_KEY`.
 * @return A Tavily-backed search provider.
 * @throws SearchError With kind 'auth' when the key is missing.
 */
export function createSearchProvider(env: Env): SearchProvider {
  const apiKey = env.TAVILY_API_KEY?.trim();
  if (!apiKey) {
    throw new SearchError(
      'auth',
      'Falta el secret TAVILY_API_KEY para buscar en internet.',
    );
  }
  return new TavilySearch(apiKey);
}
