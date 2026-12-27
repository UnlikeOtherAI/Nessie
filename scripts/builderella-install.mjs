import { spawnSync } from 'node:child_process';
import { join } from 'node:path';

const env = { ...process.env };
if (env.BELLA_PNPM_MODULES_DIR) {
  // pnpm records the virtual store's absolute path on Windows.
  env.npm_config_virtual_store_dir = join(env.BELLA_PNPM_MODULES_DIR, '.pnpm');
}

const install = spawnSync('pnpm install --frozen-lockfile', { env, shell: true, stdio: 'inherit' });
if (install.error) throw install.error;
process.exitCode = install.status ?? 1;
