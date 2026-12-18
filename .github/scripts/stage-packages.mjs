import { execFileSync } from 'node:child_process';
import { appendFileSync, readFileSync, readdirSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

const read = file => JSON.parse(readFileSync(file, 'utf8'));
const registry = 'https://registry.npmjs.org/';

// Follow the release group's order so the shared runtime is staged first.
// Never traverse example apps, dependencies, or temporary test fixtures.
export function packages() {
  const {
    fixed: [group]
  } = read('.changeset/config.json');
  const manifests = new Map();
  for (const dir of readdirSync('packages', { withFileTypes: true })) {
    if (!dir.isDirectory()) continue;
    const path = './packages/' + dir.name;
    const pkg = read(path + '/package.json');
    if (!pkg.private) manifests.set(pkg.name, { ...pkg, path });
  }
  return group.map(name => {
    const pkg = manifests.get(name);
    if (!pkg?.version || pkg.publishConfig?.access !== 'public')
      throw new Error('Expected a public package with a version: ' + name);
    return pkg;
  });
}

export async function pending(packages, tags, request = fetch) {
  const result = [];
  for (const pkg of packages) {
    const { name, version } = pkg;
    const id = name + '@' + version;
    // GitHub tags are created on staging. Until approval the version is
    // absent from npm, so checking the registry alone can stage it twice.
    if (version === '0.0.0' || tags.has(id)) continue;
    const response = await request(registry + encodeURIComponent(name), {
      headers: { accept: 'application/vnd.npm.install-v1+json' }
    });
    if (response.status !== 404) {
      if (!response.ok)
        throw new Error('Could not query ' + name + ': HTTP ' + response.status);
      const { versions } = await response.json();
      if (!versions) throw new Error('Missing versions for ' + name);
      if (Object.hasOwn(versions, version)) continue;
    }
    result.push(pkg);
  }
  return result;
}

function stageArgs(pkg, dryRun, provenance) {
  const tag =
    pkg.version.match(/^\d+\.\d+\.\d+-([a-zA-Z][\w-]*)/)?.[1] ??
    (pkg.version.includes('-') ? 'next' : 'latest');
  const args = [
    'stage',
    'publish',
    pkg.path,
    '--access',
    'public',
    '--tag',
    tag,
    '--json'
  ];
  if (dryRun) args.push('--dry-run', '--no-git-checks');
  if (provenance) args.push('--provenance');
  return args;
}

export function stage(candidates, { dryRun, provenance }, run = execFileSync) {
  for (const pkg of candidates) {
    const id = pkg.name + '@' + pkg.version;
    console.log((dryRun ? 'Previewing ' : 'Staging ') + id);
    run('pnpm', stageArgs(pkg, dryRun, provenance), { stdio: 'inherit' });
    if (dryRun) continue;
    // changesets/action consumes this line to push each successful tag and
    // create its GitHub Release, including on partial staging failures.
    run('git', ['tag', '-a', id, '-m', id], { stdio: 'inherit' });
    console.log('New tag: ' + id);
  }
  if (!dryRun && candidates.length)
    console.log(
      'Review the staged packages on npm and approve with npm stage approve <stage-id>.'
    );
}

async function main(mode) {
  if (!['--check', '--dry-run', '--stage'].includes(mode))
    throw new Error('Choose --check, --dry-run or --stage');
  const dryRun = mode === '--dry-run';
  const all = packages();
  const candidates = dryRun
    ? all
    : await pending(
        all,
        new Set(execFileSync('git', ['tag', '--list'], { encoding: 'utf8' }).split('\n'))
      );
  if (mode === '--check') {
    const output = 'should_publish=' + Boolean(candidates.length) + '\n';
    if (process.env.GITHUB_OUTPUT) appendFileSync(process.env.GITHUB_OUTPUT, output);
    process.stdout.write(output);
    return;
  }
  stage(candidates, { dryRun, provenance: process.env.PUBLIC_REPOSITORY === 'true' });
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  await main(process.argv[2]);
}
