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
  const weights = driver.weights;
  const clicks = [];
  const reveals = [];
  for (const [index, { element, name, revealed }] of driver.targets.entries()) {
    const rect = element.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) continue;
    const x = (Math.max(0, rect.left) + Math.min(window.innerWidth, rect.right)) / 2;
    const y = (Math.max(0, rect.top) + Math.min(window.innerHeight, rect.bottom)) / 2;
    const hit = document.elementFromPoint(x, y);
    if (hit && element.contains(hit)) {
      const option = {
        name,
        click: { point: { x, y }, fingerprint: getFingerprint(element) }
      };
      if (revealed)
        return { weights, keys: [], clicks: [option], reveals: [], commands: [] };
      clicks.push(option);
    } else if (!revealed) {
      reveals.push({ name, index });
    }
  }
  return { weights, keys: driver.keys, clicks, reveals, commands: driver.commands };
});

// Scrolling prepares a real hit-tested click, it never dispatches a synthetic event.
const reveal = registerCustomAction(
  'reveal',
  async (_document, window, index: number) => {
    const target = window.__preactBombadil!.targets[index]!;
    target.revealed = true;
    target.element.scrollIntoView({
      block: 'center',
      inline: 'center',
      behavior: 'instant'
    });
  }
);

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
  for (const { name, index } of available.reveals) add(name, reveal(index));
  for (const { name, code } of available.keys) add(name, { PressKey: { code } });
  for (const command of available.commands) {
    const step = JSON.parse(command);
    add(typeof step === 'string' ? step : step[0], perform(command));
  }
  if (!groups.size) return ['Wait'];
  return branch(
    Array.from(groups, ([name, group]) => [
      Object.hasOwn(available.weights, name) ? available.weights[name]! : 1,
      branch(group.map(action => [1, leaf(action)]))
    ])
  );
});
