import { strict as assert } from 'node:assert';
import test from 'node:test';
import { readFileSync } from 'node:fs';

import { API_COMPONENT_IDS } from './api-components.mjs';
import { ADMIN_COMPONENT_IDS } from './admin-components.mjs';
import {
  WORKER_COMPONENT_IDS,
  WORKER_DB_COMPONENT_IDS,
  WORKER_UNIT_COMPONENT_IDS,
} from './worker-components.mjs';
import {
  adminE2eRequested,
  affectedAdminComponentsForFiles,
  affectedApiComponentsForFiles,
  affectedWorkerComponentsForFiles,
  isAdminE2eInput,
  isDocs,
  isDocsFixture,
  isImageInput,
  isPrCiRun,
  isUpgradeInput,
  isWindowsNative,
  prBuildScopeForFiles,
  prTypecheckScopeForFiles,
  scopesForFiles,
  verifiedBase,
  verifiedForgejoBase,
} from './ci-scope.mjs';
import { resolveActionsHost, resolveForgejoMainBase } from './ci-baseline.mjs';
import { filterNativeInputs, nativeLockfileChanged } from './native-build-inputs.mjs';
import { packageScopeForFiles } from './ci-package-scope.mjs';

test('the source licence is an input to the public website image only', () => {
  assert.equal(isImageInput('web', 'LICENSE'), true);
  for (const image of ['app', 'admin']) assert.equal(isImageInput(image, 'LICENSE'), false);
});

test('Dictation app artwork selects desktop verification without server images', () => {
  for (const file of ['assets/dictation/icon.png', 'assets/dictation/icon.ico', 'assets/dictation/icon.icns']) {
    assert.equal(isWindowsNative(file), true, file);
    for (const image of ['admin', 'app', 'web']) assert.equal(isImageInput(image, file), false, image);
  }
});

test('dictation wire contract reaches its browser image and both TypeScript consumers', () => {
  const path = 'native/dictation/contract.ts';
  assert.equal(isImageInput('admin', path), true);
  assert.equal(isImageInput('app', path), false);
  assert.equal(isImageInput('web', path), false);
  const selected = packageScopeForFiles([path], (file) => readFileSync(file, 'utf8'));
  assert.match(selected, /--filter=\.\.\.@nessie\/admin/u);
  assert.match(selected, /--filter=\.\.\.@nessie\/mobile/u);
  assert.match(selected, /--filter=\.\.\.@nessie\/dictation-mobile/u);
  assert.equal(scopesForFiles([path]).code, true);
});

test('shared dictation catalogues select mobile checks in a mixed Turbo configuration diff', () => {
  for (const path of ['native/dictation/catalog.json', 'native/dictation/ui/strings.json',
    'native/dictation/ui/mobile-strings.json']) {
    const selected = packageScopeForFiles(['turbo.json', path], (file) => readFileSync(file, 'utf8'));
    assert.equal(selected, '--filter=...@nessie/dictation-mobile --filter=...@nessie/mobile', path);
    assert.equal(scopesForFiles([path]).code, true, path);
    for (const image of ['app', 'admin', 'web']) assert.equal(isImageInput(image, path), false, path);
  }
});

test('standalone dictation follows its external mobile inputs without selecting unrelated mobile views', () => {
  const read = (file) => readFileSync(file, 'utf8');
  for (const path of ['mobile/dictation-entry.tsx', 'mobile/src/components/NativeDictation.tsx',
    'mobile/src/lib/local-dictation.ts', 'mobile/src/lib/dictation-capture.ts', 'mobile/src/i18n/native.tsx',
    'mobile/src/i18n/locales/cs/native.json', 'mobile/modules/nessie-dictation/index.ts',
    'mobile/plugins/with-ios-pod-deployment-target.js', 'mobile/plugins/ios-deployment-target.js',
    'mobile/metro-dictation.js', 'mobile/plugins/with-dictation-keyboard.js',
    'mobile/plugins/with-android-release-signing.js']) {
    assert.equal(packageScopeForFiles(['turbo.json', path], read),
      '--filter=...@nessie/dictation-mobile --filter=...@nessie/mobile', path);
  }
  assert.equal(packageScopeForFiles(['turbo.json', 'mobile/src/components/ConnectionScreen.tsx'], read),
    '--filter=...@nessie/mobile');
});

test('Turbo configuration alone selects no CI checks, at any workspace depth', () => {
  for (const file of ['turbo.json', 'turbo.jsonc', 'admin/turbo.json',
    'packages/runtime/turbo.json', 'executor/turbo.jsonc', 'desktop/turbo.json']) {
    for (const [key, enabled] of Object.entries(scopesForFiles([file]))) {
      assert.equal(enabled, false, `${file}: ${key}`);
    }
  }
  assert.deepEqual(scopesForFiles(['turbo.json', 'packages/runtime/turbo.json', 'admin/src/App.tsx']),
    scopesForFiles(['admin/src/App.tsx']));
});

