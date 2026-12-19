import { expect, it } from 'vitest';
import { durationMs, readReport } from '../src/explore.js';
it('converts browser time limits for the final frame without overriding unknown syntax', () => {
  expect(['10s', '1.5m', '2h', '1d', 'bad'].map(durationMs)).toEqual([
    10000, 90000, 7200000, 86400000, 0
  ]);
});
it('reads the versioned report from a Bombadil trace snapshot', () => {
  const report = {
    protocol: 'preact-bombadil/1',
    phase: 'ready',
    actions: 1,
    clicks: 1,
    offered: { save: 2 },
    hits: { save: 1 },
    environment: 'chrome',
    replayEnvironment: 'jsdom'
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
  const last = readReport(line);
  const timeout = JSON.stringify({ action: null, error: { kind: 'time_limit' } });
  expect(readReport(timeout, last)).toEqual(report);
  expect(readReport(timeout)).toBeUndefined();
  // A new document without the fixture is not a time-limit marker.
  expect(readReport('{"metadata":{"snapshots":[]}}', last)).toBeUndefined();
  expect(readReport('{"error":{"kind":"driver"}}', last)).toBeUndefined();
});
