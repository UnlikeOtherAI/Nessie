#!/usr/bin/env node

// CI scope resolver.
//
// Decides how much of the monorepo a CI run has to exercise, and emits the
// answer as GitHub Actions step outputs. Every job runs this once and guards
// its expensive steps on the result.
//
// Why this exists rather than `turbo --affected` alone: `--affected` compares
// package directories only. A change to a root file — eslint.config.js,
// tsconfig.base.json, the lockfile, a lint script under scripts/, or the
// workflow itself — can select only the root package. Shared workspace build
// inputs therefore widen the Turbo graph. They do not widen native packaging:
// each component's gate follows its own changed inputs.
//
// Main compares with a successful ancestor run of this workflow, never itself
// or an unverified parent. Pending/failed changes stay in the diff. Nightly
// audits retain full scope; shared workspace inputs widen the Turbo graph.
// A merge queue candidate compares with main's tip, and runs in full when
// that tip is unverified (docs/standards/forgejo.md).
//
// Outputs (also printed to stderr for local debugging):
//   full               '1' when the Turbo graph cannot be narrowed; '' otherwise
//   is_pr_ci           '1' for PR / merge-queue runs (fast PR CI); '' for main/schedule/dispatch
//   code               '1' when package compilation inputs changed
//   admin_e2e          '1' when Admin E2E inputs changed or UI/E2E was explicitly requested
//   desktop            '1' when the Tauri desktop bundle's inputs changed
//   windows_native     '1' when Windows-native verification inputs changed
//   image_*            '1' when that production container image's inputs changed
//   test_*             '1' when that test group's inputs changed
//   test_team_admin_unit / test_team_admin_db  '1' when @nessie/team-admin unit/db tests are in scope
//   affected_api_components JSON array of affected API component IDs
//   affected_worker_components JSON array of affected worker component IDs
//   affected_admin_components JSON array of affected admin unit component IDs
//   smoke              '1' when the API/worker smoke path changed
//   upgrade            '1' when the API upgrade path changed
//   turbo_scope        affected/explicit package selectors; '' for a full graph
//   pr_build_scope     narrowed build filters for PR CI (skips untouched non-core targets)
//   pr_typecheck_scope narrowed typecheck filters for PR CI (only targets not typechecked by build)
//
// Local use: `node scripts/ci-scope.mjs` prints the decision and the reason.

import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { EXECUTOR_PACKAGE_INPUTS, filterNativeInputs, isOtherPlatformInput,
  isTestInput, isTurboConfiguration, KELPIE_WINDOWS_INPUTS, NATIVE_CONFIG_FILES } from './native-build-inputs.mjs';

import { API_COMPONENT_IDS, resolveAffectedApiComponents } from './api-components.mjs';
import { encodePrDiff } from './ci-pr-tests.mjs';
import { ADMIN_COMPONENT_IDS, resolveAffectedAdminComponents } from './admin-components.mjs';
import { isClientsRendererInput, packageScopeForFiles } from './ci-package-scope.mjs';
import { expandExecutorChanges, readRepositoryFile } from './executor-source.mjs';
import {
  WORKER_COMPONENT_IDS,
  WORKER_UNIT_COMPONENT_IDS,
  resolveAffectedWorkerComponents,
} from './worker-components.mjs';

// Root-level paths that no package directory owns. A change to any of them
// invalidates the whole graph, so `--affected` must not be trusted.
const GLOBAL_PREFIXES = ['.github/actions/install-dependencies/'];
const GLOBAL_FILES = [
  'package.json',
  'pnpm-lock.yaml',
  'pnpm-workspace.yaml',
  'tsconfig.json',
  'tsconfig.base.json',
  'eslint.config.js',
  'scripts/turbo-scoped.mjs',
  'scripts/with-turbo-cache.mjs',
];

// Paths that cannot change how any code behaves. A run whose diff touches only
// these still lints (the markdown-structure gate lives in root lint) but skips
// the browser suites, the mock-LLM smoke and the desktop bundle.
const DOCS_PREFIXES = ['docs/', 'archive/', 'memory/', 'e2e/notes/', 'e2e/screenshots/'];
const DOCS_SUFFIXES = ['.md'];

