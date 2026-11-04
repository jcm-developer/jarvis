---
name: readme
description: Writes or rewrites a project's root README.md in the shared professional format - optional banner, one-line pitch, anchor nav, grouped features, badges and stack table, optional Mermaid architecture, copy-paste getting started, short structure and doc links - short and easy to scan. Use when the user asks to create, improve, rewrite, shorten or update a README, or when setup-project installs the standard.
---

# README

The root README is the human front door: in 10 seconds a reader knows what the project is, in
5 minutes they run it. Rules for agents live in `AGENTS.md`, not here.

Template: `${CLAUDE_SKILL_DIR}/template.md`.

## Steps

1. **Gather facts from the code:** what the project does (existing README, `package.json` /
   `pyproject.toml` description, routes, pages, CLI commands), the stack with major versions
   from the manifests, the real install and run commands, the top two levels of the tree,
   whether a banner or logo exists in the repo.
2. **Keep what is good.** If a README exists, keep its correct content and voice; restructure
   it into the template order instead of rewriting from zero. Ask before dropping a section
   the author clearly cared about.
3. **Fill the template:**
   - Pitch: one or two sentences, concrete. No "modern", "powerful", "blazing fast" unless
     backed by a number.
   - Features: what the user can do, grouped with a bold label when there are more than ~6,
     1 to 3 one-line bullets per group.
   - Badges: one per main technology, same shields.io style
     (`labelColor=0d1117`); never invent CI or coverage badges that do not exist.
   - Architecture: only when there is more than one moving part; Mermaid of at most ~10 nodes
     plus 2 to 4 sentences.
   - Getting started: prerequisites in one line, then commands that run as pasted.
   - Project structure: top two levels, one comment per line. The full map lives in
     `AGENTS.md`.
   - Documentation: links to `AGENTS.md` and `docs/`.
4. **Cut:** drop empty or obvious sections, every template comment and unused placeholder. The
   result stays under ~150 lines of Markdown. Detail goes to `docs/` with a link.
5. **Check:** every relative link resolves, every command exists in the manifests, no em dash,
   English. Run `node scripts/check-docs.mjs` when the repo has it.

## Style

- Sentence case headings, `---` between top-level sections.
- Short paragraphs, no walls of text, no marketing tone, no emoji in headings.
- Code, commands, file names and symbols in backticks.
- Same tone in every repository, so the user's projects read as one family.
