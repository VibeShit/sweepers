// Bundles src/client into public/app.js. Run by wrangler's custom build step (see wrangler.jsonc).
import { build } from 'esbuild';

await build({
  entryPoints: ['src/client/main.ts'],
  bundle: true,
  format: 'esm',
  target: 'es2022',
  outfile: 'public/app.js',
  sourcemap: true,
  minify: process.argv.includes('--minify'),
  logLevel: 'warning',
});