// Inputs to `tauri build --bundles deb,appimage`. The bundle takes its
// frontend from https://app.nessie.works, not from a local admin build, so
// admin/api/worker changes cannot affect it. The Rust crate does pull in
// executor/windows-provenance through a Cargo path dependency.
const DESKTOP_PREFIXES = [ 'assets/dictation/', 'native/dictation/', 'desktop/', 'executor/windows-provenance/'];
const DESKTOP_BUILD_FILES = ['.github/workflows/desktop-ci.yml',
  'pnpm-lock.yaml', 'pnpm-workspace.yaml', 'package.json'];
const NATIVE_BUILD_FILES = ['.github/workflows/desktop-ci.yml',
  '.github/workflows/desktop-windows.yml', ...NATIVE_CONFIG_FILES];

// Inputs to the Windows-native Rust and installer-authoring checks. This is
// intentionally wider than DESKTOP_PREFIXES: the standalone executor service,
// tray, Hyper-V bridge, guest payload, and WiX authoring all live under
// executor/. An unrelated root script or Turbo test configuration does not
// change an installer and must not trigger its compiler.
const WINDOWS_NATIVE_PREFIXES = [ 'assets/dictation/', 'native/dictation/', ...KELPIE_WINDOWS_INPUTS, 'desktop/', 'executor/', 'executor/packages/executor-console/', ...EXECUTOR_PACKAGE_INPUTS];
const WINDOWS_SIGNING_FILES = ['scripts/prepare-windows-signing.ps1', 'scripts/sign-windows-artifact.ps1'];
const PACKAGE_PREFIXES = ['api/', 'worker/', 'admin/', 'web/', 'cli/', 'gateway/',
  'packages/', 'executor/', 'desktop/', 'mobile/', 'macos/', 'native/dictation/', 'native/dictation-app/', 'native/dictation-mobile/'];

// Resolve workspace dependency closures once from package manifests so changing
// an isolated package (e.g. packages/screen-bar) only triggers targets that
// actually depend on it rather than every image, smoke suite and executor leg.
const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');

function loadWorkspaceClosures(repoRoot = REPO_ROOT) {
  const dirs = [
    'api', 'admin', 'web', 'worker', 'cli', 'gateway', 'mobile',
    'native/dictation-mobile', 'desktop', 'executor', 'executor/tray-windows',
  ];
  for (const parent of ['packages', 'executor/packages']) {
    const abs = resolve(repoRoot, parent);
    if (!fs.existsSync(abs)) continue;
    for (const entry of fs.readdirSync(abs, { withFileTypes: true })) {
      if (entry.isDirectory()) dirs.push(`${parent}/${entry.name}`);
    }
  }
  const byName = new Map();
  for (const dir of dirs) {
    const manifest = resolve(repoRoot, dir, 'package.json');
    if (!fs.existsSync(manifest)) continue;
    try {
      const parsed = JSON.parse(fs.readFileSync(manifest, 'utf8'));
      if (typeof parsed.name !== 'string') continue;
      const deps = new Set([
        ...Object.keys(parsed.dependencies ?? {}),
        ...Object.keys(parsed.devDependencies ?? {}),
        ...Object.keys(parsed.optionalDependencies ?? {}),
      ]);
      byName.set(parsed.name, { dir, deps });
    } catch {
      // Ignore unreadable manifest; fall back safely below.
    }
  }
  const dirPrefixesFor = (roots) => {
    const seen = new Set();
    const stack = [...roots];
    while (stack.length > 0) {
      const current = stack.pop();
      if (seen.has(current) || !byName.has(current)) continue;
      seen.add(current);
      for (const dep of byName.get(current).deps) {
        if (byName.has(dep)) stack.push(dep);
      }
    }
    return [...seen].map((name) => `${byName.get(name).dir}/`).sort();
  };
  return {
    app: dirPrefixesFor(['@nessie/api', '@nessie/worker', '@nessie/cli', '@nessie/gateway']),
    admin: dirPrefixesFor(['@nessie/admin']),
    web: dirPrefixesFor(['@nessie/web']),
    executors: dirPrefixesFor(['@nessie/executor', '@nessie/executor-manage', '@nessie/mcp-manage', '@nessie/t3-session-source']),
    teamAdmin: dirPrefixesFor(['@nessie/team-admin']),
    smoke: dirPrefixesFor(['@nessie/api', '@nessie/worker']),
  };
}

