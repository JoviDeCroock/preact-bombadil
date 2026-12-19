import { createHash } from 'node:crypto';
import { appendFile, lstat, readFile, unlink, writeFile } from 'node:fs/promises';
import { basename, dirname, join, relative, resolve, sep } from 'node:path';
import { copyStep, type Scenario } from '@preact-bombadil/core';
import {
  formatRegression,
  regressionCase,
  regressionSource,
  savePath,
  writeRegression
} from './regression.js';
import type { Report } from './protocol.js';

type Failure = NonNullable<Report['failure']>;
type Environment = Scenario['environment'];

function digest(...values: unknown[]) {
  return createHash('sha256').update(JSON.stringify(values)).digest('hex').slice(0, 16);
}

function modulePath(dir: string, file: string) {
  return relative(resolve(dir), resolve(file)).split(sep).join('/');
}

/** A data-only record. A later save still has to exercise the exact scenario again. */
export async function recordFinding(
  dir: string,
  file: string,
  environment: Environment,
  browser: boolean,
  failure: Failure
) {
  const { property, steps, kind } = failure;
  const record = {
    version: 1,
    scenario: modulePath(dir, file),
    environment,
    browser,
    property,
    steps,
    kind
  };
  await writeFile(join(dir, 'finding.json'), JSON.stringify(record, null, 2) + '\n', {
    flag: 'wx'
  });
}

export async function readFinding(dir: string, file: string) {
  const record = JSON.parse(await readFile(join(dir, 'finding.json'), 'utf8'));
  if (record?.version !== 1 || record.scenario !== modulePath(dir, file))
    throw new Error('The saved finding does not match this scenario.');
  const { environment, browser, property, steps, kind } = record;
  if (
    (environment !== 'node' && environment !== 'jsdom') ||
    typeof browser !== 'boolean' ||
    typeof property !== 'string' ||
    typeof kind !== 'string' ||
    !Array.isArray(steps)
  )
    throw new Error('Invalid finding.json');
  const failure: Failure = {
    property,
    kind,
    steps: steps.map(copyStep),
    message: 'Recorded finding for ' + property
  };
  return { environment, browser, failure };
}

// Each footer identifies the replay independently of its title. The second
// digest covers the entire file above it, including earlier tests and edits.
const footer = /^\/\/ preact-bombadil ([a-f0-9]{16}) ([a-f0-9]{16})$/gm;
export async function saveSuite(
  file: string,
  environment: Environment,
  failure: Failure,
  title?: string
) {
  const stem = basename(file).replace(/(?:\.bombadil)?\.[^.]+$/, '');
  const test = join(dirname(file), stem + '.regression.test.ts');
  const module = modulePath(dirname(test), file);
  const id = digest(module, environment, failure.property, failure.steps);
  const seal = (body: string) =>
    '// preact-bombadil ' + id + ' ' + digest(module, environment, body) + '\n';
  const lock = test + '.lock';
  await writeFile(lock, '', { flag: 'wx' });
  try {
    let existing: string | undefined;
    try {
      const info = await lstat(test);
      if (!info.isFile() || info.nlink !== 1)
        throw Object.assign(new Error('Cannot append to a linked file'), {
          code: 'EEXIST'
        });
      existing = await readFile(test, 'utf8');
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
    }
    if (existing === undefined) {
      const body = await formatRegression(
        file,
        test,
        regressionSource(file, test, environment, failure, title)
      );
      await writeFile(test, body + seal(body), { flag: 'wx' });
      return { test, appended: false };
    }
    const markers = Array.from(existing.matchAll(footer));
    if (
      markers.some(
        match =>
          match[1] === id &&
          match[2] === digest(module, environment, existing.slice(0, match.index))
      )
    )
      return { test, duplicate: true };
    const last = markers.at(-1);
    if (
      last &&
      existing.endsWith(last[0] + '\n') &&
      last[2] === digest(module, environment, existing.slice(0, last.index))
    ) {
      const block =
        '\n' + (await formatRegression(file, test, regressionCase(file, failure, title)));
      // Formatting can take time. Recheck before writing and only append.
      if ((await readFile(test, 'utf8')) !== existing)
        throw Object.assign(new Error('Regression file changed'), { code: 'EEXIST' });
      await appendFile(test, block + seal(existing + block));
      return { test, appended: true };
    }
    // A legacy or edited test belongs to its author. Keep the existing sibling
    // policy and exclusive creation, including for a colliding fallback path.
    const sibling = await savePath(file, test, environment, failure);
    await writeRegression(file, sibling, environment, failure, title);
    return { test: sibling, appended: false };
  } finally {
    await unlink(lock);
  }
}
