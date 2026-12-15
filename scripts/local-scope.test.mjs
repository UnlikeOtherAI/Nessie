import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

import { ADMIN_COMPONENT_IDS } from './admin-components.mjs';
import { API_COMPONENT_IDS } from './api-components.mjs';
import { collectChangedFiles, discoverWorkspacePackages, resolveLocalScope } from './local-scope.mjs';
import { buildLocalTestPlan, parseRunLocalTestsArgs } from './run-local-tests.mjs';
import { buildTurboCacheEnv, defaultTurboCacheDir, withTurboCacheArgs } from './with-turbo-cache.mjs';
import {
  WORKER_COMPONENT_IDS,
  WORKER_DB_COMPONENT_IDS,
  WORKER_UNIT_COMPONENT_IDS,
} from './worker-components.mjs';

const REPO_ROOT = resolve(fileURLToPath(new URL('..', import.meta.url)));
const RUNNER_CLI = resolve(REPO_ROOT, 'scripts/run-local-tests.mjs');
const WORKSPACE = discoverWorkspacePackages(REPO_ROOT);

function cleanEnv(overrides = {}) {
  const env = { ...process.env };
  for (const key of Object.keys(env)) {
    const upper = key.toUpperCase();
    if (['CI', 'DATABASE_URL', 'TURBO_CACHE_DIR', 'TURBO_API', 'TURBO_FORCE', 'TURBO_SCOPE'].includes(upper)) {
      delete env[key];
    }
  }
  return { ...env, ...overrides };
}

test('resolveLocalScope maps single-domain API, coupled API, worker, shared package, admin, and docs', () => {
  const financeOnly = resolveLocalScope({
    repoRoot: REPO_ROOT,
    changedFiles: ['api/src/routes/finance.ts'],
    workspace: WORKSPACE,
  });
  assert.deepEqual(financeOnly.affectedPackages, ['@nessie/api']);
  assert.deepEqual(financeOnly.affectedApiComponents, ['finance']);
  assert.equal(financeOnly.requiresDatabase, true);
  assert.equal(financeOnly.phase1BuildPackages.includes('@nessie/api'), false);
  assert.equal(financeOnly.phase1BuildPackages.includes('@nessie/worker'), true);
  assert.equal(financeOnly.phase1BuildPackages.includes('@nessie/schemas'), true);

  const coupledApi = resolveLocalScope({
    repoRoot: REPO_ROOT,
    changedFiles: ['api/src/routes/agents.ts'],
    workspace: WORKSPACE,
  });
  assert.deepEqual(coupledApi.affectedPackages, ['@nessie/api']);
  assert.deepEqual(coupledApi.affectedApiComponents, ['foundation', 'agents']);

  const workerChange = resolveLocalScope({
    repoRoot: REPO_ROOT,
    changedFiles: ['worker/src/index.ts'],
    workspace: WORKSPACE,
  });
  assert.equal(workerChange.affectedPackages.includes('@nessie/worker'), true);
  assert.equal(workerChange.affectedPackages.includes('@nessie/api'), true);
  assert.deepEqual(workerChange.affectedWorkerComponents, WORKER_COMPONENT_IDS);
  assert.deepEqual(workerChange.affectedWorkerUnitComponents, WORKER_UNIT_COMPONENT_IDS);
  assert.deepEqual(workerChange.affectedWorkerDbComponents, WORKER_DB_COMPONENT_IDS);
  assert.equal(workerChange.requiresDatabase, true);
  assert.deepEqual(workerChange.affectedApiComponents, API_COMPONENT_IDS);
  assert.equal(workerChange.phase1BuildPackages.includes('@nessie/worker'), true);
  assert.equal(workerChange.phase1BuildPackages.includes('@nessie/local-inference-host'), true);

  const schemaChange = resolveLocalScope({
    repoRoot: REPO_ROOT,
    changedFiles: ['packages/schemas/src/finance-cash.ts'],
    workspace: WORKSPACE,
  });
  assert.equal(schemaChange.affectedPackages.includes('@nessie/schemas'), true);
  assert.equal(schemaChange.affectedPackages.includes('@nessie/admin'), true);
  assert.equal(schemaChange.affectedPackages.includes('@nessie/worker'), true);
  assert.equal(schemaChange.affectedPackages.includes('@nessie/api'), true);
  assert.deepEqual(schemaChange.affectedApiComponents, API_COMPONENT_IDS);

  const adminUiSource = resolveLocalScope({
    repoRoot: REPO_ROOT,
    changedFiles: ['admin/src/pages/ChannelsPage.tsx'],
    workspace: WORKSPACE,
  });
  assert.deepEqual(adminUiSource.affectedPackages, ['@nessie/admin']);
  assert.equal(adminUiSource.affectedAdminComponents.includes('conversations-agents'), true);
  assert.deepEqual(adminUiSource.affectedWorkerComponents, []);
  assert.deepEqual(adminUiSource.affectedApiComponents, []);
  assert.equal(adminUiSource.requiresDatabase, false);
  assert.equal(adminUiSource.includeAdminUi, false);
  assert.equal(adminUiSource.includeAdminE2e, false);

  const adminSharedSecretTrigger = resolveLocalScope({
    repoRoot: REPO_ROOT,
    changedFiles: ['admin/src/facades/secrets/reveal.ts'],
    workspace: WORKSPACE,
  });
  assert.deepEqual(adminSharedSecretTrigger.affectedPackages, ['@nessie/admin', '@nessie/api']);
  assert.deepEqual(adminSharedSecretTrigger.affectedApiComponents, ['billing-ops']);
  assert.equal(adminSharedSecretTrigger.requiresDatabase, true);

  const docsOnly = resolveLocalScope({
    repoRoot: REPO_ROOT,
    changedFiles: ['AGENTS.md', 'docs/standards/testing.md', 'docs/standards/build-and-release.md'],
    workspace: WORKSPACE,
  });
  assert.deepEqual(docsOnly.affectedPackages, []);
  assert.deepEqual(docsOnly.affectedWorkerComponents, []);
  assert.deepEqual(docsOnly.affectedAdminComponents, []);
  assert.deepEqual(docsOnly.affectedApiComponents, []);
  assert.deepEqual(docsOnly.phase1BuildPackages, []);
  assert.equal(docsOnly.requiresDatabase, false);
});