const CLOSURES = loadWorkspaceClosures();

// Inputs to the three production container images Deploy builds and ships:
//   admin ← admin/ + its workspace dependency closure + api/prisma
//   web   ← web/ + its workspace dependency closure
//   app   ← api/, worker/, cli/, gateway/ + their workspace dependency closure
// Deliberately narrower than blanket `packages/`: changing packages/screen-bar
// never rebuilds the app or web images, and changing packages/xero-connect
// never rebuilds admin or web.
const T3_CONTRACT_INPUTS = ['executor/pnpm-lock.yaml', 'executor/packages/t3-session-source/',
  'executor/scripts/compile.mjs', 'executor/tsconfig.base.json',
  'executor/packaging/session-engine/', 'executor/patches/t3-session/', 'executor/src/t3-session/requests/'];
const IMAGE_INPUTS = {
  app: [...new Set([...T3_CONTRACT_INPUTS, 'api/', 'worker/', 'cli/', 'gateway/', ...CLOSURES.app])],
  admin: [...new Set([...T3_CONTRACT_INPUTS, 'native/dictation/contract.ts', 'native/dictation/transcription.ts', 'admin/', 'api/prisma/', 'executor/packages/protocol/', ...CLOSURES.admin])],
  web: [...new Set([...T3_CONTRACT_INPUTS, 'web/', 'executor/packages/protocol/', ...CLOSURES.web])],
};
const IMAGE_BUILD_FILES = ['.dockerignore', 'executor/LICENSE', 'scripts/with-private-package-tokens.sh',
  'scripts/turbo-scoped.mjs', 'scripts/with-turbo-cache.mjs', 'scripts/verify-billing-protocol-vendor.mjs'];
const IMAGE_BUILD_PREFIXES = ['scripts/lint-', 'scripts/report-raw-ui-strings'];

const API_TEST_PREFIXES = ['api/', 'worker/']; // API imports the worker package.
const WORKER_TEST_PREFIXES = ['worker/', 'executor/', 'api/prisma/'];
const EXECUTOR_TEST_PREFIXES = [...new Set([...T3_CONTRACT_INPUTS, 'executor/', 'packages/executor-manage/', 'packages/mcp-manage/', ...CLOSURES.executors])];
const SMOKE_TEST_PREFIXES = [...new Set([...T3_CONTRACT_INPUTS, ...API_TEST_PREFIXES, ...WORKER_TEST_PREFIXES, ...CLOSURES.smoke])];
const TEAM_ADMIN_UNIT_PREFIXES = [...new Set([...T3_CONTRACT_INPUTS, 'packages/team-admin/', 'api/prisma/', ...CLOSURES.teamAdmin])];
const TEAM_ADMIN_DB_PREFIXES = ['packages/team-admin/', 'api/prisma/'];

const UPGRADE_PREFIXES = [
  'api/prisma/',
  'api/src/db/',
  'infrastructure/compose/',
];
const UPGRADE_FILES = [
  '.github/workflows/deploy.yml',
  'api/package.json',
  'api/scripts/migrate-deploy.mjs',
  'api/scripts/upgrade-smoke.mjs',
  'api/src/index.ts',
  'api/src/lifecycle.ts',
  'api/src/server.ts',
  'deploy-incompatible-migrations.json',
  'infrastructure/docker/Dockerfile.app',
  'scripts/generate-upgrade-fixture.mjs',
  'scripts/lint-migrations.mjs',
  'scripts/verify-partition-uoa-organizations.mjs',
];

function matchesPrefix(file, prefixes) {
  return prefixes.some((prefix) => file.startsWith(prefix));
}

function git(args) {
  return execFileSync('git', args, { encoding: 'utf8', maxBuffer: 32 * 1024 * 1024 }).trim();
}

