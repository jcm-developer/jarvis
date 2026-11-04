# AGENTS.md

Entry point for every AI agent working in this repository. It is always loaded, so it stays
short: what Jarvis is, the rules that apply to every task, where the rest of the knowledge
lives, and how to keep that knowledge current.

## 1. How to work here

1. **Read this file, then only what the task needs.** The documentation is split by scope
   (Section 3). Open the docs for the area you are touching before writing code; do not read
   everything.
2. **These docs win over your defaults.** `AGENTS.md` and `docs/` are the source of truth for
   architecture, patterns and style. Process skills (`.claude/skills/`) say how to work, not
   what the rules are; on any conflict, these docs win.
3. **Read the why before proposing a redesign.** Many things that look improvable are the way
   they are for a reason already written down in [docs/decisions.md](docs/decisions.md) or in
   the domain doc. Check there first.
4. **Apply the rules silently.** Do not announce which rule you are applying.
5. **The code is ground truth.** When a doc and the code disagree, trust the code and fix the
   doc (Section 4). Do not invent directories, layers or conventions.
6. **Leave the docs as current as the code** (Section 4). A task is not done while a doc still
   describes the old behaviour.

## 2. Project

Jarvis is a personal assistant you talk to over Telegram (text, voice notes, photos) or from
a web voice page. An LLM agent decides which tools to run (tasks, alerts, Google Calendar,
memories, books, projects, web search) and answers in Spanish. A cron makes it proactive:
reminders, a daily briefing, appointment heads-ups, a weekly review.

**Single user** (a short whitelist at most). Not multi-tenant.

| Layer | Technology |
|---|---|
| Runtime | Cloudflare Workers, **free plan**, `hono` as the only runtime dependency |
| Database | Supabase (Postgres over PostgREST, hand-written client) |
| Ephemeral state | Cloudflare KV (`STATE` binding) |
| LLM | OpenAI `gpt-6-luna` behind `src/llm/` (Groq and NVIDIA also supported) |
| Speech | OpenAI Whisper (STT) and OpenAI TTS, Workers AI as alternatives |
| Calendar | Google Calendar via a service account |
| Search / reading | Tavily (search), Jina Reader (pages) |
| Deploy | Cloudflare Workers Builds: every push to `main` deploys to production |

<!-- check-docs: map -->
```
jarvis/
├── .claude/           # Project settings and the vendored project-standards skills
├── .githooks/         # commit-msg (format) and pre-commit (check-docs)
├── .github/           # Standards CI, issue and PR templates
├── AGENTS.md          # This file: global rules, doc map, doc maintenance
├── CLAUDE.md          # Imports AGENTS.md for Claude Code; holds no rules
├── README.md          # Human introduction and quick start
├── docs/              # All project knowledge, see Section 3
├── src/               # The Worker (file map in docs/architecture.md)
├── supabase/          # schema.sql: idempotent, re-run to migrate
├── scripts/           # logo.mjs (icons), check-docs.mjs (doc gate), test.mjs (npm test)
├── test/              # Regression suite (node:test) over the compiled src/
├── assets/            # Logo and app icons
├── tsconfig.test.json # CommonJS build of src/ for the tests, into .test-build/
└── wrangler.toml      # Worker config: vars, bindings, cron
```

## 3. Documentation map

Each kind of fact has exactly one home. Read the home before working in its area; update it
when the area changes.

| Home | Owns | Read it when |
|---|---|---|
| `AGENTS.md` | Global rules, doc map, doc maintenance, workflow, communication | Always (auto-loaded) |
| [docs/architecture.md](docs/architecture.md) | Request flow, file map, provider layers, agent loop, tool contract and catalogue, system prompt, confirmations, security | Touching the core, adding a file, a tool or a provider |
| [docs/code-style.md](docs/code-style.md) | Language, naming, comments, Google-style docblocks, TypeScript rules | Writing or editing any code |
| [docs/workflow.md](docs/workflow.md) | Issue format, commit format, closing comment | Starting, committing or closing a task |
| [docs/database.md](docs/database.md) | Tables, columns, invariants, history storage, migrations | Touching `supabase/` or `src/db/` |
| [docs/operations.md](docs/operations.md) | Env vars and secrets, bindings, KV keys, deploy, free-plan limits, time budget, logs, testing, troubleshooting | Env vars, budgets, deploy, debugging, testing |
| [docs/setup.md](docs/setup.md) | Setting up a deployment from scratch, per-integration setup | Setup or onboarding questions |
| [docs/decisions.md](docs/decisions.md) | Why the structural choices were made (decision log) | Proposing a structural change |
| [docs/roadmap.md](docs/roadmap.md) | Phases: done, pending, dropped, and the design of pending ones | Starting or closing a phase |
| `docs/domains/*.md` | How each feature works: purpose, files, data, flow, invariants, gotchas | Touching that feature (table below) |

