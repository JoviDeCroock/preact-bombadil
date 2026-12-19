import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { copyFile, mkdir, writeFile, mkdtemp, rm, rename } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { join, resolve } from 'node:path';
import { createInterface } from 'node:readline';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { runLogged, detached, completion } from './process.js';
import { build } from 'esbuild';
import { reduceTrace, type Step } from '@preact-bombadil/core';
import type { Report } from './protocol.js';

const require = createRequire(import.meta.url);

// The pinned Bombadil package only exports types. Resolve its bin from the CLI's dependency tree.
function bombadil() {
  const name = '@antithesishq/bombadil';
  const bin = require.resolve
    .paths(name)
    ?.map(folder => join(folder, name, 'bin/bombadil.js'))
    .find(file => existsSync(file));
  if (!bin) throw new Error('Cannot locate the bundled Bombadil CLI');
  return bin;
}

// Keep Bombadil in charge of parsing and enforcing the time limit. For its
// documented duration forms, also give the page a deadline for new input.
export function durationMs(limit: string) {
  const match = /^(\d+(?:\.\d+)?)([smhd])$/.exec(limit);
  if (!match) return 0;
  const unit = { s: 1000, m: 60000, h: 3600000, d: 86400000 };
  return Number(match[1]) * unit[match[2] as keyof typeof unit];
}

async function fixture(
  file: string,
  dir: string,
  timeLimit: string,
  plan?: readonly Step[],
  skipUnavailable = false
) {
  const bridge = fileURLToPath(new URL('./browser.js', import.meta.url));
  const result = await build({
    stdin: {
      contents: `
        import {install} from ${JSON.stringify(bridge)};
        const load = () => import(${JSON.stringify(resolve(file))}).then(module => module.default);
        install(load,${plan ? 'JSON.parse(' + JSON.stringify(JSON.stringify(plan)) + ')' : 'undefined'},${skipUnavailable});
      `,
      resolveDir: process.cwd()
    },
    define: {
      'process.env.NODE_ENV': '"test"',
      'import.meta.env': JSON.stringify({
        MODE: 'test',
        DEV: true,
        PROD: false,
        SSR: false,
        BASE_URL: '/'
      })
    },
    jsx: 'automatic',
    jsxImportSource: 'preact',
    target: 'chrome120',
    format: 'iife',
    platform: 'browser',
    bundle: true,
    outfile: join(dir, 'fixture.js'),
    write: false,
    loader: {
      '.png': 'dataurl',
      '.svg': 'dataurl',
      '.woff2': 'dataurl',
      '.jpg': 'dataurl'
    },
    legalComments: 'none',
    logLevel: 'silent'
  });
  const html = join(dir, 'index.html');
  const js = result.outputFiles.find(output => output.path.endsWith('.js'))!.text;
  const css = result.outputFiles.find(output => output.path.endsWith('.css'))?.text ?? '';
  const budget = plan ? 0 : durationMs(timeLimit);
  const deadline = budget ? Date.now() + budget : 0;
  await writeFile(
    html,
    `<!doctype html><meta charset="utf-8"><title>Preact Bombadil</title><style>${css}</style><body><script data-deadline="${deadline}">${js}</script></body>`
  );
  const spec = join(dir, 'spec.js');
  await copyFile(new URL('./spec.js', import.meta.url), spec);
  return [pathToFileURL(html).href, spec];
}

export function readReport(line: string, previous?: Report): Report | undefined {
  const state = JSON.parse(line);
  // Bombadil may append a time-limit marker instead of a final state.
  // Only that marker can preserve a preceding, fully captured observation.
  if (!state.metadata && state.error?.kind === 'time_limit') return previous;
  const snapshot = state.metadata?.snapshots?.find(
    (cell: { name: string }) => cell.name === 'report'
  );
  if (typeof snapshot?.value !== 'string') return;
  const report = JSON.parse(snapshot.value);
  if (report?.protocol === 'preact-bombadil/1') return report;
}