test('explicit package scope includes changed packages and their dependents only', () => {
  const manifests = { 'pnpm-workspace.yaml': 'packages:\n  - "admin"\n  - "packages/*"\n',
    'admin/package.json': '{"name":"@nessie/admin"}',
    'admin/test/fixture/package.json': '{"name":"fixture"}',
    'packages/runtime/package.json': '{"name":"@nessie/runtime"}' };
  const read = file => manifests[file] ?? null;
  assert.equal(packageScopeForFiles(['admin/src/App.tsx', 'admin/src/other.ts'], read),
    '--filter=...@nessie/admin');
  assert.equal(packageScopeForFiles(['packages/runtime/src/index.ts', 'admin/src/App.tsx'], read),
    '--filter=...@nessie/admin --filter=...@nessie/runtime');
  assert.equal(packageScopeForFiles(['scripts/ci-scope.mjs'], read), '--filter=!*');
  assert.equal(packageScopeForFiles(['admin/test/fixture/index.ts'], read), '--filter=...@nessie/admin');
  assert.equal(packageScopeForFiles(['api/prisma/schema.prisma'], read), '--filter=*');
  assert.equal(packageScopeForFiles(['api/prisma/migrations/example/migration.sql'], read), '--filter=*');
});

test('Windows-native scope includes every shipped Windows source tree', () => {
  for (const file of [
    'desktop/src-tauri/src/lib.rs',
    'executor/service-windows/src/main.rs',
    'executor/packaging/windows/nessie-executor.wxs',
    'executor/guest/kernel/PIN',
    'executor/packages/executor-console/main.js',
    'executor/packages/support/src/url-safety.ts',
  ]) {
    assert.equal(isWindowsNative(file), true, file);
  }
});

test('Windows-native scope leaves unrelated product code to its own checks', () => {
  for (const file of [
    'admin/src/App.tsx',
    'api/src/routes/projects.ts',
    'packages/runtime/src/index.ts',
    'packages/schemas/src/index.ts',
    'packages/runtime/test/budget.test.ts',
    'executor/menubar-macos/Sources/App/main.swift',
    'executor/packaging/macos/build-dmg.mjs',
    'desktop/src-tauri/tauri.macos.conf.json',
    'desktop/src-tauri/PrivacyInfo.xcprivacy',
    'assets/logo/nessie-mark.svg',
    'docs/running-the-apps/windows-desktop.md',
  ]) {
    assert.equal(isWindowsNative(file), false, file);
  }
});

test('Apple privacy packaging changes do not build or release other desktop platforms', () => {
  const files = ['desktop/src-tauri/tauri.macos.conf.json', 'desktop/src-tauri/PrivacyInfo.xcprivacy'];
  const scope = scopesForFiles(files);
  assert.equal(scope.desktop, false);
  assert.equal(scope.windows_native, false);
  for (const platform of ['linux', 'windows']) {
    assert.deepEqual(filterNativeInputs(files, () => null, () => null, platform, true), []);
  }
  assert.equal(scopesForFiles(['desktop/src-tauri/tauri.conf.json']).windows_native, true);
});

test('Windows signing recipes trigger Windows verification without unrelated native or image builds', () => {
  for (const file of ['scripts/prepare-windows-signing.ps1', 'scripts/sign-windows-artifact.ps1']) {
    const scope = scopesForFiles([file]);
    assert.equal(scope.windows_native, true);
    for (const key of ['desktop', 'image_app', 'image_admin', 'image_web']) assert.equal(scope[key], false, key);
  }
});

test('admin source runs its own tests and image without server suites', () => {
  const scope = scopesForFiles(['admin/src/pages/Home.tsx']);
  assert.equal(scope.test_admin_unit, true);
  assert.equal(scope.test_other, false);
  assert.equal(scope.test_api, false);
  assert.equal(scope.test_worker, false);
  assert.equal(scope.test_worker_unit, false);
  assert.equal(scope.smoke, false);
  assert.equal(scope.upgrade, false);
  assert.equal(scope.image_admin, true);
  assert.equal(scope.image_app, false);
  assert.equal(scope.image_web, false);

  const rendererScope = scopesForFiles(['admin/src/components/features/comms/newsletter/email/layouts.ts']);
  assert.equal(rendererScope.test_admin_unit, true);
  assert.equal(rendererScope.test_other, true);

  const localeCommonScope = scopesForFiles(['admin/src/i18n/locales/en-GB/common.json']);
  assert.equal(localeCommonScope.test_admin_unit, true);
  assert.equal(localeCommonScope.test_other, true);

  const adminScriptScope = scopesForFiles(['admin/scripts/run-tests.mjs']);
  assert.equal(adminScriptScope.test_admin_unit, true);
  assert.equal(adminScriptScope.test_other, true);
});

