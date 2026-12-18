import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const cli = 'packages/cli/bin/preact-bombadil.mjs';
export const vitest = fileURLToPath(import.meta.resolve('vitest/package.json')).replace(
  /package\.json$/,
  'vitest.mjs'
);

export function run(status, ...args) {
  const result = spawnSync(process.execPath, args, { encoding: 'utf8', timeout: 90000 });
  if (result.error) throw result.error;
  const output = result.stdout + result.stderr;
  assert.equal(result.status, status, output);
  return output;
}

export function workspace(t, extension = 'tsx', project = 'components') {
  const dir = mkdtempSync(join('examples', project, 'pb-e2e-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const scenario = join(dir, 'control.bombadil.' + extension);
  const regression = join(dir, 'control.test.ts');
  function execute(status, command, file, ...args) {
    const out = mkdtempSync(join(dir, 'artifacts-'));
    const log = run(
      status,
      cli,
      command,
      file,
      '--out',
      out,
      '--write-test',
      regression,
      ...args
    );
    const artifacts = join(out, readdirSync(out)[0]);
    const read = name => JSON.parse(readFileSync(join(artifacts, name), 'utf8'));
    return { log, read, artifacts };
  }
  return {
    scenario,
    regression,
    catalog(status, file = scenario, ...args) {
      return execute(status, 'catalog', file, ...args);
    },
    check(status, file = scenario, ...args) {
      return execute(status, 'check', file, '--seed', '12', ...args);
    },
    explore(status = 2, limit = '10s') {
      return execute(status, 'explore', scenario, '--time-limit', limit);
    }
  };
}
