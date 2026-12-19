import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { regressionSource, writeRegression, savePath } from '../src/regression.js';

const failure = {
  kind: 'predicate',
  property: 'a "quoted" property',
  steps: ['add', ['limit', 0], ['input', 'line 1\n"line 2"']],
  message: 'detail'
} as const;

it('emits portable source without embedding the CLI or absolute paths', () => {
  const text = regressionSource(
    '/project/lib/quantity.bombadil.tsx',
    '/project/test/r.test.ts',
    'jsdom',
    failure
  );
  expect(text).toContain('// @vitest-environment jsdom');
  expect(text).toContain('import { test } from "vitest";');
  expect(text).toContain('["limit", 0]');
  expect(text).toContain('../lib/quantity.bombadil.js');
  expect(text).toContain(JSON.stringify(failure.property));
  expect(text).toContain(JSON.stringify(failure.steps[2][1]));
  expect(text).not.toContain('/project');
  expect(text).not.toContain('trace.bin');
});

it('supports initial failures and creates new files exclusively', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'pb-test-'));
  try {
    const path = join(dir, 'nested', 'model.test.ts');
    const file = join(dir, 'nested', 'model.ts');
    await writeRegression(file, path, 'node', { ...failure, steps: [] });
    const text = await readFile(path, 'utf8');
    expect(text).toContain('./model.js');
    expect(text).toContain('scenario.replay([]');
    await expect(writeRegression(file, path, 'node', failure)).rejects.toMatchObject({
      code: 'EEXIST'
    });
    expect(await readFile(path, 'utf8')).toBe(text);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

it('uses separate sibling names for distinct saved properties', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'pb-save-'));
  try {
    const path = join(dir, 'a.regression.test.ts');
    const first = { ...failure, property: 'first' };
    expect(await savePath(join(dir, 'a.ts'), path, 'node', first)).toBe(path);
    await writeRegression(join(dir, 'a.ts'), path, 'node', first);
    expect(await savePath(join(dir, 'a.ts'), path, 'node', first)).toBe(path);
    const second = await savePath(join(dir, 'a.ts'), path, 'node', failure);
    expect(second).toMatch(/a\.a-quoted-property-[a-f0-9]{8}\.regression\.test\.ts$/);
    expect(await savePath(join(dir, 'a.ts'), path, 'node', failure)).toBe(second);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
