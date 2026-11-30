// Builds the site and copies it into desktop/app for the Windows program (see main.cjs).
//   node prepare.mjs        (from desktop/; npm run dist does it before packing)
import { spawnSync } from 'node:child_process';
import { cpSync, rmSync, existsSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const site = join(here, '..');
const res = spawnSync('npx', ['vite', 'build'], {
  cwd: site,
  stdio: 'inherit',
  shell: process.platform === 'win32',
  env: { ...process.env, NODE_OPTIONS: '--max-old-space-size=2048' },
});
if (res.status !== 0) process.exit(res.status ?? 1);
const out = join(here, 'app');
if (existsSync(out)) rmSync(out, { recursive: true, force: true });
cpSync(join(site, 'dist'), out, { recursive: true });
console.log('copied dist/ to', out);