function tryGit(args) {
  try {
    return git(args);
  } catch {
    return null;
  }
}

function resolveBase() {
  const candidates = [];
  if (process.env.CI_SCOPE_BASE) candidates.push(process.env.CI_SCOPE_BASE);
  if (process.env.GITHUB_BASE_REF) candidates.push(`origin/${process.env.GITHUB_BASE_REF}`);
  candidates.push('origin/main', 'main');
  for (const ref of candidates) {
    const base = tryGit(['merge-base', 'HEAD', ref]);
    if (base) return { base, ref };
  }
  return { base: null, ref: null };
}

function isGlobal(file) {
  return !isTurboConfiguration(file)
    && (GLOBAL_FILES.includes(file) || GLOBAL_PREFIXES.some((p) => file.startsWith(p)));
}

function hasDocsPath(file) {
  return DOCS_PREFIXES.some((p) => file.startsWith(p)) || DOCS_SUFFIXES.some((s) => file.endsWith(s));
}

function isComponentDocsFixture(file) {
  return resolveAffectedApiComponents([file]).length > 0 || resolveAffectedWorkerComponents([file]).length > 0;
}

export function isDocsFixture(file) {
  return !isTurboConfiguration(file) && hasDocsPath(file) && isComponentDocsFixture(file);
}

export function isDocs(file) {
  if (isComponentDocsFixture(file)) return false;
  return hasDocsPath(file);
}

export function isAdminE2eInput(file) {
  return !isTurboConfiguration(file) && !isDocs(file) && file.startsWith('admin/e2e/');
}

export function adminE2eRequested(env = process.env) {
  return ['1', 'true'].includes(String(env.CI_RUN_ADMIN_E2E ?? '').trim().toLowerCase())
    || ['1', 'true'].includes(String(env.CI_RUN_UI_TESTS ?? '').trim().toLowerCase());
}

export function isUpgradeInput(file) {
  return !isTurboConfiguration(file) && !isDocs(file)
    && (matchesPrefix(file, UPGRADE_PREFIXES)
      || UPGRADE_FILES.includes(file)
      || /^api\/src\/.*upgrade/i.test(file));
}

export function affectedApiComponentsForFiles(files, full = false) {
  const filtered = files.filter((file) => !isTurboConfiguration(file));
  if (full || filtered.some(isGlobal)) return [...API_COMPONENT_IDS];
  return resolveAffectedApiComponents(filtered);
}

export function affectedWorkerComponentsForFiles(files, full = false) {
  const filtered = files.filter((file) => !isTurboConfiguration(file));
  if (full || filtered.some(isGlobal)) return [...WORKER_COMPONENT_IDS];
  return resolveAffectedWorkerComponents(filtered);
}

export function affectedAdminComponentsForFiles(files, full = false) {
  // Every PR includes a release note. Lint validates entries separately.
  const filtered = files.filter((file) => !isTurboConfiguration(file) && !file.startsWith('admin/release-notes/'));
  if (full || filtered.some(isGlobal)) return [...ADMIN_COMPONENT_IDS];
  return resolveAffectedAdminComponents(filtered);
}

export function isWindowsNative(file) {
  return !isTurboConfiguration(file) && !isDocs(file) && !isOtherPlatformInput(file)
    && !(isTestInput(file) && matchesPrefix(file, EXECUTOR_PACKAGE_INPUTS))
    && (matchesPrefix(file, WINDOWS_NATIVE_PREFIXES)
    || NATIVE_BUILD_FILES.includes(file)
    || WINDOWS_SIGNING_FILES.includes(file)
    || matchesPrefix(file, GLOBAL_PREFIXES));
}

export function isImage(file) {
  return Object.keys(IMAGE_INPUTS).some((name) => isImageInput(name, file));
}

