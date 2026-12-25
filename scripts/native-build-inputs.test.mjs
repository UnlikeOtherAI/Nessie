import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import test from 'node:test';

import { filterNativeInputs, isTestInput, nativeConfigurationChanged, nativeLockfileChanged,
  SERVER_ADMIN_SCHEMA_MODULES } from './native-build-inputs.mjs';
import { isClientsRendererInput, packageScopeForFiles } from './ci-package-scope.mjs';

const root = new URL('../', import.meta.url);
const schemaFile = (name) => `packages/schemas/src/${name}.ts`;
const schemaBarrel = schemaFile('index');
const browserContracts = [...SERVER_ADMIN_SCHEMA_MODULES].map(schemaFile);
const serverRuntimeModules = ['consumed-source-sink', 'finance-native-agent',
  'finance-native-source', 'finance-native-source-evidence'];
const serverRuntimeFiles = new Set(serverRuntimeModules.map(name => `packages/runtime/src/${name}.ts`));
const financeModules = [...SERVER_ADMIN_SCHEMA_MODULES].filter(name => name.startsWith('finance-'));
const literal = "['\"\\x60]";
// A folder's `index` is imported by the folder's own name as well.
const moduleUse = names => `${literal}[^'"\\x60\\n]*/(?:${names.join('|').replaceAll('/index', '(?:/index)?')})`
  + `(?:\\.[cm]?[jt]s)?${literal}`;
const financeContractUse = new RegExp(moduleUse(financeModules));
const serverRuntimeUse = new RegExp(moduleUse(serverRuntimeModules));

