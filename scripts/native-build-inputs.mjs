// Native CI runs before dependency installation. Read pnpm's v9 lockfile
// sections directly so the gate needs only Node and the checked-out source.
import { posix } from 'node:path';

export const EXECUTOR_PACKAGE_INPUTS = ['packages/db/', 'packages/local-inference-host/',
  'packages/runtime/', 'packages/schemas/'];
export const NATIVE_CONFIG_FILES = ['package.json', 'pnpm-workspace.yaml',
  'pnpm-lock.yaml', 'turbo.json', 'tsconfig.json', 'tsconfig.base.json'];
const OTHER_PLATFORM_INPUTS = ['executor/menubar-macos/', 'executor/packaging/macos/',
  'executor/packaging/linux/', 'desktop/src-tauri/tauri.macos.conf.json',
  'desktop/src-tauri/PrivacyInfo.xcprivacy'];
const ROOT_BUILD_TOOLS = ['@types/node', 'typescript', 'tsx', 'turbo'];
// These browser contracts are consumed by web/admin and API, never by the
// executor or desktop runtime. The regression gate checks that boundary.
const SERVER_ADMIN_SCHEMA_FILES = ['packages/schemas/src/site-agent-routes.ts',
  'packages/schemas/src/site-agent-chat.ts', 'packages/schemas/src/landing-teams.ts',
  'packages/schemas/src/clients-profile-model.ts', 'packages/schemas/src/crm-journal.ts',
  'packages/schemas/src/crm-record-watch.ts'];

const scalar = (value) => value.startsWith("'") ? value.slice(1, -1).replaceAll("''", "'")
  : value.startsWith('"') ? JSON.parse(value) : value;
const normalized = (text) => text.split(/\r?\n/).filter((line) => line.trim()
  && !line.trimStart().startsWith('#')).join('\n');

function lockSections(source) {
  if (!source || !/^lockfileVersion: ['"]?9\.0['"]?\s*$/m.test(source)) return null;
  const result = { importers: new Map(), packages: new Map(), snapshots: new Map(), header: new Map() };
  let section = '';
  let entry = '';
  for (const line of source.split(/\r?\n/)) {
    const top = /^(\S[^:]*):/.exec(line);
    if (top) { section = top[1]; entry = ''; }
    const records = result[section];
    if (records instanceof Map && section !== 'header') {
      const nested = /^  (\S.*):(?:\s.*)?$/.exec(line);
      if (nested) entry = scalar(nested[1]);
      if (entry) records.set(entry, `${records.get(entry) ?? ''}${line}\n`);
    } else result.header.set(section, `${result.header.get(section) ?? ''}${line}\n`);
  }
  return result;
}

function dependencies(block, importer) {
  const result = [];
  let category = '';
  let name = '';
  for (const line of (block ?? '').split('\n')) {
    const group = /^    (dependencies|devDependencies|optionalDependencies):/.exec(line);
    if (group) { category = group[1]; continue; }
    if (/^    \S/.test(line)) category = '';
    if (!category) continue;
    const member = /^      (\S.*?):(?: (.+))?$/.exec(line);
    if (member) {
      name = scalar(member[1]);
      if (!importer && member[2]) result.push([category, name, scalar(member[2])]);
    }
    const version = /^        version: (.+)$/.exec(line);
    if (importer && version) result.push([category, name, scalar(version[1])]);
  }
  return result;
}

function dependencySnapshot(source, platform) {
  const lock = lockSections(source);
  if (!lock) return null;
  const selected = new Map();
  const visited = new Set();
  const visitPackage = (name, version) => {
    const reference = /^(@[^/]+\/[^@]+|[^@]+)@/.test(version.split('(')[0]) ? version : `${name}@${version}`;
    const key = `snapshots/${reference}`;
    if (visited.has(key)) return;
    visited.add(key);
    const snapshot = lock.snapshots.get(reference);
    const packageKey = reference.split('(')[0];
    selected.set(`packages/${packageKey}`, normalized(lock.packages.get(packageKey) ?? '<missing>'));
    selected.set(key, normalized(snapshot ?? '<missing>'));
    // Snapshot records have the same indentation as importer records, but
    // dependency values are inline instead of nested specifier/version pairs.
    for (const [, child, resolved] of dependencies(snapshot, false)) visitPackage(child, resolved);
  };
  const visitImporter = (directory, names) => {
    const key = `importers/${directory}${names ? `/${names.join(',')}` : ''}`;
    if (visited.has(key)) return;
    visited.add(key);
    const entries = dependencies(lock.importers.get(directory), true)
      .filter(([, name]) => !names || names.includes(name));
    selected.set(key, JSON.stringify(entries.sort((a, b) => a.join('/').localeCompare(b.join('/')))));
    for (const [, name, version] of entries) {
      if (version.startsWith('link:')) visitImporter(posix.normalize(posix.join(directory, version.slice(5))));
      else visitPackage(name, version);
    }
  };
  visitImporter('desktop');
  if (platform === 'windows') {
    visitImporter('executor');
    visitImporter('executor/tray-windows');
    visitImporter('.', ROOT_BUILD_TOOLS);
    visitImporter('api', ['prisma']); // Generator used by the executor build.
  }
  for (const name of ['lockfileVersion', 'settings']) {
    selected.set(name, normalized(lock.header.get(name) ?? ''));
  }
  return JSON.stringify([...selected].sort(([a], [b]) => a.localeCompare(b)));
}

export function nativeLockfileChanged(before, after, platform = 'windows') {
  const oldSnapshot = dependencySnapshot(before, platform);
  const newSnapshot = dependencySnapshot(after, platform);
  return oldSnapshot === null || newSnapshot === null || oldSnapshot !== newSnapshot;
}

export function isNativeDocumentation(file) {
  return file.endsWith('.md') || /(^|\/)(docs|archive|memory)\//.test(file);
}

export function isOtherPlatformInput(file) {
  return OTHER_PLATFORM_INPUTS.some((prefix) => file.startsWith(prefix));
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

// Turbo accepts JSON with comments and trailing commas. Preserve quoted strings
// while removing that syntax, including URLs and escaped quotes inside them.
const parseTurboConfig = (text) => JSON.parse(text
  .replace(/"(?:\\.|[^"\\])*"|\/\/[^\r\n]*|\/\*[\s\S]*?\*\//g,
    (token) => token.startsWith('"') ? token : ' ')
  .replace(/"(?:\\.|[^"\\])*"|,\s*(?=[}\]])/g,
    (token) => token.startsWith('"') ? token : ''));

export function nativeConfigurationChanged(file, before, after, platform = 'windows') {
  if (file === 'turbo.json' && !before) before = '{}';
  if (!before || !after) return true;
  try {
    let select = (text) => normalized(text);
    if (file.endsWith('package.json')) select = (text) => packageBuildFields(text, file, platform);
    if (file === '.github/workflows/desktop-ci.yml') select = (text) => workflowBuildRecipe(text, platform);
    if (file === 'turbo.json') select = (text) => {
      const config = parseTurboConfig(text);
      return { build: config.tasks?.build, globalDependencies: config.globalDependencies, globalEnv: config.globalEnv };
    };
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
    if (isNativeDocumentation(file) || isOtherPlatformInput(file)) return false;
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
