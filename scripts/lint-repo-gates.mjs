#!/usr/bin/env node

// Run the deterministic root `lint:*` gates in parallel through Turbo's
// cross-worktree cache (`~/.nessie/turbo-cache` locally, `TURBO_API` in CI).
//
// Intentionally ignores `TURBO_SCOPE`: on package-only diffs, `TURBO_SCOPE=--affected`
// would filter out the root workspace (`//`) and silently skip root lints.

import { spawnSync } from 'node:child_process';
import { realpathSync } from 'node:fs';
import { homedir } from 'node:os';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { buildTurboCacheEnv } from './with-turbo-cache.mjs';

export const REPO_LINT_TASKS = Object.freeze([
  'lint:verify-billing-protocol',
  'lint:platform-skills',
  'lint:markdown-structure',
  'lint:breakpoints',
  'lint:navigation-surfaces',
  'lint:component-partitions',
  'lint:translations-gate',
  'lint:raw-ui-strings',
  'lint:layers',
  'lint:module-dependencies',
  'lint:admin-layers',
  'lint:admin-first-load',
  'lint:test-globs',
  'lint:admin-test-selection',
  'lint:size-boundaries',
  'lint:local-state-paths',
  'lint:person-stores',
  'lint:no-web-engine',
  'lint:swift-loaders',
  'lint:related-surfaces',
  'lint:mobile-ui',
  'lint:family-ui',
  'lint:native-palettes',
]);

/** Turbo argv for all deterministic root lint gates against the root package `//`. */
export function repoLintTurboArgs(extraArgs = []) {
  return ['run', ...REPO_LINT_TASKS, '--filter=//', ...extraArgs];
}

/**
 * Build the Turbo environment for root lint gates: defaults `TURBO_CACHE_DIR`
 * to `~/.nessie/turbo-cache` outside CI, forwards `TURBO_CONCURRENCY`/`TURBO_API`,
 * and strips `TURBO_SCOPE` so `--affected` cannot drop `//`.
 */
export function buildRepoLintEnv(sourceEnv = process.env, { home = homedir() } = {}) {
  const env = buildTurboCacheEnv(sourceEnv, { home, task: 'lint' });
  for (const key of Object.keys(env)) {
    if (key.toUpperCase() === 'TURBO_SCOPE') {
      delete env[key];
    }
  }
  return env;
}

if (process.argv[1] && import.meta.url === pathToFileURL(realpathSync(process.argv[1])).href) {
  const turbo = fileURLToPath(new URL('../node_modules/turbo/bin/turbo', import.meta.url));
  const result = spawnSync(process.execPath, [turbo, ...repoLintTurboArgs(process.argv.slice(2))], {
    stdio: 'inherit',
    windowsHide: true,
    env: buildRepoLintEnv(process.env),
  });
  if (result.error) {
    console.error(result.error.message);
    process.exit(1);
  }
  process.exit(result.status ?? 1);
}