**Domains** (`docs/domains/`):

| File | Covers |
|---|---|
| [tasks.md](docs/domains/tasks.md) | Tasks and alerts (`kind`), recurrence, snooze buttons |
| [dates.md](docs/domains/dates.md) | The date rule: guardrails that correct the model's dates, relative delays, named periods, local time |
| [calendar.md](docs/domains/calendar.md) | Google Calendar tools, auth, recurrence and scope, categories, name search |
| [agenda.md](docs/domains/agenda.md) | Free slots, overlap warning, `what_now` |
| [cron.md](docs/domains/cron.md) | The tick: reminders, appointment heads-ups, daily briefing, weekly review |
| [jobs.md](docs/domains/jobs.md) | Deferred jobs queue (claim, retry, dead) |
| [search.md](docs/domains/search.md) | Web search (`search_web`) and page reading (`read_url`) |
| [memory.md](docs/domains/memory.md) | Long-term memories and the conversation history window |
| [past.md](docs/domains/past.md) | Asking about the past: loose matching, periods, last/next/pattern, `search_history` |
| [books.md](docs/domains/books.md) | The reading log and recommendations |
| [projects.md](docs/domains/projects.md) | The project register injected into the prompt |
| [people.md](docs/domains/people.md) | The people register, its injected index and birthdays in the briefing |
| [inputs.md](docs/domains/inputs.md) | Voice notes (STT) and photos (vision) arriving over Telegram |
| [voice-channel.md](docs/domains/voice-channel.md) | The web voice page, TTS, `send_to_telegram` |

## 4. Keeping the docs current

The docs are only useful while they match the code. Treat them as part of the change, never
as follow-up work. **Same commit:** a change that makes a documented statement false, or adds
something a doc inventories, updates that doc in the same commit.

| When you... | Update |
|---|---|
| Add, rename or delete a file under `src/` | The file map in `docs/architecture.md` |
| Add, remove or change a tool (name, params, confirmation, availability) | The catalogue in `docs/architecture.md` and the owning domain doc |
| Add or change a table, column, constraint or index | `supabase/schema.sql` and `docs/database.md` (plus the domain doc if the meaning changes) |
| Change how a feature flows, an invariant, a cap or a constant that a doc names | The owning `docs/domains/*.md` |
| Add an env var, secret, binding or KV key; change deploy or a budget | `docs/operations.md` (and `docs/setup.md` if it needs a setup step) |
| Add or switch a provider | `docs/architecture.md` (provider layers) and `docs/operations.md` |
| Change the system prompt's structure or rules | `docs/architecture.md` (system prompt) and the domain doc whose rule it is |
| Make a structural decision or reverse one | Append an entry to `docs/decisions.md` |
| Start, finish or drop a phase | `docs/roadmap.md`, and the README status line when it finishes |
| Add a new feature area | A new `docs/domains/<area>.md` and its row in Section 3 |
| Change a rule or convention | This file, `docs/code-style.md` or `docs/workflow.md`, whichever owns it |
| Change what the project does, its stack or how to run it | `README.md` |

**How to write them.**
- **One fact, one home.** Elsewhere, link to it; never copy it. Duplicates are what drift.
- **Verify before writing.** Check every claim against the code. Replace a stale statement;
  never append a contradicting one next to it.
- **Write what the code cannot say:** purpose, invariants, the why, cross-file flows, what
  failed in production. Do not restate what a signature or a file name already tells.
- **Point by path and symbol, never by line number** (`src/cron/index.ts` → `runScheduled`),
  so a reference survives edits. Code comments point to docs by path, never by section number.
- **Domain docs keep one template:** Purpose, Key files, Data, Flow, Invariants, Gotchas,
  Related. Keep each under ~250 lines; split by sub-area when it grows past that.
- **This file stays under ~250 lines.** Detail goes to the scoped docs.
- English, no em dash (U+2014), same tone as the rest.

**Before calling a task done:** search the docs for every file and symbol you touched
(`grep -rn "<name>" AGENTS.md README.md docs`) and fix whatever no longer holds. Then run
`npm run check:docs` (also blocking in CI and in the pre-commit hook): it fails on an em dash
in any tracked file, a `@returns` tag, a broken relative link or anchor, a mapped file that no
longer exists, a doc under `docs/` that no `AGENTS.md` mentions, a file under `src/` missing
from the file map in `docs/architecture.md`, a registered tool missing from the catalogue, an
env var missing from `docs/operations.md`, or a code comment pointing to a doc that does not
exist. If you find a stale section while working nearby, fix
it or flag it.

## 5. Rules for every task

- **Never hardcode secrets.** Env vars and Wrangler secrets only (`docs/operations.md`).
- **Never trust external data.** Validate every external response and user input at the
  boundary where it enters.
