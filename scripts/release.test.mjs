import { afterEach, expect, it, vi } from 'vitest';
import { packages, pending, stage } from '../.github/scripts/stage-packages.mjs';

afterEach(() => vi.restoreAllMocks());

it('releases the four packages together, core first, without examples or the workspace root', () => {
  const group = packages();
  expect(group.map(pkg => pkg.name)).toEqual([
    '@preact-bombadil/core',
    '@preact-bombadil/signals',
    'preact-bombadil',
    '@preact-bombadil/cli'
  ]);
  expect(new Set(group.map(pkg => pkg.version)).size).toBe(1);
  for (const pkg of group) expect(pkg.path).toBe('./' + pkg.repository.directory);
});

it('skips development, already staged and published versions, including scoped packages', async () => {
  const request = vi.fn(async url => {
    if (url.endsWith('new')) return new Response(null, { status: 404 });
    return Response.json({ versions: { '0.1.0': {} } });
  });
  const result = await pending(
    [
      { name: 'dev', version: '0.0.0' },
      { name: 'queued', version: '1.0.0' },
      { name: '@scope/pkg', version: '0.1.0' },
      { name: 'next', version: '0.2.0' },
      { name: 'new', version: '0.1.0' }
    ],
    new Set(['queued@1.0.0']),
    request
  );
  expect(result.map(pkg => pkg.name)).toEqual(['next', 'new']);
  expect(request).toHaveBeenCalledTimes(3);
  expect(request.mock.calls[0][0]).toBe('https://registry.npmjs.org/%40scope%2Fpkg');
});

it('fails closed when the registry cannot confirm a version', async () => {
  const candidate = [{ name: 'example', version: '0.1.0' }];
  await expect(
    pending(candidate, new Set(), async () => new Response(null, { status: 503 }))
  ).rejects.toThrow('HTTP 503');
  await expect(
    pending(candidate, new Set(), async () => Response.json({}))
  ).rejects.toThrow('Missing versions');
});

it('previews packages without tagging or making provenance claims', () => {
  vi.spyOn(console, 'log').mockImplementation(() => {});
  const run = vi.fn();
  stage(
    [{ name: 'example', path: './packages/example', version: '0.1.0-beta.1' }],
    { dryRun: true, provenance: false },
    run
  );
  expect(run.mock.calls.map(([cmd, args]) => [cmd, ...args])).toEqual([
    [
      'pnpm',
      'stage',
      'publish',
      './packages/example',
      '--access',
      'public',
      '--tag',
      'beta',
      '--json',
      '--dry-run',
      '--no-git-checks'
    ]
  ]);
});

it('emits Changesets tags only for successfully staged versions on a partial failure', () => {
  const log = vi.spyOn(console, 'log').mockImplementation(() => {});
  const run = vi.fn((cmd, args) => {
    if (cmd === 'pnpm' && args.includes('./packages/b')) throw Error('staging failed');
  });
  const candidates = ['a', 'b'].map(name => ({
    name,
    path: './packages/' + name,
    version: '1.0.0'
  }));
  expect(() => stage(candidates, { dryRun: false, provenance: true }, run)).toThrow(
    'staging failed'
  );
  expect(run.mock.calls.map(([cmd, args]) => [cmd, ...args])).toEqual([
    [
      'pnpm',
      'stage',
      'publish',
      './packages/a',
      '--access',
      'public',
      '--tag',
      'latest',
      '--json',
      '--provenance'
    ],
    ['git', 'tag', '-a', 'a@1.0.0', '-m', 'a@1.0.0'],
    [
      'pnpm',
      'stage',
      'publish',
      './packages/b',
      '--access',
      'public',
      '--tag',
      'latest',
      '--json',
      '--provenance'
    ]
  ]);
  expect(log.mock.calls.flat().filter(line => line.startsWith('New tag:'))).toEqual([
    'New tag: a@1.0.0'
  ]);
});
