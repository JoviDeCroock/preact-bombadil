import { expect, it } from 'vitest';
import { clock } from '@preact-bombadil/core';

it('fires in deadline and insertion order, draining promise work between callbacks', async () => {
  const time = clock();
  const log: string[] = [];
  const cancel = time.setTimeout(() => log.push('cancelled'), 5000);
  time.setTimeout(() => log.push('last'), 5000);
  time.setTimeout(() => {
    log.push('toast ' + time.now);
    void Promise.resolve().then(() => {
      time.clearTimeout(cancel);
      time.setTimeout(() => log.push('nested'), 1000);
    });
  }, 4000);
  await time.advance(3999);
  expect(log).toEqual([]);
  await time.advance(1001);
  expect(log).toEqual(['toast 4000', 'last', 'nested']);
  expect(time.pending).toBe(0);
  expect(time.now).toBe(5000);
});

it('keeps clocks independent and propagates callback errors to the step', async () => {
  const a = clock(),
    b = clock();
  a.setTimeout(() => {
    throw Error('expired');
  }, 3);
  await expect(a.advance(4)).rejects.toThrow('expired');
  expect(a.now).toBe(3);
  await a.advance(1);
  expect(a.now).toBe(4);
  expect(b.now).toBe(0);
  await expect(a.advance(-1)).rejects.toThrow('nonnegative');
});