- **Never an em dash (U+2014)** anywhere, product strings included: use a comma, colon,
  semicolon, period or parentheses.
- **Zero new dependencies.** Only `hono`. Supabase and LLM clients are hand-written on
  purpose; do not add SDKs (`docs/decisions.md`).
- **Everything external sits behind an interface in its directory.** Switching provider is an
  env var (`docs/architecture.md`).
- **Tool errors never reach the user as exceptions.** Handlers return `{ ok: false, error }`
  so the model corrects itself on the next iteration.
- **Every external call asks the `Deadline` for its cap** (`src/lib/deadline.ts`), never sets
  its own. `waitUntil()` is cancelled silently past its margin (`docs/operations.md`).
- **No new KV writes per message.** The free plan gives 1,000 a day and the `update_id`
  dedupe already spends one per message. What must persist goes to Supabase.
- **Plain text replies.** Telegram does not render our markdown; `**bold**` and backticks
  show up as garbage in the chat.
- **The model does not compute dates.** Date, time and time zone go into the system prompt;
  relative dates are resolved in the handlers (`docs/domains/dates.md`).
- **Volatile content goes at the end of the system prompt.** It breaks the provider's prefix
  cache otherwise, and the load is ~97% input tokens.
- **What the system cannot afford is enforced in code**, not asked of the model in the
  prompt. The prompt is help, not control.
- **Language:** code, comments and docs in English; Spanish only for product text (Telegram
  and voice replies, system prompt, tool descriptions, `error` strings to the model).
- **Every export carries a Google-style JSDoc docblock** (`@param`, `@return`, never
  `@returns`), no em dash in comments. Format and examples in `docs/code-style.md`.
- **No loose `TODO` comments:** do it, or add it to `docs/roadmap.md`.

## 6. Workflow

Full formats in [docs/workflow.md](docs/workflow.md).

- **Issue first.** Before starting a task, create its GitHub issue in `jcm-developer/jarvis`
  (Context, Goal, Steps, Constraints, Acceptance criteria; labels `type:`, `area:`, `size:`,
  `priority:`), unless the user says otherwise. Use the `jcm-developer` GitHub account for this
  repository (`GH_TOKEN=$(gh auth token -u jcm-developer)`), not whichever one is active.
- **Phases.** The roadmap lives in [docs/roadmap.md](docs/roadmap.md). "El siguiente punto"
  or "continuamos" means the next pending phase in that table. Closing a phase updates the
  code, the roadmap row, the owning domain doc and the README status line.
- **Gate before calling a task done:**
  1. `npm run typecheck`, always. It is the deploy gate: Workers Builds runs it and a push that
     does not compile is not deployed, so the bot silently stays on the previous version.
  2. `npm test`: the regression suite under `test/`. A change to dates, intervals, matching
     or a cron message adds or updates its test there.
  3. `npm run check:docs`.
  4. For delicate logic that needs doubles (the agent loop, tools against a fake database or
     provider), the scratch test pattern in `docs/operations.md`. It has caught real bugs; do
     not skip it.
- **No credentials locally.** There is no `.dev.vars`, so nothing can be tested against
  Supabase, Telegram or Google from here. If something can only be validated in production,
  say so plainly.
- **Commits:** one line, English, Conventional Commits (`feat:`, `fix:`, `docs:`,
  `refactor:`, `chore:` ...), no body, no `Co-Authored-By` trailer or any other attribution.
  Docs updated in the same commit. `.githooks/commit-msg` enforces it (every clone runs
  `git config core.hooksPath .githooks` once). Commits before August 2026 are in Spanish with
  a body; that is history, not a pattern.
- **Close the loop.** After committing, comment on the issue in English: the commit sha, what
  changed and why. Close it if complete; otherwise list what is still missing.
- **Agents commit only when asked, and never push unless asked.** `main` is the working
  branch and every push deploys to production. That is deliberate: no branches or PRs unless
  asked.

## 7. Communication

- Reply to the user **in Spanish**, concisely. No filler, no pleasantries, no hedging. Code,
  technical terms and error messages exact. Commits, issues and PRs are in English
  ([docs/workflow.md](docs/workflow.md)).
- Say plainly what was verified and what was not (see "No credentials locally").

### Decision analysis

Before answering any question about a task or a decision, or before taking one, analyse it
first. Read the code, the issue and any external source involved. Then answer with this
structure, short:

- **Value:** what it adds to the system and to the user.
- **Effort:** what it takes to build (size, files, risk).
- **Costs:** money, infrastructure usage, storage, maintenance. Say "none" when there are none.
- **Source:** where the data or information comes from (only when relevant).
- **Verdict:** whether it is worth it, and whether you would do it or not, with the reason.

Never recommend or decide without that analysis behind it.
