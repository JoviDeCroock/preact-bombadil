// @vitest-environment jsdom
import { expect, it } from 'vitest';
import { useState, useEffect } from 'preact/hooks';
import { defineComponent, fakeFetch, requests, whenSettled } from 'preact-bombadil';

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

it('keeps unrelated type errors and errors in installed polyfills as action failures', async () => {
  const scenario = defineComponent({
    render: () => <button>Ready</button>,
    actions: () => ({
      close: () => {
        throw new TypeError('service.close is not a function');
      },
      open: () => {
        throw new TypeError('panel.showModal is not a function');
      }
    }),
    properties: { ok: () => true }
  });
  await expect(scenario.replay(['close'])).rejects.toMatchObject({
    property: 'noActionErrors'
  });
  const descriptor = Object.getOwnPropertyDescriptor(
    HTMLDialogElement.prototype,
    'showModal'
  );
  try {
    Object.defineProperty(HTMLDialogElement.prototype, 'showModal', {
      configurable: true,
      value() {}
    });
    await expect(scenario.replay(['open'])).rejects.toMatchObject({
      property: 'noActionErrors'
    });
  } finally {
    if (descriptor)
      Object.defineProperty(HTMLDialogElement.prototype, 'showModal', descriptor);
    else Reflect.deleteProperty(HTMLDialogElement.prototype, 'showModal');
  }
});
it('settles a fetch started on mount and aborts outstanding work on unmount', async () => {
  const original = globalThis.fetch;
  const aborted: unknown[] = [];
  function Panel() {
    const [label, setLabel] = useState('loading');
    useEffect(() => {
      const controller = new AbortController();
      void fetch('/label', { signal: controller.signal })
        .then(response => response.text())
        .then(setLabel, error => aborted.push(error.name));
      return () => controller.abort();
    }, []);
    return <output>{label}</output>;
  }

  const scenario = defineComponent({
    props: scope => ({ net: fakeFetch(scope) }),
    render: () => <Panel />,
    actions: ({ props }) => ({
      respond: props.net.respond(() => new Response('ready'))
    }),
    properties: {
      loaded: whenSettled(
        ctx => ctx.props.net,
        ctx => ctx.root.textContent === 'ready'
      )
    }
  });
  await scenario.replay([['respond', 'GET /label']], { property: 'loaded' });
  expect(aborted).toEqual([]);
  await scenario.replay([]);
  expect(aborted).toEqual(['AbortError']);
  expect(globalThis.fetch).toBe(original);
});
