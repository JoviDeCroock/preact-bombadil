import { expect, it } from 'vitest';
import { check } from '@preact-bombadil/signals';
import cart, { cartScenario } from './cart.bombadil.js';

it('keeps totals current through generated model actions', async () => {
  await check(cart, { seed: 12, runs: 50, steps: 50 });
});
it('isolates a missing subscription', async () => {
  const broken = cartScenario(false);
  await expect(check(broken, { seed: 12 })).rejects.toMatchObject({
    property: 'totalMatches',
    steps: [['updatePrice', expect.any(Number)]]
  });
});
