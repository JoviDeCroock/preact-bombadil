import { asyncComputed, signal } from '@preact/signals-core';
import { choose, defineModel, requests, snapshotAsync } from '@preact-bombadil/signals';

export default defineModel({
  create({ onCleanup }) {
    const version = signal(1);
    const api = requests<number, string>();
    const result = asyncComputed(() => api.send(version.value));
    onCleanup(result.dispose);
    const expected: { value?: string; error?: string } = {};
    return { version, api, result, expected };
  },
  actions: ({ version, api, expected }) => ({
    refresh: api.pending.length < 4 && (() => version.value++),
    succeed: choose(api.pending, ({ id, input }) => {
      const value = `version ${input}`;
      if (input === version.value) {
        expected.value = value;
        expected.error = undefined;
      }
      api.resolve(id, value);
    }),
    fail: choose(api.pending, ({ id, input }) => {
      const message = `offline at version ${input}`;
      if (input === version.value) expected.error = message;
      api.reject(id, message);
    })
  }),
  properties: {
    pendingTracksLatest({ version, api, result }) {
      return (
        snapshotAsync(result).pending === api.pending.some(r => r.input === version.value)
      );
    },
    retainsLastGoodResult({ result, expected }) {
      const { value, failed, settled, error } = snapshotAsync(result);
      return (
        value === expected.value &&
        error === expected.error &&
        failed === (expected.error !== undefined) &&
        settled === (expected.value !== undefined || expected.error !== undefined)
      );
    }
  }
});
