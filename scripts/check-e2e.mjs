import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { check as formatted, resolveConfig } from 'prettier';
import { run, vitest, workspace } from './cli-fixture.mjs';

test('checks a healthy Signals model in Node with no DOM', t => {
  const { check, regression } = workspace(t);
  const { log, read } = check(
    0,
    'examples/models/cart.bombadil.ts',
    '--runs',
    '2',
    '--steps',
    '30',
    '--require-action',
    'remove',
    '--require-action',
    'updatePrice'
  );
  assert.match(log, /Passed 2 runs and 60 actions with seed 12/);
  assert.match(log, /Action hits: .*remove=\d+/);
  assert.equal(read('verification.json').status, 'passed');
  assert.ok(!existsSync(regression));
});

test('requires named coverage and leaves evidence when a guard never opens', t => {
  const { check, regression } = workspace(t);
  const { read, log } = check(
    1,
    'examples/models/cart.bombadil.ts',
    '--require-action',
    'checkout'
  );
  assert.match(log, /Required actions did not run: checkout/);
  assert.ok(read('verification.json').hits.add > 0);
  assert.ok(!existsSync(regression));
});

test('writes a red model test and keeps existing files intact on a repeat run', async t => {
  const { check, regression } = workspace(t);
  const file = 'examples/models/cart-bug.bombadil.ts';
  const { read } = check(2, file);
  const trace = read('verification.json');
  assert.equal(trace.seed, 12);
  assert.equal(trace.run, 1);
  assert.equal(trace.original.steps.length, 13);
  const failure = read('confirmation/verification.json').failure;
  assert.equal(failure.property, 'totalMatches');
  assert.deepEqual(failure.steps, [['updatePrice', 125]]);
  assert.ok(
    await formatted(readFileSync(regression, 'utf8'), {
      ...(await resolveConfig(regression)),
      filepath: regression
    })
  );
  assert.match(run(1, vitest, 'run', regression), /Property "totalMatches" failed/);
  writeFileSync(regression, '// keep me');
  const { log, artifacts } = check(2, file);
  assert.match(log, /Keeping existing/);
  assert.match(log, /Property "totalMatches" failed/);
  assert.equal(readFileSync(regression, 'utf8'), '// keep me');
  assert.ok(existsSync(join(artifacts, 'regression.ts')));
});

test('refuses to write a test that only fails with shared module state', t => {
  const { check, scenario, regression } = workspace(t, 'ts');
  writeFileSync(
    scenario,
    `
    import {defineModel} from '@preact-bombadil/signals';
    let total = 0;
    export default defineModel({
      create: () => ({touched: false}),
      actions: state => ({touch: () => { state.touched = true; total++; }}),
      properties: {once: state => !state.touched || total < 2}
    });
  `
  );
  const { read, log } = check(2, scenario, '--steps', '1', '--runs', '2');
  assert.equal(read('verification.json').status, 'failed');
  assert.equal(read('confirmation/verification.json').status, 'unconfirmed');
  assert.match(log, /No test written/);
  assert.ok(!existsSync(regression));
});

test('loads JSX components in jsdom and replays the generated source', t => {
  const { check, scenario, regression } = workspace(t, 'jsx');
  const source = `
    /** @jsxImportSource preact */
    import {defineComponent} from 'preact-bombadil';
    export default defineComponent({
      render: () => <button onClick={e=>e.currentTarget.textContent='wrong'}>ok</button>,
      actions: ({screen,click}) => ({go:click(screen.getByRole('button'))}),
      properties: {label: ({root}) => root.textContent==='ok'}
    });
  `;
  writeFileSync(scenario, source);
  check(2, scenario, '--dom');
  assert.match(run(1, vitest, 'run', regression), /Property "label" failed/);
  writeFileSync(scenario, source.replace("'wrong'", "'ok'"));
  run(0, vitest, 'run', regression);
});

