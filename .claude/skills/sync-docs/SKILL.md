---
name: sync-docs
description: Updates the repository docs (AGENTS.md maps, docs/domains, operations, decisions, code style, README) so they match a code change, then runs check-docs. Use before every commit (the commit skill calls it), when the user asks to update, refresh or audit the docs, or when a doc and the code disagree.
argument-hint: "[diff range | audit]"
---

# Sync docs

Keeps the docs as current as the code. The `AGENTS.md` section "Keeping the docs current" is
the source of truth for which doc owns which fact; this skill applies it.

## Scope

- Default: the uncommitted change, `git diff HEAD` plus untracked files.
- A range in `$ARGUMENTS` (`main..HEAD`, a sha): that range.
- `audit`: the whole repository, for drift that built up over time.

## Steps

1. **List what changed:** files added, renamed or deleted; exported symbols added, renamed or
   removed; behaviour that changed (flows, invariants, data fields); env vars, jobs, deploy or
   CI changes; new dependencies; rules or conventions.
2. **Map each change to its home** with the trigger table in `AGENTS.md` Section 4. Typical:
   - File added, renamed or deleted in a mapped folder → the file map that lists it.
   - Data, flow or invariant change → `docs/domains/<area>.md`. A new area → a new domain doc
     from the template (Purpose, Key files, Data, Flow, Invariants, Gotchas, Related) and its
     row in the `AGENTS.md` domain table.
   - Env var, scheduled job, deploy or CI → `docs/operations.md`.
   - Structural choice made or reversed → append to `docs/decisions.md` (never rewrite an
     entry; mark it superseded).
   - Feature list, stack or setup steps changed → `README.md`.
3. **Search for stale mentions** of every touched file and symbol:

   ```bash
   rg -n "<name>" --glob "*.md"
   ```

   Replace statements that are no longer true. Never append a second, contradictory statement.
4. **Write only what the code cannot say:** purpose, invariants, why, cross-file flows, traps.
   Point by path and symbol, never by line number. One fact, one home: link instead of copying.
   English, no em dash.
5. **Check docblocks** of the exported symbols the change added or edited; fix missing or
   malformed ones with the `docstrings` skill rules.
6. **Run** `node scripts/check-docs.mjs` and fix every problem it reports.
7. **Report** in one line per doc: what changed in it. If nothing needed changing, say
   "Docs: none needed" and the reason.

## Rules

- Verify every claim against the code before writing it.
- Do not touch docs unrelated to the change, except to fix something plainly false you noticed
  (mention it in the report).
- Keep `AGENTS.md` under ~250 lines and each domain doc under ~200; split by sub-area when one
  grows past that.
- In `audit` mode, list the drift found before editing when it is more than a handful of
  fixes, and let the user choose.
