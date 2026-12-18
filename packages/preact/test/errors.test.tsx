// @vitest-environment jsdom
import { expect, it } from 'vitest';
import { options } from 'preact';
import { useEffect, useState, useErrorBoundary } from 'preact/hooks';
import { defineComponent } from 'preact-bombadil';

it.each(['render', 'effect', 'cleanup', 'handler', 'settle'])(
  'reports %s failures from an async interaction and restores Preact',
  async phase => {
    const before = [options.debounceRendering, options.requestAnimationFrame];
    function crash() {
      throw Error(phase + ' crashed');
    }
    function Problem() {
      const [active, setActive] = useState(false);
      useEffect(() => {
        if (active && phase === 'effect') crash();
        if (!active && phase === 'cleanup') return crash;
      }, [active]);
      if (active && (phase === 'render' || phase === 'settle')) crash();
      return (
        <button onClick={() => (phase === 'handler' ? crash() : setActive(true))}>
          Go
        </button>
      );
    }
    const scenario = defineComponent({
      render: () => <Problem />,
      actions: ({ click, screen }) => ({ go: click(screen.getByRole('button')) }),
      settle:
        phase === 'settle'
          ? ({ screen }) => screen.getByRole('button').click()
          : undefined,
      properties: { ok: () => true }
    });
    await expect(scenario.replay(['go'])).rejects.toThrow(phase + ' crashed');
    expect(document.body.children).toHaveLength(0);
    expect([options.debounceRendering, options.requestAnimationFrame]).toEqual(before);
  }
);

it('allows a component error boundary to recover', async () => {
  function Problem(): never {
    throw Error('caught');
  }
  function Parent() {
    const [error] = useErrorBoundary();
    const [show, setShow] = useState(false);
    return error ? (
      <output>recovered</output>
    ) : show ? (
      <Problem />
    ) : (
      <button onClick={() => setShow(true)}>Go</button>
    );
  }
  const scenario = defineComponent({
    render: () => <Parent />,
    actions: ({ click, screen }) => ({ go: click(screen.queryByRole('button')) }),
    properties: { ok: ({ root }) => ['Go', 'recovered'].includes(root.textContent ?? '') }
  });
  await scenario.replay(['go']);
});
