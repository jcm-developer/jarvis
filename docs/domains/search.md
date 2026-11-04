# Web search and page reading

## Purpose

Looking things up, split in two so each half lands on a surface that can pay for it (phase 20):

- **`search_web` returns snippets, not pages**: one request with a bounded token count. It fits in a
  turn.
- **`read_url` returns nothing to read**: it queues a job ([jobs.md](jobs.md)) and the summary
  arrives in its own message minutes later.

## Key files

| File | Role |
|---|---|
| `src/tools/search.ts` | `searchWeb` and `readUrl` tools |
| `src/search/` | `SearchProvider` interface, `searchConfigured`, Tavily client |
| `src/reader/` | `PageReader` interface, `ReaderError`, `cutToBytes`, Jina client |
| `src/cron/jobs.ts` | Runs the queued reads |

## Search

- **Provider: Tavily**, chosen on the shape of its free tier: 1,000 credits a month, renewed, no
  card ([decisions.md](../decisions.md) D12). `search_depth: 'basic'` costs 1 credit, about 33
  searches a day. The binding limit is ours: a search spends one of the three model rounds of a
  message.
- **Optional.** Without `TAVILY_API_KEY` the tool is not offered at all (`available` uses
  `searchConfigured`) and the prompt goes back to saying it cannot search. Both read the same
  switch so they cannot drift.
- **The token cost is decided in the tool**: `DEFAULT_RESULTS` 5 (the model may ask 1-8,
  `MAX_RESULTS`), snippets cut to `MAX_SNIPPET_CHARS` 400. About 500 tokens. Budget: `MAX_SEARCH_MS`
  8 s, not attempted below `MIN_SEARCH_MS` 3 s.
- **Tavily's written answer is not requested** (`include_answer: false`): relaying another model's
  summary as fact leaves no way to tell which one got it wrong. Our model cites the snippets.
- **Every result carries its url and date, and the set carries when it was read.** A search result
  is a snapshot; Friday's number presented as "now" on Sunday is the same lie as an invented day
  ([dates.md](dates.md)).

## Reading a page

- `read_url` accepts http(s) only and rejects local and private hosts. It queues
  `{url, question}` and tells the model the answer comes later.
- **Provider: Jina Reader** (`https://r.jina.ai/<url>`): markdown out, extraction included, works
  without a key. `JINA_API_KEY` is optional and only raises the rate limit.
- **Always offered, with or without Tavily.** The prompt's limit ("you cannot read a page
  yourself, delegate it to `read_url`") and the rule on links do not depend on `canSearchWeb`:
  they used to, and with no Tavily key the prompt denied a tool that was being offered.
- **Cut by bytes, and say so.** The text is cut UTF-8-safely to 16,000 bytes (bytes protect the
  token count; a naive slice splits accented letters). The reader returns a `truncated` flag and
  the summariser is told the text is partial: a model that does not know it is reading half a page
  invents the other half.
- It does not fight anti-bot systems: paywalls and challenges come back as an error, and the job
  reports that instead of pretending.

## The prompt rule

Shipping this meant splitting a line that had been true since phase 1 ("cannot search, open links
or read pages"). Searching is now something the model does; reading a page is something the
**system** does later, and the model never sees the text. So the prompt states the capability and
the limit together, or the model answers as though it had read the page.

## What is deliberately not here

- **No cache.** It was planned to save credits, which turned out not to be scarce. Whether queries
  repeat is measurable in `tool_call_logs` before adding a table.
- It does not read a page inside the conversation, and it does not search what it already knows
  (date, tasks, appointments).

## Related

[jobs.md](jobs.md), [books.md](books.md) (checks unsure titles with search),
[operations.md](../operations.md) (keys).
