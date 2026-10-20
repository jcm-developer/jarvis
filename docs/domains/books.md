# Reading log

## Purpose

Phase 24. "Me he leído tal, un 5" goes in as a row; "recomiéndame algo" reads the rows back and
argues from them. No outside service, so the interesting decisions are about what not to build.

## Key files

| File | Role |
|---|---|
| `src/tools/books.ts` | `log_book`, `list_books`, `delete_book`, `findBook` |
| `src/prompts/system.ts` | The recommendation rules |

## Data

`books` ([database.md](../database.md)): `title`, `author`, `status` (read, reading, pending,
abandoned), `rating` 1-5, `topics`, `notes`.

**Three columns are the feature: `rating`, `notes`, `topics`.** ISBN, pages and publisher are
metadata anybody can look up and none of it improves the next recommendation; the mark, what he
said about it and what it was about do. `topics` are written by the model.

## Tools

| Tool | Parameters and behaviour |
|---|---|
| `log_book` | `title`, `author`, `status` (default read), `rating`, `topics`, `notes`. Updates an existing book instead of duplicating; a rating with no status implies read |
| `list_books` | `status`, `query`, `limit` (30, max 100). Ordered by rating, then recency |
| `delete_book` | `book_id`. Confirms first |

## Invariants

- **There is no `recommend_books` tool, by design.** Recommending is the model reading the shelf
  and arguing; a tool would return the same rows as `list_books`. What was needed is a rule: **read
  the shelf before recommending** (asked cold, it recommends from the conversation, which does not
  contain the book from April). It never repeats a book already on the shelf, and low marks and
  abandoned books count as much as the favourites.
- **`log_book` matches titles itself**, accents and punctuation stripped; containment counts from 6
  characters up, so "El nombre del viento" matches its long edition title but "It" does not swallow
  everything.
- **A mark implies it was read**: the handler corrects it, the prompt does not have to.
- **No `finished_on`**: the model does not compute dates, and "hace un par de años" would land wrong
  on a column that reads as fact. `created_at` is the honest version.
- **It does not store what it recommends** ("apúntame ese" puts it on the pending pile), and **the
  shelf is not injected** into the prompt: thirty books on every message for two book conversations
  a month is exactly the token cost to avoid ([decisions.md](../decisions.md) D15).
- With search configured, the rule tells the model to check an unsure title before saying it;
  without it, to keep quiet. An invented book gets caught for certain, at the bookshop.

## Related

[search.md](search.md), [projects.md](projects.md), [past.md](past.md).
