// @vitest-environment jsdom
import { it } from 'vitest';
import { check } from 'preact-bombadil';
import view from './cart-view.bombadil.js';

it('updates the displayed model after button clicks and external price changes', async () => {
  await view.replay(['remove', ['price', 125], 'add', 'add', ['price', 0]]);
  await check(view, {
    runs: 2,
    steps: 12,
    seed: 27,
    requireActions: ['add', 'remove', 'price']
  });
});
