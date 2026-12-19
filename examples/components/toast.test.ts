// @vitest-environment jsdom
import { it } from 'vitest';
import toast from './toast.bombadil.js';

it('keeps a replacement toast visible past the original deadline', async () => {
  await toast.replay([['advance', 3999], 'replace', ['advance', 1], ['advance', 3999]], {
    property: 'visibleUntilExpiry'
  });
});
