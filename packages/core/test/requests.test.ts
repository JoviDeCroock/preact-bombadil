import { expect, it } from 'vitest';
import { requests, defineScenario, minimize } from '@preact-bombadil/core';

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

it('bounds actions blocked on another step and keeps request bodies private', async () => {
  const scenario = defineScenario({
    actionTimeoutMs: 25,
    setup: () => requests<string, string>(),
    actions: api => ({
      load: () => api.send('private'),
      respond: () => api.resolve(1, 'ok')
    }),
    properties: { ok: () => true }
  });
  await expect(scenario.replay(['load'])).rejects.toMatchObject({
    name: 'ScenarioError',
    steps: ['load'],
    message: expect.stringMatching(
      /Action "load".*Timed out after 25ms.*Pending requests: #1/
    )
  });
});

it('captures nested sends immediately and answers the oldest in each stable lane', async () => {
  let server = 1;
  const snapshots = new Map<number, number>();
  const api = requests<string, number>({
    lane: input => input,
    onSend: (_, id) => snapshots.set(id, server)
  });
  const first = api.send('a').then(() => api.send('b'));
  void api.send('a');
  server++;
  api.resolve(api.oldest('a').id, 1);
  await Promise.resolve();
  expect(api.lanes).toEqual(['a', 'b']);
  expect(api.oldest('a').id).toBe(2);
  server++;
  const { id } = api.oldest('b');
  api.resolve(id, snapshots.get(id)!);
  expect(await first).toBe(2);
  expect(() => api.oldest('b')).toThrow('lane b');
});

it('skips orphaned responses only during reduction and strictly replays the shorter path', async () => {
  const scenario = defineScenario({
    setup: () => ({ started: false, ready: false, broken: false }),
    actions: m => ({
      send: () => {
        m.started = true;
      },
      arm: () => {
        m.ready = true;
      },
      respond:
        m.started &&
        (() => {
          m.started = false;
        }),
      finish: () => {
        m.broken = m.ready && !m.started;
      }
    }),
    properties: { valid: m => !m.broken }
  });
  const result = await minimize(scenario, 'valid', ['send', 'arm', 'respond', 'finish']);
  expect(result.steps).toEqual(['arm', 'finish']);
  await expect(scenario.replay(['arm', 'respond', 'finish'])).rejects.toMatchObject({
    name: 'InvalidStep'
  });
});
