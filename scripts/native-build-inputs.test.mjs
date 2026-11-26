import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import test from 'node:test';

import { filterNativeInputs, nativeConfigurationChanged, nativeLockfileChanged } from './native-build-inputs.mjs';

const root = new URL('../', import.meta.url);
const browserContracts = ['packages/schemas/src/site-agent-routes.ts',
  'packages/schemas/src/site-agent-chat.ts', 'packages/schemas/src/landing-teams.ts',
  'packages/schemas/src/clients-profile-model.ts', 'packages/schemas/src/crm-journal.ts',
  'packages/schemas/src/crm-record-watch.ts', 'packages/schemas/src/github-ci.ts',
  'packages/schemas/src/sentry-webhooks.ts', 'packages/schemas/src/billing-access.ts',
  'packages/schemas/src/comms-saved-reply-import.ts',

  'packages/schemas/src/finance-issuer.ts',
  'packages/schemas/src/finance-capabilities.ts', 'packages/schemas/src/finance-money.ts',
  'packages/schemas/src/finance-clients.ts', 'packages/schemas/src/finance-schedule.ts',
  'packages/schemas/src/finance-books.ts', 'packages/schemas/src/finance-drafts.ts', 'packages/schemas/src/finance-draft-evidence.ts',
  'packages/schemas/src/finance-forecast-admission.ts', 'packages/schemas/src/finance-native-ledger.ts',
  'packages/schemas/src/finance-native-ledger-documents.ts', 'packages/schemas/src/finance-native-ledger-settlements.ts',
  'packages/schemas/src/finance-native-rules.ts', 'packages/schemas/src/finance-native-operations.ts'];
const contractNames = browserContracts.flatMap(file => {
  const source = readFileSync(new URL(file, root), 'utf8');
  const names = [...source.matchAll(/^export (?:const|type|function|interface|enum|class) (\w+)/gm)]
    .map(match => match[1]);
  assert.equal(names.length, [...source.matchAll(/^export /gm)].length,
    `${file}: model this export form before changing the native boundary`);
  return names;
});
// Inspect the actual excluded contracts, rather than treating every server
// helper containing "SiteAgent" as a dependency on browser schemas.
const browserContractUse = new RegExp(`\\b(?:${contractNames.join('|')})\\b`
  + `|['"][^'"]*(?:site-agent-(?:routes|chat)|landing-teams|clients-profile-model|crm-journal|crm-record-watch`
  + `|github-ci|sentry-webhooks|billing-access|comms-saved-reply-import|finance-(?:issuer|capabilities|money|clients|books|schedule|drafts|draft-evidence|forecast-admission|native-rules|native-operations|native-ledger(?:-documents|-settlements)?))(?:\\.[jt]s)?['"]`);

test('server/browser contracts never select native packaging or releases', () => {
  for (const platform of ['linux', 'windows']) for (const release of [false, true]) {
    assert.deepEqual(filterNativeInputs([...browserContracts, 'executor/packages/protocol/src/executor.ts'], () => null, () => null, platform, release),
    ['executor/packages/protocol/src/executor.ts']);
  }
  const privateFiles = execFileSync('git', ['ls-files', '--', 'desktop', 'executor/packages/executor-console',
    'packages/db', 'packages/runtime', 'executor/packages/local-inference-host'], { cwd: root, encoding: 'utf8' })
    .split(/\r?\n/).filter(Boolean);
  const publicFiles = execFileSync('git', ['-C', 'executor', 'ls-files'], { cwd: root, encoding: 'utf8' })
    .split(/\r?\n/).filter(Boolean).map(file => `executor/${file}`);
  const files = [...privateFiles, ...publicFiles].filter(file => /\.(?:[cm]?js|tsx?)$/.test(file)
      && !/(?:^|\/)(?:test|tests|e2e)\/|\.test\./.test(file));
  for (const file of files) assert.doesNotMatch(readFileSync(new URL(file, root), 'utf8'),
    browserContractUse,
    `${file}: a native consumer requires removing the browser contract scope exclusion`);
});

