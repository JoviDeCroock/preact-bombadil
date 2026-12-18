import { Violation, type Scenario, type Session, type Step } from '@preact-bombadil/core';
import type { Driver, Report } from './protocol.js';

/** Bundled into the page. Only the fixture can map a browser interaction to a semantic step. */
export async function install(scenario: Scenario) {
  const report: Report = {
    protocol: 'preact-bombadil/1',
    environment: scenario.environment,
    actions: 0,
    clicks: 0,
    phase: 'busy'
  };
  let session: Session;
  const targets = new Map<Element, Step>();
  const driver: Driver = {
    report,
    commands: [],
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
  function ready() {
    if (report.phase === 'error' || report.phase === 'failed') return;
    targets.clear();
    driver.commands = [];
    for (const { step, target } of session.offers()) {
      if (target === undefined) driver.commands.push(JSON.stringify(step));
      else {
        if (!(target instanceof Element) || !target.isConnected)
          throw new Error('Click target is detached: ' + JSON.stringify(step));
        if (targets.has(target))
          throw new Error(
            'Give each clickable element one action: ' + JSON.stringify(step)
          );
        targets.set(target, step);
      }
    }
    driver.targets = Array.from(targets.keys());
    report.phase = 'ready';
    notify();
  }
  async function advance(step: Step, target?: Element) {
    report.phase = 'busy';
    report.actions++;
    try {
      if (target) {
        report.clicks++;
        // Start the step in capture so the framework batches the real handler.
        // Verification must wait until the event has finished propagating.
        const complete = new Promise<void>(resolve => setTimeout(resolve, 0));
        await session.step(step, { target, complete });
      } else {
        await session.step(step);
      }
      ready();
    } catch (error) {
      fail(error);
    }
  }

  window.addEventListener('error', event => fail(event.error ?? event.message));
  window.addEventListener('unhandledrejection', event => fail(event.reason));
  window.addEventListener(
    'click',
    event => {
      if (!event.isTrusted || report.phase !== 'ready') return;
      const target = event
        .composedPath()
        .find((node): node is Element => node instanceof Element && targets.has(node));
      if (target) void advance(targets.get(target)!, target);
    },
    true
  );
  try {
    session = await scenario.open();
    ready();
  } catch (error) {
    fail(error);
  }
}
