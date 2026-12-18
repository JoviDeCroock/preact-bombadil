import { expect, it } from 'vitest';
import { check } from '@preact-bombadil/signals';
import inbox, { inboxScenario } from './inbox.bombadil.js';

it('rejects a stale response after changing folders twice', async () => {
  const steps = [
    'refresh',
    'markRead',
    'switchFolder',
    'switchFolder',
    ['respond', 'work']
  ] as const;
  await expect(inboxScenario(false).replay(steps)).rejects.toMatchObject({
    property: 'readStaysRead'
  });
  await inbox.replay(steps);
  await check(inbox, {
    seed: 12,
    runs: 5,
    steps: 18,
    requireActions: ['respond', 'switchFolder', 'markRead']
  });
});
