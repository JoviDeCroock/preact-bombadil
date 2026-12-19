import { handleInterrupts } from './process.js';
import { mkdir, mkdtemp, writeFile } from 'node:fs/promises';
import { basename, join } from 'node:path';
import { parseArgs } from 'node:util';
import { readFinding, recordFinding, saveSuite } from './suite.js';
import { runVitest, writeRegression } from './regression.js';
import { explore, confirmInBrowser, minimizeInBrowser } from './explore.js';
import {
  requireProperties,
  type PropertyCoverage,
  type Scenario
} from '@preact-bombadil/core';
import type { Task } from './worker.js';
import type { Report } from './protocol.js';

const help = `Usage:
  preact-bombadil explore <scenario.tsx> [--time-limit 10s] [--headed]
  preact-bombadil check <scenario.ts> [--seed 42] [--runs 25] [--steps 30] [--dom]
  preact-bombadil catalog <scenario.ts> [--dom] [--max-depth 12] [--max-states 100] [--max-transitions 500]
  preact-bombadil save <scenario.tsx> --from <run-directory> [--title <description>]

Use --save to group confirmed cases in a sibling <name>.regression.test.ts.
Use --title <description> to name a case or --write-test <path.test.ts> for a new file.
All modes support --out <artifact-directory>. Existing tests are never overwritten.
Use --require-action <name> repeatedly to require key interactions for a pass.
Use --require-property <name> repeatedly to require at least one evaluation.
Use --max-shrinks <count> to limit reduction attempts (default 200, 0 to skip).
By default, verified failures produce a regression.ts preview in the run directory.
Exit codes: 0 passed, 1 incomplete search or execution error, 2 property violated.`;

function numeric(input: string | undefined) {
  if (input === undefined) return;
  if (!/^\d+$/.test(input) || !Number.isSafeInteger(Number(input)))
    throw new Error('Expected a nonnegative integer, received ' + input);
  return Number(input);
}

function printHits(hits: Record<string, number>) {
  console.log(
    'Action hits: ' +
      Object.entries(hits)
        .map(([name, n]) => name + '=' + n)
        .join(', ')
  );
}