test('shared package changes run only their real dependent test groups and images', () => {
  const runtimeScope = scopesForFiles(['packages/runtime/src/index.ts']);
  for (const key of ['test_api', 'test_worker', 'test_worker_unit',
    'test_admin_unit', 'test_team_admin_unit', 'test_other', 'smoke', 'image_app', 'image_admin']) {
    assert.equal(runtimeScope[key], true, `runtime: ${key}`);
  }
  assert.equal(runtimeScope.image_web, false, 'web does not depend on @nessie/runtime');
  assert.equal(runtimeScope.test_team_admin_db, false, 'team-admin DB suite runs on team-admin/prisma changes only');

  const schemasScope = scopesForFiles(['packages/schemas/src/index.ts']);
  for (const key of ['image_app', 'image_admin', 'image_web', 'test_api', 'test_admin_unit']) {
    assert.equal(schemasScope[key], true, `schemas: ${key}`);
  }

  // Isolated leaf package: packages/screen-bar belongs to admin & mobile only, never server/executors/web.
  const screenBarScope = scopesForFiles(['packages/screen-bar/src/index.ts']);
  assert.equal(screenBarScope.image_admin, true);
  assert.equal(screenBarScope.test_admin_unit, true);
  for (const key of ['image_app', 'image_web', 'test_executors', 'smoke', 'test_team_admin_db']) {
    assert.equal(screenBarScope[key], false, `screen-bar: ${key}`);
  }
});

test('PR CI build and typecheck scopes skip untouched peripheral targets and duplicate tsc passes', () => {
  assert.equal(isPrCiRun({ GITHUB_REF: 'refs/heads/queue/main', GITHUB_EVENT_NAME: 'push' }), true);
  assert.equal(isPrCiRun({ GITHUB_REF: 'refs/heads/queue/lane-2', GITHUB_EVENT_NAME: 'push' }), true);
  assert.equal(isPrCiRun({ GITHUB_REF: 'refs/heads/main', GITHUB_EVENT_NAME: 'push' }), false);
  assert.equal(isPrCiRun({ GITHUB_REF: 'refs/heads/main', GITHUB_EVENT_NAME: 'schedule' }), false);

  const apiFiles = ['api/src/routes/projects.ts'];
  const apiScope = scopesForFiles(apiFiles);
  const buildFilter = prBuildScopeForFiles(apiFiles, false, '--affected');
  assert.match(buildFilter, /--filter=!@nessie\/web/);
  assert.match(buildFilter, /--filter=!@nessie\/admin/);
  assert.match(buildFilter, /--filter=!@nessie\/executor/);
  assert.equal(prTypecheckScopeForFiles(apiFiles, false, apiScope), '--filter=@nessie/api');

  const adminFiles = ['admin/src/pages/Home.tsx'];
  const adminScope = scopesForFiles(adminFiles);
  const adminBuildFilter = prBuildScopeForFiles(adminFiles, false, '--affected');
  assert.doesNotMatch(adminBuildFilter, /--filter=!@nessie\/admin/);
  assert.match(adminBuildFilter, /--filter=!@nessie\/web/);
  assert.equal(prTypecheckScopeForFiles(adminFiles, false, adminScope), '--filter=@nessie/admin');
});

test('API and worker changes keep their dependent test paths', () => {
  const api = scopesForFiles(['api/src/index.ts']);
  assert.equal(api.test_api, true);
  assert.equal(api.test_worker, false);
  assert.equal(api.test_worker_unit, false);
  assert.equal(api.smoke, true);
  assert.equal(api.upgrade, true);
  const worker = scopesForFiles(['worker/src/index.ts']);
  assert.equal(worker.test_api, true); // API depends on @nessie/worker.
  assert.equal(worker.test_worker, true);
  assert.equal(worker.test_worker_unit, true);
  assert.equal(worker.smoke, true);
  const schema = scopesForFiles(['api/prisma/schema.prisma']);
  assert.equal(schema.test_worker, false);
  assert.equal(schema.test_worker_unit, false);
  assert.equal(schema.test_admin_unit, true);
  assert.equal(schema.test_other, true);
  assert.equal(schema.image_admin, true);
  assert.deepEqual(affectedWorkerComponentsForFiles(['api/prisma/schema.prisma']), WORKER_DB_COMPONENT_IDS);
});

