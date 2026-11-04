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
| `src/tools/memory.ts` | `remember`, `recall`, `loadMemories` |
| `src/db/messages.ts` | The history window |
| `src/prompts/system.ts` | Injects the memories into the volatile tail of the prompt |

## Data

`memories` ([database.md](../database.md)): `key`, `value`, unique per user and key.

## Flow

- **`remember(key, value)`** normalises the key to snake_case (`[a-z0-9_]`, up to 80 chars) and
  upserts on `(user_id, key)`: the same key with a new value replaces it, one row per fact.
- **Injection**: `loadMemories` reads the 30 most recently updated rows and they go into the system
  prompt on every message, so the model never has to decide to look a fact up.
- **`recall(query)`** is a loose search over keys and values (up to 10 matches), with the same
  matching as every other search ([past.md](past.md)): "el trabajo de mi hermana" finds
  "hermana: trabaja en un hospital".

## Invariants

- `/reset` wipes the conversation, never the memories: another table, another contract.
- Memories are written unprompted, so a wrong one is read back as fact until corrected.

## Gotchas

- The injection is capped at 30 rows by recency: the day it fills, facts drop out of context
  silently. The prompt also discards `updated_at`, so an old fact reads as current. Both are in
  [roadmap.md](../roadmap.md) (ideas). People no longer go here: they have their own register
  ([people.md](people.md)), and `remember`'s description sends them to `save_person`.

## Related

[past.md](past.md), [projects.md](projects.md) (the other injected index),
[architecture.md](../architecture.md#the-system-prompt).
