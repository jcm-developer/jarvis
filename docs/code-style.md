# Code style

How code and comments are written in this repository. Read it before writing or editing
code. It owns every rule about comments, docblocks, naming and language; other docs link
here instead of restating them.

## Language

- **English** for code, identifiers, comments, docs and commit messages.
- **Spanish** only for what a person or the model reads: text sent over Telegram or the
  voice page, the system prompt (`src/prompts/system.ts`), tool `description` fields and
  the `error` strings returned to the model. That is product, not code: translating it
  changes how the bot sounds. Never "fix" those strings into English.
- Log lines (`console.*`) are operator-facing. Existing ones are partly Spanish; new ones
  go in English, and a line you rewrite switches to English.

## Naming and layout

- Files are kebab-case (`relative-time.ts`, `event-alerts.ts`).
- Everything that talks to the outside world (LLM, STT, TTS, Telegram, Supabase, Google
  Calendar, search, page reader) lives in its own directory with the same three parts:
  - `provider.ts`: the interface and the shared error type.
  - `index.ts`: picks the implementation from an env var.
  - one file per implementation (`openai.ts`, `workers-ai.ts`, `tavily.ts`...).

  Switching provider must be an env var, never a code change outside that directory.
- Tools: one file per domain under `src/tools/` (`tasks.ts`, `calendar.ts`...), registered
  in `src/tools/registry.ts`.
- Pure, dependency-free logic (dates, intervals, text matching) goes in `src/lib/`, so it can
  be compiled and exercised on its own (see "Testing" in [operations.md](operations.md)).

## Tests

- One file per module or concern under `test/`, named `<module>.test.cjs`, CommonJS, with
  `node:test` and `node:assert/strict` only. They load the compiled module with `load()` from
  `test/helpers.cjs`, never from `src/` directly.
- Fixed instants and an explicit zone (`MADRID`) in every date test; never `new Date()` for
  the moment under test. Clock-change days and month and year ends are the cases worth having.
- A test name says the behaviour in a sentence ("weekdays skip the weekend"), not the function.

## Comments

Two kinds only:

1. **Docblocks** (`/** */`) directly above a declaration, in the format below.
2. **Inline `//` comments** inside a body, explaining the **why**: what was tried before,
   what failed in production, why it is not done the obvious way. A comment that restates
   the next line is noise; delete it.

Rules for both:

- **Never an em dash (U+2014)** anywhere: comments, docs, commits and Spanish product strings
  too. Use a comma, colon, semicolon, period or parentheses. `check-docs` fails on it in any
  tracked file.
- A comment that documents a declaration is always a `/** */` docblock, never `//`.
- No loose `TODO` comments: either do it or add it to [roadmap.md](roadmap.md).
- Do not comment the refactor itself ("moved from X", "renamed"): that belongs in the commit
  message. History that explains a *current* choice ("it lived in X and drifted") is fine.
- Point to docs by path (`docs/domains/calendar.md`), never by section number or line.

### Docblocks (Google JSDoc style, TypeScript flavour)

Every exported function, class, method, interface, type and constant carries one. New code
adds it; when you touch an export without one, add it. Non-exported functions follow the
same format whenever they have a docblock, and get one when their purpose or contract is
not obvious from the name.

**Functions and methods:**

- A **summary sentence** in the third person, starting with a verb ("Returns", "Builds",
  "Checks", "Sends"), ending in a period.
- Further paragraphs, if any, hold the **why**: invariants, traps, what failed before.
- A blank ` *` line before the tags.
- `@param name - Description.` One per parameter, in signature order. The description
  starts with a capital and ends with a period. No `{type}`: the signature declares it and
  `tsc` checks it. Optional parameters: `[name]`; with a default: `[name=value]`.
  Destructured objects: `@param args - ...` then `@param args.member - ...`.
- `@return Description.` Never `@returns`. Omit it when the function returns nothing
  (`void`, `Promise<void>`).
- `@throws ErrorClass When...` only when throwing is part of the contract callers rely on.
- Line width 100. Continuation lines of a tag are indented 4 spaces after the `*`.

**Interfaces, types, classes and constants:** a summary that says what it is (a noun phrase
is fine), plus the why when there is one. Fields and short constants: a single-line
`/** ... */` is enough. Fields whose meaning is obvious from the name need nothing.

**Module overview:** a file may open with a `@fileoverview` docblock describing what the
module is for and why it is shaped that way. It goes before the first declaration and is
separated from it by a blank line, so it is never mistaken for that declaration's docblock.

```ts
/**
 * @fileoverview Interval arithmetic: what is busy and what is left free.
 *
 * Everything is epoch milliseconds. Time zones are resolved before reaching this module
 * (`localtime.ts`): mixing both concerns is what makes a gap show up an hour off on the
 * two clock-change days.
 */

/** A half-open span of time, in epoch milliseconds. */
export interface Interval {
  start: number;
  end: number;
}

/**
 * Checks whether two intervals actually clash.
 *
 * Touching is not overlapping: a 10:00-11:00 appointment and an 11:00-12:00 one are back
 * to back. Google returns events that end exactly when the window starts as being "inside
 * the range", so the comparisons have to be strict.
 *
 * @param a - The first interval.
 * @param b - The second interval.
 * @return True when the intervals share at least one millisecond.
 */
export function overlaps(a: Interval, b: Interval): boolean { ... }

/**
 * Returns the free stretches inside a window once the busy time is subtracted.
 *
 * @param window - The range to search, already clipped to the user's day.
 * @param busy - Busy intervals; they may overlap, touch or spill outside the window.
 * @param minMs - The shortest gap worth returning.
 * @return The gaps, in order, each at least `minMs` long.
 */
export function freeGaps(window: Interval, busy: Interval[], minMs: number): Interval[] { ... }

/** Total budget per message: `waitUntil()` gets 30 s and the rest is margin. */
const TOTAL_BUDGET_MS = 27_000;
```

## TypeScript

- Strict mode as configured in `tsconfig.json` (`noUncheckedIndexedAccess` included).
- **Zero new dependencies.** `hono` is the only runtime dependency. The Supabase and LLM
  clients are hand-written on purpose: the SDKs drag weight and Node dependencies into the
  Worker bundle and we use a handful of operations. Do not add `@supabase/supabase-js`,
  `openai`, Zod or similar. The reasons are in [decisions.md](decisions.md).
- Tool argument validation is hand-written with the helpers in `src/tools/types.ts`. SQL is
  never built from model text.
- Tool errors never throw to the user: a handler returns `{ ok: false, error }` so the
  model can correct itself on the next loop iteration.