async function traceReport(trace: string) {
  const child = spawn(process.execPath, [bombadil(), 'trace', '--json', trace], {
    detached,
    stdio: ['ignore', 'pipe', 'inherit']
  });
  const done = completion(child);
  let report: Report | undefined;
  for await (const line of createInterface({ input: child.stdout })) {
    // A navigation can replace the fixture with a page that has no bridge.
    // Never accept the last *previous* report as evidence of a clean finish.
    if (line.trim()) report = readReport(line, report);
  }
  if ((await done) !== 0 || !report)
    throw new Error(
      'No scenario in the final browser state. Check navigation and browser errors, or increase --time-limit if Chrome was still starting.'
    );
  return report;
}

export async function explore(
  dir: string,
  file: string,
  options: {
    timeLimit: string;
    headed: boolean;
    plan?: readonly Step[];
    skipUnavailable?: boolean;
  }
) {
  const trace = join(dir, 'trace.bin');
  const fixtureArgs = await fixture(
    file,
    dir,
    options.timeLimit,
    options.plan,
    options.skipUnavailable
  );
  const args = [
    'browser',
    'test',
    ...fixtureArgs,
    '--output-path',
    trace,
    '--time-limit',
    options.timeLimit,
    '--exit-on-violation'
  ];
  if (!options.headed) args.push('--headless');
  if (!options.plan)
    console.log(`Exploring ${file} for ${options.timeLimit}. Artifacts in ${dir}`);
  const code = await runLogged([bombadil(), ...args], join(dir, 'bombadil.log'), [0, 2]);
  const report = await traceReport(trace);
  await writeFile(join(dir, 'report.json'), JSON.stringify(report, null, 2) + '\n');
  if (options.plan) return report;
  if (report.error) throw new Error(report.error);
  if (code === 2 && !report.failure)
    throw new Error('Browser violation outside a scenario property. See the trace.');
  if (report.phase === 'busy')
    throw new Error(
      'The run ended before the current action settled. Check async work or increase --time-limit.'
    );
  if (code === 0 && !report.actions)
    throw new Error(
      'No action completed. Check guards and the visibility of click targets.'
    );
  const { actions, clicks } = report;
  console.log(
    `${actions} action${actions === 1 ? '' : 's'}, including ${clicks} native click${clicks === 1 ? '' : 's'}`
  );
  if (report.presses) console.log('Native key presses: ' + report.presses);
  const missed = Object.keys(report.offered).filter(
    name => !Object.hasOwn(report.hits, name)
  );
  if (missed.length) console.warn('Offered but never exercised: ' + missed.join(', '));
  return report;
}

/** Replay only the candidate steps, retaining real hit testing in Chrome. */
export async function confirmInBrowser(
  dir: string,
  file: string,
  failure: NonNullable<Report['failure']>,
  headed: boolean
) {
  const destination = join(dir, 'replay');
  await mkdir(destination);
  const report = await explore(destination, file, {
    timeLimit: '30s',
    headed,
    plan: failure.steps
  });
  const found = report.failure;
  return (
    found?.property === failure.property &&
    found.kind === failure.kind &&
    JSON.stringify(found.steps) === JSON.stringify(failure.steps)
  );
}

/** Minimize using actual browser actions when the replay host lacks a DOM API. */
export async function minimizeInBrowser(
  dir: string,
  file: string,
  original: NonNullable<Report['failure']>,
  headed: boolean,
  maxShrinks = 200
) {
  const best = await reduceTrace(original, maxShrinks, async plan => {
    const temp = await mkdtemp(join(dir, 'candidate-'));
    try {
      const report = await explore(temp, file, {
        timeLimit: '30s',
        headed,
        plan,
        skipUnavailable: true
      });
      return report.failure;
    } finally {
      await rm(temp, { recursive: true, force: true });
    }
  });
  if (await confirmInBrowser(dir, file, best, headed)) {
    if (best.steps.length < original.steps.length)
      console.log(`Reduced ${original.steps.length} actions to ${best.steps.length}.`);
    return best;
  }
  if (best === original) return;
  // Preserve the divergent candidate for diagnosis and retry the full trace.
  await rename(join(dir, 'replay'), join(dir, 'divergent'));
  if (await confirmInBrowser(dir, file, original, headed)) return original;
}
