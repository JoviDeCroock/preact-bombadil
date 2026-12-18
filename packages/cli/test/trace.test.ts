import { expect, it } from 'vitest';
import { readReport } from '../src/explore.js';
it('reads the versioned report from a Bombadil trace snapshot', () => {
  const report = {
    protocol: 'preact-bombadil/1',
    phase: 'ready',
    actions: 1,
    clicks: 1,
    offered: { save: 2 },
    hits: { save: 1 },
    environment: 'jsdom'
  };
  const line = JSON.stringify({
    metadata: {
      snapshots: [
        { name: 'other', value: null },
        { name: 'report', value: JSON.stringify(report) }
      ]
    }
  });
  expect(readReport(line)).toEqual(report);
  expect(readReport(line.replace('preact-bombadil/1', 'unknown/2'))).toBeUndefined();
  expect(readReport('{}')).toBeUndefined();
});
