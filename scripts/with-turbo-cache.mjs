#!/usr/bin/env node

// `turbo run <args>` with the cross-worktree local cache directory
// (`~/.nessie/turbo-cache`) defaulted outside CI and `TURBO_SCOPE` appended.
//
// Unlike `scripts/turbo-scoped.mjs` (used for mutable-DB `test` runs), this
// wrapper NEVER sets `TURBO_FORCE`, so build, typecheck, and lint results are
// shared across every worktree on the machine.
//
// Zero relative imports: `scripts/turbo-scoped.test.mjs` copies this file into
// an isolated temp directory alongside a stub Turbo binary.
//
// Usage: node scripts/with-turbo-cache.mjs [run] <task> [turbo args…]

import { spawnSync } from 'node:child_process';
import { realpathSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const COMPILE_TASKS = new Set(['build', 'build:prepared', 'typecheck', 'typecheck:prepared']);

/** Cross-worktree local Turbo cache directory anchored under `homedir()`. */
export function defaultTurboCacheDir(home = homedir()) {
  return join(home, '.nessie', 'turbo-cache');
}

/** Turbo's argv: `run`, caller task/flags, `TURBO_SCOPE` (split on whitespace), then `--` pass-through args. */
export function withTurboCacheArgs(args, scope = '') {
  if (!Array.isArray(args) || args.length === 0) {
    throw new Error('Usage: node scripts/with-turbo-cache.mjs [run] <task> [turbo args…]');
  }
  const restArgs = args[0] === 'run' ? args.slice(1) : args;
  if (restArgs.length === 0) {
    throw new Error('Usage: node scripts/with-turbo-cache.mjs [run] <task> [turbo args…]');
  }
  const scoped = String(scope ?? '').split(/\s+/).filter(Boolean);
  const passThrough = restArgs.indexOf('--');
  const own = passThrough === -1 ? restArgs : restArgs.slice(0, passThrough);
  const rest = passThrough === -1 ? [] : restArgs.slice(passThrough);
  return ['run', ...own, ...scoped, ...rest];
}

/**
 * Resolve the environment for cached Turbo tasks. Defaults `TURBO_CACHE_DIR`
 * to `~/.nessie/turbo-cache` when outside CI and neither `TURBO_CACHE_DIR` nor
 * `TURBO_API` is set. Never sets `TURBO_FORCE`.
 */
export function buildTurboCacheEnv(sourceEnv = process.env, { home = homedir(), task } = {}) {
  const env = { ...sourceEnv };
  if (!env.CI && !env.TURBO_CACHE_DIR?.trim() && !env.TURBO_API?.trim()) {
    env.TURBO_CACHE_DIR = defaultTurboCacheDir(home);
  }
  if (task && COMPILE_TASKS.has(task)) {
    env.TURBO_CONCURRENCY = env.TURBO_CONCURRENCY === '1' ? '1' : '2';
  }
  return env;
}

if (process.argv[1] && import.meta.url === pathToFileURL(realpathSync(process.argv[1])).href) {
  const args = process.argv.slice(2);
  let parsedArgs;
  try {
    parsedArgs = withTurboCacheArgs(args, process.env.TURBO_SCOPE);
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    process.exit(2);
  }
  const task = parsedArgs.slice(1).find((arg) => arg !== '--' && !arg.startsWith('-'));
  // Turbo's JS entry, run by this Node: no shell to re-split arguments and no
  // Windows .cmd shim to spawn.
  const turbo = fileURLToPath(new URL('../node_modules/turbo/bin/turbo', import.meta.url));
  const result = spawnSync(process.execPath, [turbo, ...parsedArgs], {
    stdio: 'inherit',
    windowsHide: true,
    env: buildTurboCacheEnv(process.env, { task }),
  });
  if (result.error) {
    console.error(result.error.message);
    process.exit(1);
  }
  process.exit(result.status ?? 1);
}
