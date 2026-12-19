import {
  propertyTracker,
  Violation,
  type Scenario,
  type Session,
  type Step
} from '@preact-bombadil/core';
import type { Driver, Report } from './protocol.js';

function actionName(step: Step) {
  return typeof step === 'string' ? step : step[0];
}

function increment(counts: Record<string, number>, name: string) {
  counts[name] = (counts[name] ?? 0) + 1;
}

/** Bundled into the page. Only the fixture can map a browser interaction to a semantic step. */
export async function install(
  load: () => Promise<Scenario>,
  plan?: readonly Step[],
  skipUnavailable = false
) {
  // Driver work must keep using host time when the app installs a fixture clock.
  const schedule = window.setTimeout.bind(window);
  // A saved fixture opened again after the original run has no active deadline.
  const deadline =
    Number(document.currentScript?.getAttribute('data-deadline')) -
    performance.timeOrigin;
  const report: Report = {
    protocol: 'preact-bombadil/1',
    environment: 'chrome',
    replayEnvironment: 'jsdom',
    actions: 0,
    clicks: 0,
    presses: 0,
    offered: Object.create(null),
    hits: Object.create(null),
    coverage: Object.create(null),
    phase: 'busy'
  };
  let session: Session;
  let forwardingTo: HTMLElement | null = null;
  const keys = new Map<number, Step>();
  const targets = new Map<Element, Step>();
  const driver: Driver = {
    report,
    weights: {},
    commands: [],
    keys: [],
    targets: [],
    async execute(encoded) {
      if (report.phase !== 'ready' || !driver.commands.includes(encoded)) {
        fail(new Error('Command no longer available: ' + encoded));
        return;
      }
      await advance(JSON.parse(encoded));
    }
  };
  window.__preactBombadil = driver;
  function notify() {
    // A model action may not touch the DOM. Wake the browser driver in that case too.
    document.documentElement.dataset.pbState = report.phase + '-' + report.actions;
  }
  function fail(error: unknown) {
    if (report.phase === 'error' || report.phase === 'failed') return;
    if (error instanceof Violation) {
      report.phase = 'failed';
      report.failure = {
        kind: error.kind,
        property: error.property,
        steps: error.steps,
        message: error.message
      };
    } else {
      report.phase = 'error';
      report.error =
        error instanceof Error ? error.stack || error.message : String(error);
    }
    notify();
  }
  let cursor = 0;
  function ready() {
    if (report.phase === 'error' || report.phase === 'failed') return;
    targets.clear();
    keys.clear();
    driver.commands = [];
    // Native input is dispatched separately from its asynchronous verification.
    // Leave room for the last frame and capture. Never pass an unfinished step.
    const finishing =
      !plan && report.actions > 0 && deadline > 0 && performance.now() >= deadline - 250;
    const offers = finishing ? [] : session.offers();
    if (plan && skipUnavailable) {
      const enabled = new Set(offers.map(o => JSON.stringify(o.step)));
      while (cursor < plan.length && !enabled.has(JSON.stringify(plan[cursor]))) cursor++;
    }
    if (plan && plan.length === cursor)
      throw new Error('Replay finished without a violation');
    const expected = plan && JSON.stringify(plan[cursor++]);
    const offered = new Set<string>();
    for (const { step, target } of offers) {
      if (expected !== undefined && JSON.stringify(step) !== expected) continue;
      offered.add(actionName(step));
      if (target === undefined) driver.commands.push(JSON.stringify(step));
      else if (typeof target === 'number') {
        if (keys.has(target))
          throw new Error('Give each key one action: ' + JSON.stringify(step));
        keys.set(target, step);
      } else {
        if (!(target instanceof Element) || !target.isConnected)
          throw new Error('Click target is detached: ' + JSON.stringify(step));
        if (targets.has(target))
          throw new Error(
            'Give each clickable element one action: ' + JSON.stringify(step)
          );
        targets.set(target, step);
      }
    }
    if (plan && !driver.commands.length && !targets.size && !keys.size)
      throw new Error('Replay diverged at ' + expected);
    for (const name of offered) increment(report.offered, name);
    driver.keys = Array.from(keys, ([code, step]) => ({ code, name: actionName(step) }));
    driver.targets = Array.from(targets, ([element, step]) => ({
      element,
      name: actionName(step)
    }));
    report.phase = 'ready';
    notify();
  }
  async function advance(step: Step, target?: Element | number) {
    report.phase = 'busy';
    try {
      if (target) {
        // Start the step in capture so the framework batches the real handler.
        // Verification must wait until the event has finished propagating.
        const complete = new Promise<void>(resolve => {
          const finish = () => schedule(resolve, 0);
          if (typeof target === 'number')
            window.addEventListener('keyup', finish, { once: true, capture: true });
          else finish();
        });
        await session.step(step, { target, complete });
      } else {
        await session.step(step);
      }
    } catch (error) {
      if (error instanceof Violation) record();
      fail(error);
      return;
    } finally {
      forwardingTo = null;
    }
    record();
    try {
      ready();
    } catch (error) {
      fail(error);
    }
    function record() {
      report.actions++;
      if (typeof target === 'number') report.presses++;
      else if (target) report.clicks++;
      increment(report.hits, actionName(step));
    }
  }

  window.addEventListener('error', event => {
    // Let the component adapter attach the exception to the in-flight action.
    // Window error listeners can run in registration order in Chrome.
    schedule(() => {
      if (!event.defaultPrevented) fail(event.error ?? event.message);
    }, 0);
  });
  window.addEventListener('unhandledrejection', event => {
    schedule(() => {
      if (!event.defaultPrevented) fail(event.reason);
    }, 0);
  });
  window.addEventListener(
    'keydown',
    event => {
      if (!event.isTrusted) return;
      const step = keys.get(event.keyCode);
      if (step !== undefined && report.phase === 'ready') {
        void advance(step, event.keyCode);
      } else {
        event.preventDefault();
        event.stopImmediatePropagation();
        fail(
          new Error('Unexpected native key outside an available action: ' + event.keyCode)
        );
      }
    },
    true
  );
  window.addEventListener(
    'click',
    event => {
      if (!event.isTrusted) return;
      // Label activation forwards one trusted click to its associated control.
      // It belongs to the same action, even if the control is a separate target.
      if (forwardingTo && event.target === forwardingTo && report.phase === 'busy') {
        forwardingTo = null;
        return;
      }
      const target = event
        .composedPath()
        .find((node): node is Element => node instanceof Element && targets.has(node));
      if (target && report.phase === 'ready') {
        const label = event.composedPath().find(node => node instanceof HTMLLabelElement);
        if (label && label.control !== event.target) forwardingTo = label.control;
        void advance(targets.get(target)!, target);
      } else {
        // Never allow an unrelated trusted click to mutate the recorded scenario.
        event.preventDefault();
        event.stopImmediatePropagation();
        fail(new Error('Unexpected native click outside an available action'));
      }
    },
    true
  );
  try {
    // A native form submission can silently replace the entire file fixture.
    // window.name survives same-context reloads and is unique to this browser run.
    const sentinel = 'preact-bombadil:' + location.pathname;
    if (window.name === sentinel)
      throw new Error(
        'Scenario reloaded the page. Handle navigation inside the fixture.'
      );
    window.name = sentinel;
    // Load the app inside the bridge so module initialization failures are
    // reported with their original stack instead of an empty browser trace.
    const scenario = await load();
    if (typeof scenario?.open !== 'function')
      throw new Error('Expected the scenario module to default-export a scenario');
    report.replayEnvironment = scenario.environment;
    driver.weights = scenario.weights ?? {};
    // Signals can update a DOM binding in microtasks but defer useSignalEffect
    // to the next frame when a write lands outside act's scheduler.
    const tracker = propertyTracker(scenario.properties);
    report.coverage = tracker.coverage;
    session = await scenario.open({
      onProperty: tracker.onProperty,
      beforeCheck:
        scenario.environment === 'jsdom'
          ? () => new Promise<void>(resolve => requestAnimationFrame(() => resolve()))
          : undefined
    });
    ready();
  } catch (error) {
    fail(error);
  }
}
