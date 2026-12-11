// scripts/prepack.mjs — runs before `npm pack` / `npm publish`.
// Builds the API and the dashboard, then copies the dashboard into ./web so
// the tarball ships one self-contained package.

import { execFileSync } from 'node:child_process';
import { cpSync, existsSync, rmSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const apiDir = join(dirname(fileURLToPath(import.meta.url)), '..');
const webDir = join(apiDir, '..', 'web');
const run = (cmd, args, cwd) => execFileSync(cmd, args, { cwd, stdio: 'inherit' });

run('pnpm', ['exec', 'tsc'], apiDir);
run('pnpm', ['run', 'build'], webDir);

const built = join(webDir, 'dist', 'client');
if (!existsSync(join(built, '_shell.html'))) {
  console.error(`Dashboard build missing ${join(built, '_shell.html')}. Is SPA mode on?`);
  process.exit(1);
}
rmSync(join(apiDir, 'web'), { recursive: true, force: true });
cpSync(built, join(apiDir, 'web'), { recursive: true });
console.log('[prepack] dashboard copied to apps/api/web');