test('worker and admin component scoping isolates unit and local db edits and includes admin consumers', () => {
  const workerUnit = scopesForFiles(['worker/src/evaluation/tool-groups/scoring.ts']);
  assert.equal(workerUnit.test_worker, true);
  assert.equal(workerUnit.test_worker_unit, true);
  assert.equal(workerUnit.test_admin_unit, false);
  assert.deepEqual(affectedWorkerComponentsForFiles(['worker/src/evaluation/tool-groups/scoring.ts']), ['unit-tools']);

  const workerDb = scopesForFiles(['worker/test/db/board-issue-triage.test.ts']);
  assert.equal(workerDb.test_worker, false);
  assert.equal(workerDb.test_worker_unit, false);
  assert.deepEqual(affectedWorkerComponentsForFiles(['worker/test/db/board-issue-triage.test.ts']), ['db-boards']);

  const adminSingle = scopesForFiles(['admin/src/facades/finance-cash/api.ts']);
  assert.equal(adminSingle.test_admin_unit, true);
  assert.equal(adminSingle.test_other, false);
  assert.deepEqual(affectedAdminComponentsForFiles(['admin/src/facades/finance-cash/api.ts']), ['shell-nav', 'finance-clients']);
  assert.deepEqual(affectedAdminComponentsForFiles(['admin/src/facades/finance-cash/api.ts'], true), ADMIN_COMPONENT_IDS);
  assert.deepEqual(affectedWorkerComponentsForFiles(['worker/src/evaluation/tool-groups/scoring.ts'], true), WORKER_COMPONENT_IDS);
  assert.deepEqual(WORKER_UNIT_COMPONENT_IDS, ['unit-runtime', 'unit-tools']);
});

test('workspace manifests affect each image install; docs affect none', () => {
  for (const name of ['app', 'admin', 'web']) {
    assert.equal(isImageInput(name, 'mobile/package.json'), true, name);
  }
  const docs = scopesForFiles(['docs/standards/testing.md']);
  assert.equal(docs.code, false);
  assert.equal(docs.test_api, false);
  assert.equal(docs.test_worker, false);
  assert.equal(docs.test_worker_unit, false);
  assert.equal(docs.test_admin_unit, false);
  assert.equal(docs.test_other, false);
  assert.equal(docs.image_app, false);
});

test('root and nightly full runs retain every check except on-request admin E2E', () => {
  const scope = scopesForFiles(['scripts/ci-scope.mjs'], true);
  for (const [key, enabled] of Object.entries(scope)) {
    assert.equal(enabled, key !== 'admin_e2e', key);
  }
  const withAdminE2e = scopesForFiles(['scripts/ci-scope.mjs'], true, undefined, { adminE2e: true });
  assert.equal(withAdminE2e.admin_e2e, true);
});

test('adding a Turbo test task does not compile unrelated native installers', () => {
  const files = ['turbo.json', 'worker/package.json',
    'worker/src/run/loop-budget.ts', 'packages/runtime/test/budget.test.ts',
    'mobile/modules/nessie-voice-call/ios/VoiceCallSession.swift', 'AGENTS.md'];
  const nativeFiles = filterNativeInputs(files, () => '{}', () => '{"tasks":{"test:budget":{}}}');
  const scope = scopesForFiles(files, false, { desktop: nativeFiles, windows_native: nativeFiles });
  assert.equal(scope.code, true);
  assert.equal(scope.test_worker, true);
  assert.equal(scope.desktop, false);
  assert.equal(scope.windows_native, false);
});

test('CI scope scripts run their regression checks without product compilers', () => {
  const nonApiScope = scopesForFiles(['scripts/deploy-gate.mjs', 'scripts/ci-scope.test.mjs', '.github/workflows/ci.yml']);
  assert.equal(nonApiScope.test_other, true);
  for (const key of ['code', 'admin_e2e', 'test_api', 'test_worker', 'test_worker_unit',
    'test_admin_unit', 'test_executors', 'smoke', 'upgrade', 'desktop', 'windows_native',
    'image_app', 'image_admin', 'image_web']) {
    assert.equal(nonApiScope[key], false, key);
  }

  // CI orchestration scripts trigger API + worker unit verification without builds, smoke, or native installers.
  const apiOrchScope = scopesForFiles(['scripts/ci-scope.mjs', 'scripts/ci-tests.mjs', '.github/workflows/ci.yml']);
  assert.equal(apiOrchScope.test_api, true);
  assert.equal(apiOrchScope.test_worker, true);
  assert.equal(apiOrchScope.test_worker_unit, true);
  assert.equal(apiOrchScope.test_other, true);
  assert.deepEqual(affectedApiComponentsForFiles(['scripts/ci-scope.mjs']), API_COMPONENT_IDS);
  assert.deepEqual(affectedWorkerComponentsForFiles(['scripts/ci-scope.mjs']), WORKER_COMPONENT_IDS);
  for (const key of ['code', 'admin_e2e', 'test_admin_unit', 'test_executors', 'smoke', 'upgrade',
    'desktop', 'windows_native', 'image_app', 'image_admin', 'image_web']) {
    assert.equal(apiOrchScope[key], false, key);
  }
});

test('native build recipes and dependencies keep their component gates', () => {
  for (const file of ['.github/workflows/desktop-ci.yml', 'pnpm-lock.yaml',
    '.github/actions/install-dependencies/action.yml']) {
    const scope = scopesForFiles([file]);
    assert.equal(scope.desktop, true, file);
    assert.equal(scope.windows_native, true, file);
  }
  const docs = scopesForFiles(['desktop/README.md', 'executor/README.md']);
  assert.equal(docs.desktop, false);
  assert.equal(docs.windows_native, false);
});

