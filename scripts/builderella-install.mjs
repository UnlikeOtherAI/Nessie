import { spawnSync } from 'node:child_process';
import { mkdirSync, symlinkSync } from 'node:fs';
import { join } from 'node:path';

const env = { ...process.env };
const cache = env.BELLA_CACHE_PNPM_HOISTED_MODULES_FIXED;
if (cache) {
  // Hoisted packages resolve dependencies through a real node_modules ancestor.
  const modulesDir = join(cache, 'node_modules');
  mkdirSync(modulesDir, { recursive: true });
  symlinkSync(modulesDir, 'node_modules', process.platform === 'win32' ? 'junction' : 'dir');
  env.npm_config_virtual_store_dir = join(modulesDir, '.pnpm');
}

const install = spawnSync('pnpm install --frozen-lockfile', { env, shell: true, stdio: 'inherit' });
if (install.error) throw install.error;
process.exitCode = install.status ?? 1;
