// @vitest-environment jsdom
import { test } from 'vitest';
import scenario from './quantity.bombadil.js';

test('quantity · withinLimit', async () => {
  await scenario.replay(['add', ['setLimit', 0]], { property: 'withinLimit' });
});