test('a server-only lockfile version addition does not build native installers', () => {
  const before = `lockfileVersion: '9.0'\n\nimporters:\n\n  desktop:\n    dependencies:\n      tauri:\n        specifier: ^2.0.0\n        version: 2.0.0\n\n  api:\n    dependencies:\n      cron-parser:\n        specifier: ^5.5.0\n        version: 5.5.0\n\npackages:\n\n  cron-parser@5.5.0:\n    resolution: old\n\nsnapshots:\n\n  cron-parser@5.5.0:\n    dependencies:\n      luxon: 3.7.2\n`;
  const after = before.replace('version: 5.5.0', 'version: 5.10.2')
    .replace('  cron-parser@5.5.0:\n    resolution: old',
      '  cron-parser@5.10.2:\n    resolution: new\n\n  cron-parser@5.5.0:\n    resolution: old')
    .replace('  cron-parser@5.5.0:\n    dependencies:',
      '  cron-parser@5.10.2:\n    dependencies:\n      luxon: 3.7.2\n\n  cron-parser@5.5.0:\n    dependencies:');
  assert.equal(nativeLockfileChanged(before, after), false);
  const scope = scopesForFiles(['pnpm-lock.yaml', 'worker/package.json'], false,
    { desktop: ['worker/package.json'], windows_native: ['worker/package.json'] });
  assert.equal(scope.desktop, false);
  assert.equal(scope.windows_native, false);
  assert.equal(scope.image_app, true);
  assert.equal(nativeLockfileChanged(before, after.replace('version: 2.0.0', 'version: 2.1.0')), true);
  assert.equal(nativeLockfileChanged(before, after.replace('resolution: old', 'resolution: changed')), false);
  assert.equal(nativeLockfileChanged(before, after.replace('lockfileVersion: \'9.0\'', 'lockfileVersion: \'10.0\'')), true);
  assert.equal(nativeLockfileChanged(before, after.replace('  cron-parser@5.5.0:\n    resolution: old\n', '')), false);
});

test('component build inputs select their own image instead of every component', () => {
  const scope = scopesForFiles(['infrastructure/docker/Dockerfile.admin', 'scripts/dev-ports.mjs']);
  assert.equal(scope.image_admin, true);
  for (const key of ['image_app', 'image_web', 'desktop', 'windows_native', 'smoke']) {
    assert.equal(scope[key], false, key);
  }
});

test('pinned T3 contract producer inputs reach every dependent image', () => {
  for (const file of ['executor/LICENSE', 'executor/packages/t3-session-source/build.mjs',
    'executor/packaging/session-engine/source.mjs', 'executor/packaging/session-engine/source-lock.json',
    'executor/packaging/session-engine/snapshot.mjs', 'executor/packaging/session-engine/resolver.mjs',
    'executor/packaging/session-engine/library.mjs', 'executor/packaging/session-engine/library-inputs.json',
    'executor/packaging/session-engine/core/Engine.ts', 'executor/packaging/session-engine/pnpm-lock.yaml',
    'executor/src/t3-session/requests/validate.ts',
    'executor/patches/t3-session/requests/boundary-patches.json']) {
    const scope = scopesForFiles([file]);
    for (const image of ['image_app', 'image_admin', 'image_web']) assert.equal(scope[image], true, `${file}: ${image}`);
  }
});

test('partial browser image contexts carry the shared session producer preparation closure', () => {
  const { authoredInputs, clientAuthoredInputs } = JSON.parse(readFileSync(
    new URL('../executor/packaging/session-engine/library-inputs.json', import.meta.url), 'utf8'));
  for (const image of ['admin', 'web']) {
    const dockerfile = readFileSync(new URL(`../infrastructure/docker/Dockerfile.${image}`, import.meta.url), 'utf8');
    const copiedSources = [...dockerfile.matchAll(/^COPY (\S+) \S+$/gm)].map(match => match[1]);
    for (const input of [...authoredInputs, ...clientAuthoredInputs]) {
      const path = `executor/${input}`;
      assert.ok(copiedSources.some(source => path === source || path.startsWith(source.endsWith('/') ? source : `${source}/`)),
        `${image}: declared producer input ${path} is missing from its Docker context`);
    }
    for (const copy of [
      'COPY executor/packages/ executor/packages/',
      'COPY executor/packaging/session-engine/ executor/packaging/session-engine/',
      'COPY executor/patches/t3-session/ executor/patches/t3-session/',
      'COPY executor/LICENSE executor/pnpm-lock.yaml executor/',
    ]) assert.ok(dockerfile.includes(copy), `${image}: ${copy}`);
  }
});

