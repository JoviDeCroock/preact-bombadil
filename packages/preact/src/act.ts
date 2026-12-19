import { options } from 'preact';
import { act } from 'preact/test-utils';
import { afterMicrotasks, EnvironmentError } from '@preact-bombadil/core';

// Only diagnose known missing methods. A TypeError inside a polyfill or an
// unrelated close() call must still produce a normal action failure.
export function classifyHostError(error: unknown) {
  if (
    !(error instanceof Error) ||
    error.name !== 'TypeError' ||
    !/jsdom/i.test(window.navigator.userAgent)
  )
    return error;
  const method =
    /\.(showModal|close|showPopover|hidePopover|togglePopover) is not a function$/.exec(
      error.message
    )?.[1];
  if (!method) return error;
  const dialog = method === 'showModal' || method === 'close';
  if (method === 'close' && !document.querySelector('dialog')) return error;
  const prototype = dialog
    ? window.HTMLDialogElement.prototype
    : window.HTMLElement.prototype;
  if (typeof Reflect.get(prototype, method) === 'function') return error;
  return new EnvironmentError(
    'jsdom lacks ' +
      (dialog ? 'HTMLDialogElement.' : 'HTMLElement.') +
      method +
      '(). Use explore in Chrome, installDomShims(scope) in props or a polyfill in Vitest setup. ' +
      error.message,
    { cause: error }
  );
}

// act() installs global schedulers and treats overlapping calls as nested.
// An independent interaction must never be verified before someone else's flush.
let acting = false;

/** Preact 11.3's async act resolves even if its final render/effect flush throws.
 * Guard only the public scheduler callbacks installed by act. Errors handled
 * by an application error boundary never escape a flush and are left alone.
 */
export async function interaction(run: () => Promise<void>) {
  if (acting)
    throw new Error('Run Preact interactions sequentially in the same document');
  acting = true;
  const errors: unknown[] = [];
  function guard(schedule: (callback: () => void) => void) {
    return (callback: () => void) =>
      schedule(() => {
        try {
          callback();
        } catch (error) {
          errors.push(error);
          throw error;
        }
      });
  }
  function onError(event: ErrorEvent) {
    // DOM dispatch reports exceptions to the window instead of the click caller.
    event.preventDefault();
    errors.push(event.error ?? new Error(event.message));
  }
  function onRejection(event: PromiseRejectionEvent) {
    event.preventDefault();
    errors.push(event.reason);
  }
  // jsdom dispatches uncaught handler exceptions on window, but unhandled
  // rejections go to the Node process that owns the test environment.
  const host = (
    globalThis as {
      process?: {
        versions?: { node?: string };
        on(event: 'unhandledRejection', listener: (reason: unknown) => void): void;
        off(event: 'unhandledRejection', listener: (reason: unknown) => void): void;
      };
    }
  ).process;
  const collect = (reason: unknown) => {
    errors.push(reason);
  };
  window.addEventListener('error', onError, true);
  window.addEventListener('unhandledrejection', onRejection, true);
  if (host?.versions?.node) host.on('unhandledRejection', collect);
  try {
    await act(async () => {
      if (options.debounceRendering)
        options.debounceRendering = guard(options.debounceRendering);
      if (options.requestAnimationFrame)
        options.requestAnimationFrame = guard(options.requestAnimationFrame);
      await run();
      await afterMicrotasks();
    });
    if (errors.length) throw errors[0];
  } catch (error) {
    throw classifyHostError(error);
  } finally {
    window.removeEventListener('error', onError, true);
    window.removeEventListener('unhandledrejection', onRejection, true);
    if (host?.versions?.node) host.off('unhandledRejection', collect);
    acting = false;
  }
}
