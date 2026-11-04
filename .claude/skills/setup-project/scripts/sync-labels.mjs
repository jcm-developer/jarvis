/**
 * Creates or updates the standard GitHub labels, plus one `area:` label per extra argument.
 *
 * Existing labels with the same name are updated in place (`gh label create --force`), so the
 * script is safe to re-run. Labels it does not know about are left alone.
 *
 * Usage: node sync-labels.mjs [--repo owner/name] ["area: api=What the area covers" ...]
 * Requires the GitHub CLI (`gh`), authenticated.
 */
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const LABELS = join(dirname(fileURLToPath(import.meta.url)), '..', 'templates', 'labels.json');
const AREA_COLOR = 'c5def5';

/**
 * Splits the command-line arguments into the target repository and the extra area labels.
 *
 * @param {string[]} argv - The arguments after the script path.
 * @return {{repo: ?string, areas: Object[]}} The repository, or null for the current one, and
 *     the area labels to add.
 */
function parseArgs(argv) {
  let repo = null;
  const areas = [];
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === '--repo') {
      repo = argv[++i];
      continue;
    }
    const [name, description = ''] = argv[i].split('=');
    const label = name.startsWith('area: ') ? name : `area: ${name}`;
    areas.push({ name: label, color: AREA_COLOR, description });
  }
  return { repo, areas };
}

/**
 * Creates the label, or updates its colour and description when it already exists.
 *
 * @param {Object} label - The label to write.
 * @param {string} label.name - The label name.
 * @param {string} label.color - The hex colour, without the hash.
 * @param {string} label.description - The label description.
 * @param {?string} repo - The `owner/name` repository, or null for the current one.
 */
function upsertLabel({ name, color, description }, repo) {
  const args = ['label', 'create', name, '--color', color, '--description', description, '--force'];
  if (repo) args.push('--repo', repo);
  execFileSync('gh', args, { stdio: ['ignore', 'ignore', 'inherit'] });
  console.log(`label: ${name}`);
}

const { repo, areas } = parseArgs(process.argv.slice(2));
const labels = [...JSON.parse(readFileSync(LABELS, 'utf8')), ...areas];
for (const label of labels) upsertLabel(label, repo);
