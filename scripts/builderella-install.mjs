import { spawnSync } from 'node:child_process';
import { join } from 'node:path';

const env = { ...process.env };
const modulesDir = env.BELLA_CACHE_PNPM_NODE_MODULES_FIXED;
if (modulesDir) {
  // pnpm records the virtual store's absolute path on Windows.
  env.npm_config_virtual_store_dir = join(modulesDir, '.pnpm');
}

const install = spawnSync('pnpm install --frozen-lockfile', { env, shell: true, stdio: 'inherit' });
if (install.error) throw install.error;
process.exitCode = install.status ?? 1;