test('native contract detection catches real exports and aliases without matching server helpers', () => {
  assert.ok(contractNames.length > 20);
  assert.match('import { SiteAgentChatInputSchema as Input } from "@nessie/schemas"', browserContractUse);
  assert.match('import * as page from "@nessie/schemas/site-agent-chat"', browserContractUse);
  assert.match('const page: SiteAgentPage = input', browserContractUse);
  assert.match('import { FinanceNativeDocumentSchema as Document } from "@nessie/schemas"', browserContractUse);
  assert.doesNotMatch('const conversableSiteAgentFilter = () => ({ isNot: { conversationEnabled: false } })',
    browserContractUse);
});

const lock = `lockfileVersion: '9.0'
settings:
  autoInstallPeers: true
importers:
  .:
    dependencies:
      mailparser:
        specifier: ^3.0.0
        version: 3.0.0
    devDependencies:
      typescript:
        specifier: ^5.0.0
        version: 5.0.0
  desktop:
    devDependencies:
      tauri:
        specifier: ^2.0.0
        version: 2.0.0
  executor:
    dependencies:
      '@nessie/runtime':
        specifier: workspace:*
        version: link:../packages/runtime
  api:
    dependencies:
      server-only:
        specifier: ^1.0.0
        version: 1.0.0
  packages/runtime:
    dependencies:
      shared:
        specifier: ^1.0.0
        version: 1.0.0
packages:
  typescript@5.0.0:
    resolution: {integrity: typescript}
  tauri@2.0.0:
    resolution: {integrity: tauri}
  shared@1.0.0:
    resolution: {integrity: shared}
  child@1.0.0:
    resolution: {integrity: child}
  server-only@1.0.0:
    resolution: {integrity: server}
  mailparser@3.0.0:
    resolution: {integrity: mail}
snapshots:
  typescript@5.0.0: {}
  tauri@2.0.0: {}
  shared@1.0.0:
    optionalDependencies:
      child: 1.0.0
  child@1.0.0: {}
  server-only@1.0.0: {}
  mailparser@3.0.0: {}
`;

test('edited and removed server package records never widen native scope', () => {
  for (const after of [lock.replace('integrity: server', 'integrity: replacement'),
    lock.replace('  server-only@1.0.0:\n    resolution: {integrity: server}\n', '')
      .replace('  server-only@1.0.0: {}\n', ''),
    lock.replaceAll('mailparser@3.0.0', 'mailparser@4.0.0').replace('version: 3.0.0', 'version: 4.0.0')]) {
    for (const platform of ['linux', 'windows']) assert.equal(nativeLockfileChanged(lock, after, platform), false);
  }
});

test('workspace runtime, optional transitive dependencies and build tools select Windows only', () => {
  for (const after of [lock.replace('integrity: shared', 'integrity: changed'),
    lock.replace('integrity: child', 'integrity: changed'),
    lock.replaceAll('typescript@5.0.0', 'typescript@5.1.0').replace('version: 5.0.0', 'version: 5.1.0'),
    lock.replace('      child: 1.0.0', '      child: 2.0.0')]) {
    assert.equal(nativeLockfileChanged(lock, after), true);
    assert.equal(nativeLockfileChanged(lock, after, 'linux'), false);
  }
});

test('desktop dependencies and changed lockfile semantics retain native verification', () => {
  for (const after of [lock.replace('integrity: tauri', 'integrity: changed'),
    lock.replace('autoInstallPeers: true', 'autoInstallPeers: false')]) {
    for (const platform of ['linux', 'windows']) assert.equal(nativeLockfileChanged(lock, after, platform), true);
  }
  assert.equal(nativeLockfileChanged(null, lock), true);
  assert.equal(nativeLockfileChanged(lock, 'malformed'), true);
});

test('scoped and peer-qualified package identities follow their actual snapshot', () => {
  const scoped = lock.replaceAll('shared@1.0.0', "'@scope/shared@1.0.0(peer@2.0.0)'")
    .replace("  '@scope/shared@1.0.0(peer@2.0.0)':\n    resolution:", "  '@scope/shared@1.0.0':\n    resolution:")
    .replace('      shared:', "      '@scope/shared':")
    .replace('        version: 1.0.0\npackages:', '        version: 1.0.0(peer@2.0.0)\npackages:');
  assert.equal(nativeLockfileChanged(scoped, scoped.replace('integrity: child', 'integrity: replaced')), true);
});

