import type { Json, Step } from './actions.js';
import { usingSession, type Scenario, type Session } from './scenario.js';
import {
  propertyTracker,
  requireProperties,
  type PropertyCoverage
} from './properties.js';
import { ScenarioError, Violation } from './errors.js';

export interface CatalogOptions {
  requireProperties?: readonly string[];
  maxStates?: number;
  maxTransitions?: number;
  maxDepth?: number;
}

export interface CatalogState<S extends Step> {
  snapshot: Json;
  steps: readonly S[];
  enabled: readonly S[];
}

export interface Catalog<S extends Step> {
  coverage: PropertyCoverage;
  states: CatalogState<S>[];
  transitions: { from: number; step: S; to: number }[];
  truncated: keyof CatalogOptions | null;
}

function read<S extends Step>(session: Session, steps: readonly S[]): CatalogState<S> {
  if (!session.observe) throw new Error('Provide observe to catalogue this scenario');
  const snapshot = session.observe();
  const enabled = session.offers().map(o => o.step as S);
  if (JSON.stringify(snapshot) !== JSON.stringify(session.observe()))
    throw new ScenarioError(
      'Enumerating catalog actions',
      steps,
      new Error(
        'Observation changed while listing actions. Check guards, input generators and observe for side effects.'
      )
    );
  return { snapshot, steps, enabled };
}

function key(state: CatalogState<Step>) {
  // A guard can reveal a distinction hidden by the projection. Enumeration order
  // is irrelevant, but preserve it for deterministic tie-breaking in the search.
  return JSON.stringify([
    state.snapshot,
    state.enabled.map(step => JSON.stringify(step)).sort()
  ]);
}

/** Breadth-first exploration with a fresh fixture per edge. A prefix must still
 * reach the same observed state before it can serve as evidence for another edge. */
export async function catalog<S extends Step>(
  scenario: Scenario<S>,
  options: CatalogOptions = {}
): Promise<Catalog<S>> {
  const tracker = propertyTracker(scenario.properties);
  try {
    const graph = await walk(scenario, options, tracker);
    if (!graph.truncated) requireProperties(graph.coverage, options.requireProperties);
    return graph;
  } catch (error) {
    if (error instanceof Violation) Object.assign(error, { coverage: tracker.coverage });
    throw error;
  }
}

async function walk<S extends Step>(
  scenario: Scenario<S>,
  { maxStates = 100, maxTransitions = 500, maxDepth = 12 }: CatalogOptions,
  { coverage, onProperty }: ReturnType<typeof propertyTracker>
): Promise<Catalog<S>> {
  for (const [name, value] of Object.entries({ maxStates, maxTransitions, maxDepth })) {
    if (!Number.isSafeInteger(value) || value < (name === 'maxStates' ? 1 : 0))
      throw new RangeError('Invalid ' + name);
  }
  const result: Catalog<S> = { states: [], transitions: [], truncated: null, coverage };
  const { states, transitions } = result;
  const ids = new Map<string, number>();
  const parents: number[] = [];
  function add(state: CatalogState<S>, parent: number) {
    const id = states.length;
    states.push(state);
    parents.push(parent);
    ids.set(key(state), id);
    return id;
  }
  await usingSession(
    () => scenario.open({ onProperty }),
    async session => {
      add(read<S>(session, []), -1);
    }
  );
  for (let from = 0; from < states.length; from++) {
    const current = states[from]!;
    if (current.steps.length >= maxDepth) {
      if (current.enabled.length) result.truncated = 'maxDepth';
      continue;
    }
    const prefix: number[] = [];
    for (let id = from; id >= 0; id = parents[id]!) prefix.unshift(id);
    for (const step of current.enabled) {
      if (transitions.length >= maxTransitions)
        return { ...result, truncated: 'maxTransitions' };
      await usingSession(
        // Count each outgoing edge once, excluding the prefix replay used to reach it.
        () =>
          scenario.open({
            onProperty(name, checked, step) {
              if (step === current.steps.length + 1) onProperty(name, checked, step);
            }
          }),
        async session => {
          for (const [index, id] of prefix.entries()) {
            const expected = states[id]!;
            if (index) await session.step(current.steps[index - 1]!);
            if (ids.get(key(read<S>(session, expected.steps))) !== id)
              throw new ScenarioError(
                'Replaying catalog state',
                expected.steps,
                new Error(
                  'Observation or actions changed. Check for shared state or nondeterminism.'
                )
              );
          }
          await session.step(step);
          const next = read(session, [...current.steps, step]);
          let to = ids.get(key(next));
          if (to === undefined) {
            if (states.length >= maxStates) {
              result.truncated = 'maxStates';
              return;
            }
            to = add(next, from);
          }
          transitions.push({ from, step, to });
        }
      );
      if (result.truncated === 'maxStates') return result;
    }
  }
  return result;
}