test('admin archive and numbering entrypoints rebuild only the admin image', () => {
  for (const file of ['infrastructure/docker/publish-admin-archive.sh', 'infrastructure/docker/number-admin-release.sh']) {
    const scope = scopesForFiles([file]);
    assert.equal(scope.image_admin, true, file);
    for (const key of ['image_app', 'image_web', 'desktop', 'windows_native', 'smoke']) {
      assert.equal(scope[key], false, `${file}: ${key}`);
    }
  }
});

test('changing a native link association rebuilds its hosting images', () => {
  const scope = scopesForFiles(['infrastructure/docker/native-links/work-assetlinks.json']);
  assert.equal(scope.image_admin, true);
  assert.equal(scope.image_web, true);
  for (const key of ['image_app', 'desktop', 'windows_native']) assert.equal(scope[key], false, key);
});

test('main scope uses a successful ancestor of its own workflow, leaving failed changes in the diff', () => {
  const run = (id, extra = {}) => ({ id, conclusion: 'success', event: 'push', head_branch: 'main',
    path: '.github/workflows/ci.yml', head_repository: { full_name: 'UnlikeOtherAI/Nessie' },
    head_sha: String(id).repeat(40), created_at: `2026-10-09T0${id}:00:00Z`, ...extra });
  const options = { workflow: 'ci.yml', repository: 'UnlikeOtherAI/Nessie', head: '9'.repeat(40),
    isAncestor: (sha) => ['1', '2', '3', '4', '5', '6'].some((digit) => sha === digit.repeat(40)) };
  const runs = [run(1), run(2, { conclusion: 'failure' }), run(3, { event: 'schedule' }),
    run(4, { path: '.github/workflows/desktop-ci.yml' }), run(5, { head_branch: 'branch' }),
    run(6, { head_repository: { full_name: 'fork/Nessie' } }), run(7), run(9)];
  assert.equal(verifiedBase(runs, options)?.id, 1);
  assert.equal(verifiedBase(runs.slice(1), options), undefined);
  assert.equal(verifiedBase([run(1), run(2)], options)?.id, 2);
  assert.equal(verifiedBase([run(4, { path: '.github/workflows/desktop-ci.yml' })],
    { ...options, workflow: 'desktop-ci.yml' })?.id, 4);
});

test('Forgejo host detection distinguishes Build1 from GitHub and preserves token fallback', () => {
  assert.equal(resolveActionsHost({}).provider, 'github');
  assert.equal(resolveActionsHost({
    GITHUB_SERVER_URL: 'https://github.com',
    GITHUB_API_URL: 'https://api.github.com',
    GH_TOKEN: 'gh-tok',
  }).provider, 'github');

  const build1 = resolveActionsHost({
    GITHUB_SERVER_URL: 'https://build1.unlikeotherai.com/',
    GITHUB_API_URL: 'https://build1.unlikeotherai.com/api/v1',
    GITHUB_TOKEN: 'fj-tok',
  });
  assert.deepEqual(build1, {
    provider: 'forgejo',
    apiBase: 'https://build1.unlikeotherai.com/api/v1',
    token: 'fj-tok',
  });

  const fromServerOnly = resolveActionsHost({
    GITHUB_SERVER_URL: 'https://build1.unlikeotherai.com/',
    FORGEJO_TOKEN: 'fj-only',
  });
  assert.deepEqual(fromServerOnly, {
    provider: 'forgejo',
    apiBase: 'https://build1.unlikeotherai.com/api/v1',
    token: 'fj-only',
  });
});

test('Forgejo main scope accepts only trusted successful main ancestor runs of the same workflow', () => {
  const run = (id, shaDigit, extra = {}) => ({
    id,
    index_in_repo: id,
    status: 'success',
    event: 'push',
    trigger_event: 'push',
    prettyref: 'main',
    workflow_id: 'publish-images.yml',
    repository: { full_name: 'UnlikeOtherAI/Nessie' },
    is_fork_pull_request: false,
    need_approval: false,
    commit_sha: shaDigit.repeat(40),
    created: `2026-12-15T10:0${shaDigit}:00Z`,
    stopped: `2026-12-15T10:1${shaDigit}:00Z`,
    ...extra,
  });
  const options = {
    workflow: 'publish-images.yml',
    repository: 'UnlikeOtherAI/Nessie',
    head: '9'.repeat(40),
    isAncestor: (sha) => ['1', '2', '3', '4', '5', '6', '7'].some((digit) => sha === digit.repeat(40)),
  };
  const runs = [
    run(2990, '1'),
    run(2991, '2', { status: 'failure' }),
    run(2992, '3', { event: 'workflow_dispatch', trigger_event: 'workflow_dispatch' }),
    run(2993, '4', { workflow_id: 'ci.yml' }),
    run(2994, '5', { prettyref: 'queue/main' }),
    run(2995, '6', { repository: { full_name: 'fork/Nessie' } }),
    run(2996, '7', { is_fork_pull_request: true }),
    run(2997, '7', { need_approval: true }),
    run(2999, '7', { workflow_source_commit: 'e'.repeat(40) }),
    run(2998, '8'), // not an ancestor
    run(3000, '9'), // current HEAD
  ];
  assert.equal(verifiedForgejoBase(runs, options)?.id, 2990);
  assert.equal(verifiedForgejoBase(runs.slice(1), options), undefined);
  assert.equal(verifiedForgejoBase([run(2982, '1'), run(2990, '2')], options)?.id, 2990);
});

