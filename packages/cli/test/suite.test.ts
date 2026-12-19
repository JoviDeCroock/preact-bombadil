import { afterEach, expect, it } from 'vitest';
import { mkdtemp, readFile, rm, writeFile, symlink } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { readFinding, recordFinding, saveSuite } from '../src/suite.js';

const failure = {
  kind: 'predicate',
  property: 'belongsToFolder',
  steps: ['load', ['switch', 'one']],
  message: 'mismatch'
} as const;
const second = { ...failure, steps: ['refresh'] } as const;
const dirs: string[] = [];
async function fixture() {
  const dir = await mkdtemp(join(tmpdir(), 'pb-cases-'));
  dirs.push(dir);
  return {
    dir,
    file: join(dir, 'inbox.bombadil.ts'),
    test: join(dir, 'inbox.regression.test.ts')
  };
}
afterEach(async () => {
  for (const dir of dirs.splice(0)) await rm(dir, { recursive: true, force: true });
});

it('groups distinct traces even for the same property and deduplicates independently of title', async () => {
  const { file, test } = await fixture();
  const first = await saveSuite(
    file,
    'node',
    failure,
    'selection "one" survives a refresh'
  );
  expect(first).toMatchObject({ test, appended: false });
  const initial = await readFile(test, 'utf8');
  expect(initial).toContain(JSON.stringify('inbox · selection "one" survives a refresh'));
  expect(await saveSuite(file, 'node', second)).toMatchObject({ test, appended: true });
  expect(await saveSuite(file, 'node', { ...failure, property: 'other' })).toMatchObject({
    test,
    appended: true
  });
  const source = await readFile(test, 'utf8');
  expect(source.startsWith(initial)).toBe(true);
  expect(source.match(/import scenario/g)).toHaveLength(1);
  expect(source.match(/scenario\.replay/g)).toHaveLength(3);
  expect(source).toContain('belongsToFolder (refresh)');
  expect(await saveSuite(file, 'node', failure, 'rename')).toMatchObject({
    duplicate: true
  });
  expect(await readFile(test, 'utf8')).toBe(source);
});

it('protects edited files, different environments, and different modules with the same stem', async () => {
  for (const conflict of ['edit', 'environment', 'module']) {
    const { dir, file, test } = await fixture();
    await saveSuite(file, 'node', failure);
    const original = await readFile(test, 'utf8');
    const before =
      conflict === 'edit' ? original.replace('load', 'loadFromCache') : original;
    await writeFile(test, before);
    const result = await saveSuite(
      conflict === 'module' ? join(dir, 'inbox.tsx') : file,
      conflict === 'environment' ? 'jsdom' : 'node',
      second
    );
    expect(result.test).not.toBe(test);
    expect(await readFile(test, 'utf8')).toBe(before);
  }
});

it('avoids writing through symlinks or another running save', async () => {
  const { file, test } = await fixture();
  await writeFile(file, 'keep me');
  await symlink(file, test);
  await expect(saveSuite(file, 'node', failure)).rejects.toMatchObject({
    code: 'EEXIST'
  });
  expect(await readFile(file, 'utf8')).toBe('keep me');
  await rm(test);
  await writeFile(test + '.lock', '');
  await expect(saveSuite(file, 'node', failure)).rejects.toMatchObject({
    code: 'EEXIST'
  });
});

it('validates a data-only finding before attempting to reuse it', async () => {
  const { file, dir } = await fixture();
  await recordFinding(dir, file, 'jsdom', true, failure);
  expect(await readFinding(dir, file)).toMatchObject({
    browser: true,
    environment: 'jsdom',
    failure: { steps: failure.steps, property: failure.property }
  });
  await expect(readFinding(dir, file + 'x')).rejects.toThrow('does not match');
  const path = join(dir, 'finding.json');
  const record = JSON.parse(await readFile(path, 'utf8'));
  expect(record.message).toBeUndefined();
  await writeFile(path, JSON.stringify({ ...record, steps: [42] }));
  await expect(readFinding(dir, file)).rejects.toThrow('Expected an action');
});
