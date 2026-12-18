import { createElement, render, type ComponentChildren } from 'preact';
import { act } from 'preact/test-utils';
import type {
  ActionMap,
  Definition,
  Property,
  Scenario,
  StepsFor
} from '@preact-bombadil/core';
import { defineComponent, type Fixture } from './index.js';
import { bindings, pair, type Controls } from './controls.js';

type View<M> = Pick<
  Fixture<{ model: M }>,
  'root' | 'screen' | 'click' | 'clickEach' | 'user'
> & { model: M };
export interface ViewOptions<M, A extends ActionMap> {
  render: (model: M) => ComponentChildren;
  /** Compare just the model-owned output when the component also has local state. */
  project?: (root: HTMLDivElement) => string | number | boolean | null;
  /** Use UI actions instead of direct model commands. */
  actions?: (view: View<M>) => A;
  /** Drive real controls and compare their effects with an independent model. */
  controls?: Controls<A>;
  properties?: Record<string, Property<View<M>>>;
}

// Attribute order isn't significant. Serialized HTML alone misses live form state.
function describe(node: Node): unknown {
  if (!(node instanceof Element)) return node.nodeValue;
  const attributes = node
    .getAttributeNames()
    .sort()
    .map(key => [key, node.getAttribute(key)]);
  const state =
    node instanceof HTMLInputElement
      ? [node.value, node.checked, node.indeterminate]
      : node instanceof HTMLTextAreaElement
        ? node.value
        : node instanceof HTMLOptionElement
          ? node.selected
          : null;
  return [node.localName, attributes, state, Array.from(node.childNodes, describe)];
}
function dom(root: HTMLDivElement) {
  return JSON.stringify(Array.from(root.childNodes, describe));
}

function difference(actual: string, expected: string) {
  let index = 0;
  while (actual[index] === expected[index] && index < actual.length) index++;
  const excerpt = (s: string) => s.slice(Math.max(0, index - 45), index + 80);
  return 'Mounted: ' + excerpt(actual) + ' · Fresh: ' + excerpt(expected);
}

/** Keep the real tree alive. Mount a separate, short-lived reference on the same
 * settled model. Only use this with deterministic views that don't mutate it. */
export function defineModelView<
  M extends object,
  A extends ActionMap,
  B extends ActionMap
>(
  scenario: { readonly definition: Definition<M, A> },
  options: ViewOptions<M, B> &
    Required<Pick<ViewOptions<M, B>, 'actions'>> & { controls?: never }
): Scenario<StepsFor<B>>;
export function defineModelView<M extends object, A extends ActionMap>(
  scenario: { readonly definition: Definition<M, A> },
  options: Omit<ViewOptions<M, NoInfer<A>>, 'actions'> & { actions?: never }
): Scenario<StepsFor<A>>;
export function defineModelView<M extends object>(
  scenario: { readonly definition: Definition<M> },
  options: ViewOptions<M, ActionMap>
): Scenario {
  // Read signals inside a component, including reads directly in options.render.
  const Render = ({ model }: { model: M }) => options.render(model);
  const tree = (model: M) => createElement(Render, { model });
  const { definition } = scenario;
  if (options.controls && options.actions)
    throw new Error('Choose either controls or actions');
  const controls = options.controls && bindings(options.controls);
  type Props = { model: M; paired?: ReturnType<typeof pair<M>> };
  type Context = Fixture<Props>;
  const view = (ctx: Context): View<M> => ({
    model: ctx.props.model,
    root: ctx.root,
    screen: ctx.screen,
    click: ctx.click,
    clickEach: ctx.clickEach,
    user: ctx.user
  });
  const properties: Record<string, Property<Context>> = Object.create(null);
  for (const [name, property] of Object.entries(definition.properties)) {
    properties[name] = ctx => property(ctx.props.model);
  }
  for (const [name, property] of Object.entries(options.properties ?? {})) {
    if (name in properties) throw new Error('Duplicate model property: ' + name);
    properties[name] = ctx => property(view(ctx));
  }
  if ('matchesFreshRender' in properties)
    throw new Error('matchesFreshRender is provided automatically');
  if (controls) {
    for (const name of [
      'matchesModelCommand',
      'controlsMatchModel',
      'observationsArePure'
    ])
      if (name in properties) throw new Error(name + ' is provided automatically');
    properties.matchesModelCommand = ctx => ctx.props.paired!.compare();
    properties.controlsMatchModel = ctx => ctx.props.paired!.connect(ctx);
  }
  const project = options.project ?? dom;
  properties.matchesFreshRender = async ({ root, props }) => {
    const actual = project(root);
    if (actual === undefined) throw new Error('View projection returned undefined');
    const fresh = document.createElement('div');
    try {
      await act(() => render(tree(props.model), fresh));
      const expected = project(fresh);
      if (expected === undefined) throw new Error('Fresh projection returned undefined');
      return (
        Object.is(actual, expected) ||
        difference(JSON.stringify(actual), JSON.stringify(expected))
      );
    } finally {
      await act(() => render(null, fresh));
    }
  };
  // Run after the reference tree's cleanup, including on the last transition.
  if (controls) properties.observationsArePure = ctx => ctx.props.paired!.unchanged();
  return defineComponent<Props>({
    actionTimeoutMs: definition.actionTimeoutMs,
    weights: definition.weights,
    props: async scope => {
      const model = await definition.setup(scope);
      if (!controls) return { model };
      const reference = await definition.setup(scope);
      return { model, paired: pair(definition, model, reference, controls) };
    },
    render: ({ model }) => tree(model),
    observe: ctx => ({
      model: definition.observe?.(ctx.props.model) ?? null,
      view: project(ctx.root)
    }),
    async settle(ctx, step) {
      await definition.settle?.(ctx.props.model, step);
      await ctx.props.paired?.settle(step);
    },
    actions: ctx =>
      ctx.props.paired?.actions() ??
      (options.actions
        ? options.actions(view(ctx))
        : definition.actions(ctx.props.model)),
    properties
  });
}
