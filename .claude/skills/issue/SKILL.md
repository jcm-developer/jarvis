---
name: issue
description: Creates the GitHub issue that documents a task before work starts, and later closes it with a comment that cites the commit and explains what changed and why. Use at the start of any feature, fix, refactor or docs task in a repository with a GitHub remote, when the user asks to open, write, document, comment on or close an issue, and after the commit skill finishes a task tied to an issue.
argument-hint: "[create <task> | close <number>]"
---

# Issue

Every task is documented as a GitHub issue **before** any code changes, and closed with a
comment that links the commit. Everything is written in English. The format is owned by the
repository's `docs/workflow.md`; when the repo has none, use
`${CLAUDE_SKILL_DIR}/../setup-project/templates/docs/workflow.md`.

Needs `gh`, authenticated. If it is missing, write the issue body to the chat and ask the user
to create it.

## Create

1. **Check for duplicates:** `gh issue list --state open --search "<keywords>"`. If one covers
   the task, use it (comment if the scope changed) instead of opening another.
2. **Analyse first.** Read the code the task touches so Context and Steps name real files and
   symbols. Never write an issue from the request text alone.
3. **Write the issue** with the `workflow.md` format:
   - Title: imperative, sentence case, no type prefix, no trailing period.
   - Body: `## Context`, `## Goal`, `## Steps`, `## Constraints` (only when there are any),
     `## Acceptance criteria` with `- [ ]` items. Bugs: `## Context`, `## Steps to reproduce`,
     `## Expected`, `## Actual`, `## Acceptance criteria`.
   - Steps include the docs to update and the test that proves the change.
   - The last acceptance criterion is always the gate (tests, build, lint, check-docs).
4. **Labels:** one `type:`, one `size:`, one `priority:`, one or more `area:`. Run
   `gh label list` first and use only labels that exist; if the standard set is missing,
   suggest the `setup-project` skill instead of inventing labels.
5. **Create it** with the body in a temporary file, so Markdown survives the shell:

   ```bash
   gh issue create --title "<title>" --body-file <tmpfile> --label "type: feature" --label "size: S" ...
   ```

6. Tell the user the issue number and URL in one line, then start the work.

Skip the issue only when the user says so, or for a change that is itself trivial (a typo,
a one-line config tweak) and the user did not ask for one.

## Close

Run after the `commit` skill has committed the work.

1. Collect the commits of the task: `git log --format="%h %s" <base>..HEAD`.
2. Re-read the acceptance criteria (`gh issue view <n>`) and check each one against what was
   done and what the gate printed. Do not tick a box you did not verify.
3. Write the comment with the `workflow.md` format:

   ```md
   Done in <short sha>.

   - <What changed and why, naming files and symbols.>
   - <Decisions taken and the reason; trade-offs accepted.>
   - Docs: <files updated>, or "none needed" with the reason.

   Gate green: <the checks that ran>.
   ```

   Partial work: start with "Partially done in <sha>." and end with "Still missing:" and a list.
   Explain the **why** of each change, not only the what: the reader is someone opening the
   issue a year from now.
4. Post it: `gh issue comment <n> --body-file <tmpfile>`.
5. If every criterion is met, tick the boxes in the body (`gh issue edit <n> --body-file`) and
   close it: `gh issue close <n> --reason completed`. Otherwise leave it open.

When the commits are not pushed yet, the sha in the comment will not link until the user
pushes. Say so in one line to the user; do not push unless the repo's push policy allows it.
