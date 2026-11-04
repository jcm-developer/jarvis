---
name: setup-project
description: Installs or updates the shared project standard in the current repository - AGENTS.md and CLAUDE.md, docs/ (code style with Google docblocks, workflow, domains, operations, decisions), the check-docs script, commit hooks, CI, issue templates, GitHub labels and Claude Code settings. Use when the user asks to set up, bootstrap, standardise or update a repository's docs, conventions or tooling, or when a repo has no AGENTS.md yet.
argument-hint: "[update]"
---

# Setup project

Brings a repository to the shared standard. Runs on a new or an existing repo, and is safe to
re-run: the second run is an **update** that refreshes the generic files and never touches
project-specific content.

Templates live in `${CLAUDE_SKILL_DIR}/templates/`. Every generated file is English and has no
em dash (U+2014).

## Step 1: Analyse before writing

Read, do not guess. Build a short inventory and show it to the user before Step 2:

- **Mode:** `install` (no `AGENTS.md`) or `update` (it exists, or `$ARGUMENTS` is `update`).
- **Languages and frameworks:** from manifests (`package.json`, `pyproject.toml`,
  `requirements.txt`, `go.mod`, `Cargo.toml`, ...) and file extensions. Note `.vue`,
  `.svelte`, `.astro` files and whether `<script lang="ts">` is used.
- **Commands:** install, dev, test, build, lint, typecheck, from `package.json` scripts,
  `Makefile`, `pyproject.toml`, CI files. These become the gate.
- **Structure:** top two levels of the tree (respecting `.gitignore`) and the folders that hold
  the main logic.
- **Feature areas:** 3 to 10 candidate domains from folder and module names (`auth`, `billing`,
  `search`...). Each becomes a `docs/domains/<area>.md` and an `area:` label.
- **Existing docs and conventions:** README, CONTRIBUTING, existing `AGENTS.md`/`CLAUDE.md`,
  `.cursorrules`, `.github/copilot-instructions.md`, docs folders, lint configs. Their rules
  move into the new homes; nothing is lost.
- **Git and GitHub:** default branch, remote (`gh repo view --json nameWithOwner`), whether
  `gh` is authenticated.

Ask the user only what the code cannot answer: the one-line project summary when the README
does not give one, the push policy (default: "Agents commit, the user pushes"), and whether to
add the optional linters (Step 3, item 9).

## Step 2: Plan the changes

List every file you will create, update or leave alone, with one line each. In `update` mode,
mark which sections of each existing file are generic (refreshed from the template) and which
are project-specific (kept verbatim). Wait for the user's go-ahead.

## Step 3: Write the files

| # | Target | Source | Install | Update |
|---|---|---|---|---|
| 1 | `AGENTS.md` | `templates/AGENTS.md` | Fill every `{{...}}` | Refresh Sections 1, 4 (rules part), 6, 7; keep Section 2, maps, domain rows, project rules |
| 2 | `CLAUDE.md` | `templates/CLAUDE.md` | Copy; move any rules in an old `CLAUDE.md` into `AGENTS.md` first | Same |
| 3 | `docs/code-style.md` | `templates/docs/code-style.md` | Keep only the `lang:` blocks for languages present, drop the markers, fill Naming and Tests from the code | Refresh shared rules and language blocks; keep Naming, Tests and any project rule |
| 4 | `docs/workflow.md` | `templates/docs/workflow.md` | Copy | Overwrite |
| 5 | `docs/operations.md` | `templates/docs/operations.md` | Fill from `.env.example`, `process.env`/`os.environ` reads, CI and deploy files; drop sections with nothing to say | Keep |
| 6 | `docs/decisions.md` | `templates/docs/decisions.md` | Seed with "historical" entries for the structural choices visible in the code (framework, database, hosting, monorepo or not) | Keep |
| 7 | `docs/domains/<area>.md` | `templates/domain.md` | One per area, filled from the code; mark unknowns as `TODO(verify)` instead of guessing | Keep; add missing areas |
| 8 | `scripts/check-docs.mjs` | `templates/scripts/check-docs.mjs` | Copy | Overwrite |
| 9 | Linters (optional) | `templates/lint/` | JS/TS: merge `eslint-jsdoc.js` into `eslint.config.js` and add the dev dependency. Python: merge `ruff-pyproject.toml` into `pyproject.toml` | Leave as is |
| 10 | `.githooks/commit-msg`, `.githooks/pre-commit` | `templates/githooks/` | Copy, then run the commands below | Overwrite |
| 11 | `.github/workflows/standards.yml` | `templates/github/workflows/standards.yml` | Copy | Overwrite |
| 12 | `.github/ISSUE_TEMPLATE/`, `.github/pull_request_template.md` | `templates/github/` | Copy | Overwrite |
| 13 | `.gitattributes` | `templates/gitattributes` | Append the lines that are missing | Same |
| 14 | `.claude/settings.json` | `templates/claude/settings.json` | Merge key by key into the existing file; never drop the user's keys | Same |
| 15 | `README.md` | `readme` skill | Run the `readme` skill | Only when the user asks |

