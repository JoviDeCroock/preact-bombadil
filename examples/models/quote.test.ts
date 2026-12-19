import { expect, it } from 'vitest';
import { check } from '@preact-bombadil/signals';
import quote from './quote.bombadil.js';
import broken from './quote-bug.bombadil.js';

it('catches a stale quote when the user has already switched currency', async () => {
  const steps = ['switchCurrency', ['respond', 'USD'], ['respond', 'EUR']] as const;
  await expect(broken.replay(steps)).rejects.toMatchObject({
    property: 'selectedCurrency'
  });
  await quote.replay(steps, { property: 'selectedCurrency' });
  const { coverage } = await check(quote, {
    seed: 12,
    runs: 4,
    steps: 20,
    requireActions: ['respond', 'switchCurrency', 'unavailable'],
    requireProperties: ['selectedCurrency', 'stopsLoading']
  });
  expect(coverage.selectedCurrency!.afterAction).toBeGreaterThan(0);
  expect(coverage.stopsLoading!.skipped).toBeGreaterThan(0);
});
