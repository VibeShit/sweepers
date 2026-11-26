// Bundles scripts/sim.ts with esbuild and runs it in Node.
import { build } from 'esbuild';
import { spawnSync } from 'node:child_process';

await build({ entryPoints: ['scripts/sim.ts'], bundle: true, platform: 'node', format: 'esm', outfile: '.wrangler/sim.mjs', logLevel: 'warning' });
const r = spawnSync(process.execPath, ['.wrangler/sim.mjs', ...process.argv.slice(2)], { stdio: 'inherit' });
process.exit(r.status ?? 1);
