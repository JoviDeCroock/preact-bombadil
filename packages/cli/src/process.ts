import { spawn } from 'node:child_process';
import { open, readFile } from 'node:fs/promises';

/** Keep large browser logs off the terminal while retaining reproduction instructions. */
export async function runLogged(args: string[], log: string, expected = [0]) {
  const output = await open(log, 'wx');
  let code;
  try {
    code = await new Promise<number | null>((resolve, reject) => {
      const child = spawn(process.execPath, args, {
        stdio: ['ignore', output.fd, output.fd]
      });
      child.once('error', reject);
      child.once('close', resolve);
    });
  } finally {
    await output.close();
  }
  if (code === null || !expected.includes(code)) {
    const tail = (await readFile(log, 'utf8')).slice(-3000);
    throw new Error(`Command failed (${code ?? 'interrupted'}). See ${log}\n${tail}`);
  }
  return code;
}
