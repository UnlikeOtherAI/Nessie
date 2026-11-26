// Native CI runs before dependency installation. Read pnpm's v9 lockfile
// sections directly so the gate needs only Node and the checked-out source.
import { posix } from 'node:path';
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
// These browser contracts are consumed by web/admin and API, never by the
// executor or desktop runtime. The regression gate checks that boundary.
const SERVER_ADMIN_SCHEMA_FILES = ['packages/schemas/src/site-agent-routes.ts',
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
const SERVER_ADMIN_SCHEMA_SUBPATHS = new Set(['./finance-money', './finance-schedule', './finance-native-rules', './finance-native-operations']);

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
      .filter(([name]) => !SERVER_ADMIN_SCHEMA_SUBPATHS.has(name)));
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
  const job = platform === 'linux' ? 'linux-desktop' : 'windows-native';
  const start = source.indexOf(`\n  ${job}:\n`);
  if (start < 0) return normalized(source);
  const remainder = source.slice(start + 1);
  const end = remainder.slice(1).search(/\n  [a-z][a-z0-9-]*:\n/);
  const selected = end < 0 ? remainder : remainder.slice(0, end + 1);
  const withoutGateSteps = selected.split(/(?=^      - name: )/m).filter((block) =>
    !/^      - name: (Determine CI scope|Test Windows-native scope|Report skip)\n/.test(block)).join('');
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
  const browserExports = new Set(SERVER_ADMIN_SCHEMA_FILES.map(file =>
    `export * from './${posix.basename(file, '.ts')}.js'`));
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
    if (SERVER_ADMIN_SCHEMA_FILES.includes(file)) return false;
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