test('recovers the original seeded steps if a reduction depended on the previous run', t => {
  const { check, scenario, regression } = workspace(t, 'ts');
  writeFileSync(
    scenario,
    `
    import {defineModel} from '@preact-bombadil/signals';
    let previouslySaved = false;
    export default defineModel({
      create: () => ({armed:false,broken:false}),
      actions: state => ({
        arm: !state.armed && (() => {state.armed = true;}),
        save: () => {
          state.broken = state.armed || previouslySaved;
          previouslySaved = true;
        }
      }),
      properties: {safe: state => !state.broken}
    });
  `
  );
  const { read, log } = check(2);
  assert.deepEqual(read('verification.json').failure.steps, ['save']);
  assert.equal(read('confirmation/verification.json').status, 'unconfirmed');
  assert.deepEqual(read('original/confirmation/verification.json').failure.steps, [
    'arm',
    'save'
  ]);
  assert.match(log, /Keeping all original steps/);
  assert.match(run(1, vitest, 'run', regression), /Property "safe" failed/);
});

test('--save emits a sibling regression for a discovered model action and preserves existing work', t => {
  const { scenario } = workspace(t, 'ts');
  const cli = 'packages/cli/bin/preact-bombadil.mjs';
  const testFile = scenario.replace('.bombadil.ts', '.regression.test.ts');
  const source = `
    import {signal} from '@preact/signals';
    import {autoModel} from '@preact-bombadil/signals';
    export default autoModel({create(){
      const total=signal(1);
      return {total,divide(){total.value /= 0}};
    }});
  `;
  writeFileSync(scenario, source);
  const args = [
    cli,
    'check',
    scenario,
    '--save',
    '--seed',
    '5',
    '--out',
    scenario + '-artifacts'
  ];
  assert.match(
    run(1, ...args, '--write-test', testFile),
    /either --save or --write-test/
  );
  assert.match(run(2, ...args), /Wrote .*control.regression.test.ts/);
  assert.match(run(1, vitest, 'run', testFile), /model.total is Infinity/);
  writeFileSync(testFile, readFileSync(testFile, 'utf8') + '\n// retained');
  assert.match(run(2, ...args), /Keeping existing/);
  assert.match(readFileSync(testFile, 'utf8'), /retained/);
  writeFileSync(scenario, source.replace('/= 0', '/= 2'));
  run(0, vitest, 'run', testFile);
});

// Exercise the examples agents actually copy, including the independent assertion
// that distinguishes a disconnected handler from a missed subscription.
function skillExample(skill, language, index = 1) {
  const file = 'skills/preact-bombadil-' + skill + '/SKILL.md';
  const content = readFileSync(file, 'utf8');
  const example = content.split('```' + language + '\n')[index]?.split('```')[0];
  assert.ok(example, 'Missing ' + language + ' example in ' + file);
  return example;
}

test('the model skill exercises both commands with the documented budget', t => {
  const { scenario, check } = workspace(t, 'ts', 'models');
  writeFileSync(scenario, skillExample('models', 'ts'));
  const { read } = check(
    0,
    scenario,
    '--runs',
    '5',
    '--steps',
    '10',
    '--require-action',
    'take',
    '--require-action',
    'add'
  );
  assert.equal(read('verification.json').actions, 50);
});

test('the model skill detects stale quotes and skipped final checks', t => {
  const { scenario: path } = workspace(t, 'ts', 'models');
  const scenario = path.replace('control.bombadil.ts', 'quote.bombadil.ts');
  const replay = path.replace('control.bombadil.ts', 'quote.test.ts');
  const source = skillExample('models', 'ts', 2);
  writeFileSync(scenario, source);
  writeFileSync(replay, skillExample('models', 'ts', 3));
  run(0, vitest, 'run', replay);
  writeFileSync(scenario, source.replace("shown.value = '';", ''));
  assert.match(run(1, vitest, 'run', replay), /Property "blankWhilePending" failed/);
  writeFileSync(scenario, source.replace('if (id === latest) ', ''));
  const broken = run(1, vitest, 'run', replay);
  assert.match(broken, /Property "blankWhilePending" failed/);
  assert.match(broken, /Property "latestWins" failed/);

  // A guard based on the symptom would skip the corrected behavior.
  const pending = "m.switched && m.net.pendingIn('USD') > 0";
  writeFileSync(
    scenario,
    source.replace(pending, pending + " && m.model.shown.peek() !== ''")
  );
  assert.match(
    run(1, vitest, 'run', replay),
    /Property "blankWhilePending" was skipped at the final step/
  );
});