export function isImageInput(name, file) {
  const prefixes = IMAGE_INPUTS[name];
  if (!prefixes) throw new Error(`Unknown production image ${name}`);
  // Every Dockerfile installs from the workspace manifests, even when that
  // package's source is outside this image's build closure.
  return !isTurboConfiguration(file) && !isDocs(file) && (isGlobal(file) || IMAGE_BUILD_FILES.includes(file)
    || matchesPrefix(file, IMAGE_BUILD_PREFIXES)
    || (name === 'admin' && file === 'scripts/dev-ports.mjs')
    || file === `infrastructure/docker/Dockerfile.${name}`
    || file === `infrastructure/docker/${name}-nginx.conf`
    || ((name === 'admin' || name === 'web') && file.startsWith('infrastructure/docker/native-links/'))
      || (name === 'admin' && ['infrastructure/docker/publish-admin-archive.sh',
        'infrastructure/docker/number-admin-release.sh'].includes(file))
    || file.endsWith('/package.json') || matchesPrefix(file, prefixes));
}

export function isPrCiRun(env = process.env) {
  const event = env.GITHUB_EVENT_NAME ?? '';
  if (event === 'schedule' || event === 'workflow_dispatch') return false;
  const ref = env.GITHUB_REF ?? '';
  if (ref === 'refs/heads/main') return false;
  return ref.startsWith('refs/heads/queue/') || event === 'pull_request' || Boolean(ref);
}

export function prBuildScopeForFiles(files, fullWorkspace, baseTurboScope) {
  const filtered = files.filter((file) => !isTurboConfiguration(file) && !isDocs(file));
  const touched = (prefixes) => filtered.some((file) => matchesPrefix(file, prefixes));
  const excludes = [];
  // PR CI skips building heavy peripheral targets whose own source trees did not change;
  // nightly and main builds cover the full workspace.
  if (!touched(['web/', 'packages/website-chat/', 'packages/sign-in-surface/'])) excludes.push('--filter=!@nessie/web');
  if (!touched(['cli/'])) excludes.push('--filter=!@nessie/cli');
  if (!touched(['gateway/', 'packages/push/'])) excludes.push('--filter=!@nessie/gateway');
  if (!touched(['executor/'])) excludes.push('--filter=!@nessie/executor');
  if (!touched(['mobile/', 'native/dictation/', 'packages/screen-bar/'])) excludes.push('--filter=!@nessie/mobile');
  if (!touched(['native/dictation/', 'native/dictation-mobile/', 'mobile/'])) excludes.push('--filter=!@nessie/dictation-mobile');
  // Admin's Vite + Brotli precompression bundle only needs to run in PR CI when admin's own
  // source/config or dictation wire contract changed; `@nessie/admin#typecheck` still checks
  // shared-package compatibility.
  if (!touched(['admin/', 'native/dictation/contract.ts', 'native/dictation/transcription.ts'])) {
    excludes.push('--filter=!@nessie/admin');
  }
  const baseParts = String(baseTurboScope ?? '').split(/\s+/).filter(Boolean);
  if (fullWorkspace || baseParts.length === 0) {
    return excludes.join(' ');
  }
  return [...baseParts, ...excludes].join(' ');
}

export function prTypecheckScopeForFiles(files, fullWorkspace, scopes) {
  const filtered = files.filter((file) => !isTurboConfiguration(file) && !isDocs(file));
  const touched = (prefixes) => filtered.some((file) => matchesPrefix(file, prefixes));
  // Every packages/* and @nessie/worker runs strict `tsc -p tsconfig.build.json` inside `build`.
  // PR CI typecheck therefore checks only affected targets whose `build` does not run `tsc`
  // (@nessie/api via esbuild, @nessie/admin via Vite, plus web/mobile when directly edited).
  const targets = [];
  if (fullWorkspace || scopes.test_api || scopes.image_app) targets.push('@nessie/api');
  if (fullWorkspace || scopes.test_admin_unit || scopes.image_admin) targets.push('@nessie/admin');
  if (touched(['web/', 'packages/website-chat/', 'packages/sign-in-surface/'])) targets.push('@nessie/web');
  if (touched(['mobile/', 'native/dictation/', 'packages/screen-bar/']) || filtered.some(isClientsRendererInput)) {
    targets.push('@nessie/mobile');
  }
  if (touched(['native/dictation/', 'native/dictation-mobile/', 'mobile/modules/nessie-dictation/', 'mobile/modules/nessie-phone-keyboard/'])) {
    targets.push('@nessie/dictation-mobile');
  }
  if (targets.length === 0) return '--filter=!*';
  return targets.map((name) => `--filter=${name}`).join(' ');
}

