import { it } from 'vitest';
import { check } from '@preact-bombadil/signals';
import refresh from './refresh.bombadil.js';

it('ignores a stale rejection and keeps the previous result through a later outage', async () => {
  await refresh.replay([
    'refresh',
    ['succeed', { id: 2, input: 2 }],
    ['fail', { id: 1, input: 1 }],
    'refresh',
    ['fail', { id: 3, input: 3 }]
  ]);
  await check(refresh, {
    seed: 15,
    runs: 40,
    steps: 50,
    requireActions: ['refresh', 'fail', 'succeed']
  });
});