test('the view and replay skills detect stale output and a broken click independently', t => {
  const { scenario: path } = workspace(t);
  const target = suffix => path.replace('control.bombadil.tsx', 'toggle.' + suffix);
  const scenario = target('bombadil.tsx');
  const replay = target('replay.test.ts');
  const click = target('click.test.ts');
  const broken = skillExample('views', 'tsx');
  const fixed = broken.replace('m.on.peek()', 'm.on.value');
  writeFileSync(replay, skillExample('regressions', 'ts'));
  writeFileSync(click, skillExample('views', 'ts'));
  writeFileSync(scenario, broken);
  assert.match(run(1, vitest, 'run', replay), /Property "matchesFreshRender" failed/);
  writeFileSync(scenario, fixed);
  run(0, vitest, 'run', replay, click);
  writeFileSync(scenario, fixed.replace('onClick={m.toggle}', ''));
  assert.match(run(1, vitest, 'run', click), /expected 'Off' to be 'On'/);
});

test('catalog writes the bounded state graph and flags incomplete or invalid searches', t => {
  const { catalog } = workspace(t);
  const file = 'examples/components/stepper.bombadil.tsx';
  const { read } = catalog(0, file, '--dom', '--require-action', 'remove');
  const graph = read('verification.json');
  assert.equal(graph.states.length, 3);
  assert.equal(graph.transitions.length, 7);
  assert.deepEqual(graph.states[2].steps, [['set', [2]]]);
  assert.equal(graph.truncated, null);
  const partial = catalog(1, file, '--dom', '--max-states', '1');
  assert.match(partial.log, /Partial catalog. Increase --max-states/);
  assert.equal(partial.read('verification.json').truncated, 'maxStates');
  assert.match(
    run(1, 'packages/cli/bin/preact-bombadil.mjs', 'catalog', file, '--seed', '5'),
    /--seed is not available for catalog/
  );
});

test('catalog can turn a disconnected control into a one-click regression', t => {
  const { catalog, regression } = workspace(t);
  const result = catalog(2, 'examples/components/stepper-bug.bombadil.tsx', '--dom');
  const { failure } = result.read('confirmation/verification.json');
  assert.equal(failure.property, 'matchesModelCommand');
  assert.deepEqual(failure.steps, ['add']);
  assert.match(run(1, vitest, 'run', regression), /UI model: .*0.*Expected model: .*1/);
});

