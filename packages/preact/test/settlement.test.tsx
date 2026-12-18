// @vitest-environment jsdom
import { expect, it } from 'vitest';
import { useState, useEffect } from 'preact/hooks';
import { defineComponent, requests } from 'preact-bombadil';

async function chain() {
  for (let i = 0; i < 30; i++) await Promise.resolve();
}

it('observes a long response chain on the step that resolves it', async () => {
  function Search({ load }: { load: () => Promise<string> }) {
    const [text, setText] = useState('idle');
    useEffect(() => {
      load().then(async result => {
        await chain();
        setText(result);
      });
    }, [load]);
    return <output>{text}</output>;
  }

  const scenario = defineComponent({
    props: () => {
      const api = requests<string, string>();
      return { api, load: () => api.send('query') };
    },
    render: props => <Search load={props.load} />,
    actions: ({ props }) => ({ respond: () => props.api.resolve(1, 'stale') }),
    properties: { current: ({ root }) => root.textContent !== 'stale' }
  });
  await expect(scenario.replay(['respond'])).rejects.toMatchObject({
    property: 'current',
    steps: ['respond']
  });
});

it('checks microtasks started by the first passive effect before setup is declared ready', async () => {
  function Panel() {
    const [ready, setReady] = useState(false);
    useEffect(() => {
      void chain().then(() => setReady(true));
    }, []);
    return <output>{ready ? 'ready' : 'loading'}</output>;
  }
  const scenario = defineComponent({
    render: () => <Panel />,
    actions: () => ({}),
    properties: { ready: ({ root }) => root.textContent === 'ready' }
  });
  await scenario.replay([]);
});

it('associates a rejected async click handler with its action and restores process listeners', async () => {
  const count = process.listenerCount('unhandledRejection');
  const scenario = defineComponent({
    render: () => (
      <button
        onClick={async () => {
          await chain();
          throw Error('upload failed');
        }}
      >
        Upload
      </button>
    ),
    actions: ({ click, screen }) => ({ upload: click(screen.getByRole('button')) }),
    properties: { visible: ({ root }) => root.textContent === 'Upload' }
  });
  await expect(scenario.replay(['upload'])).rejects.toMatchObject({
    property: 'noActionErrors',
    steps: ['upload'],
    message: expect.stringContaining('upload failed')
  });
  expect(process.listenerCount('unhandledRejection')).toBe(count);
});

it('restores Preact scheduling after timing out inside act', async () => {
  const scenario = defineComponent({
    actionTimeoutMs: 30,
    render: () => <button>Ready</button>,
    actions: () => ({ hang: () => new Promise(() => {}) }),
    properties: { ok: () => true }
  });
  await expect(scenario.replay(['hang'])).rejects.toThrow('Timed out');
  await scenario.replay([]);
});
