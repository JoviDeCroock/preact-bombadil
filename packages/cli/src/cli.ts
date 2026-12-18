import { parseArgs } from 'node:util';
import { explore } from './explore.js';

async function main() {
  const { positionals, values } = parseArgs({
    options: {
      'time-limit': { type: 'string', default: '10s' },
      out: { type: 'string', default: '.bombadil' },
      headed: { type: 'boolean', default: false },
      help: { type: 'boolean', short: 'h' }
    },
    allowPositionals: true
  });
  const [command, file] = positionals;
  if (values.help || !command) {
    console.log(
      'Usage: preact-bombadil explore <scenario.tsx> [--time-limit 10s] [--out .bombadil] [--headed]'
    );
    return;
  }
  if (command !== 'explore' || !file || positionals.length !== 2)
    throw new Error('Expected explore <scenario.tsx>. Try --help.');
  const { report } = await explore(file, {
    out: values.out,
    timeLimit: values['time-limit'],
    headed: values.headed
  });
  if (report.failure) {
    console.error(report.failure.message);
    process.exitCode = 2;
  }
}
main().catch(error => {
  console.error(error instanceof Error ? error.message : String(error));
  process.exitCode = 1;
});
