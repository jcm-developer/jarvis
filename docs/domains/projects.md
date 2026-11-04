# Project register

## Purpose

Phase 26. The user says "el de la web" and the model has never heard of it. A project is what tasks
belong to and it outlives all of them, so it could never be a task. This register is context, not a
task list.

## Key files

| File | Role |
|---|---|
| `src/tools/projects.ts` | `save_project`, `list_projects`, `delete_project`, `findProject`, `mergeLinks`, `loadActiveProjects` |
| `src/lib/name-match.ts` | `findByName`, the word-based match `findProject` uses |
| `src/prompts/system.ts` | Injects the active projects |

## Data

`projects` ([database.md](../database.md)): `name`, `description`, `status` (idea, active, paused,
done), `links` jsonb `[{label, url}]`, `notes`.

## Tools

| Tool | Parameters and behaviour |
|---|---|
| `save_project` | `name`, `description` (600 chars), `status` (default active), `links` (up to 8, merged by label), `notes` (1,000 chars). Updates the project its name matches, or creates one |
| `list_projects` | `status`, `query`, `limit` (20, max 50) |
| `delete_project` | `project_id`. Confirms first; for something written down wrong |

## Invariants

- **It is injected, and that is the decision the phase turns on.** Books are read on demand because
  the model knows when a conversation is about books; a project is mentioned by nickname in the
  middle of something else, and a tool the model does not know to call never gets called. So it
  follows the memories pattern: an index in the prompt, the detail behind `list_projects`
  ([decisions.md](../decisions.md) D15).
- **Only the name and one line of the active projects** travel (12 at most, each cut at 160
  characters in `src/prompts/system.ts`, about 400 tokens). Links, notes and finished projects stay
  behind the tool. The cut is in the prompt, not the column, because how it is read is what bounds
  the cost.
- **Links are jsonb upserted by label**: "el repo ahora está en GitLab" replaces `repo` instead of
  adding a second one (the `remember` contract applied to a field). A missing label falls back to
  the hostname.
- **An invented url is the worst thing this table can hold**: anything that is not http(s) is
  rejected, and the prompt says a url not returned by `list_projects` does not exist.
- **Names match by words, not characters** (`findByName` in `src/lib/name-match.ts`, shared with
  people): "el Jarvis" finds "Jarvis", but "web" alone does not match every project containing
  "web". Words of one or two letters do not count.
- **When more than one project fits, none is chosen**: the candidates go back and the model asks.
  Guessing creates a second copy with half the links in each.
- **A finished project is not deleted**: `status: done` drops it from the injected index and keeps it
  queryable.

## Deliberately not here

Tasks are not linked to projects (the task title already answers "¿qué tengo pendiente de la
web?"); a single link cannot be removed, only corrected by label or dropped with the project.

## Related

[memory.md](memory.md), [books.md](books.md), [people.md](people.md) (phase 27, the first to reuse
this pattern), [roadmap.md](../roadmap.md) (phases 28-30).