test(
  'interrupting a restricted Vitest project removes the trigger and stops its worker',
  { skip: process.platform === 'win32', timeout: 60000 },
  async t => {
    const { spawn } = await import('node:child_process');
    const { once } = await import('node:events');
    const { dirname, resolve, basename } = await import('node:path');
    const { setTimeout: delay } = await import('node:timers/promises');
    const { readdirSync } = await import('node:fs');
    const { scenario } = workspace(t, 'ts');
    const cwd = dirname(scenario);
    const marker = join(cwd, 'worker.pid');
    writeFileSync(
      join(cwd, 'vitest.config.ts'),
      "export default {test:{include:['*.test.ts']}}"
    );
    writeFileSync(
      scenario,
      `
    import {defineModel} from '@preact-bombadil/signals';
    import {writeFileSync} from 'node:fs';
    export default defineModel({
      create:()=>({}),actionTimeoutMs:60000,
      actions:()=>({wait:()=>{writeFileSync('worker.pid',String(process.pid));return new Promise(()=>{})}}),
      properties:{ok:()=>true}
    })
  `
    );
    const cli = spawn(
      process.execPath,
      [resolve('packages/cli/bin/preact-bombadil.mjs'), 'check', basename(scenario)],
      { cwd }
    );
    let log = '';
    cli.stderr.on('data', chunk => {
      log += chunk;
    });
    const done = once(cli, 'close');
    t.after(() => {
      if (cli.exitCode === null) cli.kill('SIGTERM');
    });
    for (let i = 0; i < 800 && !existsSync(marker) && cli.exitCode === null; i++)
      await delay(50);
    assert.ok(existsSync(marker), log);
    const pid = Number(readFileSync(marker, 'utf8'));
    const entry = readdirSync(cwd).find(f => /^pb-.*\.test\.ts$/.test(f));
    assert.ok(entry);
    const orphan = readFileSync(join(cwd, entry), 'utf8');
    cli.kill('SIGINT');
    assert.equal((await done)[0], 130, log);
    assert.ok(!existsSync(join(cwd, entry)));
    assert.ok(existsSync(join(cwd, '.bombadil', '.gitignore')));
    for (let i = 0; i < 100; i++) {
      try {
        process.kill(pid, 0);
      } catch {
        break;
      }
      await delay(30);
    }
    assert.throws(() => process.kill(pid, 0), { code: 'ESRCH' });
    // Even a hard kill leaves an inert entry with no app imports.
    writeFileSync(join(cwd, entry), orphan);
    assert.match(run(0, vitest, 'run', join(cwd, entry)), /skipped/);
  }
);

test('classifies a missing popover API as an environment error', t => {
  const { scenario, check, regression } = workspace(t);
  writeFileSync(
    scenario,
    `
    import {defineComponent} from 'preact-bombadil';
    export default defineComponent({
      render:()=> <div popover="auto">Menu</div>,
      actions:({root})=>({open:()=>root.firstElementChild.showPopover()}),
      properties:{ok:()=>true}
    });
  `
  );
  const { log, read, artifacts } = check(1, scenario, '--dom');
  assert.match(log, /jsdom lacks HTMLElement.showPopover.*explore.*polyfill/);
  assert.deepEqual(read('verification.json').steps, ['open']);
  assert.ok(!existsSync(regression));
  assert.ok(!existsSync(join(artifacts, 'regression.ts')));
});

