# People

## Purpose

Phase 27. Names show up in every domain ("comida con Marta", "llamar a David") and before this
phase they lived as loose `memories` rows, which stop fitting once the 30-row memory injection
fills ([memory.md](memory.md)). The register gives each name who they are to him, some context and
an optional birthday, and the birthday is the one field the cron acts on.

## Key files

| File | Role |
|---|---|
| `src/tools/people.ts` | `save_person`, `list_people`, `delete_person`, `loadPeople`, `loadBirthdays` |
| `src/lib/name-match.ts` | `findByName`, shared with projects |
| `src/lib/birthdays.ts` | `parseBirthday`, `birthdaysOn`, `ageTurning`, `formatBirthday` |
| `src/prompts/system.ts` | The people rules and the injected index |
| `src/cron/briefing.ts` | Today's and tomorrow's birthdays |

## Data

`people` ([database.md](../database.md)): `name`, `relation` (a few words: "hermana", "jefe"),
`aliases` (the nicknames he uses: "Pepe" for José, "la abuela"), `notes`, `birthday_month` and
`birthday_day` (both or neither), `birth_year` (only when said).

## Tools

| Tool | Parameters and behaviour |
|---|---|
| `save_person` | `name`, `relation` (80 chars), `aliases` (merged), `remove_aliases`, `notes` (600, replaces), `birthday` (`MM-DD` or `YYYY-MM-DD`), `is_new`. Updates the person the name or a nickname matches, or creates one |
| `list_people` | `query` over name, nicknames, relation and notes; `limit` (20, max 50) |
| `delete_person` | `person_id`. Confirms first; for duplicates or mistakes |

## Flow

1. Every message injects name, nicknames and relation of up to 40 people, most recently touched
   first (`loadPeople`), after the projects: "José (Pepe): hermano". About six tokens a person;
   notes and birthdays stay behind `list_people`.
2. When he mentions someone with a lasting fact, the model calls `save_person` unprompted. A
   question counts: "¿te acuerdas de mi novia María?" says who María is, and the prompt tells
   the model to save her instead of searching the history for what he has just said.
   Mentioning someone again touches `updated_at`, which keeps them in the index.
3. The briefing reads `loadBirthdays` for today and tomorrow and opens with them: "Hoy es el
   cumpleaños de Ana (cumple 40)." Tomorrow's is there because it leaves time to buy a present.

## Invariants

- **Same name, same row**, matched by words (`findByName`): "David" finds "David García". When
  several fit, none is chosen and the candidates go back to the model, which asks. Guessing makes
  a duplicate with half the data in each.
- **A nickname is the same person, never a new row.** Without it "Pepe" missed José and created
  a duplicate. Nicknames are found like names (`findByName` tries the name and every alias), merge
  without repeats (compared by words, never the name itself, at most 5) and are dropped with
  `remove_aliases`. Two people sharing a nickname make it ambiguous, so the model asks.
  `is_new=true` with a name already used as anyone's name or nickname is refused.
- **A contradicting relation stops the save.** "Marta" the sister and Marta from work share a
  name; a save for "Marta, compañera" that matched the sister would silently rewrite who she is.
  The model asks, then calls again with `is_new=false` (same person, relation changes) or
  `is_new=true` with a name that tells them apart. `is_new=true` with an exact existing name is
  refused.
- **A birthday is month and day, the year only when said.** Asking the model for a full date made
  it invent a year. Without a year, 29 February is valid; with one, the date must exist.
- **29 February shows on the 28th in common years** (`birthdaysOn`), or that person would be
  skipped three years out of four.
- **Reads never break the turn.** `loadPeople` and `loadBirthdays` catch and log
  (`people_load_failed`, `birthdays_load_failed`) and return nothing, so a deployment whose schema
  was not re-run still answers and still sends the briefing.
- **People go here, not to `remember`.** The tool description and the prompt both say so; older
  memories about people stay where they are until he mentions them again.

## Gotchas

- **Nothing records contact.** "You have not talked to X in three months" is not knowable, and the
  prompt forbids saying it.
- Deploying the phase before re-running `supabase/schema.sql` leaves the tools failing with a
  database error (the model says it could not save) while the index and the briefing simply skip
  people.
- Birthdays already in Google Calendar as all-day events also appear in the briefing's "Todo el
  día" line; a person with a birthday there and here is named twice.

## Related

[projects.md](projects.md) (the pattern this follows), [memory.md](memory.md),
[cron.md](cron.md) (the briefing), [roadmap.md](../roadmap.md) (phase 27).