test('admin/e2e/** changes stay isolated unless --ui or --e2e is explicitly requested', () => {
  const isolated = resolveLocalScope({
    repoRoot: REPO_ROOT,
    changedFiles: ['admin/e2e/navigation/run.mjs'],
    workspace: WORKSPACE,
  });
  assert.deepEqual(isolated.adminE2eFiles, ['admin/e2e/navigation/run.mjs']);
  assert.deepEqual(isolated.matchedAdminE2eScripts, ['test:e2e:navigation']);
  assert.deepEqual(isolated.affectedPackages, []);
  assert.deepEqual(isolated.affectedApiComponents, []);
  assert.deepEqual(isolated.phase1BuildPackages, []);
  assert.equal(isolated.includeAdminUi, false);
  assert.equal(isolated.includeAdminE2e, false);

  const isolatedPlan = buildLocalTestPlan(
    parseRunLocalTestsArgs(['--files=admin/e2e/navigation/run.mjs', '--dry-run', '--json']),
    { repoRoot: REPO_ROOT, env: cleanEnv(), workspace: WORKSPACE },
  );
  assert.deepEqual(isolatedPlan.phase1.packages, []);
  assert.deepEqual(isolatedPlan.phase2.steps, []);

  const explicitE2e = buildLocalTestPlan(
    parseRunLocalTestsArgs(['--files=admin/e2e/navigation/run.mjs', '--e2e', '--dry-run', '--json']),
    { repoRoot: REPO_ROOT, env: cleanEnv(), workspace: WORKSPACE },
  );
  assert.equal(explicitE2e.includeAdminE2e, true);
  assert.equal(explicitE2e.phase1.packages.includes('@nessie/schemas'), true);
  assert.deepEqual(
    explicitE2e.phase2.steps.map((step) => step.id),
    ['admin:lint:e2e', 'admin:typecheck:e2e'],
  );

  const explicitUi = buildLocalTestPlan(
    parseRunLocalTestsArgs(['--files=admin/src/pages/ChannelsPage.tsx', '--ui', '--dry-run', '--json']),
    { repoRoot: REPO_ROOT, env: cleanEnv(), workspace: WORKSPACE },
  );
  assert.equal(explicitUi.includeAdminUi, true);
  assert.deepEqual(
    explicitUi.phase2.steps.map((step) => step.id),
    ['admin:unit-scoped', 'admin:test:ui'],
  );
});

