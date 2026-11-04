/**
 * @fileoverview Builds the Worker for Node and runs the regression suite under `test/`.
 *
 * The Worker is ESM with extensionless imports, which Node cannot load as it is, so the
 * suite runs against a CommonJS build in `.test-build/` (ignored by git). That is the same
 * trick as the scratch pattern in docs/operations.md, made repeatable: Node built-ins only
 * (`node:test`, `node:assert`), no test framework and no `@types/node`, because the project
 * takes no dependencies, tooling included.
 *
 * Usage: `npm test` (exit code 1 on a failed build or a failed test).
 */

import { execFileSync, spawnSync } from 'node:child_process';
import { readdirSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const BUILD = join(ROOT, '.test-build');
const TESTS = join(ROOT, 'test');

rmSync(BUILD, { recursive: true, force: true });
const tsc = createRequire(import.meta.url).resolve('typescript/bin/tsc');
execFileSync(process.execPath, [tsc, '-p', join(ROOT, 'tsconfig.test.json')], {
  cwd: ROOT,
  stdio: 'inherit',
});
// The root package.json says "type": "module"; the build is CommonJS and must say so.
writeFileSync(join(BUILD, 'package.json'), '{ "type": "commonjs" }\n');

const files = readdirSync(TESTS)
  .filter((file) => file.endsWith('.test.cjs'))
  .map((file) => join(TESTS, file));
// Fixed zone for the process, so a test cannot pass only on the developer's machine.
const result = spawnSync(process.execPath, ['--test', ...files], {
  cwd: ROOT,
  stdio: 'inherit',
  env: { ...process.env, TZ: 'UTC' },
});
process.exit(result.status ?? 1);
