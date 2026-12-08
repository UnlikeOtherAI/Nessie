import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

import { API_COMPONENT_IDS } from './api-components.mjs';
import { collectChangedFiles, discoverWorkspacePackages, resolveLocalScope } from './local-scope.mjs';
import { buildLocalTestPlan, parseRunLocalTestsArgs } from './run-local-tests.mjs';
import { buildTurboCacheEnv, defaultTurboCacheDir, withTurboCacheArgs } from './with-turbo-cache.mjs';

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
    ['pkg:@nessie/admin', 'admin:test:ui'],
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
  assert.match(workerFail.stderr, /@nessie\/worker/);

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
  assert.deepEqual(adminPlan.phase2.steps.map((step) => step.id), ['pkg:@nessie/admin']);
});

test('dry-run plan orders non-DB packages, then @nessie/worker, strictly before targeted API components', () => {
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
  const stepIds = schemaPlan.phase2.steps.map((step) => step.id);
  const workerIndex = stepIds.indexOf('pkg:@nessie/worker');
  const adminIndex = stepIds.indexOf('pkg:@nessie/admin');
  const firstApiIndex = schemaPlan.phase2.steps.findIndex((step) => step.kind === 'api-component');
  assert.ok(adminIndex !== -1 && adminIndex < workerIndex);
  assert.ok(workerIndex !== -1 && firstApiIndex > workerIndex);
  assert.deepEqual(
    schemaPlan.phase2.steps.slice(firstApiIndex).map((step) => step.component),
    API_COMPONENT_IDS,
  );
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
