// Native CI runs before dependency installation. Read pnpm's v9 lockfile
// sections directly so the gate needs only Node and the checked-out source.
import { EXECUTOR_DEVELOPMENT_ONLY_DEPENDENCIES, lockDependencySnapshot }
  from '../executor/scripts/native-lockfile.mjs';

export const EXECUTOR_PACKAGE_INPUTS = ['executor/packages/protocol/', 'executor/packages/local-inference-host/',
  'executor/packages/support/'];
export const KELPIE_WINDOWS_INPUTS = ['vendor/kelpie', 'native/kelpie/windows/',
  'scripts/prepare-kelpie-windows.ps1'];
export const NATIVE_CONFIG_FILES = ['package.json', 'pnpm-workspace.yaml',
  'pnpm-lock.yaml', 'tsconfig.json', 'tsconfig.base.json'];
const OTHER_PLATFORM_INPUTS = ['executor/menubar-macos/', 'executor/packaging/macos/',
  'executor/packaging/linux/', 'desktop/src-tauri/tauri.macos.conf.json',
  'desktop/src-tauri/PrivacyInfo.xcprivacy', 'native/kelpie/apple/',
  'native/kelpie/.swiftlint.yml', 'scripts/prepare-kelpie-apple.sh',
  'desktop/src-tauri/src/kelpie/apple.rs', '.github/actions/setup-kelpie-apple/'];
const ROOT_BUILD_TOOLS = ['@types/node', 'typescript', 'tsx', 'turbo'];
// The native input regression gate checks that these exact contracts remain
// within admin, web and their server code.
export const SERVER_ADMIN_SCHEMA_MODULES = new Set([
  'site-agent-routes', 'site-agent-chat', 'landing-teams', 'clients-profile-model',
  'crm-journal', 'crm-record-watch', 'github-ci', 'sentry-webhooks',
  'comms-saved-reply-import', 'finance-issuer', 'finance-capabilities', 'finance-money',
  'finance-clients', 'finance-schedule', 'finance-books', 'finance-drafts', 'finance-draft-evidence',
  'finance-forecast-admission', 'finance-bank-connections', 'finance-cash', 'finance-cash-bank', 'finance-cash-classification',
  'finance-cash-receipts', 'finance-cash-receipt-category', 'finance-cash-recovery', 'finance-cash-recurrence',
  'payroll-import', 'finance-payroll-time', 'finance-payroll-setup', 'finance-payroll-records', 'finance-cash-reports', 'finance-cash-schedule-proposals', 'finance-reporting', 'finance-payables',
  'finance-general-ledger', 'finance-general-ledger-statements', 'finance-intents', 'finance-native-ledger',
  'finance-native-ledger-documents', 'finance-native-ledger-settlements', 'finance-native-rules',
  'finance-native-operations', 'finance-native-agent', 'finance-native-debt-adjustments', 'finance-native-disputes',
  'finance-native-legal', 'finance-native-read', 'finance-native-settlement',
  'finance-native-setup', 'finance-native-source', 'finance-native-transport',
  'finance-accountant-package', 'finance-accountant-country-models', 'finance-payroll-live',
  'finance-entities', 'finance-country-tax', 'finance-compliance', 'finance-cfo-sandbox',
  'finance-invoicing-jurisdictions/index', 'finance-invoicing-jurisdictions/types',
  'finance-payroll/contract', 'finance-payroll/uk-payroll', 'finance-payroll/eu-west/shared',
  'finance-payroll/live/calculation', 'finance-payroll/live/fields',
  'dev-model-preferences',
  'dev-model-preferences-compiler',
  'dev-model-preferences-defaults',
]);
const SERVER_ADMIN_SCHEMA_FILES = new Set([...SERVER_ADMIN_SCHEMA_MODULES]
  .map(name => `packages/schemas/src/${name}.ts`));

function isServerAdminSchemaExport(path, conditions) {
  const name = path.slice(2);
  return path.startsWith('./') && SERVER_ADMIN_SCHEMA_MODULES.has(name)
    && conditions && Object.keys(conditions).length === 2
    && conditions.types === `./src/${name}.ts`
    && conditions.default === `./dist/${name}.js`;
}