test('root test commands, server dependencies and metadata do not select native builds', () => {
  const before = JSON.stringify({ name: 'workspace', scripts: { test: 'old' }, dependencies: { mailparser: '1' } });
  const after = JSON.stringify({ name: 'workspace', description: 'new', scripts: { test: 'new' },
    dependencies: { mailparser: '2' } });
  assert.equal(nativeConfigurationChanged('package.json', before, after), false);
  assert.equal(nativeConfigurationChanged('package.json', before,
    JSON.stringify({ packageManager: 'pnpm@11.0.0' })), true);
  assert.equal(nativeConfigurationChanged('package.json', before,
    JSON.stringify({ scripts: { postinstall: 'node prepare.mjs' } })), true);
});

test('workspace installation settings retain native verification', () => {
  assert.equal(nativeConfigurationChanged('pnpm-workspace.yaml',
    'packages:\n  - desktop\n  - api\nnodeLinker: hoisted\n',
    'packages:\n  - desktop\n  - api\n  - admin\nnodeLinker: hoisted\n'), false);
  assert.equal(nativeConfigurationChanged('pnpm-workspace.yaml', 'nodeLinker: hoisted', 'nodeLinker: isolated'), true);
});

test('all Turbo configuration changes are excluded from native inputs', () => {
  for (const file of ['turbo.json', 'turbo.jsonc', 'executor/turbo.json', 'packages/runtime/turbo.jsonc']) {
    for (const [before, after] of [
      ['{}', '{"tasks":{"build":{"dependsOn":["^build"]}},"globalEnv":["NEW"]}'],
      [null, '{}'], ['{}', null], ['{}', '{ malformed'],
    ]) {
      assert.equal(nativeConfigurationChanged(file, before, after), false, file);
      assert.deepEqual(filterNativeInputs([file], () => before, () => after), [], file);
    }
  }
});

test('adding a focused package test does not rebuild its native consumers', () => {
  const before = JSON.stringify({ name: '@nessie/runtime', scripts: { build: 'tsc', test: 'old' } });
  const after = JSON.stringify({ name: '@nessie/runtime', scripts: { build: 'tsc', test: 'new', 'test:budget': 'new' } });
  assert.equal(nativeConfigurationChanged('packages/runtime/package.json', before, after), false);
  assert.equal(nativeConfigurationChanged('packages/runtime/package.json', before,
    after.replace('tsc', 'tsc --new-flag')), true);
});

test('the public executor lint and artwork tools are outside the installed native payload', () => {
  const before = JSON.stringify({ name: '@nessie/executor', devDependencies: { eslint: '1', sharp: '1', esbuild: '1' } });
  const toolsOnly = before.replace('eslint":"1', 'eslint":"2').replace('sharp":"1', 'sharp":"2');
  assert.equal(nativeConfigurationChanged('executor/package.json', before, toolsOnly), false);
  assert.equal(nativeConfigurationChanged('executor/package.json', before, before.replace('esbuild":"1', 'esbuild":"2')), true);
});

test('desktop script changes select only the platform that runs them', () => {
  const before = JSON.stringify({ scripts: { 'tauri:build:linux': 'tauri build',
    'prepare:executor-runtime': 'node prepare.mjs', 'tauri:build:appstore': 'appstore' } });
  for (const platform of ['linux', 'windows']) assert.equal(nativeConfigurationChanged('desktop/package.json',
    before, before.replace('appstore"}', 'new appstore"}'), platform), false);
  assert.equal(nativeConfigurationChanged('desktop/package.json', before,
    before.replace('tauri build', 'tauri build --new-flag'), 'windows'), false);
  assert.equal(nativeConfigurationChanged('desktop/package.json', before,
    before.replace('tauri build', 'tauri build --new-flag'), 'linux'), true);
});

