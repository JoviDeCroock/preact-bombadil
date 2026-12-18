import { fileURLToPath, pathToFileURL } from 'node:url';
import { randomUUID } from 'node:crypto';
import type { Task, Verdict } from './worker.js';
import { runLogged } from './process.js';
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

// Vite maps .js to .ts or .tsx for NodeNext projects. JSX needs its own extension.
function scenarioModule(file: string) {
  return file.replace(/\.tsx?$/, '.js').replace(/\.mts$/, '.mjs');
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
  const module = scenarioModule(file);
  return `// @vitest-environment ${environment}
import { test } from 'vitest';
import scenario from ${specifier(test, module)};

test(${JSON.stringify(name + ' · ' + property)}, async () => {
  await scenario.replay(${body}, { property: ${JSON.stringify(property)} });
});
`;
}

/** Run a temporary test next to the scenario, including when artifacts live outside the project. */
export async function runVitest(
  dir: string,
  file: string,
  environment: Report['environment'],
  task: Task
): Promise<Verdict> {
  const probe = join(dirname(file), `pb-${randomUUID()}.test.ts`);
  const result = resolve(dir, 'verification.json');
  const worker = fileURLToPath(new URL('./worker.js', import.meta.url));
  const source = `// @vitest-environment ${environment}
import { test } from 'vitest';
import { writeFileSync } from 'node:fs';
import { evaluate } from ${specifier(probe, worker)};
import scenario from ${specifier(probe, task.kind === 'replay' ? scenarioModule(file) : file)};

// The runner budgets exploration by actions and reduction attempts.
test('explore and verify scenario', {timeout: 0}, async () => {
  const verdict=await evaluate(scenario, JSON.parse(${JSON.stringify(JSON.stringify(task))}));
  writeFileSync(${JSON.stringify(result)}, JSON.stringify(verdict,null,2)+'\\n');
});
`;
  await writeFile(probe, source, { flag: 'wx' });
  try {
    const bin = join(dirname(require.resolve('vitest/package.json')), 'vitest.mjs');
    await runLogged([bin, 'run', probe], join(dir, 'vitest.log'));
    return JSON.parse(await readFile(result, 'utf8'));
  } finally {
    await unlink(probe);
  }
}

/** Follow the consumer's style when Prettier is already available in the project. */
async function formatRegression(file: string, test: string, source: string) {
  let path: string;
  try {
    path = createRequire(resolve(file)).resolve('prettier');
  } catch {
    return source;
  }
  try {
    const { default: prettier } = await import(pathToFileURL(path).href);
    const filepath = resolve(test);
    const config = await prettier.resolveConfig(filepath);
    return await prettier.format(source, { ...config, filepath });
  } catch (error) {
    console.warn('Could not format the regression, keeping plain source.', String(error));
    return source;
  }
}

export async function writeRegression(
  file: string,
  test: string,
  environment: Report['environment'],
  failure: Failure
) {
  await mkdir(dirname(test), { recursive: true });
  const source = regressionSource(file, test, environment, failure);
  await writeFile(test, await formatRegression(file, test, source), { flag: 'wx' });
}