const normalized = (text) => text.split(/\r?\n/).filter((line) => line.trim()
  && !line.trimStart().startsWith('#')).join('\n');

export function nativeLockfileChanged(before, after, platform = 'windows') {
  const roots = [{ directory: 'desktop' }];
  if (platform === 'windows') roots.push({ directory: 'executor' },
    { directory: 'executor/tray-windows' }, { directory: '.', names: ROOT_BUILD_TOOLS });
  const ignored = { executor: EXECUTOR_DEVELOPMENT_ONLY_DEPENDENCIES };
  const oldSnapshot = lockDependencySnapshot(before, roots, ignored);
  const newSnapshot = lockDependencySnapshot(after, roots, ignored);
  return oldSnapshot === null || newSnapshot === null || oldSnapshot !== newSnapshot;
}

export function isNativeDocumentation(file) {
  return file.endsWith('.md') || /(^|\/)(docs|archive|memory)\//.test(file);
}

export function isOtherPlatformInput(file, platform = 'windows') {
  return OTHER_PLATFORM_INPUTS.some((prefix) => file.startsWith(prefix))
    || (platform === 'linux' && (KELPIE_WINDOWS_INPUTS.some(input => file.startsWith(input))
      || file === 'desktop/src-tauri/src/kelpie.rs' || file.startsWith('desktop/src-tauri/src/kelpie/')
      || file === 'desktop/scripts/sign-kelpie-windows.mjs'));
}

export function isTestInput(file) {
  return /(^|\/)(test|tests|__tests__|e2e|fixtures|__fixtures__)\//.test(file)
    || /\.(test|spec)\.[^/]+$/.test(file);
}

function packageBuildFields(source, file, platform) {
  const manifest = JSON.parse(source);
  if (file === 'package.json') {
    return { packageManager: manifest.packageManager, engines: manifest.engines,
      scripts: Object.fromEntries(['pnpm:devPreinstall', 'preinstall', 'install', 'postinstall', 'prepare']
        .filter((name) => manifest.scripts?.[name]).map((name) => [name, manifest.scripts[name]])) };
  }
  const { scripts = {} } = manifest;
  const fields = Object.fromEntries(['name', 'version', 'type', 'main', 'module', 'types', 'exports',
    'imports', 'bin', 'dependencies', 'devDependencies', 'optionalDependencies', 'peerDependencies',
    'peerDependenciesMeta', 'engines', 'os', 'cpu'].filter((name) => name in manifest)
    .map((name) => [name, manifest[name]]));
  if (file === 'packages/schemas/package.json' && fields.exports
    && typeof fields.exports === 'object' && !Array.isArray(fields.exports)) {
    fields.exports = Object.fromEntries(Object.entries(fields.exports)
      .filter(([path, conditions]) => !isServerAdminSchemaExport(path, conditions)));
  }
  if (file === 'executor/package.json' && fields.devDependencies) {
    fields.devDependencies = Object.fromEntries(Object.entries(fields.devDependencies)
      .filter(([name]) => !EXECUTOR_DEVELOPMENT_ONLY_DEPENDENCIES.includes(name)));
  }
  // Test/lint/dev commands do not change the package consumed by a native build.
  const buildScript = (name) => file === 'desktop/package.json'
    ? ['prepare', 'preinstall', 'install', 'postinstall',
      ...(platform === 'linux' ? ['tauri:build:linux'] : ['prepare:executor-runtime'])].includes(name)
    : /^(build|prepare|preinstall|install|postinstall)(:|$)/.test(name);
  return { ...fields, scripts: Object.fromEntries(Object.entries(scripts).filter(([name]) => buildScript(name))) };
}

function canonical(value) {
  if (Array.isArray(value)) return value.map(canonical);
  if (value && typeof value === 'object') return Object.fromEntries(Object.entries(value)
    .sort(([a], [b]) => a.localeCompare(b)).map(([key, item]) => [key, canonical(item)]));
  return value;
}

