import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, writeFileSync } from 'node:fs';
import { run, vitest, workspace } from './cli-fixture.mjs';

test('trusted click + prop change generates a failing regression that passes after a fix', t => {
  const { scenario, regression, explore } = workspace(t);
  const source = `
    import {useState} from 'preact/hooks';
    import {defineComponent, choose} from 'preact-bombadil';
    if (!import.meta.env.DEV || import.meta.env.PROD || import.meta.env.MODE !== 'test')
      throw Error('Expected test mode');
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

test('reports the original exception if a Vite app fails during import', t => {
  const { scenario, explore, regression } = workspace(t);
  writeFileSync(
    scenario,
    `
    if (import.meta.env.SSR || import.meta.env.BASE_URL !== '/') throw Error('Wrong environment');
    throw Error('Missing fixture provider');
    export default {};
  `
  );
  const { log, read } = explore(1);
  assert.match(log, /Missing fixture provider/);
  assert.match(read('report.json').error, /Missing fixture provider/);
  assert.ok(!existsSync(regression));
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

test('keeps the original interaction when a shorter jsdom failure cannot happen in Chrome', t => {
  const { scenario, regression, explore } = workspace(t);
  // Only a browser with layout requires opening the menu. In jsdom "Save"
  // is already available, so minimizing the failure removes the first step.
  writeFileSync(
    scenario,
    `
    import {defineComponent} from 'preact-bombadil';
    export default defineComponent({
      props: () => ({opened: false, saved: false}),
      render: () => <div>Save changes</div>,
      actions: ({root,props,setProps}) => ({
        open: !props.opened && (() => setProps({opened:true})),
        save: (props.opened || root.offsetWidth === 0) && (() => setProps({saved:true}))
      }),
      properties: {unsaved: ({props}) => !props.saved}
    });
  `
  );
  const { log, read } = explore();
  assert.deepEqual(read('report.json').failure.steps, ['open', 'save']);
  assert.deepEqual(read('verification.json').failure.steps, ['save']);
  assert.equal(read('replay/report.json').phase, 'error');
  assert.deepEqual(read('original/replay/report.json').failure.steps, ['open', 'save']);
  assert.match(log, /Keeping all original steps/);
  assert.match(run(1, vitest, 'run', regression), /Property "unsaved" failed/);
});

test('a crashing component handler produces a replayable regression', t => {
  const { scenario, regression, explore } = workspace(t);
  writeFileSync(
    scenario,
    `
    import {defineComponent} from 'preact-bombadil';
    export default defineComponent({
      render: () => <button onClick={()=>{throw Error('save crashed')}}>Save</button>,
      actions: ({screen,click}) => ({save: click(screen.getByRole('button'))}),
      properties: {exists: ({root}) => !!root.firstChild}
    });
  `
  );
  const { read } = explore();
  assert.equal(read('report.json').failure.property, 'noActionErrors');
  assert.deepEqual(read('confirmation/verification.json').failure.steps, ['save']);
  assert.match(run(1, vitest, 'run', regression), /save crashed/);
});

test('scrolls to a label and counts the forwarded checkbox activation once', t => {
  const { scenario, explore, regression } = workspace(t);
  writeFileSync(
    scenario,
    `
    import {defineComponent} from 'preact-bombadil';
    export default defineComponent({
      props: () => ({events: []}),
      render: ({events}) => (
        <>
          <div style={{height: '250vh'}} />
          <label for="terms"><b>Accept terms</b></label>
          <input type="checkbox" id="terms" onChange={e => events.push(e.currentTarget.checked)} />
          <button style={{width: 0, height: 0, padding: 0, border: 0}}>Unavailable</button>
        </>
      ),
      actions: ({screen,click}) => ({
        accept: click(screen.getByText('Accept terms').closest('label')),
        blocked: click(screen.getByRole('button'))
      }),
      properties: {
        alternating: ({props,screen}) =>
          screen.getByRole('checkbox').checked === (props.events.length % 2 === 1) &&
          props.events.every((checked,i) => checked === (i%2 === 0))
      }
    });
  `
  );
  const { read, log } = explore(0, '10s');
  const report = read('report.json');
  assert.equal(report.phase, 'ready');
  assert.ok(report.actions > 1);
  assert.equal(report.actions, report.clicks);
  assert.deepEqual(report.hits, { accept: report.actions });
  assert.ok(report.offered.blocked > 0);
  assert.match(log, /Offered but never exercised: blocked/);
  assert.ok(!existsSync(regression));
});

test('rejects native form submissions that reload the page', t => {
  const { scenario, explore, regression } = workspace(t);
  writeFileSync(
    scenario,
    `
    import {defineComponent} from 'preact-bombadil';
    export default defineComponent({
      render: () => <form><button>Send</button></form>,
      actions: ({screen,click}) => ({submit:click(screen.getByRole('button'))}),
      properties: {ready: () => true}
    });
  `
  );
  const { log } = explore(1, '12s');
  assert.match(log, /reloaded the page/);
  assert.ok(!existsSync(regression));
});

test('attributes rejected async handlers to the original trusted click', t => {
  const { scenario, regression, explore } = workspace(t);
  writeFileSync(
    scenario,
    `
    import {defineComponent} from 'preact-bombadil';
    export default defineComponent({
      render: () => <button onClick={async () => {
        for(let i=0;i<20;i++) await Promise.resolve();
        throw Error('upload failed');
      }}>Upload</button>,
      actions: ({screen,click}) => ({upload:click(screen.getByRole('button'))}),
      properties: {visible: ({root}) => root.textContent==='Upload'}
    });
  `
  );
  const { read } = explore();
  assert.equal(read('report.json').failure.property, 'noActionErrors');
  assert.deepEqual(read('confirmation/verification.json').failure.steps, ['upload']);
  assert.match(run(1, vitest, 'run', regression), /upload failed/);
});

test('one trusted click exposes a stale Signals label and the saved test follows the fix', t => {
  const { scenario, regression, explore } = workspace(t);
  const source = `import {toggleView} from '../toggle.bombadil.js';
export default toggleView(false);`;
  writeFileSync(scenario, source);
  const { read } = explore();
  assert.equal(read('report.json').clicks, 1);
  assert.equal(read('replay/report.json').clicks, 1);
  assert.equal(read('verification.json').failure.property, 'matchesFreshRender');
  assert.deepEqual(read('verification.json').failure.steps, ['press']);
  assert.match(run(1, vitest, 'run', regression), /Mounted: "Off".*Fresh: "On"/);
  writeFileSync(scenario, source.replace('false', 'true'));
  run(0, vitest, 'run', regression);
});

test('pairs trusted clicks with reference commands even when the real handler does nothing', t => {
  const { scenario, regression, explore } = workspace(t);
  const source = `
    import {defineModelView} from 'preact-bombadil';
    import {stepper} from '../stepper.bombadil.js';
    export default defineModelView(stepper,{
      render:m=><button disabled={m.quantity.value===2} onClick={undefined}>Add</button>,
      controls:{add:'Add'}
    });
  `;
  writeFileSync(scenario, source);
  const { read } = explore();
  for (const name of ['report.json', 'replay/report.json']) {
    const report = read(name);
    assert.equal(report.clicks, 1);
    assert.equal(report.failure.property, 'matchesModelCommand');
    assert.deepEqual(report.failure.steps, ['add']);
  }
  assert.match(run(1, vitest, 'run', regression), /UI model: .*0.*Expected model: .*1/);
  writeFileSync(scenario, source.replace('onClick={undefined}', 'onClick={m.add}'));
  run(0, vitest, 'run', regression);
});

test('a jsdom dialog gap keeps a confirmed Chrome finding without emitting a broken test', t => {
  const { scenario, explore, regression } = workspace(t);
  writeFileSync(
    scenario,
    `
    import {defineComponent} from 'preact-bombadil';
    export default defineComponent({
      render:()=> <dialog>Open</dialog>,
      actions:({root})=>({
        open:()=>root.querySelector('dialog').showModal()
      }),
      properties:{closed:({root})=>!root.querySelector('dialog').open}
    });
  `
  );
  const { log, read } = explore();
  assert.equal(read('report.json').environment, 'chrome');
  assert.equal(read('verification.json').status, 'environment');
  assert.deepEqual(read('replay/report.json').failure.steps, ['open']);
  assert.match(log, /jsdom lacks HTMLDialogElement.showModal/);
  assert.match(log, /Confirmed in Chrome only/);
  assert.doesNotMatch(log, /shared state/);
  assert.ok(!existsSync(regression));
});

test('reduces a browser-only trace and strictly replays the shorter finding', async t => {
  const { minimizeInBrowser } = await import('../packages/cli/dist/explore.js');
  const { dirname, join } = await import('node:path');
  const { readFileSync } = await import('node:fs');
  const { scenario } = workspace(t);
  const dir = dirname(scenario);
  writeFileSync(
    scenario,
    `
    import {defineComponent} from 'preact-bombadil';
    export default defineComponent({
      render:()=> <dialog>Panel</dialog>,
      actions:({root})=>({
        extra:()=>{},
        open:()=>root.querySelector('dialog').showModal()
      }),
      properties:{closed:({root})=>!root.querySelector('dialog').open}
    });
  `
  );
  const result = await minimizeInBrowser(
    dir,
    scenario,
    {
      steps: ['extra', 'open'],
      property: 'closed',
      kind: 'predicate',
      message: 'original'
    },
    false,
    1
  );
  assert.deepEqual(result.steps, ['open']);
  assert.deepEqual(
    JSON.parse(readFileSync(join(dir, 'replay', 'report.json'), 'utf8')).failure.steps,
    ['open']
  );
});

test('press Escape uses native dialog dismissal in Chrome', t => {
  const { scenario, explore } = workspace(t);
  writeFileSync(
    scenario,
    `
    import {defineComponent} from 'preact-bombadil';
    export default defineComponent({
      render:()=> <dialog>Panel</dialog>,
      actions:({root,press})=>{
        const node=root.querySelector('dialog');
        return node.open ? {dismiss:press('Escape')} : {open:()=>{node.showModal();node.dataset.shown='yes'}};
      },
      properties:{staysOpen:({root})=>!root.firstChild.dataset.shown||root.firstChild.open}
    });
  `
  );
  const { read } = explore();
  assert.equal(read('report.json').presses, 1);
  assert.deepEqual(read('replay/report.json').failure.steps, ['open', 'dismiss']);
});

test('checks a direct Signals binding and a frame-deferred popover together', t => {
  const { scenario, explore } = workspace(t);
  writeFileSync(
    scenario,
    `
    import {defineComponent} from 'preact-bombadil';
    import {useSignal,useSignalEffect} from '@preact/signals';
    import {useLayoutEffect,useRef,useState} from 'preact/hooks';
    function Panel() {
      const open=useSignal(false);
      const panel=useRef(null);
      const [pressed,setPressed]=useState(false);
      // The write lands after act has restored the browser scheduler.
      useLayoutEffect(()=>{queueMicrotask(()=>{open.value=pressed})},[pressed]);
      useSignalEffect(()=>{
        if(open.value) panel.current.showPopover();
        else panel.current.hidePopover();
      });
      return <>
        <button aria-expanded={open} onClick={()=>setPressed(!pressed)}>Toggle</button>
        <div ref={panel} popover="manual">Details</div>
      </>;
    }
    export default defineComponent({
      render:()=> <Panel/>,
      actions:({root,click})=>({toggle:click(root.querySelector('button'))}),
      properties:{
        expandedMatchesPanel:({root})=>
          (root.querySelector('button').getAttribute('aria-expanded')==='true')===
          root.querySelector('[popover]').matches(':popover-open')
      }
    });
  `
  );
  const { read } = explore(0, '10s');
  const report = read('report.json');
  assert.ok(report.hits.toggle > 2, JSON.stringify(report));
});
test('tracks a conditional property across native clicks and controlled fetch replies in Chrome', t => {
  const { scenario, explore } = workspace(t);
  writeFileSync(
    scenario,
    `
    import {defineComponent,fakeFetch,whenSettled} from 'preact-bombadil';
    export default defineComponent({
      props:scope=>({net:fakeFetch(scope),state:{done:true}}),
      render:({state})=><button onClick={()=>{
        state.done=false;
        void fetch('/stock?q=1').then(r=>r.json()).then(data=>{state.done=data.ok});
      }}>Load</button>,
      actions:({props:{net},root,click})=>({
        load:!net.pending.length&&click(root.firstChild),
        respond:net.respond(()=>Response.json({ok:true}))
      }),
      properties:{done:whenSettled(c=>c.props.net,c=>c.props.state.done)}
    });
  `
  );
  const { read, log } = explore(0, '10s');
  const { coverage, hits } = read('report.json');
  assert.ok(hits.respond > 0);
  assert.deepEqual(coverage.done, {
    checked: 1 + hits.respond,
    afterAction: hits.respond,
    skipped: hits.load
  });
  assert.match(log, /Properties: done=\d+ checked, \d+ skipped/);
});

test('native clicks and an installed clock reproduce a timeout failure in Chrome and jsdom', t => {
  const { scenario, explore } = workspace(t);
  writeFileSync(
    scenario,
    `
    import {clock,defineComponent} from 'preact-bombadil';
    export default defineComponent({
      props:scope=>({time:clock(scope,{install:true}), state:{expired:false}}),
      render:({state})=><button onClick={()=>{
        setTimeout(()=>{state.expired = Date.now() === 4000},4000);
      }}>Notify</button>,
      actions:({root,props,click})=>props.time.pending?
        {expire:()=>props.time.advance(4000)}:{show:click(root.firstChild)},
      properties:{stillVisible:({props})=>!props.state.expired}
    });
  `
  );
  const { read } = explore();
  assert.equal(read('report.json').clicks, 1);
  assert.deepEqual(read('replay/report.json').failure.steps, ['show', 'expire']);
  assert.equal(read('confirmation/verification.json').failure.property, 'stillVisible');
});

test('opt-in shims preserve Chrome APIs and permit explicit dialog replay in jsdom', t => {
  const { scenario, explore } = workspace(t);
  writeFileSync(
    scenario,
    `
    import {defineComponent,installDomShims} from 'preact-bombadil';
    const modal = HTMLDialogElement.prototype.showModal;
    const show = HTMLElement.prototype.showPopover;
    const matches = Element.prototype.matches;
    export default defineComponent({
      props(scope) {
        installDomShims(scope);
        if (modal && show && (HTMLDialogElement.prototype.showModal !== modal ||
            HTMLElement.prototype.showPopover !== show || Element.prototype.matches !== matches))
          throw Error('Replaced a native API');
        return {opened:false};
      },
      render:()=> <dialog><div popover="manual">Details</div></dialog>,
      actions:({root,props})=>{
        const dialog=root.firstChild;
        return props.opened ? {close:()=>dialog.close()} : {open:()=>{
          dialog.showModal();
          dialog.firstChild.showPopover();
          if (!dialog.firstChild.matches(':popover-open')) throw Error('Could not open panel');
          props.opened=true;
        }};
      },
      properties:{staysOpen:({root,props})=>!props.opened || root.firstChild.open}
    });
  `
  );
  const { read } = explore();
  assert.equal(read('confirmation/verification.json').failure.property, 'staysOpen');
  assert.deepEqual(read('replay/report.json').failure.steps, ['open', 'close']);
});
