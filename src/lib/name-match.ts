/**
 * @fileoverview Finding the row a name refers to, by words: "el Jarvis" is the project
 * "Jarvis", "David" is the person "David García".
 *
 * Shared by the registers that upsert by name (projects, people). Both have the same
 * failure to avoid: a wrong guess is not a wrong answer, it is a second row for something
 * that already exists, with half its data in each. So when several rows fit, none is
 * returned and the model asks.
 */

/** A row that can be found by its name, or by any of its aliases (a person's nicknames). */
export interface Named {
  name: string;
  aliases?: string[] | null;
}

/** The outcome of a lookup: one match, several candidates, or nothing. */
export interface NameMatch<T extends Named> {
  match: T | null;
  ambiguous: T[];
}

/**
 * Splits a name into normalised words: no accents, lower case, letters and digits only.
 *
 * @param value - The name.
 * @return Its words, in order.
 */
export function nameWords(value: string): string[] {
  return value
    .normalize('NFD')
    .replace(/\p{Diacritic}/gu, '')
    .toLowerCase()
    .split(/[^a-z0-9ñ]+/)
    .filter((word) => word.length > 0);
}

/**
 * Finds the row a name refers to.
 *
 * Each row is tried by its name and by every alias ("Pepe" finds José). An exact match
 * (same words in the same order) wins, unless two rows match exactly, which is ambiguous:
 * a nickname two people share. Otherwise a row matches when every meaningful word of one
 * name is in the other, which is what makes "David" find "David García" and "el Jarvis"
 * find "Jarvis". Words of one or two letters do not count ("la", "de", "el"): on their own
 * they would make every name match.
 *
 * @param name - The name as the model sent it.
 * @param rows - The candidates, in the order they should be preferred.
 * @return The single match, or every candidate when several fit; both empty when none do.
 */
export function findByName<T extends Named>(name: string, rows: T[]): NameMatch<T> {
  const wanted = nameWords(name);
  if (wanted.length === 0) return { match: null, ambiguous: [] };

  const exact: T[] = [];
  const partial: T[] = [];
  for (const row of rows) {
    const names = [row.name, ...(row.aliases ?? [])]
      .map(nameWords)
      .filter((words) => words.length > 0);
    if (names.some((words) => words.join(' ') === wanted.join(' '))) exact.push(row);
    else if (names.some((words) => contains(wanted, words) || contains(words, wanted))) {
      partial.push(row);
    }
  }

  if (exact.length === 1) return { match: exact[0]!, ambiguous: [] };
  if (exact.length > 1) return { match: null, ambiguous: exact };
  if (partial.length === 1) return { match: partial[0]!, ambiguous: [] };
  return { match: null, ambiguous: partial };
}

/**
 * Checks whether every meaningful word of `inner` is in `outer`.
 *
 * @param inner - The words that must all be present.
 * @param outer - The words to look them up in.
 * @return True when `inner` has meaningful words and all of them are in `outer`.
 */
function contains(inner: string[], outer: string[]): boolean {
  const meaningful = inner.filter((word) => word.length > 2);
  if (meaningful.length === 0) return false;
  return meaningful.every((word) => outer.includes(word));
}
