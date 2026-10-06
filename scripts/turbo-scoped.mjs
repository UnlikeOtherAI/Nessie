#!/usr/bin/env node

// `turbo run <args>` with the CI scope from TURBO_SCOPE added as arguments.
//
// The root lint, typecheck, build and test scripts used to end in
// `turbo run <task> $TURBO_SCOPE`. pnpm runs package scripts through cmd.exe on
// Windows, which does not expand `$TURBO_SCOPE`, so Turbo received the literal
// text as a second task name and every one of those scripts failed there —
// including the Windows edge build's lint gate (#912). Reading the variable
// here makes an unset, empty or set scope mean the same on every platform.
//
// TURBO_SCOPE is whitespace-separated Turbo arguments, split the way an
// unquoted shell expansion would split them: scripts/ci-scope.mjs emits
// `--affected` or nothing, and the tagged release preflight passes
// `--concurrency=2`.
//
// Usage (from a root package script): node scripts/turbo-scoped.mjs <task> [turbo args…]

import { spawnSync } from 'node:child_process';
import { realpathSync } from 'node:fs';
import { fileURLToPath, pathToFileURL } from 'node:url';

/** Turbo's argv: the caller's arguments, then the scope, ahead of any `--` pass-through. */
export function turboArgs(args, scope = '') {
  const scoped = scope.split(/\s+/).filter(Boolean);
  const passThrough = args.indexOf('--');
  const own = passThrough === -1 ? args : args.slice(0, passThrough);
  const rest = passThrough === -1 ? [] : args.slice(passThrough);
  return ['run', ...own, ...scoped, ...rest];
}

if (process.argv[1] && import.meta.url === pathToFileURL(realpathSync(process.argv[1])).href) {
  const args = process.argv.slice(2);
  if (!args.length) {
    console.error('Usage: node scripts/turbo-scoped.mjs <task> [turbo args…]');
    process.exit(2);
  }
  // Turbo's JS entry, run by this Node: no shell to re-split arguments and no
  // Windows .cmd shim to spawn.
  const turbo = fileURLToPath(new URL('../node_modules/turbo/bin/turbo', import.meta.url));
  const result = spawnSync(process.execPath, [turbo, ...turboArgs(args, process.env.TURBO_SCOPE)], {
    stdio: 'inherit',
    windowsHide: true,
    // Compile tasks also stay bounded outside CI; tests and runtime processes retain their own policy.
    env: ['build', 'build:prepared', 'typecheck', 'typecheck:prepared'].includes(args[0])
      ? { ...process.env, TURBO_CONCURRENCY: process.env.TURBO_CONCURRENCY === '1' ? '1' : '2' }
      // A test pass is replayed only in CI, where the database is new every run.
      : args[0] === 'test' && !process.env.CI ? { ...process.env, TURBO_FORCE: 'true' }
      : process.env,
  });
  if (result.error) {
    console.error(result.error.message);
    process.exit(1);
  }
  process.exit(result.status ?? 1);
}