function printProperties(coverage: PropertyCoverage) {
  const counts = Object.entries(coverage);
  if (!counts.length) return;
  console.log(
    'Properties: ' +
      counts
        .map(
          ([name, c]) => name + '=' + c.checked + ' checked, ' + c.skipped + ' skipped'
        )
        .join(' · ')
  );
  for (const [name, c] of counts) {
    if (c.skipped && !c.checked) console.warn('Property never checked: ' + name);
    else if (c.skipped && !c.afterAction)
      console.warn('Property checked only at setup: ' + name);
  }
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
      save: { type: 'boolean' },
      title: { type: 'string' },
      from: { type: 'string' },
      'max-shrinks': { type: 'string' },
      'max-depth': { type: 'string' },
      'max-states': { type: 'string' },
      'max-transitions': { type: 'string' },
      'require-property': { type: 'string', multiple: true },
      'require-action': { type: 'string', multiple: true },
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
  if (values.help || !command || command === 'help') return console.log(help);
  if (
    !file ||
    positionals.length !== 2 ||
    !['explore', 'check', 'catalog', 'save'].includes(command)
  )
    throw new Error(help);
  if (values.title !== undefined && !values.title.trim())
    throw new Error('Provide a non-empty --title.');
  if (command === 'save' && !values.from)
    throw new Error('Use save <scenario> --from <run-directory>.');
  const incompatible = [
    ...(command === 'save'
      ? ['save', 'max-shrinks', 'require-property', 'require-action', 'dom']
      : ['from']),
    ...(command === 'explore' ? ['dom'] : ['time-limit', 'headed']),
    ...(command === 'check' ? [] : ['seed', 'runs', 'steps']),
    ...(command === 'catalog' ? [] : ['max-depth', 'max-states', 'max-transitions'])
  ];
  for (const key of Object.keys(values)) {
    if (incompatible.includes(key))
      throw new Error(`--${key} is not available for ${command}.`);
  }
  const maxShrinks = numeric(values['max-shrinks']);
  if (values.save && values['write-test'] !== undefined)
    throw new Error('Choose either --save or --write-test <path.test.ts>.');
  function requireCoverage(hits: Record<string, number>, coverage: PropertyCoverage) {
    requireProperties(coverage, values['require-property']);
    const missed = values['require-action']?.filter(
      name => !Object.hasOwn(hits, name) || !hits[name]
    );
    if (missed?.length)
      throw new Error('Required actions did not run: ' + missed.join(', '));
  }
  await mkdir(values.out, { recursive: true });
  const dir = await mkdtemp(join(values.out, 'run-'));
  const ignored = basename(values.out) === '.bombadil' ? values.out : dir;
  try {
    await writeFile(join(ignored, '.gitignore'), '*\n', { flag: 'wx' });
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error;
  }
  const title = values.title?.trim();
  const emit = async (
    environment: Scenario['environment'],
    browser: boolean,
    failure: NonNullable<Report['failure']>
  ) => {
    await recordFinding(dir, file, environment, browser, failure);
    const preview = join(dir, 'regression.ts');
    const grouped = values.save || (command === 'save' && !values['write-test']);
    try {
      if (grouped) {
        const result = await saveSuite(file, environment, failure, title);
        if (!result.duplicate) {
          console.log((result.appended ? 'Appended to ' : 'Wrote ') + result.test);
          return;
        }
        console.warn(
          'Keeping existing ' + result.test + '. This replay is already saved.'
        );
      } else if (values['write-test']) {
        await writeRegression(file, values['write-test'], environment, failure, title);
        console.log('Wrote ' + values['write-test']);
        return;
      }
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error;
      console.warn('Keeping existing test. Saving a preview instead.');
      if (command === 'save') process.exitCode = 1;
    }
    await writeRegression(file, preview, environment, failure, title);
    console.log('Wrote ' + preview);
  };
  if (command === 'save') {
    const { environment, browser, failure } = await readFinding(values.from!, file);
    console.log('Rechecking the recorded steps. Artifacts in ' + dir);
    if (!(await reproduce(dir, file, environment, failure, browser, false)))
      throw new Error('The saved finding no longer reproduces. No test written.');
    return emit(environment, browser, failure);
  }
  let task: Task;
  let environment: Scenario['environment'];
  if (command === 'explore') {
    const report = await explore(dir, file, {
      timeLimit: values['time-limit'] ?? '10s',
      headed: !!values.headed
    });
    printHits(report.hits);
    printProperties(report.coverage);
    if (!report.failure) {
      requireCoverage(report.hits, report.coverage);
      return console.log('No property violations found.');
    }
    environment = report.replayEnvironment;
    task = { kind: 'verify', failure: report.failure, maxShrinks };
    console.log(
      `Checking "${report.failure.property}" in Vitest and minimizing the trace…`
    );
  } else {
    environment = values.dom ? 'jsdom' : 'node';
    task =
      command === 'catalog'
        ? {
            kind: 'catalog',
            maxShrinks,
            options: {
              maxDepth: numeric(values['max-depth']),
              maxStates: numeric(values['max-states']),
              maxTransitions: numeric(values['max-transitions'])
            }
          }
        : {
            kind: 'check',
            options: {
              maxShrinks,
              seed: numeric(values.seed),
              runs: numeric(values.runs),
              steps: numeric(values.steps)
            }
          };
    console.log(`Checking ${file} in ${environment}. Artifacts in ${dir}`);
  }
  const verdict = await runVitest(dir, file, environment, task);
  if ('coverage' in verdict && verdict.coverage) printProperties(verdict.coverage);
  if (verdict.status === 'catalog') {
    const { states, transitions, truncated } = verdict;
    console.log(
      `Catalogued ${states.length} states and ${transitions.length} transitions in ${join(dir, 'verification.json')}`
    );
    if (truncated)
      throw new Error(
        'Partial catalog. Increase --' +
          truncated.replace(/[A-Z]/g, c => '-' + c.toLowerCase()) +
          '.'
      );
    const hits: Record<string, number> = Object.create(null);
    for (const { step } of transitions) {
      const name = typeof step === 'string' ? step : step[0];
      hits[name] = (hits[name] ?? 0) + 1;
    }
    printHits(hits);
    requireCoverage(hits, verdict.coverage);
    return;
  }
  if (verdict.status === 'passed') {
    printHits(verdict.hits);
    requireCoverage(verdict.hits, verdict.coverage);
    const { runs, actions, seed } = verdict;
    return console.log(
      `Passed ${runs} run${runs === 1 ? '' : 's'} and ${actions} action${actions === 1 ? '' : 's'} with seed ${seed}.`
    );
  }
  if (verdict.status === 'environment') {
    if (task.kind !== 'verify') throw new Error(verdict.reason);
    console.warn(verdict.reason);
    console.log('Minimizing this browser-only finding in Chrome…');
    process.exitCode = 2;
    const found = await minimizeInBrowser(
      dir,
      file,
      task.failure,
      !!values.headed,
      maxShrinks
    );
    if (!found) {
      console.error(
        'Could not reproduce the original finding in Chrome. No test written.',
        task.failure.message
      );
      return;
    }
    console.error(found.message);
    console.log(
      'Confirmed in Chrome only. No test written. See ' +
        join(dir, 'replay', 'report.json')
    );
    return;
  }
  process.exitCode = 2;
  if (verdict.status === 'unconfirmed') {
    console.error('Unconfirmed failure. No test written.', verdict.reason);
    return;
  }
  if (verdict.hits) printHits(verdict.hits);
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
  } else if (original && browser && failure.steps.length < original.steps.length) {
    console.log(`Reduced ${original.steps.length} actions to ${failure.steps.length}.`);
  }
  console.error(failure.message);
  await emit(environment, browser, failure);
}
handleInterrupts();
main().catch(error => {
  console.error(error instanceof Error ? error.message : String(error));
  if (process.exitCode !== 130 && process.exitCode !== 143) process.exitCode = 1;
});
