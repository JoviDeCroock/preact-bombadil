// @vitest-environment jsdom
import { expect, it } from 'vitest';
import { check, minimize } from 'preact-bombadil';
import rows, { rowsScenario } from './rows.bombadil.js';

it(
  'keeps state with each item after inserts and moves',
  { timeout: 15_000 },
  async () => {
    await rows.replay([['add', 'B'], 'rotate', 'prepend', ['add', 'B'], 'reverse']);
    await check(rows, {
      seed: 78,
      runs: 2,
      steps: 10,
      requireActions: ['add', 'rotate', 'prepend', 'reverse']
    });
  }
);

it('reduces an index-key bug to an item ID and a reorder', async () => {
  const failure = await minimize(rowsScenario(false), 'countFollowsItem', [
    'reverse',
    'reverse',
    ['add', 'A'],
    'rotate'
  ]);
  expect(failure.steps).toEqual([['add', 'A'], 'rotate']);
  expect(failure.message).toMatch(/Row . shows [01] after [01] additions/);
});