function exportedNames(file) {
  const source = readFileSync(new URL(file, root), 'utf8');
  const declarations = [...source.matchAll(/^export (?:const|type|function|interface|enum|class) (\w+)/gm)];
  const reexports = [...source.matchAll(/^export (?:type )?\{([^}]+)\}(?: from|;?$)/gm)];
  const stars = [...source.matchAll(/^export \* from ['"]\.\/([\w-]+)\.js['"]/gm)];
  const folder = file.slice('packages/schemas/src/'.length, file.lastIndexOf('/') + 1);
  for (const [, module] of stars) {
    const name = folder + module;
    assert.ok(SERVER_ADMIN_SCHEMA_MODULES.has(name) && schemaSources.includes(schemaFile(name)),
      `${file}: audit the wildcard re-export from ${name} before excluding it`);
  }
  assert.equal(declarations.length + reexports.length + stars.length, [...source.matchAll(/^export /gm)].length,
    `${file}: model this export form before changing the native boundary`);
  return [...declarations.map(match => match[1]), ...reexports.flatMap(([, bindings]) =>
    bindings.split(',').map(binding => binding.trim().replace(/^type\s+/, '').split(/\s+as\s+/).at(-1))
      .filter(Boolean))];
}

function trackedSources(directories, checkout = '.') {
  return execFileSync('git', ['-C', checkout, 'ls-files', '-z', '--', ...directories], { cwd: root, encoding: 'utf8' })
    .split('\0').filter(file => /\.(?:[cm]?[jt]s|[jt]sx)$/.test(file) && !isTestInput(file))
    .map(file => checkout === '.' ? file : `${checkout}/${file}`);
}

const schemaSources = trackedSources(['packages/schemas/src']);

// A consumer reaches a contract through its module path, which is matched
// below, or through the umbrella barrel, which hides the module. Only a name
// the barrel re-exports can therefore be used without naming its module, so
// only those names are matched by word. A subpath-only module may export a
// plain word such as `unsupported` without flagging every file that says it.
function barrelModules() {
  const reached = new Set();
  for (const pending = ['index']; pending.length;) {
    const source = readFileSync(new URL(schemaFile(pending.pop()), root), 'utf8');
    for (const [, name] of source.matchAll(/^export (?:type )?(?:\*|\{[^}]+\}) from ['"]\.\/([\w/-]+)\.js['"]/gm)) {
      if (!reached.has(name) && schemaSources.includes(schemaFile(name))) {
        reached.add(name);
        pending.push(name);
      }
    }
  }
  return reached;
}
const throughBarrel = barrelModules();

// Match exact names and subpaths, including renamed imports. Every contract's
// export forms are still read, so an unmodelled form fails here.
const contractNames = [...new Set(schemaSources.filter(file => browserContracts.includes(file)).flatMap(file => {
  const names = exportedNames(file);
  return throughBarrel.has(file.slice('packages/schemas/src/'.length, -'.ts'.length)) ? names : [];
}))];
const browserContractUse = new RegExp(`\\b(?:${contractNames.join('|')})\\b|${moduleUse([...SERVER_ADMIN_SCHEMA_MODULES])}`);
const schemaBarrelUse = new RegExp(`${literal}(?:@nessie/schemas|[^'"\\x60\\n]*`
  + `(?:@nessie/schemas/|packages/schemas/(?:src|dist)/)index(?:\\.[cm]?[jt]s)?)${literal}`);

test('server/browser contracts never select native packaging or releases', () => {
  for (const platform of ['linux', 'windows']) for (const release of [false, true]) {
    assert.deepEqual(filterNativeInputs([...browserContracts, 'executor/packages/protocol/src/executor.ts'], () => null, () => null, platform, release),
      ['executor/packages/protocol/src/executor.ts']);
  }
  const nativeFiles = new Set([...trackedSources(['desktop', 'macos', 'mobile', 'native', 'packages/screen-bar']),
    ...trackedSources([], 'executor')]);
  const sharedSources = trackedSources(['packages/db', 'packages/runtime'])
    .filter(file => !serverRuntimeFiles.has(file));
  for (const file of [...nativeFiles, ...sharedSources]) {
    const source = readFileSync(new URL(file, root), 'utf8');
    assert.doesNotMatch(source, browserContractUse,
      `${file}: a shared or native consumer requires reviewing the browser contract scope exclusion`);
    assert.doesNotMatch(source, serverRuntimeUse,
      `${file}: the Finance and disclosure runtime modules are server-only subpaths`);
    // The umbrella barrel can bring Finance into a native bundle without a
    // single Finance identifier in the caller.
    if (nativeFiles.has(file)) assert.doesNotMatch(source, schemaBarrelUse,
      `${file}: native clients must import the schema subpath they consume`);
  }
  for (const file of schemaSources) {
    if (file === schemaBarrel || browserContracts.includes(file)) continue;
    assert.doesNotMatch(readFileSync(new URL(file, root), 'utf8'), financeContractUse,
      `${file}: this schema could expose a Finance contract transitively`);
  }
});

test('server-only runtime exports cannot enter the runtime barrel or gain aliases', () => {
  const { exports } = JSON.parse(readFileSync(new URL('packages/runtime/package.json', root), 'utf8'));
  for (const [path, conditions] of Object.entries(exports)) {
    assert.ok(!path.includes('*'), 'audit wildcard runtime exports before relying on the server-only boundary');
    const source = JSON.stringify(conditions);
    if (serverRuntimeUse.test(source)) {
      assert.equal(conditions.types, `./src/${path.slice(2)}.ts`, path);
      assert.equal(conditions.default, `./dist/${path.slice(2)}.js`, path);
      assert.ok(serverRuntimeModules.includes(path.slice(2)), path);
    }
  }
});

test('the shipped iOS renderer matches its canonical sources and selects mobile on source changes', async () => {
  const { buildClientsRenderer } = await import('../mobile/modules/nessie-chat/renderers/build.mjs');
  const sources = await buildClientsRenderer({ check: true });
  const catalogue = trackedSources(['packages/newsletter-designs/src/catalogue']);
  assert.ok(catalogue.length > 0);
  for (const source of [...catalogue, schemaFile('contact-form-render'), schemaFile('newsletter-email-render'),
    schemaFile('newsletter-signup-render'), 'packages/newsletter-designs/src/choice.ts',
    'admin/src/components/features/comms/newsletter/builder/block-settings.ts']) {
    assert.ok(sources.includes(source), source);
  }
  const read = file => readFileSync(new URL(file, root), 'utf8');
  assert.ok(!sources.includes(schemaBarrel), 'the native renderer resolved the umbrella schema module');
  for (const source of sources) {
    assert.ok(isClientsRendererInput(source), source);
    assert.ok(!browserContracts.includes(source), source);
  }
  for (const source of [catalogue[0], schemaFile('newsletter-design'), 'admin/src/i18n/locales/fr/commsNewsletter.json']) {
    assert.ok(packageScopeForFiles([source], read).split(' ').includes('--filter=...@nessie/mobile'), source);
  }
  assert.ok(isClientsRendererInput('packages/newsletter-designs/src/catalogue/new-design.ts'));
  assert.ok(!isClientsRendererInput(schemaFile('finance-cash')));
  assert.ok(!isClientsRendererInput('admin/src/components/features/comms/newsletter/SendDialogs.tsx'));
  execFileSync(process.execPath, [fileURLToPath(new URL('mobile/modules/nessie-chat/renderers/newsletter-strings.mjs', root)),
    '--check']);
  await import('../mobile/modules/nessie-chat/renderers/verify-renderer.mjs');
});

test('native contract detection catches real exports and aliases without matching server helpers', () => {
  assert.ok(contractNames.length > 20);
  assert.match('import { SiteAgentChatInputSchema as Input } from "@nessie/schemas"', browserContractUse);
  assert.match('import * as page from "@nessie/schemas/site-agent-chat"', browserContractUse);
  assert.match('const page: SiteAgentPage = input', browserContractUse);
  assert.match('import { FinanceNativeDocumentSchema as Document } from "@nessie/schemas"', browserContractUse);
  assert.match('export * from "./finance-native-agent.js"', serverRuntimeUse);
  assert.match('export type { R } from "@nessie/runtime/finance-native-source"', serverRuntimeUse);
  assert.match('import("@nessie/schemas")', schemaBarrelUse);
  assert.match('require("../../packages/schemas/dist/index.js")', schemaBarrelUse);
  assert.match('import(`@nessie/schemas`)', schemaBarrelUse);
  assert.match('export * from "./finance-cash-recurrence.js"', financeContractUse);
  assert.match('export * from "./finance-native-legal.js"', financeContractUse);
  assert.match('import("@nessie/schemas/finance-reporting")', financeContractUse);
  assert.match('import(`@nessie/schemas/finance-cash`)', financeContractUse);
  for (const path of ['finance-invoicing-jurisdictions', 'finance-invoicing-jurisdictions/index.js']) {
    assert.match(`import { x } from '@nessie/schemas/${path}'`, financeContractUse);
  }
  assert.doesNotMatch("import { x } from '@nessie/schemas/finance-invoicing-jurisdictions-other'", financeContractUse);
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
    .replace('Windows build inputs unchanged', 'Updated Windows skip diagnostic')
    .replace('scripts/ci-scope.test.mjs', 'scripts/ci-scope.test.mjs scripts/native-build-inputs.test.mjs');
  for (const platform of ['linux', 'windows']) {
    assert.equal(nativeConfigurationChanged('.github/workflows/desktop-ci.yml', before, diagnostics, platform), false);
  }
  for (const [needle, replacement] of [
    ['WIX_VERSION: "5.0.2"', 'WIX_VERSION: "6.0.0"'],
    [
      'cargo test --manifest-path desktop/src-tauri/Cargo.toml',
      'cargo test --manifest-path desktop/src-tauri/Cargo.toml --bins',
    ],
    [
      'cargo test --manifest-path executor/native/Cargo.toml',
      'cargo test --manifest-path executor/native/Cargo.toml --bins',
    ],
    ['node executor/packaging/windows/build-msi.mjs', 'node executor/packaging/windows/build-msi.mjs --strict'],
  ]) {
    const windows = before.replace(needle, replacement);
    assert.notEqual(windows, before, needle);
    assert.equal(nativeConfigurationChanged('.github/workflows/desktop-ci.yml', before, windows, 'windows'),
      true, needle);
    assert.equal(nativeConfigurationChanged('.github/workflows/desktop-ci.yml', before, windows, 'linux'),
      false, needle);
  }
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
  const changePackageIntegrity = (name) => {
    // A package can have several versions and can also appear as an override key.
    const changed = before.replace(/^  '([^'\r\n]+)':\r?\n    resolution: \{integrity: /gm,
      (header, key) => key.startsWith(`${name}@`) ? `${header}changed-` : header);
    assert.notEqual(changed, before, `No package integrity found for ${name}`);
    return changed;
  };
  const after = changePackageIntegrity('@dnd-kit/core');
  assert.equal(nativeLockfileChanged(before, after), false);
  assert.equal(nativeLockfileChanged(before, after, 'linux'), false);
  const native = changePackageIntegrity('@modelcontextprotocol/sdk');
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
    const cash = finance.replaceAll('finance-schedule', 'finance-cash');
    assert.equal(nativeConfigurationChanged(file, finance, cash, platform), false);
    const reporting = cash.replaceAll('finance-cash', 'finance-reporting');
    const classification = cash.replaceAll('finance-cash', 'finance-cash-classification');
    assert.equal(nativeConfigurationChanged(file, reporting, classification, platform), false);
    const redirected = classification.replace('./dist/finance-cash-classification.js', './dist/native.js');
    assert.equal(nativeConfigurationChanged(file, classification, redirected, platform), true);
  }
  assert.match('import { FinanceMoneySchema as Money } from "@nessie/schemas/finance-money"', browserContractUse);
  assert.match('import { FinanceScheduleInputSchema as Schedule } from "@nessie/schemas/finance-schedule"', browserContractUse);
});