export function scopesForFiles(
  files,
  full = false,
  nativeFiles = { desktop: files, windows_native: files },
  { adminE2e = false } = {},
) {
  files = files.filter(file => !isTurboConfiguration(file));
  const workspaceFull = full || files.some(isGlobal);
  const affectedApiComponents = affectedApiComponentsForFiles(files, workspaceFull);
  const affectedWorkerComponents = affectedWorkerComponentsForFiles(files, workspaceFull);
  const affectedAdminComponents = affectedAdminComponentsForFiles(files, workspaceFull);
  const hasDocsFixtures = files.some(isDocsFixture);
  const changed = (prefixes) => workspaceFull
    || files.some((file) => !isDocs(file) && matchesPrefix(file, prefixes));
  const code = workspaceFull
    || hasDocsFixtures
    || files.some((file) => !isDocs(file) && matchesPrefix(file, PACKAGE_PREFIXES));
  const apiTests = affectedApiComponents.length > 0;
  const testWorkerUnit = affectedWorkerComponents.some((id) => WORKER_UNIT_COMPONENT_IDS.includes(id));
  // Worker DB integration suites run locally; CI executes DB-free worker unit tests only.
  const workerTests = testWorkerUnit;
  const adminUnitTests = affectedAdminComponents.length > 0;
  const adminE2eScope = Boolean(adminE2e) || files.some(isAdminE2eInput);
  const testTeamAdminDb = changed(TEAM_ADMIN_DB_PREFIXES);
  const testTeamAdminUnit = testTeamAdminDb || changed(TEAM_ADMIN_UNIT_PREFIXES);
  const isPureAdminUnitInput = (file) =>
    (file.startsWith('admin/src/') || file.startsWith('admin/test/'))
    && !isClientsRendererInput(file);
  const isPureTeamAdminInput = (file) => file.startsWith('packages/team-admin/');
  const isPureExecutorInput = (file) =>
    file.startsWith('executor/')
    || file.startsWith('packages/executor-manage/')
    || file.startsWith('packages/mcp-manage/');
  const otherTests = workspaceFull || adminE2eScope || files.some((file) => !isDocs(file)
    && (file.startsWith('api/prisma/')
      || (!file.startsWith('api/')
        && !file.startsWith('worker/')
        && !isPureAdminUnitInput(file)
        && !isPureTeamAdminInput(file)
        && !isPureExecutorInput(file))));
  const smoke = hasDocsFixtures || changed(SMOKE_TEST_PREFIXES);
  return {
    code,
    admin_e2e: adminE2eScope,
    desktop: full || nativeFiles.desktop.some((file) => !isTurboConfiguration(file)
      && !isDocs(file) && !isOtherPlatformInput(file, 'linux')
      && (matchesPrefix(file, DESKTOP_PREFIXES) || DESKTOP_BUILD_FILES.includes(file)
        || matchesPrefix(file, GLOBAL_PREFIXES))),
    windows_native: full || nativeFiles.windows_native.some(isWindowsNative),
    images: full || files.some(isImage),
    image_app: full || files.some((file) => isImageInput('app', file)),
    image_admin: full || files.some((file) => isImageInput('admin', file)),
    image_web: full || files.some((file) => isImageInput('web', file)),
    test_api: apiTests,
    test_worker: workerTests,
    test_worker_unit: testWorkerUnit,
    test_admin_unit: adminUnitTests,
    test_team_admin_unit: testTeamAdminUnit,
    test_team_admin_db: testTeamAdminDb,
    test_executors: changed(EXECUTOR_TEST_PREFIXES),
    test_other: otherTests,
    smoke,
    upgrade: workspaceFull || files.some(isUpgradeInput),
  };
}