test('CI comments, diagnostics and scope regression commands never rebuild native artifacts', () => {
  const before = readFileSync(new URL('../.github/workflows/desktop-ci.yml', import.meta.url), 'utf8');
  const diagnostics = before.replace('Linux desktop build inputs unchanged', 'Updated skip diagnostic')
    .replace('scripts/ci-scope.test.mjs', 'scripts/ci-scope.test.mjs scripts/native-build-inputs.test.mjs');
  for (const platform of ['linux', 'windows']) {
    assert.equal(nativeConfigurationChanged('.github/workflows/desktop-ci.yml', before, diagnostics, platform), false);
  }
  const windows = before.replace('WIX_VERSION: "5.0.2"', 'WIX_VERSION: "6.0.0"');
  assert.equal(nativeConfigurationChanged('.github/workflows/desktop-ci.yml', before, windows, 'windows'), true);
  assert.equal(nativeConfigurationChanged('.github/workflows/desktop-ci.yml', before, windows, 'linux'), false);
});

test('edge publication ignores docs, test fixtures and other platforms', () => {
  const files = ['executor/README.md', 'desktop/docs/guide.txt', 'executor/test/pairing.test.ts',
    'desktop/scripts/build.test.mjs', 'packages/runtime/test/budget.test.ts',
    'executor/menubar-macos/Sources/App/main.swift', 'executor/packaging/macos/build-dmg.mjs',
    'executor/packaging/linux/postinstall', 'executor/service-windows/src/main.rs'];
  assert.deepEqual(filterNativeInputs(files, () => null, () => null, 'windows', true),
    ['executor/service-windows/src/main.rs']);
});

test('the repository lockfile follows native dependency records without unrelated API records', () => {
  const before = readFileSync(new URL('../pnpm-lock.yaml', import.meta.url), 'utf8');
  const serverKey = "  '@dnd-kit/core@";
  const start = before.indexOf(serverKey);
  assert.ok(start >= 0);
  const after = `${before.slice(0, start)}${before.slice(start).replace('integrity:', 'unrelatedIntegrity:')}`;
  assert.equal(nativeLockfileChanged(before, after), false);
  assert.equal(nativeLockfileChanged(before, after, 'linux'), false);
  const sdkStart = before.indexOf("  '@modelcontextprotocol/sdk@");
  assert.ok(sdkStart >= 0);
  const native = `${before.slice(0, sdkStart)}${before.slice(sdkStart).replace('integrity:', 'nativeIntegrity:')}`;
  assert.equal(nativeLockfileChanged(before, native), true);
  assert.equal(nativeLockfileChanged(before, native, 'linux'), false);
});


test('schema barrel changes skip only audited browser exports, retaining unknown and native changes', () => {
  const file = 'packages/schemas/src/index.ts';
  const native = "export * from './executor.js'\n";
  const browser = "export * from './crm-journal.js'\n";
  for (const platform of ['linux', 'windows']) {
    assert.deepEqual(filterNativeInputs([file], () => native, () => native + browser, platform), []);
    assert.deepEqual(filterNativeInputs([file], () => native + browser, () => native, platform), []);
    assert.deepEqual(filterNativeInputs([file], () => native, () => browser, platform), [file]);
    assert.deepEqual(filterNativeInputs([file], () => null, () => browser, platform), [file]);
  }
});


test('audited Finance subpaths retain native artifacts while unknown exports select builds', () => {
  const file = 'packages/schemas/package.json';
  const before = JSON.stringify({ name: '@nessie/schemas', exports: { '.': { default: './dist/index.js' } } });
  const finance = JSON.stringify({ name: '@nessie/schemas', exports: { '.': { default: './dist/index.js' },
    './finance-money': { types: './src/finance-money.ts', default: './dist/finance-money.js' },
    './finance-schedule': { types: './src/finance-schedule.ts', default: './dist/finance-schedule.js' } } });
  const unknown = JSON.stringify({ name: '@nessie/schemas', exports: { '.': { default: './dist/index.js' },
    './unknown-native': { default: './dist/native.js' } } });
  for (const platform of ['linux', 'windows']) {
    assert.equal(nativeConfigurationChanged(file, before, finance, platform), false);
    assert.equal(nativeConfigurationChanged(file, finance, before, platform), false);
    assert.equal(nativeConfigurationChanged(file, before, unknown, platform), true);
  }
  assert.match('import { FinanceMoneySchema as Money } from "@nessie/schemas/finance-money"', browserContractUse);
  assert.match('import { FinanceScheduleInputSchema as Schedule } from "@nessie/schemas/finance-schedule"', browserContractUse);
});
