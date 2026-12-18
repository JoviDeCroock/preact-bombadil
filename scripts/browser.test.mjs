import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import {
  existsSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  writeFileSync
} from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const cli = 'packages/cli/bin/preact-bombadil.mjs';
const vitest = fileURLToPath(import.meta.resolve('vitest/package.json')).replace(
  /package\.json$/,
  'vitest.mjs'
);

function run(status, ...args) {
  const result = spawnSync(process.execPath, args, { encoding: 'utf8', timeout: 90000 });
  if (result.error) throw result.error;
  const output = result.stdout + result.stderr;
  assert.equal(result.status, status, output);
  return output;
}
function workspace(t) {
  const dir = mkdtempSync('examples/components/pb-e2e-');
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const scenario = join(dir, 'control.bombadil.tsx');
  const regression = join(dir, 'control.test.ts');
  const out = join(dir, 'artifacts');
  return {
    scenario,
    regression,
    explore() {
      const log = run(
        2,
        cli,
        'explore',
        scenario,
        '--out',
        out,
        '--time-limit',
        '10s',
        '--write-test',
        regression
      );
      const artifacts = join(out, readdirSync(out)[0]);
      const read = name => JSON.parse(readFileSync(join(artifacts, name), 'utf8'));
      return { log, read };
    }
  };
}

test('trusted click + prop change generates a failing regression that passes after a fix', t => {
  const { scenario, regression, explore } = workspace(t);
  const source = `
    import {useState} from 'preact/hooks';
    import {defineComponent, choose} from 'preact-bombadil';
    function Control({max}) {
      const [n,setN]=useState(0);
      return <><button onClick={()=>setN(1)}><b>Increment</b></button><output>{n}</output></>;
    }
    export default defineComponent({
      props:()=>({max:1}),
      render: p=><Control {...p}/>,
      actions:({click,screen,setProps}) => screen.getByRole('status').textContent==='0'
        ? {add:click(screen.getByRole('button'))}
        : {limit:choose([0],max=>setProps({max}))},
      properties:{withinLimit:({props,screen})=>Number(screen.getByRole('status').textContent)<=props.max}
    });
  `;
  writeFileSync(scenario, source);
  const { read } = explore();
  assert.equal(read('report.json').clicks, 1);
  assert.equal(read('replay/report.json').clicks, 1);
  assert.deepEqual(read('verification.json').failure.steps, ['add', ['limit', 0]]);
  assert.match(run(1, vitest, 'run', regression), /Property "withinLimit" failed/);
  writeFileSync(scenario, source.replace('{n}</output>', '{Math.min(n,max)}</output>'));
  run(0, vitest, 'run', regression);
});

test('a trusted-only violation stays a browser finding, with no bogus jsdom regression', t => {
  const { scenario, regression, explore } = workspace(t);
  writeFileSync(
    scenario,
    `
    import {defineComponent} from 'preact-bombadil';
    export default defineComponent({
      render:()=><button onClick={e=>{ if(e.isTrusted) e.currentTarget.textContent='clicked' }}>Idle</button>,
      actions:({click,screen})=>({go:click(screen.getByRole('button'))}),
      properties:{stillIdle:({root})=>root.textContent==='Idle'}
    });
  `
  );
  const { read, log } = explore();
  assert.equal(read('report.json').failure.property, 'stillIdle');
  assert.equal(read('verification.json').status, 'unconfirmed');
  assert.match(log, /No test written/);
  assert.ok(!existsSync(regression));
});
