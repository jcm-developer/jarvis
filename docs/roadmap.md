# Roadmap

Phases: what is done, what is pending and how the pending ones are meant to be built. "The next
point" means the first pending row of this table. Every phase is deployed and used on its own.

Closing a phase updates this table, the owning domain doc and the README status line
(AGENTS.md, Section 6).

| Phase | Scope | Status | Doc |
|---|---|---|---|
| **0** | Scaffold, webhook, security guard, echo | ✅ Done | [architecture.md](architecture.md) |
| **1** | LLM provider + text conversation | ✅ Done | [architecture.md](architecture.md) |
| **2** | Tool registry + tasks in Supabase + confirmations | ✅ Done | [domains/tasks.md](domains/tasks.md) |
| **3** | Audio with Whisper | ✅ Done | [domains/inputs.md](domains/inputs.md) |
| **4** | History in Supabase + long-term memory | ✅ Done | [domains/memory.md](domains/memory.md) |
| **5** | Cron: morning briefing and due-date reminders | ✅ Done | [domains/cron.md](domains/cron.md) |
| **6** | Google Calendar events (write) | ✅ Done | [domains/calendar.md](domains/calendar.md) |
| **7** | Reading, moving and deleting calendar appointments | ✅ Done | [domains/calendar.md](domains/calendar.md) |
| **8** | Overlap warning on create and free-slot search | ✅ Done | [domains/agenda.md](domains/agenda.md) |
| **9** | "What should I do now?": tasks + agenda + clock in one answer | ✅ Done | [domains/agenda.md](domains/agenda.md) |
| **10** | Images with vision: the universal capture | ✅ Done | [domains/inputs.md](domains/inputs.md) |
| **11** | Audio replies (TTS) on Telegram | ⬜ Pending | below |
| **12** | The briefing covering the day's meetings | ✅ Done | [domains/cron.md](domains/cron.md) |
| **13** | The Sunday review | ✅ Done | [domains/cron.md](domains/cron.md) |
| **14** | A heads-up before each appointment | ✅ Done | [domains/cron.md](domains/cron.md) |
| **15** | Postponing an alert from the alert itself | ✅ Done | [domains/tasks.md](domains/tasks.md) |
| **16** | Tasks and alerts that repeat | ✅ Done | [domains/tasks.md](domains/tasks.md) |
| **17** | Deferred jobs: the link inbox | ✅ Done | [domains/jobs.md](domains/jobs.md) |
| **18** | Weather and travel time inside the alerts | ⬜ Pending | below |
| **19** | Markets: a watchlist, not a ticker | ⬜ Pending | below |
| **20** | Web search, split in two | ✅ Done | [domains/search.md](domains/search.md) |
| **21** | Expenses in a spreadsheet | ⬜ Pending | below |
| **22** | Fichaje: scheduled punches and the state of the day | ❌ Removed | [decisions.md](decisions.md) D14 |
| **23** | Imputación de horas into the day's projects | ❌ Dropped with 22 | below |
| **24** | The reading log: books read and recommendations | ✅ Done | [domains/books.md](domains/books.md) |
| **25** | The voice channel: a web page you talk to | ✅ Done | [domains/voice-channel.md](domains/voice-channel.md) |
| **26** | The project register: what he is building, with its links | ✅ Done | [domains/projects.md](domains/projects.md) |
| **27** | People: who he talks about, and where they fit | ⬜ Pending | below |
| **28** | The weekly routine: what a normal week looks like | ⬜ Pending | below |
| **29** | Places: home, the office, and the address of each | ⬜ Pending | below |
| **30** | A decision log hanging off the projects | ⬜ Pending | below |
| **31** | Asking about the past: loose search, named periods, the conversation | ✅ Done | [domains/past.md](domains/past.md) |

## How the order is decided

- **Risk before importance.** Phase 10 went first of its group because it was the only one that
  changed the LLM contract, and it went in after the agenda was complete so a contract change
  was not mixed with new functionality.
- **By surface, not by topic.** A message has 27 s and three model rounds, and every new external
  call competes there with the LLM. The cron has nobody waiting on it. Work that cannot fit in a
  turn goes to the cron (phase 17 is what made that possible).
- **Asked for out loud jumps the queue.** Phases 24 and 26 were requested and cost nothing that
  competed with anything else (no provider, no cron, no external call). The list is a plan, not a
  contract.
- **Phases 27 to 30 give it nouns, not verbs**: who the people are, what a normal week looks like,
  where places are, why things were decided. None answers a question on its own; they improve
  every other answer, which is the property phase 26 already has and the reason it is the model
  for all four (an index in the prompt, the detail behind a tool). Their order is by how visible
  today's failure is: 27 (names appear in every domain and are unknown in all), 29 (cheapest,
  and phase 18 waits on it), 28 (needs a shape decided first), 30 (nothing broken to point at yet).

## Pending phases

### Phase 11: audio replies (TTS) on Telegram

Answering a voice note with a voice note. The TTS layer already exists in `src/tts/` because the
voice channel speaks its replies ([domains/voice-channel.md](domains/voice-channel.md)); what is
missing is the Telegram half: `sendVoice` on the client and the decision of when to use it.

- **Opus, not MP3.** That is what Telegram shows as a voice note without conversion; an MP3
  arrives as a file attachment.
- **Voice only when the message came in as voice, and the text always too.** An alert that only
  arrives as audio cannot be read in a meeting.
