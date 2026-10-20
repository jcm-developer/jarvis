/**
 * @fileoverview Fails when the docs no longer match the repository.
 *
 * The docs are only useful while they describe the code, and the drift that made them
 * unreliable was always mechanical: a file added without a row in the file map, a tool
 * missing from the catalogue, an env var nobody wrote down, a link to a section that was
 * renamed. Those are cheap to detect and expensive to rediscover by reading, so they are
 * checked here instead of trusted to memory. What a script cannot judge (whether a sentence
 * is still true) stays a rule in AGENTS.md.
 *
 * Node built-ins only: the project takes no dependencies, tooling included.
 *
 * Usage: `npm run check:docs` (exit code 1 on any problem).
 */

import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const EM_DASH = '—';

/** Problems found, one human-readable line each. */
const problems = [];

/**
 * Lists every file under a directory, recursively.
 *
 * @param {string} dir - Absolute directory to walk.
 * @return {string[]} Absolute file paths.
 */
function walk(dir) {
  if (!existsSync(dir)) return [];
  return readdirSync(dir).flatMap((entry) => {
    const full = join(dir, entry);
    return statSync(full).isDirectory() ? walk(full) : [full];
  });
}

/**
 * Returns a path relative to the repo root with forward slashes.
 *
 * @param {string} file - Absolute path.
 * @return {string} The repo-relative path, as the docs write it.
 */
function rel(file) {
  return relative(ROOT, file).split(sep).join('/');
}

/**
 * Reads a repo file as UTF-8.
 *
 * @param {string} path - Repo-relative path.
 * @return {string} The file contents, or an empty string when it does not exist.
 */
function read(path) {
  const full = join(ROOT, path);
  return existsSync(full) ? readFileSync(full, 'utf8') : '';
}

const docFiles = [
  ...['AGENTS.md', 'CLAUDE.md', 'README.md'].map((file) => join(ROOT, file)),
  ...walk(join(ROOT, 'docs')).filter((file) => file.endsWith('.md')),
].filter((file) => existsSync(file));

// 1. No em dash in the docs, and no relative link pointing at nothing.
for (const file of docFiles) {
  const text = readFileSync(file, 'utf8');
  text.split('\n').forEach((line, index) => {
    if (line.includes(EM_DASH)) problems.push(`${rel(file)}:${index + 1}: em dash`);
  });

  for (const match of text.matchAll(/\[[^\]]*\]\(([^)\s]+)\)/g)) {
    const target = match[1];
    if (/^(https?:|mailto:|#)/.test(target)) continue;
    const path = decodeURIComponent(target.split('#')[0]);
    if (!existsSync(resolve(dirname(file), path))) {
      problems.push(`${rel(file)}: broken link to ${target}`);
    }
  }
}

// 2. The file map in docs/architecture.md lists every source file, and nothing that is gone.
const architecture = read('docs/architecture.md');
const sourceFiles = walk(join(ROOT, 'src'))
  .filter((file) => file.endsWith('.ts'))
  .map(rel);
for (const file of sourceFiles) {
  if (!architecture.includes(file)) problems.push(`docs/architecture.md: file map misses ${file}`);
}
for (const file of docFiles) {
  for (const match of readFileSync(file, 'utf8').matchAll(/\bsrc\/[\w./-]+\.ts\b/g)) {
    if (!existsSync(join(ROOT, match[0]))) {
      problems.push(`${rel(file)}: mentions ${match[0]}, which does not exist`);
    }
  }
}

// 3. Every registered tool appears in the catalogue.
const toolNames = new Set();
for (const file of walk(join(ROOT, 'src/tools')).filter((f) => f.endsWith('.ts'))) {
  const text = readFileSync(file, 'utf8');
  for (const match of text.matchAll(/:\s*ToolDefinition\s*=\s*\{[\s\S]*?\bname:\s*'([a-z_]+)'/g)) {
    toolNames.add(match[1]);
  }
}
if (toolNames.size === 0) problems.push('scripts/check-docs.mjs: found no tool definitions');
for (const name of toolNames) {
  if (!architecture.includes(`\`${name}\``)) {
    problems.push(`docs/architecture.md: tool catalogue misses \`${name}\``);
  }
}

// 4. Every env var and binding the Worker declares is documented in operations.md.
const operations = read('docs/operations.md');
const envBlock = read('src/types.ts').match(/export interface Env \{([\s\S]*?)\n\}/);
if (!envBlock) problems.push('scripts/check-docs.mjs: could not find `interface Env` in src/types.ts');
for (const match of envBlock?.[1].matchAll(/^\s+([A-Z][A-Z0-9_]*)\??:/gm) ?? []) {
  if (!operations.includes(match[1])) problems.push(`docs/operations.md: misses env ${match[1]}`);
}

// 5. Every doc path cited from code or config exists.
const codeFiles = [
  ...walk(join(ROOT, 'src')),
  ...walk(join(ROOT, 'scripts')),
  ...walk(join(ROOT, 'supabase')),
  join(ROOT, 'wrangler.toml'),
  join(ROOT, '.dev.vars.example'),
].filter((file) => existsSync(file));
for (const file of codeFiles) {
  const text = readFileSync(file, 'utf8');
  for (const match of text.matchAll(/\b(docs\/[\w/-]+\.md|ARCHITECTURE\.md)/g)) {
    if (!existsSync(join(ROOT, match[1]))) {
      problems.push(`${rel(file)}: points to ${match[1]}, which does not exist`);
    }
  }
  if (/§\s?\d/.test(text)) problems.push(`${rel(file)}: cites a doc by section number (§)`);
}

// 6. Every domain doc is in the AGENTS.md map.
const agents = read('AGENTS.md');
for (const file of walk(join(ROOT, 'docs/domains')).filter((f) => f.endsWith('.md'))) {
  const name = rel(file).replace(/^docs\/domains\//, '');
  if (!agents.includes(`domains/${name}`)) problems.push(`AGENTS.md: domain map misses ${name}`);
}

if (problems.length > 0) {
  console.error(`check-docs: ${problems.length} problem(s)\n`);
  for (const problem of problems) console.error(`  ${problem}`);
  process.exit(1);
}
console.log(
  `check-docs: ok (${docFiles.length} docs, ${sourceFiles.length} source files, ` +
    `${toolNames.size} tools)`,
);
