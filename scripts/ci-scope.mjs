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
//
// Outputs (also printed to stderr for local debugging):
//   full          '1' when the Turbo graph cannot be narrowed; '' otherwise
//   code          '1' when package compilation inputs changed
//   desktop       '1' when the Tauri desktop bundle's inputs changed
//   windows_native '1' when Windows-native verification inputs changed
//   image_*       '1' when that production container image's inputs changed
//   test_*        '1' when that test group's inputs changed
//   smoke         '1' when the API/worker smoke path changed
//   upgrade       '1' when the API upgrade path changed
//   turbo_scope   '--affected' when narrowing is safe; '' when it is not
//
// Local use: `node scripts/ci-scope.mjs` prints the decision and the reason.

import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

// Root-level paths that no package directory owns. A change to any of them
// invalidates the whole graph, so `--affected` must not be trusted.
const GLOBAL_PREFIXES = ['.github/actions/install-dependencies/'];
const GLOBAL_FILES = [
  'package.json',
  'pnpm-lock.yaml',
  'pnpm-workspace.yaml',
  'turbo.json',
  'tsconfig.json',
  'tsconfig.base.json',
  'eslint.config.js',
  'scripts/turbo-scoped.mjs',
  '.github/workflows/ci.yml',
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
const DESKTOP_PREFIXES = ['desktop/', 'executor/windows-provenance/', 'assets/'];
const NATIVE_BUILD_FILES = ['.github/workflows/desktop-ci.yml',
  '.github/workflows/desktop-windows.yml', 'pnpm-lock.yaml',
  'pnpm-workspace.yaml', 'package.json'];

// Inputs to the Windows-native Rust and installer-authoring checks. This is
// intentionally wider than DESKTOP_PREFIXES: the standalone executor service,
// tray, Hyper-V bridge, guest payload, and WiX authoring all live under
// executor/. An unrelated root script or Turbo test configuration does not
// change an installer and must not trigger its compiler.
const WINDOWS_NATIVE_PREFIXES = ['desktop/', 'executor/', 'packages/executor-console/', 'assets/'];
const WINDOWS_SIGNING_FILES = ['scripts/prepare-windows-signing.ps1', 'scripts/sign-windows-artifact.ps1'];
const PACKAGE_PREFIXES = ['api/', 'worker/', 'admin/', 'web/', 'cli/', 'gateway/',
  'packages/', 'executor/', 'desktop/', 'mobile/', 'macos/'];

// Inputs to the three production container images Deploy builds and ships:
//   admin ← admin/ + packages/ + api/prisma (its Prisma client)
//   web   ← web/ + packages/
//   app   ← api/, worker/, cli/, gateway/ + packages/
// Deliberately narrower than "all code": desktop/, mobile/, macos/, executor/
// and the test harnesses never enter a production image. Wider is not needed —
// Dockerfiles and scripts used by image builds are inputs to their owning
// images. CI orchestration scripts have their own regression checks.
const IMAGE_INPUTS = {
  app: ['api/', 'worker/', 'cli/', 'gateway/', 'packages/'],
  admin: ['admin/', 'packages/', 'api/prisma/'],
  web: ['web/', 'packages/'],
};
const IMAGE_BUILD_FILES = ['.dockerignore', 'scripts/with-deep-agent-token.sh',
  'scripts/turbo-scoped.mjs', 'scripts/verify-billing-protocol-vendor.mjs'];
const IMAGE_BUILD_PREFIXES = ['scripts/lint-', 'scripts/report-raw-ui-strings'];

const SHARED_TEST_PREFIXES = ['packages/'];
const API_TEST_PREFIXES = ['api/', 'worker/']; // API imports the worker package.
const WORKER_TEST_PREFIXES = ['worker/', 'executor/', 'api/prisma/'];
const EXECUTOR_TEST_PREFIXES = ['executor/', 'packages/executor-manage/', 'packages/mcp-manage/'];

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

function tryGitFile(args) {
  try {
    return execFileSync('git', args, { encoding: 'utf8', maxBuffer: 32 * 1024 * 1024 });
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
  return GLOBAL_FILES.includes(file) || GLOBAL_PREFIXES.some((p) => file.startsWith(p));
}

function isDocs(file) {
  return DOCS_PREFIXES.some((p) => file.startsWith(p)) || DOCS_SUFFIXES.some((s) => file.endsWith(s));
}

export function isWindowsNative(file) {
  return !isDocs(file) && (matchesPrefix(file, WINDOWS_NATIVE_PREFIXES)
    || NATIVE_BUILD_FILES.includes(file)
    || WINDOWS_SIGNING_FILES.includes(file)
    || matchesPrefix(file, GLOBAL_PREFIXES));
}

const nativeLockImporter = (name) => name === '.' || name === 'desktop'
  || name === 'executor' || name.startsWith('executor/')
  || name === 'packages/executor-console';

// A lockfile update confined to non-native importers and newly added package
// versions cannot alter a native importer's pinned graph. Existing package
// records, removals and workspace settings remain conservative native inputs.
export function nativeLockfileChanged(before, after) {
  const blocks = (source) => {
    const result = new Map();
    let section = '';
    let entry = '';
    for (const line of source.split(/\r?\n/)) {
      const top = /^([^\s#][^:]*):/.exec(line);
      if (top) { section = top[1]; entry = ''; }
      else if (['importers', 'packages', 'snapshots'].includes(section)) {
        const nested = /^  (\S.*):(?:\s.*)?$/.exec(line);
        if (nested) entry = nested[1];
      }
      const key = entry ? `${section}/${entry}` : section;
      result.set(key, `${result.get(key) ?? ''}${line}\n`);
    }
    return result;
  };
  if (!before || !after) return true;
  const oldBlocks = blocks(before);
  const newBlocks = blocks(after);
  for (const [key, value] of newBlocks) {
    if (value === oldBlocks.get(key)) continue;
    const [section, ...rest] = key.split('/');
    const entry = rest.join('/');
    if (section === 'importers' && !nativeLockImporter(entry)) continue;
    if ((section === 'packages' || section === 'snapshots') && !oldBlocks.has(key)) continue;
    return true;
  }
  // Removing an existing package can break an unchanged native importer.
  return [...oldBlocks.keys()].some((key) => !newBlocks.has(key));
}

export function isImage(file) {
  return Object.keys(IMAGE_INPUTS).some((name) => isImageInput(name, file));
}

export function isImageInput(name, file) {
  const prefixes = IMAGE_INPUTS[name];
  if (!prefixes) throw new Error(`Unknown production image ${name}`);
  // Every Dockerfile installs from the workspace manifests, even when that
  // package's source is outside this image's build closure.
  return !isDocs(file) && (isGlobal(file) || IMAGE_BUILD_FILES.includes(file)
    || matchesPrefix(file, IMAGE_BUILD_PREFIXES)
    || (name === 'admin' && file === 'scripts/dev-ports.mjs')
    || file === `infrastructure/docker/Dockerfile.${name}`
    || file === `infrastructure/docker/${name}-nginx.conf`
    || file.endsWith('/package.json') || matchesPrefix(file, prefixes));
}

export function scopesForFiles(files, full = false, nativeLockChanged = true) {
  const nativeFiles = nativeLockChanged ? files : files.filter((file) => file !== 'pnpm-lock.yaml');
  const workspaceFull = full || files.some(isGlobal);
  const changed = (prefixes) => workspaceFull
    || files.some((file) => !isDocs(file) && matchesPrefix(file, prefixes));
  const code = workspaceFull
    || files.some((file) => !isDocs(file) && matchesPrefix(file, PACKAGE_PREFIXES));
  const sharedTests = changed(SHARED_TEST_PREFIXES);
  const apiTests = sharedTests || changed(API_TEST_PREFIXES);
  const workerTests = sharedTests || changed(WORKER_TEST_PREFIXES);
  const otherTests = workspaceFull || files.some((file) => !isDocs(file)
    && (file.startsWith('api/prisma/')
      || (!file.startsWith('api/') && !file.startsWith('worker/'))));
  const smoke = apiTests || workerTests;
  return {
    code,
    desktop: full || nativeFiles.some((file) => !isDocs(file)
      && (matchesPrefix(file, DESKTOP_PREFIXES) || NATIVE_BUILD_FILES.includes(file)
        || matchesPrefix(file, GLOBAL_PREFIXES))),
    windows_native: full || nativeFiles.some(isWindowsNative),
    images: full || files.some(isImage),
    image_app: full || files.some((file) => isImageInput('app', file)),
    image_admin: full || files.some((file) => isImageInput('admin', file)),
    image_web: full || files.some((file) => isImageInput('web', file)),
    test_api: apiTests,
    test_worker: workerTests,
    test_executors: sharedTests || changed(EXECUTOR_TEST_PREFIXES),
    test_other: otherTests,
    smoke,
    upgrade: changed(['api/']),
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

  const files = diff.split('\n').filter(Boolean);
  if (files.length === 0 && !onMain) {
    return { full: true, reason: `no files differ from ${baseRef}` };
  }

  const globals = files.filter(isGlobal);
  if (globals.length > 0) {
    return {
      full: false,
      workspaceFull: true,
      files,
      base,
      runId,
      reason: `shared workspace inputs changed: ${globals.slice(0, 5).join(', ')}`,
    };
  }

  return {
    full: false,
    files,
    base,
    runId,
    reason: `${files.length} file(s) changed since ${baseRef}, checking their owning components`,
  };
}

function run() {
  const decision = decide();
  const files = decision.files ?? [];
  const previousLock = files.includes('pnpm-lock.yaml') && decision.base
    ? tryGitFile(['show', `${decision.base}:pnpm-lock.yaml`]) : null;
  const nativeLock = !files.includes('pnpm-lock.yaml')
    || nativeLockfileChanged(previousLock, fs.readFileSync('pnpm-lock.yaml', 'utf8'));
  const scopes = scopesForFiles(files, decision.full, nativeLock);

  const outputs = {
    full: decision.full || decision.workspaceFull ? '1' : '',
    ...Object.fromEntries(Object.entries(scopes).map(([key, value]) => [key, value ? '1' : ''])),
    test_leg: ({ api: scopes.test_api, 'worker-unit': scopes.test_worker,
      'worker-db': scopes.test_worker, executors: scopes.test_executors,
      other: scopes.test_other })[process.env.CI_TEST_GROUP] ? '1' : '',
    turbo_scope: decision.full || decision.workspaceFull ? '' : '--affected',
    base: decision.base || '',
    base_run_id: decision.runId ? String(decision.runId) : '',
  };

  if (decision.base && process.env.GITHUB_ENV) {
    fs.appendFileSync(process.env.GITHUB_ENV, `TURBO_SCM_BASE=${decision.base}\n`);
  }

  process.stderr.write(`CI scope: ${decision.reason}\n`);
  for (const [key, value] of Object.entries(outputs)) {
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