test('collectChangedFiles gathers committed merge-base changes plus staged, unstaged, and untracked files', (t) => {
  const root = mkdtempSync(join(tmpdir(), 'nessie-local-scope-git-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const git = (...args) => execFileSync('git', args, { cwd: root, encoding: 'utf8' }).trim();

  git('init', '-q', '-b', 'main');
  git('config', 'user.email', 'local-scope@example.invalid');
  git('config', 'user.name', 'Local Scope Fixture');
  writeFileSync(join(root, 'README.md'), 'base\n');
  git('add', '.');
  git('commit', '-qm', 'baseline');
  git('update-ref', 'refs/remotes/origin/main', 'HEAD');

  git('switch', '-qc', 'feat/scoped-test');
  mkdirSync(join(root, 'api/src/routes'), { recursive: true });
  writeFileSync(join(root, 'api/src/routes/finance.ts'), 'export const committed = 1;\n');
  git('add', '.');
  git('commit', '-qm', 'committed finance change');

  git('switch', '-q', 'main');
  writeFileSync(join(root, 'README.md'), 'unrelated main work\n');
  git('add', '.');
  git('commit', '-qm', 'unrelated main commit');
  git('update-ref', 'refs/remotes/origin/main', 'HEAD');

  git('switch', '-q', 'feat/scoped-test');
  mkdirSync(join(root, 'admin/e2e/nav'), { recursive: true });
  writeFileSync(join(root, 'admin/e2e/nav/run.mjs'), 'export {};\n');
  git('add', 'admin/e2e/nav/run.mjs');
  writeFileSync(join(root, 'api/src/routes/finance.ts'), 'export const committed = 2;\n');
  mkdirSync(join(root, 'packages/schemas/src'), { recursive: true });
  writeFileSync(join(root, 'packages/schemas/src/untracked.ts'), 'export const u = 1;\n');

  const collected = collectChangedFiles({ repoRoot: root });
  assert.equal(collected.source, 'git');
  assert.equal(collected.baseRef, 'origin/main');
  assert.deepEqual(collected.changedFiles, [
    'admin/e2e/nav/run.mjs',
    'api/src/routes/finance.ts',
    'packages/schemas/src/untracked.ts',
  ]);

  assert.throws(
    () => collectChangedFiles({ repoRoot: root, baseRef: 'refs/heads/does-not-exist' }),
    /Could not resolve git merge-base/,
  );

  const explicit = collectChangedFiles({
    repoRoot: root,
    files: ['./api\\src\\routes\\finance.ts', 'admin/src/App.tsx', 'api/src/routes/finance.ts'],
  });
  assert.equal(explicit.source, 'explicit-files');
  assert.deepEqual(explicit.changedFiles, ['admin/src/App.tsx', 'api/src/routes/finance.ts']);
});

test('run-local-tests.mjs fails fast when DATABASE_URL is unset for DB suites unless --allow-no-db is passed', () => {
  const apiFail = spawnSync(
    process.execPath,
    [RUNNER_CLI, '--files=api/src/routes/finance.ts', '--dry-run'],
    { cwd: REPO_ROOT, env: cleanEnv(), encoding: 'utf8' },
  );
  assert.equal(apiFail.status, 1);
  assert.match(apiFail.stderr, /DATABASE_URL is required/);
  assert.match(apiFail.stderr, /--allow-no-db/);

  const workerFail = spawnSync(
    process.execPath,
    [RUNNER_CLI, '--files=worker/src/index.ts', '--dry-run'],
    { cwd: REPO_ROOT, env: cleanEnv(), encoding: 'utf8' },
  );
  assert.equal(workerFail.status, 1);
  assert.match(workerFail.stderr, /@nessie\/worker DB components/);

  const allowed = spawnSync(
    process.execPath,
    [RUNNER_CLI, '--files=api/src/routes/finance.ts', '--allow-no-db', '--dry-run', '--json'],
    { cwd: REPO_ROOT, env: cleanEnv(), encoding: 'utf8' },
  );
  assert.equal(allowed.status, 0, allowed.stderr);
  const parsed = JSON.parse(allowed.stdout);
  assert.deepEqual(parsed.affectedApiComponents, ['finance']);
  assert.equal(parsed.allowNoDb, true);
  assert.equal(parsed.databaseConfigured, false);
  assert.equal(parsed.phase1.turboForce, false);
  assert.equal(parsed.phase1.turboCacheDir, join(homedir(), '.nessie', 'turbo-cache'));
  assert.deepEqual(parsed.phase2.steps, [
    {
      kind: 'api-component',
      id: 'api:finance',
      package: '@nessie/api',
      component: 'finance',
      cwd: '.',
      command: 'node api/scripts/run-api-component.mjs finance',
    },
  ]);

  const adminNoDb = spawnSync(
    process.execPath,
    [RUNNER_CLI, '--files=admin/src/pages/ChannelsPage.tsx', '--dry-run', '--json'],
    { cwd: REPO_ROOT, env: cleanEnv(), encoding: 'utf8' },
  );
  assert.equal(adminNoDb.status, 0, adminNoDb.stderr);
  const adminPlan = JSON.parse(adminNoDb.stdout);
  assert.equal(adminPlan.requiresDatabase, false);
  assert.deepEqual(adminPlan.phase2.steps, [
    {
      kind: 'admin-unit-scoped',
      id: 'admin:unit-scoped',
      package: '@nessie/admin',
      cwd: 'admin',
      changedFiles: ['admin/src/pages/ChannelsPage.tsx'],
      command: 'node scripts/run-tests.mjs unit --changed-files=admin/src/pages/ChannelsPage.tsx',
    },
  ]);
});

test('dry-run plan orders non-DB packages, admin, worker unit-* and worker db-* strictly before targeted API components', () => {
  const schemaPlan = buildLocalTestPlan(
    parseRunLocalTestsArgs(['--files=packages/schemas/src/finance-cash.ts', '--dry-run', '--json']),
    {
      repoRoot: REPO_ROOT,
      env: cleanEnv({ DATABASE_URL: 'postgresql://nessie:nessie@127.0.0.1:55432/nessie' }),
      workspace: WORKSPACE,
    },
  );
  assert.equal(schemaPlan.phase1.packages.includes('@nessie/worker'), true);
  assert.equal(schemaPlan.phase1.packages.includes('@nessie/local-inference-host'), true);
  assert.deepEqual(schemaPlan.affectedWorkerComponents, WORKER_COMPONENT_IDS);
  assert.deepEqual(schemaPlan.affectedAdminComponents, ADMIN_COMPONENT_IDS);
  const stepIds = schemaPlan.phase2.steps.map((step) => step.id);
  const adminIndex = stepIds.indexOf('admin:unit-scoped');
  const firstWorkerUnitIndex = schemaPlan.phase2.steps.findIndex((step) => step.kind === 'worker-unit-component');
  const firstWorkerDbIndex = schemaPlan.phase2.steps.findIndex((step) => step.kind === 'worker-db-component');
  const lastWorkerDbIndex = schemaPlan.phase2.steps.findLastIndex((step) => step.kind === 'worker-db-component');
  const firstApiIndex = schemaPlan.phase2.steps.findIndex((step) => step.kind === 'api-component');
  assert.ok(adminIndex !== -1 && adminIndex < firstWorkerUnitIndex);
  assert.ok(firstWorkerUnitIndex !== -1 && firstWorkerUnitIndex < firstWorkerDbIndex);
  assert.ok(lastWorkerDbIndex !== -1 && firstApiIndex > lastWorkerDbIndex);
  assert.deepEqual(
    schemaPlan.phase2.steps.slice(firstApiIndex).map((step) => step.component),
    API_COMPONENT_IDS,
  );
});

test('worker unit-* edits run DB-free without DATABASE_URL, while db-* edits require DB and precede API', () => {
  const unitOnlyScope = resolveLocalScope({
    repoRoot: REPO_ROOT,
    changedFiles: ['worker/test/circuit-breaker.test.ts'],
    workspace: WORKSPACE,
  });
  assert.deepEqual(unitOnlyScope.affectedPackages, ['@nessie/worker']);
  assert.deepEqual(unitOnlyScope.affectedWorkerComponents, ['unit-runtime']);
  assert.deepEqual(unitOnlyScope.affectedWorkerUnitComponents, ['unit-runtime']);
  assert.deepEqual(unitOnlyScope.affectedWorkerDbComponents, []);
  assert.deepEqual(unitOnlyScope.affectedApiComponents, []);
  assert.equal(unitOnlyScope.requiresDatabase, false);
  assert.equal(unitOnlyScope.phase1BuildPackages.includes('@nessie/worker'), true);
  assert.equal(unitOnlyScope.phase1BuildPackages.includes('@nessie/local-inference-host'), true);

  const unitNoDb = spawnSync(
    process.execPath,
    [RUNNER_CLI, '--files=worker/test/circuit-breaker.test.ts', '--dry-run', '--json'],
    { cwd: REPO_ROOT, env: cleanEnv(), encoding: 'utf8' },
  );
  assert.equal(unitNoDb.status, 0, unitNoDb.stderr);
  const unitPlan = JSON.parse(unitNoDb.stdout);
  assert.equal(unitPlan.requiresDatabase, false);
  assert.deepEqual(unitPlan.phase2.steps, [
    {
      kind: 'worker-unit-component',
      id: 'worker:unit-runtime',
      package: '@nessie/worker',
      component: 'unit-runtime',
      cwd: '.',
      command: 'node worker/scripts/run-worker-component.mjs unit-runtime',
    },
  ]);

  const channelsTrigger = resolveLocalScope({
    repoRoot: REPO_ROOT,
    changedFiles: ['admin/src/i18n/locales/en-GB/channels.json'],
    workspace: WORKSPACE,
  });
  assert.equal(channelsTrigger.requiresDatabase, false);
  assert.deepEqual(channelsTrigger.affectedWorkerUnitComponents, ['unit-runtime']);
  assert.deepEqual(channelsTrigger.affectedWorkerDbComponents, []);
  assert.deepEqual(channelsTrigger.affectedAdminComponents, ADMIN_COMPONENT_IDS);

  const dbOnlyFail = spawnSync(
    process.execPath,
    [RUNNER_CLI, '--files=worker/test/db/worker-drain.test.ts', '--dry-run'],
    { cwd: REPO_ROOT, env: cleanEnv(), encoding: 'utf8' },
  );
  assert.equal(dbOnlyFail.status, 1);
  assert.match(dbOnlyFail.stderr, /@nessie\/worker DB components \[db-orchestration\]/);

  const mixedWorkerApiPlan = buildLocalTestPlan(
    parseRunLocalTestsArgs(['--files=worker/src/run/pa-tools/knowledge.ts', '--dry-run', '--json']),
    {
      repoRoot: REPO_ROOT,
      env: cleanEnv({ DATABASE_URL: 'postgresql://nessie:nessie@127.0.0.1:55432/nessie' }),
      workspace: WORKSPACE,
    },
  );
  assert.deepEqual(mixedWorkerApiPlan.affectedWorkerUnitComponents, ['unit-tools']);
  assert.deepEqual(mixedWorkerApiPlan.affectedWorkerDbComponents, [
    'db-orchestration',
    'db-comms',
    'db-knowledge',
    'db-boards',
    'db-workflows',
  ]);
  assert.deepEqual(mixedWorkerApiPlan.affectedApiComponents, API_COMPONENT_IDS);
  assert.deepEqual(
    mixedWorkerApiPlan.phase2.steps.slice(0, 6).map((s) => s.id),
    [
      'worker:unit-tools',
      'worker:db-orchestration',
      'worker:db-comms',
      'worker:db-knowledge',
      'worker:db-boards',
      'worker:db-workflows',
    ],
  );
  assert.equal(mixedWorkerApiPlan.phase2.steps[6].kind, 'api-component');
});

test('fixture-bearing docs/** paths trigger worker and API components, and script aliases resolve runners', () => {
  const servicesScope = resolveLocalScope({
    repoRoot: REPO_ROOT,
    changedFiles: ['docs/plans/2026-11-17-supported-apps/services.json'],
    workspace: WORKSPACE,
  });
  assert.equal(servicesScope.affectedPackages.includes('@nessie/nessie-apps'), true);
  assert.equal(servicesScope.affectedPackages.includes('@nessie/worker'), true);
  assert.deepEqual(servicesScope.affectedWorkerUnitComponents, ['unit-tools']);
  assert.deepEqual(servicesScope.affectedWorkerDbComponents, []);

  const skillScope = resolveLocalScope({
    repoRoot: REPO_ROOT,
    changedFiles: ['docs/platform-skills/browser/SKILL.md'],
    workspace: WORKSPACE,
  });
  assert.deepEqual(skillScope.affectedPackages, ['@nessie/api']);
  assert.deepEqual(skillScope.affectedApiComponents, ['agents']);

  const scriptAliases = resolveLocalScope({
    repoRoot: REPO_ROOT,
    changedFiles: [
      'worker/scripts/run-worker-component.mjs',
      'admin/scripts/run-tests.mjs',
      'scripts/lint-repo-gates.mjs',
    ],
    workspace: WORKSPACE,
  });
  assert.deepEqual(scriptAliases.affectedRootScriptTests, [
    'admin/scripts/run-tests.test.mjs',
    'scripts/lint-repo-gates.test.mjs',
    'scripts/worker-components.test.mjs',
  ]);
});

test('admin test plan falls back from --changed-files to --component when file list exceeds CLI bound, and --all selects full components', () => {
  const paddingFiles = Array.from(
    { length: 450 },
    (_, i) => `docs/unmatched-padding-${String(i).padStart(3, '0')}-${'x'.repeat(20)}.md`,
  );
  const longFiles = ['admin/src/facades/finance-cash/api.ts', ...paddingFiles];
  assert.ok(longFiles.join(',').length > 20_000);

  const componentFallbackPlan = buildLocalTestPlan(
    parseRunLocalTestsArgs(['--dry-run', '--json', `--files=${longFiles.join(',')}`]),
    { repoRoot: REPO_ROOT, env: cleanEnv(), workspace: WORKSPACE },
  );
  assert.equal(componentFallbackPlan.phase2.steps.length, 1);
  assert.equal(componentFallbackPlan.phase2.steps[0].kind, 'admin-unit-components');
  assert.match(componentFallbackPlan.phase2.steps[0].command, /^node scripts\/run-tests\.mjs unit --component=/);
  assert.equal(componentFallbackPlan.phase2.steps[0].components.includes('finance-clients'), true);

  const allPlan = buildLocalTestPlan(
    parseRunLocalTestsArgs(['--all', '--dry-run', '--json']),
    {
      repoRoot: REPO_ROOT,
      env: cleanEnv({ DATABASE_URL: 'postgresql://nessie:nessie@127.0.0.1:55432/nessie' }),
      workspace: WORKSPACE,
    },
  );
  assert.equal(allPlan.phase2.steps.some((step) => step.kind === 'admin-unit-all'), true);
  assert.deepEqual(allPlan.affectedWorkerComponents, WORKER_COMPONENT_IDS);
  assert.deepEqual(allPlan.affectedAdminComponents, ADMIN_COMPONENT_IDS);
  assert.deepEqual(allPlan.affectedApiComponents, API_COMPONENT_IDS);
});

test('with-turbo-cache.mjs defaults TURBO_CACHE_DIR outside CI and never sets TURBO_FORCE', () => {
  const cacheDir = defaultTurboCacheDir('/tmp/nessie-home');
  assert.equal(cacheDir, join('/tmp/nessie-home', '.nessie', 'turbo-cache'));

  const localBuildEnv = buildTurboCacheEnv({}, { home: '/tmp/nessie-home', task: 'build' });
  assert.equal(localBuildEnv.TURBO_CACHE_DIR, cacheDir);
  assert.equal(localBuildEnv.TURBO_CONCURRENCY, '2');
  assert.equal(localBuildEnv.TURBO_FORCE, undefined);

  const ciEnv = buildTurboCacheEnv({ CI: 'true' }, { home: '/tmp/nessie-home', task: 'typecheck' });
  assert.equal(ciEnv.TURBO_CACHE_DIR, undefined);
  assert.equal(ciEnv.TURBO_CONCURRENCY, '2');
  assert.equal(ciEnv.TURBO_FORCE, undefined);

  const customDirEnv = buildTurboCacheEnv(
    { TURBO_CACHE_DIR: '/var/cache/turbo' },
    { home: '/tmp/nessie-home', task: 'lint' },
  );
  assert.equal(customDirEnv.TURBO_CACHE_DIR, '/var/cache/turbo');
  assert.equal(customDirEnv.TURBO_CONCURRENCY, undefined);

  const remoteApiEnv = buildTurboCacheEnv(
    { TURBO_API: 'http://127.0.0.1:41234' },
    { home: '/tmp/nessie-home', task: 'build' },
  );
  assert.equal(remoteApiEnv.TURBO_CACHE_DIR, undefined);

  assert.deepEqual(withTurboCacheArgs(['run', 'lint'], '--affected'), ['run', 'lint', '--affected']);
  assert.deepEqual(withTurboCacheArgs(['typecheck', '--', '--pretty'], '--concurrency=1'), [
    'run', 'typecheck', '--concurrency=1', '--', '--pretty',
  ]);
  assert.throws(() => withTurboCacheArgs([]), /Usage:/);
});

test('admin typecheck configuration isolates e2e and writes worktree-portable relative tsbuildinfo', (t) => {
  const adminTypecheck = JSON.parse(readFileSync(join(REPO_ROOT, 'admin/tsconfig.typecheck.json'), 'utf8'));
  assert.equal(adminTypecheck.compilerOptions?.incremental, true);
  assert.equal(adminTypecheck.compilerOptions?.tsBuildInfoFile, './.artifacts/typecheck.tsbuildinfo');
  assert.deepEqual(adminTypecheck.exclude, ['e2e']);

  const tscBin = join(REPO_ROOT, 'node_modules/typescript/bin/tsc');
  if (!existsSync(tscBin)) return;

  const dir = mkdtempSync(join(tmpdir(), 'nessie-tsbuildinfo-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  mkdirSync(join(dir, 'src'), { recursive: true });
  writeFileSync(join(dir, 'src/index.ts'), 'export const answer: number = 42;\n');
  writeFileSync(
    join(dir, 'tsconfig.typecheck.json'),
    JSON.stringify({
      compilerOptions: {
        strict: true,
        noEmit: true,
        incremental: true,
        tsBuildInfoFile: './.artifacts/typecheck.tsbuildinfo',
      },
      include: ['src/**/*'],
    }),
  );
  const run = spawnSync(process.execPath, [tscBin, '--noEmit', '-p', 'tsconfig.typecheck.json'], {
    cwd: dir,
    encoding: 'utf8',
  });
  assert.equal(run.status, 0, run.stderr || run.stdout);
  const tsbuildinfo = readFileSync(join(dir, '.artifacts/typecheck.tsbuildinfo'), 'utf8');
  assert.equal(tsbuildinfo.includes(dir.replaceAll('\\', '/')), false, 'tsbuildinfo must not contain worktree paths');
  assert.equal(tsbuildinfo.includes(dir), false, 'tsbuildinfo must not contain native worktree paths');
});