export function verifiedBase(runs, { workflow, repository, head, isAncestor }) {
  return runs.filter((run) => run.conclusion === 'success' && run.event === 'push'
    && run.head_branch === 'main' && run.path === `.github/workflows/${workflow}`
    && run.head_repository?.full_name?.toLowerCase() === repository.toLowerCase()
    && /^[a-f0-9]{40}$/.test(run.head_sha) && run.head_sha !== head)
    .sort((a, b) => Date.parse(b.created_at) - Date.parse(a.created_at))
    .find((run) => isAncestor(run.head_sha));
}

function mainBase() {
  const repository = process.env.GITHUB_REPOSITORY;
  const workflow = process.env.CI_SCOPE_WORKFLOW || 'ci.yml';
  if (!repository || !process.env.GH_TOKEN) return { base: null, ref: null };
  try {
    const response = execFileSync('gh', ['api',
      `repos/${repository}/actions/workflows/${workflow}/runs?branch=main&event=push&status=success&per_page=100`,
    ], { encoding: 'utf8', maxBuffer: 32 * 1024 * 1024 });
    const run = verifiedBase(JSON.parse(response).workflow_runs, {
      workflow, repository, head: git(['rev-parse', 'HEAD']),
      isAncestor: (sha) => tryGit(['merge-base', '--is-ancestor', sha, 'HEAD']) !== null,
    });
    return run ? { base: run.head_sha, ref: `verified main run ${run.id}`, runId: run.id }
      : { base: null, ref: null };
  } catch {
    return { base: null, ref: null };
  }
}

function decide() {
  const ref = process.env.GITHUB_REF ?? '';
  if (process.env.GITHUB_EVENT_NAME === 'schedule') {
    return { full: true, reason: 'nightly audit — no scope or cache skips' };
  }
  if (process.env.GITHUB_EVENT_NAME === 'workflow_dispatch') {
    return { full: true, reason: 'manual workflow_dispatch — full verification scope' };
  }

  // The merge queue verifies a candidate on `queue/main` against main's tip,
  // which an earlier candidate's run already covered. When that tip has no
  // verified run, it pushes the candidate to `queue/full` instead: a narrowed
  // run would vouch for nothing outside its own diff.
  if (ref.startsWith('refs/heads/queue/full')) {
    return { full: true, reason: 'merge queue candidate on a main tip that has no verified run' };
  }

  const onMain = ref === 'refs/heads/main';
  const { base, ref: baseRef, runId } = onMain ? mainBase() : resolveBase();
  if (!base) {
    return { full: true, reason: onMain ? 'no trusted successful main ancestor run'
      : 'no merge-base against origin/main or main (shallow checkout?)' };
  }

  const diff = tryGit(['diff', '--name-only', base, 'HEAD']);
  if (diff === null) {
    return { full: true, reason: `git diff against ${base} failed` };
  }

  const rawFiles = diff.split('\n').filter(Boolean);
  const executorSourceChanged = rawFiles.includes('executor');
  const files = expandExecutorChanges(rawFiles, base);
  if (files.length === 0 && !onMain) {
    return { full: true, reason: `no files differ from ${baseRef}` };
  }

  const globals = files.filter(isGlobal);
  if (globals.length > 0) {
    return {
      full: false,
      workspaceFull: true,
      executorSourceChanged,
      files,
      base,
      runId,
      reason: `shared workspace inputs changed: ${globals.slice(0, 5).join(', ')}`,
    };
  }

  return {
    full: false,
    executorSourceChanged,
    files,
    base,
    runId,
    reason: `${files.length} file(s) changed since ${baseRef}, checking their owning components`,
  };
}

