# Memory

## Purpose

Two kinds of memory, with different contracts:

- **Short term: the conversation window.** The last `HISTORY_WINDOW` rows of `messages` are
  replayed on every turn ([database.md](../database.md#conversation-history)).
- **Long term: memories.** Facts about the user the agent writes itself ("trabajo", "hermana",
  "preferencia_horario") and that travel in every system prompt.

What lies beyond the window is reachable with `search_history` ([past.md](past.md)).

## Key files

| File | Role |
|---|---|
| `src/tools/memory.ts` | `remember`, `recall`, `delete_memory`, `loadMemories` |
| `src/db/messages.ts` | The history window |
| `src/prompts/system.ts` | Injects the memories into the volatile tail of the prompt |

## Data

`memories` ([database.md](../database.md)): `key`, `value`, unique per user and key.

## Flow

- **`remember(key, value)`** normalises the key to snake_case (`[a-z0-9_]`, up to 80 chars) and
  upserts on `(user_id, key)`: the same key with a new value replaces it, one row per fact.
- **Injection**: `loadMemories` reads the 30 most recently updated rows (plus one, to know whether
  there are more) and they go into the system prompt on every message, so the model never has to
  decide to look a fact up. A memory older than a month carries its age, computed in code
  (`OLD_MEMORY_DAYS` in `src/prompts/system.ts`): "trabajo: ... (hace 3 meses)". When more rows
  exist than were injected, a line says so and points to `recall`.
- **`delete_memory(key)`** forgets one fact, behind the confirmation button like every other delete
  ("¿Olvido que trabaja en Codegenia?"). The key is normalised the way `remember` stores it.
  Correcting a fact is still `remember` with the same key.
- **`recall(query)`** is a loose search over keys and values (up to 10 matches), with the same
  matching as every other search ([past.md](past.md)): "el trabajo de mi hermana" finds
  "hermana: trabaja en un hospital".

## Invariants

- `/reset` wipes the conversation, never the memories: another table, another contract.
- Memories are written unprompted, so a wrong one is read back as fact until corrected or
  forgotten.
- **What to do with an old fact is the prompt's rule**: use it, but confirm before acting on it when
  something important depends on it (where he works, where he lives), and update it with
  `remember` when corrected. Ages under a month are not shown: on almost every line they would be
  noise the model reads as doubt.

## Gotchas

- The injection is still capped at 30 rows by recency; past that the model knows more exist but
  has to search for them. People no longer go here: they have their own register
  ([people.md](people.md)), and `remember`'s description sends them to `save_person`.

## Related

[past.md](past.md), [projects.md](projects.md) (the other injected index),
[architecture.md](../architecture.md#the-system-prompt).
