import { fileURLToPath, pathToFileURL } from 'node:url';
import { execFileSync } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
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
  if (text.includes('"__proto__":')) return `JSON.parse(${JSON.stringify(text)})`;
  return typeof step === 'string'
    ? text
    : `[${JSON.stringify(step[0])}, ${JSON.stringify(step[1])}]`;
}

function describeStep(step: Step) {
  if (typeof step === 'string') return step;
  const [name, input] = step;
  const value = JSON.stringify(input);
  return value.length <= 28 ? name + '(' + value + ')' : name;
}

export function regressionCase(file: string, failure: Failure, title?: string) {
  const { property, steps } = failure;
  const name = basename(file).replace(/(?:\.bombadil)?\.[^.]+$/, '');
  const body = steps.length
    ? '[\n' + steps.map(step => '    ' + literal(step)).join(',\n') + '\n  ]'
    : '[]';
  const actions = steps.map(describeStep);
  const trail =
    actions.length > 4 ? [...actions.slice(0, 2), '…', ...actions.slice(-2)] : actions;
  const description = title ?? property + ' (' + (trail.join(' → ') || 'setup') + ')';
  return `test(${JSON.stringify(name + ' · ' + description)}, async () => {
  await scenario.replay(${body}, { property: ${JSON.stringify(property)} });
});
`;
}

export function regressionSource(
  file: string,
  test: string,
  environment: Report['replayEnvironment'],
  failure: Failure,
  title?: string
) {
  return `// @vitest-environment ${environment}
import { test } from "vitest";
import scenario from ${specifier(test, scenarioModule(file))};

${regressionCase(file, failure, title)}`;
}

// Keep the scenario and worker imports out of the test tree. Even after an
// uncatchable kill, discovery by an ordinary Vitest run only registers a skip.
export async function runVitest(
  dir: string,
  file: string,
  environment: Report['replayEnvironment'],
  task: Task
): Promise<Verdict> {
  const id = randomUUID();
  const result = resolve(dir, 'verification.json');
  const harness = resolve(dir, 'harness.ts');
  const worker = fileURLToPath(new URL('./worker.js', import.meta.url));
  const module = task.kind === 'replay' ? scenarioModule(file) : file;
  const source = `import { writeFileSync } from 'node:fs';
import { evaluate } from ${specifier(harness, worker)};
import scenario from ${specifier(harness, module)};
export async function run() {
  const verdict=await evaluate(scenario, JSON.parse(${JSON.stringify(JSON.stringify(task))}));
  writeFileSync(${JSON.stringify(result)}, JSON.stringify(verdict,null,2)+'\\n');
}
`;
  const trigger = `// @vitest-environment ${environment}
import { test } from 'vitest';
test.skipIf(process.env.PREACT_BOMBADIL_ID !== '${id}')('explore and verify scenario', {timeout: 0}, async () => {
  const module = await import(/* @vite-ignore */ process.env.PREACT_BOMBADIL_HARNESS!);
  await module.run();
});
`;
  const bin = join(dirname(require.resolve('vitest/package.json')), 'vitest.mjs');
  async function attempt(folder: string, log: string) {
    const probe = resolve(folder, 'pb-' + id + '.test.ts');
    await writeFile(probe, trigger, { flag: 'wx' });
    try {
      await runLogged([bin, 'run', probe], join(dir, log), [0], {
        ...process.env,
        PREACT_BOMBADIL_ID: id,
        PREACT_BOMBADIL_HARNESS: harness
      });
      return JSON.parse(await readFile(result, 'utf8'));
    } finally {
      await unlink(probe);
    }
  }
  await writeFile(harness, source, { flag: 'wx' });
  try {
    // A project may restrict its include glob to test/** or place --out
    // outside the project. Only retry discovery, never a failed scenario.
    if (!relative(process.cwd(), harness).startsWith('..')) {
      try {
        return await attempt(dir, 'vitest.log');
      } catch (error) {
        if (!(error instanceof Error && /No test files found/.test(error.message)))
          throw error;
      }
    }
    return await attempt(dirname(file), 'vitest-project.log');
  } finally {
    await unlink(harness);
  }
}

/** Use a project-local formatter, including oxfmt's normal configuration discovery. */
export async function formatRegression(file: string, test: string, source: string) {
  const local = createRequire(resolve(file));
  let ox: string | undefined;
  try {
    ox = local.resolve('oxfmt/package.json');
  } catch {
    /* Optional dependency */
  }
  if (ox) {
    try {
      return execFileSync(
        process.execPath,
        [join(dirname(ox), 'bin', 'oxfmt'), '--stdin-filepath=' + resolve(test)],
        {
          input: source,
          encoding: 'utf8',
          timeout: 15000,
          stdio: 'pipe',
          cwd: dirname(resolve(file))
        }
      );
    } catch (error) {
      console.warn('Could not format the regression with oxfmt.', String(error));
    }
  }
  let path: string;
  try {
    path = local.resolve('prettier');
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
  environment: Report['replayEnvironment'],
  failure: Failure,
  title?: string
) {
  await mkdir(dirname(test), { recursive: true });
  const source = regressionSource(file, test, environment, failure, title);
  await writeFile(test, await formatRegression(file, test, source), { flag: 'wx' });
}

// Keep --save deterministic even when a scenario has multiple failing traces.
// The caller still uses exclusive creation, including for the alternative path.
export async function savePath(
  file: string,
  test: string,
  environment: Report['replayEnvironment'],
  failure: Failure
) {
  let existing: string;
  try {
    existing = await readFile(test, 'utf8');
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return test;
    throw error;
  }
  const source = regressionSource(file, test, environment, failure);
  if (
    existing.trimStart().startsWith((await formatRegression(file, test, source)).trim())
  )
    return test;
  const slug = failure.property.replace(/[^a-zA-Z0-9_-]+/g, '-').slice(0, 40);
  const digest = createHash('sha256')
    .update(JSON.stringify([failure.property, failure.kind, failure.steps]))
    .digest('hex')
    .slice(0, 8);
  return test.replace(
    /\.regression\.test\.ts$/,
    '.' + slug + '-' + digest + '.regression.test.ts'
  );
}