function run() {
  const decision = decide();
  const files = decision.files ?? [];
  const readBefore = (file) => decision.base ? readRepositoryFile(decision.base, file) : null;
  const readAfter = (file) => fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : null;
  const nativeFiles = {
    desktop: filterNativeInputs(files, readBefore, readAfter, 'linux'),
    windows_native: filterNativeInputs(files, readBefore, readAfter),
  };
  const scopes = scopesForFiles(files, decision.full, nativeFiles, {
    adminE2e: adminE2eRequested(process.env),
  });
  const fullWorkspace = Boolean(decision.full || decision.workspaceFull);
  const affectedApiComponents = affectedApiComponentsForFiles(files, fullWorkspace);
  const affectedWorkerComponents = affectedWorkerComponentsForFiles(files, fullWorkspace);
  const affectedAdminComponents = affectedAdminComponentsForFiles(files, fullWorkspace);
  const hasDocsFixtures = files.some(isDocsFixture);
  const hasApiDocsFixtures = files.some(
    (file) => !isTurboConfiguration(file) && hasDocsPath(file) && resolveAffectedApiComponents([file]).length > 0,
  );
  const hasWorkerDocsFixtures = files.some(
    (file) => !isTurboConfiguration(file) && hasDocsPath(file) && resolveAffectedWorkerComponents([file]).length > 0,
  );

  const turboScope = decision.full || decision.workspaceFull ? ''
    : decision.executorSourceChanged || files.some(isTurboConfiguration) || files.some(isClientsRendererInput) || hasDocsFixtures
    ? (() => {
      const scopedInputs = files.filter((file) => !isTurboConfiguration(file) && !isDocs(file));
      if (hasApiDocsFixtures && (readAfter('api/package.json') ?? readBefore('api/package.json')) !== null) {
        scopedInputs.push('api/package.json');
      }
      if (hasWorkerDocsFixtures && (readAfter('worker/package.json') ?? readBefore('worker/package.json')) !== null) {
        scopedInputs.push('worker/package.json');
      }
      if (
        files.includes('docs/plans/2026-11-17-supported-apps/services.json')
        && (readAfter('packages/nessie-apps/package.json') ?? readBefore('packages/nessie-apps/package.json')) !== null
      ) {
        scopedInputs.push('packages/nessie-apps/package.json');
      }
      return packageScopeForFiles(scopedInputs, (file) => readAfter(file) ?? readBefore(file));
    })()
    : '--affected';
  const prCi = isPrCiRun(process.env);
  const prBuildScope = prCi
    ? prBuildScopeForFiles(files, fullWorkspace, turboScope)
    : turboScope;
  const prTypecheckScope = prCi
    ? prTypecheckScopeForFiles(files, fullWorkspace, scopes)
    : turboScope;

  const outputs = {
    pr_diff: prCi && decision.base && !decision.full ? encodePrDiff(files) : '',
    full: decision.full || decision.workspaceFull ? '1' : '',
    is_pr_ci: prCi ? '1' : '',
    ...Object.fromEntries(Object.entries(scopes).map(([key, value]) => [key, value ? '1' : ''])),
    affected_api_components: JSON.stringify(affectedApiComponents),
    affected_worker_components: JSON.stringify(affectedWorkerComponents),
    affected_admin_components: JSON.stringify(affectedAdminComponents),
    test_leg: ({
      api: scopes.test_api,
      'worker-unit': scopes.test_worker_unit,
      'admin-unit': scopes.test_admin_unit,
      'team-admin-unit': scopes.test_team_admin_unit,
      'team-admin-db': scopes.test_team_admin_db,
      executors: scopes.test_executors,
      other: scopes.test_other,
    })[process.env.CI_TEST_GROUP] ? '1' : '',
    turbo_scope: turboScope,
    pr_build_scope: prBuildScope,
    pr_typecheck_scope: prTypecheckScope,
    base: decision.base || '',
    base_run_id: decision.runId ? String(decision.runId) : '',
  };

  if (decision.base && process.env.GITHUB_ENV) {
    fs.appendFileSync(process.env.GITHUB_ENV, `TURBO_SCM_BASE=${decision.base}\n`);
  }

  process.stderr.write(`CI scope: ${decision.reason}\n`);
  for (const [key, value] of Object.entries(outputs)) {
    if (key === 'pr_diff') continue;
    process.stderr.write(`  ${key.padEnd(15)} ${value === '' ? '(empty)' : value}\n`);
  }

  if (process.env.GITHUB_OUTPUT) {
    fs.appendFileSync(
      process.env.GITHUB_OUTPUT,
      Object.entries(outputs)
        .map(([key, value]) => `${key}=${value}`)
        .join('\n') + '\n',
    );
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  run();
}
