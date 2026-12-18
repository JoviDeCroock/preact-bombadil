// Bombadil loads this module in its own specification runtime. Keep application code in the page.
import { branch, leaf } from '@antithesishq/bombadil/actions';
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
  for (const { element, name } of driver.targets) {
    const rect = element.getBoundingClientRect();
    const x = (Math.max(0, rect.left) + Math.min(window.innerWidth, rect.right)) / 2;
    const y = (Math.max(0, rect.top) + Math.min(window.innerHeight, rect.bottom)) / 2;
    const hit = document.elementFromPoint(x, y);
    if (rect.width > 0 && rect.height > 0 && hit && element.contains(hit)) {
      clicks.push({
        name,
        click: { point: { x, y }, fingerprint: getFingerprint(element) }
      });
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
  const groups = new Map<string, ActionTemplate[]>();
  function add(name: string, action: ActionTemplate) {
    if (!groups.has(name)) groups.set(name, []);
    groups.get(name)!.push(action);
  }
  for (const { name, click } of available.clicks) add(name, { Click: click });
  for (const command of available.commands) {
    const step = JSON.parse(command);
    add(typeof step === 'string' ? step : step[0], perform(command));
  }
  if (!groups.size) return ['Wait'];
  return branch(
    Array.from(groups.values(), group => [
      1,
      branch(group.map(action => [1, leaf(action)]))
    ])
  );
});
