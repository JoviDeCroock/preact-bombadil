import { spawn, type ChildProcess } from 'node:child_process';
import { open, readFile } from 'node:fs/promises';

const stop = new AbortController();
export const detached = process.platform !== 'win32';

/** Keep the CLI alive long enough to unlink its temporary Vitest entry point. */
export function handleInterrupts() {
  for (const signal of ['SIGINT', 'SIGTERM'] as const) {
    process.on(signal, () => {
      process.exitCode = signal === 'SIGINT' ? 130 : 143;
      stop.abort(new Error('Interrupted by ' + signal));
    });
  }
}

export async function completion(child: ChildProcess) {
  function kill(signal: NodeJS.Signals) {
    try {
      if (detached && child.pid) process.kill(-child.pid, signal);
      else child.kill(signal);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ESRCH') throw error;
    }
  }
  let force: NodeJS.Timeout | undefined;
  function cancel() {
    kill('SIGTERM');
    force = setTimeout(() => kill('SIGKILL'), 1500);
  }
  stop.signal.addEventListener('abort', cancel);
  if (stop.signal.aborted) cancel();
  try {
    const code = await new Promise<number | null>((resolve, reject) => {
      child.once('error', reject);
      child.once('close', resolve);
    });
    stop.signal.throwIfAborted();
    return code;
  } finally {
    stop.signal.removeEventListener('abort', cancel);
    if (force) {
      clearTimeout(force);
      // The runner may have exited before a worker in its process group.
      if (detached) kill('SIGKILL');
    }
  }
}

/** Keep large browser logs off the terminal while retaining reproduction instructions. */
export async function runLogged(
  args: string[],
  log: string,
  expected = [0],
  env = process.env
) {
  const output = await open(log, 'wx');
  let code;
  try {
    stop.signal.throwIfAborted();
    code = await completion(
      spawn(process.execPath, args, {
        detached,
        env,
        stdio: ['ignore', output.fd, output.fd]
      })
    );
  } finally {
    await output.close();
  }
  if (code === null || !expected.includes(code)) {
    const tail = (await readFile(log, 'utf8')).slice(-3000);
    throw new Error(`Command failed (${code ?? 'interrupted'}). See ${log}\n${tail}`);
  }
  return code;
}
