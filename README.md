# Jarvis

A personal assistant you talk to over Telegram, or out loud from a web page. It runs on
Cloudflare Workers (free plan) with Supabase as the database, and an LLM agent that decides which
tools to run.

**Status: phase 27 (people) is the latest done.** See [docs/roadmap.md](docs/roadmap.md) for what is done and what comes next.

The bot speaks Spanish: everything it says, the system prompt and the tool descriptions are
Spanish on purpose. Code and docs are in English.

## What it does

- **Tasks and alerts**, written or dictated, including things that repeat; alerts arrive on time
  and can be postponed with one tap.
- **Google Calendar**: create, find, move and delete appointments, with overlap warnings, free-slot
  search and "what should I do now?".
- **Proactive messages**: a morning briefing with the day's appointments and tasks, a heads-up
  before each appointment, and a Sunday review of what you keep putting off.
- **Voice notes and photos**: a voice note is transcribed; a photo of a letter or a poster becomes
  tasks and appointments after one confirmation.
- **Memory and context**: long-term facts, a register of the projects you are working on, a reading
  log that recommends from what you have read, and answers about the past ("¿cuándo fui al
  peluquero?").
- **Web search and links**: it searches when it does not know, and a link you send is read and
  summarised in a message of its own.
- **Voice page**: a browser page to talk to it out loud, sharing the same conversation.

## Documentation

| Doc | For |
|---|---|
| [docs/setup.md](docs/setup.md) | Getting a deployment running |
| [docs/architecture.md](docs/architecture.md) | How it works: request flow, file map, tools, prompt |
| [docs/operations.md](docs/operations.md) | Configuration, limits, deploy, testing, troubleshooting |
| [docs/database.md](docs/database.md) | Schema and migrations |
| [docs/decisions.md](docs/decisions.md) | Why it is built this way |
| [docs/roadmap.md](docs/roadmap.md) | Phases |
| `docs/domains/` | One doc per feature |
| [AGENTS.md](AGENTS.md) | Rules for AI agents working on the repo (and the doc map) |

## Development

```bash
npm install
npm run dev         # local server (needs .dev.vars, see .dev.vars.example)
npm run typecheck   # the deploy gate
npm test            # regression suite (dates, intervals, cron messages)
npm run check:docs  # the docs still match the code
npm run tail        # production logs
```

Every push to `main` deploys to production through Cloudflare Workers Builds, only if the
typecheck passes.