Filling `AGENTS.md`:

- `{{PROJECT_SUMMARY}}`: two or three sentences, what it is and for whom.
- `{{STACK_TABLE}}`: `| Layer | Technology |` table.
- `{{REPO_TREE}}`: the top two levels, first line `<repo-name>/`, one `# comment` per entry,
  only paths that exist (check-docs verifies them). For a folder whose files you list one by
  one, put the scoped map in that folder's own `AGENTS.md` with `<!-- check-docs: map strict -->`
  so a new file there fails the check until it is mapped. Add a matching `CLAUDE.md` with
  `@AGENTS.md` next to every scoped `AGENTS.md`.
- `{{EXTRA_HOMES}}`, `{{EXTRA_TRIGGERS}}`: rows for scoped `AGENTS.md` files, `DESIGN.md` or
  other homes that exist. Remove the placeholder line when there are none.
- `{{DOMAIN_ROWS}}`: `| \`<area>.md\` | <what it covers> |` per domain doc.
- `{{PROJECT_RULES}}`: rules found in Step 1 (old agent files, lint configs, README). Remove the
  line when there are none.
- `{{GATE}}`: the real commands, per folder (`npm test` and `npm run build` in `web/`...).
- `{{PUSH_POLICY}}`: default `Agents commit, the user pushes. Never run git push.`

An existing `scripts/check-docs.mjs` or hook from an older setup is replaced; port any
project-specific check it had into the new script's structure and mention it to the user.

Commands after copying the hooks and passing Step 4.1 (Windows included):

```bash
git config core.hooksPath .githooks
git add --chmod=+x .githooks/commit-msg .githooks/pre-commit
```

Labels (needs `gh`; skip with a note when it is not authenticated):

```bash
node "${CLAUDE_SKILL_DIR}/scripts/sync-labels.mjs" "area: <area>=<what it covers>" ...
```

## Step 4: Verify

1. `node scripts/check-docs.mjs` passes. In an existing repo, run it **before** enabling the
   hooks (the pre-commit hook runs it on every commit). Old em dashes and `@returns` tags show
   up here: report the count per folder and let the user choose, per folder, between a
   separate cleanup commit (`style: replace em dashes` / `docs: use @return in docblocks`)
   and an exemption. Exempt only content where the dash is legitimate (translations, prompts,
   prose in another language) with an `em-dash: <folder>/` line in `.checkdocsignore`; code
   comments and docs never get one. Then enable the hooks.
   Fix the docs, never the script, unless the script is wrong; then fix it here in
   project-standards too. Fix the docs, never the script, unless the script is
   wrong; then fix it here in project-standards too.
2. The hook rejects a bad message and accepts a good one:
   `printf 'Added stuff\n' > /tmp/m && sh .githooks/commit-msg /tmp/m` fails;
   `printf 'docs: add agent docs\n' > /tmp/m && sh .githooks/commit-msg /tmp/m` passes.
3. Search the new docs for every `{{` and `TODO(verify)` left and list them to the user.

## Step 5: Commit

Commit with the `commit` skill: `docs: set up project standards` on install,
`chore: update project standards` on update. Then tell the user, in one short list: what was
created, what is still `TODO(verify)`, and that every clone needs
`git config core.hooksPath .githooks` once (the `commit` skill sets it when missing).

## Rules

- Never delete existing documentation content. Move it to its new home, or keep it.
- Never overwrite a project-specific section in `update` mode; show a diff when unsure.
- Never invent facts in the docs. A domain doc with three verified bullets beats a full page
  of guesses.
- The README is for humans and is not a source of rules; rules go to `AGENTS.md`.
