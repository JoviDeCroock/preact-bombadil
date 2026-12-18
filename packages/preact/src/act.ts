import { options } from 'preact';
import { act } from 'preact/test-utils';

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
  window.addEventListener('error', onError, true);
  try {
    await act(async () => {
      if (options.debounceRendering)
        options.debounceRendering = guard(options.debounceRendering);
      if (options.requestAnimationFrame)
        options.requestAnimationFrame = guard(options.requestAnimationFrame);
      await run();
    });
    if (errors.length) throw errors[0];
  } finally {
    window.removeEventListener('error', onError, true);
    acting = false;
  }
}
