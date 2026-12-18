import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { copyFile, mkdir, mkdtemp, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { join, resolve } from 'node:path';
import { createInterface } from 'node:readline';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { build } from 'esbuild';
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

async function fixture(file: string, dir: string) {
  const bridge = fileURLToPath(new URL('./browser.js', import.meta.url));
  const result = await build({
    stdin: {
      contents: `import scenario from ${JSON.stringify(resolve(file))}; import {install} from ${JSON.stringify(bridge)}; install(scenario);`,
      resolveDir: process.cwd()
    },
    define: { 'process.env.NODE_ENV': '"test"' },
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
  await writeFile(
    html,
    `<!doctype html><meta charset="utf-8"><title>Preact Bombadil</title><style>${css}</style><body><script>${js}</script></body>`
  );
  const spec = join(dir, 'spec.js');
  await copyFile(new URL('./spec.js', import.meta.url), spec);
  return [pathToFileURL(html).href, spec];
}

export function readReport(line: string): Report | undefined {
  const state = JSON.parse(line);
  const snapshot = state.metadata?.snapshots?.find(
    (cell: { name: string }) => cell.name === 'report'
  );
  if (typeof snapshot?.value !== 'string') return;
  const report = JSON.parse(snapshot.value);
  if (report?.protocol === 'preact-bombadil/1') return report;
}

async function traceReport(trace: string) {
  const child = spawn(process.execPath, [bombadil(), 'trace', '--json', trace], {
    stdio: ['ignore', 'pipe', 'inherit']
  });
  const done = new Promise<number | null>((resolve, reject) => {
    child.once('error', reject);
    child.once('close', resolve);
  });
  let report: Report | undefined;
  for await (const line of createInterface({ input: child.stdout })) {
    if (line.trim()) report = readReport(line) ?? report;
  }
  if ((await done) !== 0 || !report)
    throw new Error(
      'Bombadil did not capture a scenario. Check the fixture and browser errors.'
    );
  return report;
}

export async function explore(
  file: string,
  options: { out: string; timeLimit: string; headed: boolean }
) {
  await mkdir(options.out, { recursive: true });
  const dir = await mkdtemp(join(options.out, 'run-'));
  const trace = join(dir, 'trace.bin');
  const fixtureArgs = await fixture(file, dir);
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
  console.log(`Exploring ${file} for ${options.timeLimit}. Artifacts in ${dir}`);
  const code = await new Promise<number | null>((resolve, reject) => {
    const child = spawn(process.execPath, [bombadil(), ...args], { stdio: 'inherit' });
    child.once('error', reject);
    child.once('close', resolve);
  });
  if (code !== 0 && code !== 2) throw new Error(`Bombadil exited with code ${code}`);
  const report = await traceReport(trace);
  await writeFile(join(dir, 'report.json'), JSON.stringify(report, null, 2) + '\n');
  if (report.error) throw new Error(report.error);
  if (code === 2 && !report.failure)
    throw new Error('Browser violation outside a scenario property. See the trace.');
  if (code === 0 && !report.actions)
    throw new Error(
      'No action completed. Check guards and the visibility of click targets.'
    );
  console.log(`${report.actions} actions, including ${report.clicks} native clicks`);
  return { dir, report };
}
