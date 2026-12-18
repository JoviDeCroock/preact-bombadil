import { expect, it } from 'vitest';
import { requests } from '@preact-bombadil/core';

it('distinguishes identical inputs and lets a later request finish first', async () => {
  const api = requests<string, string>();
  const first = api.send('a');
  const second = api.send('a');
  expect(api.pending).toEqual([
    { id: 1, input: 'a' },
    { id: 2, input: 'a' }
  ]);
  api.resolve(2, 'newer');
  expect(await second).toBe('newer');
  expect(api.pending).toEqual([{ id: 1, input: 'a' }]);
  api.reject(1, new Error('older'));
  await expect(first).rejects.toThrow('older');
  expect(api.pending).toHaveLength(0);
  expect(() => api.resolve(2, 'duplicate')).toThrow('not pending');
});
