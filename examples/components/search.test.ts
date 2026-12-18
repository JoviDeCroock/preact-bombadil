// @vitest-environment jsdom
import { expect, it } from 'vitest';
import { check } from 'preact-bombadil';
import search, { searchScenario } from './search.bombadil.js';

it('replays a late response without real timers or network requests', async () => {
  const broken = searchScenario(false);
  const steps = [
    ['search', 'pre'],
    ['search', 'preact'],
    ['respond', { id: 2, input: 'preact' }],
    ['respond', { id: 1, input: 'pre' }]
  ] as const;
  await search.replay(steps);
  await expect(broken.replay(steps)).rejects.toMatchObject({
    property: 'currentResultsOnly'
  });
});
it('explores completion and failure orders in fresh fixtures', async () => {
  await check(search, { seed: 17, runs: 5, steps: 20 });
});
