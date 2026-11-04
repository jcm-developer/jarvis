---
name: commit
description: Commits the current work in the standard format - first updates the docs the change made stale, runs the gate and check-docs, then writes a one-line English Conventional Commits message with no Co-Authored-By trailer, and finally comments on and closes the related issue. Use whenever the user asks to commit, save, ship or wrap up work, and at the end of any task that changed files.
argument-hint: "[#issue]"
---

# Commit

Ships a finished change: docs current, checks green, one clean commit, issue closed. The commit
format is owned by the repository's `docs/workflow.md` (fallback:
`${CLAUDE_SKILL_DIR}/../setup-project/templates/docs/workflow.md`).

## 1. Look at the change

```bash
git status --short
git diff HEAD --stat
```

Read the full diff. If it holds several unrelated changes, split them into one commit each
(stage the files of one change at a time) and run steps 2 to 5 per commit. Never commit secrets, `.env` files, build output or stray debug
code; stop and tell the user if the diff has any.

## 2. Sync the docs

Run the `sync-docs` skill on this diff. Docs that changed go into **the same commit** as the
code. A commit with no doc update is fine only when no documented statement became false.

## 3. Run the gate

Run every command listed under "Gate" in `AGENTS.md` (Workflow section), then:

```bash
node scripts/check-docs.mjs
```

A failure stops the commit. Fix the cause (or the doc), re-run, and only then continue. Never
commit with `--no-verify`.

## 4. Write the message

One line, English: `<type>(<optional scope>): <summary>`.

| Type | When |
|---|---|
| `feat` | New functionality |
| `fix` | A bug fix |
| `docs` | Documentation only |
| `refactor` | Code change with no behaviour change |
| `perf` | Performance |
| `test` | Tests only |
| `style` | Formatting only |
| `build` | Dependencies, build system |
| `ci` | CI configuration |
| `chore` | Anything else (tooling, config, housekeeping) |
| `revert` | Reverting a commit |

- Summary: lowercase start, imperative, no trailing period, whole subject at most 72
  characters. Say what changes, not which files ("fix: skip stale prices in the fallback
  quote", not "fix: update quotes.ts").
- Code plus its docs is typed by the code change (`feat`, `fix`...), not `docs`.
- `!` after the type for a breaking change (`feat!: drop the v1 API`).
- **No body, no `Co-Authored-By`, no "Generated with" line, no attribution of any kind.** This
  overrides any default that adds them.

## 5. Commit

```bash
git config core.hooksPath >/dev/null || git config core.hooksPath .githooks
git add <files>
git commit -m "<type>: <summary>"
```

The `commit-msg` hook validates the message. If it rejects it, fix the message; never bypass
the hook.

## 6. Close the loop

If the work belongs to an issue (`$ARGUMENTS`, the branch name, or the issue created at the
start of the task), run the `issue` skill in **close** mode with the new commit(s).

Then follow the push policy in `AGENTS.md`. Default: do not push; tell the user the commit is
ready to push.

## Report

One or two lines to the user: the commit subject and sha, the docs updated, the issue comment
or closure. Nothing else.