test('Forgejo baseline lookup queries /actions/runs with ref/workflow_id filters and paginates', async () => {
  const seen = [];
  const head = '9'.repeat(40);
  const base = '2'.repeat(40);
  const fetchImpl = async (url, init) => {
    seen.push({ url, auth: init.headers.Authorization });
    const parsed = new URL(url);
    const page = parsed.searchParams.get('page');
    if (page === '1') {
      return {
        ok: true,
        status: 200,
        json: async () => ({
          total_count: 51,
          workflow_runs: Array.from({ length: 50 }, (_, idx) => ({
            id: 4000 - idx,
            status: 'success',
            event: 'push',
            trigger_event: 'push',
            prettyref: 'main',
            workflow_id: 'publish-images.yml',
            repository: { full_name: 'UnlikeOtherAI/Nessie' },
            is_fork_pull_request: false,
            need_approval: false,
            commit_sha: '8'.repeat(40), // non-ancestor on page 1
            created: '2026-12-15T11:00:00Z',
          })),
        }),
      };
    }
    return {
      ok: true,
      status: 200,
      json: async () => ({
        total_count: 51,
        workflow_runs: [{
          id: 2990,
          status: 'success',
          event: 'push',
          trigger_event: 'push',
          prettyref: 'main',
          workflow_id: 'publish-images.yml',
          repository: { full_name: 'UnlikeOtherAI/Nessie' },
          is_fork_pull_request: false,
          need_approval: false,
          commit_sha: base,
          created: '2026-12-15T10:00:00Z',
          stopped: '2026-12-15T10:15:00Z',
        }],
      }),
    };
  };

  const result = await resolveForgejoMainBase({
    apiBase: 'https://build1.unlikeotherai.com/api/v1',
    token: 'task-token',
    repository: 'UnlikeOtherAI/Nessie',
    workflow: 'publish-images.yml',
    head,
    isAncestor: (sha) => sha === base,
    fetchImpl,
  });
  assert.equal(result.base, base);
  assert.equal(result.runId, 2990);
  assert.equal(seen.length, 2);
  assert.equal(seen[0].auth, 'token task-token');
  assert.match(seen[0].url, /\/repos\/UnlikeOtherAI\/Nessie\/actions\/runs\?/);
  assert.match(seen[0].url, /ref=refs%2Fheads%2Fmain/);
  assert.match(seen[0].url, /workflow_id=publish-images\.yml/);
  assert.match(seen[0].url, /event=push/);
  assert.match(seen[0].url, /status=success/);
});

test('docs-only and admin-only main diffs leave native jobs off', () => {
  for (const files of [['AGENTS.md'], ['admin/src/pages/Home.tsx'], ['api/src/index.ts'], []]) {
    const scope = scopesForFiles(files);
    assert.equal(scope.desktop, false);
    assert.equal(scope.windows_native, false);
  }
});

test('the embedded browser SDK rebuilds its Windows consumer without Linux or server images', () => {
  for (const file of ['vendor/kelpie', 'native/kelpie/windows/main.cpp', 'scripts/prepare-kelpie-windows.ps1']) {
    const scope = scopesForFiles([file]);
    assert.equal(scope.windows_native, true, file);
    for (const key of ['desktop', 'image_app', 'image_admin', 'image_web']) assert.equal(scope[key], false, key);
    assert.deepEqual(filterNativeInputs([file], () => null, () => null, 'linux'), []);
  }
  for (const file of ['native/kelpie/apple/NessieKelpieSession.swift', 'scripts/prepare-kelpie-apple.sh']) {
    assert.equal(scopesForFiles([file]).windows_native, false, file);
  }
});

