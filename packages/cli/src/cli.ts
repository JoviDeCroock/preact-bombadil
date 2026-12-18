import { join } from 'node:path';
import { verifyFailure, writeRegression } from './regression.js';
import { parseArgs } from 'node:util';
import { explore } from './explore.js';

async function main() {
  const { positionals, values } = parseArgs({
    options: {
      'time-limit': { type: 'string', default: '10s' },
      out: { type: 'string', default: '.bombadil' },
      'write-test': { type: 'string' },
      headed: { type: 'boolean', default: false },
      help: { type: 'boolean', short: 'h' }
    },
    allowPositionals: true
  });
  const [command, file] = positionals;
  if (values.help || !command) {
    console.log(
      'Usage: preact-bombadil explore <scenario.tsx> [--time-limit 10s] [--out .bombadil] [--headed] [--write-test path.test.ts]'
    );
    return;
  }
  if (command !== 'explore' || !file || positionals.length !== 2)
    throw new Error('Expected explore <scenario.tsx>. Try --help.');
  const { dir, report } = await explore(file, {
    out: values.out,
    timeLimit: values['time-limit'],
    headed: values.headed
  });
  if (report.failure) {
    process.exitCode = 2;
    const verdict = await verifyFailure(dir, file, report);
    if (!verdict.confirmed) {
      console.error('Browser-only failure. No test written.', verdict.reason);
      return;
    }
    const test = values['write-test'] ?? join(dir, 'regression.ts');
    await writeRegression(file, test, report.environment, verdict.failure);
    console.error(verdict.failure.message);
    console.log(
      `Reduced ${report.failure.steps.length} actions to ${verdict.failure.steps.length}. Wrote ${test}`
    );
  }
}
main().catch(error => {
  console.error(error instanceof Error ? error.message : String(error));
  process.exitCode = 1;
});
