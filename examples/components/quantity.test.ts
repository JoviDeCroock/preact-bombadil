// @vitest-environment jsdom
import { expect, it } from 'vitest';
import { quantityScenario } from './quantity.bombadil.js';

it('exposes the example bug when a parent lowers the limit after a click', async () => {
  const quantity = quantityScenario(false);
  await expect(quantity.replay(['add', ['setLimit', 0]])).rejects.toMatchObject({
    property: 'withinLimit',
    message: expect.stringContaining('Count 1 exceeds limit 0')
  });
  await quantity.replay(['add', 'remove', ['setLimit', 0]]);
});