test('names an autoModel action blocked on a pending response and exits without a regression', t => {
  const { scenario, check, regression } = workspace(t, 'ts', 'models');
  writeFileSync(
    scenario,
    `
    import {signal} from '@preact/signals-core';
    import {autoModel,requests} from '@preact-bombadil/signals';
    export default autoModel({
      actionTimeoutMs:80,
      create(){
        const api=requests();
        const value=signal(0);
        return {value,async load(){value.value=await api.send('query')}};
      }
    });
  `
  );
  const { log } = check(1, scenario);
  assert.match(log, /Action "load"/);
  assert.match(log, /Pending requests: #1/);
  assert.ok(!existsSync(regression));
});

test('accepts native selects when Workers declarations change Element.remove()', t => {
  // Compile separately so this ambient declaration cannot change the other tests.
  const { scenario } = workspace(t, 'ts');
  writeFileSync(
    scenario,
    `
    import {defineComponent} from 'preact-bombadil';
    declare global {interface Element {remove(): this}}
    export default defineComponent({
      render:()=>null,
      actions:({user,root,click})=>{
        const el=root.querySelector('select')!;
        // @ts-expect-error user-event does not accept numeric option values
        void user.selectOptions(el, 42);
        return {
          pick:()=>user.selectOptions(el, 'red'),
          remove:()=>user.deselectOptions(el, 'red'),
          focus:click(el),
          clear:()=>user.clear(root.querySelector('input')!)
        };
      },
      properties:{ok:()=>true}
    });
  `
  );
  run(
    0,
    'node_modules/typescript/bin/tsc',
    '--ignoreConfig',
    '--strict',
    '--skipLibCheck',
    '--noEmit',
    '--module',
    'ESNext',
    '--moduleResolution',
    'Bundler',
    '--target',
    'ES2022',
    '--lib',
    'ES2022,DOM,DOM.Iterable,WebWorker',
    scenario
  );
});
test('reports skipped properties and enforces coverage on check and catalog', t => {
  const { scenario, check, catalog } = workspace(t, 'ts', 'models');
  writeFileSync(
    scenario,
    `
    import {defineModel,when} from '@preact-bombadil/signals';
    export default defineModel({
      create:()=>({ready:false}),
      actions:m=>({go:!m.ready && (()=>{m.ready=true})}),
      properties:{done:when(m=>m.ready,m=>m.ready),missed:when(()=>false,()=>false)}
    });
  `
  );
  const { read, log } = check(1, scenario, '--runs', '2', '--require-property', 'missed');
  assert.match(log, /Property never checked: missed/);
  assert.match(log, /Required properties were never checked: missed/);
  assert.deepEqual(read('verification.json').coverage.done, {
    checked: 2,
    skipped: 2,
    afterAction: 2
  });
  const result = catalog(0, scenario, '--require-property', 'done');
  assert.equal(result.read('verification.json').coverage.missed.skipped, 2);
});
test('saves an earlier confirmed finding, groups a second trace and rechecks before writing', async t => {
  const { scenario, check } = workspace(t, 'ts', 'models');
  const cli = 'packages/cli/bin/preact-bombadil.mjs';
  const suite = scenario.replace('.bombadil.ts', '.regression.test.ts');
  const out = scenario + '-saved';
  const source = `
    import {defineModel,when} from '@preact-bombadil/signals';
    export default defineModel({
      create:()=>({n:0}),
      actions:m=>({subtract:()=>m.n--,reset:()=>{m.n=-2}}),
      properties:{nonNegative:when(m=>m.n!==0,m=>m.n>=0)}
    });
  `;
  writeFileSync(scenario, source);
  const { read, artifacts } = check(2, scenario, '--steps', '1');
  assert.deepEqual(read('finding.json').steps, ['subtract']);
  assert.deepEqual(read('verification.json').coverage.nonNegative, {
    checked: 1,
    skipped: 1,
    afterAction: 1
  });
  const save = [
    cli,
    'save',
    scenario,
    '--from',
    artifacts,
    '--out',
    out,
    '--title',
    'subtracting cannot overdraw'
  ];
  assert.match(run(0, ...save), /Wrote .*regression.test.ts/);
  const first = readFileSync(suite, 'utf8');
  assert.match(first, /subtracting cannot overdraw/);
  assert.match(
    run(
      2,
      cli,
      'check',
      scenario,
      '--save',
      '--seed',
      '1024',
      '--steps',
      '1',
      '--out',
      out,
      '--title',
      'reset respects the minimum'
    ),
    /Appended to/
  );
  const grouped = readFileSync(suite, 'utf8');
  assert.ok(grouped.startsWith(first));
  assert.match(grouped, /reset respects the minimum/);
  assert.equal(grouped.match(/scenario\.replay/g)?.length, 2);
  assert.match(run(1, vitest, 'run', suite), /2 failed/);
  assert.ok(
    await formatted(grouped, { ...(await resolveConfig(suite)), filepath: suite })
  );
  writeFileSync(scenario, source.replace('m.n--', 'm.n++').replace('m.n=-2', 'm.n=2'));
  run(0, vitest, 'run', suite);
  assert.match(run(1, ...save), /no longer reproduces/);
  assert.equal(readFileSync(suite, 'utf8'), grouped);
});
