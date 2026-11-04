<!--
README template. Rules (skills/readme/SKILL.md):
- Under ~150 lines of Markdown. A reader knows what it is in 10 seconds and runs it in 5 minutes.
- Drop any section that would be empty or obvious. Never invent features or badges.
- Detail lives in AGENTS.md and docs/; the README links there instead of repeating it.
- Delete every comment like this one.
-->
<p align="center">
  <!-- Optional banner, 1280x320 or similar, stored in docs/assets/. Delete this block if none. -->
  <img src="docs/assets/readme-banner.png" alt="{{Name}}: {{tagline}}" width="100%" />
</p>

<h1 align="center">{{Name}}</h1>  <!-- Only when there is no banner carrying the name. -->

<p align="center">
  {{One or two sentences: what it is, who it is for, the one thing that sets it apart.}}
</p>

<p align="center">
  <a href="#features">Features</a> ·
  <a href="#tech-stack">Tech stack</a> ·
  <a href="#getting-started">Getting started</a> ·
  <a href="#documentation">Documentation</a>
</p>

---

## Features

<!-- Grouped when there are more than ~6. Bold group name, then 1 to 3 bullets of one line each. -->

**{{Group}}**
- {{What the user can do, not how it is built.}}

---

## Tech stack

<p>
  <!-- One shields.io badge per main technology, same style:
       https://img.shields.io/badge/<Name>-<version>-<hex>?logo=<slug>&logoColor=white&labelColor=0d1117 -->
  <img alt="{{Tech}}" src="https://img.shields.io/badge/{{Tech}}-{{version}}-{{hex}}?logo={{slug}}&logoColor=white&labelColor=0d1117" />
</p>

| Layer | Technology |
|---|---|
| {{Frontend / Backend / Data / Hosting ...}} | {{Technology and version}} |

---

## Architecture

<!-- Only when there is more than one moving part. A Mermaid flowchart of at most ~10 nodes,
     then 2 to 4 sentences on where the logic lives and how data flows. -->

```mermaid
flowchart LR
  user([User]) --> app[{{App}}]
  app --> api[(Backend / DB)]
```

---

## Getting started

<!-- Prerequisites in one line, then copy-pasteable commands. Nothing the reader must guess. -->

Requires {{runtime and version}}.

```bash
{{clone, install and run commands}}
```

Environment variables, deploy and CI: [docs/operations.md](docs/operations.md).

---

## Project structure

<!-- Top two levels only, one comment per line. The full map lives in AGENTS.md. -->

```
{{name}}/
├── src/           # {{...}}
├── docs/          # Domains, operations, workflow and decisions
└── AGENTS.md      # Agent rules and documentation map
```

---

## Documentation

- [AGENTS.md](AGENTS.md): entry point, global rules and the map of where everything lives.
- [docs/](docs/): one file per feature domain, plus code style, workflow, operations and the
  decision log.

<!-- Optional, last: ## License, one line linking LICENSE. -->
