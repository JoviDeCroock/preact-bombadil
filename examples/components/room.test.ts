// @vitest-environment jsdom
import { it } from 'vitest';
import { check } from 'preact-bombadil';
import room from './room.bombadil.js';

it('stops model effects while unmounted and subscribes to the latest room on return', async () => {
  await room.replay(['hide', ['switchRoom', 'chat'], 'show', ['switchRoom', 'help']]);
  await check(room, {
    seed: 34,
    runs: 5,
    steps: 20,
    requireActions: ['hide', 'show', 'switchRoom']
  });
});
