import { mkdir, mkdtemp } from 'node:fs/promises';
import { join } from 'node:path';
import { parseArgs } from 'node:util';
import { runVitest, writeRegression } from './regression.js';
import { explore, confirmInBrowser } from './explore.js';
import type { Scenario } from '@preact-bombadil/core';
import type { Task } from './worker.js';
import type { Report } from './protocol.js';

const help = `Usage:
  preact-bombadil explore <scenario.tsx> [--time-limit 10s] [--headed]
  preact-bombadil check <scenario.ts> [--seed 42] [--runs 25] [--steps 30] [--dom]

Both modes support --out <artifact-directory> and --write-test <path.test.ts>.
By default, verified failures produce a regression.ts preview in the run directory.
Exit codes: 0 passed, 1 setup or execution error, 2 property violated.`;

function numeric(input: string | undefined) {
  if (input === undefined) return;
  if (!/^\d+$/.test(input))
    throw new Error('Expected a nonnegative integer, received ' + input);
  return Number(input);
}

async function reproduce(
  dir: string,
  file: string,
  environment: Scenario['environment'],
  failure: NonNullable<Report['failure']>,
  browser: boolean,
  headed: boolean
) {
  const confirmation = join(dir, 'confirmation');
  await mkdir(confirmation, { recursive: true });
  const replay = await runVitest(confirmation, file, environment, {
    kind: 'replay',
    failure
  });
  if (replay.status !== 'failed') {
    console.error(
      'Could not reproduce in a fresh Vitest process. Check for state shared across attempts.'
    );
    if (replay.status === 'unconfirmed') console.error(replay.reason);
    return false;
  }
  if (browser && !(await confirmInBrowser(dir, file, failure, headed))) {
    console.error('Steps diverged in Chrome. See ' + join(dir, 'replay', 'report.json'));
    return false;
  }
  return true;
}

async function main() {
  const { positionals, values } = parseArgs({
    options: {
      'time-limit': { type: 'string' },
      out: { type: 'string', default: '.bombadil' },
      'write-test': { type: 'string' },
      headed: { type: 'boolean' },
      dom: { type: 'boolean' },
      seed: { type: 'string' },
      runs: { type: 'string' },
      steps: { type: 'string' },
      help: { type: 'boolean', short: 'h' }
    },
    allowPositionals: true
  });
  const [command, file] = positionals;
  if (values.help || !command) return console.log(help);
  if (!file || positionals.length !== 2 || (command !== 'explore' && command !== 'check'))
    throw new Error(help);
  const incompatible =
    command === 'explore' ? ['dom', 'seed', 'runs', 'steps'] : ['time-limit', 'headed'];
  for (const key of Object.keys(values)) {
    if (incompatible.includes(key))
      throw new Error(`--${key} is not available for ${command}.`);
  }
  await mkdir(values.out, { recursive: true });
  const dir = await mkdtemp(join(values.out, 'run-'));
  let task: Task;
  let environment: Scenario['environment'];
  if (command === 'explore') {
    const report = await explore(dir, file, {
      timeLimit: values['time-limit'] ?? '10s',
      headed: !!values.headed
    });
    if (!report.failure) return console.log('No property violations found.');
    environment = report.environment;
    task = { kind: 'verify', failure: report.failure };
    console.log(
      `Checking "${report.failure.property}" in Vitest and minimizing the trace…`
    );
  } else {
    environment = values.dom ? 'jsdom' : 'node';
    task = {
      kind: 'check',
      options: {
        seed: numeric(values.seed),
        runs: numeric(values.runs),
        steps: numeric(values.steps)
      }
    };
    console.log(`Checking ${file} in ${environment}. Artifacts in ${dir}`);
  }
  const verdict = await runVitest(dir, file, environment, task);
  if (verdict.status === 'passed') {
    if (!verdict.actions)
      throw new Error('No action completed. Check the scenario guards.');
    return console.log(
      `Passed ${verdict.runs} runs and ${verdict.actions} actions with seed ${verdict.seed}.`
    );
  }
  process.exitCode = 2;
  if (verdict.status === 'unconfirmed') {
    console.error('Unconfirmed failure. No test written.', verdict.reason);
    return;
  }
  const original = task.kind === 'verify' ? task.failure : verdict.original;
  const browser = task.kind === 'verify';
  const verify = (directory: string, failure: NonNullable<Report['failure']>) =>
    reproduce(directory, file, environment, failure, browser, !!values.headed);
  let { failure } = verdict;
  console.log(
    browser
      ? 'Replaying in fresh Vitest and Chrome sessions…'
      : 'Replaying in a fresh Vitest process…'
  );
  if (!(await verify(dir, failure))) {
    if (!original || original.steps.length === failure.steps.length) {
      console.error('Unconfirmed failure. No test written.', failure.message);
      return;
    }
    console.log('Checking the original interaction without minimizing…');
    failure = original;
    if (!(await verify(join(dir, 'original'), failure))) {
      console.error('Unconfirmed failure. No test written.', failure.message);
      return;
    }
    console.log('Keeping all original steps.');
    if (verdict.seed !== undefined)
      console.log(`Seed ${verdict.seed}, run ${verdict.run}`);
  } else if (original && browser) {
    console.log(`Reduced ${original.steps.length} actions to ${failure.steps.length}.`);
  }
  console.error(failure.message);
  const preview = join(dir, 'regression.ts');
  let test = values['write-test'] ?? preview;
  try {
    await writeRegression(file, test, environment, failure);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'EEXIST' || test === preview)
      throw error;
    console.warn(`Keeping existing ${test}. Saving a preview instead.`);
    test = preview;
    await writeRegression(file, test, environment, failure);
  }
  console.log(`Wrote ${test}`);
}
main().catch(error => {
  console.error(error instanceof Error ? error.message : String(error));
  process.exitCode = 1;
});