test('fixture-bearing docs paths are never skipped as prose-only docs', () => {
  const fixtureCases = [
    ['docs/contracts/research-event.v1.examples.json', ['knowledge']],
    ['docs/examples/themes/skoda-auto.zip', ['billing-ops']],
    ['docs/platform-skills/browser/SKILL.md', ['agents']],
  ];
  for (const [file, expectedComponents] of fixtureCases) {
    assert.equal(isDocs(file), false, file);
    assert.equal(isDocsFixture(file), true, file);
    const scope = scopesForFiles([file]);
    assert.equal(scope.code, true, file);
    assert.equal(scope.test_api, true, file);
    assert.equal(scope.smoke, true, file);
    assert.equal(scope.upgrade, false, file);
    assert.deepEqual(affectedApiComponentsForFiles([file]), expectedComponents, file);
  }

  const workerDocsFixture = 'docs/plans/2026-11-17-supported-apps/services.json';
  assert.equal(isDocs(workerDocsFixture), false, workerDocsFixture);
  assert.equal(isDocsFixture(workerDocsFixture), true, workerDocsFixture);
  const workerDocsScope = scopesForFiles([workerDocsFixture]);
  assert.equal(workerDocsScope.code, true, workerDocsFixture);
  assert.equal(workerDocsScope.test_worker, true, workerDocsFixture);
  assert.equal(workerDocsScope.test_worker_unit, true, workerDocsFixture);
  assert.equal(workerDocsScope.test_api, false, workerDocsFixture);
  assert.equal(workerDocsScope.smoke, true, workerDocsFixture);
  assert.equal(workerDocsScope.upgrade, false, workerDocsFixture);
  assert.deepEqual(affectedWorkerComponentsForFiles([workerDocsFixture]), ['unit-tools']);

  for (const proseDoc of ['docs/standards/testing.md', 'README.md', 'AGENTS.md']) {
    assert.equal(isDocs(proseDoc), true, proseDoc);
    assert.equal(isDocsFixture(proseDoc), false, proseDoc);
    const scope = scopesForFiles([proseDoc]);
    assert.equal(scope.code, false, proseDoc);
    assert.equal(scope.test_api, false, proseDoc);
    assert.equal(scope.test_worker, false, proseDoc);
    assert.deepEqual(affectedApiComponentsForFiles([proseDoc]), [], proseDoc);
    assert.deepEqual(affectedWorkerComponentsForFiles([proseDoc]), [], proseDoc);
    assert.deepEqual(affectedAdminComponentsForFiles([proseDoc]), [], proseDoc);
  }
});

test('shared executor compiler files invalidate their workspace checks and images', () => {
  for (const input of ['executor/scripts/compile.mjs', 'executor/tsconfig.base.json']) {
    assert.deepEqual(affectedApiComponentsForFiles([input]), API_COMPONENT_IDS, input);
    assert.deepEqual(affectedWorkerComponentsForFiles([input]), WORKER_COMPONENT_IDS, input);
    assert.deepEqual(affectedAdminComponentsForFiles([input]), ADMIN_COMPONENT_IDS, input);
    for (const image of ['app', 'admin', 'web']) assert.equal(isImageInput(image, input), true, input);
  }
});

test('admin_e2e triggers only on admin/e2e/** changes or explicit request', () => {
  assert.equal(isAdminE2eInput('admin/src/pages/Home.tsx'), false);
  assert.equal(isAdminE2eInput('admin/e2e/navigation/run.mjs'), true);
  assert.equal(scopesForFiles(['admin/src/pages/Home.tsx']).admin_e2e, false);
  assert.equal(scopesForFiles(['admin/e2e/navigation/run.mjs']).admin_e2e, true);
  assert.equal(adminE2eRequested({}), false);
  assert.equal(adminE2eRequested({ CI_RUN_ADMIN_E2E: 'false', CI_RUN_UI_TESTS: '0' }), false);
  assert.equal(adminE2eRequested({ CI_RUN_ADMIN_E2E: 'true' }), true);
  assert.equal(adminE2eRequested({ CI_RUN_UI_TESTS: '1' }), true);
});

test('upgrade scope triggers on migrations, upgrade smoke, compose, and runtime startup only', () => {
  for (const nonUpgrade of [
    'api/src/routes/finance.ts',
    'api/src/routes/boards.ts',
    'api/test/finance-cash.test.ts',
    'admin/src/pages/Home.tsx',
  ]) {
    assert.equal(isUpgradeInput(nonUpgrade), false, nonUpgrade);
    assert.equal(scopesForFiles([nonUpgrade]).upgrade, false, nonUpgrade);
  }

  for (const upgradeInput of [
    'api/prisma/schema.prisma',
    'api/prisma/migrations/20261208_example/migration.sql',
    'api/scripts/migrate-deploy.mjs',
    'api/scripts/upgrade-smoke.mjs',
    'api/src/db/index.ts',
    'api/src/index.ts',
    'infrastructure/compose/docker-compose.yml',
    '.github/workflows/deploy.yml',
  ]) {
    assert.equal(isUpgradeInput(upgradeInput), true, upgradeInput);
    assert.equal(scopesForFiles([upgradeInput]).upgrade, true, upgradeInput);
  }
});

test('the API image includes the exact release notes its private reader serves', () => {
  for (const path of ['admin/release-notes/2026/12/2026-12-22-update.json', 'admin/scripts/release-notes.mjs']) {
    assert.equal(isImageInput('app', path), true)
    assert.equal(isImageInput('admin', path), true)
    assert.equal(isImageInput('web', path), false)
  }
})
