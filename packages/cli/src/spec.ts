// Bombadil loads this module in its own specification runtime. Keep application code in the page.
import { always } from '@antithesishq/bombadil';
import {
  actions,
  extract,
  getFingerprint,
  registerCustomAction,
  type ActionTemplate
} from '@antithesishq/bombadil/browser';
export {
  noUncaughtExceptions,
  noUnhandledPromiseRejections
} from '@antithesishq/bombadil/browser/defaults/properties';

const report = extract(({ window }) => {
  const state = window.__preactBombadil?.report;
  return state ? JSON.stringify(state) : null;
});
report.setStateKeyBehavior('excluded');
export const propertiesHold = always(() => {
  const value = report.current;
  if (!value) return true;
  const { phase } = JSON.parse(value);
  return phase !== 'failed' && phase !== 'error';
});

const options = extract(({ window, document }) => {
  const driver = window.__preactBombadil;
  if (!driver || driver.report.phase !== 'ready') return null;
  const clicks = [];
  for (const element of driver.targets) {
    const rect = element.getBoundingClientRect();
    const x = (Math.max(0, rect.left) + Math.min(window.innerWidth, rect.right)) / 2;
    const y = (Math.max(0, rect.top) + Math.min(window.innerHeight, rect.bottom)) / 2;
    const hit = document.elementFromPoint(x, y);
    if (rect.width > 0 && rect.height > 0 && hit && element.contains(hit)) {
      clicks.push({ point: { x, y }, fingerprint: getFingerprint(element) });
    }
  }
  return { clicks, commands: driver.commands };
});

const perform = registerCustomAction(
  'perform',
  async (_document, window, step: string) => {
    await window.__preactBombadil!.execute(step);
  }
);

export const explore = actions(() => {
  const available = options.current;
  if (!available) return ['Wait'];
  const choices: ActionTemplate[] = available.clicks.map(Click => ({ Click }));
  for (const command of available.commands) choices.push(perform(command));
  return choices.length ? choices : ['Wait'];
});
