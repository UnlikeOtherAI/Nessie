#!/usr/bin/env node

// Two-phase local scoped test runner (`pnpm test:changed`).
//
// Phase 1 (cached): builds required upstream `^build` workspace dependencies
//   through `scripts/with-turbo-cache.mjs` (`TURBO_CACHE_DIR` defaulted to
//   `~/.nessie/turbo-cache` outside CI, NO `TURBO_FORCE`).
// Phase 2 (live, uncached): runs affected non-DB/package unit tests,
//   scoped `@nessie/admin` unit tests (`--changed-files` or `--component`),
//   on-request `@nessie/admin` UI/E2E checks (only when `--ui` / `--e2e` is
//   passed), `@nessie/worker` 8 components (`unit-*` DB-free first, then
//   `db-*` strictly before any `@nessie/api` component for shared-Postgres
//   poller safety), and targeted `@nessie/api` components via
//   `node api/scripts/run-api-component.mjs <id>`.
//
// DB safety: fails fast when any `@nessie/worker` `db-*` component or any
// `@nessie/api` component is in scope and `DATABASE_URL` is unset, unless
// `--allow-no-db` is passed.

import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { delimiter, dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

import { ADMIN_COMPONENT_IDS } from './admin-components.mjs';
import { collectChangedFiles, discoverWorkspacePackages, resolveLocalScope } from './local-scope.mjs';
import { buildTurboCacheEnv } from './with-turbo-cache.mjs';

const DEFAULT_REPO_ROOT = resolve(fileURLToPath(new URL('..', import.meta.url)));
const MAX_ADMIN_CHANGED_FILES_ARG_CHARS = 20_000;

const USAGE = [
  'Usage: node scripts/run-local-tests.mjs [options]',
  '',
  'Options:',
  '  --dry-run       Print the two-phase test plan without executing anything',
  '  --json          Emit machine-readable JSON output',
  '  --base=<ref>    Compare HEAD + working tree against merge-base with <ref>',
  '  --files=<a,b>   Use explicit repo-relative paths instead of git diff',
  '  --all           Select all testable packages, 8 worker, 6 admin, and 10 API components',
  '  --allow-no-db   Allow running or planning DB-backed suites without DATABASE_URL',
  '  --ui            Include on-request @nessie/admin test:ui when admin is affected',
  '  --e2e           Include on-request @nessie/admin lint:e2e + typecheck:e2e',
  '  -h, --help      Show this help text',
].join('\n');

export class CliUsageError extends Error {}
export class DatabaseRequiredError extends Error {}

/** Parse CLI flags for `scripts/run-local-tests.mjs`. */
export function parseRunLocalTestsArgs(argv) {
  let dryRun = false;
  let json = false;
  let baseRef;
  let files;
  let all = false;
  let allowNoDb = false;
  let ui = false;
  let e2e = false;
  let help = false;

  for (let i = 0; i < argv.length; i += 1) {
    const token = argv[i];
    if (token === '--dry-run') dryRun = true;
    else if (token === '--json') json = true;
    else if (token === '--all') all = true;
    else if (token === '--allow-no-db') allowNoDb = true;
    else if (token === '--ui') ui = true;
    else if (token === '--e2e') e2e = true;
    else if (token === '--help' || token === '-h') help = true;
    else if (token.startsWith('--base=')) baseRef = token.slice('--base='.length);
    else if (token === '--base') {
      i += 1;
      if (i >= argv.length) throw new CliUsageError('--base requires a git ref');
      baseRef = argv[i];
    } else if (token.startsWith('--files=')) {
      files = [...(files ?? []), ...token.slice('--files='.length).split(',').filter(Boolean)];
    } else if (token === '--files') {
      i += 1;
      if (i >= argv.length) throw new CliUsageError('--files requires a comma-separated file list');
      files = [...(files ?? []), ...argv[i].split(',').filter(Boolean)];
    } else {
      throw new CliUsageError(`Unknown option "${token}"\n\n${USAGE}`);
    }
  }

  return { dryRun, json, baseRef, files, all, allowNoDb, ui, e2e, help };
}

/** Fail fast before starting DB-backed suites when `DATABASE_URL` is unset. */
export function assertDatabaseSafety(scope, { allowNoDb = false } = {}, env = process.env) {
  const hasDb = Boolean(env.DATABASE_URL?.trim());
  if (!scope.requiresDatabase || allowNoDb || hasDb) return;

  const targets = [];
  if (scope.affectedWorkerDbComponents.length > 0) {
    targets.push(`@nessie/worker DB components [${scope.affectedWorkerDbComponents.join(', ')}]`);
  }
  if (scope.affectedApiComponents.length > 0) {
    targets.push(`@nessie/api components [${scope.affectedApiComponents.join(', ')}]`);
  }
  throw new DatabaseRequiredError(
    `DATABASE_URL is required before running ${targets.join(' and ')}; `
    + 'unset, Postgres-backed tests silently report # SKIP with zero database coverage.\n'
    + 'Export DATABASE_URL (for example postgresql://nessie:nessie@127.0.0.1:55432/nessie) '
    + 'or pass --allow-no-db to continue without DB coverage.',
  );
}

/**
 * Build the complete two-phase execution plan (Phase 1 cached `^build`,
 * Phase 2 live uncached test steps in strict worker-before-api order).
 */
export function buildLocalTestPlan(
  options,
  { repoRoot = DEFAULT_REPO_ROOT, env = process.env, workspace, gitRunner } = {},
) {
  const ws = workspace ?? discoverWorkspacePackages(repoRoot);
  const collected = collectChangedFiles({
    repoRoot,
    baseRef: options.baseRef,
    files: options.files,
    gitRunner,
  });
  const scope = resolveLocalScope({
    repoRoot,
    changedFiles: collected.changedFiles,
    baseRef: collected.baseRef,
    baseCommit: collected.baseCommit,
    all: options.all,
    ui: options.ui,
    e2e: options.e2e,
    workspace: ws,
  });

  assertDatabaseSafety(scope, options, env);

  const cacheEnv = buildTurboCacheEnv(env, { task: 'build' });
  const phase1Args = scope.phase1BuildPackages.length > 0
    ? ['scripts/with-turbo-cache.mjs', 'run', 'build', ...scope.phase1BuildPackages.map((name) => `--filter=${name}`)]
    : [];

  const steps = [];

  for (const scriptFile of scope.affectedRootScriptTests) {
    steps.push({
      kind: 'root-script-test',
      id: `script:${scriptFile}`,
      cwd: '.',
      file: scriptFile,
      command: `node --test ${scriptFile}`,
    });
  }

  for (const pkgName of scope.affectedPackages) {
    if (pkgName === '@nessie/admin' || pkgName === '@nessie/worker' || pkgName === '@nessie/api') continue;
    const pkg = ws.byName.get(pkgName);
    if (!pkg?.hasTest) continue;
    steps.push({
      kind: 'package-test',
      id: `pkg:${pkgName}`,
      package: pkgName,
      script: 'test',
      cwd: pkg.dir,
      command: pkg.scripts.test,
    });
  }

  const adminPkg = ws.byName.get('@nessie/admin');
  if (scope.affectedPackages.includes('@nessie/admin') && adminPkg?.hasTest) {
    const changedFilesArg = `--changed-files=${scope.changedFiles.join(',')}`;
    if (options.all) {
      steps.push({
        kind: 'admin-unit-all',
        id: 'admin:unit',
        package: '@nessie/admin',
        components: [...ADMIN_COMPONENT_IDS],
        cwd: adminPkg.dir,
        command: 'node scripts/run-tests.mjs unit "test/**/*.test.ts" "test/**/*.test.tsx"',
      });
    } else if (scope.affectedAdminComponents.length > 0) {
      if (scope.changedFiles.length > 0 && changedFilesArg.length < MAX_ADMIN_CHANGED_FILES_ARG_CHARS) {
        steps.push({
          kind: 'admin-unit-scoped',
          id: 'admin:unit-scoped',
          package: '@nessie/admin',
          cwd: adminPkg.dir,
          changedFiles: scope.changedFiles,
          command: `node scripts/run-tests.mjs unit ${changedFilesArg}`,
        });
      } else if (scope.affectedAdminComponents.length < ADMIN_COMPONENT_IDS.length) {
        const componentCsv = scope.affectedAdminComponents.join(',');
        steps.push({
          kind: 'admin-unit-components',
          id: `admin:components:${componentCsv}`,
          package: '@nessie/admin',
          components: scope.affectedAdminComponents,
          cwd: adminPkg.dir,
          command: `node scripts/run-tests.mjs unit --component=${componentCsv}`,
        });
      } else {
        steps.push({
          kind: 'admin-unit-all',
          id: 'admin:unit',
          package: '@nessie/admin',
          components: [...ADMIN_COMPONENT_IDS],
          cwd: adminPkg.dir,
          command: 'node scripts/run-tests.mjs unit "test/**/*.test.ts" "test/**/*.test.tsx"',
        });
      }
    }
  }
  if (scope.includeAdminUi && adminPkg?.scripts['test:ui']) {
    steps.push({
      kind: 'admin-ui',
      id: 'admin:test:ui',
      package: '@nessie/admin',
      script: 'test:ui',
      cwd: adminPkg.dir,
      command: adminPkg.scripts['test:ui'],
    });
  }

  if (scope.includeAdminE2e && adminPkg) {
    for (const scriptName of ['lint:e2e', 'typecheck:e2e']) {
      if (adminPkg.scripts[scriptName]) {
        steps.push({
          kind: 'admin-e2e',
          id: `admin:${scriptName}`,
          package: '@nessie/admin',
          script: scriptName,
          cwd: adminPkg.dir,
          command: adminPkg.scripts[scriptName],
        });
      }
    }
    if (scope.adminE2eUnitTestFiles.length > 0) {
      const relFiles = scope.adminE2eUnitTestFiles.map((file) => file.slice('admin/'.length));
      steps.push({
        kind: 'admin-e2e-unit',
        id: 'admin:e2e:unit',
        package: '@nessie/admin',
        cwd: adminPkg.dir,
        files: relFiles,
        command: `node --test ${relFiles.join(' ')}`,
      });
    }
  }

  for (const componentId of scope.affectedWorkerUnitComponents) {
    steps.push({
      kind: 'worker-unit-component',
      id: `worker:${componentId}`,
      package: '@nessie/worker',
      component: componentId,
      cwd: '.',
      command: `node worker/scripts/run-worker-component.mjs ${componentId}`,
    });
  }

  // Shared-Postgres poller safety: @nessie/worker DB components must finish before any @nessie/api component starts.
  for (const componentId of scope.affectedWorkerDbComponents) {
    steps.push({
      kind: 'worker-db-component',
      id: `worker:${componentId}`,
      package: '@nessie/worker',
      component: componentId,
      cwd: '.',
      command: `node worker/scripts/run-worker-component.mjs ${componentId}`,
    });
  }

  for (const componentId of scope.affectedApiComponents) {
    steps.push({
      kind: 'api-component',
      id: `api:${componentId}`,
      package: '@nessie/api',
      component: componentId,
      cwd: '.',
      command: `node api/scripts/run-api-component.mjs ${componentId}`,
    });
  }

  return {
    version: 1,
    source: collected.source,
    baseRef: scope.baseRef,
    baseCommit: scope.baseCommit,
    options: {
      dryRun: Boolean(options.dryRun),
      all: Boolean(options.all),
      allowNoDb: Boolean(options.allowNoDb),
      ui: Boolean(options.ui),
      e2e: Boolean(options.e2e),
    },
    changedFiles: scope.changedFiles,
    adminE2eFiles: scope.adminE2eFiles,
    matchedAdminE2eScripts: scope.matchedAdminE2eScripts,
    affectedRootScriptTests: scope.affectedRootScriptTests,
    affectedPackages: scope.affectedPackages,
    affectedWorkerComponents: scope.affectedWorkerComponents,
    affectedWorkerUnitComponents: scope.affectedWorkerUnitComponents,
    affectedWorkerDbComponents: scope.affectedWorkerDbComponents,
    affectedAdminComponents: scope.affectedAdminComponents,
    affectedApiComponents: scope.affectedApiComponents,
    includeAdminUi: scope.includeAdminUi,
    includeAdminE2e: scope.includeAdminE2e,
    requiresDatabase: scope.requiresDatabase,
    databaseConfigured: Boolean(env.DATABASE_URL?.trim()),
    allowNoDb: Boolean(options.allowNoDb),
    phase1: {
      kind: 'turbo-cached-build',
      turboCacheDir: cacheEnv.TURBO_CACHE_DIR ?? null,
      turboForce: false,
      packages: scope.phase1BuildPackages,
      args: phase1Args,
      command: phase1Args.length > 0 ? ['node', ...phase1Args].join(' ') : null,
    },
    phase2: {
      kind: 'live-uncached-tests',
      steps,
    },
  };
}

function spawnAsync(command, args, { cwd, env, shell = false }) {
  return new Promise((resolvePromise, rejectPromise) => {
    const child = spawn(command, args, {
      cwd,
      env,
      shell,
      stdio: 'inherit',
      windowsHide: true,
    });
    child.on('error', rejectPromise);
    child.on('close', (code, signal) => {
      if (code === 0) {
        resolvePromise();
        return;
      }
      rejectPromise(new Error(
        signal ? `Command interrupted by ${signal}` : `Command exited with status ${code ?? 1}`,
      ));
    });
  });
}

function withPackageBinPath(baseEnv, repoRoot, packageDir) {
  const env = { ...baseEnv };
  const pathKey = Object.keys(env).find((key) => key.toLowerCase() === 'path') ?? 'PATH';
  env[pathKey] = [
    resolve(packageDir, 'node_modules/.bin'),
    resolve(repoRoot, 'node_modules/.bin'),
    dirname(process.execPath),
    env[pathKey] ?? '',
  ].join(delimiter);
  return env;
}

function printHumanPlan(plan) {
  console.log(`Scope source: ${plan.source}${plan.baseRef ? ` (merge-base ${plan.baseRef})` : ''}`);
  console.log(`Changed files (${plan.changedFiles.length}): ${plan.changedFiles.join(', ') || '(none)'}`);
  if (plan.adminE2eFiles.length > 0) {
    console.log(
      `Admin E2E files (${plan.adminE2eFiles.length}, `
      + `${plan.includeAdminE2e ? 'on-request checks enabled' : 'excluded; pass --e2e to check'}): `
      + plan.adminE2eFiles.join(', '),
    );
    if (plan.matchedAdminE2eScripts.length > 0) {
      console.log(`Matching @nessie/admin E2E scripts: ${plan.matchedAdminE2eScripts.join(', ')}`);
    }
  }
  console.log(`Phase 1 (cached ^build via ${plan.phase1.turboCacheDir ?? 'remote/explicit cache'}):`);
  console.log(`  ${plan.phase1.command ?? '(none)'}`);
  console.log(`Phase 2 (live uncached tests, ${plan.phase2.steps.length} step(s)):`);
  if (plan.phase2.steps.length === 0) {
    console.log('  (none)');
  } else {
    for (const step of plan.phase2.steps) {
      console.log(`  - [${step.id}] ${step.command}`);
    }
  }
}

/** Execute a two-phase local test plan (or emit dry-run output). */
export async function executeLocalTestPlan(
  plan,
  { repoRoot = DEFAULT_REPO_ROOT, env = process.env, json = false } = {},
) {
  if (plan.options.dryRun) {
    if (json) process.stdout.write(`${JSON.stringify(plan, null, 2)}\n`);
    else printHumanPlan(plan);
    return;
  }

  if (plan.phase2.steps.length === 0) {
    if (json) {
      process.stdout.write(`${JSON.stringify(plan, null, 2)}\n`);
    } else if (plan.adminE2eFiles.length > 0 && !plan.includeAdminE2e && !plan.includeAdminUi) {
      console.log('Only admin/e2e files changed; skipping unit/DB tests. Pass --e2e to run E2E lint/typecheck.');
    } else {
      console.log('No affected test suites in scope; nothing to run.');
    }
    return;
  }

  // Phase 1: Cached prerequisite builds via ~/.nessie/turbo-cache (never TURBO_FORCE).
  if (plan.phase1.packages.length > 0) {
    const needsPrisma = plan.phase1.packages.includes('@nessie/db') && (
      !existsSync(join(repoRoot, 'node_modules/.prisma/client'))
      || plan.changedFiles.some((file) => file.startsWith('api/prisma/'))
    );
    if (needsPrisma) {
      console.log('Phase 1a: Generating Prisma client before building @nessie/db...');
      await spawnAsync('pnpm prisma:generate', [], { cwd: repoRoot, env, shell: true });
    }
    console.log(`Phase 1: Building ${plan.phase1.packages.length} upstream package(s) via Turbo cache...`);
    const phase1Env = buildTurboCacheEnv(env, { task: 'build' });
    delete phase1Env.TURBO_SCOPE;
    await spawnAsync(
      process.execPath,
      plan.phase1.args.map((arg, index) => (index === 0 ? resolve(repoRoot, arg) : arg)),
      { cwd: repoRoot, env: phase1Env, shell: false },
    );
  }

  // Phase 2: Live, uncached execution in strict shared-Postgres order.
  console.log(`Phase 2: Running ${plan.phase2.steps.length} live test step(s)...`);
  for (const step of plan.phase2.steps) {
    console.log(`\n==> [${step.id}] ${step.command}`);
    if (step.kind === 'worker-unit-component' || step.kind === 'worker-db-component') {
      await spawnAsync(
        process.execPath,
        [resolve(repoRoot, 'worker/scripts/run-worker-component.mjs'), step.component],
        { cwd: repoRoot, env, shell: false },
      );
      continue;
    }
    if (step.kind === 'admin-unit-scoped') {
      await spawnAsync(
        process.execPath,
        [resolve(repoRoot, 'admin/scripts/run-tests.mjs'), 'unit', `--changed-files=${step.changedFiles.join(',')}`],
        { cwd: resolve(repoRoot, step.cwd), env, shell: false },
      );
      continue;
    }
    if (step.kind === 'admin-unit-components') {
      await spawnAsync(
        process.execPath,
        [resolve(repoRoot, 'admin/scripts/run-tests.mjs'), 'unit', `--component=${step.components.join(',')}`],
        { cwd: resolve(repoRoot, step.cwd), env, shell: false },
      );
      continue;
    }
    if (step.kind === 'admin-unit-all') {
      await spawnAsync(
        process.execPath,
        [resolve(repoRoot, 'admin/scripts/run-tests.mjs'), 'unit', 'test/**/*.test.ts', 'test/**/*.test.tsx'],
        { cwd: resolve(repoRoot, step.cwd), env, shell: false },
      );
      continue;
    }
    if (step.kind === 'api-component') {
      await spawnAsync(
        process.execPath,
        [resolve(repoRoot, 'api/scripts/run-api-component.mjs'), step.component],
        { cwd: repoRoot, env, shell: false },
      );
      continue;
    }
    if (step.kind === 'root-script-test') {
      await spawnAsync(process.execPath, ['--test', step.file], { cwd: repoRoot, env, shell: false });
      continue;
    }
    if (step.kind === 'admin-e2e-unit') {
      await spawnAsync(
        process.execPath,
        ['--test', ...step.files],
        { cwd: resolve(repoRoot, step.cwd), env, shell: false },
      );
      continue;
    }
    const cwd = resolve(repoRoot, step.cwd);
    await spawnAsync(step.command, [], {
      cwd,
      env: withPackageBinPath(env, repoRoot, cwd),
      shell: true,
    });
  }
}

async function main() {
  const options = parseRunLocalTestsArgs(process.argv.slice(2));
  if (options.help) {
    console.log(USAGE);
    return;
  }
  const plan = buildLocalTestPlan(options);
  await executeLocalTestPlan(plan, { json: options.json });
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  main().catch((error) => {
    console.error(error instanceof Error ? error.message : String(error));
    process.exitCode = error instanceof CliUsageError ? 2 : 1;
  });
}