function workflowBuildRecipe(text, platform) {
  const source = text.replace(/\r\n?/g, '\n');
  const jobsSection = source.indexOf('\njobs:\n');
  if (jobsSection < 0) return normalized(source);
  const jobBlocks = source.slice(jobsSection + '\njobs:\n'.length).split(/(?=^  [a-z][a-z0-9-]*:\n)/m);
  const matchesPlatform = (block) => platform === 'linux'
    ? block.startsWith('  linux-desktop:\n')
    : /^  windows-[a-z0-9-]*:\n/.test(block);
  const selected = jobBlocks.filter(matchesPlatform);
  if (selected.length === 0) return normalized(source);
  const withoutGateSteps = selected.map((job) => job.split(/(?=^      - name: )/m).filter((block) =>
    !/^      - name: (Determine CI scope|Test Windows-native scope|Require every Windows-native check|Report skip)\n/
      .test(block)).join('')).join('\n');
  const sharedEnvironment = /^env:\n(?:[ \t].*\n|\n)*/m.exec(source)?.[0] ?? '';
  return normalized(`${sharedEnvironment}\n${withoutGateSteps}`);
}

// Configuration controls selected tasks; it never selects CI or native release work.
export const isTurboConfiguration = (file) => /(?:^|\/)turbo\.jsonc?$/.test(file)
  || file === 'executor/scripts/turbo.public.json';

export function nativeConfigurationChanged(file, before, after, platform = 'windows') {
  if (isTurboConfiguration(file)) return false;
  if (!before || !after) return true;
  try {
    let select = (text) => normalized(text);
    if (file.endsWith('package.json')) select = (text) => packageBuildFields(text, file, platform);
    if (file === '.github/workflows/desktop-ci.yml') select = (text) => workflowBuildRecipe(text, platform);
    if (file === 'pnpm-workspace.yaml') select = (text) => normalized(text)
      .replace(/^packages:\n(?:[ \t].*(?:\n|$))*/m, '');
    return JSON.stringify(canonical(select(before))) !== JSON.stringify(canonical(select(after)));
  } catch { return true; }
}

// A barrel export alone does not make an excluded browser contract a native input.
function nativeSchemaIndexChanged(before, after) {
  if (before == null || after == null) return true;
  const browserExports = new Set([...SERVER_ADMIN_SCHEMA_MODULES].map(name => `export * from './${name}.js'`));
  const nativeLines = source => source.split(/\r?\n/).map(line => line.trim().replace(/;$/, ''))
    .filter(line => line && !browserExports.has(line)).join('\n');
  return nativeLines(before) !== nativeLines(after);
}

// Both CI and edge publication use this filter. A lockfile or manifest path
// becomes a native input only when its native build meaning actually changed.
export function filterNativeInputs(files, readBefore, readAfter, platform = 'windows', release = false) {
  return files.filter((file) => {
    if (isTurboConfiguration(file) || isNativeDocumentation(file) || isOtherPlatformInput(file, platform)) return false;
    if (['executor/scripts/native-lockfile.mjs', 'executor/scripts/native-ci-inputs.mjs'].includes(file)) return false;
    if (SERVER_ADMIN_SCHEMA_FILES.has(file)) return false;
    if (file === 'packages/schemas/src/index.ts') return nativeSchemaIndexChanged(readBefore(file), readAfter(file));
    if (isTestInput(file) && (release || EXECUTOR_PACKAGE_INPUTS.some((prefix) => file.startsWith(prefix)))) return false;
    if (file === 'pnpm-lock.yaml') return nativeLockfileChanged(readBefore(file), readAfter(file), platform);
    if (file.endsWith('package.json') || NATIVE_CONFIG_FILES.includes(file)
      || file === '.github/workflows/desktop-ci.yml' || file === '.github/workflows/desktop-windows.yml') {
      return nativeConfigurationChanged(file, readBefore(file), readAfter(file), platform);
    }
    return true;
  });
}