- **It goes at the end of the turn with whatever budget is left.** If it does not fit, the text is
  sent and nothing is said: an audio is no reason to lose the reply.

### Phase 18: weather and travel time inside the alerts

No new domain and no tool: it improves the message that already arrives every day. Calendar
events carry `location`, so the heads-up can go from "you have an appointment in 15 minutes" to
"leave at 9:35, it is 22 minutes with traffic".

- **Weather belongs in the briefing and in `what_now`, not in a tool.** Open-Meteo needs no key.
- **Both degrade to today's message.** No location, no coordinates, provider down or slow: the
  alert goes out as now. An alert late because a traffic API was thinking is strictly worse.
- **Decide first where "from" is** when there is no previous event. Phase 29 answers it.

### Phase 19: markets, a watchlist and not a ticker

A `get_quote` tool is cheap and worse than the broker's app. What an app does not do is speak
first, so the product is the watchlist: symbols and thresholds in Supabase, evaluated by the tick
in one batched request, gated to market hours with `src/lib/localtime.ts`.

- **The reason matters more than the number.** When a threshold fires, attach the symbol's
  headlines (Yahoo Finance and Google News publish keyless RSS).
- **A market line in the briefing only above a movement threshold**, or the briefing stops being
  read.
- **Every price carries the moment it was read** (the date rule of
  [domains/dates.md](domains/dates.md), where it bites hardest).
- **The provider goes behind an interface in `src/markets/`.** Yahoo has no supported free API
  (cookie and crumb, breaks without notice). Stooq's CSV or a keyed free tier (Twelve Data,
  Finnhub) are fallbacks; FX from the ECB via Frankfurter, crypto from CoinGecko. Check which is
  primary the day it gets written.

### Phase 21: expenses in a spreadsheet

"Cuarenta en la cena" in a voice note becomes a row in a Google Sheet. `src/calendar/google-auth.ts`
already signs service-account JWTs, so the cost is one endpoint (`values.append`) against a sheet
shared with the service account, plus a monthly summary from the cron. A sheet instead of an
`expenses` table because the sheet is the report, and the user can pivot it without teaching
Jarvis anything.

### Phase 23: imputación de horas (dropped with 22)

Kept in case the portal ever accepts non-browser submits (see [decisions.md](decisions.md) D14).
Imputing is a project picked from the day's table, hours and a mandatory comment, so: the tick
scrapes the day's table into a cache (a login plus a scrape does not fit in a turn), the turn reads
the cache, the confirmation goes through `src/tools/pending.ts`, and the submit becomes a job
([domains/jobs.md](domains/jobs.md)). The stored date is the one the site reports after submitting
(a full day rolls over), and hours go in as digits with a comma, never "3h".

### Phase 27: people

Names appear in every domain and nowhere in the schema. Today they live as loose `memories` rows,
which stops working at fifteen people because the memory injection is capped at 30 rows.

- **A domain of its own**: name, relation, one line of context, optional birthday. The birthday
  earns the table: it is the only field the cron can act on.
- **Injected like the projects** (name and relation; notes behind `list_people`).
- **What it must not fake:** "you have not talked to X in three months". Nothing knows that.
- **When more than one person fits, none is chosen**: guessing creates a duplicate row.

### Phase 28: the weekly routine

`find_free_slots` reads only the calendar, so an empty Friday at 21:00 looks like a Tuesday at
11:00. A handful of rows (weekday, from, to, what it is) is the background events are placed on.

- **It goes into `src/lib/slots.ts`, not into the prompt as prose.**
- **`what_now` and the briefing improve for free.**
- **Degrade to today's behaviour** when no routine is stored.

### Phase 29: places

A label, an address and, once resolved, coordinates. The missing half of phase 18's travel time.
Labels are upserted like project links (the same label twice is one row). Coordinates are
resolved once and stored, never at message time. Not injected: a place is asked for by name.

### Phase 30: a decision log hanging off the projects

What was decided on a project, what was rejected and why, with the date. Read on demand, never
injected (it grows without limit). Written unprompted like memories, which makes an invented
decision the dangerous failure: it is read back as fact months later.

## Ideas with no phase

- **His professional profile written down.** No code: four `remember` calls. Listed so it is not
  mistaken for a feature.
- **Memories that say how old they are.** `memories.updated_at` is thrown away by the prompt, so
  last year's fact reads as current. Decide first what the model should do with an old fact. The
  other half: the injection takes the 30 most recently touched rows, so facts drop out silently
  once it fills.
- **Gmail triage.** The service account cannot read a personal inbox (domain-wide delegation is a
  Workspace feature), so it means OAuth with a stored refresh token. The shape that holds is a
  label: only tagged mail comes in, and what comes out is commitments turned into tasks.
- **Context-triggered reminders.** A `triggers` table matched on keywords in the handler before
  the model call: zero tokens, zero third parties. The matching rule is the whole problem.
- **The bank via PSD2** (GoCardless). It would make phase 21 automatic, but consent must be
  renewed every 90 days: a project, not a phase.
- More tool domains (notes, shopping lists): nothing to learn, it repeats the `tasks` pattern.
- A web panel on Cloudflare Pages: it takes the product out of Telegram, where it works.
- Embeddings on `memories` (`pgvector`) once key-based recall genuinely falls short. It does not
  today.
