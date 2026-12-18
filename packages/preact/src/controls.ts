import {
  available,
  copyJson,
  copyStep,
  type ActionMap,
  type Definition,
  type Json,
  type Step,
  type StepsFor,
  type Variant
} from '@preact-bombadil/core';
import type { Fixture } from './index.js';

type Screen = Fixture<{}>['screen'];
type Target = string | ((screen: Screen) => Element | null);
type Input<S> = S extends readonly [string, infer I] ? I : never;

/** Each entry names a model command and a button, or an explicit set of argument/target pairs. */
export type Controls<A extends ActionMap> = {
  [K in keyof A & string]?:
    | (K extends StepsFor<A> ? Target : never)
    | readonly { input: Input<StepsFor<Pick<A, K>>>; target: Target }[];
};

export function bindings(controls: Controls<ActionMap>) {
  const entries: { step: Step; target: Target }[] = [];
  const seen = new Set<string>();
  function add(step: Step, target: Target) {
    const key = JSON.stringify(step);
    if (seen.has(key)) throw new Error('Duplicate control for ' + key);
    seen.add(key);
    entries.push({ step, target });
  }
  for (const [name, value] of Object.entries(controls)) {
    if (typeof value === 'string' || typeof value === 'function') add(name, value);
    else if (value?.length)
      for (const { input, target } of value) add(copyStep([name, input]), target);
    else throw new Error('Missing control for ' + name);
  }
  if (!entries.length) throw new Error('Provide at least one control');
  return entries;
}

function state<M>(definition: Definition<M>, model: M) {
  if (!definition.observe) throw new Error('Provide observe(model) for paired controls');
  return JSON.stringify(copyJson(definition.observe(model)));
}

/** A second model receives the intended commands. The mounted model is changed
 * solely by real interaction, including when native Chrome input bypasses run(). */
export function pair<M extends object>(
  definition: Definition<M>,
  model: M,
  reference: M,
  controls: ReturnType<typeof bindings>
) {
  if (reference === model)
    throw new Error(
      'Controls require two independent models. Return a new model from create().'
    );
  let commands = new Map<string, () => unknown>();
  let expected: string | undefined;
  let actual: string;
  let actions: ActionMap;
  return {
    actions: () => actions,
    async settle(step?: Step) {
      actual = state(definition, model);
      if (step !== undefined) {
        if (state(definition, reference) !== expected)
          throw new Error(
            'Reference changed before its command. Check for shared signals or background work.'
          );
        const command = commands.get(JSON.stringify(step));
        if (!command)
          throw new Error('Missing reference command for ' + JSON.stringify(step));
        await command();
      }
      await definition.settle?.(reference, step);
      expected = state(definition, reference);
      if (state(definition, model) !== actual)
        throw new Error(
          'Reference changed the mounted model. Isolate signals between attempts.'
        );
    },
    compare() {
      return (
        actual === expected || 'UI model: ' + actual + ' · Expected model: ' + expected
      );
    },
    unchanged() {
      if (state(definition, reference) !== expected)
        return 'Listing commands changed the reference model. Check guards and input generators.';
      if (state(definition, model) !== actual)
        return 'Checking the view changed the mounted model. Check properties, selectors and the reference render.';
      return true;
    },
    connect({ screen, click }: Pick<Fixture<{}>, 'screen' | 'click'>) {
      actions = Object.create(null);
      commands = new Map(
        available(definition.actions(reference)).map(o => [JSON.stringify(o.step), o.run])
      );
      const seen = new Set<unknown>();
      for (const { step, target } of controls) {
        const id = JSON.stringify(step);
        const element =
          typeof target === 'string'
            ? screen.queryByRole('button', { name: target })
            : target(screen);
        const action = element?.closest('[aria-disabled="true"]')
          ? false
          : click(element);
        if (!action) {
          if (commands.has(id))
            return id + ' is enabled in the model but has no available control';
          continue;
        }
        if (!commands.has(id))
          return id + ' is unavailable in the model but its control is enabled';
        if (seen.has(action.target))
          throw new Error('Multiple commands use the same control: ' + id);
        seen.add(action.target);
        if (typeof step === 'string') actions[step] = action;
        else {
          const [name, input] = step;
          const variants = (actions[name] ??= []) as Variant<Json>[];
          variants.push({ input, ...action });
        }
      }
      return true;
    }
  };
}
