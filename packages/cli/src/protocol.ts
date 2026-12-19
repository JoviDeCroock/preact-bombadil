import type { Scenario, Step, PropertyCoverage } from '@preact-bombadil/core';

export interface Report {
  protocol: 'preact-bombadil/1';
  environment: 'chrome';
  replayEnvironment: Scenario['environment'];
  actions: number;
  clicks: number;
  presses: number;
  offered: Record<string, number>;
  hits: Record<string, number>;
  coverage: PropertyCoverage;
  phase: 'busy' | 'ready' | 'failed' | 'error';
  failure?: { kind: string; property: string; steps: readonly Step[]; message: string };
  error?: string;
}

export interface Driver {
  report: Report;
  weights: Readonly<Record<string, number>>;
  keys: { name: string; code: number }[];
  commands: string[];
  targets: { element: Element; name: string; revealed?: boolean }[];
  execute(step: string): Promise<void>;
}

declare global {
  interface Window {
    __preactBombadil?: Driver;
  }
}
