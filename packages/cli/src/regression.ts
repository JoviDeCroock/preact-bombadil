import { spawn } from 'node:child_process';
import { mkdir, readFile, unlink, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { basename, dirname, join, relative, resolve, sep } from 'node:path';
import type { Step } from '@preact-bombadil/core';
import type { Report } from './protocol.js';

const require = createRequire(import.meta.url);
type Failure = NonNullable<Report['failure']>;

function specifier(test: string, file: string) {
  const path = relative(dirname(test), file).split(sep).join('/');
  return JSON.stringify(path.startsWith('../') ? path : './' + path);
}

// Keep normal steps readable and preserve own "__proto__" keys in object literals.
function literal(step: Step) {
  const text = JSON.stringify(step);
  return text.includes('"__proto__":') ? `JSON.parse(${JSON.stringify(text)})` : text;
}

export function regressionSource(
  file: string,
  test: string,
  environment: Report['environment'],
  failure: Failure
) {
  const { property, steps } = failure;
  const name = basename(file).replace(/(?:\.bombadil)?\.[^.]+$/, '');
  const body = steps.length
    ? '[\n' + steps.map(step => '    ' + literal(step)).join(',\n') + '\n  ]'
    : '[]';
  const module = file.replace(/\.(tsx?|jsx)$/, '.js').replace(/\.mts$/, '.mjs');
  return `// @vitest-environment ${environment}
import { test } from 'vitest';
import scenario from ${specifier(test, module)};

test(${JSON.stringify(name + ' · ' + property)}, async () => {
  await scenario.replay(${body}, { property: ${JSON.stringify(property)} });
});
`;
}

type Verdict =
  { confirmed: true; failure: Failure } | { confirmed: false; reason: string };

/** Run the actual scenario under Vitest. A browser failure alone cannot justify a portable test. */
export async function verifyFailure(
  dir: string,
  file: string,
  report: Report
): Promise<Verdict> {
  const probe = join(dir, 'verify.test.mjs');
  const result = resolve(dir, 'verification.json');
  const core = require.resolve('@preact-bombadil/core');
  const source = `// @vitest-environment ${report.environment}
import { test } from 'vitest';
import { writeFileSync } from 'node:fs';
import { minimize, confirm, Unconfirmed } from ${specifier(probe, core)};
import scenario from ${specifier(probe, file)};

test('minimize and confirm the same property', async () => {
  const {property,steps} = JSON.parse(${JSON.stringify(JSON.stringify(report.failure))});
  let result;
  try {
    const failure = await minimize(scenario, property, steps);
    await confirm(scenario, property, failure.steps);
    result = {confirmed:true, failure:{property, steps:failure.steps, message:failure.message}};
  } catch (error) {
    if (!(error instanceof Unconfirmed)) throw error;
    result = {confirmed:false, reason:error.message + (error.cause ? '\\n' + String(error.cause) : '')};
  }
  writeFileSync(${JSON.stringify(result)}, JSON.stringify(result,null,2)+'\\n');
}, 60000);
`;
  await writeFile(probe, source, { flag: 'wx' });
  try {
    const bin = join(dirname(require.resolve('vitest/package.json')), 'vitest.mjs');
    const code = await new Promise<number | null>((resolve, reject) => {
      const child = spawn(process.execPath, [bin, 'run', probe], { stdio: 'inherit' });
      child.once('error', reject);
      child.once('close', resolve);
    });
    if (code !== 0)
      throw new Error('Vitest could not verify the failure. No regression was written.');
    return JSON.parse(await readFile(result, 'utf8'));
  } finally {
    await unlink(probe);
  }
}

export async function writeRegression(
  file: string,
  test: string,
  environment: Report['environment'],
  failure: Failure
) {
  await mkdir(dirname(test), { recursive: true });
  await writeFile(test, regressionSource(file, test, environment, failure), {
    flag: 'wx'
  });
}
